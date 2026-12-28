/**
 * Batería F6 — IA sobre documentos y resultados (spec docs/specs/bateria-de-pruebas.md §9b).
 *
 * Mismo esquema de cobro que la pizarra (D14, tactical-ai.service.ts):
 *   1. Caché por contenido (bateria_ia_cache, deny-all, solo service_role): USD 0.
 *   2. tactical_ai_reserve (mismo cupo por usuario y techo por escuela). Sin saldo → 402
 *      needs_more y NO se llama al modelo.
 *   3. Modelo (bateria-ia-llm.generarJsonBateria).
 *   4. Validación (bateria-ia-shapes). Si falla el modelo o la salida no sirve → se LIBERA
 *      la reserva (tactical_ai_release): nadie paga un error.
 *   5. tactical_ai_settle con el costo real (tokens × precio del modelo).
 *   6. Se guarda en la caché.
 *
 * Quién puede pedir lo decide la RUTA con la identidad del usuario (userClient + RLS),
 * ANTES de llegar aquí. Este servicio usa service_role.
 */
import { randomUUID } from 'node:crypto';
import { supabase } from '../config/supabase';
import { fallasDeError, type JsonEstructuradoResult } from './llm.service';
import { isMissingRpc, supabaseLedger, type TacticalAiLedger } from './tactical-ai.service';
import { AI_SPORTS_BUDGET, costMicroUsd, toPublicBalance, type AiBudgetBalance, type BudgetSport, type LedgerSnapshot } from './tactical-ai-budget';
import { generarJsonBateria, type PeticionBateriaIa } from './bateria-ia-llm';
import { SalidaInvalidaError } from './bateria-ia-shapes';
import { nombreSeguro, type MimePermitido } from './bateria-ia-archivos';

export const BUCKET_DOCUMENTOS = 'bateria-documentos';
export const DIAS_RETENCION_RESULTADOS = 90;

export type TipoDocumento = 'manual' | 'baremo' | 'planilla' | 'foto' | 'otro';
export const TIPOS_DOCUMENTO: readonly TipoDocumento[] = ['manual', 'baremo', 'planilla', 'foto', 'otro'];
/** Configuración del club: solo admin o metodólogo los suben. */
export const TIPOS_GESTION: ReadonlySet<TipoDocumento> = new Set(['manual', 'baremo']);

export type TipoIa = 'configurar' | 'leer_planilla' | 'analizar_grupo' | 'analizar_deportista';

/** Lo que se reserva antes de llamar (microdólares). Se cobra el costo real. */
const RESERVA_DEFAULT: Record<TipoIa, number> = {
    configurar: 400_000, // Sonnet con un manual largo (PDF de decenas de páginas)
    analizar_grupo: 100_000, // Sonnet, solo texto
    leer_planilla: 80_000, // Haiku con fotos/PDF
    analizar_deportista: 30_000, // Haiku, solo texto
};
export function reservaDe(tipo: TipoIa): number {
    const env = Number(process.env[`BATERIA_IA_RESERVA_${tipo.toUpperCase()}_MICRO_USD`]);
    return Math.max(1, Math.min(5_000_000, Number.isFinite(env) && env > 0 ? env : RESERVA_DEFAULT[tipo]));
}

export const BATERIA_IA_TIMEOUT_MS = Number(process.env.BATERIA_IA_TIMEOUT_MS) || 120_000;

/**
 * Etiqueta del cupo en tactical_ai_runs. Su CHECK (20261015171128) solo admite los
 * deportes de la pizarra; 'bateria' exige ampliar ese CHECK. Mientras tanto se usa el
 * deporte de la batería si es de la lista, si no 'voleibol'. BATERIA_IA_SPORT lo fuerza
 * (p. ej. 'bateria' cuando exista la migración).
 */
