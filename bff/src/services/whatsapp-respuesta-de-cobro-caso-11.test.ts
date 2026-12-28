/**
 * Caso 11 (Monster, 2026-12-01, fila 7cfd0618), segunda falla: la pregunta «¿a cuál cobro?» salió 09:57:34, Iván
 * (club) escribió 09:58:33 y la mamá contestó 10:33 «Creía que esa fue la confusión de mi esposo». La fila pasó a
 * `ignored` «la escuela tomó la conversación» y el comprobante de $118.750 NO quedó en ningún lado. Ahora el cierre
 * sigue igual (callado) pero el comprobante pasa a «Por clasificar». Datos inventados con la forma del caso real.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => {
    const state = { fila: null as any, mensajes: [] as any[], updates: [] as any[] };
    function builder(table: string) {
        const ops: [string, any[]][] = [];
        const b: any = {};
        for (const m of ['select', 'eq', 'in', 'gt', 'gte', 'lt', 'order', 'limit', 'is', 'not', 'or', 'neq']) {
            b[m] = (...a: any[]) => { ops.push([m, a]); return b; };
        }
        b.update = (row: any) => {
            ops.push(['update', [row]]);
            state.updates.push({ table, row });
            if (table === 'whatsapp_inbound_queue' && state.fila) state.fila = { ...state.fila, ...row };
            return b;
        };
        const resolver = () => {
            if (ops.some(([m]) => m === 'update')) return { data: null, error: null };
            if (table === 'whatsapp_inbound_queue') {
                return { data: state.fila && state.fila.status === 'waiting_user' ? { ...state.fila } : null, error: null };
            }
            if (table === 'whatsapp_conversations') return { data: { id: 'conv-1' }, error: null };
            if (table === 'whatsapp_messages') return { data: state.mensajes, error: null };
            return { data: null, error: null };
        };
        b.maybeSingle = () => Promise.resolve(resolver());
        b.single = b.maybeSingle;
        b.then = (res: any, rej: any) => Promise.resolve(resolver()).then(res, rej);
        return b;
    }
    return {
        state,
        supabase: { from: (t: string) => builder(t), rpc: vi.fn(async () => ({ data: null, error: null })) },
        aplicarComprobante: vi.fn(async () => undefined),
        porClasificar: vi.fn(async () => undefined),
    };
});

vi.mock('../config/supabase', () => ({ supabase: h.supabase }));
vi.mock('../jobs/whatsapp-queue.job', () => ({
    aplicarComprobante: h.aplicarComprobante,
    aplicarComprobanteDeFicha: vi.fn(),
    pasarFilaCerradaAPorClasificar: h.porClasificar,
}));

import { resolverRespuestaDeCobro, MOTIVO_ESCUELA_TOMO } from './whatsapp-respuesta-de-cobro.service';

const MIN = 60_000;
const NOV = { id: 'p-nov', amount: 145000, concept: 'Mensualidad 11/2026 - Deportista Ejemplo', due_date: '2026-11-05', child_id: 'c-1' };
const DIC = { id: 'p-dic', amount: 145000, concept: 'Mensualidad 12/2026 - Deportista Ejemplo', due_date: '2026-12-05', child_id: 'c-1' };
const TORNEO = { id: 'p-tor', amount: 85000, concept: 'Torneo copa navidad - Deportista Ejemplo', due_date: '2026-12-05', child_id: 'c-1' };

let salidas: string[];
const responder = async (texto: string) => { salidas.push(texto); };
const contestar = (texto: string) => resolverRespuestaDeCobro({ id: 'int-1', school_id: 'school-1' } as any, '573005550101',
    texto, responder, async () => undefined);

beforeEach(() => {
    vi.clearAllMocks();
    salidas = [];
    h.state.updates = [];
    // La pregunta salió hace 36 min (09:57:34); Iván escribió 1 min después (09:58:33).
    const preguntaAt = Date.now() - 36 * MIN;
    h.state.fila = {
        id: '7cfd-ejemplo', status: 'waiting_user', school_id: 'school-1', retries: 0,
        pregunta_at: new Date(preguntaAt).toISOString(),
        pregunta_opciones: [NOV, DIC, TORNEO],
        pregunta_ocr: { ocr: { amount: 118750, bank: 'Bre-B', isReceipt: true }, sha: 'abc', storagePath: 'x/y.jpg', parentId: 'parent-1' },
    };
    h.state.mensajes = [{
        direction: 'outbound', type: 'text', ai_generated: false, payload: { from: '573188682241' },
        text_body: 'Queremos validar el valor de $118.750…', wa_timestamp: new Date(preguntaAt + MIN).toISOString(),
        created_at: new Date(preguntaAt + MIN).toISOString(),
    }];
});

describe('caso 11 — la escuela tomó la conversación con un comprobante esperando', () => {
    it('no se le habla a la familia, la fila se cierra Y el comprobante pasa a «Por clasificar»', async () => {
        expect(await contestar('Creía que esa fue la confusión de mi esposo')).toBe(true);
        expect(salidas).toHaveLength(0);
        expect(h.aplicarComprobante).not.toHaveBeenCalled();
        expect(h.state.fila.status).toBe('ignored');
        expect(h.state.fila.error_message).toBe(MOTIVO_ESCUELA_TOMO);
        expect(h.porClasificar).toHaveBeenCalledWith('7cfd-ejemplo', MOTIVO_ESCUELA_TOMO);
    });

    it('sin mensaje del club después de la pregunta: no se cierra ni va a «Por clasificar»', async () => {
        h.state.mensajes = [];
        await contestar('1');
        expect(h.porClasificar).not.toHaveBeenCalled();
    });
});
