/**
 * Salidas de la app hacia el cliente OAuth del conector MCP (docs/specs/mcp-sportmaps.md §3).
 *
 * La pantalla de consentimiento es el único punto de la app que navega a una URL que llega de afuera
 * (el `redirect_uri` del asistente), y esa pantalla se abre con un enlace que cualquiera puede armar.
 * Por eso toda esa navegación pasa por aquí:
 *   · `redirectUriValida` repite la regla del BFF (`redirectUriValida` en bff/src/services/mcp/oauth.ts).
 *   · `irA` vuelve a exigir https (o http de loopback) justo antes de salir, venga de donde venga la URL.
 * Un esquema `javascript:`, `data:` o cualquier otro no navega nunca.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function analizar(url: unknown): URL | null {
  if (typeof url !== 'string') return null;
  try { return new URL(url); } catch { return null; }
}

/** https en cualquier host, o http solo en loopback; sin usuario ni contraseña. */
const esquemaPermitido = (u: URL): boolean =>
  !u.username && !u.password && (u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname)));

/** Comodín en el anfitrión: `*` tal cual (Firefox, Safari, Node) o escapado como `%2A` (así lo deja Chromium). */
const tieneComodin = (anfitrion: string): boolean => anfitrion.includes('*') || /%2a/i.test(anfitrion);

/** Regla del BFF para un `redirect_uri`: además, sin fragmento ni comodín y de 500 caracteres como mucho. */
export function redirectUriValida(uri: unknown): uri is string {
  const u = analizar(uri);
  return !!u && (uri as string).length <= 500 && esquemaPermitido(u) && !u.hash && !tieneComodin(u.hostname);
}

/** ¿El destino es la propia máquina de la persona? (clientes locales: Claude Code, MCP Inspector). */
export function esLoopback(url: unknown): boolean {
  const u = analizar(url);
  return !!u && LOOPBACK.has(u.hostname);
}

/** El único punto que toca `window.location`. Va aparte para poder vigilarlo en las pruebas. */
export const navegador = {
  asignar(url: string): void { window.location.assign(url); },
};

/**
 * Sale de la app hacia `url` solo si es un destino permitido, y navega a la URL ya analizada (no al texto
 * original). Devuelve si navegó: quien llama decide qué hacer cuando no.
 */
export function irA(url: unknown): boolean {
  const u = analizar(url);
  if (!u || !esquemaPermitido(u)) return false;
  navegador.asignar(u.toString());
  return true;
}
