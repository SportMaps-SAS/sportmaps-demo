/**
 * Batería de pruebas — informe por WhatsApp a quien NO tiene cuenta (aspirantes).
 *
 *   POST /api/v1/bateria/aspirantes/:id/whatsapp          { reenviar?: boolean }
 *        Manda el PDF del resultado CERRADO del aspirante por el WhatsApp de la
 *        escuela. Responde:
 *          201 { ok: true, via: 'ventana' | 'plantilla' }
 *          200 { ok: false, via: 'manual', motivo, motivo_texto, texto, wa_me }
 *              → el canal no puede (o Meta lo rechazó): la pantalla ofrece
 *                descargar el PDF y abrir el chat para mandarlo a mano.
 *          409 no_cerrado | sin_resultado | no_visible_familia | ya_enviado
 *
 *   POST /api/v1/bateria/aspirantes/:id/whatsapp/manual
 *        Deja constancia de que alguien del club lo mandó desde su WhatsApp.
 *
 * AUTORIZACIÓN con la identidad del USUARIO, igual que el PDF: el aspirante se
 * lee con su RLS (si no lo ve → 404) y `bateria_puede_ver` dice el nivel. Solo
 * admin o metodólogo envían: es un mensaje a alguien de fuera del club.
 * Solo sale lo CERRADO y solo si la batería es visible para la familia: lo que
 * el club no le muestra a una familia con cuenta tampoco se manda por fuera.
 * Reglas del canal (ventana de 24 h, plantilla aprobada, consentimiento, bajas)
 * en services/bateria-envio-whatsapp.service.ts.
 */
import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { supabase } from '../config/supabase';
import { userClient } from '../utils/userClient';
import { crearDocBateria, dibujarInformeIndividual } from '../utils/bateriaPdf';
import { armarInformeResultado, type InformeBateria } from '../services/bateria-informe.service';
import { sendRawPayload, uploadMedia } from '../services/whatsapp.service';
import { consentimientoDe } from '../services/whatsapp-plantilla-manual.service';
import { esContactoSinContenido, leerConMarca } from '../services/whatsapp-tipo-contacto';
import { integracionParaEnviar } from './whatsapp-admin.routes';
import { archivo, marcaDe, requireSesion } from './bateria.routes';
import {
    PLANTILLA_INFORME, TEXTO_MOTIVO_MANUAL, aWaId, candidatosDeConversacion, elegirVia, enlaceWaMe,
    payloadDeDocumento, payloadDePlantillaInforme, plantillaCompatible, textoDelInforme, tomarCupoEnvio,
    variablesDePlantilla, type MotivoManual,
} from '../services/bateria-envio-whatsapp.service';

const router = Router();

const Id = z.string().uuid();
const Cuerpo = z.object({ reenviar: z.boolean().optional() }).strict();
const NIVELES_QUE_ENVIAN = new Set(['admin', 'metodologo']);

const noEncontrado = (res: Response) => res.status(404).json({ error: 'no_encontrado' });

interface AspiranteVisto {
    id: string; school_id: string; jornada_id: string; nombre: string;
    telefono: string | null; lead_id: string | null;
    convertido_a: { subject_type?: string; subject_id?: string } | null;
}

/**
 * Autoriza y resuelve el resultado del aspirante. Devuelve null si ya respondió.
 * El resultado es el del aspirante o, si ya fue admitido, el que pasó al
 * deportista sin cuenta en ESA jornada.
 */
