/**
 * Silencio de marcaciones: avisa al equipo SportMaps (correosDeSoporte → contacto@sportmaps.co) cuando los
 * lectores de una escuela siguen REPORTANDO LATIDO pero ya no llega ninguna marcación en una franja en la
 * que normalmente sí llegan.
 *
 * Por qué existe (2026-12-02 → 11): la IP pública de la sede de Dreamers cambió, el filtro de IP de /iclock/*
 * respondió 403 a todas las marcaciones y, como el latido iba por WebSocket (otra puerta), ambos lectores
 * se veían «vivos». Se perdieron 9 días de marcaciones (banco de horas, asistencia, avisos) sin que nada
 * avisara. La alarma de «lector sin conexión» (alert_offline_access_devices) y la del puente
 * (bridge-heartbeat-check) miran el LATIDO; esta mira el FLUJO. El centinela diario solo lo habría
 * visto a los 14 días.
 *
 * Regla (solo lectura, sin N+1: una consulta por paso para TODAS las escuelas, y las de base histórica solo
 * para las escuelas que ya están calladas):
 *  1. escuela con al menos un lector activo con latido de los últimos 15 min (si todos están caídos ya avisan
 *     las otras dos alarmas; aquí no se duplica);
 *  2. ninguna marcación en access_events en las últimas 3 h;
 *  3. en esa misma franja de 3 h, el mismo día de la semana, las 4 semanas anteriores promediaron ≥ 5
 *     marcaciones y al menos 2 de las 4 semanas tuvieron actividad (así la noche, el domingo o una sede nueva
 *     no disparan nada).
 * Solo corre de 06:00 a 21:59 hora de Colombia. Freno: un correo por escuela y por bloque de 6 h mientras dure.
 * Idempotente entre los 3 BFF (reserva en email_sends). Solo producción; kill-switch
 * DISABLE_SILENCIO_MARCACIONES=true.
 */
import { supabase } from '../config/supabase';
import { correosDeSoporte, enviarConReserva, escaparHtml, fechaColombia, horaColombia } from '../services/avisos-correo.service';

const MIN_MS = 60_000;
const HORA_MS = 3600_000;
const SEMANA_MS = 7 * 24 * HORA_MS;

export const LATIDO_VIVO_MS = 15 * MIN_MS;
export const SILENCIO_HORAS = 3;
export const SEMANAS_BASE = 4;
export const ESPERADO_MIN = 5;
export const SEMANAS_CON_ACTIVIDAD_MIN = 2;
export const HORA_INICIO_COT = 6;
export const HORA_FIN_COT = 21;
const LIMITE = 5000;

export function silencioMarcacionesActivo(env: NodeJS.ProcessEnv = process.env): boolean {
    if (env.DISABLE_SILENCIO_MARCACIONES === 'true') return false;
    if (env.NODE_ENV === 'production') return true;
    return env.SILENCIO_MARCACIONES_FUERA_DE_PROD === 'true';
}

/** Hora (0-23) en Colombia (UTC-5, sin horario de verano). */
export function horaColombiaNum(ahora: number): number {
    return new Date(ahora - 5 * HORA_MS).getUTCHours();
}

export function dentroDeHorario(ahora: number): boolean {
    const h = horaColombiaNum(ahora);
    return h >= HORA_INICIO_COT && h <= HORA_FIN_COT;
}

export interface DispositivoActivo { school_id: string; device_name: string; last_seen_at: string | null }

/** escuela → nombres de sus lectores con latido reciente. Solo las que tienen al menos uno vivo. Pura. */
export function escuelasConLatidoVivo(dispositivos: DispositivoActivo[], ahora: number): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const d of dispositivos) {
        if (!d.last_seen_at) continue;
        if (ahora - new Date(d.last_seen_at).getTime() > LATIDO_VIVO_MS) continue;
        out.set(d.school_id, [...(out.get(d.school_id) ?? []), d.device_name]);
    }
    return out;
}

/** La misma franja de `horas` que termina ahora, desplazada 1…SEMANAS_BASE semanas atrás (mismo día y hora). Pura. */
export function ventanasSemanales(ahora: number, horas = SILENCIO_HORAS): Array<{ desde: string; hasta: string }> {
    return Array.from({ length: SEMANAS_BASE }, (_, i) => {
        const fin = ahora - (i + 1) * SEMANA_MS;
        return { desde: new Date(fin - horas * HORA_MS).toISOString(), hasta: new Date(fin).toISOString() };
    });
}

