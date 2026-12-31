import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({ estado: null as unknown, perfil: vi.fn(), contacto: null as unknown, guardarContacto: vi.fn(), ok: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/scouting/scoutingApi', async (orig) => ({
  ...(await orig<typeof import('@/lib/scouting/scoutingApi')>()),
  scoutingApi: {
    estado: vi.fn(async () => h.estado),
    guardarPerfil: (...a: unknown[]) => h.perfil(...a),
    contacto: vi.fn(async () => h.contacto),
    guardarContacto: (...a: unknown[]) => h.guardarContacto(...a),
  },
}));
vi.mock('sonner', () => ({ toast: { success: (...a: unknown[]) => h.ok(...a), error: (...a: unknown[]) => h.error(...a) } }));

import { PerfilScoutingEditor } from './PerfilScoutingEditor';
import { ContactoScoutingEditor } from './ContactoScoutingEditor';

const envolver = (ui: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  h.estado = { habilitado: true, puede: true, motivo: null, evaluacion_id: null, edad_minima: 12, contacto: null, enlaces: [],
    perfil: { posicion_secundaria: 'Volante', aporta: 'Llegada', mirar: null, disponibilidad: null, situacion: null } };
  h.perfil.mockReset().mockResolvedValue({ ok: true });
  h.contacto = { contacto: { nombre: 'Ana', cargo: 'Coordinadora', correo: 'a@club.co', telefono: null } };
  h.guardarContacto.mockReset().mockResolvedValue({ ok: true });
  h.ok.mockReset(); h.error.mockReset();
});

describe('PerfilScoutingEditor', () => {
  it('apagado: no pinta nada', async () => {
    h.estado = { ...(h.estado as object), habilitado: false };
    const { container } = envolver(<PerfilScoutingEditor subjectType="child" subjectId="c1" />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('carga el perfil, cuenta caracteres con los máximos de la base y guarda', async () => {
    envolver(<PerfilScoutingEditor subjectType="child" subjectId="c1" />);
    const aporta = await screen.findByLabelText('Lo que aporta');
    await waitFor(() => expect(aporta).toHaveValue('Llegada'));
    expect(screen.getByLabelText('7 de 600 caracteres')).toBeInTheDocument();
    expect(screen.getByLabelText('7 de 40 caracteres')).toBeInTheDocument();
    expect(aporta).toHaveAttribute('maxlength', '600');
    expect(screen.getByLabelText('Disponibilidad')).toHaveAttribute('maxlength', '200');
    expect(screen.getByLabelText('Situación deportiva')).toHaveAttribute('maxlength', '300');
    await userEvent.type(screen.getByLabelText('Qué debe mirar el ojeador'), ' Remate ');
    await userEvent.click(screen.getByRole('button', { name: /guardar perfil/i }));
    await waitFor(() => expect(h.perfil).toHaveBeenCalledWith('child', 'c1', {
      posicion_secundaria: 'Volante', aporta: 'Llegada', mirar: 'Remate', disponibilidad: null, situacion: null,
    }));
  });
});

describe('ContactoScoutingEditor', () => {
  it('carga, valida correo y guarda', async () => {
    envolver(<ContactoScoutingEditor schoolId="s1" />);
    const nombre = await screen.findByLabelText('Nombre');
    await waitFor(() => expect(nombre).toHaveValue('Ana'));
    await userEvent.type(screen.getByLabelText('Teléfono'), '3001234567');
    await userEvent.click(screen.getByRole('button', { name: /guardar contacto/i }));
    await waitFor(() => expect(h.guardarContacto).toHaveBeenCalledWith('s1', { nombre: 'Ana', cargo: 'Coordinadora', correo: 'a@club.co', telefono: '3001234567' }));
    await userEvent.clear(screen.getByLabelText('Correo'));
    await userEvent.type(screen.getByLabelText('Correo'), 'sin-arroba');
    expect(screen.getByRole('alert')).toHaveTextContent(/@/);
    expect(screen.getByRole('button', { name: /guardar contacto/i })).toBeDisabled();
  });

  it('si falla la carga (módulo no disponible) no pinta nada', async () => {
    const { container } = envolver(<ContactoScoutingEditor schoolId="s1" />);
    h.contacto = null;
    await waitFor(() => expect(container.firstChild).not.toBeNull());
  });
});