async function contexto(req: Request, res: Response) {
    const id = Id.safeParse(req.params.id);
    if (!id.success) { noEncontrado(res); return null; }
    const uc = userClient(req);

    const { data: visto, error } = await uc.from('bateria_aspirantes')
        .select('id, school_id, jornada_id, nombre, telefono, lead_id, convertido_a')
        .eq('id', id.data).maybeSingle();
    if (error || !visto) { noEncontrado(res); return null; }
    const a = visto as AspiranteVisto;

    const { data: nivel, error: errNivel } = await uc.rpc('bateria_puede_ver', {
        p_subject_type: 'aspirante', p_subject_id: a.id, p_school_id: a.school_id,
    });
    if (errNivel) {
        req.log?.error({ err: errNivel, aspirante: a.id }, 'bateria_puede_ver falló');
        res.status(500).json({ error: 'no_se_pudo_autorizar' });
        return null;
    }
    if (!NIVELES_QUE_ENVIAN.has(String(nivel))) {
        res.status(403).json({ error: 'solo_metodologo_o_admin', detalle: 'El informe lo envían el metodólogo o un admin.' });
        return null;
    }

    const sujetos: { st: string; sid: string }[] = [{ st: 'aspirante', sid: a.id }];
    if (a.convertido_a?.subject_type && a.convertido_a?.subject_id) {
        sujetos.unshift({ st: String(a.convertido_a.subject_type), sid: String(a.convertido_a.subject_id) });
    }
    const { data: filas, error: errR } = await supabase.from('bateria_resultados')
        .select('id, subject_type, subject_id, estado')
        .eq('jornada_id', a.jornada_id).eq('school_id', a.school_id)
        .in('subject_id', sujetos.map((s) => s.sid));
    if (errR) { res.status(500).json({ error: 'no_se_pudo_leer' }); return null; }
    const vivos = ((filas ?? []) as any[]).filter((r) => r.estado !== 'anulado'
        && sujetos.some((s) => s.st === r.subject_type && s.sid === r.subject_id));
    const resultado = vivos.find((r) => r.estado === 'cerrado') ?? vivos[0] ?? null;
    if (!resultado) {
        res.status(409).json({ error: 'sin_resultado', detalle: 'Este aspirante todavía no tiene pruebas anotadas.' });
        return null;
    }
    if (resultado.estado !== 'cerrado') {
        res.status(409).json({ error: 'no_cerrado', detalle: 'Cierra el resultado antes de enviarlo: los borradores no salen del club.' });
        return null;
    }
    return { aspirante: a, resultadoId: String(resultado.id), userId: String((req as any).user.id) };
}

function pdfDelInforme(informe: InformeBateria, marca: Awaited<ReturnType<typeof marcaDe>>): Promise<Buffer> {
    return new Promise((ok, ko) => {
        const doc = crearDocBateria();
        const partes: Buffer[] = [];
        doc.on('data', (c: Buffer) => partes.push(c));
        doc.on('end', () => ok(Buffer.concat(partes)));
        doc.on('error', ko);
        dibujarInformeIndividual(doc, informe, marca);
        doc.end();
    });
}

async function registrar(fila: {
    school_id: string; jornada_id: string; resultado_id: string; aspirante_id: string;
    via: 'ventana' | 'plantilla' | 'manual'; estado: 'enviado' | 'fallido';
    wa_message_id?: string | null; detalle?: string | null; enviado_por: string;
}) {
    const { error } = await supabase.from('bateria_envios').insert({
        ...fila, canal: 'whatsapp', detalle: fila.detalle ? String(fila.detalle).slice(0, 300) : null,
    });
    return error;
}

