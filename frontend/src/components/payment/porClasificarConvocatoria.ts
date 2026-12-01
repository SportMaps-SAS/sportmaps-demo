/**
 * «Llegó el pago de convocatoria» (2026-12-01, Monster). Cuando el comprobante de un prospecto coincide con el valor
 * de una convocatoria, el bot lo deja en «Por clasificar» con el detalle
 *   «… mandó $145.000 a … ; coincide con Convocatorias Sede Suba (Parque Pinar de Suba): $145.000 | Propuesta → …»
 * (whatsapp-queue.job → prospectoDeOferta). Aquí se lee ese detalle para PRESELECCIONAR en «Crear cobro» el ítem de
 * convocatoria del catálogo («Convocatoria Sede Suba») y la opción que cuadra con el monto. La escuela siempre puede
 * cambiarlo; nada se aprueba solo. Puro.
 */

export type ClaveConvocatoria = 'mayores' | 'suba' | 'norte';

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Qué convocatoria nombra un texto (título de la oferta del bot o nombre del ítem). «Mayores» primero: la de mayores
 * es de la Sede Norte. Misma regla que bff/src/services/servicio-solo-escuela.ts.
 */
export function claveDeConvocatoria(texto: string | null | undefined): ClaveConvocatoria | null {
    const t = sinTildes(String(texto ?? ''));
    if (/\bmayores\b|superliga/.test(t)) return 'mayores';
    if (/\bsuba\b/.test(t)) return 'suba';
    if (/\bnorte\b/.test(t)) return 'norte';
    return null;
}

export const esServicioDeConvocatoria = (nombre: string | null | undefined): boolean =>
    /^convocatoria\b/.test(sinTildes(String(nombre ?? '')).trim());

interface ServicioMinimo { id: string; nombre: string; opciones: { clave: string; etiqueta: string; precio: number }[] }

export interface SugerenciaConvocatoria { servicioId: string; opcion: string | null }

/**
 * El ítem de convocatoria (y su opción) que dice el detalle de la fila, o null si no habla de convocatorias o es
 * ambiguo (p. ej. $145.000 coincide con Suba Y con Mayores: elige la escuela).
 *  · Opción: la única cuyo precio es el monto (±$1); si varias cuadran, por el texto («con la promo» → Cyber Lunes); si ninguna, la elige la escuela.
 */
export function convocatoriaSugerida(
    fila: { monto: number | string; propuesta?: { detalle?: string | null } | null },
    servicios: readonly ServicioMinimo[],
): SugerenciaConvocatoria | null {
    const detalle = String(fila.propuesta?.detalle ?? '');
    const m = /coincide con\s+(.+?)(?:\s+\|\s+|$)/i.exec(detalle);
    if (!m || !/convocatoria/i.test(m[1])) return null;
    const candidatos = servicios.filter((s) => esServicioDeConvocatoria(s.nombre));
    if (!candidatos.length) return null;

    const elegidos = new Set<string>();
    let conPromo = false;
    let sinPromo = false;
    for (const parte of m[1].split(';').map((x) => x.trim()).filter(Boolean)) {
        const clave = claveDeConvocatoria(parte.split(':')[0]);
        if (!clave) return null;
        const delItem = candidatos.filter((s) => claveDeConvocatoria(s.nombre) === clave);
        if (delItem.length !== 1) return null;
        elegidos.add(delItem[0].id);
        if (/con la promo/i.test(parte)) conPromo = true; else sinPromo = true;
    }
    if (elegidos.size !== 1) return null;
    const servicio = candidatos.find((s) => elegidos.has(s.id))!;

    const monto = Number(fila.monto);
    const porMonto = servicio.opciones.filter((o) => Math.abs(Number(o.precio) - monto) <= 1);
    let opcion: string | null = porMonto.length === 1 ? porMonto[0].clave : null;
    if (!opcion && porMonto.length > 1 && conPromo !== sinPromo) {
        const re = conPromo ? /cyber|promo|descuento/i : /completo/i;
        opcion = servicio.opciones.find((o) => re.test(`${o.etiqueta} ${o.clave}`))?.clave ?? null;
    }
    return { servicioId: servicio.id, opcion };
}
