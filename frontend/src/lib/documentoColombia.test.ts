import { describe, it, expect } from 'vitest';
import {
    digitoVerificacionNit, normalizarDocumento, normalizarDocumentoConAvisos, errorDeNumeroDocumento,
} from '@/lib/documentoColombia';

describe('digitoVerificacionNit', () => {
    it('calcula el DV conocido', () => {
        expect(digitoVerificacionNit('901929705')).toBe(0);
        expect(digitoVerificacionNit('890903938')).toBe(8);
    });
    it('devuelve null si no son solo dígitos o es demasiado largo', () => {
        expect(digitoVerificacionNit('90192A705')).toBeNull();
        expect(digitoVerificacionNit('1'.repeat(16))).toBeNull();
    });
});

describe('normalizarDocumento', () => {
    it('quita puntos y espacios de una cédula', () => {
        expect(normalizarDocumento('CC', '1.020.304.050')).toBe('1020304050');
    });
    it('quita guiones en CE/pasaporte, avisa y no bloquea', () => {
        expect(normalizarDocumento('CE', 'e12-345')).toBe('E12345');
        expect(errorDeNumeroDocumento('CE', normalizarDocumento('CE', 'e12-345'))).toBeNull();
        expect(normalizarDocumento('PASAPORTE', 'av-123456')).toBe('AV123456');
        const r = normalizarDocumentoConAvisos('PASAPORTE', 'AB-123456');
        expect(r.valor).toBe('AB123456');
        expect(r.avisos).toEqual([{ tono: 'info', texto: 'Se guardará AB123456' }]);
    });
    it('NIT con guion y DV: avisa y quita el DV', () => {
        const r = normalizarDocumentoConAvisos('NIT', '901929705-1');
        expect(r.valor).toBe('901929705');
        expect(r.avisos.some((a) => a.tono === 'info')).toBe(true);
        expect(r.avisos.some((a) => a.tono === 'alerta' && /es 0, no 1/.test(a.texto))).toBe(true);
    });
    it('NIT de 10 dígitos que empieza en 8/9 sin guion: avisa y verifica el DV', () => {
        const ok = normalizarDocumentoConAvisos('NIT', '8909039388');
        expect(ok.valor).toBe('890903938');
        expect(ok.avisos.some((a) => a.tono === 'alerta')).toBe(false);
        const mal = normalizarDocumentoConAvisos('NIT', '9019297051');
        expect(mal.valor).toBe('901929705');
        expect(mal.avisos.some((a) => a.tono === 'alerta')).toBe(true);
    });
    it('NIT de 10 dígitos que empieza en 1 se deja intacto, sin avisos', () => {
        const r = normalizarDocumentoConAvisos('NIT', '1020304050');
        expect(r.valor).toBe('1020304050');
        expect(r.avisos).toEqual([]);
    });
    it('vacío da vacío', () => {
        expect(normalizarDocumento('CC', '   ')).toBe('');
    });
});

describe('errorDeNumeroDocumento', () => {
    it('vacío, letras en CC, largo', () => {
        expect(errorDeNumeroDocumento('CC', '')).toBeTruthy();
        expect(errorDeNumeroDocumento('CC', '12A45')).toMatch(/solo números/);
        expect(errorDeNumeroDocumento('CC', '1234')).toMatch(/al menos 5/);
        expect(errorDeNumeroDocumento('CC', '12345678901')).toMatch(/máximo 10/);
        expect(errorDeNumeroDocumento('CC', '1020304050')).toBeNull();
    });
});
