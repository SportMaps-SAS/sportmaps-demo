/**
 * Modelo puro de la pestaña «Métricas de Meta» (spec
 * docs/specs/community-manager-y-metricas-meta.md §3). Contrato: bff/src/routes/meta.routes.ts.
 *
 * D-CM4: aquí no hay ningún monto recaudado. Del embudo de SportMaps solo se
 * leen CONTEOS; las únicas cifras de plata son el gasto en anuncios y los costos
 * por conversación / por inscrito, que salen de ese gasto.
 */

// ─── Contrato del BFF ───────────────────────────────────────────────────────

export type EstadoConexion = 'sin_conexion' | 'pendiente' | 'conectada' | 'vencida' | 'revocada' | 'error' | 'desconectada';

export interface EstadoMeta {
    configurado: boolean;
    puede_administrar: boolean;
    estado: EstadoConexion | string;
    conectada: boolean;
    debe_elegir: boolean;
    cuenta_publicitaria: { id: string; nombre: string | null; moneda: string | null } | null;
    instagram: { id: string; usuario: string | null } | null;
    pagina: { id: string; nombre: string | null } | null;
    token_vence_en: string | null;
    ultimo_sync: string | null;
    ultimo_error: string | null;
    sync_manual_disponible_en: string | null;
}

export interface OpcionesMeta {
    cuentas_publicitarias: { id: string; nombre: string | null; moneda: string | null; estado?: unknown }[];
    instagram: { id: string; usuario: string | null; page_id: string | null; page_nombre: string | null }[];
}

export interface MetricasBase {
    gasto: number; alcance: number; impresiones: number; clics: number;
    ctr: number | null; conversaciones: number; costo_por_conversacion: number | null;
}
export interface DiaAnuncios extends MetricasBase { fecha: string }
export interface CampanaMeta extends MetricasBase { campaign_id: string; campaign_nombre: string | null }
export interface AnuncioMeta extends MetricasBase {
    ad_id: string; ad_nombre: string | null; campaign_id?: string | null; campaign_nombre: string | null;
    frecuencia: number | null;
    conversaciones_sportmaps: number | null; contestaron: number | null; separaron_o_agendaron: number | null;
    pagaron: number | null; matriculados: number | null; costo_por_inscrito: number | null;
}
export interface DiaInstagram {
    fecha: string; alcance: number | null; vistas: number | null; interacciones: number | null;
    visitas_perfil: number | null; seguidores_nuevos: number | null; seguidores: number | null;
}
export interface PublicacionMeta {
    media_id?: string; permalink: string | null; miniatura_url: string | null; texto: string | null;
    publicado_en: string | null; alcance: number; vistas: number; interacciones: number;
    me_gusta: number; comentarios: number; guardados: number; compartidos: number;
}
export interface MetricasMeta {
    rango?: { desde: string; hasta: string };
    anuncios: {
        totales: MetricasBase & { moneda: string | null };
        por_dia: DiaAnuncios[];
        por_campana: CampanaMeta[];
        por_anuncio: AnuncioMeta[];
        embudo_disponible: boolean;
    };
    instagram: {
        por_dia: DiaInstagram[];
        resumen: {
            seguidores: number | null; variacion_seguidores: number | null; alcance: number;
            vistas: number; interacciones: number; visitas_perfil: number;
        };
    };
    publicaciones: PublicacionMeta[];
    ultimo_sync: string | null;
}

// ─── Fechas (hora de Bogotá) ────────────────────────────────────────────────

const TZ = 'America/Bogota';
const DIA_MS = 24 * 60 * 60 * 1000;
/** Tope del BFF (DIAS_MAXIMO en whatsapp-anuncios.service). */
export const DIAS_MAXIMO = 400;

/** YYYY-MM-DD de hoy en Bogotá. */
export function hoyBogota(ahora: Date = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora);
}

