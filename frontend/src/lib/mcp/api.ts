/**
 * Cliente del conector MCP (BFF /api/v1/mcp). El administrador conecta un asistente de IA a UNA
 * escuela, ve qué consultó y revoca. Spec: docs/specs/mcp-sportmaps.md.
 */
import { bffClient } from '@/lib/api/bffClient';
import { redirectUriValida } from '@/lib/mcp/navegar';

export interface HerramientaMcp { nombre: string; titulo: string; descripcion: string }

export interface InfoConsentimiento {
  /** Correo de la sesión con la que se aprueba (lo dice el BFF). */
  cuenta?: string | null;
  cliente: { nombre: string; sitio_destino: string | null; verificado: boolean };
  escuelas: { id: string; name: string; conector_activo: boolean }[];
  herramientas: HerramientaMcp[];
  version_herramientas: string;
  conector_disponible: boolean;
  no_ve: string[];
}

export interface ParamsOAuth {
  client_id: string;
  redirect_uri: string;
  /** Opcional: con PKCE obligatorio el cliente puede omitirlo; si viene se devuelve igual. */
  state: string;
  code_challenge: string;
  code_challenge_method: string;
}

export interface ConexionMcp {
  id: string; cliente: string; autorizo: string; desde: string; ultimo_uso: string | null;
  version_herramientas: string; desactualizada: boolean;
}

export interface EstadoConector {
  disponible: boolean;
  activo: boolean;
  version_herramientas: string;
  herramientas: HerramientaMcp[];
  conexiones: ConexionMcp[];
}

export interface RegistroAuditoriaMcp {
  id: number; cuando: string; accion: string; ok: boolean | null;
  parametros: Record<string, string | number | boolean> | null; cliente_id: string | null; motivo: string | null;
}

/**
 * Lee y valida los parámetros que dejó /oauth/authorize en la URL. null = solicitud incompleta.
 * La URL de esta pantalla la puede armar cualquiera y mandársela a alguien con sesión, así que el
 * `redirect_uri` se valida aquí con la regla del BFF: un `javascript:` o un `data:` no pasa de este punto.
 */
export function leerParamsOAuth(search: string): ParamsOAuth | null {
  const q = new URLSearchParams(search);
  const p = {
    client_id: q.get('client_id') ?? '',
    redirect_uri: q.get('redirect_uri') ?? '',
    state: q.get('state') ?? '',
    code_challenge: q.get('code_challenge') ?? '',
    code_challenge_method: q.get('code_challenge_method') ?? '',
  };
  if (!p.client_id || !p.redirect_uri || !p.code_challenge || p.code_challenge_method !== 'S256') return null;
  if (!redirectUriValida(p.redirect_uri)) return null;
  return p;
}

const qs = (p: ParamsOAuth) => new URLSearchParams({ client_id: p.client_id, redirect_uri: p.redirect_uri }).toString();

export const mcpApi = {
  infoConsentimiento: (p: ParamsOAuth) => bffClient.get<InfoConsentimiento>(`/api/v1/mcp/consent/info?${qs(p)}`),

  aprobar: (p: ParamsOAuth, schoolId: string, versionHerramientas: string, activarEscuela: boolean, reconoceSitio = false) =>
    bffClient.post<{ redirect_to: string }>('/api/v1/mcp/consent', {
      ...p, school_id: schoolId, version_herramientas: versionHerramientas, activar_escuela: activarEscuela, reconoce_sitio: reconoceSitio,
    }),

  estado: (schoolId: string) => bffClient.get<EstadoConector>(`/api/v1/mcp/schools/${schoolId}/estado`),

  cambiarInterruptor: (schoolId: string, activo: boolean) =>
    bffClient.put<{ activo: boolean; conexiones_revocadas: number }>(`/api/v1/mcp/schools/${schoolId}/interruptor`, { activo }),

  revocar: (schoolId: string, grantId: string) =>
    bffClient.delete<{ revocada: boolean }>(`/api/v1/mcp/schools/${schoolId}/conexiones/${grantId}`),

  auditoria: (schoolId: string, limite = 50) =>
    bffClient.get<{ registros: RegistroAuditoriaMcp[] }>(`/api/v1/mcp/schools/${schoolId}/auditoria?limite=${limite}`),
};

/**
 * URL de vuelta al cliente cuando la persona NO autoriza (RFC 6749 §4.1.2.1). Solo con parámetros que
 * salieron de `leerParamsOAuth`; la pantalla decide si navega a ella (ver `negar` en OAuthConsentPage).
 */
export function urlDeNegacion(p: ParamsOAuth): string {
  const u = new URL(p.redirect_uri);
  u.searchParams.set('error', 'access_denied');
  u.searchParams.set('error_description', 'El administrador no autorizó la conexión.');
  if (p.state) u.searchParams.set('state', p.state);
  return u.toString();
}
