import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { QueryLike } from '../MoneyState';

vi.mock('@/hooks/useSchoolContext', () => ({ useSchoolContext: () => ({ schoolId: 's1', activeBranchId: null }) }));
vi.mock('@/hooks/useCanManageFinances', () => ({ useCanManageFinances: () => true }));
vi.mock('@/lib/dateUtils', () => ({ todayColombia: () => '2026-12-04' }));

const useResumenMock = vi.hoisted(() => vi.fn());
vi.mock('./useResumenDinero', async (orig) => ({
  ...(await orig<typeof import('./useResumenDinero')>()),
  useResumenDinero: useResumenMock,
}));

import { ResumenTab } from './ResumenTab';
import { combinarConsultas, totalesDelMes } from './useResumenDinero';

function q<T>(p: Partial<QueryLike<T>> & { status: QueryLike<T>['status'] }): QueryLike<T> {
  return { data: undefined, error: null, refetch: vi.fn(), isFetching: false, ...p } as unknown as QueryLike<T>;
}
const ok = <T,>(data: T) => q<T>({ status: 'success', data });
const pendiente = <T,>() => q<T>({ status: 'pending', isFetching: true });
const roto = <T,>(refetch = vi.fn()) => q<T>({ status: 'error', error: new Error('red'), refetch });

const ledger = { income: 5000000, expense: 3200000, incomeN: 10, expenseN: 4, undatedIncome: 0, undatedExpense: 0, undatedN: 0 };

function armar(over: Record<string, unknown> = {}) {
  const l = (over.ledger as QueryLike<typeof ledger>) ?? ok(ledger);
  const t = (over.tienda as QueryLike<number | null>) ?? ok<number | null>(null);
  useResumenMock.mockReturnValue({
    ledger: l,
    tienda: t,
    totales: combinarConsultas(l, t, (a, b) => totalesDelMes(a, b)),
    facturas: ok({ semana: { n: 2, monto: 400000 }, vencidas: { n: 1, monto: 100000 } }),
    porCobrar: ok({ n: 3, monto: 750000 }),
    nominas: ok([]),
    configNomina: ok([2026, 2027]),
    ...over,
  });
}

const montar = () => render(<MemoryRouter initialEntries={['/dinero']}><ResumenTab mes="2026-12" /></MemoryRouter>);

beforeEach(() => vi.clearAllMocks());

describe('ResumenTab', () => {
  it('con datos: 4 tarjetas con su enlace y la frase de atención', () => {
    armar();
    montar();
    const ing = screen.getByRole('region', { name: 'Ingresos del mes' });
    expect(ing).toHaveTextContent('5.000.000');
    expect(within(ing).getByRole('link')).toHaveAttribute('href', '/dinero?tab=movimientos&tipo=ingreso&mes=2026-12');
    expect(within(screen.getByRole('region', { name: 'Gastos del mes' })).getByRole('link')).toHaveAttribute('href', '/dinero?tab=movimientos&tipo=gasto&mes=2026-12');
    const res = screen.getByRole('region', { name: 'Resultado del mes' });
    expect(res).toHaveTextContent('1.800.000');
    expect(within(res).getByRole('link')).toHaveAttribute('href', '/dinero?tab=reportes&mes=2026-12');
    const pp = screen.getByRole('region', { name: 'Por pagar esta semana' });
    expect(pp).toHaveTextContent('400.000');
    expect(within(pp).getByRole('link')).toHaveAttribute('href', '/dinero?tab=por-pagar&filtro=semana');
    expect(screen.queryByText(/caja y bancos/i)).toBeNull();
    expect(screen.getByTestId('resumen-frase')).toHaveTextContent('Esta semana tienes 3 cosas por revisar.');
    expect(screen.getByRole('link', { name: /3 cobros vencidos por cobrar/ })).toHaveAttribute('href', '/finances');
  });

  it('con tienda: desglose «Cobros de la escuela / Tienda» y el total las suma', () => {
    armar({ tienda: ok<number | null>(1000000) });
    montar();
    const ing = screen.getByRole('region', { name: 'Ingresos del mes' });
    expect(ing).toHaveTextContent('6.000.000');
    expect(ing).toHaveTextContent('Cobros de la escuela');
    expect(ing).toHaveTextContent('Tienda');
  });

  it('cargando: esqueletos y ningún monto', () => {
    armar({ ledger: pendiente(), facturas: pendiente(), porCobrar: pendiente(), nominas: pendiente(), configNomina: pendiente() });
    montar();
    expect(screen.getAllByTestId('money-esqueleto').length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByText(/\$\s?0/)).toBeNull();
    expect(screen.queryByTestId('resumen-frase')).toBeNull();
  });

  it('error en ingresos: las tarjetas de ledger dicen que no se pudo cargar, SIN $0 falso; Por pagar sigue viva', () => {
    const refetch = vi.fn();
    armar({ ledger: roto<typeof ledger>(refetch) });
    montar();
    const ing = screen.getByRole('region', { name: 'Ingresos del mes' });
    expect(within(ing).getByRole('alert')).toHaveTextContent('No se pudo cargar los ingresos del mes. Esto no significa que no haya datos.');
    expect(screen.getByRole('region', { name: 'Resultado del mes' })).toHaveTextContent('No se pudo cargar el resultado del mes');
    expect(screen.queryByText(/\$\s?0(?!\d|\.)/)).toBeNull();
    expect(screen.getByRole('region', { name: 'Por pagar esta semana' })).toHaveTextContent('400.000');
    fireEvent.click(within(ing).getByRole('button', { name: 'Reintentar' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('error en una fuente de atención: su error con Reintentar y la frase no dice «al día»', () => {
    const refetch = vi.fn();
    armar({ facturas: roto(refetch), porCobrar: ok({ n: 0, monto: 0 }) });
    montar();
    expect(screen.getAllByRole('alert').some((a) => a.textContent?.includes('las facturas por pagar'))).toBe(true);
    expect(screen.getByTestId('resumen-frase')).not.toHaveTextContent('al día');
  });

  it('vacío real (todo en cero y sin pendientes): ceros verdaderos y «al día»', () => {
    armar({
      ledger: ok({ ...ledger, income: 0, expense: 0, incomeN: 0, expenseN: 0 }),
      facturas: ok({ semana: { n: 0, monto: 0 }, vencidas: { n: 0, monto: 0 } }),
      porCobrar: ok({ n: 0, monto: 0 }),
    });
    montar();
    expect(screen.getByRole('region', { name: 'Ingresos del mes' })).toHaveTextContent('$');
    expect(screen.getByRole('region', { name: 'Por pagar esta semana' })).toHaveTextContent('Ninguna factura vence esta semana');
    expect(screen.getByTestId('resumen-frase')).toHaveTextContent('Estás al día');
  });
});

describe('combinarConsultas', () => {
  it('nunca fabrica datos: error o pendiente → sin data', () => {
    const e = combinarConsultas(roto<number>(), ok(1), (a, b) => a + b);
    expect(e.status).toBe('error');
    expect(e.data).toBeUndefined();
    const p = combinarConsultas(ok(1), pendiente<number>(), (a, b) => a + b);
    expect(p.status).toBe('pending');
    expect(combinarConsultas(ok(1), ok(2), (a, b) => a + b).data).toBe(3);
  });

  it('una tienda null (sin tienda) es dato válido, no pendiente', () => {
    const r = combinarConsultas(ok(5), ok<number | null>(null), (a, b) => a + (b ?? 0));
    expect(r.status).toBe('success');
    expect(r.data).toBe(5);
  });
});
