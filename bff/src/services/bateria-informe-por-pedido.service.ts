/**
 * Batería de pruebas — el aspirante escribe «informe» al WhatsApp de la escuela
 * y el bot le responde con su PDF.
 *
 * Por qué existe. El informe a quien no tiene cuenta sale por el WhatsApp de la
 * escuela (routes/bateria-envios.routes), pero Meta no deja escribirle primero
 * a quien nunca escribió ni aceptó avisos: a esos había que mandárselo a mano o
 * pedirles que escribieran y volver a tocar el botón. Con esto la escuela solo
 * anuncia la palabra: el mensaje del aspirante abre la ventana de 24 h y el PDF
 * sale en la misma respuesta.
 *
 * A quién. Al NÚMERO que escribe (Meta autentica el `from`), si es el celular
 * guardado de un aspirante de ESTA escuela o el de su inscripción por el bot.
 * Es el mismo destino al que la escuela lo mandaría con el botón.
 * Qué. Solo resultados CERRADOS de baterías visibles para la familia: lo que la
 * escuela no le muestra a una familia con cuenta tampoco sale por aquí.
 *
 * Devuelve `false` cuando el mensaje no es suyo (el número no es de un
 * aspirante con pruebas, el bot está en modo asistido…): el turno sigue su
 * camino normal. Nunca lanza.
 *
 * Sin dependencias directas de la base ni de Meta: todo entra por `io`, así se
 * prueba sin red y el bot decide cómo entrega (simulación, buzón).
 */
import crypto from 'node:crypto';
import { crearDocBateria, dibujarInformeIndividual, type MarcaBateriaPdf } from '../utils/bateriaPdf';
import type { InformeBateria } from './bateria-informe.service';
import { payloadDeDocumento, soloDigitos, textoDelInforme } from './bateria-envio-whatsapp.service';

/** Cuántos PDF salen por un solo «informe» (hermanos, o dos jornadas). */
export const MAX_INFORMES_POR_PEDIDO = 3;
/** Tope de PDF pedidos por el mismo número en 24 h: cada uno se dibuja y se sube a Meta. */
export const MAX_PEDIDOS_24H = 6;

/** Marca en `bateria_envios.detalle` de lo que salió porque el aspirante lo pidió. */
export const DETALLE_PEDIDO = 'pedido por WhatsApp';

export const TEXTO_INFORME_PENDIENTE =
    'Tu informe de las pruebas todavía no está listo. Apenas la escuela lo cierre, escribe *informe* otra vez y te lo envío por aquí.';
export const TEXTO_INFORME_TOPE =
    'Ya te envié el informe varias veces hoy. Búscalo más arriba en este chat; si no lo encuentras, la escuela te ayuda.';
export const TEXTO_INFORME_FALLO =
    'No pude enviarte el informe en este momento. Ya le avisé a la escuela para que te lo comparta.';

