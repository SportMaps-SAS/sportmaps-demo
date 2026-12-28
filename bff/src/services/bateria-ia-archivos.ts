/**
 * Batería F6 (spec docs/specs/bateria-de-pruebas.md §9b) — archivos que suben los clubes.
 *
 * Lógica PURA sobre bytes (sin base ni red), para probarla sin mocks:
 *   - parseMultipart: el BFF no tiene multer; con express.raw + este lector alcanza
 *     (hasta 5 archivos de 20 MB, §9b.1).
 *   - tipoReal: el tipo por FIRMA de bytes, nunca por la extensión ni por lo que diga
 *     el navegador (el bucket solo admite PDF, XLSX, DOCX, JPG, PNG, WebP y HEIC).
 *   - esExcelMonster: «sin IA primero» (§9b.1 paso 1). Si el archivo es la plantilla
 *     conocida de Monster, el frontend usa su parser determinístico
 *     (frontend/src/lib/bateria/importarExcel.ts) y no se gasta nada.
 *   - textoDeXlsx / textoDeDocx: Claude no lee Office; se le manda el texto.
 *   - imagenParaModelo: JPG ≤ 2000 px (la API rechaza imágenes grandes y HEIC).
 */
import sharp from 'sharp';
import { leerZip, ZipInvalidoError, type EntradaZip } from '../utils/zip-lector';

export const MAX_ARCHIVOS = 5;
export const MAX_BYTES_ARCHIVO = 20 * 1024 * 1024;
/** Cuerpo multipart entero: 5 × 20 MB + encabezados. */
export const MAX_BYTES_CUERPO = MAX_ARCHIVOS * MAX_BYTES_ARCHIVO + 1024 * 1024;

export const MIME = {
    pdf: 'application/pdf',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    heic: 'image/heic',
} as const;
export type MimePermitido = (typeof MIME)[keyof typeof MIME];
export const MIMES_PERMITIDOS: readonly string[] = Object.values(MIME);

// ─── multipart/form-data ─────────────────────────────────────────────────────

export interface ArchivoSubido {
    campo: string;
    nombre: string;
    /** Lo que dijo el navegador (solo informativo: manda tipoReal). */
    mimeDeclarado: string;
    datos: Buffer;
}

export interface CuerpoMultipart {
    campos: Record<string, string[]>;
    archivos: ArchivoSubido[];
}

export class MultipartInvalidoError extends Error {
    constructor(message: string) { super(message); this.name = 'MultipartInvalidoError'; }
}

export function boundaryDe(contentType: string | undefined): string | null {
    const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? '');
    const b = (m?.[1] ?? m?.[2] ?? '').trim();
    return b && b.length <= 200 ? b : null;
}

/** Lector mínimo de multipart/form-data (RFC 7578) sobre el cuerpo entero en memoria. */
export function parseMultipart(cuerpo: Buffer, boundary: string, opciones: { maxPartes?: number } = {}): CuerpoMultipart {
    const maxPartes = opciones.maxPartes ?? 40;
    const sep = Buffer.from(`--${boundary}`);
    const out: CuerpoMultipart = { campos: {}, archivos: [] };
    let pos = cuerpo.indexOf(sep);
    if (pos < 0) throw new MultipartInvalidoError('cuerpo sin separador');
    let partes = 0;
    while (pos >= 0) {
        pos += sep.length;
        // «--» después del separador = fin.
        if (cuerpo[pos] === 0x2d && cuerpo[pos + 1] === 0x2d) break;
        if (cuerpo[pos] === 0x0d && cuerpo[pos + 1] === 0x0a) pos += 2;
        const finEncabezado = cuerpo.indexOf('\r\n\r\n', pos);
        if (finEncabezado < 0) throw new MultipartInvalidoError('parte sin encabezados');
        const encabezados = cuerpo.subarray(pos, finEncabezado).toString('utf8');
        const inicioDatos = finEncabezado + 4;
        const siguiente = cuerpo.indexOf(Buffer.concat([Buffer.from('\r\n'), sep]), inicioDatos);
        if (siguiente < 0) throw new MultipartInvalidoError('parte sin cierre');
        const datos = cuerpo.subarray(inicioDatos, siguiente);
        if (++partes > maxPartes) throw new MultipartInvalidoError('demasiadas partes');

        const disp = /content-disposition:\s*form-data;([^\r\n]*)/i.exec(encabezados)?.[1] ?? '';
        const nombreCampo = /\bname="([^"]*)"/i.exec(disp)?.[1] ?? '';
        const nombreArchivo = /\bfilename\*?=(?:UTF-8'')?"?([^";\r\n]*)"?/i.exec(disp)?.[1];
        const tipo = /content-type:\s*([^\r\n;]+)/i.exec(encabezados)?.[1]?.trim() ?? '';
        if (nombreArchivo !== undefined) {
            let nombre = nombreArchivo;
            try { nombre = decodeURIComponent(nombreArchivo); } catch { /* tal cual */ }
            out.archivos.push({ campo: nombreCampo, nombre, mimeDeclarado: tipo, datos: Buffer.from(datos) });
        } else if (nombreCampo) {
            (out.campos[nombreCampo] ??= []).push(datos.toString('utf8'));
        }
        pos = siguiente + 2;
    }
    return out;
}

