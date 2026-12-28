import { describe, it, expect } from 'vitest';
import { construirReporte, filasCsv, hayParaExportar, nombreArchivoCsv, porcentajeDelTotal, type PnlRow } from './reportesModel';

const fila = (p: Partial<PnlRow>): PnlRow => ({ month: 1, direction: 'income', category_id: null, concept_key: null, total: 0, n: 1, ...p });

describe('construirReporte', () => {
  const rows: PnlRow[] = [
    fila({ month: 1, direction: 'income', concept_key: 'mensualidad', total: '1000' }),
    fila({ month: 2, direction: 'income', concept_key: null, total: 200 }),
    fila({ month: 1, direction: 'expense', category_id: 'c1', total: 300 }),
    fila({ month: 2, direction: 'expense', category_id: null, total: 50 }),
    fila({ month: null, direction: 'income', total: 999, n: 3 }),
  ];

  it('totales, por mes, por concepto y por categoría', () => {
    const r = construirReporte({ rows, categorias: { c1: 'Arriendo' }, tiendaPorMes: null, year: 2026 });
    expect(r.ingresos).toBe(1200);
    expect(r.gastos).toBe(350);
    expect(r.resultado).toBe(850);
    expect(r.mensual[0]).toMatchObject({ month: 'Ene', ingresos: 1000, gastos: 300 });
    expect(r.porConcepto).toEqual([{ name: 'Mensualidad', value: 1000 }, { name: 'Otros cobros', value: 200 }]);
    expect(r.porCategoria).toEqual([{ name: 'Arriendo', value: 300 }, { name: 'Sin categoría', value: 50 }]);
    expect(r.tienda).toBeNull();
  });

  it('sin fecha: no suma en ningún mes ni en el año, pero se avisa', () => {
    const r = construirReporte({ rows, categorias: {}, tiendaPorMes: null, year: 2026 });
    expect(r.sinFechaN).toBe(3);
    expect(r.sinFechaMonto).toBe(999);
    expect(r.mensual.reduce((a, m) => a + m.ingresos, 0)).toBe(r.ingresos);
  });

  it('tienda: suma solo buckets del año, aparte de los cobros, también en la tabla mensual', () => {
    const r = construirReporte({
      rows, categorias: {}, year: 2026,
      tiendaPorMes: { '2026-01': 500, '2026-03': 100, '2025-12': 9999, 'sin_fecha': 7 },
    });
    expect(r.tienda).toEqual({ cobros: 1200, tienda: 600 });
    expect(r.ingresos).toBe(1800);
    expect(r.mensual[0]).toMatchObject({ cobros: 1000, tienda: 500, ingresos: 1500 });
    expect(r.mensual[2]).toMatchObject({ cobros: 0, tienda: 100, ingresos: 100 });
  });

  it('año sin datos: ceros reales y nada para exportar', () => {
    const r = construirReporte({ rows: [], categorias: {}, tiendaPorMes: null, year: 2026 });
    expect(r.resultado).toBe(0);
    expect(hayParaExportar(r)).toBe(false);
  });

  it('CSV: nombre y contenido (Excel es-CO: separador «;»)', () => {
    const r = construirReporte({ rows, categorias: { c1: 'Arriendo' }, tiendaPorMes: null, year: 2026 });
    expect(nombreArchivoCsv(2026)).toBe('resultado-2026.csv');
    const csv = filasCsv(r, 2026);
    expect(csv.some((f) => f[0] === 'Arriendo' && f[1] === 300)).toBe(true);
    expect(csv.find((f) => f[0] === 'Neto')?.[1]).toBe(850);
    expect(hayParaExportar(r)).toBe(true);
  });

  it('porcentajeDelTotal: sin total no inventa porcentaje', () => {
    expect(porcentajeDelTotal(50, 200)).toBe('25.0%');
    expect(porcentajeDelTotal(50, 0)).toBeNull();
  });
});
