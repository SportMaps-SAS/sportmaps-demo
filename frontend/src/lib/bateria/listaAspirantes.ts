/**
 * Batería de pruebas — lista de aspirantes que trae la escuela (Excel).
 *
 * No hay plantilla: se busca la fila de encabezados en las primeras filas y se
 * reconocen las columnas por su nombre, con tolerancia («Nombre completo»,
 * «Fecha de nacimiento» o «Año», «Sexo»/«Género»/«Rama», «Celular»/«Teléfono»/
 * «WhatsApp», «Documento»/«Cédula»/«TI», «Posición»). La única obligatoria es la
 * del nombre; «Nombres» + «Apellidos» separados se juntan.
 *
 * Todo es PURO salvo leerListaAspirantes(), que carga exceljs bajo demanda.
 * El archivo no se guarda: se lee en el navegador y se descarta. Lo que se crea lo
 * valida otra vez la base (bateria_registrar_aspirantes_lote).
 */
import type { Posicion, Sexo } from './types';
import { normalizarSexo } from './calculo';
import { fechaDeCelda, valorPlano } from './importarExcel';
import { normalizarNombrePersona } from '@/lib/nombreParecido';

export const MAX_FILAS_LISTA = 500;
const FILAS_PARA_ENCABEZADO = 10;
const MAX_FILAS_LEIDAS = 2000;

export type CampoLista = 'nombre' | 'apellidos' | 'fecha' | 'anio' | 'sexo' | 'telefono' | 'documento' | 'posicion';

/** Lo que va a la RPC, una por persona. `fila` = número de fila del Excel. */
export interface FilaListaAspirante {
  fila: number;
  nombre: string;
  fecha_nacimiento: string | null;
  anio: number | null;
  sexo: Sexo | null;
  telefono: string | null;
  documento: string | null;
  posicion_key: string | null;
}

export interface ProblemaFila {
  fila: number;
  motivo: string;
}

export interface LecturaLista {
  /** Campo → encabezado tal como venía en el Excel. */
  columnas: Partial<Record<CampoLista, string>>;
  filaEncabezado: number;
  filas: FilaListaAspirante[];
  /** Filas que NO se van a subir. */
  errores: ProblemaFila[];
  /** Se suben, pero sin el dato que no se entendió. */
  avisos: ProblemaFila[];
}

export class ListaInvalidaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ListaInvalidaError';
  }
}

// ---------------------------------------------------------------- encabezados

const norm = (v: unknown): string =>
  normalizarNombrePersona(String(v ?? '')).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Encabezado → campo. El orden importa: «fecha de nacimiento» antes que «año». */
export function campoDeEncabezado(texto: unknown): CampoLista | null {
  const t = norm(texto);
  if (!t) return null;
  if (/^apellidos?$/.test(t)) return 'apellidos';
  if (/fecha/.test(t) && /nac/.test(t)) return 'fecha';
  if (/^(f nac|fec nac|nacimiento|fecha nacimiento|fnac)$/.test(t)) return 'fecha';
  if (/^(ano|anio|ano nacimiento|ano de nacimiento|anio de nacimiento|ano nac|nacido en|anos? nac)$/.test(t)) return 'anio';
  if (/^(sexo|genero|rama|sexo genero|genero sexo)$/.test(t)) return 'sexo';
  if (/(celular|telefono|whatsapp|movil|^tel$|^cel$|numero de contacto|contacto)/.test(t)) return 'telefono';
  // El documento del acudiente no es el del aspirante.
  if (/(documento|cedula|identificacion|^doc$|^ti$|^cc$|^nuip$|tarjeta de identidad|no doc|numero doc)/.test(t)
      && !/(acudiente|padre|madre|tutor|responsable)/.test(t)) return 'documento';
  if (/posicion/.test(t)) return 'posicion';
  if (/^(nombres?|nombre completo|nombres y apellidos|nombre y apellidos?|deportista|jugador(a)?|aspirante|nombre del deportista|nombre del jugador|nombre del aspirante|atleta)$/.test(t)) {
    return 'nombre';
  }
  return null;
}

