/**
 * POST /:schoolId/por-clasificar/:id/aplicar con { payment_ids } (2026-12-08, Monster: un comprobante de $515.000 que
 * paga la mensualidad, el restante y dos torneos de una misma deportista). Datos inventados.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const S = '11111111-1111-4111-8111-111111111111';
const ID = (n: number) => `22222222-2222-4222-8222-22222222222${n}`;

const h = vi.hoisted(() => ({
    estampar: vi.fn(),
    cubrir: vi.fn(),
    cerrar: vi.fn(async () => ({ ok: true, http: 200, codigo: 'ok' })),
    monto: 515000,
    cobros: [] as any[],
}));

function chain(result: (ids?: string[]) => any) {
    const c: any = {};
    let ids: string[] | undefined;
    for (const m of ['select', 'eq', 'order', 'limit', 'ilike', 'or', 'neq', 'is']) c[m] = () => c;
    c.in = (_col: string, v: string[]) => { ids = v; return c; };
    c.maybeSingle = () => Promise.resolve(result(ids));
    c.then = (ok: any, ko: any) => Promise.resolve(result(ids)).then(ok, ko);
    return c;
}

vi.mock('../config/supabase', () => ({
    supabase: {
        from: (t: string) => {
            if (t === 'wa_comprobantes_por_clasificar') return chain(() => ({ data: { id: 'f1', school_id: S, queue_id: 'q1', monto: h.monto, estado: 'por_clasificar', storage_path: 'x.jpg' }, error: null }));
            if (t === 'whatsapp_inbound_queue') return chain(() => ({ data: { pregunta_ocr: { ocr: { amount: h.monto, reference: 'R1' }, sha: 'a'.repeat(64), storagePath: 'x.jpg' } }, error: null }));
            if (t === 'payments') return chain((ids) => ({ data: h.cobros.filter((c) => !ids || ids.includes(c.id)), error: null }));
            return chain(() => ({ data: null, error: null }));
        },
        storage: { from: () => ({}) },
    },
}));
vi.mock('../middlewares/authMiddleware', () => ({
    requireAuth: (req: any, _res: any, next: any) => { req.user = { id: 'U1' }; next(); },
}));
vi.mock('./whatsapp-admin.routes', () => ({ administraEstaEscuela: async () => true }));
vi.mock('../jobs/whatsapp-queue.job', () => ({ estamparComprobante: (...a: any[]) => h.estampar(...a) }));
vi.mock('../services/wa-cobro-desde-comprobante.service', () => ({ anularCobroCreado: vi.fn(), crearCobroDesdeComprobante: vi.fn() }));
vi.mock('../services/wa-comprobante-por-clasificar.service', () => ({
    cerrarPorClasificar: (...a: any[]) => (h.cerrar as any)(...a), lecturaComoOcr: (o: any) => o,
}));
vi.mock('../services/whatsapp-excedente.service', async (orig) => ({ ...(await orig<any>()), cubrirCobrosConComprobante: (...a: any[]) => h.cubrir(...a) }));

import router from './whatsapp-por-clasificar.routes';

let server: Server; let base: string;
beforeAll(async () => {
    const app = express(); app.use(express.json()); app.use('/w', router);
    server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/w`;
});
afterAll(() => { server.close(); });

const cobro = (n: number, amount: number, extra: Record<string, unknown> = {}) => ({
    id: ID(n), amount, amount_paid: 0, early_payment_discount_applied: 0, concept: `Cobro ${n}`, due_date: `2026-12-0${n}`,
    child_id: 'h1', unregistered_athlete_id: null, user_id: null, status: 'pending', payment_category: 'otro', receipt_url: null, ...extra,
});
const CUATRO = () => [cobro(4, 85000), cobro(1, 165000), cobro(3, 85000), cobro(2, 180000)];

beforeEach(() => {
    h.estampar.mockReset(); h.cubrir.mockReset(); h.cerrar.mockClear();
    h.monto = 515000; h.cobros = CUATRO();
    h.estampar.mockResolvedValue({ ok: true, veredicto: { verdict: 'verde' }, actualizado: true });
    h.cubrir.mockResolvedValue({ ok: true, cubiertos: 3 });
});

const aplicar = (ids: string[]) => fetch(`${base}/${S}/por-clasificar/f1/aplicar`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ payment_ids: ids }),
});
const TODOS = [ID(1), ID(2), ID(3), ID(4)];

describe('Por clasificar → Aplicar a varios cobros', () => {
    it('suma exacta: el más antiguo lleva el comprobante (veredicto contra la SUMA), los demás quedan cubiertos y la fila se cierra', async () => {
        const r = await aplicar(TODOS);
        expect(r.status).toBe(200);
        expect(await r.json()).toMatchObject({ ok: true, payment_id: ID(1), veredicto: 'verde' });
        expect(h.estampar.mock.calls[0][1]).toMatchObject({ id: ID(1) });
        expect(h.estampar.mock.calls[0][2]).toBe(515000);
        expect(h.cubrir).toHaveBeenCalledWith(S, ID(1), expect.arrayContaining([ID(2), ID(3), ID(4)]));
        expect(h.cubrir.mock.calls[0][2]).toHaveLength(3);
        expect(h.cerrar).toHaveBeenCalledWith(expect.objectContaining({ id: 'f1', paymentId: ID(1), resolucion: 'aplicado_a_cobro_existente' }));
    });

    it('la suma no cuadra → 422 con la diferencia y NO se toca nada', async () => {
        const r = await aplicar([ID(1), ID(2), ID(3)]);
        expect(r.status).toBe(422);
        expect(await r.json()).toMatchObject({ error: 'suma_no_cuadra', suma: 430000, monto: 515000, diferencia: 85000 });
        expect(h.estampar).not.toHaveBeenCalled();
        expect(h.cubrir).not.toHaveBeenCalled();
        expect(h.cerrar).not.toHaveBeenCalled();
    });

    it('el saldo (no el valor) es lo que suma: un cobro con abono aporta solo lo que falta', async () => {
        h.monto = 430000;
        h.cobros = [cobro(1, 165000, { amount_paid: 50000, status: 'partial' }), cobro(2, 180000), cobro(3, 85000)];
        h.cubrir.mockResolvedValue({ ok: true, cubiertos: 2 });
        expect((await aplicar([ID(1), ID(2), ID(3)])).status).toBe(422);
        h.monto = 380000;
        expect((await aplicar([ID(1), ID(2), ID(3)])).status).toBe(200);
    });

    it('cobros de personas distintas → 422 varios_duenos', async () => {
        h.cobros = [cobro(1, 165000), cobro(2, 180000, { child_id: 'h2' }), cobro(3, 85000), cobro(4, 85000)];
        const r = await aplicar(TODOS);
        expect(r.status).toBe(422);
        expect(await r.json()).toMatchObject({ error: 'varios_duenos' });
        expect(h.estampar).not.toHaveBeenCalled();
    });

    it('un cobro que ya no está abierto o que ya guarda un comprobante → 409, sin tocar nada', async () => {
        h.cobros = [cobro(1, 165000, { status: 'paid' }), cobro(2, 180000), cobro(3, 85000), cobro(4, 85000)];
        expect((await aplicar(TODOS)).status).toBe(409);
        h.cobros = [cobro(1, 165000, { receipt_url: 'otro.jpg' }), cobro(2, 180000), cobro(3, 85000), cobro(4, 85000)];
        expect(await (await aplicar(TODOS)).json()).toMatchObject({ error: 'cobro_con_comprobante' });
        expect(h.estampar).not.toHaveBeenCalled();
    });

    it('si no se pueden cubrir todos los demás → 500 cubrir_incompleto y la fila NO se cierra', async () => {
        h.cubrir.mockResolvedValue({ ok: true, cubiertos: 1 });
        const r = await aplicar(TODOS);
        expect(r.status).toBe(500);
        expect(await r.json()).toMatchObject({ error: 'cubrir_incompleto', payment_id: ID(1) });
        expect(h.cerrar).not.toHaveBeenCalled();
    });

    it('referencia ya usada en otro cobro → 409 y no se cubre nada', async () => {
        h.estampar.mockResolvedValue({ ok: false, duplicado: true, yaAplicado: { id: 'otro' } });
        expect((await aplicar(TODOS)).status).toBe(409);
        expect(h.cubrir).not.toHaveBeenCalled();
    });

    it('menos de 2 cobros o repetidos no entran por esta vía', async () => {
        expect((await aplicar([ID(1)])).status).toBe(400);
        expect((await aplicar([ID(1), ID(1)])).status).toBe(400);
    });
});
