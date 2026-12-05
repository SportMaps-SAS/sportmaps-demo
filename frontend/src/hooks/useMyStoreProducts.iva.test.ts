import { describe, it, expect } from 'vitest';
import { ivaLabel, ivaOptionFor, percentToRate, rateToPercent, roundRate } from './useMyStoreProducts';

describe('IVA del artículo', () => {
    it('redondea sin ruido de coma flotante', () => {
        expect(roundRate(0.07000000000000001)).toBe(0.07);
        expect(percentToRate(7)).toBe(0.07);
        expect(rateToPercent(0.07)).toBe(7);
    });
    it('opción del selector', () => {
        expect(ivaOptionFor(0)).toBe('excluded');
        expect(ivaOptionFor(0.05)).toBe('5');
        expect(ivaOptionFor(0.19)).toBe('19');
        expect(ivaOptionFor(0.08)).toBe('other');
    });
    it('etiqueta del listado', () => {
        expect(ivaLabel(0.19)).toBe('IVA 19 %');
        expect(ivaLabel(0.05)).toBe('IVA 5 %');
        expect(ivaLabel(0)).toBe('Sin IVA');
        expect(ivaLabel(null)).toBe('Sin IVA');
        expect(ivaLabel(undefined)).toBe('Sin IVA');
    });
});