export function sportDelCupo(sportKey: string | null | undefined): string {
    const env = (process.env.BATERIA_IA_SPORT || '').trim();
    if (env) return env;
    return (AI_SPORTS_BUDGET as readonly string[]).includes(String(sportKey)) ? String(sportKey) : 'voleibol';
}
export function sportParaMensaje(sport: string): BudgetSport | null {
    return (AI_SPORTS_BUDGET as readonly string[]).includes(sport) ? (sport as BudgetSport) : null;
}

type Log = { warn: (o: any, m?: string) => void; info?: (o: any, m?: string) => void };

export type ResultadoIa<T> =
    | { status: 200; body: { resultado: T; cached: boolean; balance: AiBudgetBalance | null; modelo: string | null } }
    | { status: 402; body: { error: string; needs_more: true; limited_by: 'user' | 'school' | null; balance: AiBudgetBalance } }
    | { status: 422 | 502 | 503 | 504; body: { error: string; detalle?: string } };

const EXHAUSTED_MSG = {
    user: 'Usaste tu IA de este mes.',
    school: 'Tu escuela usó toda la IA de este mes.',
} as const;

// ─── Caché ──────────────────────────────────────────────────────────────────

async function leerCache(schoolId: string, tipo: TipoIa, hash: string, log?: Log): Promise<{ respuesta: unknown; modelo: string | null } | null> {
    const { data, error } = await supabase.from('bateria_ia_cache' as any)
        .select('respuesta, modelo').eq('school_id', schoolId).eq('tipo', tipo).eq('hash', hash).maybeSingle();
    if (error) {
        log?.warn({ err: error }, 'bateria-ia: no se pudo leer la caché');
        return null;
    }
    return data ? { respuesta: (data as any).respuesta, modelo: (data as any).modelo ?? null } : null;
}

async function guardarCache(schoolId: string, tipo: TipoIa, hash: string, respuesta: unknown, modelo: string, log?: Log) {
    const { error } = await supabase.from('bateria_ia_cache' as any)
        .insert({ school_id: schoolId, tipo, hash, respuesta, modelo: modelo.slice(0, 120) } as any);
    if (error && String((error as any).code) !== '23505') log?.warn({ err: error }, 'bateria-ia: no se pudo guardar la caché');
}

// ─── Núcleo: caché → reserva → modelo → validación → cobro → caché ──────────

