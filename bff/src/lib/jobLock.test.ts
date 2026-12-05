import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../config/supabase', () => ({ supabase: {} }));

import { conCerrojo, type CerrojoRpc } from './jobLock';

const log = { warn: vi.fn(), error: vi.fn() };

function rpcFalso(respuestas: Record<string, { data?: unknown; error?: { message: string } | null }>) {
    const llamadas: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const rpc: CerrojoRpc = async (fn, args) => {
        llamadas.push({ fn, args });
        const r = respuestas[fn] ?? { data: true };
        return { data: r.data ?? null, error: r.error ?? null };
    };
    return { rpc, llamadas };
}

afterEach(() => { vi.useRealTimers(); log.warn.mockClear(); log.error.mockClear(); });

describe('conCerrojo', () => {
    it('adquiere, ejecuta y suelta', async () => {
        const { rpc, llamadas } = rpcFalso({ try_acquire_job_lock: { data: true } });
        const fn = vi.fn(async () => 42);
        const r = await conCerrojo('k', { rpc, holder: 'H', log }, fn);
        expect(r).toEqual({ ejecutado: true, valor: 42 });
        expect(fn).toHaveBeenCalledOnce();
        expect(llamadas.map((l) => l.fn)).toEqual(['try_acquire_job_lock', 'release_job_lock']);
        expect(llamadas[0].args).toEqual({ p_key: 'k', p_holder: 'H', p_ttl_seconds: 600 });
    });

    it('si lo tiene otro, omite sin ejecutar ni soltar', async () => {
        const { rpc, llamadas } = rpcFalso({ try_acquire_job_lock: { data: false } });
        const fn = vi.fn(async () => 1);
        const r = await conCerrojo('k', { rpc, log }, fn);
        expect(r).toEqual({ ejecutado: false, motivo: 'ocupado' });
        expect(fn).not.toHaveBeenCalled();
        expect(llamadas.map((l) => l.fn)).toEqual(['try_acquire_job_lock']);
    });

    it('si la base devuelve error al pedirlo, omite (no ejecuta a ciegas)', async () => {
        const { rpc } = rpcFalso({ try_acquire_job_lock: { error: { message: 'boom' } } });
        const fn = vi.fn(async () => 1);
        const r = await conCerrojo('k', { rpc, log }, fn);
        expect(r).toEqual({ ejecutado: false, motivo: 'error_base' });
        expect(fn).not.toHaveBeenCalled();
        expect(log.error).toHaveBeenCalled();
    });

    it('si la RPC lanza una excepción, omite sin propagarla', async () => {
        const rpc: CerrojoRpc = async () => { throw new Error('red caída'); };
        const fn = vi.fn(async () => 1);
        const r = await conCerrojo('k', { rpc, log }, fn);
        expect(r).toEqual({ ejecutado: false, motivo: 'error_base' });
        expect(fn).not.toHaveBeenCalled();
    });

    it('suelta el cerrojo aunque fn lance, y propaga el error de fn', async () => {
        const { rpc, llamadas } = rpcFalso({ try_acquire_job_lock: { data: true } });
        await expect(conCerrojo('k', { rpc, log }, async () => { throw new Error('falló el barrido'); }))
            .rejects.toThrow('falló el barrido');
        expect(llamadas.map((l) => l.fn)).toEqual(['try_acquire_job_lock', 'release_job_lock']);
    });

    it('un fallo al soltar no rompe el resultado', async () => {
        const llamadas: string[] = [];
        const rpc: CerrojoRpc = async (fn) => {
            llamadas.push(fn);
            if (fn === 'release_job_lock') throw new Error('no se pudo soltar');
            return { data: true, error: null };
        };
        const r = await conCerrojo('k', { rpc, log }, async () => 'ok');
        expect(r).toEqual({ ejecutado: true, valor: 'ok' });
    });

    it('el latido renueva cada ttl/3 y marca perdido si la RPC dice false', async () => {
        vi.useFakeTimers();
        const llamadas: string[] = [];
        let renovaciones = 0;
        const rpc: CerrojoRpc = async (fn) => {
            llamadas.push(fn);
            if (fn === 'renew_job_lock') { renovaciones++; return { data: renovaciones < 2, error: null }; }
            return { data: true, error: null };
        };
        let ctxPerdido: (() => boolean) | undefined;
        const p = conCerrojo('k', { rpc, log, ttlSegundos: 30 }, async (ctx) => {
            ctxPerdido = ctx.perdido;
            await new Promise((res) => setTimeout(res, 25_000));
            return 'fin';
        });
        await vi.advanceTimersByTimeAsync(10_000);
        expect(renovaciones).toBe(1);
        expect(ctxPerdido!()).toBe(false);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(renovaciones).toBe(2);
        expect(ctxPerdido!()).toBe(true);
        await vi.advanceTimersByTimeAsync(10_000);
        await expect(p).resolves.toEqual({ ejecutado: true, valor: 'fin' });
        expect(llamadas[llamadas.length - 1]).toBe('release_job_lock');
    });

    it('un error de la base al renovar NO marca el cerrojo como perdido', async () => {
        vi.useFakeTimers();
        const rpc: CerrojoRpc = async (fn) => (fn === 'renew_job_lock'
            ? { data: null, error: { message: 'timeout' } }
            : { data: true, error: null });
        let ctxPerdido: (() => boolean) | undefined;
        const p = conCerrojo('k', { rpc, log, ttlSegundos: 30 }, async (ctx) => {
            ctxPerdido = ctx.perdido;
            await new Promise((res) => setTimeout(res, 15_000));
        });
        await vi.advanceTimersByTimeAsync(15_000);
        await p;
        expect(ctxPerdido!()).toBe(false);
    });
});
