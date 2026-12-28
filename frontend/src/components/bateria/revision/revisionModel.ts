/**
 * Revisión y cierre de una jornada (spec bateria-de-pruebas §7.2) — modelo PURO.
 *
 * La hoja «Resumen» del Excel: una fila por deportista con el % de cada técnica,
 * técnico, físico y saltos. Las filas salen de los resultados de la jornada (y de
 * los evaluados que todavía no tienen ninguno, para ver a quién le faltan
 * pruebas). Nada se calcula para guardar: los % y niveles son los de la base.
 */
import type {
  Aspirante, Calificacion, EstadoResultado, Evaluado, Medicion, Nivel, Posicion, Prueba, Resultado, SubjectType,
} from '@/lib/bateria/types';
import { ETIQUETA_NIVEL, pct } from '@/lib/bateria/calculo';
import { aplicaAPosicion, esSalto, type PruebaInfo } from '../informe/informeModel';
import { enGrupoFiltro, opcionesDeGrupo } from '../cancha/canchaModel';

export type EstadoFila = EstadoResultado | 'sin_empezar';

export interface CeldaPrueba {
  valor: number | null;
  nivel: Nivel | null;
  /** No le toca por la posición. */
  noAplica: boolean;
}

export interface FilaResumen {
  key: string;
  subjectType: SubjectType;
  subjectId: string;
  nombre: string;
  resultado: Resultado | null;
  teamId: string | null;
  teamName: string | null;
  posicionKey: string | null;
  posicion: string | null;
  categoria: string | null;
  /** prueba_clave → celda (técnicas y saltos). */
  celdas: Record<string, CeldaPrueba>;
  pctTecnico: number | null;
  califTecnico: Calificacion | null;
  pctFisico: number | null;
  califFisico: Calificacion | null;
  estado: EstadoFila;
  /** Mediciones con número. */
  conValor: number;
  /** Nombres de las pruebas que le tocan y no tienen número (y «Posición» si falta y hace falta). */
  faltan: string[];
  esAspirante: boolean;
}

export const claveSujeto = (t: SubjectType, id: string) => `${t}:${id}`;

function infoDe(p: Prueba): PruebaInfo {
  return { clave: p.clave, nombre: p.nombre, grupo: p.grupo, unidad: p.unidad, orden: p.orden, aplica_a: p.aplica_a, calculo: p.calculo };
}

/** Columnas del resumen: técnicas en orden y saltos (medidas de tipo diferencia). */
export function columnasResumen(pruebas: Prueba[]): { tecnicas: Prueba[]; saltos: Prueba[] } {
  const activas = pruebas.filter((p) => p.activo !== false).sort((a, b) => a.orden - b.orden || a.clave.localeCompare(b.clave));
  return {
    tecnicas: activas.filter((p) => p.grupo === 'tecnica'),
    saltos: activas.filter((p) => p.grupo === 'medida' && esSalto(infoDe(p))),
  };
}

/** Pruebas que le tocan a la posición y no tienen número. */
export function pruebasFaltantes(pruebas: Prueba[], posicionKey: string | null, conValor: Set<string>): string[] {
  const faltan: string[] = [];
  let dependeDePosicion = false;
  for (const p of pruebas.filter((x) => x.activo !== false).sort((a, b) => a.orden - b.orden)) {
    if (conValor.has(p.clave)) continue;
    if (p.aplica_a && !posicionKey) { dependeDePosicion = true; continue; }
    if (aplicaAPosicion(p, posicionKey)) faltan.push(p.nombre);
  }
  return dependeDePosicion ? ['Posición', ...faltan] : faltan;
}

