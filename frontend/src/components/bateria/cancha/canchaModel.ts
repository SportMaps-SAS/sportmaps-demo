/**
 * Cancha de la batería — modelo PURO (sin React ni red). Es lo que más se prueba
 * (cancha.test.ts): progreso «x de y», qué filas aplican por posición, contadores,
 * números escritos a mano, chips de observación y el texto del resultado al instante.
 *
 * El cálculo es el de calculo.ts (espejo de la base). Aquí solo se arma lo que
 * la pantalla muestra; lo que se guarda lo recalcula siempre la base.
 */
import {
  calcularResultado, edadA, ETIQUETA_NIVEL, pct, validarValores,
} from '@/lib/bateria/calculo';
import type {
  Baremo, Bateria, Calificacion, Evaluado, FilaLote, GrupoPrueba, Medicion, Nivel, Posicion, Prueba, Resultado, Sexo,
  SubjectType, Valores,
} from '@/lib/bateria/types';
import { normalizeText } from '@/lib/normalizeText';

// ---------------------------------------------------------------- identidad

export const claveSujeto = (subjectType: SubjectType, subjectId: string) => `${subjectType}:${subjectId}`;
export const claveDe = (e: Pick<Evaluado, 'subject_type' | 'subject_id'>) => claveSujeto(e.subject_type, e.subject_id);

export const iniciales = (nombre: string) =>
  nombre.trim().split(/\s+/).slice(0, 2).map((p) => p.charAt(0).toUpperCase()).join('') || '?';

/** Hoy en Bogotá (YYYY-MM-DD), la misma fecha que usa la base para la prueba. */
export function hoyBogota(ahora: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora);
  } catch {
    return ahora.toISOString().slice(0, 10);
  }
}

// ---------------------------------------------------------------- pruebas

export const TITULO_GRUPO: Record<GrupoPrueba, string> = {
  tecnica: 'Técnicas',
  fisica: 'Físicas',
  medida: 'Medidas y saltos',
};

const ORDEN_GRUPO: GrupoPrueba[] = ['tecnica', 'fisica', 'medida'];

export function agruparPruebas(pruebas: Prueba[]): { grupo: GrupoPrueba; titulo: string; pruebas: Prueba[] }[] {
  return ORDEN_GRUPO
    .map((g) => ({
      grupo: g,
      titulo: TITULO_GRUPO[g],
      pruebas: pruebas.filter((p) => p.grupo === g && p.activo !== false).sort((a, b) => a.orden - b.orden),
    }))
    .filter((g) => g.pruebas.length > 0);
}

/** Contadores − / + para las técnicas (balones); número escrito para físicas y medidas. */
export const usaContadores = (p: Prueba) => p.grupo === 'tecnica';

// ---------------------------------------------------------------- estado de una persona

/** Lo que se sabe de una persona en la cancha (del resultado si ya existe; si no, de su ficha). */
export interface DatosPersona {
  posicionKey: string | null;
  sexo: Sexo | null;
  edad: number | null;
}

export type Aplicabilidad = 'aplica' | 'no_aplica' | 'falta_posicion';

export function aplicabilidad(prueba: Prueba, posicionKey: string | null): Aplicabilidad {
  if (!prueba.aplica_a) return 'aplica';
  if (!posicionKey) return 'falta_posicion';
  return prueba.aplica_a.includes(posicionKey) ? 'aplica' : 'no_aplica';
}

/**
 * Posición que el grupo toma solo cuando la persona no tiene otra («No aplica» en los
 * más chicos). La misma regla que _bateria_posicion_auto en la base.
 */
export function posicionAutomatica(posiciones: Posicion[], teamId: string | null | undefined): string | null {
  if (!teamId) return null;
  return posiciones.find((p) => p.auto_team_ids?.includes(teamId))?.position_key ?? null;
}

/**
 * Posiciones que se ofrecen para elegir. Una posición automática de ciertos grupos solo
 * se ofrece a esos grupos y a quien no tiene grupo (aspirantes).
 */
