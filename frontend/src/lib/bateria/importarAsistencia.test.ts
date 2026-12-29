/** Planilla de asistencia por día: lectura de hoja, fechas, emparejamiento y plan. Datos de ejemplo. */
import { describe, expect, it } from 'vitest';
import { armarPlan, emparejarAsistencia, esMarca, esNoAplica, fechasDeHoja, leerHojaAsistencia, type Matriz } from './importarAsistencia';
import type { Evaluado } from './types';

const ev = (id: string, nombre: string, st: Evaluado['subject_type'] = 'child'): Evaluado => ({
  subject_type: st, subject_id: id, nombre, avatar_url: null, team_id: null, team_name: null, fecha_nacimiento: null,
});

// La forma real de la planilla: título con el mes, títulos en la fila 3, totales a la derecha.
const HOJA: Matriz = [
  ['DICIEMBRE', null, null, null, null, null, null, null, 'total sesiones proyectadas', '% de asistencia'],
  [],
  ['NÚMERO', 'NOMBRE COMPLETO', 4, 5, 6, 11, 12, 13],
  [1, 'Ana Ejemplo Uno', 1, null, null, null, null, null, 6, 0.1667],
  [2, 'Beto Ejemplo Dos', 1, 1, 1, null, 1, null, 6, 0.6667],
  [3, null, null, null, null, null, null, null, 6, 0],
  ['3', '  carla   ejemplo tres ', 'x', 'Sí', 0, 'no', '✓', null, 6, 0.5],
];

describe('esMarca', () => {
  it.each([1, '1', 'x', 'X', 'sí', 'Si', true, '✓', 2])('asistió: %s', (v) => expect(esMarca(v)).toBe(true));
  it.each([null, '', 0, 'no', 'f', false, '-'])('no asistió: %s', (v) => expect(esMarca(v)).toBe(false));
});

describe('leerHojaAsistencia', () => {
  it('lee sesiones, mes y filas; ignora totales y filas sin nombre', () => {
    const h = leerHojaAsistencia('PRUEBAS U17', HOJA)!;
    expect(h.mes).toBe(12);
    expect(h.sesiones).toEqual([{ dia: 4 }, { dia: 5 }, { dia: 6 }, { dia: 11 }, { dia: 12 }, { dia: 13 }]);
    expect(h.filas.map((f) => f.nombre)).toEqual(['Ana Ejemplo Uno', 'Beto Ejemplo Dos', 'carla ejemplo tres']);
    expect(h.filas[1].marcas).toEqual([true, true, true, false, true, false]);
    expect(h.filas[2].marcas).toEqual([true, true, false, false, true, false]);
  });
  it('acepta fechas completas en los títulos', () => {
    const h = leerHojaAsistencia('X', [['Nombre', new Date(Date.UTC(2026, 11, 4)), '05/12/2026', 'Total'], ['Ana Uno', 1, null, 1]])!;
    expect(h.sesiones).toEqual([{ fecha: '2026-12-04' }, { fecha: '2026-12-05' }]);
    expect(fechasDeHoja(h, 2020, 1)).toEqual(['2026-12-04', '2026-12-05']);
  });
  it('no es una planilla: sin «nombre», sin sesiones o sin personas', () => {
    expect(leerHojaAsistencia('X', [['A', 'B'], [1, 2]])).toBeNull();
    expect(leerHojaAsistencia('X', [['Nombre', 'Teléfono'], ['Ana', '300']])).toBeNull();
    expect(leerHojaAsistencia('X', [['Nombre', 4, 5]])).toBeNull();
  });
});