// ─── Tipo real ───────────────────────────────────────────────────────────────

function entradasZip(buf: Buffer): EntradaZip[] | null {
    try {
        return leerZip(buf, { maxEntradas: 20_000, maxBytesPorArchivo: 60 * 1024 * 1024 });
    } catch (err) {
        if (err instanceof ZipInvalidoError) return null;
        return null;
    }
}

/** Tipo del archivo por sus bytes, o null si no es uno que el bucket acepte. */
export function tipoReal(buf: Buffer): MimePermitido | null {
    if (buf.length < 12) return null;
    const ascii = (a: number, b: number) => buf.subarray(a, b).toString('latin1');
    if (ascii(0, 5) === '%PDF-') return MIME.pdf;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return MIME.jpeg;
    if (buf[0] === 0x89 && ascii(1, 4) === 'PNG') return MIME.png;
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return MIME.webp;
    if (ascii(4, 8) === 'ftyp' && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(ascii(8, 12))) return MIME.heic;
    if (buf[0] === 0x50 && buf[1] === 0x4b) {
        const nombres = new Set((entradasZip(buf) ?? []).map((e) => e.nombre));
        if (nombres.has('workbook.xml')) return MIME.xlsx;
        if (nombres.has('document.xml')) return MIME.docx;
    }
    return null;
}

/** Nombre seguro para la ruta del storage (sin carpetas, tildes ni símbolos raros). */
export function nombreSeguro(nombre: string): string {
    const base = String(nombre ?? '').split(/[\\/]/).pop() ?? '';
    const limpio = base.normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^[._]+/, '').slice(-120);
    return limpio || 'archivo';
}

// ─── XML de Office ───────────────────────────────────────────────────────────

function decodificarXml(s: string): string {
    return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
        .replace(/&amp;/g, '&');
}

