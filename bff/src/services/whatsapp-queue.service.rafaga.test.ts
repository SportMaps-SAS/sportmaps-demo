/**
 * (H3, Monster 2026-11-18) Una foto SIN pie no se procesa en el mismo segundo: queda con `next_retry_at` ~90 s
 * para que el worker lea el texto que la familia manda justo después («Sara Valentina … mensualidad y
 * camisetas» llegó 1 min después de la foto). `wa_queue_claim` solo toma filas `pending` con
 * `next_retry_at <= now()` (20260911170505). Con pie, como siempre.
 *
 * (M-1, 2026-11-27) La espera es POR CONTACTO y cuenta desde su ÚLTIMA imagen; una foto con pie no se adelanta a una
 * sin pie anterior del mismo contacto que sigue esperando.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
    filas: [] as any[],
    /** Filas del contacto que siguen esperando (lo que devuelve la lectura de M-1). */
    esperando: [] as { id: string }[],
    updates: [] as { valores: any; filtros: [string, string, unknown][] }[],
}));

vi.mock('../config/supabase', () => ({
    supabase: {
        from: () => {
            const filtros: [string, string, unknown][] = [];
            let op: 'select' | 'update' = 'select';
            let valores: any = null;
            const b: any = {
                upsert: (fila: any) => { h.filas.push(fila); return { select: () => Promise.resolve({ data: [{ id: `q${h.filas.length}` }], error: null }) }; },
                select: () => b,
                update: (v: any) => { op = 'update'; valores = v; return b; },
                eq: (c: string, v: unknown) => { filtros.push(['eq', c, v]); return b; },
                in: (c: string, v: unknown) => { filtros.push(['in', c, v]); return b; },
                gt: (c: string, v: unknown) => { filtros.push(['gt', c, v]); return b; },
                limit: () => b,
                then: (ok: any, ko: any) => {
                    if (op === 'update') { h.updates.push({ valores, filtros }); return Promise.resolve({ data: null, error: null }).then(ok, ko); }
                    return Promise.resolve({ data: h.esperando, error: null }).then(ok, ko);
                },
            };
            return b;
        },
    },
}));

import { encolarAdjunto, ESPERAR_RAFAGA_COMPROBANTE_MS, TOPE_RAFAGA_COMPROBANTE_MS } from './whatsapp-queue.service';

const INTEGRACION = { id: 'int-1', school_id: 'school-1' } as any;
const msg = (extra: Record<string, unknown> = {}) => ({
    type: 'image', mediaId: 'm1', mediaMimeType: 'image/jpeg', contactWaId: '573001112222', waMessageId: 'wamid.1',
    waTimestamp: '1763470000', mediaCaption: null, textBody: null, ...extra,
}) as any;

beforeEach(() => { h.filas.length = 0; h.esperando = []; h.updates.length = 0; });

describe('encolarAdjunto: la ráfaga de textos después de la foto', () => {
    it('foto sin pie → pending con next_retry_at ≈ ahora + 90 s', async () => {
        const antes = Date.now();
        expect(await encolarAdjunto(INTEGRACION, msg())).toBe('encolado');
        expect(h.filas[0].status).toBe('pending');
        const t = Date.parse(h.filas[0].next_retry_at);
        expect(ESPERAR_RAFAGA_COMPROBANTE_MS).toBe(90_000);
        expect(t).toBeGreaterThanOrEqual(antes + 90_000);
        expect(t).toBeLessThanOrEqual(Date.now() + 90_000);
        // Sin otras fotos esperando, no se corre nada.
        expect(h.updates).toHaveLength(0);
    });

    it('pie en blanco cuenta como sin pie; un PDF sin pie también espera', async () => {
        await encolarAdjunto(INTEGRACION, msg({ mediaCaption: '   ' }));
        await encolarAdjunto(INTEGRACION, msg({ type: 'document', mediaMimeType: 'application/pdf', waMessageId: 'wamid.2' }));
        expect(h.filas.every((f) => typeof f.next_retry_at === 'string')).toBe(true);
    });

    it('con pie y sin fotos del contacto esperando: se procesa como siempre (sin espera)', async () => {
        await encolarAdjunto(INTEGRACION, msg({ mediaCaption: 'Mensualidad noviembre Sara Valentina' }));
        expect(h.filas[0]).not.toHaveProperty('next_retry_at');
    });
});

