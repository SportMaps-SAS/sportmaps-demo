/**
 * Batería de pruebas — configuración por el club (F5, spec docs/specs/bateria-de-pruebas.md §4.1–4.5, §10 F5).
 *
 * Wrappers de las RPC de configuración y reglas puras para validar ANTES de enviar:
 *  - bateria_guardar_definicion / bateria_habilitar: contrato de
 *    docs/specs/_borradores/migracion_f5_f6_contrato.sql (se aplican en la base aparte).
 *  - bateria_guardar_ajustes / bateria_cargar_baremo / bateria_cargar_categorias /
 *    bateria_set_metodologo / bateria_abrir_jornada / bateria_cerrar_jornada: vivas
 *    (migración 20261203154948). Las tres últimas ya están en api.ts y se reúsan.
 *
 * Nada se escribe directo a las tablas: lecturas con la RLS de quien consulta y
 * escrituras solo por RPC. La base valida todo de nuevo ADENTRO; aquí solo se evita
 * mandar algo que se sabe que va a fallar y se explica en palabras simples.
 */
import { supabase } from '@/integrations/supabase/client';
import * as api from './api';
import type { Baremo, Bateria, CampoPrueba, GrupoPrueba, Prueba, ReglasPrueba, Sexo, TipoCalculo } from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

function lanzar(error: { message?: string } | null): void {
  if (error) throw new Error(error.message || 'error_desconocido');
}

// ---------------------------------------------------------------- contrato

/** Una prueba tal como la recibe bateria_guardar_definicion. */
export interface PruebaPayload {
  clave: string;
  nombre: string;
  grupo: GrupoPrueba;
  calculo: TipoCalculo;
  campos: CampoPrueba[];
  reglas?: ReglasPrueba;
  total?: number | null;
  unidad: Prueba['unidad'];
  aplica_a?: string[] | null;
  por_posicion?: Record<string, string>;
  instructivo?: string | null;
  montaje_url?: string | null;
  orden?: number;
  activo?: boolean;
}

export interface DefinicionPayload {
  id?: string;
  nombre: string;
  sport_key: string;
  estado?: Bateria['estado'];
  corte_alto?: number;
  corte_bajo?: number;
  formula_fisico?: Bateria['formula_fisico'];
  visible_familia?: boolean;
  pruebas: PruebaPayload[];
}

export interface RespuestaDefinicion {
  id: string;
  version: number;
  estado: Bateria['estado'];
  version_subio: boolean;
}

export interface FilaBaremo {
  prueba_clave: string;
  sexo: Sexo;
  edad_min: number;
  edad_max: number;
  medio_min: number;
  medio_max: number;
  fuente: string;
  ajustado_por_sportmaps?: boolean;
  nota?: string | null;
}

export interface FilaCategoria {
  nombre: string;
  anio_desde: number | null;
  anio_hasta: number | null;
  fuente?: string | null;
}

export interface Categoria extends FilaCategoria {
  id: string;
  school_id: string;
  sport_key: string;
  temporada: number;
  orden: number;
}

export interface StaffBateria {
  id: string;
  full_name: string;
  email: string;
  status: string;
  es_metodologo: boolean;
  specialty: string | null;
}

export interface OpcionSimple {
  id: string;
  nombre: string;
}

export const CALCULOS: TipoCalculo[] = ['aciertos', 'calidad_ponderada', 'repeticiones', 'mejor_intento', 'medida', 'diferencia'];
export const GRUPOS: GrupoPrueba[] = ['tecnica', 'fisica', 'medida'];
export const UNIDADES: Prueba['unidad'][] = ['%', 'rep', 'cm', 's', 'kg', 'm'];
export const CLAVE_REGEX = /^[a-z][a-z0-9_]{1,40}$/;
export const SPORT_REGEX = /^[a-z][a-z0-9_]{1,30}$/;
export const MAX_CAMPOS = 12;
export const MAX_PRUEBAS = 40;

/** Los cálculos que reparten aciertos sobre un total de intentos (CHECK bateria_pruebas_total_por_calculo_check). */
export function exigeTotal(calculo: TipoCalculo): boolean {
  return calculo === 'aciertos' || calculo === 'calidad_ponderada';
}

// ---------------------------------------------------------------- escrituras (RPC)

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  lanzar(error);
  return data as T;
}

