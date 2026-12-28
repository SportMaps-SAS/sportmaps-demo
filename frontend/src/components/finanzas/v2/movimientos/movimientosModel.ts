/**
 * Lógica pura de Movimientos (spec finanzas-v2-front §5.1 paquete C).
 * Sin React ni red: agrupa los totales del servidor, calcula lo que se muestra y valida formularios.
 */

export type DireccionLibro = 'income' | 'expense';
/** Valor del filtro `tipo` en la URL. */
export type TipoFiltro = 'todos' | 'ingreso' | 'gasto';

export const TIPOS_FILTRO: readonly TipoFiltro[] = ['todos', 'ingreso', 'gasto'];

export interface MovimientoFila {
  direction: DireccionLibro;
  id: string;
  school_id: string;
  branch_id: string | null;
  concept: string;
  category_id: string | null;
  amount: number;
  movement_date: string | null;
  source: string;
  status: string;
  payment_category?: string | null;
}

/** Fila de finance_ledger_totals. */
export interface TotalesFilaServidor {
  direction: DireccionLibro;
  total: number | string;
  n: number;
  undated_total: number | string;
  undated_n: number;
}

export interface TotalesLibro {
  income: number;
  expense: number;
  incomeN: number;
  expenseN: number;
  undatedIncome: number;
  undatedExpense: number;
  undatedN: number;
}

/** Cursor keyset de finance_ledger_page: (fecha DESC NULLS LAST, id DESC). */
export interface CursorLibro {
  date: string | null;
  id: string;
}

export const TAMANO_PAGINA = 50;
/** finance_ledger_page devuelve hasta 200 filas por llamada. */
export const TAMANO_PAGINA_EXPORT = 200;
export const MIN_MOTIVO_ANULAR = 10;

export const direccionDeTipo = (t: TipoFiltro): DireccionLibro | null =>
  t === 'ingreso' ? 'income' : t === 'gasto' ? 'expense' : null;

/** Agrupa las filas del servidor (una por dirección) en un solo objeto. Sin filas = ceros reales (el servidor respondió). */
export function agruparTotales(filas: readonly TotalesFilaServidor[]): TotalesLibro {
  const out: TotalesLibro = { income: 0, expense: 0, incomeN: 0, expenseN: 0, undatedIncome: 0, undatedExpense: 0, undatedN: 0 };
  for (const t of filas) {
    if (t.direction === 'income') {
      out.income = Number(t.total);
      out.incomeN = Number(t.n);
      out.undatedIncome = Number(t.undated_total);
    } else {
      out.expense = Number(t.total);
      out.expenseN = Number(t.n);
      out.undatedExpense = Number(t.undated_total);
    }
    out.undatedN += Number(t.undated_n);
  }
  return out;
}

export interface ResumenMes {
  ingresos: number;
  /** Cobros de la escuela (sin tienda). */
  cobros: number;
  gastos: number;
  resultado: number;
}

/**
 * Los sin fecha solo suman cuando el usuario los incluye en la lista.
 * `tienda === null` = la escuela no tiene tienda (no suma nada).
 */
export function calcularResumen(t: TotalesLibro, incluirSinFecha: boolean, tienda: number | null): ResumenMes {
  const cobros = t.income + (incluirSinFecha ? t.undatedIncome : 0);
  const ingresos = cobros + (tienda ?? 0); // palabras-lint: ok · null = la escuela no tiene tienda; la consulta fallida nunca llega aquí (MoneyStates)
  const gastos = t.expense + (incluirSinFecha ? t.undatedExpense : 0);
  return { ingresos, cobros, gastos, resultado: ingresos - gastos };
}

/** Cuántas filas debería traer la lista completa con el filtro actual. */
export function filasEsperadas(t: TotalesLibro, direccion: DireccionLibro | null, incluirSinFecha: boolean): number {
  const base = direccion === 'income' ? t.incomeN : direccion === 'expense' ? t.expenseN : t.incomeN + t.expenseN;
  return base + (incluirSinFecha ? t.undatedN : 0);
}

export const montoSinFecha = (t: TotalesLibro): number => t.undatedIncome + t.undatedExpense;

/** Separa las filas con y sin fecha (importaciones viejas). */
export function partirSinFecha<T extends { movement_date: string | null }>(filas: readonly T[]): { conFecha: T[]; sinFecha: T[] } {
  const conFecha: T[] = [];
  const sinFecha: T[] = [];
  for (const f of filas) (f.movement_date ? conFecha : sinFecha).push(f);
  return { conFecha, sinFecha };
}

/** Cursor de la siguiente página; undefined si la última vino incompleta. */
export function siguienteCursor(ultima: readonly MovimientoFila[], tamano: number = TAMANO_PAGINA): CursorLibro | undefined {
  if (ultima.length < tamano) return undefined;
  const f = ultima[ultima.length - 1];
  return { date: f.movement_date, id: f.id };
}

/** Solo los gastos (source 'expense') se pueden anular desde aquí; un cobro no. */
export const sePuedeAnular = (f: Pick<MovimientoFila, 'source'>): boolean => f.source === 'expense';

export const motivoValido = (m: string): boolean => m.trim().length >= MIN_MOTIVO_ANULAR;

/** Nombre del archivo CSV del mes. */
export const nombreArchivoCsv = (mes: string): string => `movimientos-${mes}.csv`;

export const METODOS_PAGO = ['transfer', 'cash', 'card', 'pse', 'other'] as const;
export type MetodoPago = (typeof METODOS_PAGO)[number];
export const ETIQUETA_METODO: Record<MetodoPago, string> = {
  transfer: 'Transferencia', cash: 'Efectivo', card: 'Tarjeta', pse: 'PSE', other: 'Otro',
};

export interface BorradorGasto {
  category_id: string;
  concept: string;
  amount: string;
  expense_date: string;
}

/** Errores por campo; objeto vacío = válido. */
export function validarGasto(b: BorradorGasto): Record<string, string> {
  const e: Record<string, string> = {};
  if (!b.category_id) e.category_id = 'Elige la categoría';
  const concepto = b.concept.trim();
  if (!concepto) e.concept = 'Escribe el concepto';
  else if (concepto.length > 200) e.concept = 'El concepto es muy largo (máximo 200)';
  const monto = Number(b.amount);
  if (!b.amount.trim() || !Number.isFinite(monto) || monto <= 0) e.amount = 'Escribe un monto mayor a cero';
  if (!b.expense_date) e.expense_date = 'Indica la fecha del gasto';
  return e;
}