function normalizar(t: string): string {
    return t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
        .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * ¿El mensaje pide el informe de las pruebas? Pura y estricta: la palabra
 * «informe(s)» en un mensaje corto, sin negación y sin hablar de plata («informe
 * de pagos» es del flujo de cobros). «Informe», «mi informe», «quiero el informe
 * de las pruebas», «informe por favor».
 */
export function esPedidoDeInforme(texto: string | null | undefined): boolean {
    const n = normalizar(String(texto ?? ''));
    if (!n || n.length > 80) return false;
    const palabras = n.split(' ');
    if (palabras.length > 9 || !palabras.some((p) => p === 'informe' || p === 'informes')) return false;
    if (/(^| )(no|nunca|jamas)( |$)/.test(n)) return false;
    return !/(^| )(pago|pagos|cobro|cobros|factura|facturas|cuenta|cartera|mensualidad|mensualidades|recibo|recibos)( |$)/.test(n);
}

/**
 * Cómo puede estar guardado el celular de quien escribe. `bateria_aspirantes.telefono`
 * guarda dígitos con o sin «+» y con o sin el 57; el `contact_wa_id` siempre trae el
 * indicativo. Búsqueda exacta por estas variantes (usa el índice por escuela + teléfono).
 */
export function variantesDeTelefono(contactWaId: string): string[] {
    const d = soloDigitos(contactWaId);
    if (!d) return [];
    const out = [d, `+${d}`];
    if (d.length === 12 && d.startsWith('573')) out.push(d.slice(2));
    return out;
}

export interface AspiranteDelNumero {
    id: string; school_id: string; jornada_id: string; nombre: string;
    convertido_a: { subject_type?: string; subject_id?: string } | null;
}
export interface ResultadoDelNumero {
    id: string; subject_type: string; subject_id: string; jornada_id: string; estado: string; created_at?: string | null;
}

/**
 * De los resultados leídos, cuáles son de estos aspirantes (el suyo o, si ya fue
 * admitido, el que pasó al deportista en ESA jornada). Pura. Uno por aspirante:
 * el cerrado si lo hay. `cerrados` va del más reciente al más viejo.
 */
export function elegirResultados(aspirantes: AspiranteDelNumero[], filas: ResultadoDelNumero[]): {
    cerrados: { aspirante: AspiranteDelNumero; resultadoId: string }[]; enBorrador: number;
} {
    const cerrados: { aspirante: AspiranteDelNumero; resultadoId: string; creado: string }[] = [];
    let enBorrador = 0;
    for (const a of aspirantes) {
        const sujetos = [{ st: 'aspirante', sid: a.id }];
        if (a.convertido_a?.subject_type && a.convertido_a?.subject_id) {
            sujetos.push({ st: String(a.convertido_a.subject_type), sid: String(a.convertido_a.subject_id) });
        }
        const suyos = filas.filter((r) => r.jornada_id === a.jornada_id && r.estado !== 'anulado'
            && sujetos.some((s) => s.st === r.subject_type && s.sid === r.subject_id));
        const cerrado = suyos.find((r) => r.estado === 'cerrado');
        if (cerrado) cerrados.push({ aspirante: a, resultadoId: String(cerrado.id), creado: String(cerrado.created_at ?? '') });
        else if (suyos.some((r) => r.estado === 'borrador')) enBorrador += 1;
    }
    cerrados.sort((x, y) => y.creado.localeCompare(x.creado));
    return { cerrados: cerrados.map(({ aspirante, resultadoId }) => ({ aspirante, resultadoId })), enBorrador };
}

export function pdfDelInforme(informe: InformeBateria, marca: MarcaBateriaPdf): Promise<Buffer> {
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

export interface IoPedidoDeInforme {
    /** Cliente con service_role (o su doble en pruebas). */
    db: any;
    /** El embudo de texto del bot (respeta apagado, simulación, anti-repetición). */
    deliver(texto: string, step: string): Promise<void>;
    /** Deja la conversación en el buzón avisando a la escuela. */
    avisarEscuela(detalle: string): Promise<void>;
    /** Simulador del bot: no sale nada real. */
    enSimulacion: boolean;
    /** ¿El bot envía solo (modo auto vigente)? En modo asistido un PDF no puede quedar de borrador. */
    enviaSolo(): Promise<boolean>;
    armarInforme(resultadoId: string): Promise<InformeBateria | null>;
    marca(schoolId: string): Promise<MarcaBateriaPdf>;
    nombreArchivo(informe: InformeBateria): string;
    pdf(informe: InformeBateria, marca: MarcaBateriaPdf): Promise<Buffer>;
    subir(archivo: { buffer: Buffer; mime: string; nombre: string }): Promise<{ ok: boolean; mediaId?: string; error?: string }>;
    enviar(payload: Record<string, unknown>): Promise<{ ok: boolean; waMessageId?: string | null; error?: string }>;
}

export interface PedidoDeInforme {
    integrationId: string; schoolId: string; conversationId: string; contactWaId: string;
}

/** Los aspirantes de la escuela cuyo celular (o el de su inscripción por el bot) es el que escribe. */
async function aspirantesDelNumero(db: any, schoolId: string, contactWaId: string): Promise<AspiranteDelNumero[]> {
    const variantes = variantesDeTelefono(contactWaId);
    const columnas = 'id, school_id, jornada_id, nombre, convertido_a';
    const porId = new Map<string, AspiranteDelNumero>();
    if (variantes.length) {
        const { data } = await db.from('bateria_aspirantes').select(columnas)
            .eq('school_id', schoolId).in('telefono', variantes).limit(20);
        for (const a of (data ?? []) as AspiranteDelNumero[]) porId.set(a.id, a);
    }
    // Inscritos por el bot: el celular quedó en el prospecto (o su alias «wau-…»).
    const { data: leads } = await db.from('school_signup_leads').select('id')
        .eq('school_id', schoolId).in('phone', [...variantes, contactWaId]).limit(20);
    const leadIds = ((leads ?? []) as { id: string }[]).map((l) => l.id);
    if (leadIds.length) {
        const { data } = await db.from('bateria_aspirantes').select(columnas)
            .eq('school_id', schoolId).in('lead_id', leadIds).limit(20);
        for (const a of (data ?? []) as AspiranteDelNumero[]) porId.set(a.id, a);
    }
    return [...porId.values()];
}

export async function atenderPedidoDeInforme(p: PedidoDeInforme, io: IoPedidoDeInforme): Promise<boolean> {
    try {
        const aspirantes = await aspirantesDelNumero(io.db, p.schoolId, p.contactWaId);
        if (!aspirantes.length) return false;

        const sids = [...new Set(aspirantes.flatMap((a) => [a.id, a.convertido_a?.subject_id].filter(Boolean) as string[]))];
        const { data: filas, error } = await io.db.from('bateria_resultados')
            .select('id, subject_type, subject_id, jornada_id, estado, created_at')
            .eq('school_id', p.schoolId).in('subject_id', sids).limit(200);
        if (error) return false;
        const { cerrados, enBorrador } = elegirResultados(aspirantes, (filas ?? []) as ResultadoDelNumero[]);

        if (!cerrados.length) {
            // Presentó pruebas y todavía no se cierran: se le dice. Sin pruebas anotadas no es de este flujo.
            if (!enBorrador) return false;
            await io.deliver(TEXTO_INFORME_PENDIENTE, 'bateria_informe_pendiente');
            return true;
        }

        // Solo lo que una familia con cuenta vería (cerrado + batería visible).
        const listos: { aspirante: AspiranteDelNumero; resultadoId: string; informe: InformeBateria }[] = [];
        for (const c of cerrados.slice(0, MAX_INFORMES_POR_PEDIDO)) {
            const informe = await io.armarInforme(c.resultadoId);
            if (informe) listos.push({ ...c, informe });
        }
        if (!listos.length) return false;

        if (io.enSimulacion) {
            for (const l of listos) await io.deliver(`📎 Informe de ${l.informe.deportista.nombre} (PDF)`, 'bateria_informe_enviado');
            return true;
        }
        // Modo asistido: la escuela aprueba lo que dice el bot y un PDF no se puede dejar de borrador.
        if (!(await io.enviaSolo())) return false;

        const desde = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
        const { data: previos } = await io.db.from('bateria_envios').select('id')
            .eq('school_id', p.schoolId).in('aspirante_id', aspirantes.map((a) => a.id))
            .eq('detalle', DETALLE_PEDIDO).eq('estado', 'enviado').gte('created_at', desde).limit(MAX_PEDIDOS_24H + 1);
        if (((previos ?? []) as unknown[]).length >= MAX_PEDIDOS_24H) {
            await io.deliver(TEXTO_INFORME_TOPE, 'bateria_informe_tope');
            return true;
        }

        let enviados = 0;
        let ultimoError = '';
        for (const l of listos) {
            const marca = await io.marca(p.schoolId);
            const texto = textoDelInforme({ deportista: l.informe.deportista.nombre, escuela: marca.clubName, jornada: l.informe.jornada.nombre });
            const nombreArchivo = io.nombreArchivo(l.informe);
            const base = {
                school_id: p.schoolId, jornada_id: l.aspirante.jornada_id, resultado_id: l.resultadoId,
                aspirante_id: l.aspirante.id, canal: 'whatsapp', via: 'ventana', enviado_por: null,
            };
            const subida = await io.subir({ buffer: await io.pdf(l.informe, marca), mime: 'application/pdf', nombre: nombreArchivo });
            const r = subida.ok && subida.mediaId
                ? await io.enviar(payloadDeDocumento(p.contactWaId, subida.mediaId, nombreArchivo, texto))
                : { ok: false, error: `subida: ${subida.error ?? ''}` };
            if (!r.ok) {
                ultimoError = String(r.error ?? 'error_graph');
                await io.db.from('bateria_envios').insert({ ...base, estado: 'fallido', detalle: `${DETALLE_PEDIDO}: ${ultimoError}`.slice(0, 300) });
                continue;
            }
            enviados += 1;
            const waMessageId = (r as { waMessageId?: string | null }).waMessageId ?? null;
            await io.db.from('bateria_envios').insert({ ...base, estado: 'enviado', wa_message_id: waMessageId, detalle: DETALLE_PEDIDO });
            // Que el buzón muestre lo que le llegó (mismo RPC que el resto del canal).
            await io.db.rpc('wa_record_outbound_message', {
                p_conversation_id: p.conversationId,
                p_integration_id: p.integrationId,
                p_wa_message_id: waMessageId || `local-${crypto.randomUUID()}`,
                p_type: 'document',
                p_text_body: `📎 ${nombreArchivo}\n${texto}`,
                p_payload: { step: 'bateria_informe_enviado', origen: 'bateria_informe', pedido: true, resultado_id: l.resultadoId, via: 'ventana' },
                p_ai_generated: false,
                p_to_wa_id: p.contactWaId,
            });
        }
        if (!enviados) {
            console.warn('[bateria-informe-pedido] no salió ningún informe', { school: p.schoolId, error: ultimoError });
            await io.deliver(TEXTO_INFORME_FALLO, 'bateria_informe_fallo');
            await io.avisarEscuela('Pidió su informe de pruebas por WhatsApp y no se pudo enviar el PDF: enviárselo desde la jornada.');
        }
        return true;
    } catch (err) {
        console.error('[bateria-informe-pedido] error atendiendo el pedido', { school: p.schoolId, err: (err as Error)?.message });
        return false;
    }
}
