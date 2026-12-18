import { describe, expect, it } from 'vitest';
import type { Aspirante, Evaluado, Medicion, Posicion, Prueba, Resultado } from '@/lib/bateria/types';
import { GRUPO_CONVOCATORIA, GRUPO_MIOS } from '../cancha/canchaModel';
import {
  FILTROS_VACIOS, admitibles, armarFilas, cerrables, columnasResumen, conteo, esCerrable, filasAspirantes,
  filtrarFilas, hojaExcel, opcionesDeFiltro, ordenarFilas, pruebasFaltantes, textoCelda,
} from './revisionModel';

function prueba(clave: string, grupo: Prueba['grupo'], orden: number, extra: Partial<Prueba> = {}): Prueba {
  return {
    id: `p-${clave}`, bateria_id: 'b1', clave, nombre: clave[0].toUpperCase() + clave.slice(1), grupo,
    calculo: grupo === 'tecnica' ? 'aciertos' : grupo === 'fisica' ? 'repeticiones' : 'medida',
    campos: [], reglas: {}, total: null, unidad: grupo === 'tecnica' ? '%' : grupo === 'fisica' ? 'rep' : 'cm',
    aplica_a: null, por_posicion: {}, instructivo: null, montaje_url: null, orden, activo: true, ...extra,
  };
}

const PRUEBAS: Prueba[] = [
  prueba('saque', 'tecnica', 1),
  prueba('armado', 'tecnica', 3, { aplica_a: ['armador'] }),
  prueba('levantada', 'tecnica', 4, { aplica_a: ['punta'] }),
  prueba('abdominales', 'fisica', 7),
  prueba('estatura', 'medida', 12),
  prueba('salto_carrera', 'medida', 15, { calculo: 'diferencia', nombre: 'Salto con carrera' }),
  prueba('vieja', 'tecnica', 99, { activo: false }),
];

function res(id: string, sid: string, extra: Partial<Resultado> = {}): Resultado {
  return {
    id, jornada_id: 'j1', school_id: 's1', subject_type: 'child', subject_id: sid, team_id: 't1',
    posicion_key: 'punta', sexo: 'F', fecha_nacimiento: null, edad: 14, categoria: 'U15', fecha_prueba: '2026-12-01',
    pct_tecnico: 0.5, calif_tecnico: 'medio', pct_fisico: 0.67, calif_fisico: 'medio',
    resumen: { fortalezas: [], a_mejorar: [] }, observacion_general: null, estado: 'borrador', version: 2,
    cerrado_por: null, cerrado_en: null, ...extra,
  };
}

function med(rid: string, clave: string, valor: number | null, nivel: Medicion['nivel'] = null): Medicion {
  return {
    resultado_id: rid, prueba_clave: clave, valores: {}, valor, derivado: null, nivel, observacion: null,
    fecha: '2026-12-01', anotado_por: null, anotado_en: '2026-12-01T00:00:00Z',
  };
}

function ev(sid: string, nombre: string, extra: Partial<Evaluado> = {}): Evaluado {
  return { subject_type: 'child', subject_id: sid, nombre, avatar_url: null, team_id: 't1', team_name: 'U15 F', fecha_nacimiento: null, ...extra };
}

function asp(id: string, nombre: string, extra: Partial<Aspirante> = {}): Aspirante {
  return {
    id, school_id: 's1', jornada_id: 'j1', nombre, fecha_nacimiento: null, sexo: 'F', telefono: null, documento: null,
    posicion_key: null, decision: 'pendiente', categoria_asignada: null, team_sugerido_id: null, convertido_a: null, ...extra,
  };
}

const POS: Posicion[] = [{ position_key: 'punta', sigla: 'P', nombre: 'Auxiliar', orden: 2 }];

