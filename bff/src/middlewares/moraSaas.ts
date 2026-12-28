// ============================================================================
// moraSaas — bloqueo de escuelas que no pagan su suscripción a SportMaps
//
// Spec: docs/specs/bloqueo-por-mora-saas.md · BD: mig 20261218115758.
//
// Regla: la factura vence el día 5, 15 días de gracia, el día 21 se bloquea.
// La decisión la toma la BD (school_billing_is_blocked / school_billing_gate);
// este archivo solo la hace cumplir en el BFF. Es DISTINTO de
// requireOperationalSchool (prueba vencida): aquel es por escuela y solo de
// escritura; este es por escuela Y POR ROL y corta también las lecturas.
//
//   · owner/admin y staff (coach, contador, CM…)  → 402 billing_overdue, en todo.
//   · padres y atletas                            → pasan SIEMPRE (incluido pagar).
//   · admin de plataforma                         → pasa SIEMPRE (es quien desbloquea).
//
// Dónde se aplica: dentro de requireAuth, ya con req.schoolId resuelto. NO en un
// middleware previo que lea x-school-id: el que omite el encabezado se saltaría
// el muro (requireAuth cae a la primera membresía activa).
//
// Apagado por defecto: solo corre con BLOQUEO_MORA_SAAS=true. Se enciende después
// de aplicar la migración y de revisar las facturas de las escuelas que caerían.
// Fail-open: si la BD falla, pasa (un fallo de red no apaga el parque).
// ============================================================================
import type { Request, Response } from 'express';
import { supabase } from '../config/supabase';

export type NivelMora = 'open' | 'blocked_admin' | 'blocked_staff';

export const moraSaasActiva = (): boolean => process.env.BLOQUEO_MORA_SAAS === 'true';

/**
 * Rutas que NUNCA se bloquean por mora: lo que el bloqueado necesita para
 * entender el bloqueo y salir de él, más la infraestructura. Mismo criterio que
 * requireOperationalSchool, más la factura SaaS (PDF/enlace de la factura que debe).
 */
const LIBRES_EN_MORA = [
    '/api/v1/webhooks',
    '/api/v1/system',
    '/api/v1/me',
    '/api/v1/admin',
    '/api/v1/upgrade-requests',
    '/api/v1/support',
    '/api/v1/public',
    '/api/v1/devices',
    '/api/v1/school/context',
    '/api/v1/platform/invoices',
];

export function rutaLibreDeMora(ruta: string): boolean {
    const limpia = ruta.split('?')[0];
    return LIBRES_EN_MORA.some((p) => limpia === p || limpia.startsWith(`${p}/`));
}

// Cache corto: la mora cambia una vez al día (el cron) o cuando se marca una
// factura pagada. 60 s es holgado y evita una consulta por request.
const TTL_MS = 60_000;
const MAX_ENTRADAS = 5_000;
const cacheEscuela = new Map<string, { bloqueada: boolean; exp: number }>();
const cacheNivel = new Map<string, { nivel: NivelMora; exp: number }>();

/** Invalida el cache (usar tras marcar pagada una factura o dar prórroga). */
export function invalidarCacheMora(schoolId?: string): void {
    if (!schoolId) { cacheEscuela.clear(); cacheNivel.clear(); return; }
    cacheEscuela.delete(schoolId);
    for (const k of cacheNivel.keys()) if (k.startsWith(`${schoolId}:`)) cacheNivel.delete(k);
}

function guardar<T>(m: Map<string, T>, k: string, v: T) {
    if (m.size >= MAX_ENTRADAS) m.clear();
    m.set(k, v);
}

/**
 * ¿La escuela está bloqueada por mora? Sin usuario: para lo que INICIA la
 * escuela (plantillas de WhatsApp, jobs). Apagado → siempre false.
 */
export async function escuelaBloqueadaPorMora(schoolId: string | null | undefined, log?: Request['log']): Promise<boolean> {
    if (!moraSaasActiva() || !schoolId) return false;

    const hit = cacheEscuela.get(schoolId);
    if (hit && hit.exp > Date.now()) return hit.bloqueada;

    const { data, error } = await supabase.rpc('school_billing_is_blocked', { p_school_id: schoolId });
    if (error) {
        log?.error({ err: error, schoolId }, 'school_billing_is_blocked falló; no se bloquea');
        return false;
    }
    const bloqueada = data === true;
    guardar(cacheEscuela, schoolId, { bloqueada, exp: Date.now() + TTL_MS });
    return bloqueada;
}

/** Nivel de bloqueo de ESTE usuario en ESTA escuela. */
export async function nivelDeMora(schoolId: string, userId: string, log?: Request['log']): Promise<NivelMora> {
    if (!(await escuelaBloqueadaPorMora(schoolId, log))) return 'open';

    const clave = `${schoolId}:${userId}`;
    const hit = cacheNivel.get(clave);
    if (hit && hit.exp > Date.now()) return hit.nivel;

    const { data, error } = await supabase.rpc('school_billing_gate', { p_school_id: schoolId, p_user_id: userId });
    if (error) {
        log?.error({ err: error, schoolId }, 'school_billing_gate falló; no se bloquea');
        return 'open';
    }
    const nivel: NivelMora = data === 'blocked_admin' || data === 'blocked_staff' ? data : 'open';
    guardar(cacheNivel, clave, { nivel, exp: Date.now() + TTL_MS });
    return nivel;
}

const contacto = () => ({
    whatsapp: process.env.SALES_WHATSAPP ?? '+57 320 268 3539',
    email: process.env.SALES_EMAIL ?? 'comercial@sportmaps.co',
});

/**
 * Se llama desde requireAuth con req.user/req.schoolId/req.role ya puestos.
 * Devuelve true si YA respondió 402 (el llamador debe cortar la cadena).
 */
export async function rechazarPorMoraSaas(req: Request, res: Response): Promise<boolean> {
    if (!moraSaasActiva()) return false;

    // Solo /api/v1, como requireOperationalSchool. Lo que cuelga de otra raíz
    // (aceptación legal, /health) queda fuera a propósito.
    const ruta = (req.originalUrl ?? '').split('?')[0];
    if (!ruta.startsWith('/api/v1/') || rutaLibreDeMora(ruta)) return false;

    if (!req.schoolId || !req.user?.id) return false;
    if (req.role === 'super_admin') return false; // staff de plataforma (platform_admins)

    const nivel = await nivelDeMora(req.schoolId, req.user.id, req.log);
    if (nivel === 'open') return false;

    req.log?.warn({ schoolId: req.schoolId, ruta, nivel }, 'Acceso bloqueado: factura SaaS vencida');

    res.status(402).json({
        error: nivel === 'blocked_admin'
            ? 'Tu cuenta está suspendida por una factura vencida de SportMaps. Págala para reactivarla.'
            : 'El servicio de tu escuela está suspendido. Habla con la administración.',
        code: 'billing_overdue',
        level: nivel === 'blocked_admin' ? 'admin' : 'staff',
        school_id: req.schoolId,
        ...(nivel === 'blocked_admin' ? { contact: contacto() } : {}),
    });
    return true;
}