export function posicionesElegibles(posiciones: Posicion[], teamId: string | null | undefined): Posicion[] {
  return posiciones.filter((p) => !p.auto_team_ids?.length || !teamId || p.auto_team_ids.includes(teamId));
}

/** ¿Hay al menos un número anotado? (sin números = prueba vacía, nunca 0 %). */
export function tieneDato(valores: Valores | null | undefined): boolean {
  return !!valores && Object.values(valores).some((v) => typeof v === 'number' && Number.isFinite(v));
}

/** «23 de 41 anotados»: el total excluye a quien no hace la prueba por su posición. */
export function progresoPrueba(
  prueba: Prueba,
  evaluados: Pick<Evaluado, 'subject_type' | 'subject_id'>[],
  datos: Record<string, DatosPersona | undefined>,
  capturas: Record<string, Record<string, CapturaFila | undefined> | undefined>,
): { anotados: number; total: number } {
  let anotados = 0, total = 0;
  for (const e of evaluados) {
    const k = claveDe(e);
    if (aplicabilidad(prueba, datos[k]?.posicionKey ?? null) === 'no_aplica') continue;
    total += 1;
    if (tieneDato(capturas[k]?.[prueba.clave]?.valores)) anotados += 1;
  }
  return { anotados, total };
}

export const textoProgreso = (p: { anotados: number; total: number }) =>
  p.total === 0 ? 'Nadie la hace' : `${p.anotados} de ${p.total} anotados`;

// ---------------------------------------------------------------- captura

export interface CapturaFila {
  valores: Valores;
  observacion: string | null;
}

/** − / + de un contador. − sobre «vacío» deja un 0 de verdad (todo malo también se anota). */
export function ajustarContador(prueba: Prueba, valores: Valores, campoClave: string, delta: 1 | -1): Valores {
  const campo = prueba.campos.find((c) => c.clave === campoClave);
  if (!campo) return valores;
  const min = campo.min ?? 0;
  const max = campo.max ?? Number.POSITIVE_INFINITY;
  const actual = valores[campoClave];
  let nuevo: number;
  if (typeof actual !== 'number') nuevo = delta > 0 ? Math.min(Math.max(min, 1), max) : min;
  else nuevo = Math.min(max, Math.max(min, actual + delta));
  return { ...valores, [campoClave]: nuevo };
}

/** Lo que cabe todavía en el campo sin pasar el total ni el de su zona (para apagar el +). */
export function puedeSumar(prueba: Prueba, valores: Valores, campoClave: string): boolean {
  const siguiente = ajustarContador(prueba, valores, campoClave, 1);
  if (siguiente[campoClave] === valores[campoClave]) return false;
  return validarValores(prueba, siguiente) === null;
}