/** Quita lo vacío para que la base compare igual lo que no cambió (y no suba la versión por nada). */
export function limpiarPrueba(p: PruebaPayload): PruebaPayload {
  const campos = p.campos.map((c) => {
    const out: CampoPrueba = { clave: c.clave.trim() };
    if (c.etiqueta !== undefined && c.etiqueta !== null && String(c.etiqueta).trim() !== '') out.etiqueta = String(c.etiqueta).trim();
    if (typeof c.min === 'number' && Number.isFinite(c.min)) out.min = c.min;
    if (typeof c.max === 'number' && Number.isFinite(c.max)) out.max = c.max;
    if (typeof c.peso === 'number' && Number.isFinite(c.peso)) out.peso = c.peso;
    if (c.grupo !== undefined && c.grupo !== null && String(c.grupo).trim() !== '') out.grupo = String(c.grupo).trim();
    return out;
  });
  const reglas: ReglasPrueba = {};
  if (p.reglas?.ref) reglas.ref = p.reglas.ref;
  if (p.reglas?.grupos && Object.keys(p.reglas.grupos).length) reglas.grupos = p.reglas.grupos;
  return {
    clave: p.clave.trim(),
    nombre: p.nombre.trim(),
    grupo: p.grupo,
    calculo: p.calculo,
    campos,
    reglas,
    total: exigeTotal(p.calculo) ? (p.total ?? null) : null,
    unidad: p.unidad,
    aplica_a: p.aplica_a && p.aplica_a.length ? p.aplica_a : null,
    por_posicion: p.por_posicion ?? {},
    instructivo: p.instructivo?.trim() ? p.instructivo.trim() : null,
    montaje_url: p.montaje_url?.trim() ? p.montaje_url.trim() : null,
    orden: p.orden,
    activo: p.activo ?? true,
  };
}

/** Crea o edita una batería y sus pruebas en UNA transacción (admin). Las pruebas que no vienen se apagan. */
export function guardarDefinicion(schoolId: string, payload: DefinicionPayload): Promise<RespuestaDefinicion> {
  return rpc('bateria_guardar_definicion', {
    p_school_id: schoolId,
    p_payload: { ...payload, pruebas: payload.pruebas.map(limpiarPrueba) },
  });
}

/** Enciende o apaga el módulo en la escuela (admin; incluido en todos los planes, D11). */
export function habilitar(schoolId: string, valor: boolean): Promise<void> {
  return rpc('bateria_habilitar', { p_school_id: schoolId, p_valor: valor });
}

export function guardarAjustes(bateriaId: string, datos: {
  corte_alto?: number; corte_bajo?: number; formula_fisico?: Bateria['formula_fisico']; visible_familia?: boolean;
}): Promise<void> {
  return rpc('bateria_guardar_ajustes', { p_bateria_id: bateriaId, p_datos: datos });
}

/** Reemplazo COMPLETO del baremo de la batería (lo que no venga se borra). */
export function cargarBaremo(bateriaId: string, filas: FilaBaremo[]): Promise<number> {
  return rpc('bateria_cargar_baremo', { p_bateria_id: bateriaId, p_filas: filas });
}

/** Reemplazo completo de las categorías de UNA temporada. */
export function cargarCategorias(schoolId: string, sportKey: string, temporada: number, filas: FilaCategoria[]): Promise<number> {
  return rpc('bateria_cargar_categorias', {
    p_school_id: schoolId, p_sport: sportKey, p_temporada: temporada,
    p_filas: filas.map((f) => ({
      nombre: f.nombre.trim(), anio_desde: f.anio_desde, anio_hasta: f.anio_hasta, fuente: f.fuente?.trim() || null,
    })),
  });
}

export const setMetodologo = api.setMetodologo;
export const abrirJornada = api.abrirJornada;
export const cerrarJornada = api.cerrarJornada;

// ---------------------------------------------------------------- lecturas

/** Todas las baterías de la escuela (activas primero). */
export async function listarBaterias(schoolId: string): Promise<Bateria[]> {
  const { data, error } = await db
    .from('bateria_definiciones')
    .select('*')
    .eq('school_id', schoolId)
    .order('created_at', { ascending: false });
  lanzar(error);
  const peso = { activa: 0, borrador: 1, archivada: 2 } as const;
  return ((data ?? []) as Bateria[]).sort((a, b) => peso[a.estado] - peso[b.estado]);
}

