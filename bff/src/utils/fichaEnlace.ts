/**
 * Enlace de descarga de la ficha en PDF (U5). Sin tabla: el enlace es un token firmado que lleva
 * a quién y qué periodo apunta y cuándo vence (`<carga en base64url>.<firma HMAC-SHA256>`).
 *
 *  - Llave: derivada de la clave de servicio con una etiqueta propia (un token de otro módulo no vale aquí).
 *  - Vence a los 7 días. Al abrirlo el BFF vuelve a comprobar que la ficha siga firmada y la familia al día,
 *    así que el enlace nunca da más de lo que daría la app ese mismo día.
 *  - Cualquier fallo (mal formado, firma, vencido) es el MISMO resultado: null. No se distingue el motivo.
 */
import crypto from 'crypto';
import type { SubjectType } from '../services/ficha-jugador.service';

export const VIGENCIA_ENLACE_DIAS = 7;

export interface CargaEnlace {
    /** subject_type */ t: SubjectType;
    /** subject_id */ s: string;
    /** school_id */ e: string;
    /** periodo (null = el más reciente) */ p: string | null;
    /** la familia puede ver la media (decidido al pedir el envío) */ m: boolean;
    /** vence (segundos desde 1970) */ x: number;
}

function llave(env: NodeJS.ProcessEnv = process.env): Buffer {
    const base = env.SUPABASE_SERVICE_ROLE_KEY || '';
    if (!base) throw new Error('fichaEnlace: falta SUPABASE_SERVICE_ROLE_KEY para firmar enlaces');
    return crypto.createHmac('sha256', base).update('ficha-descarga-v1').digest();
}

const firmar = (cuerpo: string, k: Buffer) => crypto.createHmac('sha256', k).update(cuerpo).digest('base64url');

export function crearToken(c: Omit<CargaEnlace, 'x'>, ahora: Date = new Date(), env: NodeJS.ProcessEnv = process.env): { token: string; vence: Date } {
    const vence = new Date(ahora.getTime() + VIGENCIA_ENLACE_DIAS * 86_400_000);
    const carga: CargaEnlace = { ...c, x: Math.floor(vence.getTime() / 1000) };
    const cuerpo = Buffer.from(JSON.stringify(carga)).toString('base64url');
    return { token: `${cuerpo}.${firmar(cuerpo, llave(env))}`, vence };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function leerToken(token: string, ahora: Date = new Date(), env: NodeJS.ProcessEnv = process.env): CargaEnlace | null {
    if (typeof token !== 'string' || token.length > 600) return null;
    const partes = token.split('.');
    if (partes.length !== 2 || !partes[0] || !partes[1]) return null;
    const [cuerpo, mac] = partes;
    const esperada = Buffer.from(firmar(cuerpo, llave(env)));
    const recibida = Buffer.from(mac);
    if (esperada.length !== recibida.length || !crypto.timingSafeEqual(esperada, recibida)) return null;
    let c: Partial<CargaEnlace>;
    try { c = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')); } catch { return null; }
    if (!c || (c.t !== 'child' && c.t !== 'profile' && c.t !== 'unregistered')) return null;
    if (typeof c.s !== 'string' || !UUID.test(c.s) || typeof c.e !== 'string' || !UUID.test(c.e)) return null;
    if (c.p !== null && (typeof c.p !== 'string' || !UUID.test(c.p))) return null;
    if (typeof c.m !== 'boolean' || typeof c.x !== 'number') return null;
    if (c.x * 1000 <= ahora.getTime()) return null;
    return c as CargaEnlace;
}

/** «mateo@correo.com» → «m***@correo.com» (nunca se devuelve el correo completo). */
export function enmascararCorreo(correo: string): string {
    const [usuario, dominio] = correo.split('@');
    if (!usuario || !dominio) return '***';
    return `${usuario[0]}***@${dominio}`;
}