export interface Esperado { promedio: number; semanasConActividad: number; esperaActividad: boolean }

/** ¿En esa franja suele haber marcaciones? `conteos` = una cifra por semana de la base. Pura. */
export function evaluarEsperado(conteos: number[]): Esperado {
    const suma = conteos.reduce((a, b) => a + b, 0);
    const promedio = conteos.length ? suma / conteos.length : 0;
    const semanasConActividad = conteos.filter((c) => c > 0).length;
    return {
        promedio,
        semanasConActividad,
        esperaActividad: promedio >= ESPERADO_MIN && semanasConActividad >= SEMANAS_CON_ACTIVIDAD_MIN,
    };
}

export interface Silencio {
    schoolId: string; nombre: string; dispositivos: string[];
    ultimoEventoIso: string | null; esperado: Esperado;
}

export function armarCorreo(s: Silencio, ahora: number): { asunto: string; html: string; texto: string[] } {
    const asunto = `⚠️ ${s.nombre}: los lectores responden pero no llegan marcaciones`;
    const hace = s.ultimoEventoIso
        ? `la última fue el ${horaColombia(s.ultimoEventoIso)}`
        : 'no hay ninguna registrada';
    const texto = [
        `Los lectores (${s.dispositivos.join(', ')}) reportan latido, pero SportMaps no recibe marcaciones hace más de ${SILENCIO_HORAS} h: ${hace}.`,
        `En esta misma franja, el mismo día de la semana, las ${SEMANAS_BASE} semanas anteriores promediaron ${s.esperado.promedio.toFixed(1)} marcaciones (${s.esperado.semanasConActividad} de ${SEMANAS_BASE} semanas con actividad). Hoy: 0.`,
        'Causas que ya se vieron: (1) el filtro de IP de /iclock/* devuelve 403 porque cambió la IP pública de la sede y el bridge no manda la llave (dic-2026: 9 días de marcaciones perdidas); (2) el bridge está corriendo pero un hilo de lectura quedó colgado; (3) la PC del bridge perdió la red hacia los lectores pero conserva la del servidor.',
        'Cómo revisar: en la PC de la sede, Get-Content C:\\SportMaps\\dreamers_bridge\\bridge_supervisor.log -Tail 40 (busca «status 403» o «fallo el envio»); y probar POST /iclock/cdata con la llave del bridge.',
        'Las marcaciones con más de 3 h de atraso el servidor las descarta: cuanto antes se arregle, menos se pierde.',
        `Revisado el ${horaColombia(ahora)} (hora de Colombia). Si sigue igual, este aviso se repite cada 6 h.`,
    ];
    const html = `<div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;padding:24px;border-top:3px solid #c0392b;">`
        + `<h2 style="color:#c0392b;margin-top:0;">${escaparHtml(asunto)}</h2>`
        + `<ul style="margin:0;padding-left:18px;color:#4a4a4a;line-height:1.6;">${texto.map((t) => `<li>${escaparHtml(t)}</li>`).join('')}</ul></div>`;
    return { asunto, html, texto };
}

export interface DepsSilencio {
    dispositivosActivos(): Promise<DispositivoActivo[]>;
    /** Escuelas (de `ids`) con al menos una marcación desde `desdeIso`. */
    escuelasConEventos(ids: string[], desdeIso: string): Promise<Set<string>>;
    ultimoEvento(schoolId: string): Promise<string | null>;
    conteoEventos(schoolId: string, desdeIso: string, hastaIso: string): Promise<number>;
    /** Solo escuelas reales (las demo y de pruebas no entran). */
    nombresDeEscuelas(ids: string[]): Promise<Map<string, string>>;
    enviar(p: { clave: string; schoolId: string; asunto: string; html: string; texto: string[] }): Promise<'enviado' | 'duplicado' | 'fallo'>;
}