/** Pruebas de una batería, también las apagadas (para poder volver a encenderlas). */
export async function listarTodasLasPruebas(bateriaId: string): Promise<Prueba[]> {
  const { data, error } = await db.from('bateria_pruebas').select('*').eq('bateria_id', bateriaId).order('orden');
  lanzar(error);
  return (data ?? []) as Prueba[];
}

/** ¿La batería ya tiene resultados? (entonces cambiar pruebas crea versión nueva). */
export async function tieneResultados(bateriaId: string): Promise<boolean> {
  const { data: jornadas, error } = await db.from('bateria_jornadas').select('id').eq('bateria_id', bateriaId).limit(200);
  lanzar(error);
  const ids = ((jornadas ?? []) as Array<{ id: string }>).map((j) => j.id);
  if (!ids.length) return false;
  const { count, error: e2 } = await db
    .from('bateria_resultados')
    .select('id', { count: 'exact', head: true })
    .in('jornada_id', ids);
  lanzar(e2);
  return (count ?? 0) > 0;
}

export async function leerHabilitada(schoolId: string): Promise<boolean | null> {
  const { data, error } = await db.from('school_settings').select('bateria_enabled').eq('school_id', schoolId).maybeSingle();
  if (error || !data) return null;
  return typeof data.bateria_enabled === 'boolean' ? data.bateria_enabled : null;
}

export async function listarCategorias(schoolId: string, sportKey: string): Promise<Categoria[]> {
  const { data, error } = await db
    .from('categorias_temporada')
    .select('*')
    .eq('school_id', schoolId)
    .eq('sport_key', sportKey)
    .order('temporada', { ascending: false })
    .order('orden');
  lanzar(error);
  return (data ?? []) as Categoria[];
}

/** Staff de la escuela (la RLS de school_staff deja leer al admin de esa escuela). */
export async function listarStaff(schoolId: string): Promise<StaffBateria[]> {
  const { data, error } = await db
    .from('school_staff')
    .select('id, full_name, email, status, es_metodologo, specialty')
    .eq('school_id', schoolId)
    .order('full_name');
  lanzar(error);
  return (data ?? []) as StaffBateria[];
}

export async function listarSedes(schoolId: string): Promise<OpcionSimple[]> {
  const { data, error } = await db.from('school_branches').select('id, name').eq('school_id', schoolId).order('name');
  lanzar(error);
  return ((data ?? []) as Array<{ id: string; name: string }>).map((b) => ({ id: b.id, nombre: b.name }));
}

export async function listarGrupos(schoolId: string): Promise<Array<OpcionSimple & { branch_id: string | null }>> {
  const { data, error } = await db.from('teams').select('id, name, branch_id').eq('school_id', schoolId).order('name');
  lanzar(error);
  return ((data ?? []) as Array<{ id: string; name: string; branch_id: string | null }>)
    .map((t) => ({ id: t.id, nombre: t.name, branch_id: t.branch_id }));
}

/** Convocatorias del bot (para atar la jornada a su oferta). */
export async function listarOfertasConvocatoria(schoolId: string): Promise<OpcionSimple[]> {
  const { data, error } = await db
    .from('bot_ofertas')
    .select('id, titulo')
    .eq('school_id', schoolId)
    .eq('tipo', 'convocatoria')
    .order('created_at', { ascending: false });
  lanzar(error);
  return ((data ?? []) as Array<{ id: string; titulo: string }>).map((o) => ({ id: o.id, nombre: o.titulo }));
}

// ---------------------------------------------------------------- validaciones (espejo de los CHECK)

/**
 * Valida una prueba con las mismas reglas que los CHECK de bateria_pruebas. Devuelve
 * los problemas en palabras simples (lista vacía = está bien).
 */