describe('fechasDeHoja', () => {
  const h = leerHojaAsistencia('H', HOJA)!;
  it('día + mes y año elegidos', () => {
    expect(fechasDeHoja(h, 2026, 12)).toEqual(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-11', '2026-12-12', '2026-12-13']);
  });
  it('un día que no existe en ese mes se dice, no se corre al siguiente', () => {
    const h31 = leerHojaAsistencia('H', [['Nombre', 30, 31], ['Ana Uno', 1, 1]])!;
    expect(typeof fechasDeHoja(h31, 2026, 2)).toBe('string');
    expect(fechasDeHoja(h31, 2026, 12)).toEqual(['2026-12-30', '2026-12-31']);
  });
});

describe('emparejarAsistencia', () => {
  const evaluados = [
    ev('1', 'Ana Ejemplo Uno'), ev('2', 'Beto Ejemplo Dos Largo'), ev('3', 'Carla Ejemplo Tres'),
    ev('3b', 'Carla Ejemplo Tres', 'unregistered'), ev('4', 'Dani Ejemplo'), ev('5', 'Dani Ejemplo Otro'),
    ev('6', 'Elena Rodruguez Mesa'),
  ];
  it('exacta sin importar tildes ni mayúsculas', () => {
    expect(emparejarAsistencia(['ána EJEMPLO uno'], evaluados)[0]).toMatchObject({ estado: 'exacta', elegido: { subject_id: '1' } });
  });
  it('nombre incompleto en la planilla → parecida (la confirma la persona)', () => {
    expect(emparejarAsistencia(['Beto Ejemplo Dos'], evaluados)[0]).toMatchObject({ estado: 'parecida', elegido: { subject_id: '2' } });
  });
  it('errata de una letra → parecida', () => {
    expect(emparejarAsistencia(['Elena Rodriguez Mesa'], evaluados)[0]).toMatchObject({ estado: 'parecida', elegido: { subject_id: '6' } });
  });
  it('la misma persona con dos fichas: gana la que tiene pruebas; sin eso, se elige a mano', () => {
    expect(emparejarAsistencia(['Carla Ejemplo Tres'], evaluados, new Set(['unregistered:3b']))[0])
      .toMatchObject({ estado: 'exacta', elegido: { subject_id: '3b' } });
    expect(emparejarAsistencia(['Carla Ejemplo Tres'], evaluados)[0]).toMatchObject({ estado: 'dos_posibles', elegido: null });
  });
  it('dos personas distintas posibles → no se adivina', () => {
    const p = emparejarAsistencia(['Dani Ejemplo'], [ev('5', 'Dani Ejemplo Otro'), ev('7', 'Dani Ejemplo Más')])[0];
    expect(p.estado).toBe('dos_posibles');
    expect(p.elegido).toBeNull();
  });
  it('un solo nombre de pila no alcanza; desconocido → sin coincidencia', () => {
    expect(emparejarAsistencia(['Ana'], evaluados)[0].estado).toBe('sin_coincidencia');
    expect(emparejarAsistencia(['Zoe Nadie Nunca'], evaluados)[0].estado).toBe('sin_coincidencia');
  });
});

describe('armarPlan', () => {
  it('«N/A» en una celda: va como no_aplica, y asistir gana si también hay marca', () => {
    expect(['N/A', 'na', 'No aplica', 'n.a.'].every(esNoAplica)).toBe(true);
    expect(['no', '', null, 0, 'x'].some(esNoAplica)).toBe(false);
    const h = leerHojaAsistencia('U15', [['Nombre', 4, 11, 12], ['Ana Ejemplo Uno', 1, 'N/A', null]])!;
    const plan = armarPlan([{ hoja: h, fechas: fechasDeHoja(h, 2026, 12) as string[] }], new Map<string, Evaluado | null>([['U15|Ana Ejemplo Uno', ev('1', 'Ana Ejemplo Uno')]]));
    expect(plan.filas).toEqual([
      { subject_type: 'child', subject_id: '1', fecha: '2026-12-04', asistio: true },
      { subject_type: 'child', subject_id: '1', fecha: '2026-12-11', asistio: false, no_aplica: true },
    ]);
  });

  it('une hojas: sesiones = unión de fechas; solo van las marcas de quienes se emparejaron', () => {
    const h1 = leerHojaAsistencia('U17', HOJA)!;
    const h2 = leerHojaAsistencia('U15', [['Nombre', 4, 20], ['Beto Ejemplo Dos', null, 1], ['Zoe Nadie', 1, 1]])!;
    const a = ev('1', 'Ana Ejemplo Uno'); const b = ev('2', 'Beto Ejemplo Dos');
    const plan = armarPlan(
      [{ hoja: h1, fechas: fechasDeHoja(h1, 2026, 12) as string[] }, { hoja: h2, fechas: fechasDeHoja(h2, 2026, 12) as string[] }],
      new Map<string, Evaluado | null>([['U17|Ana Ejemplo Uno', a], ['U17|Beto Ejemplo Dos', b], ['U17|carla ejemplo tres', null], ['U15|Beto Ejemplo Dos', b]]),
    );
    expect(plan.fechas).toEqual(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-20']);
    expect(plan.personas).toBe(2);
    expect(plan.repetidas).toEqual(['Beto Ejemplo Dos']);
    expect(plan.filas.filter((f) => f.subject_id === '1').map((f) => f.fecha)).toEqual(['2026-12-04']);
    expect(plan.filas.filter((f) => f.subject_id === '2').map((f) => f.fecha)).toEqual(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-12', '2026-12-20']);
    expect(plan.filas.every((f) => f.asistio)).toBe(true);
  });
});
