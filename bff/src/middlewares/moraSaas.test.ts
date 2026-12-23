import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('../config/supabase', () => ({ supabase: { rpc: (...a: any[]) => rpc(...a) } }));

import {
    escuelaBloqueadaPorMora, invalidarCacheMora, nivelDeMora, rechazarPorMoraSaas, rutaLibreDeMora,
} from './moraSaas';

function ctx(over: Record<string, any> = {}) {
    const req: any = {
        originalUrl: '/api/v1/students', schoolId: 'esc-1', role: 'coach',
        user: { id: 'u-1' }, log: { warn: vi.fn(), error: vi.fn() }, ...over,
    };
    const res: any = {
        statusCode: 200, body: null,
        status(c: number) { this.statusCode = c; return this; },
        json(b: any) { this.body = b; return this; },
    };
    return { req, res };
}

/** rpc que responde según el nombre de la función. */
function rpcResponde(bloqueada: boolean, gate: string) {
    rpc.mockImplementation(async (fn: string) =>
        fn === 'school_billing_is_blocked' ? { data: bloqueada, error: null } : { data: gate, error: null });
}

beforeEach(() => {
    rpc.mockReset();
    invalidarCacheMora();
    process.env.BLOQUEO_MORA_SAAS = 'true';
});

describe('rutaLibreDeMora', () => {
    it('deja libres webhooks, /me, soporte, admin y la factura SaaS', () => {
        for (const r of ['/api/v1/webhooks/wompi', '/api/v1/me', '/api/v1/support/tickets',
            '/api/v1/admin/x', '/api/v1/platform/invoices/abc/pdf-url', '/api/v1/public/tienda?x=1']) {
            expect(rutaLibreDeMora(r)).toBe(true);
        }
    });
    it('no deja libre el resto, ni prefijos parecidos', () => {
        expect(rutaLibreDeMora('/api/v1/students')).toBe(false);
        expect(rutaLibreDeMora('/api/v1/mensaje-publico')).toBe(false);
        expect(rutaLibreDeMora('/api/v1/administracion')).toBe(false);
    });
});

describe('apagado por defecto', () => {
    it('sin BLOQUEO_MORA_SAAS no consulta ni bloquea', async () => {
        process.env.BLOQUEO_MORA_SAAS = 'false';
        const { req, res } = ctx();
        expect(await rechazarPorMoraSaas(req, res)).toBe(false);
        expect(await escuelaBloqueadaPorMora('esc-1')).toBe(false);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('rechazarPorMoraSaas', () => {
    it('staff de escuela bloqueada: 402 billing_overdue sin datos de la deuda', async () => {
        rpcResponde(true, 'blocked_staff');
        const { req, res } = ctx();
        expect(await rechazarPorMoraSaas(req, res)).toBe(true);
        expect(res.statusCode).toBe(402);
        expect(res.body.code).toBe('billing_overdue');
        expect(res.body.level).toBe('staff');
        expect(res.body.contact).toBeUndefined();
    });
    it('admin de escuela bloqueada: 402 con contacto', async () => {
        rpcResponde(true, 'blocked_admin');
        const { req, res } = ctx({ role: 'owner' });
        expect(await rechazarPorMoraSaas(req, res)).toBe(true);
        expect(res.body.level).toBe('admin');
        expect(res.body.contact).toBeDefined();
    });
    it('bloquea también las lecturas (GET): no mira el método', async () => {
        rpcResponde(true, 'blocked_staff');
        const { req, res } = ctx({ method: 'GET' });
        expect(await rechazarPorMoraSaas(req, res)).toBe(true);
    });
    it('padre/atleta: la BD dice open → pasa, aunque la escuela esté bloqueada', async () => {
        rpcResponde(true, 'open');
        const { req, res } = ctx({ role: 'parent' });
        expect(await rechazarPorMoraSaas(req, res)).toBe(false);
        expect(res.statusCode).toBe(200);
    });
    it('escuela al día: no pregunta por el usuario', async () => {
        rpcResponde(false, 'blocked_admin');
        const { req, res } = ctx();
        expect(await rechazarPorMoraSaas(req, res)).toBe(false);
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(rpc.mock.calls[0][0]).toBe('school_billing_is_blocked');
    });
    it('admin de plataforma pasa sin consultar', async () => {
        rpcResponde(true, 'blocked_admin');
        const { req, res } = ctx({ role: 'super_admin' });
        expect(await rechazarPorMoraSaas(req, res)).toBe(false);
        expect(rpc).not.toHaveBeenCalled();
    });
    it('ruta libre y rutas fuera de /api/v1 pasan sin consultar', async () => {
        rpcResponde(true, 'blocked_admin');
        for (const u of ['/api/v1/me', '/api/v1/platform/invoices/1/pdf-url', '/api/legal/acceptances', '/health/ai']) {
            const { req, res } = ctx({ originalUrl: u });
            expect(await rechazarPorMoraSaas(req, res)).toBe(false);
        }
        expect(rpc).not.toHaveBeenCalled();
    });
    it('fail-open: si la BD falla, pasa', async () => {
        rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
        const { req, res } = ctx();
        expect(await rechazarPorMoraSaas(req, res)).toBe(false);
    });
    it('cachea 60 s y se invalida al desbloquear', async () => {
        rpcResponde(true, 'blocked_staff');
        expect(await nivelDeMora('esc-1', 'u-1')).toBe('blocked_staff');
        await nivelDeMora('esc-1', 'u-1');
        expect(rpc).toHaveBeenCalledTimes(2); // 1 escuela + 1 gate, la 2ª vez todo de cache
        rpcResponde(false, 'open');
        invalidarCacheMora('esc-1');
        expect(await nivelDeMora('esc-1', 'u-1')).toBe('open');
    });
});
