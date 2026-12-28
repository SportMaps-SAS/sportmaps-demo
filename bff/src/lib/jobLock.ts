/**
 * jobLock — cerrojo con vencimiento (lease) entre procesos, sobre las RPC
 * `try_acquire_job_lock` / `renew_job_lock` / `release_job_lock` (migración
 * 20261205071517).
 *
 * Los tres BFF comparten UNA base. Un trabajo largo que habla con un tercero
 * (el barrido de facturación con el PAC) no puede protegerse con un advisory
 * lock: cada llamada de PostgREST es su propia transacción. Esto es una fila
 * con `expires_at`: si el proceso muere, el cerrojo se libera solo.
 *
 * Reglas:
 *  - Si NO se consigue el cerrojo, la pasada se omite (otro la está haciendo).
 *  - Si la base falla al pedirlo, TAMBIÉN se omite: un barrido de menos es
 *    mejor que uno doble. La idempotencia del PAC sigue siendo la segunda red.
 *  - Mientras `fn` corre, un latido renueva el cerrojo cada ttl/3. Si la
 *    renovación dice que se perdió, `perdido()` pasa a true para que `fn` pueda
 *    detenerse en su siguiente bloque.
 */
import { randomUUID } from 'crypto';
import { supabase } from '../config/supabase';

export type CerrojoRpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;

export interface ContextoCerrojo {
    /** true si el latido detectó que el cerrojo venció y lo tomó otro. */
    perdido: () => boolean;
}

export type ResultadoCerrojo<T> =
    | { ejecutado: true; valor: T }
    | { ejecutado: false; motivo: 'ocupado' | 'error_base' };

/** Identidad de este proceso: servicio de Render (si hay), pid y un uuid corto. */
const HOLDER = `${process.env.RENDER_SERVICE_ID || process.env.RENDER_SERVICE_NAME || 'local'}:${process.pid}:${randomUUID().slice(0, 8)}`;

const rpcReal: CerrojoRpc = async (fn, args) => {
    const r = await (supabase as any).rpc(fn, args);
    return { data: r.data, error: r.error };
};

export async function conCerrojo<T>(
    key: string,
    opts: { ttlSegundos?: number; holder?: string; rpc?: CerrojoRpc; log?: Pick<Console, 'warn' | 'error'> },
    fn: (ctx: ContextoCerrojo) => Promise<T>,
): Promise<ResultadoCerrojo<T>> {
    const ttl = opts.ttlSegundos ?? 600;
    const holder = opts.holder ?? HOLDER;
    const rpc = opts.rpc ?? rpcReal;
    const log = opts.log ?? console;

    let gano = false;
    try {
        const r = await rpc('try_acquire_job_lock', { p_key: key, p_holder: holder, p_ttl_seconds: ttl });
        if (r.error) throw new Error(r.error.message || 'error de la RPC');
        gano = r.data === true;
    } catch (err: any) {
        log.error(`[jobLock] no se pudo pedir el cerrojo "${key}": ${err?.message || err}; se omite la pasada`);
        return { ejecutado: false, motivo: 'error_base' };
    }
    if (!gano) {
        log.warn(`[jobLock] "${key}" lo tiene otro proceso; se omite esta pasada`);
        return { ejecutado: false, motivo: 'ocupado' };
    }

    let perdido = false;
    const latido = setInterval(() => {
        rpc('renew_job_lock', { p_key: key, p_holder: holder, p_ttl_seconds: ttl })
            .then((r) => {
                if (!r.error && r.data === false) {
                    perdido = true;
                    log.error(`[jobLock] "${key}" se perdió (venció y lo tomó otro); el trabajo debe detenerse`);
                }
                // Si la renovación falla por la base, no se marca perdido: el
                // cerrojo sigue vigente hasta su expires_at y el siguiente latido reintenta.
            })
            .catch(() => { /* idem: reintenta en el siguiente latido */ });
    }, Math.max(1000, Math.floor((ttl * 1000) / 3)));
    // El latido no debe impedir que el proceso termine.
    (latido as any).unref?.();

    try {
        const valor = await fn({ perdido: () => perdido });
        return { ejecutado: true, valor };
    } finally {
        clearInterval(latido);
        try {
            await rpc('release_job_lock', { p_key: key, p_holder: holder });
        } catch {
            /* si no se puede soltar, vence solo a los ttl segundos */
        }
    }
}
