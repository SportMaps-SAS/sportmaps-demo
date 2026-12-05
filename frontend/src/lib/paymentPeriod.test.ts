import { describe, it, expect } from 'vitest';
import {
    nextPeriodOf, findPeriodBlocker, nextMonthUnavailableReason, nextMonthSummary, partialFailureMessage,
} from './paymentPeriod';

const money = (n: number) => `$${n}`;

describe('pagar también el mes siguiente', () => {
    it('diciembre pasa a enero del año siguiente', () => {
        expect(nextPeriodOf({ year: 2026, month: 12 })).toEqual({ year: 2027, month: 1 });
        expect(nextPeriodOf({ year: 2026, month: 3 })).toEqual({ year: 2026, month: 4 });
    });

    it('detecta pagado, abierto y descarta exentos/anulados/otros meses', () => {
        const p = { year: 2027, month: 1 };
        expect(findPeriodBlocker([], p)).toBeNull();
        expect(findPeriodBlocker(null, p)).toBeNull();
        expect(findPeriodBlocker([{ status: 'paid', period_year: 2027, period_month: 1 }], p)?.kind).toBe('paid');
        expect(findPeriodBlocker([{ status: 'pending', period_year: 2027, period_month: 1 }], p)?.kind).toBe('open');
        expect(findPeriodBlocker([
            { status: 'pending', period_year: 2027, period_month: 1 },
            { status: 'paid', period_year: 2027, period_month: 1 },
        ], p)?.kind).toBe('paid');
        expect(findPeriodBlocker([{ status: 'paid', period_year: 2027, period_month: 1, period_uniqueness_exempt: true }], p)).toBeNull();
        expect(findPeriodBlocker([{ status: 'cancelled', period_year: 2027, period_month: 1 }], p)).toBeNull();
        expect(findPeriodBlocker([{ status: 'paid', period_year: 2027, period_month: 2 }], p)).toBeNull();
    });

    it('motivos de deshabilitado', () => {
        const base = { year: 2026, month: 12 };
        expect(nextMonthUnavailableReason({ base: null, blocker: null })).toMatch(/Solo disponible/);
        expect(nextMonthUnavailableReason({ base, blocker: null })).toBeNull();
        expect(nextMonthUnavailableReason({ base, firstIsPartial: true, blocker: null })).toMatch(/abono/);
        expect(nextMonthUnavailableReason({ base, receiptAttached: true, blocker: null })).toMatch(/comprobante/);
        expect(nextMonthUnavailableReason({ base, blocker: { kind: 'paid', status: 'paid' } }))
            .toBe('Ya existe un pago para este período: Enero 2027 ya está pagado.');
        expect(nextMonthUnavailableReason({ base, blocker: { kind: 'open', status: 'pending' } })).toMatch(/cobro activo de Enero 2027/);
    });

    it('resumen y estado parcial', () => {
        expect(nextMonthSummary(
            { period: { year: 2026, month: 12 }, amount: 100 },
            { period: { year: 2027, month: 1 }, amount: 120 },
            money,
        )).toBe('Se registrarán 2 pagos: Diciembre 2026 $100 y Enero 2027 $120');
        const dup = partialFailureMessage('Diciembre 2026', 'Enero 2027', { code: '23505', message: 'violates uniq_payment_active_period_per_child' });
        expect(dup.description).toContain('Ya existe un pago para este período.');
        expect(dup.description).toContain('Quedó registrado el pago de Diciembre 2026');
        expect(partialFailureMessage('A', 'B', { message: 'boom' }).description).toContain('boom');
    });
});
