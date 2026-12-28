import { describe, it, expect } from 'vitest';
import {
    correoValido, erroresDeDatos, errorDeDocumento, esTipoDocumento, filtrarFaltantes,
    mensajeErrorGuardarFactura, normalizarDocumento,
} from '@/lib/facturaElectronica';

describe('lib/facturaElectronica', () => {
    it('esTipoDocumento', () => {
        expect(esTipoDocumento('CC')).toBe(true);
        expect(esTipoDocumento('XX')).toBe(false);
        expect(esTipoDocumento(null)).toBe(false);
    });
    it('normalizarDocumento reusa la implementación única', () => {
        expect(normalizarDocumento('CC', '1.020.304.050')).toBe('1020304050');
        expect(normalizarDocumento('NIT', '901929705-1')).toBe('901929705');
        expect(normalizarDocumento('CE', 'E12-345')).toBe('E12345');
    });
    it('errorDeDocumento', () => {
        expect(errorDeDocumento('CC', '')).toBeTruthy();
        expect(errorDeDocumento('CC', '1020304050')).toBeNull();
    });
    it('correoValido', () => {
        expect(correoValido('a@b.co')).toBe(true);
        expect(correoValido('a@b')).toBe(false);
        expect(correoValido('  ')).toBe(false);
    });
    it('erroresDeDatos: solo valida si quiere factura', () => {
        expect(erroresDeDatos({ preferencia: 'no_quiere' })).toEqual({});
        const e = erroresDeDatos({ preferencia: 'quiere', tipoDocumento: 'CC', numeroDocumento: '12', nombre: 'a', correo: 'x' });
        expect(Object.keys(e).sort()).toEqual(['correo', 'nombre', 'numeroDocumento']);
        expect(erroresDeDatos({ preferencia: 'quiere' }).tipoDocumento).toBeTruthy();
        expect(erroresDeDatos({
            preferencia: 'quiere', tipoDocumento: 'CC', numeroDocumento: '1.020.304.050', nombre: 'Ana Pérez',
        })).toEqual({});
    });
    it('filtrarFaltantes', () => {
        expect(filtrarFaltantes(['documento', 'x', 'nombre'])).toEqual(['documento', 'nombre']);
        expect(filtrarFaltantes('nope')).toEqual([]);
    });
    it('mensajeErrorGuardarFactura nunca devuelve el texto crudo', () => {
        expect(mensajeErrorGuardarFactura({ status: 429, message: 'boom' })).toMatch(/muchos intentos/);
        expect(mensajeErrorGuardarFactura({ status: 500, message: 'boom' })).not.toMatch(/boom/);
        expect(mensajeErrorGuardarFactura(new Error('boom'))).not.toMatch(/boom/);
    });
});
