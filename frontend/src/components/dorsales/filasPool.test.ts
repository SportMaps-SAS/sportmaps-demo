import { describe, expect, it } from 'vitest';
import { armarFilas, reservadosSinDueno } from './filasPool';

const base = { hijos: {}, noRegistrados: {}, miembros: [], perfiles: {}, numeros: [] };

describe('armarFilas', () => {
  it('arma hijos, no registrados y adultos con su número', () => {
    const filas = armarFilas({
      ...base,
      inscripciones: [
        { team_id: 't1', child_id: 'c1', user_id: null, unregistered_athlete_id: null },
        { team_id: 't1', child_id: null, user_id: null, unregistered_athlete_id: 'u1' },
        { team_id: 't2', child_id: null, user_id: 'p1', unregistered_athlete_id: null },
      ],
      hijos: { c1: 'Dani' },
      noRegistrados: { u1: 'Ana' },
      miembros: [{ id: 'm1', profile_id: 'p1' }],
      perfiles: { p1: 'Beto' },
      numeros: [
        { number: 12, athlete_kind: 'child', athlete_id: 'c1' },
        { number: 7, athlete_kind: 'member', athlete_id: 'm1' },
        { number: 5, athlete_kind: null, athlete_id: null },
      ],
    });
    expect(filas.map((f) => [f.nombre, f.kind, f.athleteId, f.teamId, f.numero])).toEqual([
      ['Ana', 'unregistered', 'u1', 't1', null],
      ['Beto', 'member', 'm1', 't2', 7],
      ['Dani', 'child', 'c1', 't1', 12],
    ]);
  });

  it('dos inscripciones al mismo grupo no duplican la fila', () => {
    const e = { team_id: 't1', child_id: 'c1', user_id: null, unregistered_athlete_id: null };
    expect(armarFilas({ ...base, inscripciones: [e, e], hijos: { c1: 'Dani' } })).toHaveLength(1);
  });

  it('un adulto sin membresía o una inscripción sin grupo se omiten', () => {
    const filas = armarFilas({
      ...base,
      inscripciones: [
        { team_id: 't1', child_id: null, user_id: 'p9', unregistered_athlete_id: null },
        { team_id: null, child_id: 'c1', user_id: null, unregistered_athlete_id: null },
      ],
      hijos: { c1: 'Dani' },
    });
    expect(filas).toEqual([]);
  });

  it('sin nombre conocido usa un texto neutro', () => {
    const [f] = armarFilas({ ...base, inscripciones: [{ team_id: 't1', child_id: 'c1', user_id: null, unregistered_athlete_id: null }] });
    expect(f.nombre).toBe('Sin nombre');
  });
});

describe('reservadosSinDueno', () => {
  it('lista los reservados ordenados', () => {
    expect(reservadosSinDueno([
      { number: 9, athlete_kind: null, athlete_id: null },
      { number: 2, athlete_kind: null, athlete_id: null },
      { number: 4, athlete_kind: 'child', athlete_id: 'c1' },
    ])).toEqual([2, 9]);
  });
});