export function validarPrueba(p: PruebaPayload): string[] {
  const errores: string[] = [];
  if (!CLAVE_REGEX.test(p.clave ?? '')) {
    errores.push('La clave va en minúsculas, sin tildes ni espacios (letras, números y _), empieza por letra y tiene de 2 a 41 caracteres.');
  }
  const nombre = (p.nombre ?? '').trim();
  if (nombre.length < 1 || nombre.length > 80) errores.push('El nombre de la prueba va de 1 a 80 caracteres.');
  if (!GRUPOS.includes(p.grupo)) errores.push('Elige si la prueba es técnica, física o una medida.');
  if (!CALCULOS.includes(p.calculo)) errores.push('Elige el tipo de cálculo.');
  if (!UNIDADES.includes(p.unidad)) errores.push('Elige la unidad.');

  const campos = Array.isArray(p.campos) ? p.campos : [];
  if (campos.length < 1) errores.push('La prueba necesita al menos un dato para anotar.');
  if (campos.length > MAX_CAMPOS) errores.push(`Máximo ${MAX_CAMPOS} datos por prueba.`);
  const vistas = new Set<string>();
  for (const c of campos) {
    const clave = (c.clave ?? '').trim();
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(clave)) {
      errores.push(`El dato «${c.etiqueta || clave || 'sin clave'}» necesita una clave en minúsculas, sin espacios.`);
    } else if (vistas.has(clave)) {
      errores.push(`La clave de dato «${clave}» está repetida.`);
    }
    vistas.add(clave);
    if ([c.min, c.max].some((v) => v !== undefined && v !== null && (typeof v !== 'number' || !Number.isFinite(v)))) {
      errores.push(`En «${c.etiqueta || clave}», el mínimo y el máximo tienen que ser números.`);
    }
    if (typeof c.min === 'number' && typeof c.max === 'number' && c.min > c.max) {
      errores.push(`En «${c.etiqueta || clave}», el mínimo pasa del máximo.`);
    }
    if (c.peso !== undefined && (typeof c.peso !== 'number' || !Number.isFinite(c.peso) || c.peso < 0)) {
      errores.push(`En «${c.etiqueta || clave}», el peso tiene que ser un número de 0 en adelante.`);
    }
  }

  if (exigeTotal(p.calculo)) {
    if (typeof p.total !== 'number' || !Number.isFinite(p.total) || p.total <= 0) {
      errores.push('Este cálculo necesita el total de intentos (por ejemplo, 20 balones).');
    }
  } else if (p.total !== null && p.total !== undefined) {
    errores.push('Solo «aciertos» y «calidad ponderada» llevan total de intentos: déjalo vacío.');
  }

  const ref = p.reglas?.ref;
  if (p.calculo === 'diferencia' && !ref) errores.push('«Diferencia» necesita la prueba contra la que se resta (por ejemplo, el alcance).');
  if (ref && ref === p.clave) errores.push('Una prueba no se puede restar contra sí misma.');
  if ((p.instructivo ?? '').length > 4000) errores.push('El instructivo va hasta 4.000 caracteres.');
  if ((p.montaje_url ?? '').length > 500) errores.push('El enlace del dibujo del montaje es muy largo.');
  for (const [g, max] of Object.entries(p.reglas?.grupos ?? {})) {
    if (!campos.some((c) => c.grupo === g)) errores.push(`La zona «${g}» no tiene datos asignados.`);
    if (typeof max !== 'number' || max <= 0) errores.push(`La zona «${g}» necesita su número de intentos.`);
  }
  return errores;
}

/** Valida la batería completa antes de guardarla. */
export function validarDefinicion(d: DefinicionPayload): string[] {
  const errores: string[] = [];
  const nombre = (d.nombre ?? '').trim();
  if (nombre.length < 3 || nombre.length > 120) errores.push('El nombre de la batería va de 3 a 120 caracteres.');
  if (!SPORT_REGEX.test(d.sport_key ?? '')) errores.push('Elige el deporte.');
  if (d.corte_alto !== undefined || d.corte_bajo !== undefined) {
    errores.push(...validarCortes(d.corte_alto ?? 0.75, d.corte_bajo ?? 0.5));
  }
  if (!d.pruebas.length || d.pruebas.length > MAX_PRUEBAS) errores.push(`La batería lleva entre 1 y ${MAX_PRUEBAS} pruebas.`);
  const claves = new Set<string>();
  for (const p of d.pruebas) {
    if (claves.has(p.clave)) errores.push(`La clave «${p.clave}» está repetida en dos pruebas.`);
    claves.add(p.clave);
  }
  for (const p of d.pruebas) {
    for (const e of validarPrueba(p)) errores.push(`${p.nombre || p.clave}: ${e}`);
    if (p.reglas?.ref && p.reglas.ref !== p.clave && !claves.has(p.reglas.ref)) {
      errores.push(`${p.nombre || p.clave}: se resta contra «${p.reglas.ref}», que no está en la batería.`);
    }
  }
  return errores;
}