const DEPS: DepsSilencio = {
    async dispositivosActivos() {
        const { data, error } = await supabase.from('turnstile_devices')
            .select('school_id, device_name, last_seen_at').eq('is_active', true).limit(LIMITE);
        if (error) { console.warn('[silencio-marcaciones] no se pudo leer turnstile_devices', { err: error.message }); return []; }
        return (data ?? []) as DispositivoActivo[];
    },
    async escuelasConEventos(ids, desdeIso) {
        if (ids.length === 0) return new Set();
        const { data, error } = await supabase.from('access_events')
            .select('school_id').in('school_id', ids).gte('occurred_at', desdeIso).limit(LIMITE);
        // Sin poder leer, se da por «con eventos»: es preferible no avisar que avisar de todas.
        if (error) { console.warn('[silencio-marcaciones] no se pudo leer access_events', { err: error.message }); return new Set(ids); }
        return new Set(((data ?? []) as any[]).map((f) => f.school_id as string));
    },
    async ultimoEvento(schoolId) {
        const { data } = await supabase.from('access_events').select('occurred_at')
            .eq('school_id', schoolId).order('occurred_at', { ascending: false }).limit(1);
        return ((data ?? [])[0] as any)?.occurred_at ?? null;
    },
    async conteoEventos(schoolId, desdeIso, hastaIso) {
        const { count, error } = await supabase.from('access_events')
            .select('id', { count: 'exact', head: true })
            .eq('school_id', schoolId).gte('occurred_at', desdeIso).lt('occurred_at', hastaIso);
        if (error) { console.warn('[silencio-marcaciones] no se pudo contar access_events', { err: error.message }); return 0; }
        return count ?? 0;
    },
    async nombresDeEscuelas(ids) {
        const out = new Map<string, string>();
        if (ids.length === 0) return out;
        const { data, error } = await supabase.from('schools').select('id, name, is_demo, account_type').in('id', ids);
        if (error) { console.warn('[silencio-marcaciones] no se pudo leer schools', { err: error.message }); return out; }
        for (const e of (data ?? []) as any[]) if (e.account_type === 'real' && e.is_demo !== true) out.set(e.id, e.name);
        return out;
    },
    async enviar({ clave, schoolId, asunto, html, texto }) {
        const destinos = correosDeSoporte();
        if (destinos.length === 0) return 'fallo';
        return enviarConReserva({
            clave, tipo: 'silencio_marcaciones', schoolId, refId: null, destinos,
            data: {}, plantilla: null,
            respaldo: { subject: asunto, titulo: asunto, lineas: texto, html },
        });
    },
};

export async function runSilencioMarcaciones(
    opts: { ahora?: number; deps?: Partial<DepsSilencio> } = {},
): Promise<{ revisadas: number; silenciosas: number; enviados: number }> {
    const ahora = opts.ahora ?? Date.now();
    const d = { ...DEPS, ...(opts.deps ?? {}) };
    const nada = { revisadas: 0, silenciosas: 0, enviados: 0 };

    if (!dentroDeHorario(ahora)) return nada;

    const vivas = escuelasConLatidoVivo(await d.dispositivosActivos(), ahora);
    if (vivas.size === 0) return nada;

    const nombres = await d.nombresDeEscuelas([...vivas.keys()]);
    const ids = [...vivas.keys()].filter((id) => nombres.has(id));
    if (ids.length === 0) return nada;

    const conEventos = await d.escuelasConEventos(ids, new Date(ahora - SILENCIO_HORAS * HORA_MS).toISOString());
    const calladas = ids.filter((id) => !conEventos.has(id));

    let silenciosas = 0;
    let enviados = 0;
    for (const id of calladas) {
        // Solo las calladas llegan acá: una base histórica por escuela, no por cada escuela del sistema.
        const conteos = await Promise.all(ventanasSemanales(ahora).map((v) => d.conteoEventos(id, v.desde, v.hasta)));
        const esperado = evaluarEsperado(conteos);
        if (!esperado.esperaActividad) continue;
        silenciosas++;

        const s: Silencio = {
            schoolId: id, nombre: nombres.get(id)!, dispositivos: vivas.get(id) ?? [],
            ultimoEventoIso: await d.ultimoEvento(id), esperado,
        };
        const { asunto, html, texto } = armarCorreo(s, ahora);
        // Un correo por escuela y por bloque de 6 h (0-5, 6-11, 12-17, 18-23 COT) mientras dure el silencio.
        const bloque = Math.floor(horaColombiaNum(ahora) / 6);
        const clave = `silencio-marcaciones:${id}:${fechaColombia(ahora)}:${bloque}`;
        const r = await d.enviar({ clave, schoolId: id, asunto, html, texto });
        console.warn(`[CRON] Silencio de marcaciones: ${s.nombre} sin marcaciones hace ≥${SILENCIO_HORAS} h (esperadas ~${esperado.promedio.toFixed(1)}); correo ${r}.`);
        if (r === 'enviado') enviados++;
    }
    return { revisadas: ids.length, silenciosas, enviados };
}