export function armarFilas(a: {
  resultados: Resultado[];
  mediciones: Medicion[];
  pruebas: Prueba[];
  evaluados?: Evaluado[];
  aspirantes?: Aspirante[];
  posiciones?: Posicion[];
  /** team_id → nombre (del contexto de la escuela). */
  equipos?: Record<string, string>;
}): FilaResumen[] {
  const evaluados = a.evaluados ?? [];
  const nombrePorSujeto = new Map<string, Evaluado>();
  for (const e of evaluados) nombrePorSujeto.set(claveSujeto(e.subject_type, e.subject_id), e);
  const aspPorId = new Map((a.aspirantes ?? []).map((x) => [x.id, x]));
  // Un aspirante admitido: sus resultados pasan al deportista sin cuenta. Se sigue llamando igual.
  const aspPorConvertido = new Map<string, Aspirante>();
  for (const x of a.aspirantes ?? []) {
    if (x.convertido_a) aspPorConvertido.set(claveSujeto(x.convertido_a.subject_type, x.convertido_a.subject_id), x);
  }
  const posNombre = new Map((a.posiciones ?? []).map((p) => [p.position_key, p.nombre]));
  const medPorRes = new Map<string, Medicion[]>();
  for (const m of a.mediciones) {
    const l = medPorRes.get(m.resultado_id);
    if (l) l.push(m); else medPorRes.set(m.resultado_id, [m]);
  }
  const { tecnicas, saltos } = columnasResumen(a.pruebas);
  const columnas = [...tecnicas, ...saltos];

  const filas: FilaResumen[] = [];
  const vistos = new Set<string>();

  for (const r of a.resultados) {
    if (r.estado === 'anulado') continue;
    const key = claveSujeto(r.subject_type, r.subject_id);
    vistos.add(key);
    const ev = nombrePorSujeto.get(key);
    const asp = r.subject_type === 'aspirante' ? aspPorId.get(r.subject_id) : aspPorConvertido.get(key);
    const meds = medPorRes.get(r.id) ?? [];
    const porClave = new Map(meds.map((m) => [m.prueba_clave, m]));
    const celdas: Record<string, CeldaPrueba> = {};
    for (const p of columnas) {
      const m = porClave.get(p.clave);
      celdas[p.clave] = {
        valor: m?.valor ?? null,
        nivel: m?.nivel ?? null,
        noAplica: !!r.posicion_key && !aplicaAPosicion(p, r.posicion_key),
      };
    }
    const conValor = new Set(meds.filter((m) => m.valor !== null && m.valor !== undefined).map((m) => m.prueba_clave));
    const teamId = r.team_id ?? ev?.team_id ?? null;
    filas.push({
      key,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      nombre: ev?.nombre ?? asp?.nombre ?? 'Sin nombre',
      resultado: r,
      teamId,
      teamName: (teamId && a.equipos?.[teamId]) || ev?.team_name || (r.subject_type === 'aspirante' ? 'Aspirante' : null),
      posicionKey: r.posicion_key,
      posicion: r.posicion_key ? posNombre.get(r.posicion_key) ?? r.posicion_key : null,
      categoria: r.categoria,
      celdas,
      pctTecnico: r.pct_tecnico,
      califTecnico: r.calif_tecnico,
      pctFisico: r.pct_fisico,
      califFisico: r.calif_fisico,
      estado: r.estado,
      conValor: conValor.size,
      faltan: pruebasFaltantes(a.pruebas, r.posicion_key, conValor),
      esAspirante: r.subject_type === 'aspirante' || !!asp,
    });
  }

  // Evaluados sin ningún resultado todavía: les faltan todas.
  for (const e of evaluados) {
    const key = claveSujeto(e.subject_type, e.subject_id);
    if (vistos.has(key)) continue;
    vistos.add(key);
    const celdas: Record<string, CeldaPrueba> = {};
    for (const p of columnas) celdas[p.clave] = { valor: null, nivel: null, noAplica: false };
    filas.push({
      key,
      subjectType: e.subject_type,
      subjectId: e.subject_id,
      nombre: e.nombre,
      resultado: null,
      teamId: e.team_id,
      teamName: (e.team_id && a.equipos?.[e.team_id]) || e.team_name,
      posicionKey: null,
      posicion: null,
      categoria: null,
      celdas,
      pctTecnico: null,
      califTecnico: null,
      pctFisico: null,
      califFisico: null,
      estado: 'sin_empezar',
      conValor: 0,
      faltan: pruebasFaltantes(a.pruebas, null, new Set()),
      esAspirante: e.subject_type === 'aspirante',
    });
  }
  return ordenarFilas(filas);
}

// ---------------------------------------------------------------- orden y filtros