export async function ejecutarIa<T>(args: {
    schoolId: string;
    userId: string;
    sport: string;
    tipo: TipoIa;
    hash: string;
    peticion: () => Promise<PeticionBateriaIa>;
    validar: (texto: string) => T;
    /** Revisión final del prompt antes de enviarlo (fugas de datos). Devuelve un error para no enviar. */
    revisar?: (p: PeticionBateriaIa) => string | null;
    log?: Log;
    ledger?: TacticalAiLedger;
    llamar?: (p: PeticionBateriaIa) => Promise<JsonEstructuradoResult>;
}): Promise<ResultadoIa<T>> {
    const { schoolId, userId, sport, tipo, hash, log } = args;
    const ledger = args.ledger ?? supabaseLedger;
    const llamar = args.llamar ?? generarJsonBateria;

    // 1. Caché
    const cache = await leerCache(schoolId, tipo, hash, log);
    if (cache) {
        const snap = await ledger.cacheHit({ schoolId, userId, sport }).catch((err) => {
            if (!isMissingRpc(err)) log?.warn({ err }, 'bateria-ia: no se pudo contar el acierto de caché');
            return null;
        });
        return { status: 200, body: { resultado: cache.respuesta as T, cached: true, balance: snap ? toPublicBalance(snap) : null, modelo: cache.modelo } };
    }

    // Se arma la petición ANTES de reservar: si un archivo no se puede leer, no se reserva nada.
    let peticion: PeticionBateriaIa;
    try {
        peticion = await args.peticion();
    } catch (err: any) {
        if (err?.name === 'ArchivoIlegibleError' || err?.name === 'PeticionInvalidaError') {
            return { status: 422, body: { error: String(err.message) } };
        }
        throw err;
    }
    const problema = args.revisar?.(peticion) ?? null;
    if (problema) {
        log?.warn({ tipo }, 'bateria-ia: el prompt tenía datos personales; no se envió');
        return { status: 422, body: { error: problema } };
    }

    // 2. Reserva
    let reservado: LedgerSnapshot;
    try {
        reservado = await ledger.reserve({ schoolId, userId, sport, estimateMicro: reservaDe(tipo) });
    } catch (err) {
        if (isMissingRpc(err)) return { status: 503, body: { error: 'El análisis con IA todavía no está habilitado en esta cuenta. Intenta más tarde.' } };
        throw err;
    }
    if (!reservado?.ok || !reservado.reservation_id) {
        const balance = toPublicBalance(reservado);
        const scope = reservado?.denied_scope ?? balance.limited_by ?? 'user';
        return { status: 402, body: { error: EXHAUSTED_MSG[scope], needs_more: true, limited_by: scope, balance } };
    }
    const reservationId = reservado.reservation_id;
    const liberar = async () => {
        try { await ledger.release(reservationId); } catch (err) {
            log?.warn({ err }, 'bateria-ia: no se pudo liberar la reserva (vence sola)');
        }
    };

    // 3. Modelo
    let llm: JsonEstructuradoResult;
    try {
        llm = await llamar({ ...peticion, schoolId, timeoutMs: peticion.timeoutMs ?? BATERIA_IA_TIMEOUT_MS });
    } catch (err) {
        await liberar();
        const fallas = fallasDeError(err);
        log?.warn({ fallas, tipo }, 'bateria-ia: el modelo no respondió');
        const timeout = fallas.length > 0 && fallas.every((f) => /timeout|timed out|aborted/i.test(f.error));
        return timeout
            ? { status: 504, body: { error: 'La IA tardó demasiado en responder. No se descontó nada de tu cupo; intenta de nuevo.' } }
            : { status: 502, body: { error: 'La IA no está disponible en este momento. No se descontó nada de tu cupo; intenta en unos minutos.' } };
    }

    // 4. Validación
    let resultado: T;
    try {
        resultado = args.validar(llm.texto);
    } catch (err) {
        await liberar();
        log?.warn({ err: (err as Error).message, provider: llm.provider, tipo }, 'bateria-ia: salida inválida');
        return {
            status: 502,
            body: {
                error: 'La IA respondió algo que no se pudo usar. No se descontó nada de tu cupo; intenta de nuevo.',
                detalle: err instanceof SalidaInvalidaError ? err.code : undefined,
            },
        };
    }

    // 5. Cobro del costo real
    const tokens = {
        input: llm.tokens?.input ?? 0, output: llm.tokens?.output ?? 0,
        cacheRead: llm.tokens?.cacheRead ?? 0, cacheWrite: llm.tokens?.cacheWrite ?? 0,
    };
    const costo = costMicroUsd(llm.model, llm.tokens, reservaDe(tipo));
    if (!costo.priced) log?.warn({ model: llm.model }, 'bateria-ia: modelo sin precio o sin tokens; se cobró el estimado');
    let cobrado: LedgerSnapshot | null = null;
    try {
        cobrado = await ledger.settle({
            reservationId, costMicro: costo.micro, provider: String(llm.provider), model: String(llm.model).slice(0, 120), tokens,
        });
    } catch (err) {
        log?.warn({ err, reservationId }, 'bateria-ia: no se pudo cobrar');
    }
    log?.info?.({ tipo, model: llm.model, costo_micro_usd: costo.micro, tokens }, 'bateria-ia: costo real');

    // 6. Caché
    await guardarCache(schoolId, tipo, hash, resultado, String(llm.model), log);

    return { status: 200, body: { resultado, cached: false, balance: cobrado ? toPublicBalance(cobrado) : null, modelo: String(llm.model) } };
}

// ─── Documentos (bucket privado, §9b.4) ─────────────────────────────────────

