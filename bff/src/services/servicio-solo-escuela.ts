/**
 * Servicios del catálogo que SOLO usa la escuela (2026-12-01, convocatorias de Monster).
 *
 * Las convocatorias se venden por `bot_ofertas` (la convocatoria guiada del bot). Para que su pago quede en Cobros
 * como cualquier otro, la escuela necesita un ítem en `school_tournament_items` («Convocatoria Sede Suba»…) y así
 * usar «Crear desde aquí» de Por clasificar y `registrar_pago_servicio_manual`. Pero un ítem activo lo ven también
 * las superficies de VENTA del bot (cotizar, ofrecer, reconocer un comprobante por el monto, anuncios, campañas,
 * carril B) y el modal de pago de las familias: el bot empezaría a venderlo como servicio y un comprobante de
 * $145.000 de una familia podría confundirse con la convocatoria.
 *
 * Marca SIN DDL: cada opción del ítem lleva `"solo_escuela": true` en `opciones` (jsonb; el CHECK
 * `school_tournament_items_opciones_check` solo exige clave/etiqueta/precio y admite llaves extra). Basta con que
 * UNA opción la tenga. Las superficies de venta filtran con `esServicioSoloDeLaEscuela`; las de la escuela (Por
 * clasificar, registro manual, cupos) los siguen viendo.
 *
 * Si mañana hace falta para un ítem sin opciones, lo correcto es una columna (`vende_el_bot boolean NOT NULL
 * DEFAULT true`); mientras tanto esta marca es de datos.
 */

export const MARCA_SOLO_ESCUELA = 'solo_escuela';

/** ¿El ítem es solo de la escuela (el bot no lo ofrece ni lo vende)? Pura y tolerante a jsonb mal formado. */
export function esServicioSoloDeLaEscuela(item: { opciones?: unknown } | null | undefined): boolean {
    const ops = item?.opciones;
    if (!Array.isArray(ops)) return false;
    return ops.some((o) => !!o && typeof o === 'object' && (o as Record<string, unknown>)[MARCA_SOLO_ESCUELA] === true);
}

/** Los ítems que el bot SÍ puede ofrecer. Pura. */
export function sinServiciosSoloDeLaEscuela<T extends { opciones?: unknown }>(items: readonly T[]): T[] {
    return items.filter((it) => !esServicioSoloDeLaEscuela(it));
}

// ─── Convocatorias: qué ítem es por el texto ─────────────────────────────────

export type ClaveConvocatoria = 'mayores' | 'suba' | 'norte';

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Qué convocatoria nombra un texto (título de la oferta del bot, nombre del ítem o lo que escribió la escuela).
 * «Mayores» primero: la de mayores es de la Sede Norte y su título no dice «Suba». Pura.
 */
export function claveDeConvocatoria(texto: string | null | undefined): ClaveConvocatoria | null {
    const t = sinTildes(String(texto ?? ''));
    if (/\bmayores\b|superliga/.test(t)) return 'mayores';
    if (/\bsuba\b/.test(t)) return 'suba';
    if (/\bnorte\b/.test(t)) return 'norte';
    return null;
}

/** ¿El nombre del ítem es de una convocatoria («Convocatoria Sede Suba»…)? Pura. */
export const esItemDeConvocatoria = (nombre: string | null | undefined): boolean => /^convocatoria\b/.test(sinTildes(String(nombre ?? '')).trim());
