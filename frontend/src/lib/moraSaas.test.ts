import { describe, expect, it } from 'vitest';
import { fechaLarga, normalizarEstadoMora, rutaLibreEnMuro, textoDiasRestantes } from './moraSaas';

describe('normalizarEstadoMora', () => {
    it('basura, null y none → sin mora', () => {
        for (const x of [null, undefined, 'x', 3, {}, { state: 'none' }, { state: 'blocked' }]) {
            expect(normalizarEstadoMora(x)).toEqual({ state: 'none' });
        }
    });
    it('staff bloqueado: sin datos de la deuda', () => {
        expect(normalizarEstadoMora({ state: 'blocked', level: 'staff' })).toEqual({ state: 'blocked', level: 'staff' });
    });
    it('staff nunca llega a warning', () => {
        expect(normalizarEstadoMora({ state: 'warning', level: 'staff' })).toEqual({ state: 'none' });
    });
    it('admin: warning y blocked con la factura', () => {
        const base = { level: 'admin', invoice_id: 'i1', invoice_number: 'SM-1', amount_cents: 31800000, due_date: '2026-12-05', days_overdue: 14, block_date: '2026-12-21', days_left: 3 };
        expect(normalizarEstadoMora({ state: 'warning', ...base })).toMatchObject({ state: 'warning', invoice_id: 'i1', days_left: 3 });
        expect(normalizarEstadoMora({ state: 'blocked', ...base })).toMatchObject({ state: 'blocked', level: 'admin' });
    });
    it('admin sin invoice_id → sin mora', () => {
        expect(normalizarEstadoMora({ state: 'blocked', level: 'admin' })).toEqual({ state: 'none' });
    });
});

describe('rutaLibreEnMuro', () => {
    it('solo la factura', () => {
        expect(rutaLibreEnMuro('/facturacion/recibo/abc-123')).toBe(true);
        expect(rutaLibreEnMuro('/facturacion/recibo/abc-123/')).toBe(true);
        expect(rutaLibreEnMuro('/facturacion/recibo/')).toBe(false);
        expect(rutaLibreEnMuro('/dashboard')).toBe(false);
        expect(rutaLibreEnMuro('/facturacion')).toBe(false);
        expect(rutaLibreEnMuro('/facturacion/recibo/a/b')).toBe(false);
    });
});

describe('formato', () => {
    it('fechaLarga no corre el día por zona horaria', () => {
        expect(fechaLarga('2026-12-05')).toContain('5');
        expect(fechaLarga('2026-12-21')).toContain('21');
    });
    it('textoDiasRestantes', () => {
        expect(textoDiasRestantes(0)).toBe('hoy');
        expect(textoDiasRestantes(1)).toBe('mañana');
        expect(textoDiasRestantes(6)).toBe('en 6 días');
    });
});