export function borrarDespues(tipo: TipoDocumento, ahora = new Date()): string | null {
    if (TIPOS_GESTION.has(tipo)) return null;
    return new Date(ahora.getTime() + DIAS_RETENCION_RESULTADOS * 86_400_000).toISOString();
}

/** Borra (storage + fila) los documentos vencidos de la escuela. Devuelve cuántos. */
export async function purgarVencidos(schoolId: string, log?: Log, ahora = new Date()): Promise<number> {
    const { data, error } = await supabase.from('bateria_documentos' as any)
        .select('id, storage_path').eq('school_id', schoolId).lt('borrar_despues', ahora.toISOString()).limit(500);
    if (error) {
        log?.warn({ err: error }, 'bateria-ia: no se pudieron listar los vencidos');
        return 0;
    }
    const filas = (data ?? []) as { id: string; storage_path: string }[];
    if (filas.length === 0) return 0;
    const { error: errSt } = await supabase.storage.from(BUCKET_DOCUMENTOS).remove(filas.map((f) => f.storage_path));
    if (errSt) {
        // Sin borrar el archivo no se borra la fila: si no, quedaría huérfano para siempre.
        log?.warn({ err: errSt }, 'bateria-ia: no se pudieron borrar los archivos vencidos');
        return 0;
    }
    const { error: errDel } = await supabase.from('bateria_documentos' as any).delete().in('id', filas.map((f) => f.id));
    if (errDel) {
        log?.warn({ err: errDel }, 'bateria-ia: no se pudieron borrar las filas vencidas');
        return 0;
    }
    return filas.length;
}

export interface DocumentoNuevo {
    nombre: string; tipo: TipoDocumento; mime: MimePermitido; datos: Buffer;
}
export interface DocumentoGuardado {
    id: string; nombre: string; tipo: TipoDocumento; mime: string; bytes: number; borrar_despues: string | null; storage_path: string;
}

/** Sube al bucket y registra. Si algo falla, no deja archivos sueltos. */
export async function guardarDocumentos(args: {
    schoolId: string; userId: string; bateriaId?: string | null; jornadaId?: string | null; archivos: DocumentoNuevo[]; log?: Log;
}): Promise<DocumentoGuardado[]> {
    const subidos: string[] = [];
    const filas: DocumentoGuardado[] = [];
    try {
        for (const a of args.archivos) {
            const id = randomUUID();
            const path = `${args.schoolId}/${id}-${nombreSeguro(a.nombre)}`;
            const { error } = await supabase.storage.from(BUCKET_DOCUMENTOS).upload(path, a.datos, { contentType: a.mime, upsert: false });
            if (error) throw error;
            subidos.push(path);
            filas.push({
                id, nombre: String(a.nombre).trim().slice(0, 200) || 'archivo', tipo: a.tipo, mime: a.mime, bytes: a.datos.length,
                borrar_despues: borrarDespues(a.tipo), storage_path: path,
            });
        }
        const { error } = await supabase.from('bateria_documentos' as any).insert(filas.map((f) => ({
            id: f.id, school_id: args.schoolId, bateria_id: args.bateriaId ?? null, jornada_id: args.jornadaId ?? null,
            tipo: f.tipo, storage_path: f.storage_path, nombre: f.nombre, mime: f.mime, bytes: f.bytes,
            subido_por: args.userId, borrar_despues: f.borrar_despues,
        })) as any);
        if (error) throw error;
        return filas;
    } catch (err) {
        if (subidos.length) {
            await supabase.storage.from(BUCKET_DOCUMENTOS).remove(subidos).then(undefined, () => undefined);
        }
        throw err;
    }
}

export async function descargarDocumento(storagePath: string): Promise<Buffer> {
    const { data, error } = await supabase.storage.from(BUCKET_DOCUMENTOS).download(storagePath);
    if (error || !data) throw error ?? new Error('documento_no_encontrado');
    return Buffer.from(await (data as Blob).arrayBuffer());
}
