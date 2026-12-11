import { describe, it, expect, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('../config/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { sanearMedicion, soloFecha, tieneAlgunValor, consentimientoCuerpoVigente } from './body-metrics-guard';

describe('sanearMedicion', () => {
    it('solo deja pasar columnas conocidas (no source, client_id, school_id…)', () => {
        const r = sanearMedicion({ weight_kg: 70, source: 'self', client_id: 'x', school_id: 'y', recorded_by: 'z' });
        expect(r.valores).toEqual({ weight_kg: 70 });
        expect(r.errores).toEqual([]);
    });
    it('rechaza fuera de rango sin convertir unidades (1.70 de estatura no es 170)', () => {
        expect(sanearMedicion({ height_cm: 1.7 }).errores).toHaveLength(1);
        expect(sanearMedicion({ weight_kg: 700 }).errores).toHaveLength(1);
        expect(sanearMedicion({ body_fat_pct: 'abc' }).errores).toHaveLength(1);
    });
    it('vacío = no medido (null)', () => {
        expect(sanearMedicion({ waist_cm: '', hip_cm: null }).valores).toEqual({ waist_cm: null, hip_cm: null });
    });
    it('acepta números en texto y valida la condición', () => {
        expect(sanearMedicion({ weight_kg: '68.5', condition: 'ayunas' }).valores).toEqual({ weight_kg: 68.5, condition: 'ayunas' });
        expect(sanearMedicion({ condition: 'raro' }).errores).toHaveLength(1);
    });
    it('cuerpo basura no truena', () => {
        expect(sanearMedicion(null).valores).toEqual({});
        expect(sanearMedicion('x').valores).toEqual({});
    });
});

describe('soloFecha / tieneAlgunValor', () => {
    it('toma YYYY-MM-DD, también de un ISO completo', () => {
        expect(soloFecha('2026-12-10')).toBe('2026-12-10');
        expect(soloFecha('2026-12-10T15:00:00.000Z')).toBe('2026-12-10');
    });
    it('rechaza fechas inexistentes o no texto', () => {
        expect(soloFecha('2026-02-31')).toBeNull();
        expect(soloFecha(20261210)).toBeNull();
        expect(soloFecha(undefined)).toBeNull();
    });
    it('exige al menos una medida numérica', () => {
        expect(tieneAlgunValor({ notes: 'hola' })).toBe(false);
        expect(tieneAlgunValor({ weight_kg: 70 })).toBe(true);
    });
});

describe('consentimientoCuerpoVigente', () => {
    it('true solo cuando la RPC responde true', async () => {
        rpc.mockResolvedValueOnce({ data: true, error: null });
        expect(await consentimientoCuerpoVigente('s', 'c')).toBe(true);
        rpc.mockResolvedValueOnce({ data: false, error: null });
        expect(await consentimientoCuerpoVigente('s', 'c')).toBe(false);
    });
    it('falla CERRADO si la RPC no existe o da error', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'function not found' } });
        expect(await consentimientoCuerpoVigente('s', 'c')).toBe(false);
    });
    it('el deportista sin cuenta no se condiciona (no puede consentir)', async () => {
        rpc.mockClear();
        expect(await consentimientoCuerpoVigente('s', 'c', 'peso', 'unregistered')).toBe(true);
        expect(rpc).not.toHaveBeenCalled();
    });
});
