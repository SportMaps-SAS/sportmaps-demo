/**
 * Ítems del catálogo solo de la escuela (convocatorias de Monster, 2026-12-01): el bot no los vende.
 */
import { describe, it, expect } from 'vitest';
import {
    esServicioSoloDeLaEscuela, sinServiciosSoloDeLaEscuela, claveDeConvocatoria, esItemDeConvocatoria,
} from './servicio-solo-escuela';

const op = (clave: string, precio: number, extra: Record<string, unknown> = {}) => ({ clave, etiqueta: clave, precio, ...extra });
const CONV = { id: 'conv', name: 'Convocatoria Sede Suba', opciones: [op('pago_completo', 145000, { solo_escuela: true }), op('cyber_lunes', 130500, { solo_escuela: true })] };
const VAC = { id: 'vac', name: 'Vacacional', opciones: [op('una_semana', 80000)] };
const CLINICA = { id: 'cli', name: 'Clínica', opciones: null };

describe('esServicioSoloDeLaEscuela', () => {
    it('basta con una opción marcada; true solo con el booleano true', () => {
        expect(esServicioSoloDeLaEscuela(CONV)).toBe(true);
        expect(esServicioSoloDeLaEscuela({ opciones: [op('a', 1), op('b', 2, { solo_escuela: true })] })).toBe(true);
        expect(esServicioSoloDeLaEscuela({ opciones: [op('a', 1, { solo_escuela: 'true' })] })).toBe(false);
    });
    it('tolera jsonb raro o ausente', () => {
        expect(esServicioSoloDeLaEscuela(VAC)).toBe(false);
        expect(esServicioSoloDeLaEscuela(CLINICA)).toBe(false);
        expect(esServicioSoloDeLaEscuela(null)).toBe(false);
        expect(esServicioSoloDeLaEscuela({ opciones: { solo_escuela: true } })).toBe(false);
        expect(esServicioSoloDeLaEscuela({ opciones: [null, 3, 'x'] })).toBe(false);
    });
    it('sinServiciosSoloDeLaEscuela deja lo que el bot sí vende, en orden', () => {
        expect(sinServiciosSoloDeLaEscuela([VAC, CONV, CLINICA]).map((i) => i.id)).toEqual(['vac', 'cli']);
    });
});

describe('claveDeConvocatoria', () => {
    it('reconoce la sede; «Mayores» gana aunque diga Norte', () => {
        expect(claveDeConvocatoria('Convocatoria Sede Suba')).toBe('suba');
        expect(claveDeConvocatoria('Convocatorias Sede Norte (Coliseo)')).toBe('norte');
        expect(claveDeConvocatoria('Convocatoria Mayores — Sede Norte')).toBe('mayores');
        expect(claveDeConvocatoria('Superliga')).toBe('mayores');
        expect(claveDeConvocatoria('Vacacional')).toBeNull();
    });
    it('esItemDeConvocatoria solo con el nombre que empieza por «Convocatoria»', () => {
        expect(esItemDeConvocatoria('Convocatoria Mayores')).toBe(true);
        expect(esItemDeConvocatoria('Torneo de convocatoria')).toBe(false);
    });
});
