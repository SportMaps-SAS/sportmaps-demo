/**
 * MOD-37 F1 (solo Carmel): motivo de la excusa, lesionados en la lista, lesiones
 * del club y % de minutos. Lógica pura.
 */
import { describe, expect, it } from 'vitest';
import {
  construirRegistros, estadoInicial, motivosDesdeRegistros, motivosIniciales,
  type DeportistaLista,
} from './asistenciaModel';
import { diasFuera, lesionVigente, validarLesion, formVacio } from '@/lib/lesiones/lesionesModel';
import { atajosMinutos, duracionDelPartido, porcentajeMinutos } from '@/components/partidos/duracionPartido';

const roster: DeportistaLista[] = [
  { id: 'a', full_name: 'Ana', athlete_type: 'child' },
  { id: 'b', full_name: 'Beto', athlete_type: 'child' },
  { id: 'c', full_name: 'Caro', athlete_type: 'adult' },
];

describe('lista con motivos y lesionados', () => {
  it('el lesionado sin marca previa arranca en Excusa con motivo lesión', () => {
    const les = new Set(['b']);
    expect(estadoInicial(roster, [], null, les)).toEqual({ a: 'present', b: 'excused', c: 'present' });
    expect(motivosIniciales(roster, [], les)).toEqual({ a: null, b: 'lesion', c: null });
  });

  it('lo guardado en la base manda sobre la regla del lesionado', () => {
    const les = new Set(['b']);
    const registros = [{ child_id: 'b', status: 'present' }, { child_id: 'a', status: 'excused', excuse_reason: 'enfermedad' }];
    expect(estadoInicial(roster, registros, null, les)).toMatchObject({ a: 'excused', b: 'present' });
    expect(motivosIniciales(roster, registros, les)).toMatchObject({ a: 'enfermedad', b: null });
  });

  it('un motivo guardado de un registro que ya no es excusa no se arrastra', () => {
    const registros = [{ child_id: 'a', status: 'present', excuse_reason: 'viaje' }];
    expect(motivosIniciales(roster, registros, new Set())).toMatchObject({ a: null });
  });

  it('sin el flag los registros no llevan excuseReason (el BFF no toca nada)', () => {
    const regs = construirRegistros(roster, { a: 'excused' });
    expect(regs.every((r) => !('excuseReason' in r))).toBe(true);
  });

  it('con el flag cada registro lleva el motivo solo si es excusa', () => {
    const regs = construirRegistros(roster, { a: 'excused', b: 'present' }, false, { a: 'enfermedad', b: 'viaje', c: null });
    expect(regs.map((r) => r.excuseReason)).toEqual(['enfermedad', null, null]);
  });

  it('la cola del teléfono conserva los motivos', () => {
    const regs = construirRegistros(roster, { a: 'excused' }, false, { a: 'cita_medica' });
    expect(motivosDesdeRegistros(regs)).toEqual({ a: 'cita_medica', b: null, c: null });
    expect(motivosDesdeRegistros(construirRegistros(roster, {}))).toBeNull();
  });
});

describe('lesiones del club', () => {
  it('vigente desde el inicio hasta el día anterior al regreso', () => {
    const l = { started_on: '2026-11-10', returned_on: '2026-11-20' };
    expect(lesionVigente(l, '2026-11-09')).toBe(false);
    expect(lesionVigente(l, '2026-11-10')).toBe(true);
    expect(lesionVigente(l, '2026-11-19')).toBe(true);
    expect(lesionVigente(l, '2026-11-20')).toBe(false);
    expect(lesionVigente({ started_on: '2026-11-10', returned_on: null }, '2027-01-01')).toBe(true);
  });

  it('días fuera', () => {
    expect(diasFuera({ started_on: '2026-11-10', returned_on: '2026-11-20' }, '2026-11-25')).toBe(10);
    expect(diasFuera({ started_on: '2026-11-25', returned_on: null }, '2026-11-25')).toBe(1);
    expect(diasFuera({ started_on: '2026-11-20', returned_on: null }, '2026-11-25')).toBe(6);
  });

  it('validación igual que la RPC', () => {
    const hoy = '2026-11-25';
    expect(validarLesion(formVacio(hoy), hoy)).toMatch(/zona/);
    expect(validarLesion({ ...formVacio(hoy), body_zone: 'rodilla', context: 'partido' }, hoy)).toBeNull();
    expect(validarLesion({ ...formVacio(hoy), started_on: '2026-11-26', body_zone: 'rodilla', context: 'partido' }, hoy)).toMatch(/futuro/);
    expect(validarLesion({ ...formVacio(hoy), body_zone: 'rodilla', context: 'partido', returned_on: '2026-11-01' }, hoy)).toMatch(/antes/);
  });
});

describe('% de minutos', () => {
  it('el formato del partido manda; sin formato, la duración de la categoría', () => {
    expect(duracionDelPartido({ live_periods_count: 2, live_period_minutes: 30 }, 90)).toBe(60);
    expect(duracionDelPartido({ live_periods_count: null, live_period_minutes: null }, 45)).toBe(45);
    expect(duracionDelPartido(null, null)).toBeNull();
  });

  it('45 de 60 = 75 %, con tope de 100 % y sin duración no hay %', () => {
    expect(porcentajeMinutos(45, 60)).toBe(75);
    expect(porcentajeMinutos(95, 90)).toBe(100);
    expect(porcentajeMinutos(0, 90)).toBe(0);
    expect(porcentajeMinutos('', 90)).toBeNull();
    expect(porcentajeMinutos(30, null)).toBeNull();
  });

  it('atajos para 45, 60 y 90', () => {
    expect(atajosMinutos(60).map((a) => a.valor)).toEqual([60, 30, 0]);
    expect(atajosMinutos(45).map((a) => a.valor)).toEqual([45, 23, 0]);
    expect(atajosMinutos(90).map((a) => a.valor)).toEqual([90, 45, 0]);
    expect(atajosMinutos(null)).toEqual([]);
  });
});