/** Busca en las primeras filas la que tiene la columna del nombre y más encabezados reconocidos. */
export function detectarEncabezados(matriz: unknown[][]): { fila: number; mapa: Map<number, CampoLista>; textos: Partial<Record<CampoLista, string>> } | null {
  let mejor: { fila: number; mapa: Map<number, CampoLista>; textos: Partial<Record<CampoLista, string>> } | null = null;
  for (let i = 0; i < Math.min(matriz.length, FILAS_PARA_ENCABEZADO); i++) {
    const mapa = new Map<number, CampoLista>();
    const textos: Partial<Record<CampoLista, string>> = {};
    (matriz[i] ?? []).forEach((celda, c) => {
      const plano = valorPlano(celda);
      const campo = campoDeEncabezado(plano);
      if (!campo || textos[campo]) return; // la primera columna de cada campo gana
      mapa.set(c, campo);
      textos[campo] = String(plano).trim();
    });
    if (!textos.nombre) continue;
    if (!mejor || mapa.size > mejor.mapa.size) mejor = { fila: i, mapa, textos };
  }
  return mejor;
}

// ---------------------------------------------------------------- valores

function texto(v: unknown): string | null {
  const p = valorPlano(v);
  if (p === null || p === undefined) return null;
  if (p instanceof Date) return p.toISOString().slice(0, 10);
  const t = String(p).trim();
  return t === '' ? null : t;
}

/** Sexo tolerante: «M», «Femenino», «Fem.», «Damas», «Varones»… */
export function sexoDeTexto(v: string | null): Sexo | null {
  if (!v) return null;
  const directo = normalizarSexo(v);
  if (directo) return directo;
  const t = norm(v);
  if (/^(fem|dama|mujer|nina|chica)/.test(t)) return 'F';
  if (/^(masc|varon|hombre|nino|chico|caballero)/.test(t)) return 'M';
  return null;
}

/** Celular en dígitos (7–20) o null. */
export function telefonoDeTexto(v: string | null): string | null {
  if (!v || /[a-z]/i.test(v)) return null;
  const d = v.replace(/\D/g, '');
  return d.length >= 7 && d.length <= 20 ? d : null;
}

/** Palabra en femenino → masculino: «armadora» → armador, «opuesta» → opuesto. «punta» no cambia. */
function aMasculino(w: string): string {
  if (w.length < 4 || w === 'punta') return w;
  if (/ora$/.test(w)) return w.slice(0, -1);
  if (/a$/.test(w)) return `${w.slice(0, -1)}o`;
  return w;
}

/**
 * Otros nombres comunes de una posición → position_key. Solo se usan si el club tiene
 * esa clave, así que no inventan posiciones de otro deporte.
 */
const SINONIMOS_POSICION: Record<string, string> = {
  receptor: 'punta', 'punta receptor': 'punta', 'atacante punta': 'punta', 'atacante de punta': 'punta',
  colocador: 'armador', levantador: 'armador', 'armador pasador': 'armador',
  'central bloqueador': 'central', bloqueador: 'central', 'bloqueador central': 'central',
  'atacante opuesto': 'opuesto', 'universal': 'opuesto',
  'n a': 'sin_posicion', na: 'sin_posicion', ninguna: 'sin_posicion', 'no tiene': 'sin_posicion',
  'aun no tengo posicion': 'sin_posicion', 'sin definir': 'sin_posicion',
};

/**
 * Texto de posición → position_key del deporte, o null. Acepta la clave, el nombre del
 * club o la sigla, en masculino o femenino («Armadora», «Opuesta», «Armador/a»,
 * «Armador(a)»), y nombres comunes («Punta receptora», «Colocadora»).
 */
export function posicionDeTexto(v: string | null, posiciones: Posicion[]): string | null {
  if (!v) return null;
  const crudo = norm(v.replace(/\([^)]*\)/g, ''));
  // «armador a» (venía de «Armador/a») → «armador».
  const t = crudo.replace(/ (a|o|as|os)$/, '');
  if (!t) return null;
  const masc = t.split(' ').map(aMasculino).join(' ');
  // El texto crudo también: «N/A» queda «n a» y el recorte de arriba lo dejaría en «n».
  const candidatos = [...new Set([t, masc, crudo])];
  const coincide = (x: string) => posiciones.find((p) =>
    p.position_key === x.replace(/ /g, '_') || norm(p.nombre) === x || (p.sigla && norm(p.sigla) === x));
  for (const x of candidatos) {
    const p = coincide(x);
    if (p) return p.position_key;
  }
  for (const x of candidatos) {
    const k = SINONIMOS_POSICION[x];
    if (k && posiciones.some((p) => p.position_key === k)) return k;
  }
  return null;
}

/** Año de nacimiento (número o texto de 4 cifras) válido, o null. */
function anioValido(n: number, hoy: string): boolean {
  return Number.isInteger(n) && n >= 1930 && n <= Number(hoy.slice(0, 4));
}

