/**
 * meta-sync.service — trae de Meta los últimos 3 días de UNA escuela y los
 * guarda con UN upsert por tabla (regla de Disk IO: nada fila por fila).
 *
 * Lo usan el job diario (`jobs/meta-sync.job.ts`), el botón «Actualizar ahora»
 * y el primer sync al elegir cuentas (`routes/meta.routes.ts`).
 *
 * Meta corrige cifras con atraso: por eso cada pasada reescribe los 3 días.
 * Token 190 → la conexión queda 'vencida' | 'revocada' y se deja de intentar
 * hasta que un admin reconecte. Límite de Meta → se anota el error y se deja
 * para la próxima pasada (no se martilla).
 */

import { supabase } from '../config/supabase';
import { decryptToken } from './whatsapp.service';
import {
    esMetaGraphError, estadoPorErrorDeToken, insightsDeAnuncios, insightsDeInstagram, mediosDeInstagram,
    type FilaAds, type FilaOrganica, type Publicacion,
} from './meta-graph.service';

export const DIAS_SYNC = 3;
export const DIAS_MEDIOS = 30;
const DIA_MS = 24 * 60 * 60 * 1000;
const OFFSET_BOGOTA_MS = -5 * 60 * 60 * 1000;

export function hoyBogotaMeta(ahora: number = Date.now()): string {
    return new Date(ahora + OFFSET_BOGOTA_MS).toISOString().slice(0, 10);
}
export function sumarDiasMeta(fecha: string, dias: number): string {
    return new Date(Date.parse(`${fecha}T00:00:00Z`) + dias * DIA_MS).toISOString().slice(0, 10);
}

/** Columnas de `meta_conexion` que el sync necesita (con el token). */
export const COLUMNAS_CONEXION_SYNC =
    'school_id, estado, ad_account_id, moneda, ig_user_id, page_id, token_encrypted, ultimo_sync';

export interface ConexionSync {
    school_id: string;
    estado: string;
    ad_account_id: string | null;
    moneda: string | null;
    ig_user_id: string | null;
    page_id: string | null;
    token_encrypted: string | null;
    ultimo_sync?: string | null;
}

export type ResultadoSync =
    | { ok: true; ads: number; organico: number; publicaciones: number; avisos: string[] }
    | { ok: false; motivo: 'token' | 'rate_limit' | 'sin_token' | 'error'; estado?: 'vencida' | 'revocada'; error: string };

/** Quita duplicados por llave (Postgres rechaza un upsert que toca la misma fila dos veces). Pura. */
export function unicos<T>(filas: T[], llave: (f: T) => string): T[] {
    const m = new Map<string, T>();
    for (const f of filas) m.set(llave(f), f);
    return [...m.values()];
}

export function filasAdsParaUpsert(schoolId: string, filas: FilaAds[], ahoraIso: string) {
    return unicos(filas, (f) => `${f.fecha}|${f.nivel}|${f.objeto_id}`)
        .map((f) => ({ school_id: schoolId, ...f, actualizado_en: ahoraIso }));
}
export function filasOrganicoParaUpsert(schoolId: string, filas: FilaOrganica[], ahoraIso: string) {
    return unicos(filas, (f) => `${f.fecha}|${f.metrica}`)
        .map((f) => ({ school_id: schoolId, canal: 'instagram', fecha: f.fecha, metrica: f.metrica.slice(0, 60),
            valor: f.valor, actualizado_en: ahoraIso }));
}
export function filasPublicacionesParaUpsert(schoolId: string, pubs: Publicacion[], ahoraIso: string) {
    return unicos(pubs, (p) => p.media_id)
        .map((p) => ({ school_id: schoolId, canal: 'instagram', ...p, actualizado_en: ahoraIso }));
}

const corto = (s: string) => s.slice(0, 1000);

/**
 * Sincroniza una escuela. Nunca lanza: devuelve el resultado y deja anotado
 * `ultimo_sync` / `ultimo_error` (y el estado si el token murió).
 */
