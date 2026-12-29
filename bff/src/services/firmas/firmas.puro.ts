/**
 * firmas.puro — piezas sin efectos de la firma electrónica
 * (spec docs/specs/documentos-y-firmas.md §9, v0.2).
 *
 * Aquí vive todo lo que se puede probar sin base ni red: tokens, códigos,
 * hashes, la sesión corta, el cifrado del documento, las variables de las
 * plantillas y los enmascarados. Ninguna función registra ni devuelve un
 * token o un código en un mensaje de error.
 */
import crypto from 'crypto';

// ─── Plantillas ──────────────────────────────────────────────────────────────

/** Campos que una plantilla puede usar. Lista CERRADA: lo demás se rechaza. */
export const VARIABLES_PERMITIDAS = [
    'athlete_name', 'guardian_name', 'guardian_relationship', 'school_name', 'date',
] as const;
export type VariableDePlantilla = typeof VARIABLES_PERMITIDAS[number];

export const ETIQUETA_DE_VARIABLE: Record<VariableDePlantilla, string> = {
    athlete_name: 'Nombre del deportista',
    guardian_name: 'Nombre del acudiente',
    guardian_relationship: 'Parentesco del acudiente',
    school_name: 'Nombre de la escuela',
    date: 'Fecha de hoy',
};

const RE_VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Variables que usa un texto, sin repetir, y las que no existen. */
export function variablesDe(texto: string): { usadas: VariableDePlantilla[]; desconocidas: string[] } {
    const usadas = new Set<VariableDePlantilla>();
    const desconocidas = new Set<string>();
    for (const m of texto.matchAll(RE_VARIABLE)) {
        const nombre = m[1];
        if ((VARIABLES_PERMITIDAS as readonly string[]).includes(nombre)) usadas.add(nombre as VariableDePlantilla);
        else desconocidas.add(nombre.slice(0, 40));
    }
    return { usadas: [...usadas], desconocidas: [...desconocidas] };
}

/**
 * Arma el texto final. Los valores entran como TEXTO PLANO: el resultado nunca
 * se interpreta como HTML ni como plantilla (un nombre con `{{date}}` adentro
 * no se vuelve a expandir, porque se reemplaza en una sola pasada).
 */
export function armarTexto(cuerpo: string, valores: Partial<Record<VariableDePlantilla, string>>): string {
    return cuerpo.replace(RE_VARIABLE, (todo, nombre: string) => {
        if (!(VARIABLES_PERMITIDAS as readonly string[]).includes(nombre)) return todo;
        return limpiarLinea(valores[nombre as VariableDePlantilla] ?? '');
    });
}