export function sumarDias(fecha: string, dias: number): string {
    return new Date(Date.parse(`${fecha}T00:00:00Z`) + dias * DIA_MS).toISOString().slice(0, 10);
}

export type Preset = '7d' | '30d' | 'mes' | 'personalizado';

/** Rango de un preset, en fechas de Bogotá e inclusivo en los dos extremos. */
export function rangoDePreset(preset: Exclude<Preset, 'personalizado'>, ahora: Date = new Date()): { desde: string; hasta: string } {
    const hasta = hoyBogota(ahora);
    if (preset === '7d') return { desde: sumarDias(hasta, -6), hasta };
    if (preset === '30d') return { desde: sumarDias(hasta, -29), hasta };
    return { desde: `${hasta.slice(0, 8)}01`, hasta };
}

/** null si el rango es válido; si no, el porqué en palabras de la escuela. */
export function errorDeRango(desde: string, hasta: string): string | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) return 'Elige las dos fechas.';
    if (desde > hasta) return 'La fecha de inicio va antes de la final.';
    if ((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / DIA_MS > DIAS_MAXIMO) {
        return `El rango puede ser de hasta ${DIAS_MAXIMO} días.`;
    }
    return null;
}

/** «HH:MM» en Bogotá (24 h). */
export function horaBogota(iso: string): string {
    return new Intl.DateTimeFormat('es-CO', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

/** «3 dic, 14:05» en Bogotá. */
export function fechaHoraBogota(iso: string): string {
    const d = new Date(iso);
    const dia = new Intl.DateTimeFormat('es-CO', { timeZone: TZ, day: 'numeric', month: 'short' }).format(d);
    return `${dia}, ${horaBogota(iso)}`;
}

/** «3 dic» de un YYYY-MM-DD (fecha sin hora: se lee en UTC para no correr el día). */
export function diaCorto(fecha: string): string {
    return new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', day: 'numeric', month: 'short' })
        .format(new Date(`${fecha}T00:00:00Z`));
}

// ─── Números ────────────────────────────────────────────────────────────────

export function formatoDinero(valor: number | null | undefined, moneda: string | null | undefined): string {
    if (valor === null || valor === undefined || !Number.isFinite(valor)) return '—';
    const m = (moneda || 'COP').toUpperCase();
    try {
        return new Intl.NumberFormat('es-CO', {
            style: 'currency', currency: m, maximumFractionDigits: m === 'COP' ? 0 : 2, minimumFractionDigits: 0,
        }).format(valor);
    } catch {
        return `${new Intl.NumberFormat('es-CO').format(valor)} ${m}`;
    }
}

export function formatoNumero(valor: number | null | undefined): string {
    if (valor === null || valor === undefined || !Number.isFinite(valor)) return '—';
    return new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 }).format(valor);
}

export function formatoPct(valor: number | null | undefined): string {
    if (valor === null || valor === undefined || !Number.isFinite(valor)) return '—';
    return `${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 }).format(valor)} %`;
}

export function formatoVariacion(valor: number | null | undefined): string | null {
    if (valor === null || valor === undefined || !Number.isFinite(valor)) return null;
    const n = new Intl.NumberFormat('es-CO').format(Math.abs(valor));
    if (valor > 0) return `+${n} en el periodo`;
    if (valor < 0) return `−${n} en el periodo`;
    return 'Sin cambio en el periodo';
}

// ─── Embudo por campaña (solo conteos) ──────────────────────────────────────

export interface EmbudoCampana {
    conversaciones_sportmaps: number | null; contestaron: number | null; separaron_o_agendaron: number | null;
    pagaron: number | null; matriculados: number | null; costo_por_inscrito: number | null;
}

/**
 * El BFF trae el embudo por anuncio; por campaña se suma aquí. Solo CONTEOS:
 * el costo por inscrito es gasto de la campaña / separaron o agendaron.
 */
