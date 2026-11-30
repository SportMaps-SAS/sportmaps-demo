import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/bffClient', () => ({ bffClient: { get: vi.fn(), post: vi.fn() } }));

import { mensajeErrorGlosa } from './glosas';

describe('mensajeErrorGlosa (libro de comprobantes, glosas)', () => {
  it('traduce los errores nuevos de resolver y reabrir', () => {
    expect(mensajeErrorGlosa('glosa_sin_comprobante: el cobro ya no está…')).toMatch(/ya no está en aclaración/);
    expect(mensajeErrorGlosa('glosa_no_reabrible: el comprobante ya se soltó')).toMatch(/No se puede reabrir/);
    expect(mensajeErrorGlosa('comprobante_ya_acreditado: x')).toMatch(/ya se acreditó completo/);
    expect(mensajeErrorGlosa('comprobante_otra_familia: x')).toMatch(/otra familia/);
  });
  it('deja pasar lo desconocido y no se rompe con vacío', () => {
    expect(mensajeErrorGlosa('Forbidden')).toBe('Forbidden');
    expect(mensajeErrorGlosa(undefined)).toBe('Intenta de nuevo.');
  });
});
