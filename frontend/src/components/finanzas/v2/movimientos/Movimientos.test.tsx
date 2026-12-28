import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

const rpc = vi.fn();
const canManage = vi.fn(() => true);

vi.mock('@/integrations/supabase/client', () => {
  const lectura = () => {
    const q: Record<string, unknown> = {};
    const fin = () => Promise.resolve({ data: [], error: null });
    for (const k of ['select', 'eq', 'or', 'order']) q[k] = () => q;
    q.in = fin;
    q.then = (res: (v: unknown) => unknown) => fin().then(res);
    return q;
  };
  return {
    supabase: {
      rpc: (...a: unknown[]) => rpc(...a),
      from: () => lectura(),
      storage: { from: () => ({ createSignedUrl: vi.fn() }) },
    },
  };
});
vi.mock('@/hooks/useSchoolContext', () => ({ useSchoolContext: () => ({ schoolId: 'esc-1', activeBranchId: null }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-1' } }) }));
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ hasAddon: () => true, isLoading: false }) }));
vi.mock('@/hooks/useCanManageFinances', () => ({ useCanManageFinances: () => canManage() }));
vi.mock('@/lib/accounting/income', () => ({
  fetchStoreIncome: vi.fn(async () => ({ kind: 'ok', hasStore: false, total: 0, buckets: {} })),
  fetchStoreIncomeLines: vi.fn(async () => []),
}));

import { MovimientosTab } from './MovimientosTab';

const gasto = {
  direction: 'expense', id: 'g1', school_id: 'esc-1', branch_id: null, concept: 'Arriendo diciembre', category_id: null,
  amount: 1500000, movement_date: '2026-12-02', source: 'expense', status: 'paid',
};
const cobro = {
  direction: 'income', id: 'p1', school_id: 'esc-1', branch_id: null, concept: 'Mensualidad Ana', category_id: null,
  amount: 90000, movement_date: '2026-12-03', source: 'payment', status: 'paid', payment_category: 'mensualidad',
};
const totalesSrv = [
  { direction: 'income', total: 90000, n: 1, undated_total: 0, undated_n: 0 },
  { direction: 'expense', total: 1500000, n: 1, undated_total: 0, undated_n: 0 },
];

function servidor(libro: unknown[] | Error, totales: unknown[] | Error = totalesSrv) {
  rpc.mockImplementation(async (nombre: string) => {
    if (nombre === 'finance_ledger_page') return libro instanceof Error ? { data: null, error: libro } : { data: libro, error: null };
    if (nombre === 'finance_ledger_totals') return totales instanceof Error ? { data: null, error: totales } : { data: totales, error: null };
    if (nombre === 'void_expense') return { data: null, error: null };
    return { data: null, error: null };
  });
}

function pantalla(ancho: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: ancho });
  window.matchMedia = ((q: string) => ({
    matches: ancho < 768 && q.includes('max-width: 767px'),
    media: q, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

function montar(ui: ReactNode = <MovimientosTab />) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/dinero?mes=2026-12']}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => { rpc.mockReset(); canManage.mockReturnValue(true); pantalla(1024); });
afterEach(() => { delete (window as { matchMedia?: unknown }).matchMedia; });

describe('Movimientos', () => {
  it('cargando: esqueletos y ningún monto', () => {
    rpc.mockImplementation(() => new Promise(() => {}));
    montar();
    expect(screen.getAllByTestId('movimientos-esqueleto').length).toBeGreaterThan(0);
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  it('error de red: dice que no se pudo cargar, ofrece Reintentar y no inventa ceros', async () => {
    servidor(new Error('boom'), new Error('boom'));
    montar();
    await waitFor(() => expect(screen.getAllByText(/No se pudo cargar/).length).toBeGreaterThan(0));
    expect(screen.getAllByRole('button', { name: 'Reintentar' }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/\$\s?0\b/)).toBeNull();
    expect(screen.queryByTestId('movimientos-ingresos')).toBeNull();
    expect(screen.queryByText(/Aún no hay movimientos/)).toBeNull();
  });

  it('Reintentar vuelve a pedir los datos', async () => {
    servidor(new Error('boom'), new Error('boom'));
    montar();
    await screen.findAllByRole('button', { name: 'Reintentar' });
    const antes = rpc.mock.calls.length;
    servidor([gasto, cobro]);
    for (const b of screen.getAllByRole('button', { name: 'Reintentar' })) fireEvent.click(b);
    await waitFor(() => expect(rpc.mock.calls.length).toBeGreaterThan(antes));
    expect(await screen.findByText('Arriendo diciembre')).toBeInTheDocument();
  });

  it('vacío: frase concreta del mes', async () => {
    servidor([], []);
    montar();
    expect(await screen.findByText(/Aún no hay movimientos en diciembre de 2026/)).toBeInTheDocument();
  });

  it('con datos (md+): tabla y totales del servidor', async () => {
    servidor([gasto, cobro]);
    montar();
    expect(await screen.findByRole('table', { name: 'Movimientos' })).toBeInTheDocument();
    expect(screen.getByText('Mensualidad Ana')).toBeInTheDocument();
    expect(screen.getByTestId('movimientos-ingresos').textContent).toMatch(/90\.000/);
    expect(screen.getByTestId('movimientos-gastos').textContent).toMatch(/1\.500\.000/);
    expect(screen.getByTestId('movimientos-resultado').textContent).toMatch(/1\.410\.000/);
  });

  it('bajo md: tarjetas, sin tabla', async () => {
    pantalla(390);
    servidor([gasto, cobro]);
    montar();
    const lista = await screen.findByRole('list', { name: 'Movimientos' });
    expect(within(lista).getAllByTestId('movimiento-tarjeta')).toHaveLength(2);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('sin permiso de administrar: no hay Registrar gasto ni Anular', async () => {
    canManage.mockReturnValue(false);
    servidor([gasto]);
    montar();
    await screen.findByText('Arriendo diciembre');
    expect(screen.queryByRole('button', { name: /Registrar gasto/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Anular gasto/ })).toBeNull();
  });

  it('anular pide motivo de al menos 10 caracteres, repite el monto y no ofrece Deshacer', async () => {
    servidor([gasto]);
    montar();
    fireEvent.click(await screen.findByRole('button', { name: 'Anular gasto Arriendo diciembre' }));
    const confirmar = await screen.findByRole('button', { name: /Anular gasto de .*1\.500\.000/ });
    expect(confirmar).toBeDisabled();
    expect(screen.queryByText(/Deshacer/)).toBeNull();

    fireEvent.change(screen.getByLabelText(/Motivo/), { target: { value: 'corto' } });
    expect(confirmar).toBeDisabled();
    expect(screen.getByText(/5\/10/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Motivo/), { target: { value: '  Se registró dos veces  ' } });
    expect(confirmar).toBeEnabled();
    fireEvent.click(confirmar);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('void_expense', { p_expense_id: 'g1', p_reason: 'Se registró dos veces' }));
  });
});
