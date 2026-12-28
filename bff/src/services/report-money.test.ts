/**
 * D-ING (fórmula única de ingreso) y D-ROL (quién ve dinero) en los reportes de escuela.
 * Réplica de finance_income_amount (mig 20261003202419).
 */
import { describe, it, expect } from 'vitest';
import { ingresoRecibido, puedeVerDinero } from './report-access.service';

describe('ingresoRecibido (D-ING)', () => {
    it('paid sin amount_paid cuenta el total del cobro', () => {
        expect(ingresoRecibido({ status: 'paid', amount: 100, amount_paid: null })).toBe(100);
        expect(ingresoRecibido({ status: 'paid', amount: 100 })).toBe(100);
    });
    it('paid con amount_paid < amount cuenta lo abonado (no el total)', () => {
        expect(ingresoRecibido({ status: 'paid', amount: 100, amount_paid: 60 })).toBe(60);
    });
    it('paid con amount_paid > amount topa en amount (el excedente no es ingreso)', () => {
        expect(ingresoRecibido({ status: 'paid', amount: 100, amount_paid: 150 })).toBe(100);
    });
    it('partial cuenta solo lo abonado, 0 si no hay abono, topado en amount', () => {
        expect(ingresoRecibido({ status: 'partial', amount: 100, amount_paid: 40 })).toBe(40);
        expect(ingresoRecibido({ status: 'partial', amount: 100, amount_paid: null })).toBe(0);
        expect(ingresoRecibido({ status: 'partial', amount: 100, amount_paid: 130 })).toBe(100);
    });
    it('acepta numéricos como string (PostgREST numeric)', () => {
        expect(ingresoRecibido({ status: 'paid', amount: '100.50', amount_paid: '100.50' })).toBe(100.5);
    });
    it('otros estados no son ingreso', () => {
        for (const status of ['pending', 'overdue', 'cancelled', 'failed', null, undefined]) {
            expect(ingresoRecibido({ status, amount: 100, amount_paid: 100 })).toBe(0);
        }
    });
});

describe('puedeVerDinero (D-ROL)', () => {
    it.each(['owner', 'school_admin', 'admin', 'super_admin', 'accountant', 'auditor', 'reporter'])('%s ve dinero', (r) => {
        expect(puedeVerDinero(r)).toBe(true);
    });
    it.each(['viewer', 'coach', 'staff', 'parent', 'athlete', '', null, undefined])(
        '%s NO ve dinero',
        (r) => { expect(puedeVerDinero(r as any)).toBe(false); },
    );
});
