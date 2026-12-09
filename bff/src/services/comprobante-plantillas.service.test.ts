/**
 * Lector de comprobantes por plantilla (respaldo sin IA). Textos SINTÉTICOS con la forma de lo que
 * reconoce el OCR de cada banco: nada de nombres, cuentas ni referencias reales.
 */
import { describe, it, expect } from 'vitest';
import {
    parseMoney, detectarBanco, parsearMonto, parsearReferencia, combinarPasadas,
    leerComprobantePorPlantilla, plantillasActivo,
} from './comprobante-plantillas.service';

const NEQUI = `Nequi
Envío exitoso
¿Cuánto?
$ 150.000,00
Para
Persona de Prueba
Referencia
M12345678
Fecha 15 de octubre de 2026`;

const BREB_SIN_MONTO = `BreB | >
¡Transferencia exitosa!
Comprobante No. TRabcDEF123XY
14 oct 2026 - 2:07 p.m.
Valor de la transferencia
Costo de la transferencia
$ 0,00
¿A quién le llegó la plata?`;

const BREB_PASADA_2 = `¡Transferencia exitosa!
BreB
Valor de la transferencia
$ 180.000
Comprobante No. TRabcDEF123XY`;

const DAVIVIENDA_PDF = `DAVIVIENDA
Sábado 7 noviembre, 2026 - 1:58 p.m.
Transferencia exitosa
Usted envió
$90.000,00
a la llave Bancolombia 0000000000
Número de aaaaaaaa-bbbb-cccc-dddd-

comprobante eeeeeeeeeeee`;

describe('parseMoney', () => {
    it('formato colombiano con decimales en coma', () => { expect(parseMoney('$ 150.000,00')).toBe(150000); });
    it('formato con decimales en punto: $150.000.00', () => { expect(parseMoney('$150.000.00')).toBe(150000); });
    it('formato con coma de miles', () => { expect(parseMoney('150,000.00')).toBe(150000); });
    it('basura → null', () => { expect(parseMoney('abc')).toBeNull(); });
});

describe('detectarBanco', () => {
    it('reconoce Nequi, Davivienda y Bre-B', () => {
        expect(detectarBanco(NEQUI)).toBe('Nequi');
        expect(detectarBanco(DAVIVIENDA_PDF)).toBe('Davivienda');
        expect(detectarBanco(BREB_SIN_MONTO)).toBe('BreB');
    });
    it('texto sin banco → null', () => { expect(detectarBanco('hola mundo')).toBeNull(); });
});

describe('parsearMonto', () => {
    it('Nequi: el valor tras «¿Cuánto?»', () => { expect(parsearMonto(NEQUI)).toBe(150000); });
    it('Davivienda: tras «Usted envió»', () => { expect(parsearMonto(DAVIVIENDA_PDF)).toBe(90000); });
    it('Bre-B sin el monto grande: NO toma el costo $0,00', () => { expect(parsearMonto(BREB_SIN_MONTO)).toBeNull(); });
    it('descarta montos fuera de rango', () => {
        expect(parsearMonto('Valor transferido $ 500')).toBeNull();
        expect(parsearMonto('Valor transferido $ 900.000.000')).toBeNull();
    });
});

describe('parsearReferencia', () => {
    it('Nequi: M + dígitos', () => { expect(parsearReferencia(NEQUI)).toBe('M12345678'); });
    it('Davivienda: UUID partido en dos líneas', () => {
        expect(parsearReferencia(DAVIVIENDA_PDF)).toBe('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
    });
    it('Bre-B: «Comprobante No.»', () => { expect(parsearReferencia(BREB_SIN_MONTO)).toBe('TRabcDEF123XY'); });
});

describe('combinarPasadas', () => {
    it('una pasada completa: monto sí, referencia NO (sin confirmar)', () => {
        const r = combinarPasadas([NEQUI]);
        expect(r?.amount).toBe(150000);
        expect(r?.bank).toBe('Nequi');
        expect(r?.reference).toBeNull();
    });
    it('Bre-B: el monto sale de la segunda pasada', () => {
        const r = combinarPasadas([BREB_SIN_MONTO, BREB_PASADA_2]);
        expect(r?.amount).toBe(180000);
        expect(r?.bank).toBe('BreB');
        expect(r?.reference).toBe('TRabcDEF123XY'); // dos pasadas coinciden
    });
    it('dos pasadas con referencias distintas → sin referencia', () => {
        const otra = BREB_PASADA_2.replace('TRabcDEF123XY', 'TRabcDEF123XZ');
        expect(combinarPasadas([BREB_SIN_MONTO, otra])?.reference).toBeNull();
    });
    it('dos pasadas con montos distintos → conflicto: no se lee', () => {
        expect(combinarPasadas([NEQUI, NEQUI.replace('150.000,00', '15.000,00')])).toBeNull();
    });
    it('banco sin plantilla probada → null', () => {
        expect(combinarPasadas(['Movii\nValor transferido $ 50.000'])).toBeNull();
    });
    it('sin monto → null', () => { expect(combinarPasadas([BREB_SIN_MONTO])).toBeNull(); });
    it('sin texto → null', () => { expect(combinarPasadas(['', '  '])).toBeNull(); });
});

describe('leerComprobantePorPlantilla — salidas tempranas (sin cargar Tesseract)', () => {
    const imagen = Buffer.from('no-es-una-imagen-real').toString('base64');
    it('apagado por defecto', async () => {
        expect(plantillasActivo({})).toBe(false);
        expect(await leerComprobantePorPlantilla(imagen, 'image/png', { env: {} })).toBeNull();
    });
    it('solo «true» lo enciende', () => {
        expect(plantillasActivo({ OCR_PLANTILLAS_RESPALDO: 'true' })).toBe(true);
        expect(plantillasActivo({ OCR_PLANTILLAS_RESPALDO: '1' })).toBe(false);
    });
    it('un PDF no se intenta', async () => {
        expect(await leerComprobantePorPlantilla(imagen, 'application/pdf', { env: { OCR_PLANTILLAS_RESPALDO: 'true' } })).toBeNull();
    });
    it('archivo vacío → null', async () => {
        expect(await leerComprobantePorPlantilla('', 'image/png', { env: { OCR_PLANTILLAS_RESPALDO: 'true' } })).toBeNull();
    });
});
