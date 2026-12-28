/**
 * Batería de pruebas — importador del Excel del coordinador (spec §9).
 *
 * Plantilla aceptada: «Evaluacion_Monsters_un_trimestre.xlsx» (temporada en Deportistas!H3).
 * La misma fila por jugador en todas las hojas, de la 6 a la 35. Se leen SOLO las celdas
 * de captura; las calculadas se leen aparte, únicamente para la prueba de cruce contra
 * calculo.ts (lo que se guarda lo recalcula SIEMPRE la base).
 *
 * Todo es PURO salvo leerExcelBateria(), que carga exceljs bajo demanda (no infla el bundle).
 * El archivo no se guarda en ningún lado: se lee en el navegador y se descarta.
 */
import type { Aspirante, Baremo, Bateria, Evaluado, FilaLote, Prueba, Sexo, SubjectType, Valores } from './types';
import { calcularResultado, edadA, normalizarSexo, validarValores } from './calculo';
import { nombresParecidos, normalizarNombrePersona } from '@/lib/nombreParecido';

// ---------------------------------------------------------------- estructura de la plantilla

export const FILA_INICIAL = 6;
export const FILA_FINAL = 35;
export const MAX_FILAS_LOTE = 120;
const MAX_OBS_MEDICION = 300;
const MAX_OBS_GENERAL = 1000;

export const HOJAS_REQUERIDAS = [
  'Deportistas', 'Saque', 'Recepción', 'Armado', 'Levantada', 'Ataque', 'Defensa', 'Físicas', 'Saltos',
] as const;
type Hoja = (typeof HOJAS_REQUERIDAS)[number];

/** Celdas de captura: [columna, prueba, campo]. */
interface HojaCaptura {
  hoja: Hoja;
  campos: Array<[string, string, string]>;
  /** Columna de la observación de la hoja. */
  obs: string;
  /**
   * A qué prueba va la observación. En hojas con varias pruebas (Físicas, Saltos) no hay
   * una sola dueña: va a la observación general del deportista con el nombre de la hoja.
   */
  obsDe: string | null;
}

const CAPTURAS: HojaCaptura[] = [
  { hoja: 'Saque', obs: 'D', obsDe: 'saque', campos: [['E', 'saque', 'z1'], ['F', 'saque', 'z6'], ['G', 'saque', 'z5'], ['H', 'saque', 'adelante']] },
  { hoja: 'Recepción', obs: 'D', obsDe: 'recepcion', campos: [['E', 'recepcion', 'dp'], ['F', 'recepcion', 'p'], ['G', 'recepcion', 'e']] },
  { hoja: 'Armado', obs: 'D', obsDe: 'armado', campos: [['E', 'armado', 'z4'], ['F', 'armado', 'z3'], ['G', 'armado', 'z2']] },
  {
    hoja: 'Levantada', obs: 'D', obsDe: 'levantada',
    campos: [
      ['E', 'levantada', 'dentro_z5'], ['F', 'levantada', 'cerca_z5'], ['G', 'levantada', 'dentro_z6'],
      ['H', 'levantada', 'cerca_z6'], ['I', 'levantada', 'dentro_z1'], ['J', 'levantada', 'cerca_z1'],
    ],
  },
  // Ataque!E es calculada: no se lee.
  { hoja: 'Ataque', obs: 'D', obsDe: 'ataque', campos: [['F', 'ataque', 'si']] },
  // Defensa!E es calculada: no se lee.
  { hoja: 'Defensa', obs: 'D', obsDe: 'defensa', campos: [['F', 'defensa', 'positiva'], ['G', 'defensa', 'exclamativa']] },
  {
    hoja: 'Físicas', obs: 'D', obsDe: null,
    campos: [
      ['G', 'abdominales', 'valor'], ['H', 'flexiones', 'valor'], ['I', 'lumbares', 'valor'], ['J', 'sentadillas', 'valor'],
      ['K', 'flexibilidad', 'intento_1'], ['L', 'flexibilidad', 'intento_2'],
    ],
  },
  {
    hoja: 'Saltos', obs: 'D', obsDe: null,
    campos: [
      ['E', 'estatura', 'valor'], ['F', 'alcance', 'derecha'], ['G', 'alcance', 'izquierda'],
      ['J', 'salto_estatico', 'altura'], ['L', 'salto_carrera', 'intento_1'], ['M', 'salto_carrera', 'intento_2'],
      ['P', 'salto_bloqueo', 'intento_1'], ['Q', 'salto_bloqueo', 'intento_2'],
    ],
  },
];

