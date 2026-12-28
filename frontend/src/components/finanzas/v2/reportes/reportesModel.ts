/**
 * Resultado del año a partir de finance_pnl_monthly (ya agregado en el servidor) + ventas de tienda.
 * Base caja: cada ingreso cuenta en el mes en que se cobró y cada gasto en el mes en que se pagó.
 * Los movimientos sin fecha (month NULL) NO entran en ningún mes ni en el total del año: se avisan aparte.
 */
import { INCOME_CATEGORY_LABEL, pnlCsvRows, type CsvCell } from '@/lib/accounting/csv';

export const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'] as const;

/** Fila de finance_pnl_monthly. */
export interface PnlRow {
  month: number | null;
  direction: 'income' | 'expense';
  category_id: string | null;
  concept_key: string | null;
  total: number | string;
  n: number | string;
}

export interface MesReporte {
  month: string;
  ingresos: number;
  gastos: number;
  cobros: number;
  tienda: number;
}

export interface FilaNombreValor {
  name: string;
  value: number;
}

export interface Reporte {
  ingresos: number;
  gastos: number;
  resultado: number;
  mensual: MesReporte[];
  porConcepto: FilaNombreValor[];
  porCategoria: FilaNombreValor[];
  sinFechaMonto: number;
  sinFechaN: number;
  /** null = la escuela no tiene tienda. */
  tienda: { cobros: number; tienda: number } | null;
}

export function construirReporte(args: {
  rows: readonly PnlRow[];
  /** id de categoría → nombre. */
  categorias: Readonly<Record<string, string>>;
  /** Buckets «AAAA-MM» de la tienda; null = sin tienda. */
  tiendaPorMes: Readonly<Record<string, number>> | null;
  year: number;
}): Reporte {
  const { rows, categorias, tiendaPorMes, year } = args;
  let ingresos = 0;
  let gastos = 0;
  let sinFechaMonto = 0;
  let sinFechaN = 0;
  const porCat: Record<string, number> = {};
  const porConcepto: Record<string, number> = {};
  const mensual: MesReporte[] = MESES_CORTOS.map((m) => ({ month: m, ingresos: 0, gastos: 0, cobros: 0, tienda: 0 }));

  for (const r of rows) {
    const monto = Number(r.total);
    const mi = r.month != null ? r.month - 1 : null;
    if (mi === null || mi < 0 || mi > 11) {
      sinFechaMonto += monto;
      sinFechaN += Number(r.n);
      continue;
    }
    if (r.direction === 'income') {
      ingresos += monto;
      mensual[mi].ingresos += monto;
      mensual[mi].cobros += monto;
      const k = r.concept_key ? (INCOME_CATEGORY_LABEL[r.concept_key] ?? r.concept_key) : 'Otros cobros';
      porConcepto[k] = (porConcepto[k] || 0) + monto;
    } else {
      gastos += monto;
      mensual[mi].gastos += monto;
      // Gastos sin categoría: fila propia, no se pierden.
      const k = r.category_id ? (categorias[r.category_id] || 'Otra') : 'Sin categoría';
      porCat[k] = (porCat[k] || 0) + monto;
    }
  }

  const cobros = ingresos;
  let tiendaTotal = 0;
  if (tiendaPorMes) {
    for (const [bucket, monto] of Object.entries(tiendaPorMes)) {
      const m = /^(\d{4})-(\d{2})$/.exec(bucket);
      if (!m || Number(m[1]) !== year) continue;
      const mi = Number(m[2]) - 1;
      if (mi < 0 || mi > 11) continue;
      mensual[mi].tienda += monto;
      mensual[mi].ingresos += monto;
      tiendaTotal += monto;
    }
    ingresos += tiendaTotal;
  }

  const ordenar = (o: Record<string, number>): FilaNombreValor[] =>
    Object.entries(o).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);

  return {
    ingresos,
    gastos,
    resultado: ingresos - gastos,
    mensual,
    porConcepto: ordenar(porConcepto),
    porCategoria: ordenar(porCat),
    sinFechaMonto,
    sinFechaN,
    tienda: tiendaPorMes ? { cobros, tienda: tiendaTotal } : null,
  };
}

/** «12,5 %» del total; sin total → null (la pantalla pone «—»). */
export function porcentajeDelTotal(valor: number, total: number): string | null {
  return total > 0 ? `${((valor / total) * 100).toFixed(1)}%` : null;
}

export function nombreArchivoCsv(year: number): string {
  return `resultado-${year}.csv`;
}

/** Filas del CSV (reusa lib/accounting/csv: BOM, «;», anti-fórmulas). */
export function filasCsv(r: Reporte, year: number): CsvCell[][] {
  return pnlCsvRows({
    year,
    income: r.ingresos,
    expense: r.gastos,
    net: r.resultado,
    catRows: r.porCategoria,
    monthly: r.mensual.map((m) => ({ month: m.month, ingresos: m.ingresos, egresos: m.gastos, cobros: m.cobros, tienda: m.tienda })),
    store: r.tienda,
  });
}

/** ¿Hay algo que exportar? */
export function hayParaExportar(r: Reporte): boolean {
  return r.porConcepto.length > 0 || r.porCategoria.length > 0 || (r.tienda?.tienda ?? 0) > 0; // palabras-lint: ok · es un booleano «hay algo», no un monto mostrado
}