/** Cortes como fracción 0–1 (CHECK bateria_definiciones_cortes_check). */
export function validarCortes(alto: number, bajo: number): string[] {
  if (!Number.isFinite(alto) || !Number.isFinite(bajo)) return ['Los cortes tienen que ser números.'];
  if (!(bajo > 0 && bajo < alto && alto <= 1)) return ['El corte de BAJO tiene que ser mayor que 0 y menor que el de ALTO, y ALTO máximo 100 %.'];
  return [];
}

/** Solapes de edades por prueba y sexo (lo mismo que rechaza bateria_cargar_baremo). */
export function solapesBaremo(filas: FilaBaremo[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < filas.length; i += 1) {
    for (let j = i + 1; j < filas.length; j += 1) {
      const a = filas[i];
      const b = filas[j];
      if (a.prueba_clave === b.prueba_clave && a.sexo === b.sexo && a.edad_min <= b.edad_max && b.edad_min <= a.edad_max) {
        out.push(`${a.prueba_clave} (${a.sexo === 'M' ? 'hombres' : 'mujeres'}): ${a.edad_min}–${a.edad_max} se cruza con ${b.edad_min}–${b.edad_max} años.`);
      }
    }
  }
  return out;
}

/** Solapes de años de una temporada (como bateria_cargar_categorias: vacío = sin límite). */
export function solapesCategorias(filas: FilaCategoria[]): string[] {
  const out: string[] = [];
  const desde = (f: FilaCategoria) => f.anio_desde ?? -1;
  const hasta = (f: FilaCategoria) => f.anio_hasta ?? 9999;
  for (let i = 0; i < filas.length; i += 1) {
    for (let j = i + 1; j < filas.length; j += 1) {
      const a = filas[i];
      const b = filas[j];
      if (desde(a) <= hasta(b) && desde(b) <= hasta(a)) {
        out.push(`«${a.nombre || 'sin nombre'}» y «${b.nombre || 'sin nombre'}» comparten años de nacimiento.`);
      }
    }
  }
  return out;
}

/** Reglas de cada fila de categoría (CHECK de categorias_temporada). */
export function validarCategorias(filas: FilaCategoria[]): string[] {
  const errores: string[] = [];
  if (filas.length > 30) errores.push('Máximo 30 categorías por temporada.');
  const nombres = new Set<string>();
  filas.forEach((f, i) => {
    const n = f.nombre.trim();
    const fila = `Fila ${i + 1}`;
    if (n.length < 1 || n.length > 40) errores.push(`${fila}: el nombre va de 1 a 40 caracteres.`);
    if (nombres.has(n.toLowerCase())) errores.push(`${fila}: «${n}» está repetida.`);
    nombres.add(n.toLowerCase());
    if (f.anio_desde === null && f.anio_hasta === null) errores.push(`${fila}: pon al menos un año (desde o hasta).`);
    for (const a of [f.anio_desde, f.anio_hasta]) {
      if (a !== null && (!Number.isInteger(a) || a < 1900 || a > 2100)) errores.push(`${fila}: el año ${a} no es válido.`);
    }
    if (f.anio_desde !== null && f.anio_hasta !== null && f.anio_desde > f.anio_hasta) {
      errores.push(`${fila}: «desde» va antes que «hasta».`);
    }
  });
  return [...errores, ...solapesCategorias(filas)];
}

// ---------------------------------------------------------------- pegar el baremo desde Excel

export interface BaremoPegado {
  filas: FilaBaremo[];
  errores: string[];
  /** Claves de prueba que se leyeron, en el orden de las columnas. */
  pruebas: string[];
}

function normalizar(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function numeroCelda(s: string | undefined): number | null | 'invalido' {
  const t = (s ?? '').trim().replace(/\s/g, '');
  if (t === '' || t === '-' || t === '—') return null;
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) ? n : 'invalido';
}

/**
 * Convierte lo pegado desde Excel en filas de baremo. Formato (separador TAB):
 *
 *   Edad desde | H mín | H máx | M mín | M máx   [| H mín | H máx | M mín | M máx …]
 *
 * Un bloque de 4 columnas por prueba, en el orden de `opciones.pruebas`. Si la
 * primera fila (o las primeras) son encabezados con el nombre o la clave de la
 * prueba encima de su bloque, se usan esos nombres en vez del orden. H = hombres
 * (sexo 'M'), M = mujeres (sexo 'F'). Cada «edad desde» va hasta la siguiente − 1 y
 * la última hasta 99. Celdas vacías = sin baremo (no es fila).
 */
