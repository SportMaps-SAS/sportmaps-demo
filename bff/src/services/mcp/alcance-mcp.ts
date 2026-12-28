/**
 * alcance-mcp — de un token de acceso a «quién habla y de qué escuela» (spec §2, §8.2).
 *
 * Capas, todas en CADA llamada (nada se cachea entre llamadas):
 *   1. Apagado global: el conector solo funciona con MCP_ENABLED=true (nace apagado).
 *   2. Token de acceso vigente, con la audiencia de este servidor.
 *   3. Grant sin revocar: de ahí salen persona y ESCUELA (el cliente no manda ninguna).
 *   4. Interruptor de la escuela: school_settings.mcp_enabled (independiente de Mapi, D3).
 *   5. La persona sigue siendo admin ACTIVO de ESA escuela (si la sacaron, el grant no sirve).
 *   6. El super admin de plataforma no usa el conector.
 *
 * El Alcance resultante lleva la escuela del grant; ninguna herramienta recibe escuela,
 * usuario ni rol de parte del modelo.
 */

import { supabase } from '../../config/supabase';
import { fechaColombia } from '../avisos-correo.service';
import { TOOLS_VERSION, autenticarAcceso, urlDelMcp, urlPublicaDelMcp, type Grant } from './oauth';

const ROLES_ADMIN = new Set(['owner', 'admin', 'school_admin']);

export interface AlcanceMcp {
    schoolId: string;
    userId: string;
    grantId: string;
    clientId: string;
    /** Fecha de hoy en America/Bogota (YYYY-MM-DD). */
    hoy: string;
}

export type MotivoRechazo =
    | 'apagado_global' | 'token' | 'interruptor_escuela' | 'sin_rol_admin' | 'super_admin' | 'version_herramientas' | 'cliente_deshabilitado';

export type ResultadoAlcance =
    | { ok: true; alcance: AlcanceMcp; grant: Grant }
    /** `grant` viene cuando el token era válido y el rechazo es de la conexión (sirve para auditarlo). */
    | { ok: false; motivo: MotivoRechazo; grant?: Grant };

let avisoSinUrl = false;

/**
 * El conector solo se prende con MCP_ENABLED=true Y una MCP_PUBLIC_URL válida; cualquier otra cosa lo apaga.
 * Sin la URL pública la audiencia de los tokens saldría de la cabecera Host, que la pone quien llama.
 */
export function mcpApagadoGlobal(): boolean {
    if (process.env.MCP_ENABLED !== 'true') return true;
    if (urlPublicaDelMcp()) return false;
    if (!avisoSinUrl) {
        avisoSinUrl = true;
        console.error('MCP_CONFIG: MCP_ENABLED=true pero MCP_PUBLIC_URL falta o no es válida (https, o http de loopback). El conector queda apagado.');
    }
    return true;
}

export async function resolverAlcance(token: string, resourceEsperado: string = urlDelMcp()): Promise<ResultadoAlcance> {
    if (mcpApagadoGlobal()) return { ok: false, motivo: 'apagado_global' };

    const grant = await autenticarAcceso(token, resourceEsperado);
    if (!grant) return { ok: false, motivo: 'token' };
    // D10: la persona consintió otro catálogo. No sirve hasta que vuelva a autorizar (el panel lo muestra).
    if (grant.tools_version !== TOOLS_VERSION) return { ok: false, motivo: 'version_herramientas', grant };

    const [{ data: ajustes, error: errAjustes }, { data: miembros }, { data: perfil }, { data: cliente, error: errCliente }] = await Promise.all([
        supabase.from('school_settings').select('mcp_enabled').eq('school_id', grant.school_id).maybeSingle(),
        supabase.from('school_members').select('role').eq('profile_id', grant.profile_id).eq('school_id', grant.school_id).eq('status', 'active'),
        supabase.from('profiles').select('role').eq('id', grant.profile_id).maybeSingle(),
        supabase.from('mcp_clients').select('disabled_at').eq('client_id', grant.client_id).maybeSingle(),
    ]);
    // Interruptor por cliente: corta de inmediato todas las conexiones de ese cliente, sin revocarlas. Si no se puede leer, cerrado.
    if (errCliente || (cliente as any)?.disabled_at) return { ok: false, motivo: 'cliente_deshabilitado', grant };
    // Sin la columna (migración sin aplicar) o sin fila: cerrado.
    if (errAjustes || (ajustes as any)?.mcp_enabled !== true) return { ok: false, motivo: 'interruptor_escuela', grant };
    if ((perfil as any)?.role === 'super_admin') return { ok: false, motivo: 'super_admin', grant };
    const esAdmin = ((miembros as any[]) ?? []).some((m) => ROLES_ADMIN.has(String(m.role)));
    if (!esAdmin) return { ok: false, motivo: 'sin_rol_admin', grant };

    return {
        ok: true,
        grant,
        alcance: {
            schoolId: grant.school_id,
            userId: grant.profile_id,
            grantId: grant.id,
            clientId: grant.client_id,
            hoy: fechaColombia(),
        },
    };
}

/** ¿Puede esta persona administrar el conector de ESTA escuela? (consentir, revocar, ver auditoría). */
export async function esAdminDeEscuela(userId: string, schoolId: string): Promise<boolean> {
    const { data } = await supabase.from('school_members').select('role')
        .eq('profile_id', userId).eq('school_id', schoolId).eq('status', 'active');
    return ((data as any[]) ?? []).some((m) => ROLES_ADMIN.has(String(m.role)));
}

/** El super admin de plataforma no usa el conector: ni lo consume ni lo puede consentir. */
export async function esSuperAdmin(userId: string): Promise<boolean> {
    const { data } = await supabase.from('profiles').select('role').eq('id', userId).maybeSingle();
    return (data as any)?.role === 'super_admin';
}

/** Escuelas que esta persona administra (para la pantalla de consentimiento). */
export async function escuelasQueAdministra(userId: string): Promise<{ id: string; name: string }[]> {
    const { data: m } = await supabase.from('school_members').select('school_id, role').eq('profile_id', userId).eq('status', 'active');
    const ids = [...new Set(((m as any[]) ?? []).filter((x) => ROLES_ADMIN.has(String(x.role))).map((x) => String(x.school_id)))];
    if (!ids.length) return [];
    const { data: s } = await supabase.from('schools').select('id, name').in('id', ids);
    return ((s as any[]) ?? []).map((x) => ({ id: String(x.id), name: String(x.name ?? 'Escuela') }));
}
