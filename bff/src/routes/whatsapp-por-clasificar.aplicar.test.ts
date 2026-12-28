/**
 * POST /:schoolId/por-clasificar/:id/aplicar (2026-11-27):
 *  - H9: si el estampado no tocó el cobro (`actualizado: false`, el cobro dejó de estar abierto), la fila NO se
 *    cierra como «aplicado»: 409 `cobro_cambio` y sigue en Por clasificar.
 *  - H17: lo que el comprobante debe decir es el SALDO del cobro elegido (valor − abonado − pronto pago), no el
 *    monto del comprobante (así el veredicto marca MONTO_DIFIERE cuando corresponde).
 * Datos inventados.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const S = '11111111-1111-4111-8111-111111111111';
const PAGO = '22222222-2222-4222-8222-222222222222';

const h = vi.hoisted(() => ({
    estampar: vi.fn(),
    cerrar: vi.fn(async () => ({ ok: true, http: 200, codigo: 'ok' })),
    inserts: [] as { tabla: string; v: any }[],
    errorInsert: null as any,
    /** (N6) Ya hay en el historial una constancia con esa nota (un intento anterior). */
    constanciaExiste: false,
    pago: { id: '22222222-2222-4222-8222-222222222222', amount: 180000, amount_paid: 50000, early_payment_discount_applied: 0, concept: 'Mensualidad 11/2026', due_date: '2026-11-05', child_id: 'h1', status: 'partial', payment_category: 'mensualidad' } as any,
}));

function chain(result: any) {
    const c: any = {};
    for (const m of ['select', 'eq', 'in', 'order', 'limit', 'ilike', 'or', 'neq', 'is']) c[m] = () => c;
    c.maybeSingle = () => Promise.resolve(result);
    c.insert = (v: any) => { h.inserts.push({ tabla: c.__tabla, v }); return Promise.resolve({ data: null, error: h.errorInsert }); };
    c.then = (ok: any, ko: any) => Promise.resolve(result).then(ok, ko);
    return c;
}

