/**
 * POST /:schoolId/por-clasificar/:id/vincular-soporte (2026-12-08, Monster: ~66 comprobantes descartados con «Ya lo
 * registré en Pagos» cuyos pagos quedaron sin soporte). Datos inventados.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const S = '11111111-1111-4111-8111-111111111111';
const FILA = '33333333-3333-4333-8333-333333333333';
const ID = (n: number) => `22222222-2222-4222-8222-22222222222${n}`;

const h = vi.hoisted(() => ({
    fila: null as any,
    pagos: [] as any[],
    escritos: [] as any[],
    cerrar: vi.fn(async () => ({ ok: true, http: 200, codigo: 'ok' })),
    updateFila: vi.fn(),
    // Cuántos pagos logra escribir el UPDATE (carrera: otro puso un soporte antes).
    alcanza: Infinity,
}));

function chain(result: (ctx: { ids?: string[]; op?: string; vals?: any }) => any) {
    const c: any = {}; const ctx: any = {};
    for (const m of ['select', 'eq', 'order', 'limit', 'ilike', 'is', 'not', 'gte', 'neq']) c[m] = () => c;
    c.in = (_k: string, v: string[]) => { ctx.ids = v; return c; };
    c.update = (v: any) => { ctx.op = 'update'; ctx.vals = v; return c; };
    c.maybeSingle = () => Promise.resolve(result(ctx));
    c.then = (ok: any, ko: any) => Promise.resolve(result(ctx)).then(ok, ko);
    return c;
}
vi.mock('../config/supabase', () => ({
    supabase: {
        from: (t: string) => {
            if (t === 'wa_comprobantes_por_clasificar') return chain((x) => {
                if (x.op === 'update') { h.updateFila(x.vals); return { data: null, error: null }; }
                return { data: h.fila, error: null };
            });
            if (t === 'payments') return chain((x) => {
                if (x.op === 'update') {
                    if ('receipt_url' in x.vals && x.vals.receipt_url) {
                        const ok = (x.ids ?? []).slice(0, h.alcanza).map((id) => ({ id, receipt_number: null }));
                        h.escritos.push(...ok.map((o) => o.id));
                        return { data: ok, error: null };
                    }
                    return { data: [], error: null };
                }
                return { data: h.pagos.filter((p) => !x.ids || x.ids.includes(p.id)), error: null };
            });
            return chain(() => ({ data: null, error: null }));
        },
        storage: { from: () => ({}) },
    },
}));
vi.mock('../middlewares/authMiddleware', () => ({
    requireAuth: (req: any, _res: any, next: any) => { req.user = { id: 'U1' }; next(); },
}));
vi.mock('./whatsapp-admin.routes', () => ({ administraEstaEscuela: async () => true }));
vi.mock('../jobs/whatsapp-queue.job', () => ({ estamparComprobante: vi.fn() }));
vi.mock('../services/wa-cobro-desde-comprobante.service', () => ({ anularCobroCreado: vi.fn(), crearCobroDesdeComprobante: vi.fn() }));
vi.mock('../services/wa-comprobante-por-clasificar.service', () => ({
    cerrarPorClasificar: (...a: any[]) => (h.cerrar as any)(...a), lecturaComoOcr: (o: any) => o,
}));
vi.mock('../services/whatsapp-excedente.service', async (orig) => ({ ...(await orig<any>()) }));

import router from './whatsapp-por-clasificar.routes';

let server: Server; let base: string;
beforeAll(async () => {
    const app = express(); app.use(express.json()); app.use('/w', router);
    server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/w`;
});
afterAll(() => { server.close(); });

const pago = (n: number, pagado: number, extra: Record<string, unknown> = {}) => ({
    id: ID(n), status: 'paid', amount_paid: pagado, receipt_url: null, receipt_number: null, child_id: 'h1', unregistered_athlete_id: null, user_id: null, ...extra,
});
beforeEach(() => {
    h.cerrar.mockClear(); h.updateFila.mockClear(); h.escritos = []; h.alcanza = Infinity;
    h.fila = { id: FILA, school_id: S, monto: 515000, estado: 'descartado', storage_path: 'esc/whatsapp/x.jpg', referencia: 'M1' };
    h.pagos = [pago(1, 165000), pago(2, 85000), pago(3, 85000), pago(4, 180000)];
});
const vincular = (ids: string[], extra: Record<string, unknown> = {}) => fetch(`${base}/${S}/por-clasificar/${FILA}/vincular-soporte`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ payment_ids: ids, ...extra }),
});
const TODOS = [ID(1), ID(2), ID(3), ID(4)];

describe('Por clasificar → vincular el soporte a pagos ya registrados', () => {
    it('suma exacta: el archivo queda en TODOS los pagos y la fila descartada se marca vinculada', async () => {
        const r = await vincular(TODOS);
        expect(r.status).toBe(200);
        expect(await r.json()).toMatchObject({ ok: true, vinculados: 4, suma: 515000, monto: 515000 });
        expect(h.escritos).toEqual(TODOS);
        expect(h.updateFila).toHaveBeenCalledWith(expect.objectContaining({ payment_id: ID(1), resolucion: 'soporte_vinculado_a_pago_registrado' }));
        expect(h.cerrar).not.toHaveBeenCalled();
    });

    it('una fila todavía abierta se cierra por la RPC de siempre', async () => {
        h.fila.estado = 'por_clasificar'; h.fila.monto = 85000; h.pagos = [pago(2, 85000)];
        const r = await vincular([ID(2)]);
        expect(r.status).toBe(200);
        expect(h.cerrar).toHaveBeenCalledWith(expect.objectContaining({ id: FILA, paymentId: ID(2), resolucion: 'soporte_vinculado_a_pago_registrado' }));
    });

    it('la suma no cuadra → 422 con la diferencia, no escribe nada; con «forzar» sí', async () => {
        const r = await vincular([ID(1), ID(2)]);
        expect(r.status).toBe(422);
        expect(await r.json()).toMatchObject({ error: 'suma_no_cuadra', suma: 250000, monto: 515000, diferencia: 265000 });
        expect(h.escritos).toEqual([]);
        expect((await vincular([ID(1), ID(2)], { forzar: true })).status).toBe(200);
    });

    it('un pago que ya tiene soporte NO se pisa', async () => {
        h.pagos[0].receipt_url = 'otro.jpg';
        const r = await vincular(TODOS);
        expect(r.status).toBe(409);
        expect(await r.json()).toMatchObject({ error: 'ya_tiene_soporte' });
        expect(h.escritos).toEqual([]);
    });

    it('pagos de personas distintas → 422; un cobro abierto → 422 (para eso está «Aplicar»)', async () => {
        h.pagos[1].child_id = 'h2';
        expect((await (await vincular(TODOS)).json()).error).toBe('varios_duenos');
        h.pagos[1].child_id = 'h1'; h.pagos[0].status = 'pending';
        expect((await (await vincular(TODOS)).json()).error).toBe('pago_no_registrado');
    });

    it('carrera: si no alcanza a escribir todos, devuelve 409 y deshace lo escrito', async () => {
        h.alcanza = 2;
        const r = await vincular(TODOS);
        expect(r.status).toBe(409);
        expect(await r.json()).toMatchObject({ error: 'pago_cambio' });
    });

    it('un comprobante ya aplicado a un cobro no se vincula; uno sin archivo tampoco', async () => {
        h.fila.estado = 'aplicado';
        expect((await vincular(TODOS)).status).toBe(409);
        h.fila.estado = 'descartado'; h.fila.storage_path = null;
        expect((await vincular(TODOS)).status).toBe(422);
    });
});