describe('Resumen: filas', () => {
  const filas = armarFilas({
    resultados: [
      res('r1', 'ana', { categoria: 'U17' }),
      res('r2', 'bea', { estado: 'cerrado', posicion_key: 'armador' }),
      res('r3', 'cami', { posicion_key: null }),
      res('rx', 'anulada', { estado: 'anulado' }),
      res('ra', 'asp1', { subject_type: 'aspirante', team_id: null, categoria: null }),
    ],
    mediciones: [
      med('r1', 'saque', 0.8, 'alto'), med('r1', 'levantada', 0.4, 'bajo'), med('r1', 'abdominales', 30, 'medio'),
      med('r1', 'estatura', 160), med('r1', 'salto_carrera', 42),
      med('r2', 'saque', null), med('r3', 'saque', 0.5, 'medio'),
    ],
    pruebas: PRUEBAS,
    evaluados: [ev('ana', 'Ana'), ev('bea', 'Bea'), ev('cami', 'Camila'), ev('dani', 'Daniela')],
    aspirantes: [asp('asp1', 'Zoe Aspirante')],
    posiciones: POS,
    equipos: { t1: 'Sub-15 femenino' },
  });
  const por = (n: string) => filas.find((f) => f.nombre === n)!;

  it('una fila por resultado (sin anulados) + evaluados sin resultado', () => {
    expect(filas.map((f) => f.nombre).sort()).toEqual(['Ana', 'Bea', 'Camila', 'Daniela', 'Zoe Aspirante']);
    expect(por('Daniela').estado).toBe('sin_empezar');
  });

  it('nombre de la posición del club, equipo del contexto', () => {
    expect(por('Ana').posicion).toBe('Auxiliar');
    expect(por('Bea').posicion).toBe('armador');
    expect(por('Ana').teamName).toBe('Sub-15 femenino');
    expect(por('Zoe Aspirante').teamName).toBe('Aspirante');
    expect(por('Zoe Aspirante').esAspirante).toBe(true);
  });

  it('celdas: % de técnicas, N/A por posición y saltos en cm', () => {
    const ana = por('Ana');
    expect(ana.celdas.saque).toEqual({ valor: 0.8, nivel: 'alto', noAplica: false });
    expect(ana.celdas.armado.noAplica).toBe(true);
    expect(ana.celdas.salto_carrera.valor).toBe(42);
    expect(textoCelda(ana.celdas.saque)).toBe('80 %');
    expect(textoCelda(ana.celdas.armado)).toBe('N/A');
  });

  it('faltan pruebas: las que le tocan sin número; sin posición pide la posición', () => {
    expect(por('Ana').faltan).toEqual([]);
    expect(por('Bea').faltan).toEqual(['Saque', 'Armado', 'Abdominales', 'Estatura', 'Salto con carrera']);
    expect(por('Camila').faltan[0]).toBe('Posición');
    expect(por('Camila').faltan).not.toContain('Levantada');
    expect(pruebasFaltantes(PRUEBAS, 'punta', new Set(['saque']))).toEqual(['Levantada', 'Abdominales', 'Estatura', 'Salto con carrera']);
  });

  it('completo = borrador con al menos una medición con número', () => {
    expect(esCerrable(por('Ana'))).toBe(true);
    expect(esCerrable(por('Bea'))).toBe(false); // cerrado
    expect(esCerrable(por('Daniela'))).toBe(false); // sin resultado
    expect(esCerrable(por('Zoe Aspirante'))).toBe(false); // sin mediciones
    expect(cerrables(filas).map((f) => f.nombre).sort()).toEqual(['Ana', 'Camila']);
  });

  it('orden: por categoría (natural) y nombre; sin categoría al final', () => {
    expect(filas.map((f) => f.nombre)).toEqual(['Bea', 'Camila', 'Ana', 'Daniela', 'Zoe Aspirante']);
    const o = ordenarFilas([{ ...por('Ana'), categoria: 'U9' }, { ...por('Bea'), categoria: 'U13' }]);
    expect(o.map((f) => f.categoria)).toEqual(['U9', 'U13']);
  });

  it('filtros: grupo, categoría, faltan, sin cerrar y texto', () => {
    expect(filtrarFilas(filas, { ...FILTROS_VACIOS, categoria: 'U17' }).map((f) => f.nombre)).toEqual(['Ana']);
    expect(filtrarFilas(filas, { ...FILTROS_VACIOS, soloSinCerrar: true }).map((f) => f.nombre)).not.toContain('Bea');
    expect(filtrarFilas(filas, { ...FILTROS_VACIOS, soloFaltan: true }).map((f) => f.nombre)).not.toContain('Ana');
    expect(filtrarFilas(filas, { ...FILTROS_VACIOS, teamId: 't1' }).map((f) => f.nombre)).not.toContain('Zoe Aspirante');
    expect(filtrarFilas(filas, { ...FILTROS_VACIOS, texto: 'CAMÍ' }).map((f) => f.nombre)).toEqual(['Camila']);
    expect(filtrarFilas(filas, FILTROS_VACIOS)).toHaveLength(5);
  });

  it('opciones de filtro y conteo', () => {
    const o = opcionesDeFiltro(filas);
    expect(o.grupos).toEqual([{ id: GRUPO_CONVOCATORIA, nombre: 'Convocatoria (1)' }, { id: 't1', nombre: 'Sub-15 femenino' }]);
    expect(filtrarFilas(filas, { ...FILTROS_VACIOS, teamId: GRUPO_CONVOCATORIA }).every((f) => f.subjectType === 'aspirante')).toBe(true);
    expect(o.categorias).toEqual(['U15', 'U17']);
    // Las categorías se acotan al grupo elegido: la aspirante no tiene categoría, su filtro no ofrece ninguna.
    expect(opcionesDeFiltro(filas, [], GRUPO_CONVOCATORIA).categorias).toEqual([]);
    expect(opcionesDeFiltro(filas, [], 't1').categorias).toEqual(['U15', 'U17']);
    // Entrenador con un solo grupo en la jornada: sin chip «Mis grupos»; el filtro deja solo su grupo.
    expect(opcionesDeFiltro(filas, ['t1']).grupos.map((g) => g.id)).toEqual([GRUPO_CONVOCATORIA, 't1']);
    const mios = filtrarFilas(filas, { ...FILTROS_VACIOS, teamId: GRUPO_MIOS }, ['t1']);
    expect(mios.length).toBeGreaterThan(0);
    expect(mios.every((f) => f.teamId === 't1' && f.subjectType !== 'aspirante')).toBe(true);
    expect(conteo(filas)).toEqual({ total: 5, cerrados: 1, borradores: 3, sinEmpezar: 1, conFaltantes: 4 });
  });

  it('columnas: técnicas activas en orden y saltos', () => {
    const c = columnasResumen(PRUEBAS);
    expect(c.tecnicas.map((p) => p.clave)).toEqual(['saque', 'armado', 'levantada']);
    expect(c.saltos.map((p) => p.clave)).toEqual(['salto_carrera']);
  });

  it('Excel: mismas columnas, % en número y N/A', () => {
    const { columns, rows } = hojaExcel(filas, PRUEBAS);
    expect(columns.map((c) => c.header)).toEqual([
      'Deportista', 'Grupo', 'Posición', 'Categoría', 'Saque %', 'Armado %', 'Levantada %',
      'Técnico %', 'Técnico', 'Físico %', 'Físico', 'Salto con carrera (cm)', 'Faltan', 'Estado',
    ]);
    const ana = rows.find((r) => r.nombre === 'Ana')!;
    expect(ana.t_saque).toBe(80);
    expect(ana.t_armado).toBe('N/A');
    expect(ana.pct_fisico).toBe(67);
    expect(ana.calif_tecnico).toBe('MEDIO');
    expect(ana.s_salto_carrera).toBe(42);
    expect(ana.estado).toBe('Borrador');
  });
});

