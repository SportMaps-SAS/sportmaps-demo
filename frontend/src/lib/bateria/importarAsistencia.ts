/**
 * Batería de pruebas — subir la planilla de ASISTENCIA por día (Excel) de una jornada.
 *
 * Las escuelas llevan la asistencia de la convocatoria en un Excel: una hoja por grupo,
 * una fila por deportista y una columna por sesión. Se lee cualquier hoja que tenga:
 *   · una fila de títulos con una columna «NOMBRE…» y, a su derecha, las sesiones
 *     (el día del mes: 4, 5, 6… o la fecha completa);
 *   · debajo, un deportista por fila con 1 / x / sí en las sesiones a las que fue.
 * Columnas como «total sesiones» o «% de asistencia» se ignoran (no son un día).
 *
 * Todo es PURO salvo leerExcelAsistencia(), que carga exceljs bajo demanda.
 * Se guarda con la RPC bateria_guardar_asistencia_dias (migración 20261229122337).
 */
import { nombresParecidos, normalizarNombrePersona } from '@/lib/nombreParecido';
import { fechaDeCelda, valorPlano } from './importarExcel';
import type { Evaluado, SubjectType } from './types';

export const MAX_SESIONES = 60;

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Una columna de sesión: el día del mes (falta saber mes y año) o la fecha completa. */
export type SesionLeida = { dia: number } | { fecha: string };

export interface HojaAsistencia {
  hoja: string;
  /** Mes escrito en el título de la hoja (1–12), si lo trae. */
  mes: number | null;
  sesiones: SesionLeida[];
  /** `noAplica`: celdas «N/A» — esa sesión no era para esa persona (no cuenta como falta). */
  filas: { nombre: string; marcas: boolean[]; noAplica?: boolean[] }[];
}

/** Valores planos de una hoja: filas × columnas (lo que entrega exceljs ya aplanado). */
export type Matriz = unknown[][];

const texto = (v: unknown): string => {
  const p = valorPlano(v);
  return p === null || p === undefined || p instanceof Date ? '' : String(p).trim();
};

/** ¿La celda marca «asistió»? 1, x, sí, ✓, true. Vacío, 0, no, «f» = no asistió. */
export function esMarca(v: unknown): boolean {
  const p = valorPlano(v);
  if (p === true) return true;
  if (typeof p === 'number') return p > 0;
  const t = normalizarNombrePersona(texto(p));
  return t === 'x' || t === 'si' || t === 's' || t === '1' || t === 'a' || t === 'asistio' || texto(p) === '✓' || texto(p) === '✔';
}

/** ¿La celda dice que esa sesión no era para esa persona? «N/A», «NA», «no aplica». */
export function esNoAplica(v: unknown): boolean {
  const t = texto(v).toLowerCase().replace(/[\s.]/g, '');
  return t === 'n/a' || t === 'na' || t === 'noaplica' || t === 'noaplicaba';
}

function sesionDeTitulo(v: unknown): SesionLeida | null {
  const p = valorPlano(v);
  if (p === null || p === undefined || p === '') return null;
  if (typeof p === 'number' && Number.isInteger(p) && p >= 1 && p <= 31) return { dia: p };
  if (typeof p === 'string' && /^\d{1,2}$/.test(p.trim())) {
    const d = Number(p.trim());
    return d >= 1 && d <= 31 ? { dia: d } : null;
  }
  if (p instanceof Date || typeof p === 'string') {
    const f = fechaDeCelda(p);
    return f && f !== 'invalido' ? { fecha: f } : null;
  }
  return null;
}

