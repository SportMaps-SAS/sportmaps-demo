/**
 * POST /:schoolId/por-clasificar/:id/repartir (2026-12-14): un comprobante repartido entre varios cobros, sin exigir
 * suma exacta; el sobrante queda como saldo a favor. Todo vive en la RPC `repartir_comprobante`; aquí se prueba el
 * contrato de la ruta: gate de administración, validación del cuerpo, sesión del usuario y traducción codigo → HTTP.
 * Datos inventados.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const S = '11111111-1111-4111-8111-111111111111';
const F = '33333333-3333-4333-8333-333333333333';
const P = (n: number) => `22222222-2222-4222-8222-22222222222${n}`;

const h = vi.hoisted(() => ({
    rpc: vi.fn(),
    createClient: vi.fn(),
    admin: true,
}));

vi.mock('@supabase/supabase-js', () => ({
    createClient: (...a: any[]) => { h.createClient(...a); return { rpc: (...r: any[]) => h.rpc(...r) }; },
}));
vi.mock('../config/supabase', () => ({ supabase: { from: () => ({}), storage: { from: () => ({}) } } }));
vi.mock('../middlewares/authMiddleware', () => ({
    requireAuth: (req: any, _res: any, next: any) => { req.user = { id: 'U1' }; next(); },
}));
vi.mock('./whatsapp-admin.routes', () => ({ administraEstaEscuela: async () => h.admin }));
vi.mock('../jobs/whatsapp-queue.job', () => ({ estamparComprobante: vi.fn() }));
vi.mock('../services/wa-cobro-desde-comprobante.service', () => ({ anularCobroCreado: vi.fn(), crearCobroDesdeComprobante: vi.fn() }));
vi.mock('../services/wa-comprobante-por-clasificar.service', () => ({ cerrarPorClasificar: vi.fn(), lecturaComoOcr: (o: any) => o }));

import router from './whatsapp-por-clasificar.routes';

let server: Server; let base: string;
beforeAll(async () => {
    process.env.SUPABASE_URL = 'http://localhost:54321';
    process.env.SUPABASE_ANON_KEY = 'anon';
    const app = express(); app.use(express.json()); app.use('/w', router);
    server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/w`;
});
afterAll(() => { server.close(); });
beforeEach(() => { h.rpc.mockReset(); h.createClient.mockClear(); h.admin = true; });

const repartir = (body: unknown, id = F) => fetch(`${base}/${S}/por-clasificar/${id}/repartir`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tok123' }, body: JSON.stringify(body),
});
const TRES = { allocations: [{ payment_id: P(1), monto: 200000 }, { payment_id: P(2), monto: 150000 }, { payment_id: P(3), monto: 120000 }] };

describe('Por clasificar → Repartir un comprobante', () => {
    it('reparte con la sesión del usuario y devuelve aplicados + sobrante (comprobante 550.000 en 3 cobros)', async () => {
        h.rpc.mockResolvedValue({ data: { ok: true, aplicados: TRES.allocations, sobrante: 80000, payment_id_principal: P(3) }, error: null });
        const r = await repartir(TRES);
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ ok: true, aplicados: TRES.allocations, sobrante: 80000, payment_id: P(3) });
        expect(h.rpc).toHaveBeenCalledWith('repartir_comprobante', { p_school_id: S, p_queue_id: F, p_allocations: TRES.allocations });
        // La RPC lee auth.uid(): el cliente lleva el token de quien pide, no la llave de servicio.
        expect(h.createClient.mock.calls[0][2]).toEqual({ global: { headers: { Authorization: 'Bearer tok123' } } });
    });

    it('no es administración de la escuela → 403 y la RPC ni se llama', async () => {
        h.admin = false;
        expect((await repartir(TRES)).status).toBe(403);
        expect(h.rpc).not.toHaveBeenCalled();
    });

    it('cuerpo inválido (vacío, monto ≤ 0, uuid malo, repetidos, más de 8) → 400 sin llamar a la RPC', async () => {
        expect((await repartir({ allocations: [] })).status).toBe(400);
        expect((await repartir({ allocations: [{ payment_id: P(1), monto: 0 }] })).status).toBe(400);
        expect((await repartir({ allocations: [{ payment_id: P(1), monto: -5 }] })).status).toBe(400);
        expect((await repartir({ allocations: [{ payment_id: 'x', monto: 5 }] })).status).toBe(400);
        expect((await repartir({ allocations: [{ payment_id: P(1), monto: '5' }] })).status).toBe(400);
        expect(await (await repartir({ allocations: [{ payment_id: P(1), monto: 5 }, { payment_id: P(1), monto: 6 }] })).json()).toMatchObject({ error: 'cobros_repetidos' });
        expect((await repartir({ allocations: Array.from({ length: 9 }, (_, i) => ({ payment_id: `22222222-2222-4222-8222-2222222222${10 + i}`, monto: 1 })) })).status).toBe(400);
        expect((await repartir(TRES, 'no-uuid')).status).toBe(400);
        expect(h.rpc).not.toHaveBeenCalled();
    });

    it.each([
        ['monto_invalido', 400], ['suma_excede', 400], ['varios_duenos', 400],
        ['sin_permiso', 403], ['no_encontrada', 404], ['cobro_no_encontrado', 404],
        ['cola_cerrada', 409], ['cobro_no_abierto', 409], ['pago_cambio', 409], ['sin_archivo', 409], ['referencia_ya_usada', 409],
    ])('codigo %s → HTTP %i, con el codigo como error y el detalle de la RPC', async (codigo, http) => {
        h.rpc.mockResolvedValue({ data: { ok: false, codigo, payment_id: P(2) }, error: null });
        const r = await repartir(TRES);
        expect(r.status).toBe(http);
        expect(await r.json()).toMatchObject({ error: codigo, payment_id: P(2) });
    });

    it('un codigo que no conoce → 500 con el codigo; un error de la base → 500', async () => {
        h.rpc.mockResolvedValue({ data: { ok: false, codigo: 'raro' }, error: null });
        const r1 = await repartir(TRES);
        expect(r1.status).toBe(500);
        expect(await r1.json()).toMatchObject({ error: 'raro' });
        h.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
        const r2 = await repartir(TRES);
        expect(r2.status).toBe(500);
        expect(await r2.json()).toMatchObject({ error: 'repartir_fallo' });
    });
});
