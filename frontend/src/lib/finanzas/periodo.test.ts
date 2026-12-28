import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  parsePeriodo, periodoAParams, rangoDe, moverMes, moverPeriodo, mesActual, etiquetaPeriodo, esFuturo, periodoActual,
} from './periodo';

afterEach(() => vi.useRealTimers());

describe('hora Bogotá', () => {
  it('a las 19:00 del 30 de noviembre en Colombia sigue siendo noviembre (UTC ya es diciembre)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T00:30:00Z')); // 19:30 del 30-nov en Bogotá
    expect(mesActual()).toBe('2026-11');
    expect(periodoActual()).toEqual({ tipo: 'mes', mes: '2026-11' });
  });

  it('el mes cambia a las 00:00 hora Colombia (05:00 UTC), no a las 19:00', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T04:59:00Z'));
    expect(mesActual()).toBe('2026-11');
    vi.setSystemTime(new Date('2026-12-01T05:01:00Z'));
    expect(mesActual()).toBe('2026-12');
  });
});

describe('rangoDe', () => {
  it('mes con 31, 30 y 28/29 días', () => {
    expect(rangoDe({ tipo: 'mes', mes: '2026-12' })).toEqual({ desde: '2026-12-01', hasta: '2026-12-31' });
    expect(rangoDe({ tipo: 'mes', mes: '2026-11' })).toEqual({ desde: '2026-11-01', hasta: '2026-11-30' });
    expect(rangoDe({ tipo: 'mes', mes: '2026-02' }).hasta).toBe('2026-02-28');
    expect(rangoDe({ tipo: 'mes', mes: '2028-02' }).hasta).toBe('2028-02-29');
  });
  it('trimestre', () => {
    expect(rangoDe({ tipo: 'trim', anio: 2026, q: 1 })).toEqual({ desde: '2026-01-01', hasta: '2026-03-31' });
    expect(rangoDe({ tipo: 'trim', anio: 2026, q: 2 })).toEqual({ desde: '2026-04-01', hasta: '2026-06-30' });
    expect(rangoDe({ tipo: 'trim', anio: 2026, q: 4 })).toEqual({ desde: '2026-10-01', hasta: '2026-12-31' });
  });
  it('año y rango', () => {
    expect(rangoDe({ tipo: 'anio', anio: 2026 })).toEqual({ desde: '2026-01-01', hasta: '2026-12-31' });
    expect(rangoDe({ tipo: 'rango', desde: '2026-03-05', hasta: '2026-03-20' })).toEqual({ desde: '2026-03-05', hasta: '2026-03-20' });
  });
});

describe('parsePeriodo', () => {
  const hoy = '2026-12-04';
  it('sin nada: mes actual', () => expect(parsePeriodo({}, hoy)).toEqual({ tipo: 'mes', mes: '2026-12' }));
  it('mes, trim, anio y rango', () => {
    expect(parsePeriodo({ mes: '2026-03' }, hoy)).toEqual({ tipo: 'mes', mes: '2026-03' });
    expect(parsePeriodo({ trim: '2026-Q3' }, hoy)).toEqual({ tipo: 'trim', anio: 2026, q: 3 });
    expect(parsePeriodo({ anio: '2025' }, hoy)).toEqual({ tipo: 'anio', anio: 2025 });
    expect(parsePeriodo({ desde: '2026-01-10', hasta: '2026-01-20' }, hoy)).toEqual({ tipo: 'rango', desde: '2026-01-10', hasta: '2026-01-20' });
  });
  it('valores inválidos caen al mes actual; rango invertido se ordena', () => {
    expect(parsePeriodo({ mes: '2026-13' }, hoy)).toEqual({ tipo: 'mes', mes: '2026-12' });
    expect(parsePeriodo({ trim: '2026-Q5' }, hoy)).toEqual({ tipo: 'mes', mes: '2026-12' });
    expect(parsePeriodo({ desde: '2026-02-30', hasta: '2026-03-01' }, hoy)).toEqual({ tipo: 'mes', mes: '2026-12' });
    expect(parsePeriodo({ desde: '2026-05-20', hasta: '2026-05-10' }, hoy)).toEqual({ tipo: 'rango', desde: '2026-05-10', hasta: '2026-05-20' });
  });
});

describe('periodoAParams', () => {
  it('el mes actual no se escribe', () => {
    expect(periodoAParams({ tipo: 'mes', mes: '2026-12' }, '2026-12-04')).toEqual({});
    expect(periodoAParams({ tipo: 'mes', mes: '2026-11' }, '2026-12-04')).toEqual({ mes: '2026-11' });
    expect(periodoAParams({ tipo: 'trim', anio: 2026, q: 2 })).toEqual({ trim: '2026-Q2' });
  });
});

describe('mover', () => {
  it('cruza de año', () => {
    expect(moverMes('2026-01', -1)).toBe('2025-12');
    expect(moverMes('2026-12', 1)).toBe('2027-01');
    expect(moverPeriodo({ tipo: 'trim', anio: 2026, q: 1 }, -1)).toEqual({ tipo: 'trim', anio: 2025, q: 4 });
    expect(moverPeriodo({ tipo: 'trim', anio: 2026, q: 4 }, 1)).toEqual({ tipo: 'trim', anio: 2027, q: 1 });
    expect(moverPeriodo({ tipo: 'anio', anio: 2026 }, -1)).toEqual({ tipo: 'anio', anio: 2025 });
  });
  it('esFuturo y etiquetas', () => {
    expect(esFuturo({ tipo: 'mes', mes: '2027-01' }, '2026-12-04')).toBe(true);
    expect(esFuturo({ tipo: 'mes', mes: '2026-12' }, '2026-12-04')).toBe(false);
    expect(etiquetaPeriodo({ tipo: 'mes', mes: '2026-12' })).toBe('diciembre de 2026');
    expect(etiquetaPeriodo({ tipo: 'trim', anio: 2026, q: 2 })).toBe('Trimestre 2 de 2026');
  });
});
