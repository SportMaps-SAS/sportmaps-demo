// bff/src/utils/bridgeApiKey.ts
//
// Comparación de la llave de servicio de los bridges locales (BRIDGE_API_KEY).
// Un solo lugar para las tres puertas que la usan: el canal JSON de `/bridge/*`,
// el mensaje `auth` del WebSocket y el filtro de `/iclock/*` (INF-16).
//
// Fail-closed: sin BRIDGE_API_KEY en el entorno NUNCA se acepta nada. Comparación
// en tiempo constante, y solo entre buffers de igual longitud.

import crypto from 'crypto';

export function apiKeyMatches(candidate: unknown): boolean {
  const key = process.env.BRIDGE_API_KEY;
  if (!key) return false;
  const a = Buffer.from(String(candidate ?? ''));
  const b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
