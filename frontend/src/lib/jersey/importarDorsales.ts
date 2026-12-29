/**
 * Dorsales — lector del Excel «NÚMEROS YA ESCOGIDOS POR CATEGORIA» (spec numeros-de-dorsal §3).
 *
 * Forma del archivo (Monster, 2026): una fila de encabezado con «CATEGORÍA» en una celda y,
 * a su derecha, un nombre de categoría por columna; debajo de cada nombre, los números ya
 * escogidos, uno por celda. Puede traer texto suelto («ACTUALIZADO 25 DE SEPTIEMBRE…»).
 * NO trae nombres de personas: los números entran como «reservados» y la escuela los asigna.
 *
 * Todo es PURO salvo leerExcelDorsales(), que carga exceljs bajo demanda y lee en el
 * navegador (el archivo no se sube a ningún lado). Lo que sale va a
 * POST /api/v1/jersey-numbers/import/plan.
 */
import { numeroDeCelda, valorPlano } from '@/lib/bateria/importarExcel';

export interface CategoriaDorsales {
  name: string;
  /** Tal como están en la columna (puede haber repetidos: el plan los reporta). */
  numbers: number[];
}

export interface LecturaDorsales {
  categorias: CategoriaDorsales[];
  /** Texto tipo «ACTUALIZADO 25 DE SEPTIEMBRE 9:00PM», si el archivo lo trae. */
  actualizado: string | null;
  avisos: string[];
}

export class ExcelDorsalesInvalidoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExcelDorsalesInvalidoError';
  }
}

export const MAX_DORSAL = 999;

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

function texto(v: unknown): string | null {
  const p = valorPlano(v);
  if (p === null || p === undefined || p instanceof Date) return null;
  const t = String(p).replace(/\s+/g, ' ').trim();
  return t === '' ? null : t;
}

/** `filas[r][c]`: matriz de celdas ya «planas» o crudas de exceljs. */
export function leerMatrizDorsales(filas: unknown[][]): LecturaDorsales {
  // 1. Fila de encabezado: la que tiene una celda «CATEGORÍA».
  let filaEnc = -1;
  let colEnc = -1;
  for (let r = 0; r < filas.length && filaEnc < 0; r += 1) {
    for (let c = 0; c < (filas[r]?.length ?? 0); c += 1) {
      const t = texto(filas[r][c]);
      if (t && sinTildes(t) === 'categoria') {
        filaEnc = r;
        colEnc = c;
        break;
      }
    }
  }
  if (filaEnc < 0) {
    throw new ExcelDorsalesInvalidoError(
      'No encontré la fila de encabezado: busco una celda que diga «CATEGORÍA» y, a su derecha, el nombre de cada categoría.',
    );
  }

  const avisos: string[] = [];
  let actualizado: string | null = null;
  const categorias: CategoriaDorsales[] = [];

  // 2. Cada celda con texto a la derecha del encabezado es una categoría.
  const ancho = Math.max(...filas.map((f) => f?.length ?? 0));
  for (let c = colEnc + 1; c < ancho; c += 1) {
    const name = texto(filas[filaEnc][c]);
    if (!name) continue;
    const numbers: number[] = [];
    for (let r = filaEnc + 1; r < filas.length; r += 1) {
      const celda = filas[r]?.[c];
      const n = numeroDeCelda(celda);
      if (n === null) continue;
      if (n === 'invalido') {
        const t = texto(celda);
        if (t && /actualizad/i.test(t)) actualizado = t; // nota al pie, no un número
        else if (t) avisos.push(`«${name}»: «${t}» no es un número y se ignoró.`);
        continue;
      }
      if (!Number.isInteger(n) || n < 0 || n > MAX_DORSAL) {
        avisos.push(`«${name}»: ${n} no es un dorsal válido (entero de 0 a ${MAX_DORSAL}) y se ignoró.`);
        continue;
      }
      numbers.push(n);
    }
    if (numbers.length === 0) avisos.push(`«${name}» no trae números.`);
    categorias.push({ name, numbers });
  }

  // 3. La nota «ACTUALIZADO…» puede estar en una columna sin categoría.
  if (!actualizado) {
    for (let r = filaEnc + 1; r < filas.length && !actualizado; r += 1) {
      for (const celda of filas[r] ?? []) {
        const t = texto(celda);
        if (t && /actualizad/i.test(t)) {
          actualizado = t;
          break;
        }
      }
    }
  }

  if (categorias.length === 0) {
    throw new ExcelDorsalesInvalidoError('El encabezado no trae categorías a la derecha de «CATEGORÍA».');
  }

  // 4. Nombres de categoría repetidos: el plan los confundiría.
  const vistos = new Set<string>();
  for (const cat of categorias) {
    const k = sinTildes(cat.name);
    if (vistos.has(k)) avisos.push(`La categoría «${cat.name}» aparece más de una vez.`);
    vistos.add(k);
  }

  return { categorias, actualizado, avisos };
}

/** Lee el archivo EN EL NAVEGADOR (primera hoja). exceljs se carga solo cuando hace falta. */
export async function leerExcelDorsales(file: File | ArrayBuffer): Promise<LecturaDorsales> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const buf = typeof (file as File).arrayBuffer === 'function' ? await (file as File).arrayBuffer() : (file as ArrayBuffer);
  try {
    await wb.xlsx.load(buf);
  } catch {
    throw new ExcelDorsalesInvalidoError('No se pudo abrir el archivo como Excel (.xlsx).');
  }
  const hoja = wb.worksheets[0];
  if (!hoja) throw new ExcelDorsalesInvalidoError('El Excel no tiene hojas.');
  const filas: unknown[][] = [];
  hoja.eachRow({ includeEmpty: true }, (fila, r) => {
    const cels: unknown[] = [];
    fila.eachCell({ includeEmpty: true }, (cel, c) => {
      cels[c - 1] = cel.value;
    });
    filas[r - 1] = cels;
  });
  return leerMatrizDorsales(filas);
}
