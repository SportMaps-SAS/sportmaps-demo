/**
 * Hoja «Aprobar cobro» (cola Por aprobar), incidente Monster 2026-11-18:
 *  - muestra destacado lo que la familia corrigió por WhatsApp y si el teléfono
 *    tiene varias cuentas;
 *  - ofrece «Este comprobante es de otro cobro» y mueve con la RPC;
 *  - con un comprobante MENOR y «verifiqué que está completo», manda el valor
 *    confirmado (si no, la base lo deja como abono).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const st = vi.hoisted(() => ({ approve: vi.fn(), toast: vi.fn(), cargar: vi.fn(), mover: vi.fn() }));

vi.mock('@/lib/approvePayment', () => ({
  approvePayment: (...a: unknown[]) => st.approve(...a),
  notifyGroupApproved: vi.fn(),
}));
vi.mock('@/lib/payments/moverComprobante', async (orig) => ({
  ...(await orig<typeof import('@/lib/payments/moverComprobante')>()),
  cargarCandidatos: (...a: unknown[]) => st.cargar(...a),
  cargarCandidatosConEstado: async (...a: unknown[]) => {
    const d = await st.cargar(...a);
    return d ? { estado: 'ok', datos: d } : { estado: 'error' };
  },
  moverComprobante: (...a: unknown[]) => st.mover(...a),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'admin-1' } }) }));
vi.mock('@/hooks/useSchoolContext', () => ({ useSchoolContext: () => ({ schoolId: 'esc-1', schoolName: 'Monster' }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: st.toast }) }));
vi.mock('@/lib/normalizeReceiptUrl', () => ({ getSignedReceiptUrl: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = {
    select: () => q, eq: () => q,
    maybeSingle: () => Promise.resolve({ data: { allow_installments: false, receipt_amount_editable: false }, error: null }),
  };
  return { supabase: { from: () => q } };
});

const { ApprovePaymentMethodSheet, RAZON_PAGO_COMPLETO_CONFIRMADO } = await import('./ApprovePaymentMethodSheet');

const TORNEO = {
  id: 'pay-torneo', amount: 85000, amount_paid: 0, concept: 'Torneo Copa', athlete_name: 'María Paula',
  receipt_url: 'u/1.jpg', ocr_amount: 205000, status: 'awaiting_approval',
};
const CLINICA = { ...TORNEO, id: 'pay-clinica', amount: 300000, concept: 'Clínica', ocr_amount: 150000 };

const FAMILIA = {
  telefono: '3001112233', cuentas: 2, varias_identidades: true,
  cobros: [
    { id: 'm', concept: 'Mensualidad noviembre', amount: 145000, saldo: 145000, status: 'overdue', due_date: '2026-11-05', persona: 'Sara Valentina', acudiente: null, de_la_familia: true },
    { id: 'u', concept: 'Uniformes de entreno', amount: 60000, saldo: 60000, status: 'pending', due_date: '2026-11-30', persona: 'Sara Valentina', acudiente: null, de_la_familia: true },
  ],
  reclamos: [{ texto: 'la familia corrige el mes o el concepto: «Sara Valentina mensualidad y camisetas»', at: null }],
};

const abrir = (payment: any, onSuccess = vi.fn()) =>
  render(<ApprovePaymentMethodSheet payment={payment} open onOpenChange={vi.fn()} onSuccess={onSuccess} />);

beforeEach(() => {
  st.approve.mockReset().mockResolvedValue({ ok: true, isAbono: false, abono: 300000, saldoPendiente: 0 });
  st.toast.mockReset();
  st.cargar.mockReset().mockResolvedValue(FAMILIA);
  st.mover.mockReset().mockResolvedValue({ ok: true, data: { ok: true, principal: 'm', destinos: ['m', 'u'] } });
});

describe('ApprovePaymentMethodSheet — comprobante de otro cobro', () => {
  it('muestra el reclamo de la familia y que el teléfono tiene 2 cuentas', async () => {
    abrir(TORNEO);
    expect(await screen.findByTestId('aprobar-reclamo')).toHaveTextContent('Sara Valentina mensualidad y camisetas');
    expect(screen.getByTestId('aprobar-cuentas')).toHaveTextContent('2 cuentas');
  });

  it('mueve el comprobante a mensualidad + uniformes de la hija con la nota', async () => {
    const onSuccess = vi.fn();
    abrir(TORNEO, onSuccess);
    fireEvent.click(await screen.findByTestId('aprobar-mover'));
    fireEvent.click(await screen.findByLabelText(/Mensualidad noviembre/));
    fireEvent.click(screen.getByLabelText(/Uniformes de entreno/));
    fireEvent.change(screen.getByLabelText(/Por qué es de otro cobro/), { target: { value: 'Es de Sara: mensualidad y uniformes' } });
    fireEvent.click(screen.getByRole('button', { name: /Mover comprobante a 2 cobros/ }));
    await waitFor(() => expect(st.mover).toHaveBeenCalledWith({
      origenId: 'pay-torneo', destinos: ['m', 'u'], nota: 'Es de Sara: mensualidad y uniformes', montoConfirmado: null,
    }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(st.approve).not.toHaveBeenCalled();
  });
});

describe('ApprovePaymentMethodSheet — comprobante menor que el cobro', () => {
  it('«verifiqué que está completo» confirma el pago completo SIN falsear el valor del comprobante (I3)', async () => {
    st.cargar.mockResolvedValue({ ...FAMILIA, cuentas: 1, varias_identidades: false, reclamos: [] });
    abrir(CLINICA);
    fireEvent.click(await screen.findByLabelText(/verifiqué que el pago de/i));
    const boton = await screen.findByRole('button', { name: /^Aprobar/ });
    await waitFor(() => expect(boton).toBeEnabled());
    fireEvent.click(boton);
    await waitFor(() => expect(st.approve).toHaveBeenCalledTimes(1));
    expect(st.approve.mock.calls[0][1]).toMatchObject({
      confirmaPagoCompleto: true, motivoPagoCompleto: RAZON_PAGO_COMPLETO_CONFIRMADO,
    });
    expect(st.approve.mock.calls[0][1].confirmedAmount).toBeUndefined();
  });
});
