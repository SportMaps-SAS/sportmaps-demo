import { describe, it, expect } from 'vitest';
import { LEGAL_VERSIONS } from '@/lib/legalVersions';
import { calcularPendientes, claveCache, esMenorDeEdad, esRutaLegal } from '@/lib/legalGate';

describe('calcularPendientes', () => {
  it('sin filas: ambos pendientes', () => {
    expect(calcularPendientes([])).toEqual(['terms', 'privacy']);
  });
  it('al día: ninguno', () => {
    expect(
      calcularPendientes([
        { document: 'terms', version: LEGAL_VERSIONS.terms },
        { document: 'privacy', version: LEGAL_VERSIONS.privacy },
      ]),
    ).toEqual([]);
  });
  it('versión vieja no cuenta', () => {
    expect(
      calcularPendientes([
        { document: 'terms', version: '2.9' },
        { document: 'privacy', version: LEGAL_VERSIONS.privacy },
      ]),
    ).toEqual(['terms']);
  });
  it('solo uno aceptado: el otro queda pendiente', () => {
    expect(calcularPendientes([{ document: 'privacy', version: LEGAL_VERSIONS.privacy }])).toEqual(['terms']);
  });
});

describe('esRutaLegal', () => {
  it.each(['/terminos-y-condiciones', '/politica-de-privacidad/', '/terms', '/privacy'])('%s sí', (r) =>
    expect(esRutaLegal(r)).toBe(true),
  );
  it.each(['/', '/dashboard', '/terminos-y-condiciones-x'])('%s no', (r) => expect(esRutaLegal(r)).toBe(false));
});

describe('esMenorDeEdad', () => {
  const hoy = new Date('2026-12-23T12:00:00Z');
  it('17 años y 11 meses: menor', () => expect(esMenorDeEdad('2009-01-10', hoy)).toBe(true));
  it('cumple 18 hoy: adulto', () => expect(esMenorDeEdad('2008-12-23', hoy)).toBe(false));
  it('sin fecha o inválida: no se asume menor', () => {
    expect(esMenorDeEdad(null, hoy)).toBe(false);
    expect(esMenorDeEdad('basura', hoy)).toBe(false);
  });
});

describe('claveCache', () => {
  it('incluye usuario y versiones: al subir versión cambia', () => {
    expect(claveCache('u1')).toContain('u1');
    expect(claveCache('u1')).toContain(`terms${LEGAL_VERSIONS.terms}`);
  });
});