export function embudoPorCampana(campanas: CampanaMeta[], anuncios: AnuncioMeta[]): Map<string, EmbudoCampana> {
    const out = new Map<string, EmbudoCampana>();
    for (const c of campanas) {
        const suyos = anuncios.filter((a) => (a.campaign_id ?? null) === c.campaign_id && a.conversaciones_sportmaps !== null);
        if (suyos.length === 0) {
            out.set(c.campaign_id, {
                conversaciones_sportmaps: null, contestaron: null, separaron_o_agendaron: null,
                pagaron: null, matriculados: null, costo_por_inscrito: null,
            });
            continue;
        }
        const s = (k: keyof EmbudoCampana) => suyos.reduce((t, a) => t + (Number(a[k as keyof AnuncioMeta]) || 0), 0);
        const separaron = s('separaron_o_agendaron');
        out.set(c.campaign_id, {
            conversaciones_sportmaps: s('conversaciones_sportmaps'),
            contestaron: s('contestaron'),
            separaron_o_agendaron: separaron,
            pagaron: s('pagaron'),
            matriculados: s('matriculados'),
            costo_por_inscrito: separaron > 0 ? Math.round((c.gasto / separaron) * 100) / 100 : null,
        });
    }
    return out;
}

/** ¿Llegó algo que mostrar en el periodo? */
export function hayDatos(m: MetricasMeta | null): boolean {
    if (!m) return false;
    return m.anuncios.por_dia.length > 0 || m.anuncios.por_anuncio.length > 0
        || m.instagram.por_dia.length > 0 || m.publicaciones.length > 0;
}

// ─── Textos ─────────────────────────────────────────────────────────────────

/** El `motivo` con el que Meta vuelve a /whatsapp?tab=meta&meta=error, en palabras simples. */
export function textoMotivo(motivo: string | null | undefined): string {
    const m = motivo ?? '';
    if (m === 'cancelado') return 'Cancelaste la conexión en Meta. Cuando quieras, vuelve a intentarlo.';
    if (m === 'sin_cuentas') {
        return 'Meta no mostró ninguna cuenta publicitaria ni Instagram. Revisa que tu usuario de Facebook tenga acceso a ellas y vuelve a conectar.';
    }
    if (m === 'forbidden') return 'Solo un administrador de la escuela puede conectar Meta.';
    if (m === 'no_configurado') return 'La conexión con Meta todavía no está habilitada en SportMaps.';
    if (m.startsWith('state_')) return 'El enlace para conectar venció. Vuelve a intentarlo.';
    if (m === 'sin_code') return 'Meta no terminó la conexión. Vuelve a intentarlo.';
    if (m.startsWith('meta_')) return 'Meta respondió con un error. Inténtalo de nuevo en unos minutos.';
    return 'No se pudo conectar con Meta. Vuelve a intentarlo.';
}

/** Aviso al volver de Meta según `?meta=`. null si no hay nada que avisar. */
export function avisoDeRetorno(meta: string | null, motivo: string | null): { tono: 'ok' | 'info' | 'error'; texto: string } | null {
    if (meta === 'ok') return { tono: 'ok', texto: 'Meta quedó conectada. Estamos trayendo los datos: tarda unos minutos.' };
    if (meta === 'elegir') return { tono: 'info', texto: 'Ya casi: elige la cuenta publicitaria y el Instagram de la escuela.' };
    if (meta === 'error') return { tono: 'error', texto: textoMotivo(motivo) };
    return null;
}

/** Texto de los errores del BFF que tienen `code`. */
export function textoDeError(code: string | undefined): string | null {
    if (code === 'meta_no_configurado') return 'La conexión con Meta todavía no está habilitada en SportMaps.';
    if (code === 'reconectar') return 'La conexión con Meta venció. Un administrador debe volver a conectarla.';
    if (code === 'meta_limite') return 'Meta pidió esperar. Intenta más tarde.';
    if (code === 'sin_conexion') return 'Meta no está conectada.';
    return null;
}

export const ESTADOS_A_RECONECTAR = new Set(['vencida', 'revocada']);
