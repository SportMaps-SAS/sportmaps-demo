/**
 * Batería F6 — archivos: tipo por firma, plantilla de Monster sin IA, texto de Office y
 * multipart. Sin red ni base.
 */
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
    MIME, bloqueDe, boundaryDe, esExcelMonster, nombreSeguro, parseMultipart, textoDeDocx, textoDeXlsx, tipoReal,
} from './bateria-ia-archivos';
import { PDF_MINIMO, armarDocx, armarXlsx, xlsxMonster, HOJAS_MONSTER_XLSX } from './__fixtures__/bateriaIaArchivos';

describe('tipoReal', () => {
    it('por firma de bytes', async () => {
        const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).png().toBuffer();
        expect(tipoReal(PDF_MINIMO)).toBe(MIME.pdf);
        expect(tipoReal(png)).toBe(MIME.png);
        expect(tipoReal(xlsxMonster())).toBe(MIME.xlsx);
        expect(tipoReal(armarDocx(['hola']))).toBe(MIME.docx);
        expect(tipoReal(Buffer.from('MZ ejecutable disfrazado de pdf'))).toBeNull();
    });
});

describe('esExcelMonster (sin IA primero)', () => {
    it('reconoce la plantilla aunque cambien mayúsculas o tildes', () => {
        expect(esExcelMonster(xlsxMonster())).toBe(true);
        expect(esExcelMonster(armarXlsx(HOJAS_MONSTER_XLSX.map((n) => ({ nombre: n.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '') }))))).toBe(true);
    });
    it('otro Excel, o al que le falta una hoja, no es la plantilla', () => {
        expect(esExcelMonster(armarXlsx([{ nombre: 'Hoja1' }]))).toBe(false);
        expect(esExcelMonster(armarXlsx(HOJAS_MONSTER_XLSX.filter((h) => h !== 'Saltos').map((nombre) => ({ nombre }))))).toBe(false);
        expect(esExcelMonster(PDF_MINIMO)).toBe(false);
    });
});

describe('texto de Office para el modelo', () => {
    it('xlsx: hojas y celdas', () => {
        const t = textoDeXlsx(armarXlsx([{ nombre: 'Pruebas', celdas: { A1: 'Prueba', B1: 'Máximo', A2: 'Saque & zona', B2: 20 } }]));
        expect(t).toContain('## Hoja Pruebas');
        expect(t).toContain('A1=Prueba | B1=Máximo');
        expect(t).toContain('A2=Saque & zona | B2=20');
    });
    it('docx: un párrafo por línea', async () => {
        expect(textoDeDocx(armarDocx(['Manual de pruebas', 'Saque: 20 balones']))).toBe('Manual de pruebas\nSaque: 20 balones');
        const b = await bloqueDe('manual.docx', armarDocx(['Saque']));
        expect(b).toEqual({ tipo: 'texto', nombre: 'manual.docx', texto: 'Saque' });
    });
    it('foto: JPG para el modelo', async () => {
        const png = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: '#abc' } }).png().toBuffer();
        const b = await bloqueDe('hoja.png', png);
        expect(b.tipo).toBe('imagen');
        const meta = await sharp(Buffer.from((b as any).base64, 'base64')).metadata();
        expect(meta.format).toBe('jpeg');
        expect(meta.width).toBe(2000);
    });
});

describe('multipart', () => {
    it('campos y archivos binarios', () => {
        const bnd = '----x123';
        const bin = Buffer.from([0, 1, 2, 13, 10, 45, 45, 255]);
        const cuerpo = Buffer.concat([
            Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="school_id"\r\n\r\nabc\r\n`),
            Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="tipo"\r\n\r\nfoto\r\n`),
            Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="archivos"; filename="hoja de cancha.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
            bin,
            Buffer.from(`\r\n--${bnd}--\r\n`),
        ]);
        expect(boundaryDe(`multipart/form-data; boundary=${bnd}`)).toBe(bnd);
        const m = parseMultipart(cuerpo, bnd);
        expect(m.campos).toEqual({ school_id: ['abc'], tipo: ['foto'] });
        expect(m.archivos).toHaveLength(1);
        expect(m.archivos[0]).toMatchObject({ campo: 'archivos', nombre: 'hoja de cancha.jpg', mimeDeclarado: 'image/jpeg' });
        expect(m.archivos[0].datos.equals(bin)).toBe(true);
    });
    it('nombre seguro para el storage', () => {
        expect(nombreSeguro('../../Evaluación Física (1).xlsx')).toBe('Evaluacion_Fisica_1_.xlsx');
        expect(nombreSeguro('')).toBe('archivo');
    });
});
