import { describe, it, expect } from 'vitest';
import { marcasDeDeportista, nivelAsistencia, resumenPorDeportista } from './asistenciaModel';

const nombres = new Map([['a', 'Ana'], ['b', 'Beto'], ['c', 'Carla']]);
const ses = (id: string, fecha: string, recs: [string, string][], nombre = 'Sub 12') => ({
  id, session_date: fecha, nombre, finalized: true,
  records: recs.map(([child_id, status]) => ({ child_id, status })),
});
const sesiones = [
  ses('s3', '2026-12-08', [['a', 'present'], ['b', 'absent'], ['c', 'late']]),
  ses('s2', '2026-12-05', [['a', 'present'], ['b', 'excused'], ['c', 'present']]),
  ses('s1', '2026-12-01', [['a', 'absent'], ['b', 'absent'], ['c', 'present']]),
];

describe('resumenPorDeportista', () => {
  it('cuenta vino/tarde/faltas/excusas y ordena primero a quien más falta', () => {
    const r = resumenPorDeportista(sesiones, nombres);
    expect(r.map((x) => x.id)).toEqual(['b', 'a', 'c']);
    expect(r[0]).toMatchObject({ nombre: 'Beto', vino: 0, de: 3, pct: 0, faltas: 2, excusas: 1, tarde: 0 });
    expect(r[1]).toMatchObject({ vino: 2, de: 3, pct: 67, faltas: 1 });
    expect(r[2]).toMatchObject({ vino: 3, de: 3, pct: 100, tarde: 1 });
  });

  it('tarde cuenta como asistencia; excusa no', () => {
    const r = resumenPorDeportista([ses('x', '2026-12-01', [['a', 'late'], ['b', 'excused']])], nombres);
    expect(r.find((d) => d.id === 'a')!.pct).toBe(100);
    expect(r.find((d) => d.id === 'b')!.pct).toBe(0);
  });

  it('sin nombre en el mapa dice «Deportista»; sin sesiones devuelve vacío', () => {
    expect(resumenPorDeportista([ses('x', '2026-12-01', [['z', 'present']])], new Map())[0].nombre).toBe('Deportista');
    expect(resumenPorDeportista([], nombres)).toEqual([]);
  });

  it('reconoce adultos e invitados por user_id / unregistered_athlete_id', () => {
    const r = resumenPorDeportista([
      { records: [{ user_id: 'u1', status: 'present' }, { unregistered_athlete_id: 'g1', status: 'absent' }] },
    ], new Map([['u1', 'Adulto'], ['g1', 'Invitado']]));
    expect(r.map((x) => x.id).sort()).toEqual(['g1', 'u1']);
  });
});

describe('nivelAsistencia', () => {
  it('con menos de 3 entrenos no opina', () => {
    expect(nivelAsistencia({ vino: 0, de: 2 })).toBe('pocos');
  });
  it('<70 % falta, <85 % regular, resto bien (coincide con faltanMucho)', () => {
    expect(nivelAsistencia({ vino: 2, de: 3 })).toBe('falta');
    expect(nivelAsistencia({ vino: 7, de: 10 })).toBe('regular');
    expect(nivelAsistencia({ vino: 8, de: 10 })).toBe('regular');
    expect(nivelAsistencia({ vino: 9, de: 10 })).toBe('bien');
  });
});

describe('marcasDeDeportista', () => {
  it('devuelve solo sus marcas, de la más reciente a la más antigua', () => {
    const m = marcasDeDeportista([...sesiones].reverse(), 'b');
    expect(m.map((x) => [x.fecha, x.estado])).toEqual([['2026-12-08', 'absent'], ['2026-12-05', 'excused'], ['2026-12-01', 'absent']]);
    expect(m[0].nombre).toBe('Sub 12');
  });
  it('ignora sesiones donde no tiene marca y estados desconocidos quedan null', () => {
    const m = marcasDeDeportista([ses('x', '2026-12-01', [['a', 'present']]), ses('y', '2026-12-02', [['b', 'raro']])], 'b');
    expect(m).toHaveLength(1);
    expect(m[0].estado).toBeNull();
  });
});

describe('motivo de la excusa en las marcas', () => {
  it('muestra la etiqueta solo si fue excusa y el motivo es válido', () => {
    const s = [
      { id: 'x1', session_date: '2026-12-03', nombre: 'Sub 12', records: [{ child_id: 'a', status: 'excused', excuse_reason: 'enfermedad' }] },
      { id: 'x2', session_date: '2026-12-02', nombre: 'Sub 12', records: [{ child_id: 'a', status: 'excused' }] },
      { id: 'x3', session_date: '2026-12-01', nombre: 'Sub 12', records: [{ child_id: 'a', status: 'present', excuse_reason: 'viaje' }] },
    ];
    expect(marcasDeDeportista(s, 'a').map((m) => m.motivo)).toEqual(['Enfermedad', null, null]);
  });
});
