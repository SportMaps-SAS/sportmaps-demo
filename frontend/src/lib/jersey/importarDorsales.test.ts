/**
 * Lector del Excel de dorsales. El libro se GENERA aquí con exceljs con la forma del archivo
 * de Monster y números inventados: nunca el archivo real del cliente.
 */
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { ExcelDorsalesInvalidoError, leerExcelDorsales, leerMatrizDorsales } from './importarDorsales';

// Misma forma que el real: fila 2 = encabezado, B = etiquetas, números debajo, nota al pie.
const MATRIZ: unknown[][] = [
  [],
  [null, 'CATEGORÍA', 'U9 y U11 PROYECCIÓN (MINIVOLEY)', 'U15 MASCULINO', 'U17 MASCULINO', null],
  [null, 'NUMERACIÓN YA ESCOGIDA', 18, 9, 9, null],
  [null, null, 23, 8, 8, null],
  [null, null, 7, 99, 99, null],
  [null, null, null, 9, 9, null], // repetido dentro de la columna
  [null, null, null, null, null, 'ACTUALIZADO 25 DE SEPTIEMBRE 9:00PM'],
];

describe('leerMatrizDorsales', () => {
  const l = leerMatrizDorsales(MATRIZ);

  it('lee una categoría por columna con sus números', () => {
    expect(l.categorias.map((c) => c.name)).toEqual(['U9 y U11 PROYECCIÓN (MINIVOLEY)', 'U15 MASCULINO', 'U17 MASCULINO']);
    expect(l.categorias[0].numbers).toEqual([18, 23, 7]);
    expect(l.categorias[1].numbers).toEqual([9, 8, 99, 9]);
  });

  it('no confunde las etiquetas de la columna B con una categoría', () => {
    expect(l.categorias.some((c) => /numeraci/i.test(c.name))).toBe(false);
  });

  it('rescata la nota «ACTUALIZADO…» aunque esté en una columna sin categoría', () => {
    expect(l.actualizado).toBe('ACTUALIZADO 25 DE SEPTIEMBRE 9:00PM');
  });

  it('sin fila «CATEGORÍA» falla con un mensaje claro', () => {
    expect(() => leerMatrizDorsales([[1, 2], [3, 4]])).toThrow(ExcelDorsalesInvalidoError);
  });

  it('encabezado sin categorías a la derecha falla', () => {
    expect(() => leerMatrizDorsales([['CATEGORIA']])).toThrow(/no trae categorías/);
  });

  it('avisa de números inválidos y de texto en una columna de números', () => {
    const r = leerMatrizDorsales([
      ['CATEGORIA', 'A'],
      [null, 12.5],
      [null, -3],
      [null, 1000],
      [null, 'dos'],
      [null, '7'],
      [null, '4,0'],
    ]);
    expect(r.categorias[0].numbers).toEqual([7, 4]);
    expect(r.avisos.filter((a) => a.includes('no es un dorsal válido'))).toHaveLength(3);
    expect(r.avisos.some((a) => a.includes('«dos»'))).toBe(true);
  });

  it('avisa de categorías vacías y de nombres repetidos', () => {
    const r = leerMatrizDorsales([['CATEGORÍA', 'Mayores', 'MAYORES', 'Vacía'], [null, 1, 2, null]]);
    expect(r.avisos.some((a) => a.includes('«Vacía» no trae números'))).toBe(true);
    expect(r.avisos.some((a) => a.includes('más de una vez'))).toBe(true);
  });

  it('acepta fórmulas con resultado', () => {
    const r = leerMatrizDorsales([['CATEGORIA', 'A'], [null, { formula: 'A1+1', result: 5 }]]);
    expect(r.categorias[0].numbers).toEqual([5]);
  });
});

describe('leerExcelDorsales (archivo real .xlsx generado)', () => {
  it('lee el libro completo desde un ArrayBuffer', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Hoja 1');
    ws.getCell('B2').value = 'CATEGORÍA';
    ws.getCell('C2').value = 'U15 MASCULINO';
    ws.getCell('D2').value = 'MAYORES FEMENINO (2006 EN ADELANTE)';
    [9, 8, 99].forEach((n, i) => { ws.getCell(3 + i, 3).value = n; });
    [1, 22].forEach((n, i) => { ws.getCell(3 + i, 4).value = n; });
    const buf = await wb.xlsx.writeBuffer();
    const l = await leerExcelDorsales(buf as ArrayBuffer);
    expect(l.categorias).toEqual([
      { name: 'U15 MASCULINO', numbers: [9, 8, 99] },
      { name: 'MAYORES FEMENINO (2006 EN ADELANTE)', numbers: [1, 22] },
    ]);
  });

  it('un archivo que no es Excel falla con mensaje claro', async () => {
    await expect(leerExcelDorsales(new TextEncoder().encode('no soy excel').buffer as ArrayBuffer)).rejects.toThrow(/No se pudo abrir/);
  });
});
