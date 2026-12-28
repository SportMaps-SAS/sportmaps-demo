import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const leer = vi.fn();
const aplicarPropio = vi.fn();
const aplicarHermana = vi.fn();
vi.mock('@/lib/payments/aplicarSaldoAFavorApi', () => ({
  leerSaldoDisponible: (...a: unknown[]) => leer(...a),
  aplicarSaldoAFavor: (...a: unknown[]) => aplicarPropio(...a),
  aplicarSaldoDeHermana: (...a: unknown[]) => aplicarHermana(...a),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { AplicarSaldoAFavorDialog } from './AplicarSaldoAFavorDialog';

const cobro = { id: 'p1', concept: 'Uniforme', pendiente: 10_000 };
const hermanas = [{ childId: 'h1', nombre: 'Hermana Uno', disponible: 30_000 }];

beforeEach(() => {
  leer.mockReset(); aplicarPropio.mockReset(); aplicarHermana.mockReset();
});

describe('AplicarSaldoAFavorDialog · saldo de una hermana', () => {
  it('sin saldo propio parte de la hermana, topa en lo pendiente y llama a la RPC de hermana', async () => {
    leer.mockResolvedValue({ habilitado: true, saldoDisponible: 0, topeAplicable: 0 });
    aplicarHermana.mockResolvedValue({ ok: true, resultado: { montoAplicado: 10_000, saldoRestante: 0, estado: 'paid' }, hermana: 'Hermana Uno' });
    const onApplied = vi.fn();
    render(<AplicarSaldoAFavorDialog cobro={cobro} hermanas={hermanas} open onOpenChange={() => {}} onApplied={onApplied} />);
    await waitFor(() => expect(screen.getByTestId('aplicar-saldo-tope').textContent).toBe('$10.000'));
    expect(screen.getByTestId('aplicar-saldo-origen')).toBeTruthy();
    fireEvent.click(screen.getByTestId('aplicar-saldo-confirmar'));
    await waitFor(() => expect(aplicarHermana).toHaveBeenCalledWith({ paymentId: 'p1', childIdOrigen: 'h1', monto: 10_000 }));
    expect(aplicarPropio).not.toHaveBeenCalled();
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
  });

  it('con saldo propio usa la RPC de siempre y no la de hermana', async () => {
    leer.mockResolvedValue({ habilitado: true, saldoDisponible: 8_000, topeAplicable: 8_000 });
    aplicarPropio.mockResolvedValue({ ok: true, resultado: { montoAplicado: 8_000, saldoRestante: 0, estado: 'pending' } });
    render(<AplicarSaldoAFavorDialog cobro={cobro} hermanas={hermanas} open onOpenChange={() => {}} />);
    await waitFor(() => expect(screen.getByTestId('aplicar-saldo-tope').textContent).toBe('$8.000'));
    fireEvent.click(screen.getByTestId('aplicar-saldo-confirmar'));
    await waitFor(() => expect(aplicarPropio).toHaveBeenCalledWith({ paymentId: 'p1', monto: 8_000 }));
    expect(aplicarHermana).not.toHaveBeenCalled();
  });

  it('muestra el error de la base y no cierra', async () => {
    leer.mockResolvedValue({ habilitado: true, saldoDisponible: 0, topeAplicable: 0 });
    aplicarHermana.mockResolvedValue({ ok: false, message: 'Este cobro ya recibió un saldo; revisa su historial antes de repetir' });
    const onApplied = vi.fn();
    render(<AplicarSaldoAFavorDialog cobro={cobro} hermanas={hermanas} open onOpenChange={() => {}} onApplied={onApplied} />);
    await waitFor(() => screen.getByTestId('aplicar-saldo-confirmar'));
    fireEvent.click(screen.getByTestId('aplicar-saldo-confirmar'));
    await waitFor(() => expect(screen.getByTestId('aplicar-saldo-error').textContent).toContain('ya recibió un saldo'));
    expect(onApplied).not.toHaveBeenCalled();
  });

  it('sin saldo propio ni hermanas no deja aplicar', async () => {
    leer.mockResolvedValue({ habilitado: true, saldoDisponible: 0, topeAplicable: 0 });
    render(<AplicarSaldoAFavorDialog cobro={cobro} hermanas={[]} open onOpenChange={() => {}} />);
    await waitFor(() => expect(screen.getByTestId('aplicar-saldo-sin-saldo')).toBeTruthy());
    expect((screen.getByTestId('aplicar-saldo-confirmar') as HTMLButtonElement).disabled).toBe(true);
  });
});
