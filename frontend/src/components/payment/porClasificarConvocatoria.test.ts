import { describe, it, expect } from 'vitest';
import { convocatoriaSugerida, claveDeConvocatoria } from './porClasificarConvocatoria';

const ops = (completo: number, cyber: number) => [
    { clave: 'pago_completo', etiqueta: 'Pago completo', precio: completo },
    { clave: 'cyber_lunes', etiqueta: 'Cyber Lunes 10 % (comprobante hasta 1-dic 23:59)', precio: cyber },
];
const SERVICIOS = [
    { id: 'vac', nombre: 'Vacacional', opciones: [] },
    { id: 'suba', nombre: 'Convocatoria Sede Suba', opciones: ops(145000, 130500) },
    { id: 'norte', nombre: 'Convocatoria Sede Norte', opciones: ops(200000, 180000) },
    { id: 'may', nombre: 'Convocatoria Mayores', opciones: ops(145000, 130500) },
];
const fila = (monto: number, detalle: string | null) => ({ monto, propuesta: detalle === null ? null : { detalle } });

describe('convocatoriaSugerida («Crear cobro» de Por clasificar)', () => {
    it('Suba con el valor de Cyber Lunes: ítem y opción por el monto', () => {
        expect(convocatoriaSugerida(fila(130500, 'Ana mandó $130.500 a Nequi; coincide con Convocatorias Sede Suba (Parque Pinar de Suba): $130.500 con la promo | Propuesta → crear'), SERVICIOS))
            .toEqual({ servicioId: 'suba', opcion: 'cyber_lunes' });
    });
    it('Norte pago completo', () => {
        expect(convocatoriaSugerida(fila(200000, 'coincide con Convocatoria Sede Norte: $200.000'), SERVICIOS))
            .toEqual({ servicioId: 'norte', opcion: 'pago_completo' });
    });
    it('ambiguo ($145.000 coincide con Suba Y Mayores): no preselecciona', () => {
        expect(convocatoriaSugerida(fila(145000, 'coincide con Convocatorias Sede Suba: $145.000; Convocatoria Mayores: $145.000'), SERVICIOS)).toBeNull();
    });
    it('sin «coincide con … convocatoria», sin ítems de convocatoria o sin detalle: null', () => {
        expect(convocatoriaSugerida(fila(145000, 'coincide con Mensualidad: $145.000'), SERVICIOS)).toBeNull();
        expect(convocatoriaSugerida(fila(145000, 'coincide con Convocatorias Sede Suba: $145.000'), [SERVICIOS[0]])).toBeNull();
        expect(convocatoriaSugerida(fila(145000, null), SERVICIOS)).toBeNull();
    });
    it('monto que no cuadra con ninguna opción: el ítem sí, la opción la elige la escuela', () => {
        expect(convocatoriaSugerida(fila(100000, 'coincide con Convocatorias Sede Suba: $145.000'), SERVICIOS))
            .toEqual({ servicioId: 'suba', opcion: null });
    });
    it('claveDeConvocatoria: Mayores primero', () => {
        expect(claveDeConvocatoria('Convocatoria Mayores Sede Norte')).toBe('mayores');
    });
});
