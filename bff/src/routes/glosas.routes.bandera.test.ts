/**
 * (2026-11-27) Glosas apagadas por defecto (GLOSAS_HABILITADAS): crear responde 409 con un mensaje
 * claro y no llama al RPC. (Auditoría H2) Resolver y reabrir por la API también quedan cerrados con la bandera
 * apagada; con la bandera prendida, los errores de la base nueva se traducen a texto claro.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const { svc } = vi.hoisted(() => ({
    svc: {
        createGlosa: vi.fn(async () => 'g-nueva'),
        resolveGlosa: vi.fn(async () => undefined),
        reopenGlosa: vi.fn(async () => undefined),
        listGlosasBySchool: vi.fn(async () => [{ id: 'g1' }]),
        sendGlosaCreatedEmail: vi.fn(async () => undefined),
        sendGlosaResolvedEmail: vi.fn(async () => undefined),
        estadoDelCobroDeGlosa: vi.fn(async () => ({ estado: 'paid', esAbono: false }) as { estado: string; esAbono: boolean } | null),
    },
}));

vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getUser: async () => ({ data: { user: null }, error: new Error('x') }) } }) }));
vi.mock('../config/supabase', () => ({ supabase: {} }));
vi.mock('../middlewares/authMiddleware', () => ({
    requireAuth: (req: any, _res: any, next: any) => { req.user = { id: 'U1' }; next(); },
}));
vi.mock('../services/comprobante-sellado.service', () => ({
    sellarComprobante: vi.fn(), respuestaDelSellado: vi.fn(), limiteSellado: (_q: any, _s: any, n: any) => n(),
}));
vi.mock('../services/glosa.service', async (orig) => {
    const real = await orig<typeof import('../services/glosa.service')>();
    return { ...real, ...svc };
});

import router from './glosas.routes';
import { glosasHabilitadas } from '../services/glosas-bandera';

let server: Server; let base: string;
beforeAll(async () => {
    const app = express(); app.use(express.json()); app.use('/g', router);
    server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/g`;
});
afterAll(() => { server.close(); });
beforeEach(() => { Object.values(svc).forEach((f) => f.mockClear()); delete process.env.GLOSAS_HABILITADAS; });
afterEach(() => { delete process.env.GLOSAS_HABILITADAS; });

const post = (path: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const PAGO = '22222222-2222-4222-8222-222222222222';

describe('bandera GLOSAS_HABILITADAS', () => {
    it('apagada por defecto; se prende solo con un valor explícito', () => {
        expect(glosasHabilitadas({} as any)).toBe(false);
        expect(glosasHabilitadas({ GLOSAS_HABILITADAS: 'false' } as any)).toBe(false);
        expect(glosasHabilitadas({ GLOSAS_HABILITADAS: 'true' } as any)).toBe(true);
        expect(glosasHabilitadas({ GLOSAS_HABILITADAS: '1' } as any)).toBe(true);
    });
});

describe('POST / (crear glosa)', () => {
    it('apagada: 409 con el mensaje claro y sin llamar al RPC ni mandar correo', async () => {
        const r = await post('/', { paymentId: PAGO, reason: 'MONTO_DIFIERE' });
        expect(r.status).toBe(409);
        expect(await r.json()).toEqual({
            error: 'Las aclaraciones están desactivadas: usa Rechazar o pídele a la escuela mover el comprobante desde la app.',
            code: 'GLOSAS_DESACTIVADAS',
        });
        expect(svc.createGlosa).not.toHaveBeenCalled();
        expect(svc.sendGlosaCreatedEmail).not.toHaveBeenCalled();
    });

    it('prendida: crea como siempre (201)', async () => {
        process.env.GLOSAS_HABILITADAS = 'true';
        const r = await post('/', { paymentId: PAGO, reason: 'MONTO_DIFIERE' });
        expect(r.status).toBe(201);
        expect(svc.createGlosa).toHaveBeenCalledTimes(1);
    });
});

describe('(H2, atacante) con la bandera APAGADA no se resuelve ni se reabre por la API', () => {
    it.each(['/g1/resolve', '/g1/reopen'])('%s → 409 GLOSAS_DESACTIVADAS sin llamar al RPC', async (ruta) => {
        const r = await post(ruta, { outcome: 'ACEPTADA', resolutionNote: 'x', note: 'x' });
        expect(r.status).toBe(409);
        expect(await r.json()).toMatchObject({ code: 'GLOSAS_DESACTIVADAS' });
        expect(svc.resolveGlosa).not.toHaveBeenCalled();
        expect(svc.reopenGlosa).not.toHaveBeenCalled();
        expect(svc.sendGlosaResolvedEmail).not.toHaveBeenCalled();
    });

    it('ver las existentes sigue funcionando', async () => {
        const r = await fetch(base + '/');
        expect(r.status).toBe(200);
    });
});

describe('con la bandera PRENDIDA: resolver y reabrir, y los errores de la base en palabras', () => {
    beforeEach(() => { process.env.GLOSAS_HABILITADAS = 'true'; });

    it('(D5) resolver una glosa abierta: 200 y llama a resolveGlosa', async () => {
        const r = await post('/g1/resolve', { outcome: 'ACEPTADA', resolutionNote: 'revisado con el banco' });
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ ok: true, estado: 'paid', es_abono: false });
        expect(svc.resolveGlosa).toHaveBeenCalledWith('U1', 'g1', 'ACEPTADA', 'revisado con el banco');
    });

    it('(base v3) ACEPTADA que deja el cobro partial: se relee y se devuelve como abono, nunca «aprobado»', async () => {
        svc.estadoDelCobroDeGlosa.mockResolvedValueOnce({ estado: 'partial', esAbono: true });
        const r = await post('/g1/resolve', { outcome: 'ACEPTADA', resolutionNote: 'abono' });
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ ok: true, estado: 'partial', es_abono: true });
    });

    it.each([
        ['comprobante_ya_aplicado: el comprobante (M1) ya se acreditó en otros cobros (X)', /ya se acreditó \(en este u otros cobros\)/],
        ['comprobante_ya_acreditado: el comprobante ya se acreditó completo; ratifica la glosa o mueve el comprobante', /ya se acreditó \(en este u otros cobros\)/],
        ['glosa_sin_comprobante: el cobro ya no está en aclaración con su comprobante (está paid)', /ya no está en aclaración con su comprobante/],
        ['nivel_3: el comprobante no cubre el cobro y la escuela no recibe abonos', /no cubre el cobro y la escuela no recibe abonos/],
    ])('(base v3) error del núcleo «%s» → 409 con texto claro, nunca éxito', async (msg, patron) => {
        const { GlosaRpcError } = await import('../services/glosa.service');
        svc.resolveGlosa.mockRejectedValueOnce(new GlosaRpcError(msg, 'P0001'));
        const r = await post('/g1/resolve', { outcome: 'ACEPTADA', resolutionNote: 'x' });
        expect(r.status).toBe(409);
        const b = await r.json();
        expect(b.error).toMatch(patron);
        expect(b.ok).toBeUndefined();
        expect(svc.sendGlosaResolvedEmail).not.toHaveBeenCalled();
    });
});

describe('reabrir con la bandera prendida', () => {
    beforeEach(() => { process.env.GLOSAS_HABILITADAS = 'true'; });

    it('glosa_no_reabrible → 409 con texto claro', async () => {
        const { GlosaRpcError } = await import('../services/glosa.service');
        svc.reopenGlosa.mockRejectedValueOnce(new GlosaRpcError('glosa_no_reabrible: el comprobante ya se soltó del cobro (pending)', 'P0001'));
        const r = await post('/g1/reopen', { note: 'reabrir' });
        expect(r.status).toBe(409);
        expect(await r.json()).toMatchObject({ code: 'glosa_no_reabrible', error: expect.stringMatching(/No se puede reabrir/) });
    });

    it('control: reabre (200)', async () => {
        const r = await post('/g1/reopen', { note: 'reabrir' });
        expect(r.status).toBe(200);
        expect(svc.reopenGlosa).toHaveBeenCalledWith('U1', 'g1', 'reabrir');
    });
});

describe('(base v5) ACEPTADA que deja el cobro pagado CON revisión', () => {
    beforeEach(() => { process.env.GLOSAS_HABILITADAS = 'true'; });
    it('la respuesta trae la nota «Revisar: …» para mostrarla', async () => {
        svc.estadoDelCobroDeGlosa.mockResolvedValueOnce({ estado: 'paid', esAbono: false, revisar: 'Revisar: este comprobante también acreditó $85.000 en un cobro de otra identidad' } as any);
        const r = await post('/g1/resolve', { outcome: 'ACEPTADA', resolutionNote: 'ok' });
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ ok: true, estado: 'paid', es_abono: false, revisar: 'Revisar: este comprobante también acreditó $85.000 en un cobro de otra identidad' });
    });
    it('supera_comprobante con el código en details → 409 con texto claro', async () => {
        const { GlosaRpcError } = await import('../services/glosa.service');
        svc.resolveGlosa.mockRejectedValueOnce(new GlosaRpcError('El comprobante trae $1 y se intentó registrar $2.', 'P0001', 'supera_comprobante'));
        const r = await post('/g1/resolve', { outcome: 'ACEPTADA', resolutionNote: 'ok' });
        expect(r.status).toBe(409);
        expect(await r.json()).toMatchObject({ code: 'supera_comprobante' });
    });
});
