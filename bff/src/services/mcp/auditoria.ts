/**
 * auditoria — cada llamada del conector deja rastro en security_audit_log como `mcp:<herramienta>`
 * (spec §8; la política v3.0 §8.3 lo promete). D7: FALLA CERRADA — si no se pudo escribir el
 * rastro, la herramienta no entrega datos.
 *
 * Qué se guarda: escuela, persona, cliente OAuth, herramienta y un RESUMEN de parámetros
 * (solo claves permitidas y valores escalares cortos). Nunca el resultado ni los tokens.
 */

import { writeAudit } from '../../utils/auditWrite';
import type { AlcanceMcp } from './alcance-mcp';

const PARAMS_PERMITIDOS = new Set(['desde', 'hasta', 'agrupar', 'mes', 'grupo_id', 'limite']);

export function resumenDeParametros(args: unknown): Record<string, string | number | boolean> {
    const salida: Record<string, string | number | boolean> = {};
    if (!args || typeof args !== 'object') return salida;
    for (const [k, v] of Object.entries(args as Record<string, unknown>)) {
        if (!PARAMS_PERMITIDOS.has(k)) continue;
        if (typeof v === 'string') salida[k] = v.slice(0, 40);
        else if (typeof v === 'number' || typeof v === 'boolean') salida[k] = v;
    }
    return salida;
}

export interface EntradaAuditoria {
    alcance: AlcanceMcp;
    herramienta: string;
    args: unknown;
    ok: boolean;
    motivo?: string;
    ip?: string | null;
    userAgent?: string | null;
    requestId?: string | null;
    ms?: number;
}

/** true = quedó escrito. Quien llama NO entrega datos si devuelve false (D7). */
export async function auditarLlamada(e: EntradaAuditoria): Promise<boolean> {
    return writeAudit(
        {
            userId: e.alcance.userId,
            schoolId: e.alcance.schoolId,
            role: 'admin',
            ip: e.ip ?? null,
            userAgent: e.userAgent ?? null,
            requestId: e.requestId ?? null,
        },
        `mcp:${e.herramienta}`,
        'mcp_grants',
        e.alcance.grantId,
        null,
        null,
        {
            critical: true,
            metadata: {
                canal: 'mcp',
                client_id: e.alcance.clientId,
                params: resumenDeParametros(e.args),
                ok: e.ok,
                ...(e.motivo ? { motivo: e.motivo.slice(0, 120) } : {}),
                ...(e.ms != null ? { ms: e.ms } : {}),
            },
        },
    );
}

/**
 * Rechazo de un token VÁLIDO (escuela apagada, persona sin rol, versión vieja del catálogo): `mcp:denegado`.
 * Solo se escribe lo atribuible a una conexión —un token inventado nunca llega aquí, así que un flood no
 * escribe nada— y como mucho una fila por conexión y motivo cada 10 minutos.
 */
const ultimoDenegado = new Map<string, number>();
export async function auditarDenegado(e: {
    grant: { id: string; profile_id: string; school_id: string; client_id: string };
    motivo: string; ip?: string | null; userAgent?: string | null; requestId?: string | null;
}): Promise<boolean> {
    const clave = `${e.grant.id}:${e.motivo}`;
    const ahora = Date.now();
    if (ahora - (ultimoDenegado.get(clave) ?? 0) < 10 * 60_000) return false;
    if (ultimoDenegado.size > 2000) ultimoDenegado.clear();
    ultimoDenegado.set(clave, ahora);
    return writeAudit(
        { userId: e.grant.profile_id, schoolId: e.grant.school_id, role: 'admin', ip: e.ip ?? null, userAgent: e.userAgent ?? null, requestId: e.requestId ?? null },
        'mcp:denegado', 'mcp_grants', e.grant.id, null, null,
        { critical: false, metadata: { canal: 'mcp', client_id: e.grant.client_id, ok: false, motivo: e.motivo.slice(0, 120) } },
    );
}
/** Solo para pruebas. */
export const _reiniciarDenegados = () => ultimoDenegado.clear();

/** Eventos del propio conector (consentir, revocar, encender/apagar, emisión de tokens y reuso detectado). */
export async function auditarEventoConector(e: {
    accion: 'consentir' | 'revocar' | 'interruptor_escuela' | 'token_emitido' | 'reuso_detectado';
    userId: string;
    schoolId: string;
    grantId?: string | null;
    ip?: string | null;
    userAgent?: string | null;
    requestId?: string | null;
    detalle?: Record<string, unknown>;
}): Promise<boolean> {
    return writeAudit(
        { userId: e.userId, schoolId: e.schoolId, role: 'admin', ip: e.ip ?? null, userAgent: e.userAgent ?? null, requestId: e.requestId ?? null },
        `mcp_admin:${e.accion}`,
        'mcp_grants',
        e.grantId ?? e.schoolId,
        null,
        null,
        { critical: true, metadata: { canal: 'mcp', ...(e.detalle ?? {}) } },
    );
}
