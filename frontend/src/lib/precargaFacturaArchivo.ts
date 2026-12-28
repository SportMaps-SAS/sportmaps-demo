/**
 * Archivo de la escuela (.xlsx / .csv) → filas para la precarga de datos de
 * factura (POST /api/v1/invoicing/precarga/school/:schoolId).
 *
 * PURO salvo `leerHojas`, que carga exceljs bajo demanda. Las columnas se
 * detectan por ENCABEZADO (sin tildes, minúsculas, «contiene»), así sirve el
 * formulario de Google de Monster y cualquier planilla con nombres parecidos.
 * Se leen TODAS las hojas que tengan encabezado de deportista.
 *
 * El casado con pagadores lo hace el BFF; acá solo se mapea. Spec:
 * docs/specs/factura-electronica-precarga-y-confirmacion.md
 */

import type { FilaArchivoFactura } from '@/lib/api/invoicing';
import { splitTable } from '@/lib/tournamentPlayers';

export type ClaveColumna = keyof FilaArchivoFactura | 'tipoDocDeportista';

/** Topes del esquema del BFF (FilaArchivoSchema): más largo = 400. */
const TOPE: Record<keyof FilaArchivoFactura, number> = {
    docDeportista: 40, nombreDeportista: 200, telefono: 40, correo: 254, tipoDocumento: 60,
    numeroDocumento: 40, nombreFactura: 200, correoFactura: 254, direccion: 200, ciudadDane: 10,
};

/** Máximo de filas por envío (PrecargaSchema.filas.max). */
export const MAX_FILAS_PRECARGA = 5000;

