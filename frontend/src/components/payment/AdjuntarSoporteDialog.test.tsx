import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const adjuntar = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());
vi.mock('@/lib/payments/adjuntarSoporte', async () => {
  const real = await vi.importActual<typeof import('@/lib/payments/adjuntarSoporte')>('@/lib/payments/adjuntarSoporte');
  return { ...real, adjuntarSoporte: adjuntar };
});
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/components/common/FileUpload', () => ({
  FileUpload: ({ onUploadComplete }: { onUploadComplete?: (u: string) => void }) => (
    <button type="button" data-testid="fake-upload" onClick={() => onUploadComplete?.('uid-1/soporte.png')}>subir</button>
  ),
}));

import { AdjuntarSoporteDialog } from './AdjuntarSoporteDialog';

const pago = (estado: 'listo' | 'cambia_metodo' | 'no' = 'listo') => ({
  id: 'p1', concept: 'Mensualidad noviembre', persona: 'Manuela Alfonso', pagado: 116375, elegibilidad: { estado } as const,
});

describe('AdjuntarSoporteDialog', () => {
  beforeEach(() => { adjuntar.mockReset(); toast.mockReset(); });

  it('el botón Adjuntar no se habilita sin archivo y NO llama a la base', () => {
    render(<AdjuntarSoporteDialog pago={pago()} open onOpenChange={() => {}} />);
    expect((screen.getByTestId('adjuntar-soporte-confirmar') as HTMLButtonElement).disabled).toBe(true);
    expect(adjuntar).not.toHaveBeenCalled();
  });

  it('con archivo adjunta, avisa y refresca', async () => {
    adjuntar.mockResolvedValue({ ok: true, receiptUrl: 'uid-1/soporte.png', valorLeido: 226625, valorPagado: 116375, aviso: null, mesCerrado: false });
    const onSuccess = vi.fn(); const onOpenChange = vi.fn();
    render(<AdjuntarSoporteDialog pago={pago()} open onOpenChange={onOpenChange} onSuccess={onSuccess} />);
    fireEvent.click(screen.getByTestId('fake-upload'));
    fireEvent.change(screen.getByLabelText(/Nota/), { target: { value: 'llegó por WhatsApp' } });
    fireEvent.click(screen.getByTestId('adjuntar-soporte-confirmar'));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(adjuntar).toHaveBeenCalledWith({ paymentId: 'p1', receiptUrl: 'uid-1/soporte.png', nota: 'llegó por WhatsApp' });
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Soporte adjuntado' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('si la lectura no cuadra, el aviso va en el mensaje de éxito', async () => {
    adjuntar.mockResolvedValue({ ok: true, receiptUrl: 'u', valorLeido: 226625, valorPagado: 116375, aviso: 'El soporte trae $226.625 y este pago es de $116.375', mesCerrado: false });
    render(<AdjuntarSoporteDialog pago={pago()} open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByTestId('fake-upload'));
    fireEvent.click(screen.getByTestId('adjuntar-soporte-confirmar'));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0][0].description).toMatch(/226\.625/);
  });

  it('un soporte repetido (23505) se explica y el diálogo sigue abierto', async () => {
    adjuntar.mockResolvedValue({ ok: false, message: 'Este soporte ya está vinculado a otro pago de la escuela.' });
    const onSuccess = vi.fn(); const onOpenChange = vi.fn();
    render(<AdjuntarSoporteDialog pago={pago()} open onOpenChange={onOpenChange} onSuccess={onSuccess} />);
    fireEvent.click(screen.getByTestId('fake-upload'));
    fireEvent.click(screen.getByTestId('adjuntar-soporte-confirmar'));
    expect((await screen.findByTestId('adjuntar-soporte-error')).textContent).toMatch(/ya está vinculado/);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('un pago en efectivo explica «Corregir método» primero y no ofrece subir', () => {
    render(<AdjuntarSoporteDialog pago={pago('cambia_metodo')} open onOpenChange={() => {}} />);
    expect(screen.getByTestId('adjuntar-soporte-efectivo').textContent).toMatch(/Corregir método/);
    expect(screen.queryByTestId('fake-upload')).toBeNull();
    expect(screen.queryByTestId('adjuntar-soporte-confirmar')).toBeNull();
  });
});