vi.mock('../config/supabase', () => ({
    supabase: {
        from: (t: string) => {
            if (t === 'wa_comprobantes_por_clasificar') return chain({ data: { id: 'f1', school_id: S, queue_id: 'q1', monto: 150000, estado: 'por_clasificar', storage_path: 'x.jpg' }, error: null });
            if (t === 'whatsapp_inbound_queue') return chain({ data: { pregunta_ocr: { ocr: { amount: 150000, reference: 'R1' }, sha: 'a'.repeat(64), storagePath: 'x.jpg' } }, error: null });
            if (t === 'payments') return chain({ data: h.pago, error: null });
            if (t === 'payment_audit_logs') { const c = chain({ data: h.constanciaExiste ? [{ id: 'log1' }] : [], error: null }); c.__tabla = t; return c; }
            return chain({ data: null, error: null });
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

import router from './whatsapp-por-clasificar.routes';

let server: Server; let base: string;
beforeAll(async () => {
    const app = express(); app.use(express.json()); app.use('/w', router);
    server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/w`;
});
afterAll(() => { server.close(); });
beforeEach(() => { h.estampar.mockReset(); h.cerrar.mockClear(); h.inserts = []; h.errorInsert = null; h.constanciaExiste = false; h.pago = { ...h.pago, receipt_url: null }; });

const aplicar = () => fetch(`${base}/${S}/por-clasificar/f1/aplicar`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ payment_id: PAGO }),
});

describe('Por clasificar → Aplicar a un cobro', () => {
    it('H17: el esperado es el saldo del cobro ($180.000 − $50.000 abonados = $130.000), no el monto del comprobante', async () => {
        h.estampar.mockResolvedValue({ ok: true, veredicto: { verdict: 'amarillo' }, actualizado: true });
        const r = await aplicar();
        expect(r.status).toBe(200);
        expect(h.estampar.mock.calls[0][2]).toBe(130000);
        expect(h.cerrar).toHaveBeenCalledTimes(1);
    });

    it('H9: el estampado no tocó el cobro → 409 cobro_cambio y la fila NO se cierra', async () => {
        h.estampar.mockResolvedValue({ ok: true, veredicto: { verdict: 'verde' }, actualizado: false });
        const r = await aplicar();
        expect(r.status).toBe(409);
        expect(await r.json()).toMatchObject({ error: 'cobro_cambio' });
        expect(h.cerrar).not.toHaveBeenCalled();
    });

    it('(N6, auditoría 7) cobro abonado con el comprobante del primer abono → la constancia va al historial ANTES de estampar', async () => {
        h.pago = { ...h.pago, receipt_url: 'escuela/abono1.jpg', receipt_storage_bucket: 'payment-receipts' };
        h.estampar.mockImplementation(async () => { expect(h.inserts).toHaveLength(1); return { ok: true, veredicto: { verdict: 'amarillo' }, actualizado: true }; });
        const r = await aplicar();
        expect(r.status).toBe(200);
        // (E5, auditoría 8) Antes: el INTENTO. Después del estampado con éxito: el hecho.
        expect(h.inserts).toHaveLength(2);
        expect(h.inserts[0]).toMatchObject({ tabla: 'payment_audit_logs', v: { payment_id: PAGO, school_id: S, changed_by: 'U1' } });
        expect(h.inserts[0].v.notes).toContain('payment-receipts/escuela/abono1.jpg');
        expect(h.inserts[0].v.notes).toContain('va a reemplazarlo (intento) por x.jpg');
        expect(h.inserts[0].v.notes).not.toMatch(/lo reemplaz[aó] por/);
        expect(h.inserts[1].v.notes).toContain('payment-receipts/escuela/abono1.jpg');
        expect(h.inserts[1].v.notes).toContain('lo reemplazó por x.jpg');
        expect(await r.json()).toEqual({ ok: true, payment_id: PAGO, veredicto: 'amarillo' });
        // Solo si el cobro SIGUE con ese archivo.
        expect(h.estampar.mock.calls[0][3]).toMatchObject({ estados: ['pending', 'overdue', 'partial'], archivo: 'escuela/abono1.jpg' });
    });

    it('(N6) si la constancia NO se puede guardar (dos intentos) → 500 historial_no_guardado SIN estampar ni cerrar', async () => {
        h.pago = { ...h.pago, receipt_url: 'escuela/abono1.jpg' };
        h.errorInsert = { message: 'boom' };
        h.estampar.mockResolvedValue({ ok: true, veredicto: { verdict: 'amarillo' }, actualizado: true });
        const r = await aplicar();
        expect(r.status).toBe(500);
        expect(await r.json()).toMatchObject({ error: 'historial_no_guardado' });
        expect(h.inserts).toHaveLength(2);
        expect(h.estampar).not.toHaveBeenCalled();
        expect(h.cerrar).not.toHaveBeenCalled();
    });

    it('(N6) la constancia ya estaba (reintento tras un 409/500 o tras un cierre fallido) → no se duplica', async () => {
        h.pago = { ...h.pago, receipt_url: 'escuela/abono1.jpg' };
        h.constanciaExiste = true;
        h.estampar.mockResolvedValue({ ok: true, veredicto: { verdict: 'amarillo' }, actualizado: true });
        expect((await aplicar()).status).toBe(200);
        expect(h.inserts).toEqual([]);
        expect(h.estampar).toHaveBeenCalledTimes(1);
    });

    for (const [caso, resultado, http] of [
        ['el cobro cambió (409 cobro_cambio)', { ok: true, veredicto: { verdict: 'verde' }, actualizado: false }, 409],
        ['referencia ya usada en otro cobro (409)', { ok: false, duplicado: true, yaAplicado: { id: 'otro' } }, 409],
        ['error al estampar (500)', { ok: false, error: 'boom' }, 500],
    ] as [string, any, number][]) {
        it(`(N6) ${caso} → la fila NO se cierra; la constancia (escrita antes) nombra el archivo anterior, que sigue intacto`, async () => {
            h.pago = { ...h.pago, receipt_url: 'escuela/abono1.jpg' };
            h.estampar.mockResolvedValue(resultado);
            const r = await aplicar();
            expect(r.status).toBe(http);
            // (E5, auditoría 8) El intento y después el intento FALLIDO; nunca «lo reemplazó».
            expect(h.inserts).toHaveLength(2);
            expect(h.inserts[0].v.notes).toContain('va a reemplazarlo (intento) por x.jpg');
            // (M4, auditoría 9) Con error al estampar no se sabe si el UPDATE quedó: «no se pudo confirmar», nunca «NO lo reemplazó».
            if (http === 500) {
                expect(h.inserts[1].v.notes).toContain('no se pudo confirmar el reemplazo (error: boom)');
                expect(h.inserts[1].v.notes).not.toContain('NO lo reemplazó');
            } else expect(h.inserts[1].v.notes).toContain('NO lo reemplazó (intento fallido');
            expect(h.inserts.some((i) => /lo reemplaz[aó] por/.test(i.v.notes))).toBe(false);
            expect(h.cerrar).not.toHaveBeenCalled();
        });
    }

    it('(E5, auditoría 8) si la nota de DESPUÉS no se puede guardar, el estampado ya ocurrió: 200 igual (la constancia del anterior quedó antes)', async () => {
        h.pago = { ...h.pago, receipt_url: 'escuela/abono1.jpg' };
        h.estampar.mockImplementation(async () => { h.errorInsert = { message: 'boom' }; return { ok: true, veredicto: { verdict: 'amarillo' }, actualizado: true }; });
        const r = await aplicar();
        expect(r.status).toBe(200);
        expect(h.inserts[0].v.notes).toContain('va a reemplazarlo (intento) por x.jpg');
        expect(h.cerrar).toHaveBeenCalledTimes(1);
    });

    it('(E5) reanuda (la referencia ya está en ESTE cobro) con otro archivo guardado → cierra, pero NO anota «lo reemplazó» (no se estampó nada ahora)', async () => {
        h.pago = { ...h.pago, receipt_url: 'escuela/abono1.jpg' };
        h.estampar.mockResolvedValue({ ok: false, duplicado: true, yaAplicado: { id: PAGO } });
        expect((await aplicar()).status).toBe(200);
        expect(h.inserts.some((i) => /lo reemplazó por/.test(i.v.notes))).toBe(false);
    });

    it('(N6) reanuda: reintento tras un cierre fallido (el comprobante ya está en ESTE cobro) → cierra sin escribir otra constancia', async () => {
        h.pago = { ...h.pago, receipt_url: 'x.jpg' };
        h.estampar.mockResolvedValue({ ok: false, duplicado: true, yaAplicado: { id: PAGO } });
        const r = await aplicar();
        expect(r.status).toBe(200);
        expect(h.inserts).toEqual([]);
        expect(h.cerrar).toHaveBeenCalledTimes(1);
    });

    it('(D-A8) cobro sin comprobante → escritura optimista igual (`archivo: null`: solo si sigue sin archivo) y sin historial', async () => {
        h.estampar.mockResolvedValue({ ok: true, veredicto: { verdict: 'amarillo' }, actualizado: true });
        expect((await aplicar()).status).toBe(200);
        expect(h.inserts).toEqual([]);
        expect(h.estampar.mock.calls[0][3]).toMatchObject({ archivo: null });
    });
});
