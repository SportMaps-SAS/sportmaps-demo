/**
 * «¿De qué proceso es este comprobante?» — agrupa las filas de «Por clasificar» para que la escuela las reparta
 * (Monster, 2026-12-02: 57 abiertos, 19 de convocatoria mezclados con abonos y pagos sin identificar). Puro.
 *
 *  · convocatoria: el detalle del bot la nombra («coincide con Convocatoria Sede Suba…») o el monto es el precio
 *    (o una opción, p. ej. Cyber Lunes) de un servicio «Convocatoria …» del catálogo.
 *  · servicio: lo que aún no tiene cobro (servicio nuevo, inscripción, clase de prueba, artículo).
 *  · abono: tiene cobro y falta cuadrarlo (abono, saldo, pagó de más, repetido, mensualidad).
 *  · sin_identificar: no se sabe de quién es o no es de la escuela.
 */
import { esServicioDeConvocatoria } from './porClasificarConvocatoria';

export type Proceso = 'convocatoria' | 'servicio' | 'abono' | 'sin_identificar';

export const PROCESOS: { clave: Proceso; etiqueta: string }[] = [
    { clave: 'convocatoria', etiqueta: 'Convocatorias' },
    { clave: 'servicio', etiqueta: 'Servicios nuevos' },
    { clave: 'abono', etiqueta: 'Abonos y saldos' },
    { clave: 'sin_identificar', etiqueta: 'Sin identificar' },
];

interface ServicioConPrecios { nombre: string; precio: number; opciones: { precio: number }[] }

const ETIQUETAS_DE_SERVICIO = new Set(['servicio_nuevo', 'inscripcion', 'clase_de_prueba', 'articulo']);
const ETIQUETAS_DE_ABONO = new Set(['abono_de_cobro', 'saldo_de_cobro', 'exceso', 'repetido', 'mensualidad']);
const ETIQUETAS_SIN_CLASIFICAR = new Set(['servicio_nuevo', 'inscripcion', 'por_identificar', 'otro']);

export function procesoDeFila(
    fila: { monto: number | string; etiqueta: string; propuesta?: { detalle?: string | null } | null },
    servicios: readonly ServicioConPrecios[],
): Proceso {
    if (/convocatoria/i.test(String(fila.propuesta?.detalle ?? ''))) return 'convocatoria';
    const monto = Number(fila.monto);
    if (ETIQUETAS_SIN_CLASIFICAR.has(fila.etiqueta)) {
        const esDeConvocatoria = servicios
            .filter((s) => esServicioDeConvocatoria(s.nombre))
            .some((s) => [s.precio, ...s.opciones.map((o) => o.precio)].some((p) => Math.abs(p - monto) <= 1));
        if (esDeConvocatoria) return 'convocatoria';
    }
    if (ETIQUETAS_DE_SERVICIO.has(fila.etiqueta)) return 'servicio';
    if (ETIQUETAS_DE_ABONO.has(fila.etiqueta)) return 'abono';
    return 'sin_identificar';
}