/** «−5», «-5», «5,5», «  12 » → número; vacío → null; basura → undefined (no se acepta). */
export function leerNumero(texto: string): number | null | undefined {
  const t = texto.trim().replace(/[−–]/g, '-').replace(',', '.');
  if (t === '') return null;
  if (!/^-?\d+(\.\d+)?$/.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** Valores limpios para enviar: solo los campos de la prueba, sin vacíos. */
export function valoresParaEnviar(prueba: Prueba, valores: Valores): Valores {
  const out: Valores = {};
  for (const c of prueba.campos) {
    const v = valores?.[c.clave];
    if (typeof v === 'number' && Number.isFinite(v)) out[c.clave] = v;
  }
  return out;
}

/** «4/5» para un contador; «—/5» si está vacío. */
export function textoContador(prueba: Prueba, valores: Valores, campoClave: string): string {
  const campo = prueba.campos.find((c) => c.clave === campoClave);
  const v = valores?.[campoClave];
  const izq = typeof v === 'number' ? String(v) : '—';
  return campo?.max !== undefined ? `${izq}/${campo.max}` : izq;
}

// ---------------------------------------------------------------- observación de un toque

export const CHIPS_OBSERVACION = ['lesión', 'repitió', 'apoyó rodillas'] as const;
const SEP = ' · ';

export function partesObservacion(obs: string | null | undefined): string[] {
  return (obs ?? '').split(SEP).map((s) => s.trim()).filter(Boolean);
}

/** Prende o apaga un chip dentro del texto de la observación (sin perder lo demás). */
export function alternarChip(obs: string | null | undefined, chip: string): string | null {
  const partes = partesObservacion(obs);
  const i = partes.findIndex((p) => p.toLowerCase() === chip.toLowerCase());
  if (i >= 0) partes.splice(i, 1);
  else partes.push(chip);
  const texto = partes.join(SEP).slice(0, 300);
  return texto || null;
}

/** Lo escrito en «otra…»: reemplaza lo que no es chip y conserva los chips. */
export function conOtra(obs: string | null | undefined, otra: string): string | null {
  const chips = partesObservacion(obs).filter((p) => (CHIPS_OBSERVACION as readonly string[]).includes(p.toLowerCase()));
  const libre = otra.trim();
  const texto = [...chips, ...(libre ? [libre] : [])].join(SEP).slice(0, 300);
  return texto || null;
}

export function otraDe(obs: string | null | undefined): string {
  return partesObservacion(obs).filter((p) => !(CHIPS_OBSERVACION as readonly string[]).includes(p.toLowerCase())).join(SEP);
}

// ---------------------------------------------------------------- resultado al instante

export interface Vista {
  /** «70 %», «28 rep», «162 cm», «44 cm saltados». */
  texto: string | null;
  /** Línea pequeña: «+48 cm sobre la estatura», «Falta el alcance». */
  detalle: string | null;
  /** ALTO / MEDIO / BAJO o «Sin baremo» / «Falta edad/sexo». */
  etiqueta: string | null;
  /** Solo ALTO/MEDIO/BAJO llevan color de semáforo. */
  semaforo: Calificacion | null;
}

const UNIDAD: Record<string, string> = { rep: 'rep', cm: 'cm', s: 's', kg: 'kg', m: 'm', '%': '%' };

function numeroCorto(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1).replace('.', ',');
}

/**
 * Previsualiza una prueba de una persona. `capturas` = todo lo que tiene anotado
 * en la jornada (hace falta para los saltos: se restan del alcance).
 */
export function vistaPrueba(a: {
  prueba: Prueba;
  pruebas: Prueba[];
  bateria: Pick<Bateria, 'corte_alto' | 'corte_bajo' | 'formula_fisico'>;
  baremos: Baremo[];
  capturas: Record<string, Valores>;
  datos: DatosPersona;
}): Vista {
  const { prueba, datos } = a;
  const vacia: Vista = { texto: null, detalle: null, etiqueta: null, semaforo: null };
  if (!tieneDato(a.capturas[prueba.clave])) return vacia;
  const r = calcularResultado({
    bateria: a.bateria, pruebas: a.pruebas, baremos: a.baremos, capturas: a.capturas,
    edad: datos.edad, sexo: datos.sexo, posicionKey: datos.posicionKey,
  });
  const m = r.mediciones[prueba.clave];
  if (!m) return vacia;
  const unidad = UNIDAD[prueba.unidad] ?? prueba.unidad;
  const semaforo = (n: Nivel | null): Calificacion | null => (n === 'alto' || n === 'medio' || n === 'bajo' ? n : null);

  if (prueba.grupo === 'tecnica') {
    return { texto: pct(m.valor), detalle: null, etiqueta: m.nivel ? ETIQUETA_NIVEL[m.nivel] : null, semaforo: semaforo(m.nivel) };
  }
  if (prueba.grupo === 'fisica') {
    const texto = m.valor === null ? null : `${numeroCorto(m.valor)} ${unidad}`;
    return { texto, detalle: null, etiqueta: m.nivel ? ETIQUETA_NIVEL[m.nivel] : null, semaforo: semaforo(m.nivel) };
  }
  // Medidas y saltos: cada quien contra sí mismo (sin semáforo).
  if (prueba.calculo === 'diferencia') {
    if (m.valor === null) {
      return { texto: m.derivado === null ? null : `${numeroCorto(m.derivado)} ${unidad}`, detalle: 'Falta el alcance para saber cuánto saltó', etiqueta: null, semaforo: null };
    }
    return { texto: `${numeroCorto(m.valor)} ${unidad} saltados`, detalle: m.derivado === null ? null : `Tocó ${numeroCorto(m.derivado)} ${unidad}`, etiqueta: null, semaforo: null };
  }
  const detalle = m.derivado !== null && prueba.reglas?.ref
    ? `${m.derivado >= 0 ? '+' : ''}${numeroCorto(m.derivado)} ${unidad} sobre la ${a.pruebas.find((p) => p.clave === prueba.reglas.ref)?.nombre.toLowerCase() ?? prueba.reglas.ref}`
    : null;
  return { texto: m.valor === null ? null : `${numeroCorto(m.valor)} ${unidad}`, detalle, etiqueta: null, semaforo: null };
}

// ---------------------------------------------------------------- lista

/**
 * «Grupo» de los aspirantes de la convocatoria. No es un equipo: en el filtro se
 * muestra como «Convocatoria» y deja solo a los aspirantes.
 */
export const GRUPO_CONVOCATORIA = '__convocatoria__';

/**
 * «Grupo» de los grupos del entrenador que entró, cuando tiene más de uno. La RLS
 * le deja ver a todo el club; sin esto la jornada abre con 145 deportistas.
 */
export const GRUPO_MIOS = '__mis_grupos__';

type ConGrupo = Pick<Evaluado, 'team_id' | 'subject_type'>;

/** Grupos del entrenador que están en la lista (sin repetir, en el orden recibido). */
/**
 * ¿Lo puede anotar quien está conectado? anotables = null → sin restricción (admin o
 * metodólogo). Los aspirantes los anota cualquier entrenador de la escuela.
 */
export function puedeAnotar(
  e: { team_id: string | null; subject_type: string }, anotables: readonly string[] | null,
): boolean {
  if (anotables === null || e.subject_type === 'aspirante') return true;
  return !!e.team_id && anotables.includes(e.team_id);
}

/** Los que cuentan para el avance de quien está conectado: los que puede anotar. */
export function evaluadosPropios<T extends { team_id: string | null; subject_type: string }>(
  lista: T[], anotables: readonly string[] | null,
): T[] {
  return anotables === null ? lista : lista.filter((e) => puedeAnotar(e, anotables));
}

export function misGruposPresentes(lista: ConGrupo[], misGrupos: readonly string[]): string[] {
  if (misGrupos.length === 0) return [];
  const presentes = new Set(lista.filter((e) => e.subject_type !== 'aspirante' && e.team_id).map((e) => e.team_id as string));
  return [...new Set(misGrupos)].filter((id) => presentes.has(id));
}

/** ¿El evaluado pasa el filtro de grupo? (null = todos; también lo usa el Resumen). */
export function enGrupoFiltro(
  e: { team_id: string | null; subject_type: string }, teamId: string | null, misGrupos: readonly string[] = [],
): boolean {
  if (!teamId) return true;
  if (teamId === GRUPO_CONVOCATORIA) return e.subject_type === 'aspirante';
  if (teamId === GRUPO_MIOS) return e.subject_type !== 'aspirante' && !!e.team_id && misGrupos.includes(e.team_id);
  return e.team_id === teamId;
}

export function filtrarEvaluados<T extends Pick<Evaluado, 'nombre' | 'team_id' | 'subject_type'>>(
  lista: T[], teamId: string | null, busqueda: string, misGrupos: readonly string[] = [],
): T[] {
  const q = normalizeText(busqueda).trim();
  return lista.filter((e) => enGrupoFiltro(e, teamId, misGrupos) && (!q || normalizeText(e.nombre).includes(q)));
}

/**
 * Opciones del filtro de grupo: «Convocatoria» primero si hay aspirantes, luego
 * «Mis grupos» si el entrenador tiene dos o más en la lista, luego cada grupo.
 */
export function opcionesDeGrupo(
  equipos: Map<string, string>, aspirantes: number, misGrupos: readonly string[] = [], enMisGrupos = 0,
): { id: string; nombre: string }[] {
  const lista = [...equipos.entries()].map(([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const presentes = misGrupos.filter((id) => equipos.has(id));
  return [
    ...(aspirantes > 0 ? [{ id: GRUPO_CONVOCATORIA, nombre: `Convocatoria (${aspirantes})` }] : []),
    ...(presentes.length > 1 ? [{ id: GRUPO_MIOS, nombre: `Mis grupos (${enMisGrupos})` }] : []),
    ...lista,
  ];
}

/** Grupos presentes en la lista (para el filtro). */
export function gruposDe(
  lista: Pick<Evaluado, 'team_id' | 'team_name' | 'subject_type'>[], misGrupos: readonly string[] = [],
): { id: string; nombre: string }[] {
  const m = new Map<string, string>();
  let aspirantes = 0;
  let enMios = 0;
  for (const e of lista) {
    if (e.subject_type === 'aspirante') aspirantes += 1;
    else if (e.team_id) {
      m.set(e.team_id, e.team_name ?? 'Grupo');
      if (misGrupos.includes(e.team_id)) enMios += 1;
    }
  }
  return opcionesDeGrupo(m, aspirantes, misGrupos, enMios);
}

/**
 * Filtro con el que abre una jornada:
 *  · convocatoria con aspirantes → solo ellos (sin grupos asignados trae a todo el club);
 *  · si no, el entrenador abre en SUS grupos: uno → ese grupo; varios → «Mis grupos».
 *    El metodólogo y la administración llegan con misGrupos vacío: abren en «Todos».
 */
export function grupoInicial(tipo: string, lista: ConGrupo[], misGrupos: readonly string[] = []): string | null {
  if (tipo === 'convocatoria' && lista.some((e) => e.subject_type === 'aspirante')) return GRUPO_CONVOCATORIA;
  const presentes = misGruposPresentes(lista, misGrupos);
  if (presentes.length === 1) return presentes[0];
  return presentes.length > 1 ? GRUPO_MIOS : null;
}

export function nombrePosicion(posiciones: Posicion[], key: string | null | undefined): string | null {
  if (!key) return null;
  return posiciones.find((p) => p.position_key === key)?.nombre ?? key;
}

/** «Ataca desde zona 4» para la posición de la persona, si la prueba lo trae. */
export function textoPorPosicion(prueba: Prueba, posicionKey: string | null): string | null {
  if (!posicionKey) return null;
  return prueba.por_posicion?.[posicionKey] ?? null;
}

/** Quién hace la prueba, en palabras: «Solo Pasador» / «Todos menos Pasador». */
export function quienLaHace(prueba: Prueba, posiciones: Posicion[]): string | null {
  if (!prueba.aplica_a || posiciones.length === 0) return null;
  const hacen = posiciones.filter((p) => prueba.aplica_a!.includes(p.position_key));
  const noHacen = posiciones.filter((p) => !prueba.aplica_a!.includes(p.position_key));
  if (noHacen.length === 0) return null;
  if (hacen.length <= noHacen.length) return `Solo ${hacen.map((p) => p.nombre).join(', ')}`;
  return `Todos menos ${noHacen.map((p) => p.nombre).join(', ')}`;
}

export const textoSinEnviar = (n: number) => (n === 1 ? '1 sin enviar' : `${n} sin enviar`);

// ---------------------------------------------------------------- armado desde lo guardado

/** Lo mínimo del resultado que la cancha necesita (lo que devuelven las RPCs). */
export interface ResultadoLocal {
  id: string;
  version: number;
  estado: Resultado['estado'];
  posicionKey: string | null;
  sexo: Sexo | null;
  edad: number | null;
}

export function resultadoLocal(r: Pick<Resultado, 'id' | 'version' | 'estado' | 'posicion_key' | 'sexo' | 'edad'>): ResultadoLocal {
  return { id: r.id, version: r.version, estado: r.estado, posicionKey: r.posicion_key, sexo: r.sexo, edad: r.edad };
}

/** Capturas por persona y prueba a partir de lo ya anotado (una lectura por tabla). */
export function capturasDesde(
  resultados: Pick<Resultado, 'id' | 'subject_type' | 'subject_id'>[],
  mediciones: Pick<Medicion, 'resultado_id' | 'prueba_clave' | 'valores' | 'observacion'>[],
): Record<string, Record<string, CapturaFila>> {
  const porId = new Map(resultados.map((r) => [r.id, claveSujeto(r.subject_type, r.subject_id)]));
  const out: Record<string, Record<string, CapturaFila>> = {};
  for (const m of mediciones) {
    const k = porId.get(m.resultado_id);
    if (!k) continue;
    (out[k] ??= {})[m.prueba_clave] = { valores: { ...(m.valores ?? {}) }, observacion: m.observacion ?? null };
  }
  return out;
}

/** Lo que quedó en la cola del teléfono manda sobre lo leído (todavía no llegó a la base). */
export function superponerCola(
  capturas: Record<string, Record<string, CapturaFila>>,
  envios: { pruebaClave: string; filas: FilaLote[] }[],
): Record<string, Record<string, CapturaFila>> {
  const out: Record<string, Record<string, CapturaFila>> = {};
  for (const [k, v] of Object.entries(capturas)) out[k] = { ...v };
  for (const e of envios) {
    for (const f of e.filas) {
      const k = claveSujeto(f.subject_type, f.subject_id);
      (out[k] ??= {})[e.pruebaClave] = { valores: { ...(f.valores ?? {}) }, observacion: f.observacion ?? null };
    }
  }
  return out;
}

/** Datos de la persona: si ya tiene resultado en la jornada, manda el resultado (es lo que valida la base). */
export function datosDe(
  resultado: ResultadoLocal | undefined,
  persona: { posicionKey: string | null; sexo: Sexo | null } | undefined,
  fechaNacimiento: string | null,
  hoy: string,
  /** Posición automática de su grupo: solo llena el vacío, nunca pisa la que ya tiene. */
  posicionAuto: string | null = null,
): DatosPersona {
  if (resultado) {
    return {
      posicionKey: resultado.posicionKey ?? posicionAuto,
      sexo: resultado.sexo ?? persona?.sexo ?? null,
      edad: resultado.edad ?? edadA(fechaNacimiento, hoy),
    };
  }
  return { posicionKey: persona?.posicionKey ?? posicionAuto, sexo: persona?.sexo ?? null, edad: edadA(fechaNacimiento, hoy) };
}

export function filaLote(e: Pick<Evaluado, 'subject_type' | 'subject_id' | 'team_id'>, prueba: Prueba, c: CapturaFila): FilaLote {
  return {
    subject_type: e.subject_type,
    subject_id: e.subject_id,
    valores: valoresParaEnviar(prueba, c.valores),
    observacion: c.observacion,
    team_id: e.subject_type === 'aspirante' ? null : e.team_id,
  };
}

/** Validación previa del alta de aspirante (la base vuelve a validar). null = está bien. */
export function datosAspiranteValidos(d: { nombre: string; fechaNacimiento: string }, hoy: string = hoyBogota()): string | null {
  if (d.nombre.trim().length < 2) return 'Escribe el nombre del aspirante.';
  if (d.fechaNacimiento) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.fechaNacimiento)) return 'La fecha de nacimiento no es válida.';
    if (d.fechaNacimiento > hoy) return 'La fecha de nacimiento no puede ser en el futuro.';
    const edad = edadA(d.fechaNacimiento, hoy);
    if (edad !== null && edad > 99) return 'Revisa la fecha de nacimiento.';
  }
  return null;
}

/** Semáforo SOLO para ALTO / MEDIO / BAJO (los mismos tonos que el semáforo de habilitación). */
export const TONO_SEMAFORO: Record<Calificacion, string> = {
  alto: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200',
  medio: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
  bajo: 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200',
};
