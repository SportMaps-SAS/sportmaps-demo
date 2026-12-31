import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({ estado: null as unknown, pedir: vi.fn(), ok: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/ficha/envioApi', async (orig) => ({
  ...(await orig<typeof import('@/lib/ficha/envioApi')>()),
  consultarEnvio: vi.fn(async () => h.estado),
  pedirEnvio: (...a: unknown[]) => h.pedir(...a),
}));
vi.mock('sonner', () => ({ toast: { success: (...a: unknown[]) => h.ok(...a), error: (...a: unknown[]) => h.error(...a) } }));

import { BotonRecibirFicha } from './BotonRecibirFicha';

function pintar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><BotonRecibirFicha subjectType="child" subjectId="c1" schoolId="s1" periodoId="p1" /></QueryClientProvider>);
}

beforeEach(() => {
  h.estado = { aplica: true, puede_recibir: true, motivo: null };
  h.pedir.mockReset().mockResolvedValue({ enviado: true, canal: 'correo', destino: 'm***@correo.com', vence_el: '2027-01-06T00:00:00Z', vigencia_dias: 7 });
  h.ok.mockReset(); h.error.mockReset();
});

describe('BotonRecibirFicha', () => {
  it('al día: pide el envío con el periodo y confirma con el correo enmascarado', async () => {
    pintar();
    await userEvent.click(await screen.findByRole('button', { name: /recibir la ficha/i }));
    await waitFor(() => expect(h.pedir).toHaveBeenCalledWith('child', 'c1', 's1', 'p1'));
    expect(await screen.findByRole('status')).toHaveTextContent('m***@correo.com');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('en mora: no hay botón, se explica por qué', async () => {
    h.estado = { aplica: true, puede_recibir: false, motivo: 'cobros_vencidos', cobros_vencidos: 2 };
    pintar();
    expect(await screen.findByRole('note')).toHaveTextContent(/al día con los pagos/);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('personal del club (no aplica) → no pinta nada', async () => {
    h.estado = { aplica: false, puede_recibir: true, motivo: null };
    const { container } = pintar();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('si el BFF rechaza el envío avisa y deja reintentar', async () => {
    h.pedir.mockRejectedValue(new Error('red'));
    pintar();
    await userEvent.click(await screen.findByRole('button', { name: /recibir la ficha/i }));
    await waitFor(() => expect(h.error).toHaveBeenCalled());
    expect(screen.getByRole('button')).not.toBeDisabled();
  });
});