/** Lee UNA hoja. null si no parece una planilla de asistencia (sin «nombre» o sin sesiones). PURA. */
export function leerHojaAsistencia(hoja: string, m: Matriz): HojaAsistencia | null {
  let filaTitulos = -1;
  let colNombre = -1;
  for (let r = 0; r < Math.min(m.length, 20) && filaTitulos < 0; r += 1) {
    const c = (m[r] ?? []).findIndex((v) => normalizarNombrePersona(texto(v)).startsWith('nombre'));
    if (c >= 0) { filaTitulos = r; colNombre = c; }
  }
  if (filaTitulos < 0) return null;

  const cols: { col: number; sesion: SesionLeida }[] = [];
  const titulos = m[filaTitulos] ?? [];
  for (let c = colNombre + 1; c < titulos.length && cols.length < MAX_SESIONES; c += 1) {
    const s = sesionDeTitulo(titulos[c]);
    if (s) cols.push({ col: c, sesion: s });
    else if (texto(titulos[c]) && cols.length) break; // «total», «%»: se acabaron los días
  }
  if (!cols.length) return null;

  let mes: number | null = null;
  for (let r = 0; r <= filaTitulos && mes === null; r += 1) {
    for (const v of m[r] ?? []) {
      const i = MESES.indexOf(normalizarNombrePersona(texto(v)));
      if (i >= 0) { mes = i + 1; break; }
    }
  }

  const filas: HojaAsistencia['filas'] = [];
  for (let r = filaTitulos + 1; r < m.length; r += 1) {
    const nombre = texto((m[r] ?? [])[colNombre]).replace(/\s+/g, ' ');
    if (!nombre || /^\d+$/.test(nombre)) continue;
    const na = cols.map(({ col }) => esNoAplica((m[r] ?? [])[col]));
    filas.push({ nombre, marcas: cols.map(({ col }) => esMarca((m[r] ?? [])[col])), ...(na.some(Boolean) ? { noAplica: na } : {}) });
  }
  if (!filas.length) return null;
  return { hoja, mes, sesiones: cols.map((c) => c.sesion), filas };
}

/** Fechas (AAAA-MM-DD) de las sesiones de una hoja. Devuelve el texto del problema si alguna no existe. PURA. */
export function fechasDeHoja(h: HojaAsistencia, anio: number, mes: number): string[] | string {
  const out: string[] = [];
  for (const s of h.sesiones) {
    if ('fecha' in s) { out.push(s.fecha); continue; }
    const f = new Date(Date.UTC(anio, mes - 1, s.dia));
    if (f.getUTCMonth() !== mes - 1) return `En «${h.hoja}» hay una sesión el día ${s.dia}, que no existe en ${MESES[mes - 1]} de ${anio}.`;
    out.push(f.toISOString().slice(0, 10));
  }
  if (new Set(out).size !== out.length) return `En «${h.hoja}» hay dos columnas con la misma fecha.`;
  return out;
}

// ---------------------------------------------------------------- emparejar nombres

export type EstadoPareja = 'exacta' | 'parecida' | 'dos_posibles' | 'sin_coincidencia';

export interface Pareja {
  nombre: string;
  estado: EstadoPareja;
  /** Elegido (exacta/parecida) o null. */
  elegido: Evaluado | null;
  /** Para elegir a mano cuando hay dos posibles. */
  candidatos: Evaluado[];
}

const claveDe = (e: { subject_type: SubjectType | string; subject_id: string }) => `${e.subject_type}:${e.subject_id}`;

/** «juan perez» ⊂ «juan david perez gomez»: todas las palabras del corto están en el largo (mínimo 2). */
function contenido(a: string, b: string): boolean {
  const A = a.split(' ').filter(Boolean);
  const B = b.split(' ').filter(Boolean);
  const [corto, largo] = A.length <= B.length ? [A, new Set(B)] : [B, new Set(A)];
  return corto.length >= 2 && corto.every((p) => largo.has(p));
}

/**
 * Busca a cada persona de la planilla entre los evaluados de la jornada. PURA.
 * `conResultado`: claves `tipo:id` que ya tienen pruebas en la jornada. Cuando el mismo nombre
 * aparece dos veces (la misma persona con dos fichas), gana la que tiene pruebas: ahí va su informe.
 */
export function emparejarAsistencia(nombres: string[], evaluados: Evaluado[], conResultado: Set<string> = new Set()): Pareja[] {
  const normal = evaluados.map((e) => ({ e, n: normalizarNombrePersona(e.nombre) }));
  const desempatar = (cs: Evaluado[]): Evaluado[] => {
    if (cs.length < 2) return cs;
    const con = cs.filter((c) => conResultado.has(claveDe(c)));
    return con.length ? con : cs;
  };
  return nombres.map((nombre) => {
    const n = normalizarNombrePersona(nombre);
    const exactos = desempatar(normal.filter((x) => x.n === n).map((x) => x.e));
    if (exactos.length === 1) return { nombre, estado: 'exacta' as const, elegido: exactos[0], candidatos: exactos };
    if (exactos.length > 1) return { nombre, estado: 'dos_posibles' as const, elegido: null, candidatos: exactos };
    const parecidos = desempatar(normal.filter((x) => contenido(n, x.n) || nombresParecidos(nombre, x.e.nombre)).map((x) => x.e));
    if (parecidos.length === 1) return { nombre, estado: 'parecida' as const, elegido: parecidos[0], candidatos: parecidos };
    if (parecidos.length > 1) return { nombre, estado: 'dos_posibles' as const, elegido: null, candidatos: parecidos.slice(0, 6) };
    return { nombre, estado: 'sin_coincidencia' as const, elegido: null, candidatos: [] };
  });
}

