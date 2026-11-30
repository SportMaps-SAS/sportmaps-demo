/**
 * Incidente Monster (2026-11-18/20): la escuela ACEPTÓ la aclaración con la nota
 * «no corresponde a torneo, sino a mensualidad de nov y uniformes» y eso aprobó
 * el torneo. Ahora el botón dice qué cobro aprueba, y si la nota dice que no
 * corresponde, no aprueba al primer clic: ofrece mover el comprobante.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const st = vi.hoisted(() => ({ resolve: vi.fn(), toast: vi.fn(), cargar: vi.fn() }));

vi.mock('@/lib/api/glosas', async (orig) => ({
  ...(await orig<typeof import('@/lib/api/glosas')>()),
  resolve: (...a: unknown[]) => st.resolve(...a),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: st.toast }) }));
vi.mock('@/lib/normalizeReceiptUrl', () => ({ normalizeReceiptUrl: (u: string) => u }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { storage: { from: () => ({ createSignedUrl: () => Promise.resolve({ data: null }) }) } } }));
vi.mock('@/lib/payments/moverComprobante', async (orig) => ({
  ...(await orig<typeof import('@/lib/payments/moverComprobante')>()),
  cargarCandidatos: (...a: unknown[]) => st.cargar(...a),
  cargarCandidatosConEstado: async (...a: unknown[]) => {
    const d = await st.cargar(...a);
    return d ? { estado: 'ok', datos: d } : { estado: 'error' };
  },
}));

const { GlosaConciliationDialog } = await import('./GlosaConciliationDialog');

const GLOSA: any = {
  id: 'g1', school_id: 's1', payment_id: 'pay-torneo', reason: 'MONTO_DIFIERE', reason_detail: null,
  status: 'EN_RESPUESTA', response_text: 'Es de Sara', response_files: null, resolution_note: null,
  responds_by: '2026-11-25', created_at: '2026-11-18', responded_at: null, resolved_at: null,
  payments: {
    id: 'pay-torneo', amount: 85000, concept: 'Torneo Copa', due_date: '2026-11-30', payment_date: null,
    receipt_url: 'u/1.jpg', receipt_signed_url: 'https://x/1.jpg', ocr_amount: 205000, ocr_currency: 'COP',
    ocr_date: null, ocr_bank: null, ocr_reference: null, ocr_destination: null,
    receipt_verdict: 'amarillo', receipt_verdict_reasons: null,
    child: null, parent: { full_name: 'María Paula', email: null },
  },
};

beforeEach(() => {
  st.resolve.mockReset().mockResolvedValue(undefined);
  st.toast.mockReset();
  st.cargar.mockReset().mockResolvedValue({ telefono: null, cuentas: 2, varias_identidades: true, cobros: [], reclamos: [] });
});

const abrir = () => render(<GlosaConciliationDialog glosa={GLOSA} open onOpenChange={vi.fn()} />);

describe('GlosaConciliationDialog — aprobar dice QUÉ cobro', () => {
  it('el botón nombra el concepto y la persona', () => {
    abrir();
    expect(screen.getByRole('button', { name: /Aprobar este cobro: Torneo Copa — María Paula/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Este comprobante es de otro cobro/ })).toBeInTheDocument();
  });

  it('con una nota normal aprueba al primer clic', async () => {
    abrir();
    fireEvent.change(screen.getByLabelText(/Nota de resolución/), { target: { value: 'Verificado en el extracto' } });
    fireEvent.click(screen.getByRole('button', { name: /Aprobar este cobro/ }));
    await waitFor(() => expect(st.resolve).toHaveBeenCalledWith('g1', 'ACEPTADA', 'Verificado en el extracto'));
  });

  it('nota «no corresponde…»: avisa, ofrece mover y no aprueba sin confirmar', async () => {
    abrir();
    fireEvent.change(screen.getByLabelText(/Nota de resolución/), {
      target: { value: 'Se acepta el pago pero no corresponde a torneo, sino a mensualidad de nov y uniformes de entreno' },
    });
    expect(screen.getByTestId('glosa-no-corresponde')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Aprobar este cobro/ }));
    expect(st.resolve).not.toHaveBeenCalled();
    const igual = await screen.findByRole('button', { name: /aprobar Torneo Copa de todas formas/i });
    fireEvent.click(igual);
    await waitFor(() => expect(st.resolve).toHaveBeenCalledWith('g1', 'ACEPTADA', expect.stringContaining('no corresponde')));
  });

  it('«Mover a otro cobro» abre la lista de cobros de la familia', async () => {
    abrir();
    fireEvent.change(screen.getByLabelText(/Nota de resolución/), { target: { value: 'no es del torneo' } });
    fireEvent.click(screen.getByRole('button', { name: /Mover a otro cobro/ }));
    await waitFor(() => expect(st.cargar).toHaveBeenCalledWith('pay-torneo', undefined));
    expect(await screen.findByTestId('mover-cuentas')).toHaveTextContent('2 cuentas');
  });
});