/** Columnas calculadas del Excel (solo para el cruce). */
export type ConceptoCruce =
  | 'saque' | 'recepcion' | 'armado' | 'levantada' | 'ataque' | 'defensa'
  | 'pct_fisico' | 'alcance_sobre_estatura' | 'salto_estatico' | 'salto_carrera' | 'salto_bloqueo';

const CALCULADAS: Array<{ concepto: ConceptoCruce; hoja: Hoja; col: string; esPct: boolean; etiqueta: string }> = [
  { concepto: 'saque', hoja: 'Saque', col: 'K', esPct: true, etiqueta: 'Saque · % bien' },
  { concepto: 'recepcion', hoja: 'Recepción', col: 'M', esPct: true, etiqueta: 'Recepción · % bien' },
  { concepto: 'armado', hoja: 'Armado', col: 'J', esPct: true, etiqueta: 'Armado · % bien' },
  { concepto: 'levantada', hoja: 'Levantada', col: 'N', esPct: true, etiqueta: 'Levantada · % bien' },
  { concepto: 'ataque', hoja: 'Ataque', col: 'I', esPct: true, etiqueta: 'Ataque · % bien' },
  { concepto: 'defensa', hoja: 'Defensa', col: 'L', esPct: true, etiqueta: 'Defensa · % bien' },
  { concepto: 'pct_fisico', hoja: 'Físicas', col: 'S', esPct: true, etiqueta: '% físico' },
  { concepto: 'alcance_sobre_estatura', hoja: 'Saltos', col: 'I', esPct: false, etiqueta: 'Alcance sobre la estatura (cm)' },
  { concepto: 'salto_estatico', hoja: 'Saltos', col: 'K', esPct: false, etiqueta: 'Salto estático · cm saltados' },
  { concepto: 'salto_carrera', hoja: 'Saltos', col: 'O', esPct: false, etiqueta: 'Salto con carrera · cm saltados' },
  { concepto: 'salto_bloqueo', hoja: 'Saltos', col: 'S', esPct: false, etiqueta: 'Salto de bloqueo · cm saltados' },
];

export const ETIQUETA_CONCEPTO: Record<ConceptoCruce, string> = Object.fromEntries(
  CALCULADAS.map((c) => [c.concepto, c.etiqueta]),
) as Record<ConceptoCruce, string>;

/** Posición del Excel de Monster → clave de ficha_jugador_posiciones. */
const POSICIONES: Record<string, string> = {
  pasador: 'armador', armador: 'armador', colocador: 'armador',
  auxiliar: 'punta', punta: 'punta',
  central: 'central',
  opuesto: 'opuesto',
  libero: 'libero',
  // Los más chicos aún no tienen posición (Monster, 2026-12-17).
  'no aplica': 'sin_posicion', 'sin posicion': 'sin_posicion', 'n a': 'sin_posicion', 'n/a': 'sin_posicion', na: 'sin_posicion',
};

export function posicionDesdeExcel(texto: string | null | undefined): string | null {
  const t = normalizarNombrePersona(texto);
  return t ? POSICIONES[t] ?? null : null;
}

// ---------------------------------------------------------------- tipos de la lectura