// ---------------------------------------------------------------- armar lo que se guarda

export interface FilaAsistenciaDia { subject_type: SubjectType; subject_id: string; fecha: string; asistio: boolean; no_aplica?: boolean }

export interface PlanAsistencia {
  fechas: string[];
  filas: FilaAsistenciaDia[];
  /** Personas de la planilla que entran (emparejadas). */
  personas: number;
  /** La misma persona en dos hojas: sus marcas se unen. */
  repetidas: string[];
}

/**
 * De las hojas elegidas y las parejas confirmadas, lo que va a la RPC. PURA.
 * Las sesiones son la UNIÓN de las fechas de todas las hojas; quien no tiene marca en una
 * sesión no lleva fila (el informe lo cuenta como «no asistió»). Una celda «N/A» sí lleva fila,
 * con no_aplica: esa sesión no era para su grupo y el informe no la cuenta.
 */
export function armarPlan(
  hojas: { hoja: HojaAsistencia; fechas: string[] }[],
  elegidos: Map<string, Evaluado | null>,
): PlanAsistencia {
  const fechas = new Set<string>();
  const porPersona = new Map<string, { e: Evaluado; dias: Set<string>; na: Set<string> }>();
  const repetidas: string[] = [];
  for (const { hoja, fechas: fs } of hojas) {
    fs.forEach((f) => fechas.add(f));
    for (const fila of hoja.filas) {
      const e = elegidos.get(`${hoja.hoja}|${fila.nombre}`);
      if (!e) continue;
      const k = claveDe(e);
      if (porPersona.has(k)) repetidas.push(e.nombre);
      const p = porPersona.get(k) ?? { e, dias: new Set<string>(), na: new Set<string>() };
      fila.marcas.forEach((m, i) => { if (m) p.dias.add(fs[i]); });
      fila.noAplica?.forEach((m, i) => { if (m) p.na.add(fs[i]); });
      porPersona.set(k, p);
    }
  }
  const filas: FilaAsistenciaDia[] = [];
  for (const { e, dias, na } of porPersona.values()) {
    for (const fecha of [...dias].sort()) filas.push({ subject_type: e.subject_type, subject_id: e.subject_id, fecha, asistio: true });
    // Asistir gana sobre «no aplicaba» (la misma persona en dos hojas).
    for (const fecha of [...na].filter((f) => !dias.has(f)).sort()) {
      filas.push({ subject_type: e.subject_type, subject_id: e.subject_id, fecha, asistio: false, no_aplica: true });
    }
  }
  return { fechas: [...fechas].sort(), filas, personas: porPersona.size, repetidas: [...new Set(repetidas)] };
}

// ---------------------------------------------------------------- lectura del archivo (exceljs)

export class PlanillaInvalidaError extends Error {
  constructor(mensaje: string) { super(mensaje); this.name = 'PlanillaInvalidaError'; }
}

/** Lee el archivo EN EL NAVEGADOR y devuelve las hojas que parecen planilla de asistencia. */
export async function leerExcelAsistencia(file: File | ArrayBuffer): Promise<HojaAsistencia[]> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const buf = typeof (file as File).arrayBuffer === 'function' ? await (file as File).arrayBuffer() : (file as ArrayBuffer);
  try {
    await wb.xlsx.load(buf);
  } catch {
    throw new PlanillaInvalidaError('No se pudo abrir el archivo como Excel (.xlsx).');
  }
  const hojas: HojaAsistencia[] = [];
  for (const ws of wb.worksheets) {
    const m: Matriz = [];
    const filas = Math.min(ws.rowCount, 400);
    const cols = Math.min(ws.columnCount, 80);
    for (let r = 1; r <= filas; r += 1) {
      const fila: unknown[] = [];
      for (let c = 1; c <= cols; c += 1) fila.push(valorPlano(ws.getCell(r, c).value));
      m.push(fila);
    }
    const leida = leerHojaAsistencia(ws.name, m);
    if (leida) hojas.push(leida);
  }
  if (!hojas.length) {
    throw new PlanillaInvalidaError('No encontramos una planilla de asistencia: hace falta una fila de títulos con «NOMBRE» y los días de las sesiones a su derecha.');
  }
  return hojas;
}
