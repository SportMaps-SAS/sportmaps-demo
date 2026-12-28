/**
 * Retoma tras el silencio por la escuela (Monster 2026-12-01): el club escribió a las 22:42, la mamá preguntó
 * a las 08:06 el valor y si podía pagar en la tarde, el bot calló (modo discreto) y nadie del club contestó.
 * Si nadie del club contesta en 15 min, el bot retoma y responde ESE mensaje.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { baseVacia, supabaseFalso, lecturas, type BaseFalsa } from '../jobs/base-falsa.test-helpers';

const h = vi.hoisted(() => ({ db: null as any }));
vi.mock('../config/supabase', () => ({
    supabase: { from: (...a: any[]) => h.db.from(...a), rpc: (...a: any[]) => h.db.rpc(...a) },
}));

import {
    decidirRetomaTrasSilencio, clubSigueEnLaCharla, revisarRetomasTrasSilencio, integracionesConRetoma,
    minutosDeRetoma, correrComoRetoma, retomaEnCurso, MARCA_RETOMA, _reiniciarRetomaSilencio, prefiltroRetoma,
    type ConversacionRetoma,
} from './whatsapp-retoma-silencio';
import type { FilaReciente } from './whatsapp-reglas-turno';

const MONSTER = '090b0237-58e4-48df-8475-529077218939';
const ENV = { WHATSAPP_RETOMA_INTEGRACIONES: `${MONSTER}, otra` } as NodeJS.ProcessEnv;
const MIN = 60_000;
/** 08:06 hora de Bogotá. */
const ENTRANTE = Date.parse('2026-12-01T13:06:00Z');
/** 22:42 de la noche anterior. */
const CLUB = Date.parse('2026-12-01T03:42:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

const conv = (p: Partial<ConversacionRetoma> = {}): ConversacionRetoma => ({
    id: 'c1', integration_id: MONSTER, contact_wa_id: '573001112233', parent_id: 'p1', contact_kind: 'familia',
    tomada_por: null, tomada_hasta: null, ...p,
});
const delClub = (t: number, texto = 'Hola mamá, te recuerdo que mañana hay entreno'): FilaReciente => ({
    wa_message_id: `wamid.club.${t}`, direction: 'outbound', type: 'text', text_body: texto, ai_generated: false,
    payload: {}, wa_timestamp: iso(t), created_at: iso(t),
});
const delBot = (t: number, texto = 'Claro, el valor es…'): FilaReciente => ({
    wa_message_id: `wamid.bot.${t}`, direction: 'outbound', type: 'text', text_body: texto, ai_generated: true,
    payload: { step: 'llm' }, wa_timestamp: iso(t), created_at: iso(t),
});
const deLaFamilia = (t: number, texto = 'Buenos días, cuánto es el valor? puedo pagar en la tarde?', extra: Partial<FilaReciente> = {}): FilaReciente => ({
    wa_message_id: `wamid.fam.${t}`, direction: 'inbound', type: 'text', text_body: texto, ai_generated: null,
    payload: {}, wa_timestamp: iso(t), created_at: iso(t), ...extra,
});
const caso = () => [delClub(CLUB), deLaFamilia(ENTRANTE)];

describe('decidirRetomaTrasSilencio (pura)', () => {
    it('el caso de Monster: a los 15 min sin respuesta del club, se retoma ESE mensaje', () => {
        const d = decidirRetomaTrasSilencio({ conv: conv(), filas: caso(), ahora: ENTRANTE + 15 * MIN, minutos: 15 });
        expect(d.retomar).toBe(true);
        if (d.retomar) expect(d.fila.wa_message_id).toBe(`wamid.fam.${ENTRANTE}`);
    });

    it('a los 14 min todavía no', () => {
        const d = decidirRetomaTrasSilencio({ conv: conv(), filas: caso(), ahora: ENTRANTE + 14 * MIN, minutos: 15 });
        expect(d).toMatchObject({ retomar: false });
    });

    it('el club contestó después del mensaje de la familia → no', () => {
        const filas = [...caso(), delClub(ENTRANTE + 5 * MIN, 'Hola! son $120.000, sí claro')];
        const d = decidirRetomaTrasSilencio({ conv: conv(), filas, ahora: ENTRANTE + 30 * MIN, minutos: 15 });
        expect(d).toMatchObject({ retomar: false });
    });

    it('el bot ya le contestó → no', () => {
        const filas = [...caso(), delBot(ENTRANTE + MIN)];
        expect(decidirRetomaTrasSilencio({ conv: conv(), filas, ahora: ENTRANTE + 30 * MIN, minutos: 15 }).retomar).toBe(false);
    });

    it('un «gracias» suelto no se retoma', () => {
        const filas = [delClub(CLUB), deLaFamilia(ENTRANTE, 'Gracias')];
        const d = decidirRetomaTrasSilencio({ conv: conv(), filas, ahora: ENTRANTE + 30 * MIN, minutos: 15 });
        expect(d).toMatchObject({ retomar: false });
    });

    it('la pregunta y después «ok gracias»: el último mensaje no pide nada → no', () => {
        const filas = [...caso(), deLaFamilia(ENTRANTE + MIN, 'ok gracias')];
        expect(decidirRetomaTrasSilencio({ conv: conv(), filas, ahora: ENTRANTE + 30 * MIN, minutos: 15 }))
            .toMatchObject({ retomar: false, motivo: 'cierre_suelto' });
    });

    it('sin un mensaje del club antes (no hubo silencio) → no la toca la retoma', () => {
        const d = decidirRetomaTrasSilencio({ conv: conv(), filas: [deLaFamilia(ENTRANTE)], ahora: ENTRANTE + 30 * MIN, minutos: 15 });
        expect(d).toMatchObject({ retomar: false, motivo: 'sin_pregunta_en_silencio' });
    });

    it('fuera de la ventana de retoma (7 h) → no', () => {
        const d = decidirRetomaTrasSilencio({ conv: conv(), filas: caso(), ahora: ENTRANTE + 7 * 60 * MIN, minutos: 15 });
        expect(d).toMatchObject({ retomar: false });
    });

    it('familia: el silencio es de 12 h; el club escribió hace 20 h → no es un silencio de la familia', () => {
        const filas = [delClub(ENTRANTE - 20 * 60 * MIN), deLaFamilia(ENTRANTE)];
        expect(decidirRetomaTrasSilencio({ conv: conv(), filas, ahora: ENTRANTE + 20 * MIN, minutos: 15 }))
            .toMatchObject({ retomar: false, motivo: 'sin_pregunta_en_silencio' });
    });

    it('desconocido: el silencio del diálogo del equipo es de 72 h → con el club hace 20 h sí se retoma', () => {
        const filas = [delClub(ENTRANTE - 20 * 60 * MIN), deLaFamilia(ENTRANTE)];
        expect(decidirRetomaTrasSilencio({ conv: conv({ parent_id: null, contact_kind: 'desconocido' }), filas,
            ahora: ENTRANTE + 20 * MIN, minutos: 15 }).retomar).toBe(true);
    });

    it('tomada, staff, personal y dado de baja → no', () => {
        const base = { filas: caso(), ahora: ENTRANTE + 20 * MIN, minutos: 15 };
        expect(decidirRetomaTrasSilencio({ ...base, conv: conv({ tomada_por: 'u1', tomada_hasta: iso(ENTRANTE + 60 * MIN) }) }))
            .toMatchObject({ motivo: 'tomada' });
        expect(decidirRetomaTrasSilencio({ ...base, conv: conv({ contact_kind: 'staff' }) })).toMatchObject({ motivo: 'no_es_cliente' });
        expect(decidirRetomaTrasSilencio({ ...base, conv: conv({ contact_kind: 'personal' }) })).toMatchObject({ motivo: 'no_es_cliente' });
        expect(decidirRetomaTrasSilencio({ ...base, conv: conv(), dadoDeBaja: true })).toMatchObject({ motivo: 'dado_de_baja' });
    });

    it('mensaje anterior a encender el bot → no', () => {
        expect(decidirRetomaTrasSilencio({ conv: conv(), filas: caso(), ahora: ENTRANTE + 20 * MIN, minutos: 15,
            encendidoDesde: ENTRANTE + MIN })).toMatchObject({ motivo: 'antes_de_encender' });
    });

    it('respuesta a una campaña → no (la atiende su flujo)', () => {
        const campana: FilaReciente = { ...delClub(ENTRANTE - 60 * MIN, 'Inscripciones abiertas'), payload: { campana_id: 'k1' } };
        const filas = [delClub(CLUB), campana, deLaFamilia(ENTRANTE)];
        expect(decidirRetomaTrasSilencio({ conv: conv(), filas, ahora: ENTRANTE + 20 * MIN, minutos: 15 }))
            .toMatchObject({ retomar: false, motivo: 'campana' });
    });

    it('ya retomado → no', () => {
        const filas = [delClub(CLUB), deLaFamilia(ENTRANTE, undefined, { payload: { [MARCA_RETOMA]: iso(ENTRANTE) } })];
        expect(decidirRetomaTrasSilencio({ conv: conv(), filas, ahora: ENTRANTE + 20 * MIN, minutos: 15 }))
            .toMatchObject({ motivo: 'ya_retomado' });
    });

    it('el saludo automático de la app (2 s después) no cuenta como respuesta', () => {
        const auto: FilaReciente = { ...delClub(ENTRANTE + 2000, 'Gracias por comunicarte con Monster'), payload: { automatico: true } };
        const filas = [...caso(), auto];
        expect(decidirRetomaTrasSilencio({ conv: conv(), filas, ahora: ENTRANTE + 20 * MIN, minutos: 15 }).retomar).toBe(true);
    });
});

describe('clubSigueEnLaCharla (el silencio relajado de la retoma, también en deliver)', () => {
    const r = { entranteMs: ENTRANTE, minutos: 15 };
    it('el club escribió solo antes del entrante, hace horas → el bot puede hablar', () =>
        expect(clubSigueEnLaCharla(caso(), r, ENTRANTE + 16 * MIN)).toBe(false));
    it('el club escribió DESPUÉS del entrante → se aborta', () =>
        expect(clubSigueEnLaCharla([...caso(), delClub(ENTRANTE + 16 * MIN)], r, ENTRANTE + 16 * MIN + 5000)).toBe(true));
    it('el club escribió en los últimos 15 min → se aborta', () =>
        expect(clubSigueEnLaCharla([delClub(ENTRANTE + 16 * MIN), deLaFamilia(ENTRANTE + 17 * MIN)],
            { entranteMs: ENTRANTE + 17 * MIN, minutos: 15 }, ENTRANTE + 25 * MIN)).toBe(true));
    it('lo que manda el bot en la misma retoma no lo frena', () =>
        expect(clubSigueEnLaCharla([...caso(), delBot(ENTRANTE + 16 * MIN)], r, ENTRANTE + 16 * MIN + 5000)).toBe(false));
    it('el contexto de la retoma llega a través de los await del turno', async () => {
        expect(retomaEnCurso()).toBeUndefined();
        const visto = await correrComoRetoma({ waMessageId: 'w1', ...r }, async () => {
            await new Promise((ok) => setTimeout(ok, 1));
            return retomaEnCurso()?.waMessageId;
        });
        expect(visto).toBe('w1');
        expect(retomaEnCurso()).toBeUndefined();
    });
});

describe('configuración', () => {
    it('integraciones por env, separadas por coma; minutos 15 por defecto', () => {
        expect(integracionesConRetoma(ENV)).toEqual([MONSTER, 'otra']);
        expect(integracionesConRetoma({} as NodeJS.ProcessEnv)).toEqual([]);
        expect(minutosDeRetoma({} as NodeJS.ProcessEnv)).toBe(15);
        expect(minutosDeRetoma({ WHATSAPP_RETOMA_DISCRETO_MIN: '20' } as NodeJS.ProcessEnv)).toBe(20);
        // No hereda el WHATSAPP_RETOMA_MIN de la retoma vieja.
        expect(minutosDeRetoma({ WHATSAPP_RETOMA_MIN: '30' } as NodeJS.ProcessEnv)).toBe(15);
    });
});

describe('auditoría de la retoma (H1, H2): reglas baratas y respuestas automáticas', () => {
    it('H1: el prefiltro descarta «ok», «gracias», «sí señora» y afirmaciones sin leer la historia', () => {
        for (const texto of ['ok', 'Gracias', 'Sí señora', 'Listo, perfecto', '👍']) {
            const m = prefiltroRetoma([deLaFamilia(ENTRANTE, texto)], ENTRANTE + 20 * MIN, 15);
            expect(m, texto).not.toBeNull();
        }
        expect(prefiltroRetoma([deLaFamilia(ENTRANTE)], ENTRANTE + 20 * MIN, 15)).toBeNull();
    });

    it('H2: la plantilla de una campaña (grabada automatico:true) antes del entrante → campaña, no retoma', () => {
        const plantilla: FilaReciente = { ...delClub(ENTRANTE - 60 * MIN, 'Vacacional de diciembre'),
            type: 'template', payload: { step: 'campana', campana_id: 'k1', automatico: true } };
        const filas = [delClub(CLUB), plantilla, deLaFamilia(ENTRANTE, '¿Cuánto vale el vacacional?')];
        expect(decidirRetomaTrasSilencio({ conv: conv(), filas, ahora: ENTRANTE + 20 * MIN, minutos: 15 }))
            .toMatchObject({ retomar: false, motivo: 'campana' });
    });

    it('H2: la respuesta automática del flujo de campaña (step + automatico) DESPUÉS del entrante cuenta como respuesta', () => {
        const auto: FilaReciente = { ...delClub(ENTRANTE + 5000, '¡Genial! Te cuento…'),
            payload: { step: 'campana_respuesta_si', campana_id: 'k1', automatico: true } };
        const filas = [...caso(), auto];
        expect(decidirRetomaTrasSilencio({ conv: conv(), filas, ahora: ENTRANTE + 20 * MIN, minutos: 15 }).retomar).toBe(false);
        expect(prefiltroRetoma(filas, ENTRANTE + 20 * MIN, 15)).toBe('ultimo_no_es_de_la_familia');
    });
});

describe('revisarRetomasTrasSilencio (tick con la base falsa)', () => {
    let base: BaseFalsa;
    const corridos: string[] = [];
    /** El turno real deja el saliente con `retoma_de`; acá se simula insertándolo en la base falsa. */
    const correr = async (c: ConversacionRetoma, f: FilaReciente) => {
        // El turno corre dentro del contexto de la retoma.
        expect(retomaEnCurso()?.waMessageId).toBe(f.wa_message_id);
        corridos.push(String(f.wa_message_id));
        base.tablas.whatsapp_messages.push({ ...delBot(ENTRANTE + 15 * MIN), conversation_id: c.id,
            payload: { step: 'llm', retoma_de: f.wa_message_id } });
        return 'familia' as const;
    };
    const fila = (f: FilaReciente, cid = 'c1') => ({ ...f, conversation_id: cid, payload: { ...(f.payload ?? {}) } });
    const tick = (ahora: number, extra: Record<string, any> = {}) =>
        revisarRetomasTrasSilencio({ ahora, env: ENV, arranque: 0, deps: { correr }, ...extra });

    beforeEach(() => {
        _reiniciarRetomaSilencio();
        corridos.length = 0;
        base = baseVacia({
            whatsapp_settings: [
                { integration_id: MONSTER, ai_enabled: true, updated_at: iso(ENTRANTE - 30 * 24 * 60 * MIN) },
                { integration_id: 'dynasty', ai_enabled: true, updated_at: iso(ENTRANTE - 30 * 24 * 60 * MIN) },
            ],
            whatsapp_conversations: [
                { ...conv(), last_inbound_at: iso(ENTRANTE) },
                { ...conv({ id: 'c2', contact_wa_id: '573009998877' }), last_inbound_at: iso(ENTRANTE) },
                { ...conv({ id: 'c3', integration_id: 'dynasty' }), last_inbound_at: iso(ENTRANTE) },
            ],
            whatsapp_messages: [
                fila(delClub(CLUB)), fila(deLaFamilia(ENTRANTE)),
                // c2: el club ya le contestó.
                fila(delClub(CLUB), 'c2'), fila(deLaFamilia(ENTRANTE), 'c2'), fila(delClub(ENTRANTE + 3 * MIN), 'c2'),
                // c3: Dynasty, fuera de la env.
                fila(delClub(CLUB), 'c3'), fila(deLaFamilia(ENTRANTE), 'c3'),
            ],
            whatsapp_optins: [],
        });
        h.db = supabaseFalso(base);
    });

    it('sin la env no lee nada ni retoma (comportamiento de hoy)', async () => {
        const r = await revisarRetomasTrasSilencio({ ahora: ENTRANTE + 20 * MIN, env: {} as NodeJS.ProcessEnv, deps: { correr } });
        expect(r.retomadas).toBe(0);
        expect(base.llamadas.length).toBe(0);
        expect(corridos).toEqual([]);
    });

    it('retoma solo la de Monster sin respuesta, una sola vez, con lecturas por lote', async () => {
        const r = await tick(ENTRANTE + 15 * MIN);
        expect(r.retomadas).toBe(1);
        expect(corridos).toEqual([`wamid.fam.${ENTRANTE}`]);
        const entrante = base.tablas.whatsapp_messages.find((m) => m.conversation_id === 'c1' && m.direction === 'inbound');
        expect(entrante?.payload?.[MARCA_RETOMA]).toBeTruthy();
        expect(lecturas(base, 'whatsapp_conversations')).toBe(1);
        // Lote: 6 h + historia (2). Por candidata real: último entrante + relectura del payload + ¿salió? (3).
        expect(lecturas(base, 'whatsapp_messages')).toBe(5);

        // Segunda vuelta: ya marcada y en el caché negativo → no se repite.
        const r2 = await tick(ENTRANTE + 17 * MIN);
        expect(r2.retomadas).toBe(0);
        expect(corridos).toHaveLength(1);
    });

    it('H1: en estado estable sin candidatas solo hay 2 consultas por vuelta (ajustes + conversaciones)', async () => {
        base.tablas.whatsapp_messages = base.tablas.whatsapp_messages.filter((m) => m.conversation_id !== 'c1');
        base.tablas.whatsapp_messages.push(fila(delClub(CLUB)), fila(deLaFamilia(ENTRANTE, 'ok gracias')));
        await tick(ENTRANTE + 16 * MIN);
        const antes = base.llamadas.length;
        await tick(ENTRANTE + 18 * MIN);
        await tick(ENTRANTE + 20 * MIN);
        const porVuelta = (base.llamadas.length - antes) / 2;
        expect(porVuelta).toBe(2);
        expect(base.llamadas.slice(antes).map((l) => l.tabla).sort())
            .toEqual(['whatsapp_conversations', 'whatsapp_conversations', 'whatsapp_settings', 'whatsapp_settings']);
        expect(corridos).toEqual([]);
    });

    it('H1: si la familia escribe de nuevo (cambia last_inbound_at) se vuelve a mirar', async () => {
        base.tablas.whatsapp_messages = base.tablas.whatsapp_messages.filter((m) => m.conversation_id !== 'c1');
        base.tablas.whatsapp_messages.push(fila(delClub(CLUB)), fila(deLaFamilia(ENTRANTE, 'ok')));
        await tick(ENTRANTE + 16 * MIN);
        const NUEVO = ENTRANTE + 20 * MIN;
        base.tablas.whatsapp_messages.push(fila(deLaFamilia(NUEVO)));
        base.tablas.whatsapp_conversations[0].last_inbound_at = iso(NUEVO);
        const r = await tick(NUEVO + 15 * MIN);
        expect(r.retomadas).toBe(1);
        expect(corridos).toEqual([`wamid.fam.${NUEVO}`]);
    });

    it('a los 14 min no corre nada', async () => {
        const r = await tick(ENTRANTE + 14 * MIN);
        expect(r.retomadas).toBe(0);
        expect(corridos).toEqual([]);
    });

    it('si otro BFF ya la reservó, no corre', async () => {
        const r = await tick(ENTRANTE + 15 * MIN, { deps: { correr, reservar: async () => false } });
        expect(r.retomadas).toBe(0);
        expect(corridos).toEqual([]);
    });

    it('H3: lo que llegó antes del arranque del proceso (deploy/reinicio) no se retoma de golpe', async () => {
        const r = await revisarRetomasTrasSilencio({ ahora: ENTRANTE + 20 * MIN, env: ENV, arranque: ENTRANTE + MIN, deps: { correr } });
        expect(r.retomadas).toBe(0);
        expect(r.motivos.antes_de_encender).toBe(1);
        expect(corridos).toEqual([]);
    });

    it('H4: la reserva relee el payload y no pisa lo que otro proceso agregó', async () => {
        const r = await tick(ENTRANTE + 15 * MIN, { deps: { correr, ultimoEntrante: async (cid: string) => {
            // Otro proceso escribe en el payload del entrante después de la lectura del lote.
            const m = base.tablas.whatsapp_messages.find((x) => x.conversation_id === cid && x.direction === 'inbound');
            m!.payload = { ...m!.payload, transcripcion: { al_bot: false } };
            return m!.wa_message_id;
        } } });
        expect(r.retomadas).toBe(1);
        const m = base.tablas.whatsapp_messages.find((x) => x.conversation_id === 'c1' && x.direction === 'inbound');
        expect(m?.payload).toMatchObject({ transcripcion: { al_bot: false } });
        expect(m?.payload?.[MARCA_RETOMA]).toBeTruthy();
    });

    it('H5: si ya no es el último entrante (llegó otro), no corre ni marca', async () => {
        const r = await tick(ENTRANTE + 15 * MIN, { deps: { correr, ultimoEntrante: async () => 'wamid.otro' } });
        expect(r.retomadas).toBe(0);
        expect(corridos).toEqual([]);
        const m = base.tablas.whatsapp_messages.find((x) => x.conversation_id === 'c1' && x.direction === 'inbound');
        expect(m?.payload?.[MARCA_RETOMA]).toBeUndefined();
    });

    it('H6: si el turno no envió nada con retoma_de, no cuenta como retomada', async () => {
        const r = await tick(ENTRANTE + 15 * MIN, { deps: { correr: async () => 'familia' as const } });
        expect(r.retomadas).toBe(0);
        expect(r.motivos.turno_sin_envio).toBe(1);
    });

    it('bot apagado en la integración → nada', async () => {
        base.tablas.whatsapp_settings[0].ai_enabled = false;
        const r = await tick(ENTRANTE + 20 * MIN);
        expect(r.retomadas).toBe(0);
        expect(corridos).toEqual([]);
    });

    it('dado de baja → nada', async () => {
        base.tablas.whatsapp_optins.push({ integration_id: MONSTER, contact_wa_id: '573001112233',
            opted_in_at: null, opted_out_at: iso(ENTRANTE - 60 * MIN) });
        const r = await tick(ENTRANTE + 20 * MIN);
        expect(r.retomadas).toBe(0);
    });
});
