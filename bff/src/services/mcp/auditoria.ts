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

/** Eventos del propio conector (consentir, revocar, encender/apagar). */
export async function auditarEventoConector(e: {
    accion: 'consentir' | 'revocar' | 'interruptor_escuela';
    userId: string;
    schoolId: string;
    grantId?: string | null;
    ip?: string | null;
    userAgent?: string | null;
    detalle?: Record<string, unknown>;
}): Promise<boolean> {
    return writeAudit(
        { userId: e.userId, schoolId: e.schoolId, role: 'admin', ip: e.ip ?? null, userAgent: e.userAgent ?? null },
        `mcp_admin:${e.accion}`,
        'mcp_grants',
        e.grantId ?? e.schoolId,
        null,
        null,
        { critical: true, metadata: { canal: 'mcp', ...(e.detalle ?? {}) } },
    );
}