function normalizarHoja(n: string): string {
    return n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Hojas de la plantilla de Monster (mismo listado que importarExcel.ts HOJAS_REQUERIDAS). */
export const HOJAS_MONSTER = ['Deportistas', 'Saque', 'Recepción', 'Armado', 'Levantada', 'Ataque', 'Defensa', 'Físicas', 'Saltos'] as const;

export function nombresDeHojas(buf: Buffer): string[] {
    const entradas = entradasZip(buf);
    const wb = entradas?.find((e) => e.nombre === 'workbook.xml');
    if (!wb) return [];
    let xml: string;
    try { xml = wb.leer().toString('utf8'); } catch { return []; }
    return [...xml.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((m) => decodificarXml(m[1]));
}

/**
 * ¿Es el Excel de la batería de Monster? Basta con que tenga TODAS sus hojas: si es la
 * versión vieja (sin temporada en H3), el parser del frontend da el mensaje claro.
 */
export function esExcelMonster(buf: Buffer): boolean {
    if (tipoReal(buf) !== MIME.xlsx) return false;
    const hojas = new Set(nombresDeHojas(buf).map(normalizarHoja));
    return HOJAS_MONSTER.every((h) => hojas.has(normalizarHoja(h)));
}

const MAX_TEXTO = 150_000;

/** Texto de un XLSX: «## Hoja» y una línea por fila con «A1=valor». Sin fórmulas. */
export function textoDeXlsx(buf: Buffer): string {
    const entradas = entradasZip(buf) ?? [];
    const leer = (n: string) => {
        const e = entradas.find((x) => x.nombre === n);
        try { return e ? e.leer().toString('utf8') : ''; } catch { return ''; }
    };
    const compartidas = [...leer('sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)]
        .map((m) => decodificarXml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
    const hojas = nombresDeHojas(buf);
    const partes: string[] = [];
    const archivosHoja = entradas.map((e) => e.nombre).filter((n) => /^sheet\d+\.xml$/.test(n))
        .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
    archivosHoja.forEach((archivo, i) => {
        const xml = leer(archivo);
        partes.push(`## Hoja ${hojas[i] ?? archivo}`);
        for (const fila of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
            const celdas: string[] = [];
            for (const c of fila[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
                const attrs = c[1];
                const cuerpo = c[2] ?? '';
                const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1] ?? '?';
                const t = /\bt="([^"]+)"/.exec(attrs)?.[1];
                let v = /<v>([\s\S]*?)<\/v>/.exec(cuerpo)?.[1];
                if (t === 's' && v !== undefined) v = compartidas[Number(v)] ?? '';
                else if (t === 'inlineStr') v = [...cuerpo.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('');
                if (v === undefined || v === '') continue;
                celdas.push(`${ref}=${decodificarXml(v).replace(/\s+/g, ' ').trim()}`);
            }
            if (celdas.length) partes.push(celdas.join(' | '));
        }
    });
    return partes.join('\n').slice(0, MAX_TEXTO);
}

/** Texto de un DOCX: un párrafo por línea. */
export function textoDeDocx(buf: Buffer): string {
    const e = (entradasZip(buf) ?? []).find((x) => x.nombre === 'document.xml');
    if (!e) return '';
    let xml = '';
    try { xml = e.leer().toString('utf8'); } catch { return ''; }
    return decodificarXml(xml.replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, ''))
        .replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXTO);
}

// ─── Bloques para el modelo ──────────────────────────────────────────────────

export type BloqueArchivo =
    | { tipo: 'pdf'; nombre: string; base64: string }
    | { tipo: 'imagen'; nombre: string; mime: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string }
    | { tipo: 'texto'; nombre: string; texto: string };

export class ArchivoIlegibleError extends Error {
    constructor(message: string) { super(message); this.name = 'ArchivoIlegibleError'; }
}

/** Foto → JPG de ≤ 2000 px por lado (orientación EXIF aplicada). HEIC si sharp lo lee. */
export async function imagenParaModelo(buf: Buffer): Promise<Buffer> {
    try {
        return await sharp(buf, { limitInputPixels: 80_000_000 })
            .rotate()
            .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 85 })
            .toBuffer();
    } catch {
        throw new ArchivoIlegibleError('No pudimos leer la foto. Envíala en JPG o PNG.');
    }
}

/** Un archivo del bucket → lo que se le manda al modelo. */
export async function bloqueDe(nombre: string, buf: Buffer): Promise<BloqueArchivo> {
    const tipo = tipoReal(buf);
    if (tipo === MIME.pdf) return { tipo: 'pdf', nombre, base64: buf.toString('base64') };
    if (tipo === MIME.xlsx) {
        const texto = textoDeXlsx(buf);
        if (!texto) throw new ArchivoIlegibleError(`El Excel «${nombre}» está vacío o no se pudo leer.`);
        return { tipo: 'texto', nombre, texto };
    }
    if (tipo === MIME.docx) {
        const texto = textoDeDocx(buf);
        if (!texto) throw new ArchivoIlegibleError(`El documento «${nombre}» está vacío o no se pudo leer.`);
        return { tipo: 'texto', nombre, texto };
    }
    if (tipo === MIME.jpeg || tipo === MIME.png || tipo === MIME.webp || tipo === MIME.heic) {
        const jpg = await imagenParaModelo(buf);
        return { tipo: 'imagen', nombre, mime: 'image/jpeg', base64: jpg.toString('base64') };
    }
    throw new ArchivoIlegibleError(`No sabemos leer «${nombre}».`);
}

/** Bytes aproximados que viajan al modelo (para el tope de la petición). */
export function pesoDeBloques(bloques: BloqueArchivo[]): number {
    return bloques.reduce((s, b) => s + (b.tipo === 'texto' ? Buffer.byteLength(b.texto) : b.base64.length), 0);
}