/** 'U13' < 'U15' < 'U17' (número natural); sin categoría al final. */
function compararCategoria(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });
}

/** Por categoría y luego por nombre (como el Resumen del Excel). */
export function ordenarFilas(filas: FilaResumen[]): FilaResumen[] {
  return [...filas].sort((x, y) =>
    compararCategoria(x.categoria, y.categoria) || x.nombre.localeCompare(y.nombre, 'es', { sensitivity: 'base' }));
}

export interface FiltrosResumen {
  teamId: string | null;
  categoria: string | null;
  soloFaltan: boolean;
  soloSinCerrar: boolean;
  texto?: string;
}

export const FILTROS_VACIOS: FiltrosResumen = { teamId: null, categoria: null, soloFaltan: false, soloSinCerrar: false, texto: '' };

const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function filtrarFilas(filas: FilaResumen[], f: FiltrosResumen, misGrupos: readonly string[] = []): FilaResumen[] {
  const q = normalizar(f.texto ?? '');
  return filas.filter((r) => {
    if (!enGrupoFiltro({ team_id: r.teamId, subject_type: r.subjectType }, f.teamId, misGrupos)) return false;
    if (f.categoria && (r.categoria ?? '') !== f.categoria) return false;
    if (f.soloFaltan && r.faltan.length === 0) return false;
    if (f.soloSinCerrar && r.estado === 'cerrado') return false;
    if (q && !normalizar(r.nombre).includes(q)) return false;
    return true;
  });
}

export function opcionesDeFiltro(
  filas: FilaResumen[], misGrupos: readonly string[] = [], teamId: string | null = null,
): { grupos: { id: string; nombre: string }[]; categorias: string[] } {
  const grupos = new Map<string, string>();
  const categorias = new Set<string>();
  let aspirantes = 0;
  let enMios = 0;
  for (const r of filas) {
    if (r.subjectType === 'aspirante') aspirantes += 1;
    else if (r.teamId) {
      grupos.set(r.teamId, r.teamName ?? 'Grupo');
      if (misGrupos.includes(r.teamId)) enMios += 1;
    }
    // Solo las categorías que existen dentro del grupo elegido: si no, el cruce da una lista vacía.
    if (r.categoria && enGrupoFiltro({ team_id: r.teamId, subject_type: r.subjectType }, teamId, misGrupos)) categorias.add(r.categoria);
  }
  return {
    grupos: opcionesDeGrupo(grupos, aspirantes, misGrupos, enMios),
    categorias: [...categorias].sort((a, b) => compararCategoria(a, b)),
  };
}

/** «Completo» para cerrar en lote: borrador con al menos una medición con número. */
export function esCerrable(f: FilaResumen): boolean {
  return f.estado === 'borrador' && !!f.resultado && f.conValor > 0;
}

export function cerrables(filas: FilaResumen[]): FilaResumen[] {
  return filas.filter(esCerrable);
}

export function conteo(filas: FilaResumen[]): { total: number; cerrados: number; borradores: number; sinEmpezar: number; conFaltantes: number } {
  return {
    total: filas.length,
    cerrados: filas.filter((f) => f.estado === 'cerrado').length,
    borradores: filas.filter((f) => f.estado === 'borrador').length,
    sinEmpezar: filas.filter((f) => f.estado === 'sin_empezar').length,
    conFaltantes: filas.filter((f) => f.faltan.length > 0).length,
  };
}

// ---------------------------------------------------------------- aspirantes

export interface FilaAspirante {
  aspirante: Aspirante;
  fila: FilaResumen | null;
  admitido: boolean;
  convertido: boolean;
}

export function filasAspirantes(aspirantes: Aspirante[], filas: FilaResumen[]): FilaAspirante[] {
  const porKey = new Map(filas.map((f) => [f.key, f]));
  return [...aspirantes]
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }))
    .map((a) => {
      const k = a.convertido_a
        ? claveSujeto(a.convertido_a.subject_type, a.convertido_a.subject_id)
        : claveSujeto('aspirante', a.id);
      return {
        aspirante: a,
        fila: porKey.get(k) ?? porKey.get(claveSujeto('aspirante', a.id)) ?? null,
        admitido: a.decision === 'admitido',
        convertido: !!a.convertido_a,
      };
    });
}

