import { describe, expect, it } from 'vitest';
import {
  datosLinea, datosRadar, fichaVacia, formatoEstadistica, fraseAvanceMedia, lineaTieneEvolucion, periodosParaSelector,
  radarTieneAnterior, rangoCorto, textoDelta, textoModo, tonoDelta,
} from './modelo';
import type { FichaJugador } from './types';

const ficha = (extra: Partial<FichaJugador> = {}): FichaJugador => ({
  nivel: 'familia', modo: 'firmada',
  deportista: { nombre: 'Camila', edad: 13, foto_url: null, numero: 1, categoria: 'Sub-13', deporte: 'futbol', posicion: null, lado_habil: null,
    medidas: { estatura_cm: null, peso_kg: null, envergadura_cm: null } },
  periodo: { id: 'p2', nombre: 'T2', tipo: 'trimestre', inicio: '2026-04-01', fin: '2026-06-30', estado: 'cerrado', califica: true },
  periodos: [], atributos: [], media: { valor: 63, banda: 'Logrado' }, media_oculta: false, serie: [], avance: null,
  asistencia: { presentes: 0, tarde: 0, excusadas: 0, ausentes: 0, fuera_del_calculo: 0, total: 0, pct: null },
  estadisticas: [], temporada: 2026, pruebas: [], historial_manual: [], textos: null, observaciones_club: null, firmas: [], firmada_en: null,
  ...extra,
});

describe('textoDelta / tonoDelta', () => {
  it('signo real, «Igual» y null', () => {
    expect(textoDelta(10)).toBe('+10');
    expect(textoDelta(-5)).toBe('\u22125');
    expect(textoDelta(0)).toBe('Igual');
    expect(textoDelta(null)).toBeNull();
    expect(tonoDelta(3)).toBe('good');
    expect(tonoDelta(-3)).toBe('bad');
    expect(tonoDelta(0)).toBe('neutral');
    expect(tonoDelta(null)).toBe('neutral');
  });
});

describe('textos', () => {
  it('modo: la familia nunca lee «borrador… la familia no lo ve»', () => {
    expect(textoModo('borrador', 'familia')).toBe('Evaluación en preparación');
    expect(textoModo('borrador', 'coach')).toMatch(/Borrador/);
    expect(textoModo('sin_evaluacion', 'admin')).toBe('Sin evaluar todavía');
  });
  it('estadística sin dato dice «Sin datos todavía»; 0 es 0', () => {
    expect(formatoEstadistica(null, 'min')).toBe('Sin datos todavía');
    expect(formatoEstadistica(0, null)).toBe('0');
    expect(formatoEstadistica(91, '%')).toBe('91 %');
    expect(formatoEstadistica(210, 'min')).toBe('210 min');
  });
  it('rango corto, en el mismo año y entre años', () => {
    expect(rangoCorto('2026-04-01', '2026-06-30')).toBe('1 abr – 30 jun 2026');
    expect(rangoCorto('2026-11-01', '2027-02-28')).toBe('1 nov 2026 – 28 feb 2027');
  });
});

describe('selector y series', () => {
  it('periodos: el más reciente primero', () => {
    const p = (id: string, inicio: string) => ({ id, nombre: id, tipo: 'trimestre', inicio, fin: inicio, califica: true });
    expect(periodosParaSelector([p('a', '2026-01-01'), p('c', '2026-07-01'), p('b', '2026-04-01')]).map((x) => x.id)).toEqual(['c', 'b', 'a']);
  });
  it('línea: marca el periodo actual y exige 2 puntos para hablar de evolución', () => {
    const f = ficha({ serie: [
      { periodo_id: 'p1', nombre: 'T1', tipo: 'trimestre', inicio: '', fin: '', media: 53, borrador: false },
      { periodo_id: 'p2', nombre: 'T2', tipo: 'trimestre', inicio: '', fin: '', media: 63, borrador: false },
      { periodo_id: 'p3', nombre: 'T3', tipo: 'trimestre', inicio: '', fin: '', media: null, borrador: false },
    ] });
    const l = datosLinea(f);
    expect(l.map((p) => p.actual)).toEqual([false, true, false]);
    expect(lineaTieneEvolucion(l)).toBe(true);
    expect(lineaTieneEvolucion(l.slice(1))).toBe(false);
  });
});

describe('radar de dos periodos', () => {
  it('reconstruye el anterior con el delta; atributos sin referencia quedan sin anterior', () => {
    const f = ficha({
      atributos: [
        { attr_key: 'a', nombre: 'A', peso: 1, puntaje: 70, banda: 'Logrado' },
        { attr_key: 'b', nombre: 'B', peso: 1, puntaje: 60, banda: 'Logrado' },
        { attr_key: 'c', nombre: 'C', peso: 1, puntaje: null, banda: null },
      ],
      avance: { anterior: { periodo_id: 'p1', nombre: 'T1' }, inicio: null, media_vs_anterior: 10, media_vs_inicio: null, mas_mejoro: [], a_trabajar: [],
        cambios: [{ attr_key: 'a', nombre: 'A', actual: 70, vs_anterior: 10, vs_inicio: null }, { attr_key: 'b', nombre: 'B', actual: 60, vs_anterior: null, vs_inicio: null }] },
    });
    const r = datosRadar(f);
    expect(r).toEqual([{ nombre: 'A', actual: 70, anterior: 60 }, { nombre: 'B', actual: 60, anterior: null }]);
    expect(radarTieneAnterior(r)).toBe(true);
    expect(radarTieneAnterior(datosRadar(ficha({ atributos: f.atributos })))).toBe(false);
  });
});

describe('fraseAvanceMedia', () => {
  const av = (o: object) => ficha({ avance: { anterior: { periodo_id: 'p1', nombre: 'T1' }, inicio: { periodo_id: 'p0', nombre: 'T0' },
    media_vs_anterior: 10, media_vs_inicio: 20, cambios: [], mas_mejoro: [], a_trabajar: [], ...o } });
  it('contra el anterior y contra el inicio', () => {
    expect(fraseAvanceMedia(av({}))).toBe('+10 vs T1 \u00b7 +20 desde T0');
  });
  it('si el inicio es el mismo periodo que el anterior, no se repite', () => {
    expect(fraseAvanceMedia(av({ inicio: { periodo_id: 'p1', nombre: 'T1' } }))).toBe('+10 vs T1');
  });
  it('sin avance o sin deltas → null (media oculta a menores de 10)', () => {
    expect(fraseAvanceMedia(ficha())).toBeNull();
    expect(fraseAvanceMedia(av({ media_vs_anterior: null, media_vs_inicio: null }))).toBeNull();
  });
});

describe('fichaVacia', () => {
  it('sin evaluación ni datos → vacía; cualquier dato la vuelve visible', () => {
    expect(fichaVacia(ficha({ modo: 'sin_evaluacion' }))).toBe(true);
    expect(fichaVacia(ficha({ modo: 'sin_evaluacion', estadisticas: [{ key: 'partidos', nombre: 'P', valor: 0, unidad: null }] }))).toBe(true);
    expect(fichaVacia(ficha({ modo: 'sin_evaluacion', estadisticas: [{ key: 'partidos', nombre: 'P', valor: 3, unidad: null }] }))).toBe(false);
    expect(fichaVacia(ficha({ modo: 'firmada' }))).toBe(false);
  });
});
