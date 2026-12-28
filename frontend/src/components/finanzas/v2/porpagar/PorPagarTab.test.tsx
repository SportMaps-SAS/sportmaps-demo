import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { FacturaProveedor } from './porPagarModel';

const estado = vi.hoisted(() => ({ canManage: true, hook: {} as Record<string, unknown> }));
vi.mock('./usePorPagar', () => ({ usePorPagar: () => estado.hook }));
vi.mock('@/lib/dateUtils', async (orig) => ({ ...(await orig<typeof import('@/lib/dateUtils')>()), todayColombia: () => '2026-12-04' }));

import { PorPagarTab } from './PorPagarTab';

const q = (o: Record<string, unknown>) => ({ status: 'success', data: undefined, error: null, refetch: vi.fn(), isFetching: false, ...o });
const mut = () => ({ mutate: vi.fn(), isPending: false });
const factura = (o: Partial<FacturaProveedor>): FacturaProveedor => ({
  id: 'f1', supplier_id: 's1', invoice_no: 'A-1', amount: 500000, amount_paid: 0, issue_date: '2026-11-01', due_date: '2026-11-20',
  status: 'open', category_id: null, suppliers: { name: 'Papelería Sol' }, ...o,
});
const armar = (facturas: unknown, canManage = true) => {
  estado.hook = {
    schoolId: 'sch', canManage,
    proveedores: q({ data: [{ id: 's1', name: 'Papelería Sol', nit: '900', contact_name: null, email: null, phone: null }] }),
    facturas, categorias: q({ data: [] }),
    guardarProveedor: mut(), crearFactura: mut(), editarFactura: mut(), anularFactura: mut(), pagarFactura: mut(),
  };
};

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  window.matchMedia = ((qq: string) => ({ matches: qq.includes('max-width: 767px'), media: qq, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
});
afterEach(() => { delete (window as { matchMedia?: unknown }).matchMedia; });

describe('PorPagarTab', () => {
  it('con la red caída no muestra $0 falso: error con Reintentar', () => {
    armar(q({ status: 'error', error: new Error('red') }));
    render(<PorPagarTab />);
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Reintentar' }).length).toBeGreaterThan(0);
    expect(screen.queryByText('$ 0')).toBeNull();
  });

  it('móvil: KPIs, factura vencida como tarjeta y acciones táctiles', () => {
    armar(q({ data: [factura({})] }));
    render(<PorPagarTab />);
    expect(screen.getByLabelText('Por pagar')).toHaveTextContent('500.000');
    expect(screen.getByLabelText('Vencido')).toHaveTextContent('500.000');
    expect(screen.getAllByTestId('factura-tarjeta')).toHaveLength(1);
    expect(screen.getByText('Vencida')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pagar' }).className).toContain('h-touch');
    expect(screen.getByRole('button', { name: 'Anular factura' })).toBeInTheDocument();
  });

  it('con pagos no se edita ni se anula, solo se abona', () => {
    armar(q({ data: [factura({ amount_paid: 100000, status: 'partially_paid' })] }));
    render(<PorPagarTab />);
    expect(screen.getByRole('button', { name: 'Abonar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Anular factura' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar factura' })).toBeNull();
  });

  it('sin permiso de administrar: ninguna acción de escritura (ocultas, no deshabilitadas)', () => {
    armar(q({ data: [factura({})] }), false);
    render(<PorPagarTab />);
    expect(screen.getAllByTestId('factura-tarjeta')).toHaveLength(1);
    for (const n of ['Pagar', 'Abonar', 'Anular factura', 'Editar factura', 'Proveedor', 'Factura']) {
      expect(screen.queryByRole('button', { name: n })).toBeNull();
    }
  });

  it('aviso de lista incompleta a 1000 facturas', () => {
    armar(q({ data: Array.from({ length: 1000 }, (_, i) => factura({ id: `f${i}`, status: 'paid' })) }));
    render(<PorPagarTab />);
    expect(screen.getByText('Lista incompleta')).toBeInTheDocument();
  });
});