describe('(M-1) la espera es por contacto y cuenta desde la ÚLTIMA imagen', () => {
    it('una foto nueva corre las anteriores del MISMO contacto que siguen esperando a su misma marca', async () => {
        h.esperando = [{ id: 'q-anterior-1' }, { id: 'q-anterior-2' }];
        const antes = Date.now();
        await encolarAdjunto(INTEGRACION, msg({ waMessageId: 'wamid.3' }));
        const nueva = h.filas[0].next_retry_at;
        expect(Date.parse(nueva)).toBeGreaterThanOrEqual(antes + ESPERAR_RAFAGA_COMPROBANTE_MS);
        expect(h.updates).toHaveLength(1);
        const u = h.updates[0];
        expect(u.valores).toEqual({ next_retry_at: nueva });
        expect(u.filtros).toEqual(expect.arrayContaining([
            ['in', 'id', ['q-anterior-1', 'q-anterior-2']],
            ['eq', 'status', 'pending'],
        ]));
        // Solo las que siguen esperando (next_retry_at en el futuro), no las que el worker ya puede tomar.
        expect(u.filtros.some(([t, c]) => t === 'gt' && c === 'next_retry_at')).toBe(true);
    });

    it('una foto CON pie no se adelanta a una sin pie anterior del mismo contacto: espera con ella', async () => {
        h.esperando = [{ id: 'q-sin-pie' }];
        await encolarAdjunto(INTEGRACION, msg({ mediaCaption: 'mensualidad Sara', waMessageId: 'wamid.4' }));
        expect(typeof h.filas[0].next_retry_at).toBe('string');
        expect(h.updates[0].valores).toEqual({ next_retry_at: h.filas[0].next_retry_at });
    });

    it('4 fotos a t0, +20, +40 y +55 s salen juntas: todas quedan con la marca de la última', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            const t0 = Date.parse('2026-11-27T20:19:58Z');
            const marcas: string[] = [];
            for (const [i, dt] of [0, 20_000, 40_000, 55_000].entries()) {
                vi.setSystemTime(t0 + dt);
                h.esperando = h.filas.map((_f, j) => ({ id: `q${j + 1}` }));
                await encolarAdjunto(INTEGRACION, msg({ waMessageId: `wamid.r${i}` }));
                marcas.push(h.filas[i].next_retry_at);
            }
            const ultima = marcas[3];
            expect(Date.parse(ultima)).toBe(t0 + 55_000 + ESPERAR_RAFAGA_COMPROBANTE_MS);
            // La última corrida movió las tres anteriores a la misma marca.
            const ultimaCorrida = h.updates[h.updates.length - 1];
            expect(ultimaCorrida.valores.next_retry_at).toBe(ultima);
            expect(ultimaCorrida.filtros).toEqual(expect.arrayContaining([['in', 'id', ['q1', 'q2', 'q3']]]));
        } finally {
            vi.useRealTimers();
        }
    });

    it('(D8, auditoría 5) una imagen cada 60 s durante 10 min NO empuja la espera sin fin: tope de 5 min desde la primera', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            const t0 = Date.parse('2026-11-27T20:00:00Z');
            expect(TOPE_RAFAGA_COMPROBANTE_MS).toBe(5 * 60_000);
            const marcas: number[] = [];
            for (let i = 0; i <= 10; i++) {
                vi.setSystemTime(t0 + i * 60_000);
                // Las anteriores siguen esperando (la primera, creada en t0).
                h.esperando = h.filas.map((_f, j) => ({ id: `q${j + 1}`, created_at: new Date(t0 + j * 60_000).toISOString() })) as any;
                await encolarAdjunto(INTEGRACION, msg({ waMessageId: `wamid.t${i}` }));
                marcas.push(Date.parse(h.filas[i].next_retry_at));
            }
            // Hasta el tope, la espera normal acotada a t0 + 5 min; pasado el tope, cada imagen (y las anteriores) quedan
            // listas para el próximo tick: nunca después de max(t0 + 5 min, ahora).
            expect(marcas[3]).toBe(t0 + 3 * 60_000 + ESPERAR_RAFAGA_COMPROBANTE_MS);
            expect(marcas[4]).toBe(t0 + TOPE_RAFAGA_COMPROBANTE_MS);
            marcas.forEach((m, i) => expect(m).toBeLessThanOrEqual(Math.max(t0 + TOPE_RAFAGA_COMPROBANTE_MS, t0 + i * 60_000)));
            expect(marcas[10]).toBe(t0 + 10 * 60_000);
            expect(Date.parse(h.updates[h.updates.length - 1].valores.next_retry_at)).toBe(t0 + 10 * 60_000);
            // Control: al principio sigue siendo la espera normal de 90 s.
            expect(marcas[0]).toBe(t0 + ESPERAR_RAFAGA_COMPROBANTE_MS);
        } finally {
            vi.useRealTimers();
        }
    });
});
