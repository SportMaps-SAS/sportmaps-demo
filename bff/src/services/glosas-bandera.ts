/**
 * Bandera de las glosas («aclaraciones» con la familia). APAGADA por defecto.
 *
 * Orden del 2026-11-27: las glosas se apagan. Una glosa abierta por el
 * MONTO_DIFIERE de un comprobante con excedente le decía a la familia «la
 * escuela necesita una aclaración» después de que el bot le había prometido un
 * saldo a favor, y al aceptarse el saldo a favor nunca se registraba (el trigger
 * solo mira awaiting_approval → paid). Mientras esté apagada:
 *   - POST /api/v1/payments/glosas responde 409 con un mensaje claro;
 *   - receipt-approval nunca crea glosas automáticas (aunque la escuela tenga
 *     `auto_glosa_enabled = true`): el comprobante queda para revisión manual;
 *   - Mapi no ofrece ni crea glosas;
 *   - (auditoría H2, 2026-11-27) POST /:id/resolve y /:id/reopen también responden 409: aceptar o reabrir por la API
 *     devolvía o aprobaba el comprobante por un camino que la pantalla ya no ofrece. Las abiertas las ratifica el
 *     cron al vencer (`ratify_expired_glosas`).
 * Ver las glosas que ya existen (y que la familia responda) sigue funcionando.
 *
 * Se prende con `GLOSAS_HABILITADAS=true` (o 1 / si / on).
 */

// (M-12, 2026-11-27) Sin remitir a «Mover a otro cobro» mientras esa acción no esté en la app (depende de la migración
// 20261127130509 y del frontend): si el BFF sube antes, la pantalla mandaba a buscar un botón que no existe.
export const MENSAJE_GLOSAS_APAGADAS =
    'Las aclaraciones están desactivadas: usa Rechazar o pídele a la escuela mover el comprobante desde la app.';

export function glosasHabilitadas(env: NodeJS.ProcessEnv = process.env): boolean {
    const v = String(env.GLOSAS_HABILITADAS ?? '').trim().toLowerCase();
    return v === 'true' || v === '1' || v === 'si' || v === 'sí' || v === 'on';
}