/** Un valor de una sola línea, sin caracteres de control. */
export function limpiarLinea(s: string): string {
    // eslint-disable-next-line no-control-regex
    return String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Clave estable de una plantilla a partir de su título: `contrato_de_matricula`. */
export function claveDeTitulo(titulo: string): string {
    const base = titulo.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    return /^[a-z]/.test(base) && base.length >= 2 ? base : `doc_${base || 'sin_nombre'}`.slice(0, 40);
}

// ─── Hashes, tokens y códigos ────────────────────────────────────────────────

export function sha256(dato: Buffer | string): string {
    return crypto.createHash('sha256').update(dato).digest('hex');
}

/** Token del enlace: 32 bytes del generador criptográfico, en base64url. */
export function nuevoToken(): string {
    return crypto.randomBytes(32).toString('base64url');
}

export const RE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const esToken = (s: unknown): s is string => typeof s === 'string' && RE_TOKEN.test(s);

/** Lo único que se guarda de un token. */
export function hashDeToken(token: string): string {
    return sha256(`firma-token:${token}`);
}

/** Código de 6 dígitos con `crypto.randomInt` (nunca `Math.random`). */
export function nuevoCodigo(): string {
    return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export const esCodigo = (s: unknown): s is string => typeof s === 'string' && /^[0-9]{6}$/.test(s);

/** El código se guarda atado al enlace: el mismo código en otro enlace da otro hash. */
export function hashDeCodigo(codigo: string, tokenHash: string): string {
    return sha256(`firma-otp:${tokenHash}:${codigo}`);
}

// ─── Sesión corta tras el código ─────────────────────────────────────────────

export const MINUTOS_DE_SESION = 15;

/**
 * Sesión firmada (HMAC) que ata el firmante a SU enlace. Viaja en una cabecera,
 * no en una cookie (el BFF y la app están en dominios distintos), así que no hay
 * nada que una petición cruzada pueda aprovechar. Es comodidad: la regla de los
 * 15 minutos la impone la base en el mismo UPDATE que firma.
 */
export function firmarSesion(signerId: string, tokenHash: string, secreto: string, ahora = Date.now()): string {
    const vence = ahora + MINUTOS_DE_SESION * 60_000;
    const cuerpo = `${signerId}.${vence}`;
    const mac = crypto.createHmac('sha256', secreto).update(`${cuerpo}.${tokenHash}`).digest('base64url');
    return `${cuerpo}.${mac}`;
}

export function sesionValida(sesion: unknown, signerId: string, tokenHash: string, secreto: string, ahora = Date.now()): boolean {
    if (typeof sesion !== 'string' || sesion.length > 200) return false;
    const partes = sesion.split('.');
    if (partes.length !== 3) return false;
    const [id, venceTxt, mac] = partes;
    const vence = Number(venceTxt);
    if (id !== signerId || !Number.isFinite(vence) || vence <= ahora) return false;
    const esperado = crypto.createHmac('sha256', secreto).update(`${id}.${venceTxt}.${tokenHash}`).digest('base64url');
    const a = Buffer.from(mac);
    const b = Buffer.from(esperado);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ─── Número de documento: cifrado y enmascarado ──────────────────────────────

/** Llave de 32 bytes en base64 (`FIRMA_DOC_KEY`). null si falta o no mide 32 bytes. */
export function llaveDeDocumento(valor: string | undefined): Buffer | null {
    if (!valor) return null;
    try {
        const k = Buffer.from(valor, 'base64');
        return k.length === 32 ? k : null;
    } catch {
        return null;
    }
}

/** AES-256-GCM. Sale `v1.<iv>.<tag>.<cifrado>` en base64url. */
export function cifrarDocumento(numero: string, llave: Buffer): string {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', llave, iv);
    const cifrado = Buffer.concat([c.update(numero, 'utf8'), c.final()]);
    return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), cifrado.toString('base64url')].join('.');
}

export function descifrarDocumento(valor: string, llave: Buffer): string | null {
    const [v, iv, tag, cifrado] = valor.split('.');
    if (v !== 'v1' || !iv || !tag || !cifrado) return null;
    try {
        const d = crypto.createDecipheriv('aes-256-gcm', llave, Buffer.from(iv, 'base64url'));
        d.setAuthTag(Buffer.from(tag, 'base64url'));
        return Buffer.concat([d.update(Buffer.from(cifrado, 'base64url')), d.final()]).toString('utf8');
    } catch {
        return null;
    }
}

export const TIPOS_DE_DOCUMENTO = ['CC', 'TI', 'CE', 'PA', 'PPT', 'RC', 'NIT'] as const;

/** Deja letras y dígitos; null si no parece un documento. */
export function normalizarDocumento(numero: unknown): string | null {
    if (typeof numero !== 'string') return null;
    const limpio = numero.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    return limpio.length >= 5 && limpio.length <= 20 ? limpio : null;
}

export const ultimos4 = (numero: string): string => numero.slice(-4);
export const documentoEnmascarado = (ult4: string | null | undefined): string => (ult4 ? `****${ult4}` : '');

// ─── Contactos ───────────────────────────────────────────────────────────────

const RE_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizarCorreo(correo: unknown): string | null {
    if (typeof correo !== 'string') return null;
    const c = correo.trim().toLowerCase();
    return c.length <= 254 && RE_CORREO.test(c) ? c : null;
}

/** Solo dígitos con indicativo. Un celular colombiano de 10 dígitos recibe el 57. */
export function normalizarTelefono(telefono: unknown): string | null {
    if (typeof telefono !== 'string' && typeof telefono !== 'number') return null;
    let d = String(telefono).replace(/\D/g, '');
    if (d.length === 10 && d.startsWith('3')) d = `57${d}`;
    return d.length >= 8 && d.length <= 15 ? d : null;
}

/** `c•••@gmail.com` */
export function correoEnmascarado(correo: string | null | undefined): string | null {
    if (!correo) return null;
    const [usuario, dominio] = correo.split('@');
    if (!usuario || !dominio) return null;
    return `${usuario.slice(0, 1)}•••@${dominio}`;
}

/** `•••• 2233` */
export function telefonoEnmascarado(telefono: string | null | undefined): string | null {
    if (!telefono) return null;
    return `•••• ${telefono.slice(-4)}`;
}

// ─── Edad ────────────────────────────────────────────────────────────────────

/** ¿Menor de 18 en la fecha dada? null si no hay fecha de nacimiento válida. */
export function esMenorDeEdad(fechaNacimiento: string | null | undefined, hoy = new Date()): boolean | null {
    if (!fechaNacimiento || !/^\d{4}-\d{2}-\d{2}/.test(fechaNacimiento)) return null;
    const [a, m, d] = fechaNacimiento.slice(0, 10).split('-').map(Number);
    const hoyBogota = new Date(hoy.toLocaleString('en-US', { timeZone: 'America/Bogota' }));
    let edad = hoyBogota.getFullYear() - a;
    if (hoyBogota.getMonth() + 1 < m || (hoyBogota.getMonth() + 1 === m && hoyBogota.getDate() < d)) edad -= 1;
    return edad >= 0 && edad < 130 ? edad < 18 : null;
}

// ─── Firmantes exigidos ──────────────────────────────────────────────────────

export type QuienFirma = 'guardian' | 'athlete' | 'both';
export type RolDeFirmante = 'guardian' | 'athlete';

/**
 * Quién firma. Un menor NUNCA firma solo: siempre su acudiente; si la plantilla
 * pide a ambos, el menor firma asistido en la sesión del acudiente.
 * Misma regla que `firma_crear_solicitud__interno`, que la vuelve a exigir.
 */
export function firmantesExigidos(pide: QuienFirma, esMenor: boolean): { rol: RolDeFirmante; asistido: boolean }[] {
    if (!esMenor) return [{ rol: 'athlete', asistido: false }];
    return pide === 'both'
        ? [{ rol: 'guardian', asistido: false }, { rol: 'athlete', asistido: true }]
        : [{ rol: 'guardian', asistido: false }];
}

// ─── Imágenes de firma ───────────────────────────────────────────────────────

export const MAX_BYTES_FIRMA = 400 * 1024;
const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Decodifica un `data:image/png;base64,…` o base64 pelado. null si no es un PNG razonable. */
export function pngDeBase64(valor: unknown): Buffer | null {
    if (typeof valor !== 'string' || valor.length < 100 || valor.length > MAX_BYTES_FIRMA * 1.4) return null;
    const b64 = valor.startsWith('data:') ? valor.slice(valor.indexOf(',') + 1) : valor;
    if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) return null;
    const buf = Buffer.from(b64, 'base64');
    if (buf.length < 100 || buf.length > MAX_BYTES_FIRMA) return null;
    return buf.subarray(0, 8).equals(FIRMA_PNG) ? buf : null;
}

// ─── Fechas ──────────────────────────────────────────────────────────────────

/** «17 de diciembre de 2026» en hora de Bogotá. */
export function fechaLarga(d: Date | string): string {
    return new Date(d).toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'long', year: 'numeric' });
}

/** «17/12/2026 3:04 p. m. (Bogotá) · 2026-12-17T20:04:11Z» */
export function fechaDoble(d: Date | string): string {
    const f = new Date(d);
    const local = f.toLocaleString('es-CO', {
        timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit',
    });
    return `${local} (Bogotá) · ${f.toISOString().replace(/\.\d{3}Z$/, 'Z')}`;
}

export const RUTA_SNAPSHOT = (schoolId: string, requestId: string) => `${schoolId}/firmas/${requestId}/snapshot.pdf`;
export const RUTA_FINAL = (schoolId: string, requestId: string) => `${schoolId}/firmas/${requestId}/final.pdf`;
export const RUTA_FIRMA = (schoolId: string, requestId: string, signerId: string) =>
    `${schoolId}/firmas/${requestId}/firma-${signerId}.png`;