// ---------------------------------------------------------------- lectura

/**
 * Lee la matriz de celdas (fila 0 = fila 1 del Excel). PURO: lo usan
 * leerListaAspirantes y los tests. Lanza ListaInvalidaError si no hay columna de nombre.
 */
export function leerFilasLista(matriz: unknown[][], posiciones: Posicion[], hoy = new Date().toISOString().slice(0, 10)): LecturaLista {
  const enc = detectarEncabezados(matriz);
  if (!enc) {
    throw new ListaInvalidaError(
      'No encontramos la columna del nombre. La primera fila con datos debe tener los títulos, por ejemplo: Nombre · Fecha de nacimiento · Sexo · Celular · Documento · Posición.',
    );
  }
  const col = (campo: CampoLista): number | undefined => [...enc.mapa].find(([, c]) => c === campo)?.[0];
  const cNombre = col('nombre')!;
  const cApellidos = col('apellidos');
  const cFecha = col('fecha');
  const cAnio = col('anio');
  const cSexo = col('sexo');
  const cTel = col('telefono');
  const cDoc = col('documento');
  const cPos = col('posicion');

  const filas: FilaListaAspirante[] = [];
  const errores: ProblemaFila[] = [];
  const avisos: ProblemaFila[] = [];

  for (let i = enc.fila + 1; i < matriz.length; i++) {
    const r = matriz[i] ?? [];
    const fila = i + 1;
    const nombreBase = texto(r[cNombre]);
    const apellidos = cApellidos !== undefined ? texto(r[cApellidos]) : null;
    const nombre = [nombreBase, apellidos].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const resto = [cFecha, cAnio, cSexo, cTel, cDoc, cPos].some((c) => c !== undefined && texto(r[c]) !== null);
    if (!nombre && !resto) continue; // fila vacía

    const motivos: string[] = [];
    if (nombre.length < 2) motivos.push('Falta el nombre');
    else if (nombre.length > 140) motivos.push('El nombre pasa de 140 letras');

    // Fecha: Date / serial / dd/mm/aaaa; si es un año suelto, va como año.
    let fecha: string | null = null;
    let anio: number | null = null;
    if (cFecha !== undefined) {
      const crudo = valorPlano(r[cFecha]);
      const comoNumero = typeof crudo === 'number' ? crudo : /^\s*\d{4}\s*$/.test(String(crudo ?? '')) ? Number(crudo) : null;
      if (comoNumero !== null && comoNumero >= 1900 && comoNumero <= 2100) {
        if (anioValido(comoNumero, hoy)) anio = comoNumero;
        else motivos.push('Año de nacimiento inválido');
      } else {
        const f = fechaDeCelda(crudo);
        if (f === 'invalido') motivos.push('Fecha de nacimiento inválida (usa dd/mm/aaaa)');
        else if (f && (f < '1930-01-01' || f > hoy)) motivos.push('Fecha de nacimiento fuera de rango');
        else fecha = f;
      }
    }
    if (!fecha && anio === null && cAnio !== undefined) {
      const t = texto(r[cAnio]);
      if (t) {
        const n = Number(t);
        if (anioValido(n, hoy)) anio = n;
        else motivos.push('Año de nacimiento inválido');
      }
    }

    const sexoTxt = cSexo !== undefined ? texto(r[cSexo]) : null;
    const sexo = sexoDeTexto(sexoTxt);
    if (sexoTxt && !sexo) avisos.push({ fila, motivo: `Sexo «${sexoTxt}» no reconocido: queda sin sexo` });

    const telTxt = cTel !== undefined ? texto(r[cTel]) : null;
    const telefono = telefonoDeTexto(telTxt);
    if (telTxt && !telefono) avisos.push({ fila, motivo: `Celular «${telTxt}» no es un número: queda sin celular` });

    const documento = cDoc !== undefined ? texto(r[cDoc]) : null;
    if (documento && documento.length > 30) motivos.push('El documento pasa de 30 caracteres');

    const posTxt = cPos !== undefined ? texto(r[cPos]) : null;
    const posicion_key = posicionDeTexto(posTxt, posiciones);
    if (posTxt && !posicion_key && !/^(aun )?(no|sin|ninguna)/.test(norm(posTxt))) {
      avisos.push({ fila, motivo: `Posición «${posTxt}» no reconocida: queda sin posición` });
    }

    if (motivos.length) {
      errores.push({ fila, motivo: motivos.join('; ') });
      continue;
    }
    filas.push({ fila, nombre, fecha_nacimiento: fecha, anio: fecha ? null : anio, sexo, telefono, documento, posicion_key });
  }

  return { columnas: enc.textos, filaEncabezado: enc.fila + 1, filas, errores, avisos };
}

