import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = { user: { id: 'u1' } as any, profile: { date_of_birth: '1990-01-01' } as any, signOut: vi.fn() };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
const pend = { pendientes: ['terms', 'privacy'] as string[], refrescar: vi.fn().mockResolvedValue(undefined) };
vi.mock('@/hooks/useLegalAcceptanceStatus', () => ({
  useLegalAcceptanceStatus: () => ({ pendientes: pend.pendientes, loading: false, error: false, refrescar: pend.refrescar }),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } },
}));
vi.mock('@/lib/api-config', () => ({ API_URL: 'http://bff' }));

import { ReaceptacionLegalGate } from './ReaceptacionLegalGate';

const montar = (ruta = '/dashboard') =>
  render(
    <MemoryRouter initialEntries={[ruta]}>
      <ReaceptacionLegalGate />
    </MemoryRouter>,
  );

describe('ReaceptacionLegalGate', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('VITE_LEGAL_REACCEPT_ENABLED', 'true');
    auth.profile = { date_of_birth: '1990-01-01' } as any;
    pend.pendientes = ['terms', 'privacy'];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200 }));
  });

  it('con el flag apagado no muestra nada', () => {
    vi.stubEnv('VITE_LEGAL_REACCEPT_ENABLED', '');
    montar();
    expect(screen.queryByTestId('reaceptacion-legal')).toBeNull();
  });
  it('no se muestra en las páginas legales', () => {
    montar('/terminos-y-condiciones');
    expect(screen.queryByTestId('reaceptacion-legal')).toBeNull();
  });
  it('no se muestra a un menor de edad', () => {
    auth.profile = { date_of_birth: '2015-05-05' } as any;
    montar();
    expect(screen.queryByTestId('reaceptacion-legal')).toBeNull();
  });
  it('el botón espera a que se marquen todas las casillas y envía el POST con versiones vigentes', async () => {
    montar();
    const boton = screen.getByRole('button', { name: /aceptar y continuar/i });
    expect(boton).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Acepto Términos/i));
    expect(boton).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Acepto Política/i));
    expect(boton).toBeEnabled();
    fireEvent.click(boton);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const [url, init] = (fetch as any).mock.calls[0];
    expect(url).toBe('http://bff/api/legal/acceptances');
    const body = JSON.parse(init.body);
    expect(body.channel).toBe('reaccept_login');
    expect(body.documents).toEqual(['terms', 'privacy']);
    expect(init.headers.Authorization).toBe('Bearer tok');
    await waitFor(() => expect(pend.refrescar).toHaveBeenCalled());
  });
  it('si el BFF falla muestra el error y no cierra', async () => {
    (fetch as any).mockResolvedValue({ ok: false, status: 500 });
    montar();
    fireEvent.click(screen.getByLabelText(/Acepto Términos/i));
    fireEvent.click(screen.getByLabelText(/Acepto Política/i));
    fireEvent.click(screen.getByRole('button', { name: /aceptar y continuar/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/No pudimos guardar/);
  });
});