export function parsearBaremoPegado(
  texto: string,
  opciones: { pruebas: Array<{ clave: string; nombre?: string }>; fuente: string },
): BaremoPegado {
  const errores: string[] = [];
  const fuente = opciones.fuente.trim();
  if (fuente.length < 3) errores.push('Escribe la fuente del baremo (de dónde salen los rangos), mínimo 3 letras.');
  const lineas = texto.replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '');
  const celdas = lineas.map((l) => l.split('\t'));

  const esDato = (c: string[]) => /^\s*\d+\s*\+?\s*(años)?\s*$/i.test(c[0] ?? '');
  const encabezados: string[][] = [];
  const datos: string[][] = [];
  for (const c of celdas) (esDato(c) ? datos : encabezados).push(c);
  if (!datos.length) {
    return { filas: [], pruebas: [], errores: [...errores, 'No encontramos filas con la edad en la primera columna.'] };
  }

  const anchoMax = Math.max(...datos.map((d) => d.length));
  const bloques = Math.max(1, Math.ceil((anchoMax - 1) / 4));

  // ¿Los encabezados nombran las pruebas encima de cada bloque?
  const porNombre = new Map<string, string>();
  for (const p of opciones.pruebas) {
    porNombre.set(normalizar(p.clave), p.clave);
    if (p.nombre) porNombre.set(normalizar(p.nombre), p.clave);
  }
  const deEncabezado: Array<string | null> = Array.from({ length: bloques }, () => null);
  for (const h of encabezados) {
    for (let b = 0; b < bloques; b += 1) {
      for (let k = 1 + b * 4; k < 1 + (b + 1) * 4; k += 1) {
        const n = normalizar(h[k] ?? '');
        if (n && porNombre.has(n) && !deEncabezado[b]) deEncabezado[b] = porNombre.get(n)!;
      }
    }
  }
  const usarEncabezado = deEncabezado.some(Boolean);
  const pruebas: string[] = [];
  for (let b = 0; b < bloques; b += 1) {
    const clave = usarEncabezado ? deEncabezado[b] : opciones.pruebas[b]?.clave ?? null;
    if (!clave) {
      errores.push(`El bloque de columnas ${b + 1} no tiene prueba: ${usarEncabezado ? 'su encabezado no coincide con ninguna prueba' : 'elige más pruebas o pega menos columnas'}.`);
    }
    pruebas.push(clave ?? '');
  }
  if (new Set(pruebas.filter(Boolean)).size !== pruebas.filter(Boolean).length) {
    errores.push('Hay dos bloques de columnas con la misma prueba.');
  }

  // Edades: crecientes, entre 3 y 99.
  const edades = datos.map((d) => parseInt((d[0] ?? '').replace(/\D/g, ''), 10));
  edades.forEach((e, i) => {
    if (!Number.isInteger(e) || e < 3 || e > 99) errores.push(`Fila ${i + 1}: la edad «${datos[i][0]}» tiene que estar entre 3 y 99.`);
    if (i > 0 && e <= edades[i - 1]) errores.push(`Fila ${i + 1}: las edades tienen que ir de menor a mayor, sin repetirse (${edades[i - 1]} → ${e}).`);
  });

  const filas: FilaBaremo[] = [];
  datos.forEach((d, i) => {
    const edadMin = edades[i];
    const edadMax = i + 1 < edades.length ? edades[i + 1] - 1 : 99;
    for (let b = 0; b < bloques; b += 1) {
      const clave = pruebas[b];
      if (!clave) continue;
      const pares: Array<[Sexo, number, number, string]> = [
        ['M', 1 + b * 4, 2 + b * 4, 'hombres'],
        ['F', 3 + b * 4, 4 + b * 4, 'mujeres'],
      ];
      for (const [sexo, iMin, iMax, quien] of pares) {
        const min = numeroCelda(d[iMin]);
        const max = numeroCelda(d[iMax]);
        const donde = `Edad ${d[0].trim()}, ${clave}, ${quien}`;
        if (min === 'invalido' || max === 'invalido') { errores.push(`${donde}: hay una celda que no es número.`); continue; }
        if (min === null && max === null) continue;
        if (min === null || max === null) { errores.push(`${donde}: falta el mínimo o el máximo.`); continue; }
        if (min > max) { errores.push(`${donde}: el mínimo (${min}) pasa del máximo (${max}).`); continue; }
        filas.push({ prueba_clave: clave, sexo, edad_min: edadMin, edad_max: edadMax, medio_min: min, medio_max: max, fuente });
      }
    }
  });
  if (!filas.length && !errores.length) errores.push('Todas las celdas están vacías: no hay rangos para guardar.');
  return { filas, errores, pruebas: pruebas.filter(Boolean) };
}