/** Lo mínimo de exceljs que se usa (las funciones puras no dependen del paquete). */
interface HojaConFilas {
  name: string;
  rowCount: number;
  columnCount: number;
  getRow(n: number): { getCell(c: number): { value: unknown } };
}

/** Matriz de celdas de una hoja (fila 0 = fila 1). */
export function matrizDeHoja(ws: HojaConFilas): unknown[][] {
  const filas = Math.min(ws.rowCount, MAX_FILAS_LEIDAS);
  const columnas = Math.min(ws.columnCount, 40);
  const out: unknown[][] = [];
  for (let f = 1; f <= filas; f++) {
    const row = ws.getRow(f);
    const celdas: unknown[] = [];
    for (let c = 1; c <= columnas; c++) celdas.push(row.getCell(c).value);
    out.push(celdas);
  }
  return out;
}

/** Lee el archivo EN EL NAVEGADOR: la primera hoja que tenga la columna del nombre. */
export async function leerListaAspirantes(file: File | ArrayBuffer, posiciones: Posicion[]): Promise<LecturaLista> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const buf = typeof (file as File).arrayBuffer === 'function' ? await (file as File).arrayBuffer() : (file as ArrayBuffer);
  try {
    await wb.xlsx.load(buf);
  } catch {
    throw new ListaInvalidaError('No se pudo abrir el archivo como Excel (.xlsx). Si es .xls o .csv, guárdalo como .xlsx.');
  }
  let primerError: unknown = null;
  for (const ws of wb.worksheets as unknown as HojaConFilas[]) {
    try {
      return leerFilasLista(matrizDeHoja(ws), posiciones);
    } catch (e) {
      primerError ??= e;
    }
  }
  throw primerError ?? new ListaInvalidaError('El archivo no tiene hojas.');
}

// ---------------------------------------------------------------- resultados en palabras

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export interface ResultadoTraer { creados: number; ya_estaban: number; sin_datos: number; total: number; descartadas?: number; sede_ambigua?: number }
export interface ResultadoLote { creados: number; ya_estaban: number; errores: ProblemaFila[] }

/** «Listo: 5 aspirantes nuevos y 2 que ya estaban.» */
/** Inscripciones viejas que solo dicen la sede, y esa sede la comparten dos convocatorias. */
function avisoSedeAmbigua(n?: number): string {
  return n
    ? ` ${plural(n, 'inscripción vieja solo dice la sede', 'inscripciones viejas solo dicen la sede')} y esa sede tiene más de una convocatoria: ${n === 1 ? 'agrégala' : 'agrégalas'} a mano si ${n === 1 ? 'es' : 'son'} de esta.`
    : '';
}

export function resumenTraer(r: ResultadoTraer): string {
  if (r.total === 0) {
    const base = r.descartadas
      ? `No hay inscritos para traer: ${plural(r.descartadas, 'inscripción está descartada', 'inscripciones están descartadas')}.`
      : 'Todavía no hay inscritos en esta convocatoria.';
    return base + avisoSedeAmbigua(r.sede_ambigua);
  }
  const partes = [`Listo: ${plural(r.creados, 'aspirante nuevo', 'aspirantes nuevos')}`];
  if (r.ya_estaban) partes.push(`${plural(r.ya_estaban, 'ya estaba', 'ya estaban')} en la lista`);
  let txt = partes.join(' y ') + '.';
  if (r.sin_datos) txt += ` ${plural(r.sin_datos, 'inscripción no trae', 'inscripciones no traen')} el nombre: no se pudo pasar.`;
  if (r.descartadas) txt += ` Las descartadas (${r.descartadas}) no se traen.`;
  return txt + avisoSedeAmbigua(r.sede_ambigua);
}

export function resumenLote(r: ResultadoLote): string {
  const partes = [`Listo: ${plural(r.creados, 'aspirante nuevo', 'aspirantes nuevos')}`];
  if (r.ya_estaban) partes.push(`${plural(r.ya_estaban, 'ya estaba', 'ya estaban')} en la lista`);
  let txt = partes.join(' y ') + '.';
  if (r.errores.length) txt += ` ${plural(r.errores.length, 'fila no se subió', 'filas no se subieron')}.`;
  return txt;
}