export async function sincronizarEscuela(con: ConexionSync, ahora: number = Date.now()): Promise<ResultadoSync> {
    const schoolId = con.school_id;
    const ahoraIso = new Date(ahora).toISOString();
    if (!con.token_encrypted) return { ok: false, motivo: 'sin_token', error: 'sin token' };

    let token: string;
    try {
        token = decryptToken(con.token_encrypted);
    } catch (e: any) {
        const error = `token_decrypt_failed: ${e?.message ?? e}`;
        await anotar(schoolId, { ultimo_error: corto(error) });
        return { ok: false, motivo: 'error', error };
    }

    const hasta = hoyBogotaMeta(ahora);
    const desde = sumarDiasMeta(hasta, -(DIAS_SYNC - 1));
    const avisos: string[] = [];
    try {
        let ads: FilaAds[] = [];
        if (con.ad_account_id) {
            const porAnuncio = await insightsDeAnuncios(token, con.ad_account_id, desde, hasta, 'ad', con.moneda);
            const porCampana = await insightsDeAnuncios(token, con.ad_account_id, desde, hasta, 'campaign', con.moneda);
            ads = [...porAnuncio, ...porCampana];
        }
        let organico: FilaOrganica[] = [];
        let pubs: Publicacion[] = [];
        if (con.ig_user_id) {
            const ig = await insightsDeInstagram(token, con.ig_user_id, desde, hasta, hasta);
            organico = ig.filas;
            if (ig.rechazadas.length) avisos.push(`ig_metricas_rechazadas: ${ig.rechazadas.join(',')}`);
            const desdeMedios = new Date(ahora - DIAS_MEDIOS * DIA_MS).toISOString();
            const medios = await mediosDeInstagram(token, con.ig_user_id, desdeMedios);
            pubs = medios.publicaciones;
            if (medios.rechazadas.length) avisos.push(`ig_medios_rechazadas: ${medios.rechazadas.join(',')}`);
        }

        // UN upsert por tabla para esta escuela.
        const filasAds = filasAdsParaUpsert(schoolId, ads, ahoraIso);
        if (filasAds.length) {
            const { error } = await supabase.from('meta_ads_diario')
                .upsert(filasAds, { onConflict: 'school_id,fecha,nivel,objeto_id' });
            if (error) throw new Error(`meta_ads_diario: ${error.message}`);
        }
        const filasOrg = filasOrganicoParaUpsert(schoolId, organico, ahoraIso);
        if (filasOrg.length) {
            const { error } = await supabase.from('meta_organico_diario')
                .upsert(filasOrg, { onConflict: 'school_id,fecha,canal,metrica' });
            if (error) throw new Error(`meta_organico_diario: ${error.message}`);
        }
        const filasPub = filasPublicacionesParaUpsert(schoolId, pubs, ahoraIso);
        if (filasPub.length) {
            const { error } = await supabase.from('meta_publicaciones')
                .upsert(filasPub, { onConflict: 'school_id,canal,media_id' });
            if (error) throw new Error(`meta_publicaciones: ${error.message}`);
        }

        // Una métrica que Meta rechaza no es un error de la conexión: se registra en el log, no en pantalla.
        if (avisos.length) console.warn('[meta-sync] métricas que Meta no dio', { schoolId, avisos });
        await anotar(schoolId, { ultimo_sync: ahoraIso, ultimo_error: null });
        return { ok: true, ads: filasAds.length, organico: filasOrg.length, publicaciones: filasPub.length, avisos };
    } catch (e: any) {
        if (esMetaGraphError(e) && e.tipo === 'token') {
            const estado = estadoPorErrorDeToken(e);
            await anotar(schoolId, { estado, ultimo_error: corto(`meta_token: ${e.message}`) });
            return { ok: false, motivo: 'token', estado, error: e.message };
        }
        if (esMetaGraphError(e) && e.tipo === 'rate_limit') {
            await anotar(schoolId, { ultimo_error: corto(`meta_limite (${e.code}): se reintenta en la próxima pasada`) });
            return { ok: false, motivo: 'rate_limit', error: e.message };
        }
        const error = String(e?.message ?? e);
        await anotar(schoolId, { ultimo_error: corto(error) });
        return { ok: false, motivo: 'error', error };
    }
}

async function anotar(schoolId: string, cambios: Record<string, unknown>): Promise<void> {
    const { error } = await supabase.from('meta_conexion')
        .update({ ...cambios, updated_at: new Date().toISOString() })
        .eq('school_id', schoolId);
    if (error) console.error('[meta-sync] no se pudo anotar el resultado', { schoolId, err: error.message });
}
