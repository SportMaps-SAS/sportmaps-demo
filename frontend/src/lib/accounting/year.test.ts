import { describe, it, expect } from 'vitest';
import { parseYear } from './year';

describe('parseYear', () => {
    it('acepta 2000-2100', () => {
        expect(parseYear('2026')).toBe(2026);
        expect(parseYear(2000)).toBe(2000);
        expect(parseYear('2100')).toBe(2100);
    });
    it('ignora vacío, fuera de rango y no enteros', () => {
        expect(parseYear('')).toBeNull();
        expect(parseYear('  ')).toBeNull();
        expect(parseYear('1999')).toBeNull();
        expect(parseYear('2101')).toBeNull();
        expect(parseYear('20.5')).toBeNull();
        expect(parseYear('abc')).toBeNull();
        expect(parseYear(null)).toBeNull();
    });
});
