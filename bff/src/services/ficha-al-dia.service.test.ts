/** Regla «al día» de la ficha: la misma del paz y salvo. Puro. */
import { describe, expect, it } from 'vitest';
import { esVencido, hoyBogota } from './ficha-al-dia.service';

const HOY = '2026-12-30';

describe('esVencido', () => {
    it("'overdue' siempre vence, tenga fecha o no", () => {
        expect(esVencido({ status: 'overdue', due_date: null }, HOY)).toBe(true);
        expect(esVencido({ status: 'overdue', due_date: '2999-01-01' }, HOY)).toBe(true);
    });
    it("'pending' y 'partial' vencen solo con fecha anterior a hoy", () => {
        expect(esVencido({ status: 'pending', due_date: '2026-12-29' }, HOY)).toBe(true);
        expect(esVencido({ status: 'partial', due_date: '2026-12-01' }, HOY)).toBe(true);
        expect(esVencido({ status: 'pending', due_date: '2026-12-30' }, HOY)).toBe(false); // vence hoy: aún al día
        expect(esVencido({ status: 'pending', due_date: '2027-01-05' }, HOY)).toBe(false);
        expect(esVencido({ status: 'pending', due_date: null }, HOY)).toBe(false);
    });
    it('pagado, cancelado o en revisión no cuentan', () => {
        for (const status of ['paid', 'cancelled', 'in_review', null]) {
            expect(esVencido({ status: status as any, due_date: '2020-01-01' }, HOY)).toBe(false);
        }
    });
    it('acepta fecha con hora', () => {
        expect(esVencido({ status: 'pending', due_date: '2026-12-29T00:00:00Z' }, HOY)).toBe(true);
    });
});

describe('hoyBogota', () => {
    it('usa el día de Colombia, no el UTC', () => {
        expect(hoyBogota(new Date('2026-12-31T03:00:00Z'))).toBe('2026-12-30'); // 22:00 del 30 en Bogotá
        expect(hoyBogota(new Date('2026-12-31T06:00:00Z'))).toBe('2026-12-31');
    });
});
