/**
 * Centinela de negocio: UN correo al día al equipo SportMaps (correosDeSoporte → contacto@sportmaps.co)
 * con lo que se está atascando en las escuelas. Invisible para las escuelas: no escribe nada ni les avisa.
 *
 * Reglas v1 (todas de solo lectura, una consulta por regla, sin N+1):
 *  1. proveedores: errores de lectura de comprobantes (sin crédito, 429/503, cuota) en las últimas 24 h.
 *  2. solicitudes de unión pendientes hace más de 2 días.
 *  3. comprobantes por clasificar con más de 3 días.
 *  4. pagos «awaiting_approval» con más de 7 días.
 *  5. comprobantes por validar SIN lectura automática (proveedores caídos); la relectura los recoge sola.
 *  7. WhatsApp: respuestas SALIENTES que Meta rechazó en las últimas 24 h (p. ej. #131042, problema de pago
 *     de la cuenta). Avisa si hay al menos WA_FALLOS_MIN fallos y son >= WA_FALLOS_PROPORCION de lo enviado.
 *  6. (solo los lunes) escuelas cuyo uso baja: asistencia de los últimos 30 días vs los 30 anteriores,
 *     o sin asistencia hace más de 14 días habiendo tenido volumen.
 *
 * Solo manda si hay algo que reportar. Idempotente entre los 3 BFF: reserva por día en email_sends
 * (enviarConReserva). Solo producción; kill-switch DISABLE_CENTINELA_NEGOCIO=true.
 */
import { supabase } from '../config/supabase';
import { correosDeSoporte, enviarConReserva, escaparHtml, fechaColombia } from '../services/avisos-correo.service';

const DIA_MS = 24 * 3600_000;
export const UMBRAL_UNION_DIAS = 2;
export const UMBRAL_POR_CLASIFICAR_DIAS = 3;
export const UMBRAL_POR_VALIDAR_DIAS = 7;
const LIMITE = 2000;

export function centinelaNegocioActivo(env: NodeJS.ProcessEnv = process.env): boolean {
    if (env.DISABLE_CENTINELA_NEGOCIO === 'true') return false;
    if (env.NODE_ENV === 'production') return true;
    return env.CENTINELA_NEGOCIO_FUERA_DE_PROD === 'true';
}

export const WA_FALLOS_MIN = 5;
export const WA_FALLOS_PROPORCION = 0.1;

export interface MensajeSaliente { school_id: string | null; status: string | null; error_detail: string | null }