export function normalizarEncabezado(h: string): string {
    return String(h ?? '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().replace(/\s+/g, ' ').trim();
}

const PAGADOR = /acudiente|pagador|responsable/;

/**
 * Encabezado → campo. `especifica` = la columna dice de quién es el dato;
 * las genéricas (un «Celular» suelto) solo se usan si no hay una específica.
 */
export function clasificarEncabezado(h: string): { clave: ClaveColumna; especifica: boolean } | null {
    const s = normalizarEncabezado(h);
    if (!s || /foto|imagen|adjunt/.test(s)) return null;

    if (s.includes('deportista')) {
        if (s.includes('tipo de documento')) return { clave: 'tipoDocDeportista', especifica: true };
        if (s.includes('documento')) return { clave: 'docDeportista', especifica: true };
        if (s.includes('nombre')) return { clave: 'nombreDeportista', especifica: true };
        return null;
    }
    if (PAGADOR.test(s)) {
        if (s.includes('tipo de documento')) return { clave: 'tipoDocumento', especifica: true };
        if (s.includes('documento') || s.includes('cedula')) return { clave: 'numeroDocumento', especifica: true };
        if (s.includes('nombre')) return { clave: 'nombreFactura', especifica: true };
        if (/celular|telefono|whatsapp/.test(s)) return { clave: 'telefono', especifica: true };
        if (/correo|e-?mail/.test(s)) return { clave: 'correo', especifica: true };
        if (s.includes('direccion')) return { clave: 'direccion', especifica: true };
        return null;
    }
    if (s.includes('a nombre de')) return { clave: 'nombreFactura', especifica: true };
    // «Dirección de correo electrónico» (Google Forms) es un correo, no una dirección.
    if (/correo|e-?mail/.test(s)) return { clave: 'correo', especifica: false };
    if (s.includes('direccion')) return { clave: 'direccion', especifica: false };
    if (/celular|telefono|whatsapp/.test(s)) return { clave: 'telefono', especifica: false };
    if (/\bdane\b/.test(s)) return { clave: 'ciudadDane', especifica: false };
    return null;
}

/** Índice de columna por campo (la primera específica gana; si no, la primera genérica). */
export function mapearEncabezados(encabezados: string[]): Partial<Record<ClaveColumna, number>> {
    const out: Partial<Record<ClaveColumna, number>> = {};
    const especifica = new Set<ClaveColumna>();
    encabezados.forEach((h, i) => {
        const c = clasificarEncabezado(h);
        if (!c) return;
        if (out[c.clave] === undefined || (c.especifica && !especifica.has(c.clave))) {
            out[c.clave] = i;
            if (c.especifica) especifica.add(c.clave);
        }
    });
    return out;
}

const tieneDeportista = (m: Partial<Record<ClaveColumna, number>>) =>
    m.docDeportista !== undefined || m.nombreDeportista !== undefined;

/** ¿El tipo de documento del deportista es de adulto (cédula)? */
export function esDocumentoDeAdulto(tipo: string | undefined): boolean {
    const s = normalizarEncabezado(tipo ?? '');
    return s.includes('cedula') || /^c\.?\s?[ce]\.?$/.test(s);
}

export interface FilaConOrigen {
    fila: FilaArchivoFactura;
    hoja: string;
    /** Fila del archivo (1 = primera fila de la hoja). */
    numero: number;
}

/**
 * Tabla de una hoja → filas. Busca el encabezado en las primeras 10 filas; si
 * no tiene columna de deportista, la hoja no se usa (null).
 */
export function filasDeTabla(tabla: string[][], hoja: string): FilaConOrigen[] | null {
    const idxEnc = tabla.slice(0, 10).findIndex((r) => tieneDeportista(mapearEncabezados(r)));
    if (idxEnc < 0) return null;
    const m = mapearEncabezados(tabla[idxEnc]);
    const out: FilaConOrigen[] = [];
    for (let i = idxEnc + 1; i < tabla.length; i++) {
        const r = tabla[i];
        const val = (c: ClaveColumna) => {
            const k = m[c];
            return k === undefined ? '' : String(r[k] ?? '').trim();
        };
        const f: FilaArchivoFactura = {};
        const poner = (k: keyof FilaArchivoFactura, v: string) => {
            if (v) f[k] = v.slice(0, TOPE[k]);
        };
        poner('docDeportista', val('docDeportista'));
        poner('nombreDeportista', val('nombreDeportista'));
        poner('telefono', val('telefono'));
        poner('correo', val('correo'));
        poner('correoFactura', val('correo'));
        poner('direccion', val('direccion'));
        poner('ciudadDane', val('ciudadDane'));
        poner('tipoDocumento', val('tipoDocumento'));
        poner('numeroDocumento', val('numeroDocumento'));
        poner('nombreFactura', val('nombreFactura'));
        // Deportista adulto (cédula): el pagador es él mismo.
        const tipoDep = val('tipoDocDeportista');
        if (esDocumentoDeAdulto(tipoDep) && f.docDeportista) {
            poner('tipoDocumento', tipoDep);
            poner('numeroDocumento', f.docDeportista);
            if (f.nombreDeportista) poner('nombreFactura', f.nombreDeportista);
        }
        if (!f.docDeportista && !f.nombreDeportista && !f.telefono && !f.correo) continue;
        out.push({ fila: f, hoja, numero: i + 1 });
    }
    return out;
}

export interface ArchivoLeido {
    filas: FilaConOrigen[];
    /** Hojas usadas (con encabezado de deportista). */
    hojasUsadas: string[];
    /** Hojas que no tenían encabezado reconocible. */
    hojasIgnoradas: string[];
}

export function filasDeHojas(hojas: Array<{ nombre: string; tabla: string[][] }>): ArchivoLeido {
    const out: ArchivoLeido = { filas: [], hojasUsadas: [], hojasIgnoradas: [] };
    for (const h of hojas) {
        const filas = filasDeTabla(h.tabla, h.nombre);
        if (filas === null) { out.hojasIgnoradas.push(h.nombre); continue; }
        out.hojasUsadas.push(h.nombre);
        out.filas.push(...filas);
    }
    return out;
}

function textoDeCelda(v: unknown): string {
    if (v == null) return '';
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'object') {
        const o = v as Record<string, unknown>;
        if (Array.isArray(o.richText)) return (o.richText as Array<{ text?: string }>).map((t) => t.text ?? '').join('');
        if ('text' in o) return textoDeCelda(o.text);
        if ('result' in o) return textoDeCelda(o.result);
        if ('error' in o) return '';
        return '';
    }
    return String(v);
}

/** .xlsx → todas sus hojas como tablas de texto; .csv → una sola hoja. */
export async function leerHojas(file: File): Promise<Array<{ nombre: string; tabla: string[][] }>> {
    if (/\.(csv|txt|tsv)$/i.test(file.name) || file.type === 'text/csv') {
        return [{ nombre: file.name, tabla: splitTable(await file.text()) }];
    }
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    return wb.worksheets.map((ws) => {
        const tabla: string[][] = [];
        ws.eachRow({ includeEmpty: true }, (row) => {
            tabla[row.number - 1] = Array.from((row.values as unknown[]).slice(1), textoDeCelda);
        });
        // Filas vacías intermedias quedan como huecos: se rellenan para que el
        // número de fila coincida con el del archivo.
        return { nombre: ws.name, tabla: Array.from(tabla, (r) => r ?? []) };
    });
}