/**
 * Junta lo pegado con el baremo que ya hay: las pruebas pegadas se REEMPLAZAN
 * completas y las demás quedan igual (bateria_cargar_baremo reemplaza todo el baremo).
 */
export function combinarBaremo(actual: Baremo[], pegado: FilaBaremo[], pruebasPegadas: string[]): FilaBaremo[] {
  const reemplazadas = new Set(pruebasPegadas);
  const quedan: FilaBaremo[] = actual
    .filter((b) => !reemplazadas.has(b.prueba_clave))
    .map((b) => ({
      prueba_clave: b.prueba_clave, sexo: b.sexo, edad_min: b.edad_min, edad_max: b.edad_max,
      medio_min: Number(b.medio_min), medio_max: Number(b.medio_max), fuente: b.fuente,
      ajustado_por_sportmaps: b.ajustado_por_sportmaps, nota: b.nota,
    }));
  return [...quedan, ...pegado];
}

// ---------------------------------------------------------------- errores

const MENSAJES_CONFIG: Array<[string, string]> = [
  ['clave_repetida', 'Hay dos pruebas con la misma clave. Cambia una.'],
  ['payload_invalido', 'Los datos de la batería no llegaron bien. Recarga e inténtalo de nuevo.'],
  ['pruebas_requeridas', 'La batería necesita entre 1 y 40 pruebas.'],
  ['estado_invalido', 'Ese estado de batería no existe.'],
  ['bateria_no_existe', 'Esa batería ya no existe o es de otra escuela.'],
  ['bateria_no_activa', 'Primero activa la batería: las jornadas se abren sobre la batería activa.'],
  ['baremo_edades_solapadas', 'Hay edades que se cruzan en el baremo de una misma prueba y sexo.'],
  ['baremo_prueba_o_sexo_invalido', 'El baremo trae una prueba que no está en la batería o un sexo que no es H ni M.'],
  ['categorias_solapadas', 'Hay categorías que comparten años de nacimiento.'],
  ['filas_invalidas', 'La tabla tiene demasiadas filas o no llegó bien.'],
  ['escuela_sin_ajustes', 'La escuela todavía no tiene ajustes creados. Escríbenos y lo resolvemos.'],
  ['staff_no_existe', 'Esa persona ya no está en el equipo de la escuela.'],
  ['equipo_de_otra_escuela', 'Uno de los grupos no es de esta escuela.'],
  ['oferta_de_otra_escuela', 'Esa convocatoria no es de esta escuela.'],
  ['sede_de_otra_escuela', 'Esa sede no es de esta escuela.'],
  ['bateria_definiciones_activa_uq', 'Ya hay otra batería activa para ese deporte. Archívala primero.'],
  ['bateria_definiciones_cortes_check', 'Los cortes no son válidos: BAJO tiene que ser menor que ALTO.'],
  ['bateria_pruebas_total_por_calculo_check', 'Solo «aciertos» y «calidad ponderada» llevan total de intentos, y lo necesitan.'],
  ['bateria_pruebas_ref_check', '«Diferencia» necesita la prueba contra la que se resta.'],
  ['bateria_definiciones_nombre_check', 'El nombre de la batería va de 3 a 120 caracteres.'],
  ['auth_required', 'Tu sesión venció. Vuelve a entrar.'],
  ['could not find the function', 'Esta opción todavía no está disponible en tu escuela. Inténtalo más tarde.'],
  ['pgrst202', 'Esta opción todavía no está disponible en tu escuela. Inténtalo más tarde.'],
];

/** mensajeDeError de api.ts más los errores de la configuración. */
export function mensajeDeError(e: unknown): string {
  const texto = e instanceof Error ? e.message : String(e ?? '');
  const bajo = texto.toLowerCase();
  for (const [clave, mensaje] of MENSAJES_CONFIG) if (bajo.includes(clave)) return mensaje;
  if (/failed to fetch|network/i.test(texto)) return 'Sin conexión. Revisa tu internet e inténtalo de nuevo.';
  return api.mensajeDeError(e);
}