export interface FilaExcel {
  /** Número de fila en el Excel (6–35). */
  fila: number;
  nombre: string;
  sexo: Sexo | null;
  /** YYYY-MM-DD */
  nacimiento: string | null;
  posicionTexto: string | null;
  /** Clave SportMaps ('armador', 'punta'…); null si falta o no se reconoce. */
  posicionKey: string | null;
  /** Observación general (Deportistas!H, más las de Físicas y Saltos). */
  observacion: string | null;
  /** prueba_clave → valores capturados. Solo pruebas con al menos un número. */
  capturas: Record<string, Valores>;
  /** prueba_clave → observación de la hoja de esa prueba. */
  observaciones: Record<string, string>;
  /** Columnas calculadas del Excel (null = vacía), para el cruce. Fracciones 0–1 en los %. */
  calculadas: Record<ConceptoCruce, number | null>;
}

export interface ProblemaCelda {
  hoja: string;
  celda: string;
  fila: number;
  mensaje: string;
}

export interface LecturaExcel {
  temporada: number;
  /** Fecha de la evaluación (Deportistas!D3), YYYY-MM-DD. */
  fechaEvaluacion: string | null;
  filas: FilaExcel[];
  /** Celdas de captura que no se pudieron leer (texto donde va un número…): bloquean la importación. */
  errores: ProblemaCelda[];
  /** Cosas a revisar que no bloquean (posición desconocida, fila sin nombre con datos…). */
  avisos: ProblemaCelda[];
}

export class PlantillaInvalidaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlantillaInvalidaError';
  }
}

// ---------------------------------------------------------------- lectura de celdas (sin exceljs)

/** Lo mínimo de exceljs que se usa: así las funciones puras no dependen del paquete. */
export interface HojaLeible {
  name: string;
  getCell(ref: string): { value: unknown };
}
export interface LibroLeible {
  worksheets: HojaLeible[];
}

/** Valor «plano» de una celda: fórmulas → su result; texto enriquecido → texto. */
export function valorPlano(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('formula' in o || 'sharedFormula' in o || 'result' in o) return valorPlano(o.result);
    if ('error' in o) return null;
    if (Array.isArray(o.richText)) return (o.richText as Array<{ text?: string }>).map((r) => r.text ?? '').join('');
    if ('text' in o) return valorPlano(o.text);
    return null;
  }
  return v;
}

