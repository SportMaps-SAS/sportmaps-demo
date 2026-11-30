/**
 * Respuestas a una campaña (plan B5 T4): botones `smc:<campaña>:si|luego|baja`
 * y el «no me interesa» corto tras la plantilla. Base en memoria; Graph, push
 * y el lead simulados. Nada sale.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
    t: {} as Record<string, any[]>,
    rpcLlamadas: [] as { fn: string; args: any }[],
    seq: 0,
}));
const est = vi.hoisted(() => ({
    enviados: [] as { to: string; texto: string }[],
    leads: [] as any[],
    tomada: false,
    discreto: false,
    escuelaActiva: false,
}));

vi.mock('../config/supabase', () => {
    function builder(tabla: string) {
        const filtros: ((r: any) => boolean)[] = [];
        let op: 'select' | 'insert' | 'update' | 'upsert' = 'select';
        let payload: any = null;
        let single = false;
        let lim = Infinity;
        const resolver = () => {
            const filas = (db.t[tabla] ??= []);
            if (op === 'insert') {
                const fila = { id: `${tabla}-${++db.seq}`, ...payload };
                if (filas.some((r) => r.id === fila.id)) return { data: null, error: { code: '23505', message: 'duplicate' } };
                filas.push(fila);
                return { data: fila, error: null };
            }
            if (op === 'upsert') { // ON CONFLICT DO NOTHING: duplicado = sin error y sin fila.
                const fila = { id: `${tabla}-${++db.seq}`, ...payload };
                if (filas.some((r) => r.id === fila.id)) return { data: [], error: null };
                filas.push(fila);
                return { data: [fila], error: null };
            }
            const sel = filas.filter((r) => filtros.every((f) => f(r)));
            if (op === 'update') { for (const r of sel) Object.assign(r, payload); return { data: sel, error: null }; }
            const pagina = sel.slice(0, lim);
            return { data: single ? (pagina[0] ?? null) : pagina.map((r) => ({ ...r })), error: null };
        };
        const api: any = {
            select: () => api,
            eq: (c: string, v: any) => { filtros.push((r) => r[c] === v); return api; },
            in: (c: string, vs: any[]) => { filtros.push((r) => vs.includes(r[c])); return api; },
            is: (c: string, v: any) => { filtros.push((r) => (r[c] ?? null) === v); return api; },
            order: () => api,
            limit: (n: number) => { lim = n; return api; },
            insert: (p: any) => { op = 'insert'; payload = p; return api; },
            update: (p: any) => { op = 'update'; payload = p; return api; },
            upsert: (p: any) => { op = 'upsert'; payload = p; return api; },
            maybeSingle: () => { single = true; return api; },
            then: (ok: any, ko: any) => Promise.resolve(resolver()).then(ok, ko),
        };
        return api;
    }
    return {
        supabase: {
            from: (t: string) => builder(t),
            rpc: (fn: string, args: any) => { db.rpcLlamadas.push({ fn, args }); return Promise.resolve({ data: null, error: null }); },
        },
    };
});
vi.mock('./whatsapp.service', () => ({
    sendTextMessage: vi.fn(async (_i: any, to: string, texto: string) => { est.enviados.push({ to, texto }); return { ok: true, waMessageId: `wamid.r${est.enviados.length}` }; }),
    sendInteractiveButtons: vi.fn(async (_i: any, to: string, texto: string, botones: any[]) => {
        est.enviados.push({ to, texto, botones: botones.map((b) => b.title), ids: botones.map((b) => b.id) });
        return { ok: true, waMessageId: `wamid.r${est.enviados.length}` };
    }),
    sendRawPayload: vi.fn(),
    decryptToken: () => 't',
}));
vi.mock('./whatsapp-tomada.service', () => ({ conversacionTomada: vi.fn(async () => est.tomada) }));
vi.mock('./whatsapp-modo-discreto', async () => {
    const real = await vi.importActual<typeof import('./whatsapp-modo-discreto')>('./whatsapp-modo-discreto');
    return { ...real, modoDiscreto: () => est.discreto, escuelaActiva: vi.fn(async () => est.escuelaActiva) };
});
vi.mock('./whatsapp-prospecto-lead.service', () => ({
    registrarLeadDeProspecto: vi.fn(async (p: any) => { est.leads.push(p); return { leadId: 'lead-1', creado: true }; }),
}));
vi.mock('./push.service', () => ({ sendToUser: vi.fn(async () => ({ sent: 1 })) }));
// Venta de un servicio tras el «Sí» (frente A): cuentas, afiliado y esperado B4 simulados.
const venta = vi.hoisted(() => ({ esperados: [] as any[] }));
vi.mock('./whatsapp-medios-de-pago.service', () => ({
    mediosDePago: vi.fn(async () => ({ cuentas: [{ tipo: 'Nequi', numero: '3194505150', titular: 'Iván Sossa' }] })),
}));
vi.mock('./wa-afiliado.service', () => ({ esAfiliado: vi.fn(async () => ({ afiliado: false })) }));
vi.mock('./wa-concepto-esperado.service', () => ({
    registrarConceptoEsperado: vi.fn(async (_s: string, _t: string, c: any) => { venta.esperados.push(c); return true; }),
}));
vi.mock('./plataforma-wa.service', () => ({
    adminsDeEscuela: vi.fn(async () => new Set(['admin-1'])),
    nombreDeEscuela: vi.fn(async () => 'Monster´s Volley Club'),
}));

import {
    atenderRespuestaDeCampana, esNoMeInteresa, esPosibleRespuestaDeCampana, parsearBotonDeCampana, TEXTO_LUEGO,
    TEXTO_NO_INTERESA, TEXTO_CAMPANA_TERMINADA, PASO_CAMPANA_TERMINADA,
} from './whatsapp-campana-respuesta.service';

const ESC = 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
const CAMP = '11111111-1111-4111-8111-111111111111';
const INTEG = { id: 'integ-monster', school_id: ESC, phone_number_id: 'pn', access_token_encrypted: 'x' } as any;
const TEL = '573001112233';
let n = 0;
const boton = (accion: string, campana = CAMP) => ({
    type: 'button', textBody: 'x', botonId: `smc:${campana}:${accion}`, contactWaId: TEL, contactName: 'Carolina Ruiz',
    waMessageId: `wamid.in${++n}`, phoneNumberId: 'pn', waTimestamp: new Date().toISOString(), raw: {},
}) as any;
const texto = (t: string) => ({ ...boton('si'), type: 'text', textBody: t, botonId: null }) as any;

beforeEach(() => {
    n = 0; db.seq = 0; db.rpcLlamadas = [];
    est.enviados = []; est.leads = []; est.tomada = false; est.discreto = false; est.escuelaActiva = false;
    db.t = {
        whatsapp_campanas: [{
            id: CAMP, school_id: ESC, integration_id: INTEG.id, nombre: 'Cierre 2026',
            respuesta_si: '¡Genial! Te cuento: noviembre gratis si te matriculas antes del 30…',
        }],
        whatsapp_campana_envios: [{ id: 'env-1', campana_id: CAMP, contact_wa_id: TEL, estado: 'enviado' }],
        whatsapp_audiencia: [{ integration_id: INTEG.id, contact_wa_id: TEL, excluido: null }],
        whatsapp_conversations: [{ id: 'conv-1', status: 'closed' }],
        whatsapp_messages: [
            { conversation_id: 'conv-1', direction: 'inbound', text_body: 'Hola' },
            { conversation_id: 'conv-1', direction: 'inbound', text_body: 'Quiero una clase de prueba para mi hija' },
        ],
        notifications: [],
        // (2026-11-27) Interruptor único: asistente encendido.
        whatsapp_settings: [{ integration_id: INTEG.id, ai_enabled: true }],
    };
});

describe('filtros puros', () => {
    it('parsea smc:<uuid>:si|luego|baja y nada más', () => {
        expect(parsearBotonDeCampana(`smc:${CAMP}:si`)).toEqual({ campanaId: CAMP, accion: 'si' });
        expect(parsearBotonDeCampana(`smc:${CAMP}:baja`)).toEqual({ campanaId: CAMP, accion: 'baja' });
        expect(parsearBotonDeCampana(`smc:${CAMP}:otra`)).toBeNull();
        expect(parsearBotonDeCampana(`smc:no-es-uuid:si`)).toBeNull();
        expect(parsearBotonDeCampana(`smc:${CAMP}:si:extra`)).toBeNull();
        expect(parsearBotonDeCampana('sm_cc_confirmar')).toBeNull();
        expect(parsearBotonDeCampana(null)).toBeNull();
    });

    it('«no me interesa» corto sí; con más contexto no (sigue el bot)', () => {
        for (const t of ['No me interesa', 'no gracias', 'No más', 'No me escriban más', 'No estoy interesada 🙏', 'Dejen de escribirme']) {
            expect(esNoMeInteresa(t)).toBe(true);
        }
        for (const t of ['Sí me interesa', 'No me interesa la clínica pero sí las clases para mi hija de 9 años', 'Hola', '']) {
            expect(esNoMeInteresa(t)).toBe(false);
        }
    });

    it('el webhook solo pregunta por botones smc: o por la frase', () => {
        expect(esPosibleRespuestaDeCampana({ type: 'button', textBody: 'Sí, cuéntame', botonId: `smc:${CAMP}:si` })).toBe(true);
        expect(esPosibleRespuestaDeCampana({ type: 'interactive', textBody: 'Confirmar', botonId: 'sm_cc_confirmar' })).toBe(false);
        expect(esPosibleRespuestaDeCampana({ type: 'text', textBody: 'Hola, buenas tardes', botonId: null })).toBe(false);
        expect(esPosibleRespuestaDeCampana({ type: 'text', textBody: 'No me interesa', botonId: null })).toBe(true);
        expect(esPosibleRespuestaDeCampana({ type: 'audio', textBody: 'No me interesa', botonId: null })).toBe(false);
    });
});

describe('(2026-11-27) interruptor único: con el asistente apagado no se le contesta nada a nadie', () => {
    it('«Sí» con el bot apagado → no_aplica: sin texto, sin lead, sin envío marcado', async () => {
        db.t.whatsapp_settings[0].ai_enabled = false;
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('no_aplica');
        expect(est.enviados).toHaveLength(0);
        expect(est.leads).toHaveLength(0);
        expect(db.t.whatsapp_campana_envios[0].estado).toBe('enviado');
    });

    it('«No recibir más» con el bot apagado → la baja se registra, pero SIN mensaje de confirmación', async () => {
        db.t.whatsapp_settings[0].ai_enabled = false;
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('baja') })).toBe('baja');
        expect(db.rpcLlamadas.some((l) => l.fn === 'wa_registrar_baja_promos')).toBe(true);
        expect(db.t.whatsapp_audiencia[0].excluido).toBe('baja');
        expect(db.t.whatsapp_campana_envios[0].estado).toBe('baja');
        expect(est.enviados).toHaveLength(0);
    });

    it('«no me interesa» y «Más adelante» con el bot apagado → no_aplica, nada sale', async () => {
        db.t.whatsapp_settings[0].ai_enabled = false;
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('luego') })).toBe('no_aplica');
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: texto('No me interesa') })).toBe('no_aplica');
        expect(est.enviados).toHaveLength(0);
    });

    it('sin fila de ajustes = apagado', async () => {
        db.t.whatsapp_settings = [];
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('no_aplica');
        expect(est.enviados).toHaveLength(0);
    });
});

describe('(2026-11-27, R05) campaña sin vencimiento: su oferta no se responde pasados los días', () => {
    it('aprobada hace 45 días y sin vence_at → no sale su respuesta_si (línea neutra)', async () => {
        db.t.whatsapp_campanas[0].aprobada_at = new Date(Date.now() - 45 * 86_400_000).toISOString();
        await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') });
        expect(est.enviados.map((e) => e.texto).join(' ')).not.toContain('noviembre gratis');
    });

    it('aprobada hace 5 días y sin vence_at → sí sale', async () => {
        db.t.whatsapp_campanas[0].aprobada_at = new Date(Date.now() - 5 * 86_400_000).toISOString();
        await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') });
        expect(est.enviados.map((e) => e.texto).join(' ')).toContain('noviembre gratis');
    });
});

describe('botones', () => {
    it('«No recibir más» → baja de promociones con el wamid, fuera de la audiencia, envío baja y confirmación (aun con la escuela escribiendo)', async () => {
        est.discreto = true; est.escuelaActiva = true;
        const msg = boton('baja');
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg })).toBe('baja');
        const baja = db.rpcLlamadas.find((l) => l.fn === 'wa_registrar_baja_promos')!;
        expect(baja.args).toEqual({ p_integration_id: INTEG.id, p_school_id: ESC, p_contact_wa_id: TEL, p_ref: msg.waMessageId });
        expect(db.t.whatsapp_audiencia[0].excluido).toBe('baja');
        expect(db.t.whatsapp_campana_envios[0].estado).toBe('baja');
        expect(est.enviados).toHaveLength(1);
        // Lo que se le promete: no más PROMOCIONES; los avisos de pago siguen.
        expect(est.enviados[0].texto).toMatch(/no volverás a recibir promociones de Monster´s Volley Club/);
        expect(est.enviados[0].texto).toMatch(/esos avisos sí te siguen llegando/);
        expect(est.enviados[0].texto).not.toMatch(/mensajes automáticos/);
        const saliente = db.rpcLlamadas.find((l) => l.fn === 'wa_record_outbound_message')!;
        expect(saliente.args.p_payload).toMatchObject({ step: 'opt_out_confirmado', automatico: true });

        // Segundo toque: la baja se reafirma, pero no se repite la confirmación.
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('baja') })).toBe('repetido');
        expect(db.rpcLlamadas.filter((l) => l.fn === 'wa_registrar_baja_promos')).toHaveLength(2);
        expect(est.enviados).toHaveLength(1);
    });

    it('«No recibir más» NO es la baja total: nunca llama wa_register_optin; registra wa_registrar_baja_promos con el wamid como p_ref', async () => {
        const msg = boton('baja');
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg })).toBe('baja');
        expect(db.rpcLlamadas.some((l) => l.fn === 'wa_register_optin')).toBe(false);
        expect(db.rpcLlamadas.filter((l) => l.fn === 'wa_registrar_baja_promos').map((l) => l.args)).toEqual([
            { p_integration_id: INTEG.id, p_school_id: ESC, p_contact_wa_id: TEL, p_ref: msg.waMessageId },
        ]);
        expect(msg.waMessageId).toMatch(/^wamid\./);
        // Ninguna RPC de este turno lleva un opt-out total.
        expect(db.rpcLlamadas.some((l) => l.args?.p_opt_out === true)).toBe(false);
    });

    it('«No recibir más» de una campaña que ya no existe: la baja de promociones se registra igual', async () => {
        const OTRA = '22222222-2222-4222-8222-222222222222';
        const msg = boton('baja', OTRA);
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg })).toBe('baja');
        expect(db.rpcLlamadas.find((l) => l.fn === 'wa_registrar_baja_promos')!.args).toMatchObject({ p_contact_wa_id: TEL, p_ref: msg.waMessageId });
        expect(db.t.whatsapp_audiencia[0].excluido).toBe('baja');
        // El envío de la campaña que sí existe no se toca.
        expect(db.t.whatsapp_campana_envios[0].estado).toBe('enviado');
        expect(est.enviados).toHaveLength(1);
    });

    it('«Más adelante» → respondio_luego y un texto corto', async () => {
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('luego') })).toBe('luego');
        expect(db.t.whatsapp_campana_envios[0].estado).toBe('respondio_luego');
        expect(est.enviados.map((e) => e.texto)).toEqual([TEXTO_LUEGO]);
    });

    it('«Sí» → respuesta aprobada, lead con los mensajes de intención, buzón abierto y aviso; el segundo toque no repite', async () => {
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
        expect(db.t.whatsapp_campana_envios[0].estado).toBe('respondio_si');
        expect(est.enviados.map((e) => e.texto)).toEqual(['¡Genial! Te cuento: noviembre gratis si te matriculas antes del 30…']);
        expect(est.leads).toHaveLength(1);
        expect(est.leads[0]).toMatchObject({
            schoolId: ESC, conversationId: 'conv-1', contactWaId: TEL, estado: 'nuevo',
            textos: ['Quiero una clase de prueba para mi hija'],
        });
        expect(db.t.whatsapp_conversations[0].status).toBe('open');
        expect(db.t.notifications).toHaveLength(1);
        expect(db.t.notifications[0]).toMatchObject({
            user_id: 'admin-1', title: expect.stringMatching(/Carolina Ruiz .* respondió «Sí»/), link: '/whatsapp?conversacion=conv-1',
        });

        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('repetido');
        expect(est.enviados).toHaveLength(1);
        expect(db.t.notifications).toHaveLength(1);
    });

    it('caso 5 (Monster 11-09): «Sí» a la campaña de la clínica → el texto de la escuela con [Separar mi cupo] [Ver detalles] [Hablar con alguien]; el pago sale al tocar «Separar»', async () => {
        venta.esperados = [];
        const ITEM = '16766d2e-f8b0-4285-88e3-b1e67dda6d45';
        db.t.school_tournament_items = [{
            id: ITEM, school_id: ESC, name: 'Clínica de armadores y atacantes', kind: 'clase_extra',
            price: '300000.00', active: true, event_id: null, starts_at: '2099-11-21T05:00:00Z', ends_at: '2099-11-23T04:59:00Z',
            allow_installments: true, abono_minimo_pct: 50, precio_afiliado: null, precios_por_fecha: null, opciones: null,
        }];
        db.t.whatsapp_campanas[0].nombre = 'Clínica de armadores';
        db.t.whatsapp_campanas[0].respuesta_si = '🏐 ¡CLÍNICA DE ARMADORES Y ATACANTES MONSTER’S VOLLEY! 21 y 22 de noviembre. '
            + 'Preventa: $300.000 hasta el 10 de noviembre. ¿Qué quieres hacer?';
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
        // UN mensaje: el texto de la escuela con los tres botones (los datos de pago, al tocar «Separar mi cupo»).
        expect(est.enviados).toHaveLength(1);
        expect(est.enviados[0].texto).toContain('CLÍNICA DE ARMADORES');
        expect(est.enviados[0].botones).toEqual(['Separar mi cupo', 'Ver detalles', 'Hablar con alguien']);
        expect(est.enviados[0].ids).toEqual([`vs:${ITEM}:separar`, `vs:${ITEM}:detalles`, `vs:${ITEM}:humano`]);
        const salientes = db.rpcLlamadas.filter((l) => l.fn === 'wa_record_outbound_message');
        expect(salientes[0].args.p_type).toBe('interactive');
        expect(salientes[0].args.p_payload).toMatchObject({ step: 'campana_respuesta_si', campana_id: CAMP, venta_servicio_id: ITEM });
        // El lead queda con el servicio y el esperado B4 desde el «Sí»: un comprobante sin tocar botones crea el cobro de la clínica.
        expect(est.leads[0]).toMatchObject({ servicio: { id: ITEM, tipo: 'clase_extra' } });
        expect(venta.esperados).toEqual([{ motivo: 'clase_extra', leadId: 'lead-1', venceEn: '2099-11-23T04:59:00Z' }]);
    });

    it('«Sí» con un texto de la escuela más largo de lo que Meta deja bajo botones → el texto y, aparte, «¿Qué quieres hacer?» con los botones', async () => {
        const ITEM = '16766d2e-f8b0-4285-88e3-b1e67dda6d45';
        db.t.school_tournament_items = [{
            id: ITEM, school_id: ESC, name: 'Clínica de armadores y atacantes', kind: 'clase_extra',
            price: '300000.00', active: true, event_id: null, starts_at: '2099-11-21T05:00:00Z', ends_at: '2099-11-23T04:59:00Z',
            allow_installments: true, abono_minimo_pct: 50, precio_afiliado: null, precios_por_fecha: null, opciones: null,
        }];
        db.t.whatsapp_campanas[0].nombre = 'Clínica de armadores';
        db.t.whatsapp_campanas[0].respuesta_si = 'CLÍNICA DE ARMADORES Y ATACANTES. ' + 'Texto largo de la escuela. '.repeat(60);
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
        expect(est.enviados).toHaveLength(2);
        expect(est.enviados[0].botones).toBeUndefined();
        expect(est.enviados[1]).toMatchObject({ texto: '¿Qué quieres hacer? 👇', botones: ['Separar mi cupo', 'Ver detalles', 'Hablar con alguien'] });
    });

    it('«Sí» con la escuela escribiendo (modo discreto) o tomada: no sale el texto, pero quedan lead y aviso', async () => {
        est.discreto = true; est.escuelaActiva = true;
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
        expect(est.enviados).toHaveLength(0);
        expect(est.leads).toHaveLength(1);
        expect(db.t.notifications).toHaveLength(1);
    });

    it('un smc: de la campaña de OTRA escuela no se atiende', async () => {
        db.t.whatsapp_campanas[0].integration_id = 'integ-otra';
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('no_aplica');
        expect(est.enviados).toHaveLength(0);
        expect(db.t.whatsapp_campana_envios[0].estado).toBe('enviado');
    });
});

describe('«Sí» a una retoma de convocatorias (filtro.destino, Monster 2026-11-26)', () => {
    it('arranca la convocatoria guiada después del texto de la escuela; lead y aviso igual', async () => {
        Object.assign(db.t.whatsapp_campanas[0], { filtro: { destino: 'convocatorias' }, respuesta_si: '¡Qué bueno! Te hago unas preguntas.' });
        const iniciar = vi.fn(async () => true);
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si'), iniciarConvocatoria: iniciar })).toBe('si');
        expect(iniciar).toHaveBeenCalledTimes(1);
        expect(est.enviados.map((e) => e.texto)).toEqual(['¡Qué bueno! Te hago unas preguntas.']);
        expect(est.leads).toHaveLength(1);
        expect(db.t.notifications).toHaveLength(1);
        expect(db.t.whatsapp_campana_envios[0].estado).toBe('respondio_si');
    });

    it('sin texto de la escuela: solo la convocatoria guiada; sin convocatorias vigentes, la línea neutra para la escuela', async () => {
        Object.assign(db.t.whatsapp_campanas[0], { filtro: { destino: 'convocatorias' }, respuesta_si: null });
        const iniciar = vi.fn(async () => true);
        await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si'), iniciarConvocatoria: iniciar });
        expect(iniciar).toHaveBeenCalledTimes(1);
        expect(est.enviados).toHaveLength(0);

        db.t.whatsapp_campana_envios[0].estado = 'enviado';
        const sinOfertas = vi.fn(async () => false);
        await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si'), iniciarConvocatoria: sinOfertas });
        expect(est.enviados.map((e) => e.texto)).toEqual([TEXTO_CAMPANA_TERMINADA]);
    });

    // (Auditoría 2026-11-26, bug 3) Con el Vacacional EN VENTA, el texto de la retoma («…tu experiencia en el voleibol»,
    // «después del vacacional…») calzaba con él: `item` dejaba de ser null y el «Sí» salía como la venta del Vacacional
    // (marca de venta y [Separar mi cupo]) en vez de la convocatoria guiada.
    describe('con el Vacacional de voleibol EN VENTA (fixture real de Monster)', () => {
        const VAC = 'fff41827-cd2f-404a-b0ff-f42dc66c59a8';
        const dias = (k: number) => new Date(Date.now() + k * 86_400_000).toISOString();
        beforeEach(() => {
            venta.esperados = [];
            db.t.school_tournament_items = [{
                id: VAC, school_id: ESC, name: 'Vacacional de voleibol — Sede Suba', kind: 'vacacional',
                price: '100000.00', active: true, event_id: null, starts_at: dias(-9), ends_at: dias(15),
                allow_installments: false, abono_minimo_pct: null, precio_afiliado: null, precios_por_fecha: null,
                opciones: [{ clave: '1', precio: 100000, etiqueta: '1 semana', precio_afiliado: 80000 }],
            }];
        });
        const RETOMAS: [string, string][] = [
            ['Retoma convocatorias 2027 — Monster´s Volley', '¡Queremos conocerte y conocer tu experiencia en el voleibol! Para orientarte hacia la convocatoria que mejor se adapte a tu perfil, te hago unas preguntas.'],
            ['Retoma convocatorias — familias del vacacional', '¡Gracias por acompañarnos en el Vacacional de voleibol — Sede Suba! En diciembre abrimos convocatorias para los equipos 2027: te hago unas preguntas.'],
        ];
        for (const [nombre, respuesta_si] of RETOMAS) {
            it(`«${nombre}» → la convocatoria guiada, nunca la venta del Vacacional`, async () => {
                Object.assign(db.t.whatsapp_campanas[0], { filtro: { destino: 'convocatorias' }, nombre, respuesta_si, estado: 'enviada', vence_at: null, servicio_id: null });
                const iniciar = vi.fn(async () => true);
                expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si'), iniciarConvocatoria: iniciar })).toBe('si');
                expect(iniciar).toHaveBeenCalledTimes(1);
                expect(est.enviados.map((e) => e.texto)).toEqual([respuesta_si]);
                expect(est.enviados.every((e) => !e.botones)).toBe(true);
                const pagos = db.rpcLlamadas.filter((l) => l.fn === 'wa_record_outbound_message').map((l) => l.args.p_payload);
                expect(pagos.every((pl) => pl.venta_servicio_id === undefined)).toBe(true);
                expect(venta.esperados).toHaveLength(0);
            });
        }
    });

    it('una campaña sin destino no arranca la convocatoria aunque el webhook la inyecte', async () => {
        const iniciar = vi.fn(async () => true);
        await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si'), iniciarConvocatoria: iniciar });
        expect(iniciar).not.toHaveBeenCalled();
        expect(est.enviados).toHaveLength(1);
    });
});

describe('«Sí» a una campaña cuya oferta ya terminó (Monster 2026-11-25: «la clínica tampoco debe salir»)', () => {
    const ITEM = '16766d2e-f8b0-4285-88e3-b1e67dda6d45';
    const VAC = '33333333-3333-4333-8333-333333333333';
    const dias = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
    const TEXTO_CLINICA = '🏐 ¡CLÍNICA DE ARMADORES Y ATACANTES MONSTER’S VOLLEY! 21 y 22 de noviembre. Preventa: $300.000. ¿Qué quieres hacer?';
    // La clínica pasó y la escuela la apagó (active=false); el vacacional sigue en venta.
    const clinicaApagada = () => ({
        id: ITEM, school_id: ESC, name: 'Clínica de armadores y atacantes', kind: 'clase_extra',
        price: '300000.00', active: false, event_id: null, starts_at: dias(-4), ends_at: dias(-3),
        allow_installments: true, abono_minimo_pct: 50, precio_afiliado: null, precios_por_fecha: null, opciones: null,
    });
    const vacacional = () => ({
        id: VAC, school_id: ESC, name: 'Vacacional de voleibol — Sede Suba', kind: 'vacacional',
        price: '400000.00', active: true, event_id: null, starts_at: dias(-8), ends_at: dias(16),
        allow_installments: false, abono_minimo_pct: null, precio_afiliado: null, precios_por_fecha: null, opciones: null,
    });
    const sinVentaNiRespuesta = () => {
        const textos = est.enviados.map((e) => e.texto).join('\n');
        expect(textos).not.toMatch(/cl[ií]nica|armadores|300\.000|noviembre|Separar mi cupo/i);
        expect(est.enviados.every((e) => !e.botones)).toBe(true);
        expect(est.leads).toHaveLength(0);
        expect(venta.esperados).toHaveLength(0);
    };

    beforeEach(() => {
        venta.esperados = [];
        db.t.school_tournament_items = [clinicaApagada(), vacacional()];
        Object.assign(db.t.whatsapp_campanas[0], {
            nombre: 'Clínica de armadores · Sede Norte', respuesta_si: TEXTO_CLINICA, estado: 'terminada', vence_at: null, servicio_id: null,
        });
    });

    it('campaña terminada de la clínica APAGADA (sin servicio_id: por su texto) → no sale su respuesta: línea neutra, envío marcado, buzón abierto y aviso', async () => {
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
        expect(est.enviados.map((e) => e.texto)).toEqual([TEXTO_CAMPANA_TERMINADA]);
        sinVentaNiRespuesta();
        expect(db.t.whatsapp_campana_envios[0]).toMatchObject({ estado: 'respondio_si', respondido_at: expect.any(String) });
        expect(db.t.whatsapp_conversations[0].status).toBe('open');
        const saliente = db.rpcLlamadas.find((l) => l.fn === 'wa_record_outbound_message')!;
        expect(saliente.args.p_payload).toMatchObject({
            step: PASO_CAMPANA_TERMINADA, campana_id: CAMP, oferta_terminada: 'servicio_no_vigente', servicio_no_vigente: ITEM,
            pendiente_escuela: expect.stringContaining('ya terminó'),
        });
        expect(saliente.args.p_payload.venta_servicio_id).toBeUndefined();
        expect(db.t.notifications).toHaveLength(1);
        expect(db.t.notifications[0]).toMatchObject({
            user_id: 'admin-1', link: '/whatsapp?conversacion=conv-1',
            title: expect.stringMatching(/respondió «Sí» a una campaña que ya terminó/),
            message: expect.stringMatching(/ya no está vigente.*No se le envió la respuesta de la campaña/),
        });
        // Segundo toque: nada más.
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('repetido');
        expect(est.enviados).toHaveLength(1);
        expect(db.t.notifications).toHaveLength(1);
    });

    it('igual con la campaña CANCELADA y sin vence_at (la preventa de la clínica)', async () => {
        Object.assign(db.t.whatsapp_campanas[0], {
            nombre: 'Clínica de armadores y atacantes — preventa', estado: 'cancelada',
            respuesta_si: '¡Hola! 🏐 Gracias por responder.\n\n*Clínica de Armadores y Atacantes* · sábado 21 de noviembre…',
        });
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
        expect(est.enviados.map((e) => e.texto)).toEqual([TEXTO_CAMPANA_TERMINADA]);
        sinVentaNiRespuesta();
    });

    it('servicio_id de la campaña apagado → neutra aunque su texto calce con otro servicio EN VENTA (el texto era de aquel)', async () => {
        Object.assign(db.t.whatsapp_campanas[0], {
            nombre: 'Promo de noviembre', servicio_id: ITEM,
            respuesta_si: '¡Genial! Vacacional de voleibol en la Sede Suba y la clínica del 21. Preventa: $300.000',
        });
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
        expect(est.enviados.map((e) => e.texto)).toEqual([TEXTO_CAMPANA_TERMINADA]);
        expect(est.leads).toHaveLength(0);
        expect(db.rpcLlamadas.find((l) => l.fn === 'wa_record_outbound_message')!.args.p_payload)
            .toMatchObject({ oferta_terminada: 'servicio_no_vigente', servicio_no_vigente: ITEM });
    });

    it('campaña que no vende un servicio, terminada (con vence_at vencido o sin él) → neutra; activa y sin vencer → su texto, como siempre', async () => {
        db.t.school_tournament_items = [];
        const TEXTO = '¡Genial! 20 % en la matrícula hasta el 30 de noviembre.';
        Object.assign(db.t.whatsapp_campanas[0], { nombre: 'Matrícula con 20 %', respuesta_si: TEXTO, vence_at: dias(-1) });
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
        expect(est.enviados.map((e) => e.texto)).toEqual([TEXTO_CAMPANA_TERMINADA]);
        expect(db.rpcLlamadas.find((l) => l.fn === 'wa_record_outbound_message')!.args.p_payload)
            .toMatchObject({ step: PASO_CAMPANA_TERMINADA, oferta_terminada: 'vencida' });
        expect(db.t.notifications[0].message).toMatch(/la campaña ya terminó o venció/);

        const otraVez = (cambios: Record<string, unknown>) => {
            est.enviados = []; est.leads = []; db.rpcLlamadas = []; db.t.notifications = [];
            db.t.whatsapp_campana_envios[0].estado = 'enviado';
            Object.assign(db.t.whatsapp_campanas[0], cambios);
        };
        // Terminada sin vence_at: tampoco sale su texto.
        otraVez({ vence_at: null });
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
        expect(est.enviados.map((e) => e.texto)).toEqual([TEXTO_CAMPANA_TERMINADA]);
        // Enviándose pero con vence_at vencido: tampoco.
        otraVez({ estado: 'enviando', vence_at: dias(-1) });
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
        expect(est.enviados.map((e) => e.texto)).toEqual([TEXTO_CAMPANA_TERMINADA]);
        // Activa y sin vencer: su texto, lead y aviso, exactamente como hoy.
        otraVez({ estado: 'enviando', vence_at: dias(5) });
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
        expect(est.enviados.map((e) => e.texto)).toEqual([TEXTO]);
        expect(est.leads).toHaveLength(1);
    });

    describe('su servicio SÍ está en venta', () => {
        const TEXTO_VIEJO = '¡Genial! 🏐 El Vacacional de voleibol de la Sede Suba con 5 % hasta el jueves. ¿Qué quieres hacer?';
        const SALUDO = '¿Te ayudo con algo del Vacacional de voleibol — Sede Suba? Si quieres separar tu cupo, te paso los datos.';
        const venderVacacional = () => {
            expect(est.enviados).toHaveLength(1);
            expect(est.enviados[0].ids).toEqual([`vs:${VAC}:separar`, `vs:${VAC}:detalles`, `vs:${VAC}:humano`]);
            expect(est.leads[0]).toMatchObject({ servicio: { id: VAC, tipo: 'vacacional' } });
            expect(venta.esperados).toHaveLength(1);
            expect(db.t.notifications[0].title).toMatch(/respondió «Sí»$/);
        };
        beforeEach(() => {
            Object.assign(db.t.whatsapp_campanas[0], { nombre: 'Vacacional de voleibol', servicio_id: VAC, respuesta_si: TEXTO_VIEJO });
        });

        it('campaña TERMINADA → el saludo genérico de la venta con sus botones, NUNCA su texto viejo; lead y esperado como siempre', async () => {
            expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
            venderVacacional();
            expect(est.enviados[0].texto).toBe(SALUDO);
            expect(est.enviados[0].texto).not.toContain('5 %');
            expect(db.rpcLlamadas.find((l) => l.fn === 'wa_record_outbound_message')!.args.p_payload)
                .toMatchObject({ step: 'campana_respuesta_si', venta_servicio_id: VAC, respuesta_campana_omitida: true });
        });

        it('campaña CANCELADA o con vence_at vencido → igual, el saludo genérico', async () => {
            for (const cambios of [{ estado: 'cancelada', vence_at: null }, { estado: 'enviando', vence_at: dias(-1) }]) {
                est.enviados = []; est.leads = []; venta.esperados = []; db.rpcLlamadas = []; db.t.notifications = [];
                db.t.whatsapp_campana_envios[0].estado = 'enviado';
                Object.assign(db.t.whatsapp_campanas[0], cambios);
                expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
                venderVacacional();
                expect(est.enviados[0].texto).toBe(SALUDO);
            }
        });

        it('regresión: campaña ACTIVA y sin vencer → su texto con los botones de venta, lead y esperado (exactamente como hoy)', async () => {
            Object.assign(db.t.whatsapp_campanas[0], { estado: 'enviando', vence_at: dias(3) });
            expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('si') })).toBe('si');
            venderVacacional();
            expect(est.enviados[0].texto).toBe(TEXTO_VIEJO);
            const payload = db.rpcLlamadas.find((l) => l.fn === 'wa_record_outbound_message')!.args.p_payload;
            expect(payload).toMatchObject({ step: 'campana_respuesta_si', venta_servicio_id: VAC });
            expect(payload.respuesta_campana_omitida).toBeUndefined();
        });
    });


    it('«Más adelante» y «No recibir más» de una campaña terminada siguen igual (la baja SIEMPRE se confirma)', async () => {
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('luego') })).toBe('luego');
        expect(est.enviados.map((e) => e.texto)).toEqual([TEXTO_LUEGO]);
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: boton('baja') })).toBe('baja');
        expect(est.enviados).toHaveLength(2);
        expect(est.enviados[1].texto).toMatch(/no volverás a recibir promociones/);
        expect(db.t.whatsapp_campana_envios[0].estado).toBe('baja');
        expect(db.rpcLlamadas.some((l) => l.fn === 'wa_registrar_baja_promos')).toBe(true);
    });
});

describe('«no me interesa» en texto', () => {
    const plantilla = (horas: number, step = 'campana') => ({
        conversation_id: 'conv-1', direction: 'outbound', payload: { step, campana_id: CAMP },
        created_at: new Date(Date.now() - horas * 3600_000).toISOString(),
    });

    it('tras la plantilla (< 72 h) → excluido no_interesa y un «entendido»', async () => {
        db.t.whatsapp_messages = [plantilla(5)];
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: texto('No me interesa, gracias') })).toBe('no_interesa');
        expect(db.t.whatsapp_audiencia[0].excluido).toBe('no_interesa');
        expect(db.t.whatsapp_campana_envios[0]).toMatchObject({ motivo: 'no_interesa', estado: 'enviado' });
        expect(est.enviados.map((e) => e.texto)).toEqual([TEXTO_NO_INTERESA]);
    });

    it('si lo último no fue la campaña, o fue hace más de 72 h: camino de siempre', async () => {
        db.t.whatsapp_messages = [plantilla(5, 'cobro_vence_hoy')];
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: texto('No me interesa') })).toBe('no_aplica');
        db.t.whatsapp_messages = [plantilla(80)];
        expect(await atenderRespuestaDeCampana({ integration: INTEG, conversationId: 'conv-1', msg: texto('No me interesa') })).toBe('no_aplica');
        expect(db.t.whatsapp_audiencia[0].excluido).toBeNull();
        expect(est.enviados).toHaveLength(0);
    });
});
