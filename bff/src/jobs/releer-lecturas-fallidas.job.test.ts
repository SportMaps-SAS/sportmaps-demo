import { describe, it, expect, vi } from 'vitest';
vi.mock('../config/supabase', () => ({ supabase: {} }));
vi.mock('../services/comprobante-sellado.service', () => ({ sellarComprobante: vi.fn() }));
import { runReleerLecturas, sigueCaido, releerLecturasActivo } from './releer-lecturas-fallidas.job';

const ok = (verdict: any, motivo?: string) => ({ ok: true, verdict, action: 'none', ...(motivo ? { motivo } : {}) } as any);

describe('relectura de lecturas fallidas', () => {
    it('sigueCaido solo si volvió a fallar la lectura', () => {
        expect(sigueCaido(ok('amarillo', 'lectura_fallida'))).toBe(true);
        expect(sigueCaido(ok('verde'))).toBe(false);
        expect(sigueCaido({ ok: false, status: 500, error: 'x' } as any)).toBe(false);
    });
    it('lee todos los candidatos cuando el lector responde', async () => {
        const sellar = vi.fn().mockResolvedValue(ok('verde'));
        const r = await runReleerLecturas({ deps: { candidatos: async () => ['a', 'b', 'c'], sellar } });
        expect(r).toEqual({ intentadas: 3, leidas: 3, sigueCaido: false });
    });
    it('se detiene en la primera falla si el lector sigue caído', async () => {
        const sellar = vi.fn().mockResolvedValue(ok('amarillo', 'lectura_fallida'));
        const r = await runReleerLecturas({ deps: { candidatos: async () => ['a', 'b', 'c'], sellar } });
        expect(r).toEqual({ intentadas: 1, leidas: 0, sigueCaido: true });
        expect(sellar).toHaveBeenCalledTimes(1);
    });
    it('una excepción también corta la corrida', async () => {
        const sellar = vi.fn().mockRejectedValue(new Error('boom'));
        const r = await runReleerLecturas({ deps: { candidatos: async () => ['a', 'b'], sellar } });
        expect(r.sigueCaido).toBe(true);
        expect(sellar).toHaveBeenCalledTimes(1);
    });
    it('sin candidatos no hace nada', async () => {
        const r = await runReleerLecturas({ deps: { candidatos: async () => [], sellar: vi.fn() } });
        expect(r).toEqual({ intentadas: 0, leidas: 0, sigueCaido: false });
    });
    it('solo producción y con kill-switch', () => {
        expect(releerLecturasActivo({ NODE_ENV: 'production' } as any)).toBe(true);
        expect(releerLecturasActivo({ NODE_ENV: 'development' } as any)).toBe(false);
        expect(releerLecturasActivo({ NODE_ENV: 'production', DISABLE_RELEER_LECTURAS: 'true' } as any)).toBe(false);
    });
});
