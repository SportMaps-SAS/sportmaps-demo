import { describe, it, expect } from 'vitest';
import { agingBuckets, daysOverdue, sortBillsOpenFirst } from './aging';

const b = (due_date: string, amount: number, amount_paid = 0, status = 'open') => ({ due_date, amount, amount_paid, status });

describe('aging', () => {
    it('calcula días de atraso', () => {
        expect(daysOverdue('2026-12-01', '2026-12-04')).toBe(3);
        expect(daysOverdue('2026-12-10', '2026-12-04')).toBe(-6);
    });
    it('reparte saldos por tramo y excluye pagadas/anuladas', () => {
        const r = agingBuckets([
            b('2026-12-10', 100), b('2026-11-20', 200), b('2026-10-20', 300, 100),
            b('2026-09-20', 400), b('2026-01-01', 500), b('2026-01-01', 999, 0, 'paid'), b('2026-01-01', 9, 0, 'void'),
        ], '2026-12-04');
        expect(r).toEqual({ alDia: 100, d1_30: 200, d31_60: 200, d61_90: 400, d90plus: 500 });
    });
    it('ordena abiertas primero por vencimiento próximo', () => {
        const r = sortBillsOpenFirst([
            { due_date: '2026-01-01', status: 'paid' }, { due_date: '2026-12-20', status: 'open' }, { due_date: '2026-11-01', status: 'overdue' },
        ]);
        expect(r.map((x) => x.due_date)).toEqual(['2026-11-01', '2026-12-20', '2026-01-01']);
    });
});
