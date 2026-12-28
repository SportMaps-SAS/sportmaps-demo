import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import type { Empleado, Liquidacion } from './nominaModel';

const estado = vi.hoisted(() => ({ hook: {} as Record<string, unknown> }));
vi.mock('./useNomina', () => ({ useNomina: () => estado.hook }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/lib/dateUtils', async (orig) => ({ ...(await orig<typeof import('@/lib/dateUtils')>()), todayColombia: () => '2026-12-04' }));

import { NominaTab } from './NominaTab';

const q = (o: Record<string, unknown>) => ({ status: 'success', data: undefined, error: null, refetch: vi.fn(), isFetching: false, ...o });
const mut = () => ({ mutate: vi.fn(), isPending: false });
const emp: Empleado = {
  id: 'e1', full_name: 'Ana Pérez', document_id: '1020304050', contract_type: 'indefinido', base_salary: 1500000,
  transport_aid_eligible: true, arl_class: 1, eps: null, afp: null, active: true,
};
const run: Liquidacion = {
  id: 'r1', period_year: 2026, period_month: 11, status: 'draft', employee_count: 1,
  total_gross: 1500000, total_deductions: 60000, total_net: 1440000, total_employer: 350000, total_provisions: 200000,
};
const armar = (over: Record<string, unknown> = {}, canManage = true) => {
  estado.hook = {
    schoolId: 'sch', canManage,
    empleados: q({ data: [emp] }), liquidaciones: q({ data: [run] }), items: q({ data: [] }), configAnios: q({ data: [2026] }),
    guardarEmpleado: mut(), calcular: mut(), pagar: mut(),
    inactivarEmpleado: vi.fn().mockResolvedValue(undefined), reactivarEmpleado: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
};

beforeEach(() => {
  vi.mocked(toast).mockClear();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  window.matchMedia = ((qq: string) => ({ matches: qq.includes('max-width: 767px'), media: qq, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
});
afterEach(() => { delete (window as { matchMedia?: unknown }).matchMedia; });

describe('NominaTab', () => {
  it('liquidaciones con error: mensaje con Reintentar, nunca montos', () => {
    armar({ liquidaciones: q({ status: 'error', error: new Error('red') }) });
    render(<NominaTab />);
    expect(screen.getByText(/No se pudo cargar las liquidaciones/)).toBeInTheDocument();
    expect(screen.queryByTestId('liquidacion-tarjeta')).toBeNull();
  });

  it('móvil: período como tarjeta con neto y costo caja', () => {
    armar();
    render(<NominaTab />);
    const t = screen.getByTestId('liquidacion-tarjeta');
    expect(t).toHaveTextContent('Nov 2026');
    expect(t).toHaveTextContent('1.440.000');
    expect(t).toHaveTextContent('1.850.000');
  });

  it('avisa en diciembre si falta la config del año siguiente (solo a quien administra)', () => {
    armar();
    render(<NominaTab />);
    expect(screen.getByText('Faltan los parámetros de nómina de 2027')).toBeInTheDocument();
  });

  it('inactivar empleado se aplica al instante, lo oculta y Deshacer lo reactiva', async () => {
    armar();
    render(<NominaTab />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Empleados' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Empleados' }));
    fireEvent.click(screen.getByRole('button', { name: 'Inactivar a Ana Pérez' }));
    const h = estado.hook as { inactivarEmpleado: ReturnType<typeof vi.fn>; reactivarEmpleado: ReturnType<typeof vi.fn> };
    expect(h.inactivarEmpleado).toHaveBeenCalledWith('e1');
    expect(screen.queryByText('Ana Pérez')).toBeNull();
    // El aviso con Deshacer sale cuando la inactivación se confirma.
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('Ana Pérez'), expect.objectContaining({ action: expect.objectContaining({ label: 'Deshacer' }) })));
    const { action } = vi.mocked(toast).mock.calls[0][1] as unknown as { action: { onClick: () => void } };
    action.onClick();
    expect(h.reactivarEmpleado).toHaveBeenCalledWith('e1');
    expect(await screen.findByText('Ana Pérez')).toBeInTheDocument();
  });

  it('solo lectura: sin Calcular, Pagar ni acciones de empleado', () => {
    armar({}, false);
    render(<NominaTab />);
    expect(screen.queryByRole('button', { name: /Calcular nómina/ })).toBeNull();
    expect(screen.queryByText(/Faltan los parámetros/)).toBeNull();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Empleados' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Empleados' }));
    expect(screen.queryByRole('button', { name: /Inactivar/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Empleado' })).toBeNull();
  });
});
