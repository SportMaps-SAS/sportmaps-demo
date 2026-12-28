/**
 * meta-sync.job — una vez al día (04:30 America/Bogota) trae de Meta los
 * últimos 3 días de anuncios, Instagram y publicaciones de cada escuela
 * conectada (spec docs/specs/community-manager-y-metricas-meta.md §3.3).
 *
 *   1. UNA consulta: las `meta_conexion` 'conectadas' con token y sin sync en
 *      las últimas 20 h (un reinicio o un segundo proceso no repite el día).
 *   2. Escuelas EN SECUENCIA (los límites de Meta son por app y por cuenta).
 *   3. Por escuela, UN upsert por tabla (`sincronizarEscuela`). Una escuela que
 *      falla queda anotada en `ultimo_error` y no frena a las demás.
 *
 * Dónde corre (tres BFF sobre la misma base):
 *   · solo en Render (`debenCorrerLosCrons`) y con CRONS_ENABLED != 'false';
 *   · solo en producción (`NODE_ENV=production`), como `pagos-por-validar`:
 *     dev no tiene CRONS_ENABLED=false y duplicaría las llamadas a Meta;
 *     `META_SYNC_FUERA_DE_PROD=true` lo prende en otro lado para probar;
 *   · kill-switch: DISABLE_META_SYNC=true;
 *   · sin META_APP_ID / META_APP_SECRET no hace nada.
 */

import cron from 'node-cron';
import * as Sentry from '@sentry/node';
import { supabase } from '../config/supabase';
import { debenCorrerLosCrons } from './crons-solo-en-render';
import { metaConfigurado } from '../services/meta-graph.service';
import { COLUMNAS_CONEXION_SYNC, sincronizarEscuela, type ConexionSync } from '../services/meta-sync.service';

export const META_SYNC_CRON = '30 4 * * *';
/** Una escuela sincronizada hace menos de esto no se repite (reinicios, otro proceso). */
export const HORAS_ENTRE_SYNCS = 20;

export function metaSyncActivo(env: NodeJS.ProcessEnv = process.env): boolean {
    if (env.DISABLE_META_SYNC === 'true') return false;
    if (env.CRONS_ENABLED === 'false') return false;
    if (env.NODE_ENV === 'production') return true;
    return env.META_SYNC_FUERA_DE_PROD === 'true';
}

export interface ResumenMetaSync {
    escuelas: number;
    ok: number;
    vencidas: number;
    limite: number;
    errores: number;
}

export async function runMetaSync(ahora: number = Date.now()): Promise<ResumenMetaSync> {
    const resumen: ResumenMetaSync = { escuelas: 0, ok: 0, vencidas: 0, limite: 0, errores: 0 };
    if (!metaConfigurado()) return resumen;

    const corte = new Date(ahora - HORAS_ENTRE_SYNCS * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase.from('meta_conexion')
        .select(COLUMNAS_CONEXION_SYNC)
        .eq('estado', 'conectada')
        .not('token_encrypted', 'is', null)
        .or(`ultimo_sync.is.null,ultimo_sync.lt.${corte}`);
    if (error) throw new Error(`meta_conexion: ${error.message}`);

    const conexiones = (data as ConexionSync[] | null) ?? [];
    resumen.escuelas = conexiones.length;
    for (const con of conexiones) {
        try {
            const r = await sincronizarEscuela(con, ahora);
            if (r.ok) resumen.ok++;
            else if (r.motivo === 'token') resumen.vencidas++;
            else if (r.motivo === 'rate_limit') resumen.limite++;
            else resumen.errores++;
        } catch (e: any) {
            // sincronizarEscuela no lanza; esto es por si algo inesperado.
            resumen.errores++;
            console.error('[meta-sync] escuela falló', { schoolId: con.school_id, err: e?.message ?? e });
        }
    }
    return resumen;
}

export function iniciarMetaSyncCron(): void {
    if (!debenCorrerLosCrons()) return;
    if (!metaSyncActivo()) {
        console.log('[CRON] Sync de Meta APAGADO en este servidor (solo NODE_ENV=production; o DISABLE_META_SYNC=true / CRONS_ENABLED=false).');
        return;
    }
    cron.schedule(META_SYNC_CRON, async () => {
        if (!metaSyncActivo()) return;
        try {
            const r = await runMetaSync();
            console.log(`[CRON] Meta: escuelas=${r.escuelas} ok=${r.ok} vencidas=${r.vencidas} limite=${r.limite} errores=${r.errores}`);
        } catch (err: any) {
            Sentry.captureException(err);
            console.error('[CRON] Error en el sync de Meta:', err?.message || err);
        }
    }, { timezone: 'America/Bogota' });
    console.log(`[CRON] Sync de Meta registrado (${META_SYNC_CRON}, America/Bogota).`);
}
