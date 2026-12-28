import { describe, it, expect } from 'vitest';
import { ordenPorDefecto, repartoAutomatico, resumenReparto } from './repartoComprobante';

const HOY = '2026-12-14';
const c = (id: string, estado: string, vence: string | null, saldo: number) => ({ id, estado, vence, saldo });

describe('ordenPorDefecto', () => {
    it('vencidos por vencimiento, luego pendientes/parciales, luego futuros', () => {
        const r = ordenPorDefecto([
            c('fut', 'pending', '2027-01-05', 100),
            c('pen', 'pending', '2026-12-14', 100),
            c('v2', 'overdue', '2026-11-20', 100),
            c('par', 'partial', null, 100),
            c('v1', 'overdue', '2026-10-05', 100),
        ], HOY);
        expect(r.map((x) => x.id)).toEqual(['v1', 'v2', 'pen', 'par', 'fut']);
    });
    it('no muta la entrada', () => {
        const e = [c('b', 'pending', '2027-02-01', 1), c('a', 'overdue', '2026-01-01', 1)];
        ordenPorDefecto(e, HOY);
        expect(e.map((x) => x.id)).toEqual(['b', 'a']);
    });
});

describe('repartoAutomatico', () => {
    const orden = [{ id: 'a', saldo: 300000 }, { id: 'b', saldo: 165000 }, { id: 'c', saldo: 85000 }];
    it('voraz: min(saldo, restante) en orden (550.000)', () => {
        expect(repartoAutomatico(orden, 550000)).toEqual({ a: 300000, b: 165000, c: 85000 });
        expect(repartoAutomatico(orden, 400000)).toEqual({ a: 300000, b: 100000, c: 0 });
    });
    it('el sobrante no se asigna a nadie', () => {
        const r = repartoAutomatico(orden, 900000);
        expect(Object.values(r).reduce((s, n) => s + n, 0)).toBe(550000);
    });
    it('un monto manual se respeta y se descuenta del resto', () => {
        const r = repartoAutomatico(orden, 400000, { a: 100000 });
        expect(r).toEqual({ a: 100000, b: 165000, c: 85000 });
    });
    it('manual que agota el comprobante deja el resto en 0', () => {
        expect(repartoAutomatico(orden, 300000, { b: 300000 })).toEqual({ a: 0, b: 300000, c: 0 });
    });
});

describe('resumenReparto', () => {
    const orden = [{ id: 'a', saldo: 300000 }, { id: 'b', saldo: 165000 }];
    it('calcula repartido y sobrante; ya no exige suma exacta', () => {
        const r = resumenReparto(orden, { a: 300000, b: 100000 }, 550000);
        expect(r.repartido).toBe(400000);
        expect(r.sobrante).toBe(150000);
        expect(r.valido).toBe(true);
        expect(r.asignaciones).toHaveLength(2);
    });
    it('ignora cobros con monto 0', () => {
        const r = resumenReparto(orden, { a: 300000, b: 0 }, 300000);
        expect(r.asignaciones).toEqual([{ payment_id: 'a', monto: 300000 }]);
        expect(r.sobrante).toBe(0);
    });
    it('tope por saldo', () => {
        const r = resumenReparto(orden, { a: 300001, b: 0 }, 550000);
        expect(r.excedeSaldo).toBe(true);
        expect(r.valido).toBe(false);
    });
    it('la suma no puede pasar el comprobante', () => {
        const r = resumenReparto(orden, { a: 300000, b: 165000 }, 400000);
        expect(r.excedeComprobante).toBe(true);
        expect(r.valido).toBe(false);
    });
    it('sin ningún reparto o con personas distintas no es válido', () => {
        expect(resumenReparto(orden, { a: 0, b: 0 }, 100).valido).toBe(false);
        expect(resumenReparto(orden, { a: 10, b: 0 }, 100, true).valido).toBe(false);
    });
    it('monto negativo es inválido', () => {
        expect(resumenReparto(orden, { a: -5, b: 10 }, 100).montoInvalido).toBe(true);
    });
});