// ============================================================================
// POST /api/v1/bateria/aspirantes/:id/whatsapp
// ============================================================================
router.post('/aspirantes/:id/whatsapp', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const cuerpo = Cuerpo.safeParse(req.body ?? {});
        if (!cuerpo.success) return res.status(400).json({ error: 'datos_invalidos' });
        const ctx = await contexto(req, res);
        if (!ctx) return;
        const { aspirante: a, resultadoId, userId } = ctx;

        // Sin repetir por descuido: un segundo envío hay que pedirlo.
        if (!cuerpo.data.reenviar) {
            const { data: previo } = await supabase.from('bateria_envios')
                .select('created_at, via').eq('resultado_id', resultadoId).eq('estado', 'enviado')
                .order('created_at', { ascending: false }).limit(1);
            const ya = ((previo ?? []) as any[])[0];
            if (ya) return res.status(409).json({ error: 'ya_enviado', detalle: 'Este informe ya se envió.', enviado_en: ya.created_at, via: ya.via });
        }

        // Lo mismo que vería una familia con cuenta: cerrado y batería visible.
        const informe = await armarInformeResultado(supabase, resultadoId, { soloVisibleFamilia: true });
        if (!informe) {
            return res.status(409).json({
                error: 'no_visible_familia',
                detalle: 'La batería está configurada para que la familia no vea el informe: tampoco se envía por fuera.',
            });
        }
        const marca = await marcaDe(a.school_id);
        const datos = { deportista: informe.deportista.nombre, escuela: marca.clubName, jornada: informe.jornada.nombre };
        const texto = textoDelInforme(datos);

        // ¿A quién y con qué conversación?
        let telefonoLead: string | null = null;
        if (a.lead_id) {
            const { data: lead } = await supabase.from('school_signup_leads')
                .select('phone').eq('id', a.lead_id).eq('school_id', a.school_id).maybeSingle();
            telefonoLead = (lead as any)?.phone ?? null;
        }
        const candidatos = candidatosDeConversacion(a.telefono, telefonoLead);
        const telManual = aWaId(a.telefono) ? a.telefono : telefonoLead;
        const manual = (motivo: MotivoManual, detalle?: string) => res.status(200).json({
            ok: false, via: 'manual', motivo,
            motivo_texto: TEXTO_MOTIVO_MANUAL[motivo] + (detalle ? ` (${String(detalle).slice(0, 160)})` : ''),
            texto, wa_me: enlaceWaMe(telManual, texto), resultado_id: resultadoId,
        });

        const integracion = await integracionParaEnviar(a.school_id);
        const activa = !!integracion && integracion.status === 'active' && !!integracion.access_token_encrypted;

        let conv: any = null;
        if (activa && candidatos.length) {
            const { data: convs } = await leerConMarca<any[]>((cols) => supabase.from('whatsapp_conversations')
                .select(cols).eq('school_id', a.school_id).in('contact_wa_id', candidatos).limit(10),
                'id, contact_wa_id, integration_id, last_inbound_at');
            conv = ((convs ?? []) as any[])
                .filter((c) => c.integration_id === integracion!.id)
                .sort((x, y) => String(y.last_inbound_at ?? '').localeCompare(String(x.last_inbound_at ?? '')))[0] ?? null;
        }
        const toWaId: string | null = conv?.contact_wa_id ?? candidatos[0] ?? null;

        let plantilla: { language: string } | null = null;
        let consentimiento: Awaited<ReturnType<typeof consentimientoDe>> = 'sin_consentimiento';
        if (activa && toWaId) {
            consentimiento = await consentimientoDe(integracion!.id, toWaId);
            const { data: filasP } = await supabase.from('whatsapp_template_status')
                .select('name, language, category, status, waba_id, components')
                .eq('integration_id', integracion!.id).eq('name', PLANTILLA_INFORME).limit(5);
            const buena = ((filasP ?? []) as any[]).find((f) => f.status === 'APPROVED' && f.waba_id === integracion!.waba_id
                && (!f.category || f.category === 'UTILITY') && plantillaCompatible(f.components));
            plantilla = buena ? { language: String(buena.language) } : null;
        }

        const decision = elegirVia({
            integracionActiva: activa,
            toWaId,
            conversacion: conv ? {
                lastInboundAt: conv.last_inbound_at ?? null,
                personal: esContactoSinContenido(conv.contact_kind, conv.tambien_familia),
            } : null,
            plantillaAprobada: !!plantilla,
            consentimiento,
        });
        if (decision.via === 'manual') return manual(decision.motivo);

        const freno = tomarCupoEnvio(userId, a.school_id);
        if (freno) return res.status(429).json({ error: freno, code: 'RATE_LIMITED' });

        // PDF → Meta (sin URL pública) → mensaje.
        const nombreArchivo = `${archivo('pruebas', informe.deportista.nombre, informe.jornada.fecha_prueba)}.pdf`;
        const buffer = await pdfDelInforme(informe, marca);
        const subida = await uploadMedia(integracion!, { buffer, mime: 'application/pdf', nombre: nombreArchivo });
        const base = { school_id: a.school_id, jornada_id: a.jornada_id, resultado_id: resultadoId, aspirante_id: a.id, enviado_por: userId };
        if (!subida.ok || !subida.mediaId) {
            req.log?.warn({ aspirante: a.id, error: subida.error }, '[bateria-envios] no se pudo subir el PDF a Meta');
            await registrar({ ...base, via: decision.via, estado: 'fallido', detalle: `subida: ${subida.error ?? ''}` });
            return manual('envio_fallido', subida.error);
        }
        const variables = variablesDePlantilla(datos);
        const payload = decision.via === 'ventana'
            ? payloadDeDocumento(toWaId!, subida.mediaId, nombreArchivo, texto)
            : payloadDePlantillaInforme({ toWaId: toWaId!, idioma: plantilla!.language, variables, mediaId: subida.mediaId, nombreArchivo });
        const r = await sendRawPayload(integracion!, payload);
        if (!r.ok) {
            req.log?.warn({ aspirante: a.id, via: decision.via, error: r.error }, '[bateria-envios] WhatsApp rechazó el informe');
            await registrar({ ...base, via: decision.via, estado: 'fallido', detalle: r.error ?? 'error_graph' });
            return manual('envio_fallido', r.error);
        }

        const errReg = await registrar({ ...base, via: decision.via, estado: 'enviado', wa_message_id: r.waMessageId ?? null });
        if (errReg) req.log?.error({ err: errReg, aspirante: a.id }, '[bateria-envios] enviado pero sin registro');
        // Que el buzón muestre lo que le llegó (mismo RPC que el resto del canal).
        if (conv) {
            await supabase.rpc('wa_record_outbound_message', {
                p_conversation_id: conv.id,
                p_integration_id: integracion!.id,
                p_wa_message_id: r.waMessageId || `local-${crypto.randomUUID()}`,
                p_type: decision.via === 'ventana' ? 'document' : 'template',
                p_text_body: `📎 ${nombreArchivo}\n${texto}`,
                p_payload: { manual: true, por: userId, origen: 'bateria_informe', resultado_id: resultadoId, via: decision.via },
                p_ai_generated: false,
                p_to_wa_id: toWaId,
            });
        }
        req.log?.info({ school: a.school_id, aspirante: a.id, via: decision.via, por: userId }, '[bateria-envios] informe enviado');
        return res.status(201).json({ ok: true, via: decision.via, resultado_id: resultadoId });
    } catch (err) {
        next(err);
    }
});

// ============================================================================
// POST /api/v1/bateria/aspirantes/:id/whatsapp/manual
// ============================================================================
router.post('/aspirantes/:id/whatsapp/manual', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const ctx = await contexto(req, res);
        if (!ctx) return;
        const { aspirante: a, resultadoId, userId } = ctx;
        const err = await registrar({
            school_id: a.school_id, jornada_id: a.jornada_id, resultado_id: resultadoId, aspirante_id: a.id,
            via: 'manual', estado: 'enviado', enviado_por: userId,
        });
        if (err) {
            req.log?.error({ err, aspirante: a.id }, '[bateria-envios] no se pudo marcar el envío manual');
            return res.status(500).json({ error: 'no_se_pudo_registrar' });
        }
        return res.status(201).json({ ok: true, via: 'manual', resultado_id: resultadoId });
    } catch (err) {
        next(err);
    }
});

export default router;
