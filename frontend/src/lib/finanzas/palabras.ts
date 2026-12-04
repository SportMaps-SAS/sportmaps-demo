/**
 * Vocabulario único de Dinero (spec finanzas-v2-front §2.6): «una palabra por cosa».
 * Fuente para el test que busca términos prohibidos en components/finanzas/v2/**.
 */
export interface TerminoProhibido {
  /** Qué no usar (se busca como texto visible, sin distinguir mayúsculas salvo `exacto`). */
  patron: RegExp;
  usar: string;
  nota?: string;
}

export const PALABRAS_PROHIBIDAS: readonly TerminoProhibido[] = [
  { patron: /\blibro (de caja|mayor)\b/i, usar: 'Movimientos' },
  { patron: /\bledger\b/i, usar: 'Movimientos' },
  { patron: /\begresos?\b/i, usar: 'Gasto' },
  { patron: /\bsalidas? de dinero\b/i, usar: 'Gasto' },
  { patron: /\bd[eé]bitos?\b/i, usar: 'Gasto' },
  { patron: /\bflujo neto\b/i, usar: 'Resultado' },
  { patron: /\butilidad\b/i, usar: 'Resultado' },
  { patron: /\bestado de resultados\b/i, usar: 'Reportes / Resultado del mes' },
  { patron: /\bCxP\b/, usar: 'Por pagar' },
  { patron: /\bcuentas por pagar\b/i, usar: 'Por pagar' },
  { patron: /\bCxC\b/, usar: 'Por cobrar' },
  { patron: /\bcartera\b/i, usar: 'Por cobrar' },
  { patron: /\b(eliminar|borrar) (el |la |un |una )?(gasto|factura)/i, usar: 'Anular', nota: 'los gastos y facturas no se borran' },
  { patron: /\bcancelar (el |la |un |una )?(gasto|factura|pago|deuda)/i, usar: 'Anular / Pagar' },
  { patron: /\b(FE|e-?invoice)\b/, usar: 'Factura electrónica' },
  { patron: /\bcomprobante electr[oó]nico\b/i, usar: 'Factura electrónica' },
  { patron: /\bsaldar\b/i, usar: 'Pagar' },
  { patron: /\b(vos|che)\b/i, usar: 'tuteo colombiano (tú / tienes)' },
];

/** Devuelve los términos prohibidos que aparecen en un texto visible. */
export function terminosProhibidosEn(texto: string): TerminoProhibido[] {
  return PALABRAS_PROHIBIDAS.filter((t) => t.patron.test(texto));
}
