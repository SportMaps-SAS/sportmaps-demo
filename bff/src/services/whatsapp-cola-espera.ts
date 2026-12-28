/**
 * (H3, Monster 2026-11-18) Cuánto espera una imagen/PDF SIN pie antes de que el worker de la cola la procese,
 * para leer los textos que la familia manda justo después («Sara Valentina … mensualidad y camisetas» un minuto
 * después de la foto). El cron corre cada minuto: en la práctica, 90–150 s. Módulo aparte para que lo compartan
 * el encolado (whatsapp-queue.service) y el acuse diferido del worker sin que los mocks de uno rompan al otro.
 */
export const ESPERAR_RAFAGA_COMPROBANTE_MS = 90_000;

/**
 * (D8, auditoría 5) Tope de la ráfaga: cada imagen nueva corre la espera de las anteriores del mismo contacto, y uno
 * que manda una imagen cada < 90 s la empujaba sin fin. Nunca se espera más de esto desde la PRIMERA imagen que sigue
 * esperando.
 */
export const TOPE_RAFAGA_COMPROBANTE_MS = 5 * 60_000;
