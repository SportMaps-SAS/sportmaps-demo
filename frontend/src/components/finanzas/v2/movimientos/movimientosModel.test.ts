import { describe, it, expect } from 'vitest';
import {
  agruparTotales, calcularResumen, direccionDeTipo, filasEsperadas, montoSinFecha, motivoValido,
  partirSinFecha, sePuedeAnular, siguienteCursor, validarGasto, type MovimientoFila, type TotalesFilaServidor,
} from './movimientosModel';

const filasSrv: TotalesFilaServidor[] = [
  { direction: 'income', total: '1000000', n: 4, undated_total: '50000', undated_n: 1 },
  { direction: 'expense', total: 300000, n: 2, undated_total: '20000', undated_n: 2 },
];

const fila = (id: string, fecha: string | null, source = 'expense'): MovimientoFila => ({
  direction: 'expense', id, school_id: 's', branch_id: null, concept: 'c', category_id: null,
  amount: 1, movement_date: fecha, source, status: 'paid',
});

describe('agruparTotales', () => {
  it('une las dos direcciones y convierte los strings del servidor', () => {
    expect(agruparTotales(filasSrv)).toEqual({
      income: 1_000_000, expense: 300_000, incomeN: 4, expenseN: 2, undatedIncome: 50_000, undatedExpense: 20_000, undatedN: 3,
    });
  });
  it('sin filas devuelve ceros (el servidor sí respondió)', () => {
    expect(agruparTotales([]).income).toBe(0);
  });
});

describe('calcularResumen', () => {
  const t = agruparTotales(filasSrv);
  it('sin incluir sin fecha ni tienda', () => {
    expect(calcularResumen(t, false, null)).toEqual({ ingresos: 1_000_000, cobros: 1_000_000, gastos: 300_000, resultado: 700_000 });
  });
  it('incluir sin fecha suma ambos lados', () => {
    expect(calcularResumen(t, true, null)).toEqual({ ingresos: 1_050_000, cobros: 1_050_000, gastos: 320_000, resultado: 730_000 });
  });
  it('la tienda suma al ingreso pero no a los cobros', () => {
    const r = calcularResumen(t, false, 200_000);
    expect(r.ingresos).toBe(1_200_000);
    expect(r.cobros).toBe(1_000_000);
    expect(r.resultado).toBe(900_000);
  });
  it('resultado negativo cuando gastas más de lo que entra', () => {
    expect(calcularResumen(agruparTotales([{ direction: 'expense', total: 5, n: 1, undated_total: 0, undated_n: 0 }]), false, null).resultado).toBe(-5);
  });
});

describe('sin fecha y conteos', () => {
  const t = agruparTotales(filasSrv);
  it('cuenta las filas esperadas por filtro', () => {
    expect(filasEsperadas(t, null, false)).toBe(6);
    expect(filasEsperadas(t, 'income', false)).toBe(4);
    expect(filasEsperadas(t, 'expense', true)).toBe(5);
  });
  it('monto sin fecha', () => {
    expect(montoSinFecha(t)).toBe(70_000);
  });
  it('parte las filas con y sin fecha', () => {
    const r = partirSinFecha([fila('a', '2026-12-01'), fila('b', null), fila('c', '2026-11-30')]);
    expect(r.conFecha.map((f) => f.id)).toEqual(['a', 'c']);
    expect(r.sinFecha.map((f) => f.id)).toEqual(['b']);
  });
});

describe('paginación keyset', () => {
  it('página incompleta = no hay siguiente', () => {
    expect(siguienteCursor([fila('a', '2026-12-01')], 50)).toBeUndefined();
  });
  it('página llena = cursor con la última fila (también si no tiene fecha)', () => {
    expect(siguienteCursor([fila('a', '2026-12-02'), fila('b', null)], 2)).toEqual({ date: null, id: 'b' });
  });
});

describe('reglas de acciones', () => {
  it('tipo de URL a dirección del servidor', () => {
    expect(direccionDeTipo('todos')).toBeNull();
    expect(direccionDeTipo('ingreso')).toBe('income');
    expect(direccionDeTipo('gasto')).toBe('expense');
  });
  it('solo se anulan gastos', () => {
    expect(sePuedeAnular(fila('a', null, 'expense'))).toBe(true);
    expect(sePuedeAnular(fila('a', null, 'payment'))).toBe(false);
  });
  it('motivo de 10 caracteres sin contar espacios de los bordes', () => {
    expect(motivoValido('         corto ')).toBe(false);
    expect(motivoValido('  duplicado!!  ')).toBe(true);
  });
  it('valida el gasto', () => {
    expect(Object.keys(validarGasto({ category_id: '', concept: ' ', amount: '0', expense_date: '' })).sort())
      .toEqual(['amount', 'category_id', 'concept', 'expense_date']);
    expect(validarGasto({ category_id: 'x', concept: 'Arriendo', amount: '1500000', expense_date: '2026-12-04' })).toEqual({});
  });
});
