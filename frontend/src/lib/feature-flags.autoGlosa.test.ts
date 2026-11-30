import { describe, expect, it } from 'vitest';
import { mostrarInterruptorAutoGlosa } from './feature-flags';

describe('mostrarInterruptorAutoGlosa (glosas apagadas 2026-11-27)', () => {
    it('con glosas habilitadas, siempre', () => {
        expect(mostrarInterruptorAutoGlosa(true, false)).toBe(true);
        expect(mostrarInterruptorAutoGlosa(true, true)).toBe(true);
    });
    it('con glosas apagadas, SOLO si la escuela lo tiene prendido (para poder apagarlo)', () => {
        expect(mostrarInterruptorAutoGlosa(false, true)).toBe(true);
        expect(mostrarInterruptorAutoGlosa(false, false)).toBe(false);
        expect(mostrarInterruptorAutoGlosa(false, null)).toBe(false);
    });
});