describe('Aspirantes de la convocatoria', () => {
  const aspirantes = [
    asp('a2', 'Bruno', { decision: 'admitido' }),
    asp('a1', 'Ana', { decision: 'admitido', convertido_a: { subject_type: 'unregistered', subject_id: 'u9' } }),
    asp('a3', 'Carlos', { decision: 'lista_espera' }),
  ];
  const filas = armarFilas({
    resultados: [
      res('r1', 'u9', { subject_type: 'unregistered' }),
      res('r2', 'a2', { subject_type: 'aspirante' }),
    ],
    mediciones: [], pruebas: PRUEBAS, aspirantes,
  });

  it('el admitido conserva su resultado y su nombre', () => {
    const lista = filasAspirantes(aspirantes, filas);
    expect(lista.map((x) => x.aspirante.nombre)).toEqual(['Ana', 'Bruno', 'Carlos']);
    expect(lista[0].fila?.subjectId).toBe('u9');
    expect(lista[0].fila?.nombre).toBe('Ana');
    expect(lista[0].convertido).toBe(true);
    expect(lista[1].fila?.subjectType).toBe('aspirante');
    expect(lista[2].fila).toBeNull();
  });

  it('se pueden admitir solo los decididos como admitidos y aún sin convertir', () => {
    expect(admitibles(filasAspirantes(aspirantes, filas)).map((x) => x.aspirante.id)).toEqual(['a2']);
  });
});
