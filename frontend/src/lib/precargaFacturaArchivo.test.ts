import { describe, expect, it } from 'vitest';
import { clasificarEncabezado, filasDeHojas, mapearEncabezados } from './precargaFacturaArchivo';

describe('precargaFacturaArchivo', () => {
    it('detecta columnas por encabezado sin tildes ni mayúsculas', () => {
        expect(clasificarEncabezado('Número de documento del deportista')?.clave).toBe('docDeportista');
        expect(clasificarEncabezado('Tipo de documento del deportista')?.clave).toBe('tipoDocDeportista');
        expect(clasificarEncabezado('Nombre completo del deportista')?.clave).toBe('nombreDeportista');
        expect(clasificarEncabezado('Celular del acudiente')?.clave).toBe('telefono');
        expect(clasificarEncabezado('Correo del acudiente')?.clave).toBe('correo');
        expect(clasificarEncabezado('Dirección')?.clave).toBe('direccion');
        expect(clasificarEncabezado('Tipo de documento del acudiente')?.clave).toBe('tipoDocumento');
        expect(clasificarEncabezado('Documento del pagador')?.clave).toBe('numeroDocumento');
        expect(clasificarEncabezado('Factura a nombre de')?.clave).toBe('nombreFactura');
        expect(clasificarEncabezado('Foto de documento de identidad del acudiente')).toBeNull();
        // Google Forms: es el correo de quien llenó, no una dirección física.
        expect(clasificarEncabezado('Dirección de correo electrónico')?.clave).toBe('correo');
    });

    it('la columna específica gana a la genérica', () => {
        const m = mapearEncabezados(['Dirección de correo electrónico', 'Correo del acudiente']);
        expect(m.correo).toBe(1);
    });

    it('lee varias hojas, ignora las que no tienen deportista y usa al adulto como pagador', () => {
        const r = filasDeHojas([
            {
                nombre: 'Sub 14',
                tabla: [
                    ['Nombre completo del deportista', 'Tipo de documento del deportista', 'Número de documento del deportista', 'Celular del acudiente', 'Correo del acudiente'],
                    ['Ana Ruiz', 'Tarjeta de identidad', '1020304050', '3001234567', 'mama@x.co'],
                    ['', '', '', '', ''],
                    ['Pedro Gómez', 'Cédula de ciudadanía', '80123456', '3109876543', 'pedro@x.co'],
                ],
            },
            { nombre: 'Entrenadores', tabla: [['Nombre', 'Celular'], ['Coach', '300']] },
        ]);
        expect(r.hojasUsadas).toEqual(['Sub 14']);
        expect(r.hojasIgnoradas).toEqual(['Entrenadores']);
        expect(r.filas).toHaveLength(2);
        expect(r.filas[0].fila).toMatchObject({ docDeportista: '1020304050', correoFactura: 'mama@x.co' });
        expect(r.filas[0].fila.numeroDocumento).toBeUndefined();
        expect(r.filas[1]).toMatchObject({
            hoja: 'Sub 14',
            numero: 4,
            fila: { tipoDocumento: 'Cédula de ciudadanía', numeroDocumento: '80123456', nombreFactura: 'Pedro Gómez' },
        });
    });
});