/** Número de una celda. Vacía → null. Texto no numérico → 'invalido'. */
export function numeroDeCelda(v: unknown): number | null | 'invalido' {
  const p = valorPlano(v);
  if (p === null || p === undefined) return null;
  if (typeof p === 'number') return Number.isFinite(p) ? p : 'invalido';
  if (typeof p === 'boolean' || p instanceof Date) return 'invalido';
  const t = String(p).trim();
  if (t === '' || t === '-' || t === '—') return null;
  const n = Number(t.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 'invalido';
}

function textoDeCelda(v: unknown): string | null {
  const p = valorPlano(v);
  if (p === null || p === undefined) return null;
  if (p instanceof Date) return fechaISO(p);
  const t = String(p).trim();
  return t === '' ? null : t;
}

function fechaISO(d: Date): string {
  // exceljs entrega las fechas de Excel como medianoche UTC.
  return d.toISOString().slice(0, 10);
}

/** Fecha de Excel (Date, serial numérico o texto dd/mm/aaaa · aaaa-mm-dd) → YYYY-MM-DD. */
export function fechaDeCelda(v: unknown): string | null | 'invalido' {
  const p = valorPlano(v);
  if (p === null || p === undefined) return null;
  if (p instanceof Date) return Number.isNaN(p.getTime()) ? 'invalido' : fechaISO(p);
  if (typeof p === 'number') {
    if (p < 1 || p > 80000) return 'invalido';
    return fechaISO(new Date(Math.round((p - 25569) * 86400000)));
  }
  const t = String(p).trim();
  if (!t) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return armarFecha(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) return armarFecha(+m[3], +m[2], +m[1]);
  return 'invalido';
}

function armarFecha(a: number, m: number, d: number): string | 'invalido' {
  const f = new Date(Date.UTC(a, m - 1, d));
  if (f.getUTCFullYear() !== a || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return 'invalido';
  return fechaISO(f);
}

function normalizarHoja(n: string): string {
  return normalizarNombrePersona(n);
}

function buscarHoja(libro: LibroLeible, nombre: string): HojaLeible | undefined {
  const objetivo = normalizarHoja(nombre);
  return libro.worksheets.find((ws) => normalizarHoja(ws.name) === objetivo);
}

const MENSAJE_PLANTILLA =
  'Usa la plantilla «Evaluacion_Monsters_un_trimestre.xlsx» (la que tiene la temporada en la hoja Deportistas, celda H3).';

/** Revisa que sea la plantilla vigente. Lanza PlantillaInvalidaError con un mensaje para el usuario. */
export function validarPlantilla(libro: LibroLeible): { hojas: Record<Hoja, HojaLeible>; temporada: number } {
  const faltan = HOJAS_REQUERIDAS.filter((h) => !buscarHoja(libro, h));
  if (faltan.length === HOJAS_REQUERIDAS.length) {
    throw new PlantillaInvalidaError(`Este archivo no es la batería de pruebas: no tiene ninguna de sus hojas. ${MENSAJE_PLANTILLA}`);
  }
  if (faltan.length) {
    throw new PlantillaInvalidaError(
      `A este archivo le ${faltan.length === 1 ? 'falta la hoja' : 'faltan las hojas'} ${faltan.map((h) => `«${h}»`).join(', ')}. ${MENSAJE_PLANTILLA}`,
    );
  }
  const hojas = Object.fromEntries(HOJAS_REQUERIDAS.map((h) => [h, buscarHoja(libro, h)!])) as Record<Hoja, HojaLeible>;
  const t = numeroDeCelda(hojas.Deportistas.getCell('H3').value);
  if (typeof t !== 'number' || !Number.isInteger(t) || t < 2020 || t > 2100) {
    throw new PlantillaInvalidaError(
      `Este Excel parece la versión vieja de la plantilla (no tiene la temporada en Deportistas!H3). ${MENSAJE_PLANTILLA}`,
    );
  }
  return { hojas, temporada: t };
}

const CONCEPTOS_VACIOS = (): Record<ConceptoCruce, number | null> =>
  Object.fromEntries(CALCULADAS.map((c) => [c.concepto, null])) as Record<ConceptoCruce, number | null>;

/** Lee un libro ya cargado. PURO (no depende de exceljs): lo usan leerExcelBateria y los tests. */
export function leerLibro(libro: LibroLeible): LecturaExcel {
  const { hojas, temporada } = validarPlantilla(libro);
  const dep = hojas.Deportistas;
  const errores: ProblemaCelda[] = [];
  const avisos: ProblemaCelda[] = [];

  const f3 = fechaDeCelda(dep.getCell('D3').value);
  let fechaEvaluacion: string | null = null;
  if (f3 === 'invalido') avisos.push({ hoja: 'Deportistas', celda: 'D3', fila: 3, mensaje: 'La fecha de la evaluación no se entiende: se usa la de hoy para la edad.' });
  else fechaEvaluacion = f3;

  const filas: FilaExcel[] = [];
  for (let r = FILA_INICIAL; r <= FILA_FINAL; r++) {
    const nombre = textoDeCelda(dep.getCell(`B${r}`).value);
    if (!nombre) {
      const conDatos = CAPTURAS.find((h) => h.campos.some(([col]) => numeroDeCelda(hojas[h.hoja].getCell(`${col}${r}`).value) !== null));
      if (conDatos) {
        avisos.push({ hoja: conDatos.hoja, celda: `B${r}`, fila: r, mensaje: `La fila ${r} tiene datos en «${conDatos.hoja}» pero no tiene nombre en Deportistas: se omite.` });
      }
      continue;
    }

    const sexoTxt = textoDeCelda(dep.getCell(`C${r}`).value);
    const sexo = normalizarSexo(sexoTxt);
    if (sexoTxt && !sexo) avisos.push({ hoja: 'Deportistas', celda: `C${r}`, fila: r, mensaje: `Sexo «${sexoTxt}» no reconocido (usa F o M).` });

    const nac = fechaDeCelda(dep.getCell(`F${r}`).value);
    if (nac === 'invalido') avisos.push({ hoja: 'Deportistas', celda: `F${r}`, fila: r, mensaje: 'La fecha de nacimiento no se entiende.' });

    const posicionTexto = textoDeCelda(dep.getCell(`G${r}`).value);
    const posicionKey = posicionDesdeExcel(posicionTexto);
    if (posicionTexto && !posicionKey) {
      avisos.push({ hoja: 'Deportistas', celda: `G${r}`, fila: r, mensaje: `Posición «${posicionTexto}» no reconocida (Pasador, Auxiliar, Central, Opuesto, Líbero o No aplica).` });
    }

    const capturas: Record<string, Valores> = {};
    const observaciones: Record<string, string> = {};
    const obsGeneral: string[] = [];
    const obsDep = textoDeCelda(dep.getCell(`H${r}`).value);
    if (obsDep) obsGeneral.push(obsDep);

    for (const h of CAPTURAS) {
      const ws = hojas[h.hoja];
      const porPrueba: Record<string, Valores> = {};
      for (const [col, prueba, campo] of h.campos) {
        const n = numeroDeCelda(ws.getCell(`${col}${r}`).value);
        if (n === 'invalido') {
          errores.push({ hoja: h.hoja, celda: `${col}${r}`, fila: r, mensaje: `«${nombre}»: en ${h.hoja}!${col}${r} va un número.` });
        }
        (porPrueba[prueba] ??= {})[campo] = typeof n === 'number' ? n : null;
      }
      for (const [prueba, valores] of Object.entries(porPrueba)) {
        if (Object.values(valores).some((v) => typeof v === 'number')) capturas[prueba] = valores;
      }
      const obs = textoDeCelda(ws.getCell(`${h.obs}${r}`).value);
      if (obs) {
        if (h.obsDe) observaciones[h.obsDe] = obs;
        else obsGeneral.push(`${h.hoja}: ${obs}`);
      }
    }

    const calculadas = CONCEPTOS_VACIOS();
    for (const c of CALCULADAS) {
      const n = numeroDeCelda(hojas[c.hoja].getCell(`${c.col}${r}`).value);
      if (typeof n !== 'number') continue;
      // Los % del Excel son fracciones (0,7 con formato %). Si alguien escribió 70, se pasa a 0,7.
      calculadas[c.concepto] = c.esPct && n > 1 && n <= 100 ? n / 100 : n;
    }

    filas.push({
      fila: r,
      nombre: nombre.replace(/\s+/g, ' '),
      sexo,
      nacimiento: nac === 'invalido' ? null : nac,
      posicionTexto,
      posicionKey,
      observacion: obsGeneral.length ? obsGeneral.join(' · ') : null,
      capturas,
      observaciones,
      calculadas,
    });
  }

  if (!filas.length) {
    throw new PlantillaInvalidaError('El Excel no tiene ningún deportista (hoja Deportistas, filas 6 a 35, columna B).');
  }
  return { temporada, fechaEvaluacion, filas, errores, avisos };
}

/** Lee el archivo EN EL NAVEGADOR. exceljs se carga solo cuando hace falta. */
export async function leerExcelBateria(file: File | ArrayBuffer): Promise<LecturaExcel> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  // Sin instanceof: en jsdom/iframes el ArrayBuffer puede venir de otro «realm».
  const buf = typeof (file as File).arrayBuffer === 'function' ? await (file as File).arrayBuffer() : (file as ArrayBuffer);
  try {
    await wb.xlsx.load(buf);
  } catch {
    throw new PlantillaInvalidaError(`No se pudo abrir el archivo como Excel (.xlsx). ${MENSAJE_PLANTILLA}`);
  }
  return leerLibro(wb as unknown as LibroLeible);
}

// ---------------------------------------------------------------- validación contra la batería

/** Errores de captura que la base rechazaría (máximos, suma > 20…). Bloquean la importación. */
export function validarCapturas(lectura: LecturaExcel, pruebas: Prueba[]): ProblemaCelda[] {
  const porClave = new Map(pruebas.map((p) => [p.clave, p]));
  const out: ProblemaCelda[] = [];
  for (const f of lectura.filas) {
    for (const [clave, valores] of Object.entries(f.capturas)) {
      const p = porClave.get(clave);
      if (!p) {
        out.push({ hoja: clave, celda: '', fila: f.fila, mensaje: `«${f.nombre}»: la prueba «${clave}» no está en la batería de la escuela.` });
        continue;
      }
      const err = validarValores(p, valores);
      if (err) out.push({ hoja: p.nombre, celda: '', fila: f.fila, mensaje: `«${f.nombre}» (fila ${f.fila}), ${p.nombre}: ${explicarValidacion(err)}` });
    }
  }
  return out;
}

function explicarValidacion(clave: string): string {
  if (clave.startsWith('valor_fuera_de_rango')) return `hay un número fuera de rango (${clave.split(': ')[1] ?? ''}).`;
  if (clave.startsWith('suma_excede_total')) return 'lo anotado suma más de los 20 balones.';
  if (clave.startsWith('suma_de_zona_excede')) return 'dentro + cerca pasa de los balones de esa zona.';
  if (clave.startsWith('valor_invalido')) return 'hay un valor que no es un número.';
  return clave;
}

// ---------------------------------------------------------------- emparejamiento

export type EstadoEmparejamiento = 'coincide' | 'dos_posibles' | 'sin_coincidencia';

export interface Propuesta {
  fila: FilaExcel;
  estado: EstadoEmparejamiento;
  /** 'exacta' = mismo nombre normalizado y misma fecha: se confirma sola. 'parecida': la confirma el usuario. */
  confianza: 'exacta' | 'parecida' | null;
  candidatos: Evaluado[];
}

/** Nombre normalizado: sin tildes, minúsculas, espacios simples, sin puntos. */
export function normalizarNombre(n: string | null | undefined): string {
  return normalizarNombrePersona((n ?? '').replace(/\./g, ' '));
}

/**
 * ¿«Laura P.» puede ser «Laura Pérez Gómez»? Mismo primer nombre y cada palabra del nombre
 * corto aparece, en orden, en el largo (igual, o como inicial de una letra).
 */
export function nombreCompatible(a: string, b: string): boolean {
  const ta = normalizarNombre(a).split(' ').filter(Boolean);
  const tb = normalizarNombre(b).split(' ').filter(Boolean);
  if (!ta.length || !tb.length) return false;
  const [corto, largo] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (corto.length < 2 || corto[0] !== largo[0]) return false;
  let j = 1;
  for (let i = 1; i < corto.length; i++) {
    const t = corto[i];
    while (j < largo.length && !(largo[j] === t || (t.length === 1 && largo[j].startsWith(t)))) j++;
    if (j >= largo.length) return false;
    j++;
  }
  return true;
}

function aspiranteComoEvaluado(a: Aspirante): Evaluado {
  return {
    subject_type: 'aspirante', subject_id: a.id, nombre: a.nombre, avatar_url: null,
    team_id: null, team_name: 'Aspirante', fecha_nacimiento: a.fecha_nacimiento,
  };
}

/**
 * Propone a quién corresponde cada fila del Excel, entre los deportistas de la escuela
 * y los aspirantes de la jornada. NO escribe nada: la pantalla confirma.
 */
export function emparejar(lectura: LecturaExcel, evaluados: Evaluado[], aspirantes: Aspirante[] = []): Propuesta[] {
  const todos: Evaluado[] = [];
  const vistos = new Set<string>();
  for (const e of [...evaluados, ...aspirantes.filter((a) => !a.convertido_a).map(aspiranteComoEvaluado)]) {
    const k = `${e.subject_type}:${e.subject_id}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    todos.push(e);
  }
  const norm = todos.map((e) => ({ e, n: normalizarNombre(e.nombre), f: e.fecha_nacimiento?.slice(0, 10) ?? null }));

  return lectura.filas.map((fila): Propuesta => {
    const n = normalizarNombre(fila.nombre);
    const f = fila.nacimiento;
    const exactos = norm.filter((x) => x.n === n && f !== null && x.f === f).map((x) => x.e);
    if (exactos.length === 1) return { fila, estado: 'coincide', confianza: 'exacta', candidatos: exactos };
    if (exactos.length > 1) return { fila, estado: 'dos_posibles', confianza: null, candidatos: exactos };

    const fechaOk = (xf: string | null) => f === null || xf === null || xf === f;
    const parecidos = norm.filter((x) =>
      // mismo nombre con otra fecha (¿error de digitación?) o nombre abreviado/con errata y fecha compatible
      x.n === n || ((nombreCompatible(fila.nombre, x.e.nombre) || nombresParecidos(n, x.n)) && fechaOk(x.f)),
    ).map((x) => x.e);
    if (parecidos.length === 1) return { fila, estado: 'coincide', confianza: 'parecida', candidatos: parecidos };
    if (parecidos.length > 1) return { fila, estado: 'dos_posibles', confianza: null, candidatos: parecidos };
    return { fila, estado: 'sin_coincidencia', confianza: null, candidatos: [] };
  });
}

// ---------------------------------------------------------------- prueba de cruce

export interface Diferencia {
  fila: number;
  nombre: string;
  concepto: ConceptoCruce;
  etiqueta: string;
  excel: number | null;
  app: number | null;
}

export const TOLERANCIA_CRUCE = 0.001;

/**
 * Recalcula cada fila con calculo.ts y la compara con las columnas calculadas del Excel.
 * La edad es a la fecha de la evaluación (Deportistas!D3), como en el Excel.
 */
export function cruce(
  lectura: LecturaExcel,
  pruebas: Prueba[],
  baremos: Baremo[],
  bateria: Pick<Bateria, 'corte_alto' | 'corte_bajo' | 'formula_fisico'>,
  hoy: string = new Date().toISOString().slice(0, 10),
): Diferencia[] {
  const fecha = lectura.fechaEvaluacion ?? hoy;
  const out: Diferencia[] = [];
  for (const f of lectura.filas) {
    const r = calcularResultado({
      bateria, pruebas, baremos, capturas: f.capturas,
      edad: edadA(f.nacimiento, fecha), sexo: f.sexo, posicionKey: f.posicionKey,
    });
    const m = (k: string) => r.mediciones[k] ?? null;
    const app: Record<ConceptoCruce, number | null> = {
      saque: m('saque')?.valor ?? null,
      recepcion: m('recepcion')?.valor ?? null,
      armado: m('armado')?.valor ?? null,
      levantada: m('levantada')?.valor ?? null,
      ataque: m('ataque')?.valor ?? null,
      defensa: m('defensa')?.valor ?? null,
      pct_fisico: r.pct_fisico,
      alcance_sobre_estatura: m('alcance')?.derivado ?? null,
      salto_estatico: m('salto_estatico')?.valor ?? null,
      salto_carrera: m('salto_carrera')?.valor ?? null,
      salto_bloqueo: m('salto_bloqueo')?.valor ?? null,
    };
    for (const c of CALCULADAS) {
      const a = app[c.concepto];
      const e = f.calculadas[c.concepto];
      if (a === null && e === null) continue;
      if (a !== null && e !== null && Math.abs(a - e) <= TOLERANCIA_CRUCE) continue;
      out.push({ fila: f.fila, nombre: f.nombre, concepto: c.concepto, etiqueta: c.etiqueta, excel: e, app: a });
    }
  }
  return out;
}

// ---------------------------------------------------------------- lotes

/** Una fila del Excel ya confirmada contra un sujeto de la app. */
export interface Asignacion {
  fila: FilaExcel;
  subject_type: SubjectType;
  subject_id: string;
  team_id: string | null;
  /** Posición con la que queda el resultado (la del Excel o, si no trae, la que ya tenía). */
  posicionKey: string | null;
}

export interface Lote {
  prueba_clave: string;
  /** Parte (0, 1…) cuando una prueba pasa de 120 filas. */
  parte: number;
  filas: FilaLote[];
}

export interface Omitida {
  fila: number;
  nombre: string;
  prueba_clave: string;
  motivo: 'prueba_no_aplica' | 'falta_posicion' | 'prueba_desconocida' | 'solo_observacion';
}

/** Por prueba, las filas para bateria_guardar_lote (máx 120 por lote), en el orden de la batería. */
export function armarLotes(asignaciones: Asignacion[], pruebas: Prueba[]): { lotes: Lote[]; omitidas: Omitida[] } {
  const porClave = new Map(pruebas.filter((p) => p.activo !== false).map((p) => [p.clave, p]));
  const porPrueba = new Map<string, FilaLote[]>();
  const omitidas: Omitida[] = [];
  const vistos = new Set<string>();

  for (const a of asignaciones) {
    // Dos filas del Excel apuntando al mismo sujeto: gana la primera (la otra la avisa la pantalla).
    const k = `${a.subject_type}:${a.subject_id}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    const claves = new Set([...Object.keys(a.fila.capturas), ...Object.keys(a.fila.observaciones)]);
    for (const clave of claves) {
      const base = { fila: a.fila.fila, nombre: a.fila.nombre, prueba_clave: clave };
      const p = porClave.get(clave);
      if (!p) { omitidas.push({ ...base, motivo: 'prueba_desconocida' }); continue; }
      const valores = a.fila.capturas[clave];
      if (!valores) { omitidas.push({ ...base, motivo: 'solo_observacion' }); continue; }
      if (p.aplica_a) {
        if (!a.posicionKey) { omitidas.push({ ...base, motivo: 'falta_posicion' }); continue; }
        if (!p.aplica_a.includes(a.posicionKey)) { omitidas.push({ ...base, motivo: 'prueba_no_aplica' }); continue; }
      }
      const obs = a.fila.observaciones[clave];
      const fila: FilaLote = {
        subject_type: a.subject_type,
        subject_id: a.subject_id,
        valores,
        observacion: obs ? obs.slice(0, MAX_OBS_MEDICION) : null,
        team_id: a.team_id,
      };
      if (!porPrueba.has(clave)) porPrueba.set(clave, []);
      porPrueba.get(clave)!.push(fila);
    }
  }

  const orden = [...porPrueba.keys()].sort((x, y) => (porClave.get(x)!.orden - porClave.get(y)!.orden));
  const lotes: Lote[] = [];
  for (const clave of orden) {
    const filas = porPrueba.get(clave)!;
    for (let i = 0, parte = 0; i < filas.length; i += MAX_FILAS_LOTE, parte++) {
      lotes.push({ prueba_clave: clave, parte, filas: filas.slice(i, i + MAX_FILAS_LOTE) });
    }
  }
  return { lotes, omitidas };
}

/** Observación general recortada al máximo de la base. */
export function observacionGeneral(f: FilaExcel): string | null {
  return f.observacion ? f.observacion.slice(0, MAX_OBS_GENERAL) : null;
}
