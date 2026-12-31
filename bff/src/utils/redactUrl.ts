/**
 * Redacta secretos que viajan en la ruta antes de loguear una URL.
 * El token del enlace de estado de reservas de canchas (/public/reservations/r/:token[/cancel|/reschedule])
 * permite ver, cancelar, reprogramar y pagar: nunca debe quedar en los logs.
 *
 * Ojo: pino-http serializa `req.url` al terminar la respuesta, y dentro de un router montado Express la deja
 * relativa al montaje (`/r/<token>`), por eso también se cubre la forma corta (`/r/` + token largo).
 */
const RESERVATION_LINK_RE = /(\/public\/reservations\/r\/)[^/?#\s]+/gi;
const SHORT_LINK_RE = /(\/r\/)[A-Za-z0-9_\-.]{20,}/g;
// Firma electrónica: el token del enlace (/public/firma/<token>[/codigo|/verificar|/firmar|/rechazar]) y el de la
// copia (/public/firma/copia/<token>) son credenciales. Dentro del router la URL llega relativa: `/<token>/…`.
const FIRMA_LINK_RE = /(\/public\/firma\/(?:copia\/)?)[A-Za-z0-9_-]{20,}/gi;
const FIRMA_SHORT_RE = /^(\/(?:copia\/)?)[A-Za-z0-9_-]{43}(?=$|[/?#])/;

// Scouting: el token del enlace (/public/scouting/<token>[/entrar|/pdf]) y el nombre del visitante (?nombre=) no se loguean.
const SCOUTING_LINK_RE = /(\/public\/scouting\/)[A-Za-z0-9_-]{43}/g;
const NOMBRE_QS_RE = /([?&]nombre=)[^&#\s]*/g;

export function redactSecretsInUrl(url: unknown): string {
    if (typeof url !== 'string') return '';
    return url.replace(RESERVATION_LINK_RE, '$1[REDACTED]').replace(SHORT_LINK_RE, '$1[REDACTED]')
        .replace(SCOUTING_LINK_RE, '$1[REDACTED]').replace(NOMBRE_QS_RE, '$1[REDACTED]')
        .replace(FIRMA_LINK_RE, '$1[REDACTED]').replace(FIRMA_SHORT_RE, '$1[REDACTED]');
}