/** Causa legible de un fallo de envío de WhatsApp (código de Meta). Pura. */
export function causaFalloWhatsapp(detalle: string | null | undefined): string {
    const d = String(detalle ?? '');
    if (d.includes('131042')) return 'Meta rechaza por problema de pago de la cuenta (#131042)';
    if (d.includes('131047') || d.includes('131026')) return 'Fuera de la ventana de 24 h o número sin WhatsApp (#131047/#131026)';
    if (d.includes('131056') || d.includes('130429')) return 'Límite de envío de Meta (#131056/#130429)';
    const m = d.match(/\(#(\d+)\)/);
    return m ? `Meta rechazó el envío (#${m[1]})` : 'Envío rechazado (otra causa)';
}

/** Por escuela: fallos de envío de las últimas 24 h si pasan el umbral (cantidad y proporción). Pura. */
export function evaluarFallosWhatsapp(filas: MensajeSaliente[], nombres: Map<string, string>): string[] {
    const por = new Map<string, { total: number; fallos: number; causas: Map<string, number> }>();
    for (const f of filas) {
        if (!f.school_id || !nombres.has(f.school_id)) continue;
        const cur = por.get(f.school_id) ?? { total: 0, fallos: 0, causas: new Map() };
        cur.total++;
        if (f.status === 'failed') {
            cur.fallos++;
            const c = causaFalloWhatsapp(f.error_detail);
            cur.causas.set(c, (cur.causas.get(c) ?? 0) + 1);
        }
        por.set(f.school_id, cur);
    }
    const out: string[] = [];
    for (const [id, v] of [...por.entries()].sort((a, b) => b[1].fallos - a[1].fallos)) {
        if (v.fallos < WA_FALLOS_MIN || v.fallos / v.total < WA_FALLOS_PROPORCION) continue;
        const causas = [...v.causas.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c}: ${n}`).join('; ');
        out.push(`${nombres.get(id)}: ${v.fallos} de ${v.total} mensajes salientes fallaron (${Math.round((v.fallos / v.total) * 100)} %). ${causas}`);
    }
    return out;
}

export const USO_MIN_VOLUMEN = 100;
export const USO_CAIDA = 0.6;
export const USO_SIN_ASISTENCIA_DIAS = 14;

export interface UsoEscuela { schoolId: string; actual: number; previa: number; ultimoDias: number; motivo: string }

/** Escuelas cuyo uso de asistencia baja o se detuvo. Pura. `filas` = registros de los últimos 90 días. */
export function evaluarUsoEscuelas(filas: Array<{ school_id: string; created_at: string }>, ahora: number): UsoEscuela[] {
    const por = new Map<string, { actual: number; previa: number; ultimo: number }>();
    for (const f of filas) {
        const t = new Date(f.created_at).getTime();
        const edad = (ahora - t) / DIA_MS;
        const cur = por.get(f.school_id) ?? { actual: 0, previa: 0, ultimo: 0 };
        if (edad <= 30) cur.actual++; else if (edad <= 60) cur.previa++;
        cur.ultimo = Math.max(cur.ultimo, t);
        por.set(f.school_id, cur);
    }
    const out: UsoEscuela[] = [];
    for (const [schoolId, v] of por) {
        const ultimoDias = Math.floor((ahora - v.ultimo) / DIA_MS);
        const tuvoVolumen = Math.max(v.actual, v.previa) >= USO_MIN_VOLUMEN;
        let motivo = '';
        if (tuvoVolumen && ultimoDias > USO_SIN_ASISTENCIA_DIAS) motivo = `sin asistencia hace ${ultimoDias} días`;
        else if (v.previa >= USO_MIN_VOLUMEN && v.actual < v.previa * USO_CAIDA) motivo = `la asistencia cayó de ${v.previa} a ${v.actual} registros`;
        if (motivo) out.push({ schoolId, actual: v.actual, previa: v.previa, ultimoDias, motivo });
    }
    return out.sort((a, b) => b.previa - a.previa);
}

/** 1 = lunes, en hora de Colombia. */
export function esLunesColombia(ahora: number): boolean {
    return new Date(ahora - 5 * 3600_000).getUTCDay() === 1;
}

export interface Hallazgo { regla: string; titulo: string; detalle: string[] }

/** Agrupa errores de proveedor por causa legible. Pura. */
export function clasificarErrorProveedor(msg: string | null | undefined): string | null {
    const m = String(msg ?? '').toLowerCase();
    if (!m) return null;
    if (m.includes('credit balance')) return 'Anthropic sin crédito';
    if (m.includes('quota') || m.includes('insufficient_quota')) return 'Cuota agotada de un proveedor de IA';
    if (m.includes('503') || m.includes('unavailable') || m.includes('overloaded')) return 'Proveedor de IA caído o saturado (503)';
    if (m.includes('429') || m.includes('rate limit')) return 'Proveedor de IA limitando (429)';
    if (m.includes('timeout') || m.includes('timed out') || m.includes('aborted')) return 'Tiempo de espera agotado leyendo comprobantes';
    return null;
}

export function agruparErrores(mensajes: Array<string | null | undefined>): Map<string, number> {
    const out = new Map<string, number>();
    for (const m of mensajes) {
        const causa = clasificarErrorProveedor(m);
        if (causa) out.set(causa, (out.get(causa) ?? 0) + 1);
    }
    return out;
}

/** Cuenta por escuela y devuelve «Escuela: N (el más viejo, X días)». Pura. */
export function resumirPorEscuela(
    filas: Array<{ school_id: string; created_at: string }>,
    nombres: Map<string, string>,
    ahora: number,
): string[] {
    const por = new Map<string, { n: number; viejo: number }>();
    for (const f of filas) {
        const t = new Date(f.created_at).getTime();
        const cur = por.get(f.school_id) ?? { n: 0, viejo: t };
        cur.n++; cur.viejo = Math.min(cur.viejo, t);
        por.set(f.school_id, cur);
    }
    return [...por.entries()]
        .sort((a, b) => b[1].n - a[1].n)
        .map(([id, v]) => `${nombres.get(id) ?? id.slice(0, 8)}: ${v.n} (la más vieja, ${Math.floor((ahora - v.viejo) / DIA_MS)} días)`);
}

export interface DepsCentinela {
    erroresDeProveedor(desdeIso: string): Promise<Array<string | null>>;
    solicitudesUnion(antesDeIso: string): Promise<Array<{ school_id: string; created_at: string }>>;
    porClasificar(antesDeIso: string): Promise<Array<{ school_id: string; created_at: string }>>;
    pagosPorValidar(antesDeIso: string): Promise<Array<{ school_id: string; created_at: string }>>;
    sinLectura(): Promise<Array<{ school_id: string; created_at: string }>>;
    mensajesSalientes(desdeIso: string): Promise<MensajeSaliente[]>;
    asistencia90d(desdeIso: string): Promise<Array<{ school_id: string; created_at: string }>>;
    nombresDeEscuelas(ids: string[]): Promise<Map<string, string>>;
    enviar(p: { clave: string; asunto: string; html: string; texto: string[] }): Promise<'enviado' | 'duplicado' | 'fallo'>;
}

async function leer<T>(q: PromiseLike<{ data: any; error: any }>, etiqueta: string): Promise<T[]> {
    const { data, error } = await q;
    if (error) { console.warn(`[centinela-negocio] no se pudo leer ${etiqueta}`, { err: error.message }); return []; }
    return (data ?? []) as T[];
}

const DEPS: DepsCentinela = {
    async erroresDeProveedor(desdeIso) {
        const f = await leer<{ error_message: string | null }>(
            supabase.from('whatsapp_inbound_queue').select('error_message')
                .not('error_message', 'is', null).gte('created_at', desdeIso).limit(LIMITE), 'errores de proveedor');
        return f.map((x) => x.error_message);
    },
    solicitudesUnion: (antes) => leer(
        supabase.from('school_join_requests').select('school_id, created_at')
            .eq('status', 'pending').lte('created_at', antes).limit(LIMITE), 'solicitudes de unión'),
    porClasificar: (antes) => leer(
        supabase.from('wa_comprobantes_por_clasificar').select('school_id, created_at')
            .eq('estado', 'por_clasificar').lte('created_at', antes).limit(LIMITE), 'por clasificar'),
    pagosPorValidar: (antes) => leer(
        supabase.from('payments').select('school_id, created_at')
            .eq('status', 'awaiting_approval').lte('created_at', antes).limit(LIMITE), 'pagos por validar'),
    sinLectura: () => leer(
        supabase.from('payments').select('school_id, created_at')
            .eq('status', 'awaiting_approval').eq('receipt_verdict', 'amarillo')
            .contains('receipt_verdict_reasons', [{ code: 'LECTURA_FALLIDA' }]).limit(LIMITE), 'comprobantes sin lectura'),
    async mensajesSalientes(desdeIso) {
        const f = await leer<{ status: string | null; error_detail: string | null; whatsapp_conversations: { school_id: string | null } | null }>(
            supabase.from('whatsapp_messages').select('status, error_detail, whatsapp_conversations(school_id)')
                .eq('direction', 'outbound').gte('created_at', desdeIso).limit(LIMITE), 'mensajes salientes');
        return f.map((x) => ({ school_id: x.whatsapp_conversations?.school_id ?? null, status: x.status, error_detail: x.error_detail }));
    },
    async asistencia90d(desdeIso) {
        // Una vez por semana; páginas de 1000 (tope de PostgREST) y tope duro para no quemar IO.
        const out: Array<{ school_id: string; created_at: string }> = [];
        for (let desde = 0; desde < 30_000; desde += 1000) {
            const { data, error } = await supabase.from('attendance_records').select('school_id, created_at')
                .gte('created_at', desdeIso).order('created_at', { ascending: true }).range(desde, desde + 999);
            if (error) { console.warn('[centinela-negocio] no se pudo leer asistencia', { err: error.message }); break; }
            out.push(...((data ?? []) as any[]));
            if (!data || data.length < 1000) break;
        }
        return out;
    },
    async nombresDeEscuelas(ids) {
        const out = new Map<string, string>();
        if (ids.length === 0) return out;
        // Solo escuelas reales: las demo y de pruebas no entran al centinela (mismo criterio que pagos-por-validar).
        const f = await leer<{ id: string; name: string; is_demo: boolean | null; account_type: string | null }>(
            supabase.from('schools').select('id, name, is_demo, account_type').in('id', ids), 'escuelas');
        for (const e of f) if (e.account_type === 'real' && e.is_demo !== true) out.set(e.id, e.name);
        return out;
    },
    async enviar({ clave, asunto, html, texto }) {
        const destinos = correosDeSoporte();
        if (destinos.length === 0) return 'fallo';
        return enviarConReserva({
            clave, tipo: 'centinela_negocio', schoolId: null, refId: null, destinos,
            data: {}, plantilla: null,
            respaldo: { subject: asunto, titulo: asunto, lineas: texto, html },
        });
    },
};

export function armarCorreo(hallazgos: Hallazgo[], fecha: string): { asunto: string; html: string; texto: string[] } {
    const asunto = `Centinela SportMaps ${fecha}: ${hallazgos.length} cosa(s) atascada(s)`;
    const texto: string[] = [];
    const bloques = hallazgos.map((h) => {
        texto.push(h.titulo, ...h.detalle);
        return `<h3 style="color:#248223;margin:18px 0 6px;">${escaparHtml(h.titulo)}</h3><ul style="margin:0;padding-left:18px;color:#4a4a4a;line-height:1.6;">`
            + h.detalle.map((d) => `<li>${escaparHtml(d)}</li>`).join('') + '</ul>';
    }).join('');
    const html = `<div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;padding:24px;border-top:3px solid #248223;">`
        + `<h2 style="color:#248223;margin-top:0;">${escaparHtml(asunto)}</h2>${bloques}</div>`;
    return { asunto, html, texto };
}

export async function runCentinelaNegocio(
    opts: { ahora?: number; deps?: Partial<DepsCentinela> } = {},
): Promise<{ hallazgos: number; resultado: 'enviado' | 'duplicado' | 'fallo' | 'nada' }> {
    const ahora = opts.ahora ?? Date.now();
    const d = { ...DEPS, ...(opts.deps ?? {}) };
    const iso = (dias: number) => new Date(ahora - dias * DIA_MS).toISOString();

    const [errores, union0, clasif0, validar0, sinLec0, salientes] = await Promise.all([
        d.erroresDeProveedor(iso(1)),
        d.solicitudesUnion(iso(UMBRAL_UNION_DIAS)),
        d.porClasificar(iso(UMBRAL_POR_CLASIFICAR_DIAS)),
        d.pagosPorValidar(iso(UMBRAL_POR_VALIDAR_DIAS)),
        d.sinLectura(),
        d.mensajesSalientes(iso(1)),
    ]);

    const usoBruto = esLunesColombia(ahora) ? evaluarUsoEscuelas(await d.asistencia90d(iso(90)), ahora) : [];

    const ids = [...new Set([...union0, ...clasif0, ...validar0, ...sinLec0].map((f) => f.school_id).concat(usoBruto.map((u) => u.schoolId)).concat(salientes.filter((m) => m.status === 'failed' && m.school_id).map((m) => m.school_id as string)))];
    const nombres = ids.length ? await d.nombresDeEscuelas(ids) : new Map<string, string>();
    const reales = <T extends { school_id: string }>(l: T[]) => l.filter((f) => nombres.has(f.school_id));
    const union = reales(union0), clasif = reales(clasif0), validar = reales(validar0), sinLec = reales(sinLec0);
    const uso = usoBruto.filter((u) => nombres.has(u.schoolId));

    const hallazgos: Hallazgo[] = [];
    const causas = agruparErrores(errores);
    if (causas.size > 0) {
        hallazgos.push({
            regla: 'proveedores', titulo: 'Fallos de proveedores en las últimas 24 h',
            detalle: [...causas.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c}: ${n} comprobante(s)`),
        });
    }
    if (union.length) hallazgos.push({ regla: 'union', titulo: `Solicitudes de unión sin atender (más de ${UMBRAL_UNION_DIAS} días)`, detalle: resumirPorEscuela(union, nombres, ahora) });
    if (clasif.length) hallazgos.push({ regla: 'por_clasificar', titulo: `Comprobantes por clasificar (más de ${UMBRAL_POR_CLASIFICAR_DIAS} días)`, detalle: resumirPorEscuela(clasif, nombres, ahora) });
    if (validar.length) hallazgos.push({ regla: 'por_validar', titulo: `Pagos por validar (más de ${UMBRAL_POR_VALIDAR_DIAS} días)`, detalle: resumirPorEscuela(validar, nombres, ahora) });

    if (sinLec.length) hallazgos.push({ regla: 'sin_lectura', titulo: 'Comprobantes por validar sin lectura automática (se releen solos cuando el lector responda)', detalle: resumirPorEscuela(sinLec, nombres, ahora) });
    const fallosWa = evaluarFallosWhatsapp(salientes, nombres);
    if (fallosWa.length) hallazgos.push({ regla: 'whatsapp_fallos', titulo: 'WhatsApp: mensajes salientes rechazados por Meta en las últimas 24 h (el bot responde pero no llega)', detalle: fallosWa });
    if (uso.length) hallazgos.push({ regla: 'uso', titulo: 'Escuelas cuyo uso baja (asistencia)', detalle: uso.map((u) => `${nombres.get(u.schoolId) ?? u.schoolId.slice(0, 8)}: ${u.motivo}`) });

    if (hallazgos.length === 0) return { hallazgos: 0, resultado: 'nada' };
    const fecha = fechaColombia(ahora);
    const { asunto, html, texto } = armarCorreo(hallazgos, fecha);
    const resultado = await d.enviar({ clave: `centinela-negocio:${fecha}`, asunto, html, texto });
    return { hallazgos: hallazgos.length, resultado };
}
