import { describe, expect, it } from 'vitest';
import { procesoDeFila } from './porClasificarProceso';

const servicios = [
    { nombre: 'Convocatoria Sede Suba', precio: 145000, opciones: [{ precio: 145000 }, { precio: 130500 }] },
    { nombre: 'Convocatoria Sede Norte', precio: 200000, opciones: [{ precio: 200000 }, { precio: 180000 }] },
    { nombre: 'Clínica Jorge Mesa', precio: 175000, opciones: [] },
];

describe('procesoDeFila', () => {
    it('convocatoria por lo que dice el detalle del bot', () => {
        expect(procesoDeFila({ monto: 999, etiqueta: 'servicio_nuevo', propuesta: { detalle: 'coincide con Convocatoria Sede Suba: $145.000' } }, servicios)).toBe('convocatoria');
    });
    it('convocatoria por el monto del Cyber Lunes aunque el bot no la nombre', () => {
        expect(procesoDeFila({ monto: '130500.00', etiqueta: 'servicio_nuevo', propuesta: null }, servicios)).toBe('convocatoria');
    });
    it('convocatoria por el monto en un comprobante sin identificar', () => {
        expect(procesoDeFila({ monto: 145000, etiqueta: 'por_identificar' }, servicios)).toBe('convocatoria');
    });
    it('un servicio con otro precio es servicio nuevo, no convocatoria', () => {
        expect(procesoDeFila({ monto: 175000, etiqueta: 'servicio_nuevo' }, servicios)).toBe('servicio');
    });
    it('un abono nunca se vuelve convocatoria por coincidir el monto', () => {
        expect(procesoDeFila({ monto: 145000, etiqueta: 'abono_de_cobro' }, servicios)).toBe('abono');
    });
    it('sin etiqueta conocida ni monto de servicio: sin identificar', () => {
        expect(procesoDeFila({ monto: 12345, etiqueta: 'por_identificar' }, servicios)).toBe('sin_identificar');
        expect(procesoDeFila({ monto: 1, etiqueta: 'fuera_de_sportmaps' }, servicios)).toBe('sin_identificar');
    });
});