/** Se pueden admitir (crear el deportista): decididos como admitidos y aún sin convertir. */
export function admitibles(lista: FilaAspirante[]): FilaAspirante[] {
  return lista.filter((x) => x.admitido && !x.convertido);
}

export const ETIQUETA_DECISION: Record<Aspirante['decision'], string> = {
  pendiente: 'Pendiente',
  admitido: 'Admitido',
  no_admitido: 'No admitido',
  lista_espera: 'Lista de espera',
};

// ---------------------------------------------------------------- Excel

export interface ColumnaExcel { header: string; key: string; width?: number }

export const ETIQUETA_ESTADO: Record<EstadoFila, string> = {
  borrador: 'Borrador', cerrado: 'Cerrado', anulado: 'Anulado', sin_empezar: 'Sin empezar',
};

/** Mismas columnas que la tabla del resumen. */
export function hojaExcel(filas: FilaResumen[], pruebas: Prueba[], conDecision?: Map<string, Aspirante>): {
  columns: ColumnaExcel[]; rows: Record<string, string | number | null>[];
} {
  const { tecnicas, saltos } = columnasResumen(pruebas);
  const columns: ColumnaExcel[] = [
    { header: 'Deportista', key: 'nombre', width: 30 },
    { header: 'Grupo', key: 'grupo', width: 18 },
    { header: 'Posición', key: 'posicion', width: 14 },
    { header: 'Categoría', key: 'categoria', width: 12 },
    ...tecnicas.map((p) => ({ header: `${p.nombre} %`, key: `t_${p.clave}`, width: 14 })),
    { header: 'Técnico %', key: 'pct_tecnico', width: 11 },
    { header: 'Técnico', key: 'calif_tecnico', width: 10 },
    { header: 'Físico %', key: 'pct_fisico', width: 11 },
    { header: 'Físico', key: 'calif_fisico', width: 10 },
    ...saltos.map((p) => ({ header: `${p.nombre} (cm)`, key: `s_${p.clave}`, width: 14 })),
    { header: 'Faltan', key: 'faltan', width: 30 },
    { header: 'Estado', key: 'estado', width: 12 },
    ...(conDecision ? [{ header: 'Decisión', key: 'decision', width: 16 }, { header: 'Categoría asignada', key: 'cat_asignada', width: 16 }] : []),
  ];
  const redondeo = (v: number | null) => (v === null || v === undefined ? null : Math.round(v * 1000) / 10);
  const rows = filas.map((f) => {
    const row: Record<string, string | number | null> = {
      nombre: f.nombre,
      grupo: f.teamName ?? '',
      posicion: f.posicion ?? '',
      categoria: f.categoria ?? '',
      pct_tecnico: redondeo(f.pctTecnico),
      calif_tecnico: f.califTecnico ? ETIQUETA_NIVEL[f.califTecnico] : '',
      pct_fisico: redondeo(f.pctFisico),
      calif_fisico: f.califFisico ? ETIQUETA_NIVEL[f.califFisico] : '',
      faltan: f.faltan.join(', '),
      estado: ETIQUETA_ESTADO[f.estado],
    };
    for (const p of tecnicas) {
      const c = f.celdas[p.clave];
      row[`t_${p.clave}`] = c?.noAplica ? 'N/A' : redondeo(c?.valor ?? null);
    }
    for (const p of saltos) {
      const v = f.celdas[p.clave]?.valor;
      row[`s_${p.clave}`] = v === null || v === undefined ? null : Math.round(v * 10) / 10;
    }
    if (conDecision) {
      const asp = conDecision.get(f.key);
      row.decision = asp ? ETIQUETA_DECISION[asp.decision] : '';
      row.cat_asignada = asp?.categoria_asignada ?? '';
    }
    return row;
  });
  return { columns, rows };
}

/** Texto corto de una celda técnica para la tarjeta del celular. */
export function textoCelda(c: CeldaPrueba | undefined): string {
  if (!c) return '—';
  if (c.noAplica) return 'N/A';
  return pct(c.valor);
}
