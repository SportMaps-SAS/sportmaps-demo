/**
 * «Llegó el pago de convocatoria» (2026-12-01): POST /:schoolId/por-clasificar/:id/crear-servicio con el ítem
 * «Convocatoria Sede Suba» (kind 'otro', opciones Pago completo / Cyber Lunes). La base exige el monto exacto de la
 * opción (monto_no_coincide → 422); dos administradores a la vez: uno crea, el otro recibe 409. Datos inventados.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const S = '11111111-1111-4111-8111-111111111111';
const ITEM = '33333333-3333-4333-8333-333333333333';
const LEAD = '44444444-4444-4444-8444-444444444444';

const h = vi.hoisted(() => ({
    crear: vi.fn(),
    estampar: vi.fn(),
    cerrar: vi.fn(),
    anular: vi.fn(),
    monto: 130500,
}));

function chain(result: () => any) {
    const c: any = {};
    for (const m of ['select', 'eq', 'in', 'order', 'limit', 'ilike', 'or', 'neq', 'is']) c[m] = () => c;
    c.maybeSingle = () => Promise.resolve(result());
    c.then = (ok: any, ko: any) => Promise.resolve(result()).then(ok, ko);
    return c;
}
vi.mock('../config/supabase', () => ({
    supabase: {
        from: (t: string) => {
            if (t === 'wa_comprobantes_por_clasificar') return chain(() => ({ data: { id: 'f1', school_id: S, queue_id: 'q1', monto: h.monto, estado: 'por_clasificar', storage_path: 'x.jpg', contacto: '573001112233' }, error: null }));
            if (t === 'whatsapp_inbound_queue') return chain(() => ({ data: { pregunta_ocr: { ocr: { amount: h.monto, reference: 'R1' }, sha: 'a'.repeat(64), storagePath: 'x.jpg' } }, error: null }));
            if (t === 'school_tournament_items') return chain(() => ({ data: { id: ITEM, kind: 'otro', name: 'Convocatoria Sede Suba' }, error: null }));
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
vi.mock('../services/wa-cobro-desde-comprobante.service', () => ({
    anularCobroCreado: (...a: any[]) => h.anular(...a), crearCobroDesdeComprobante: (...a: any[]) => h.crear(...a),
}));
vi.mock('../services/wa-comprobante-por-clasificar.service', () => ({
    cerrarPorClasificar: (...a: any[]) => h.cerrar(...a), lecturaComoOcr: (o: any) => o,
}));

import router from './whatsapp-por-clasificar.routes';

let server: Server; let base: string;
beforeAll(async () => {
    const app = express(); app.use(express.json()); app.use('/w', router);
    server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/w`;
});
afterAll(() => { server.close(); });
beforeEach(() => {
    h.crear.mockReset(); h.estampar.mockReset(); h.cerrar.mockReset(); h.anular.mockReset(); h.monto = 130500;
});

const crear = (opcion = 'cyber_lunes') => fetch(`${base}/${S}/por-clasificar/f1/crear-servicio`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ item_id: ITEM, opcion, dueno: { tipo: 'lead', id: LEAD } }),
});

describe('crear-servicio con un ítem de convocatoria', () => {
    it('Cyber Lunes con el monto exacto: crea el cobro del ítem para el prospecto y lo deja en revisión', async () => {
        h.crear.mockResolvedValue({ ok: true, paymentId: 'pay-1', precio: 130500, esAbono: false, yaExistia: false, concepto: 'Convocatoria Sede Suba · Cyber Lunes 10 % — Ana' });
        h.estampar.mockResolvedValue({ ok: true, veredicto: { verdict: 'verde' }, actualizado: true });
        h.cerrar.mockResolvedValue({ ok: true });
        const r = await crear();
        expect(r.status).toBe(200);
        expect(h.crear.mock.calls[0][0]).toMatchObject({
            schoolId: S, queueId: 'q1', categoria: 'otro', monto: 130500, fuente: 'tournament_item', fuenteId: ITEM,
            opcion: 'cyber_lunes', leadId: LEAD, concepto: null,
        });
        expect(h.estampar.mock.calls[0][1]).toMatchObject({ id: 'pay-1', concept: expect.stringMatching(/^Convocatoria Sede Suba/) });
        expect(h.cerrar.mock.calls[0][0]).toMatchObject({ resolucion: 'cobro_de_servicio_creado', paymentId: 'pay-1' });
    });

    it('monto distinto del de la opción: la base dice monto_no_coincide → 422 con el precio, sin estampar ni cerrar', async () => {
        h.monto = 145000;
        h.crear.mockResolvedValue({ ok: false, codigo: 'monto_no_coincide', precio: 130500 });
        const r = await crear('cyber_lunes');
        expect(r.status).toBe(422);
        expect(await r.json()).toMatchObject({ error: 'monto_no_coincide', precio: 130500 });
        expect(h.estampar).not.toHaveBeenCalled();
        expect(h.cerrar).not.toHaveBeenCalled();
    });

    it('dos clasificaciones simultáneas: una queda, la otra recibe 409 y no anula el cobro', async () => {
        // La RPC es idempotente por la fila de la cola: el segundo recibe el MISMO cobro (yaExistia).
        h.crear
            .mockResolvedValueOnce({ ok: true, paymentId: 'pay-1', precio: 130500, esAbono: false, yaExistia: false })
            .mockResolvedValueOnce({ ok: true, paymentId: 'pay-1', precio: 130500, esAbono: false, yaExistia: true });
        h.estampar
            .mockResolvedValueOnce({ ok: true, veredicto: { verdict: 'verde' }, actualizado: true })
            .mockResolvedValueOnce({ ok: false, duplicado: true, yaAplicado: { id: 'pay-1' } });
        h.cerrar
            .mockResolvedValueOnce({ ok: true })
            .mockResolvedValueOnce({ ok: false, codigo: 'ya_cerrado', http: 409, estado: 'cobro_de_servicio_creado' });
        const [a, b] = await Promise.all([crear(), crear()]);
        expect([a.status, b.status].sort()).toEqual([200, 409]);
        expect(h.anular).not.toHaveBeenCalled();
    });
});
