import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const h = vi.hoisted(() => ({ entrar: vi.fn() }));
vi.mock('@/lib/scouting/scoutingApi', async (orig) => ({
  ...(await orig<typeof import('@/lib/scouting/scoutingApi')>()),
  scoutingPublicoApi: { entrar: (...a: unknown[]) => h.entrar(...a) },
}));

import ScoutingPublico from './ScoutingPublico';

const pintar = () => render(
  <MemoryRouter initialEntries={['/scouting/tok123']}>
    <Routes><Route path="/scouting/:token" element={<ScoutingPublico />} /></Routes>
  </MemoryRouter>);

const respuesta = {
  snapshot: {
    version: 1, generado_en: '2026-12-30T12:00:00Z', secciones: ['progreso'],
    club: { nombre: 'Club Demo', logo_url: null, color_primario: '#000', color_secundario: '#fff' },
    deportista: { nombre: 'Mateo Herrera', edad: 9, nacimiento: { mes: 3, anio: 2017 } },
    progreso: {
      media_oculta: true, media: { valor: 71, banda: 'Logrado' },
      atributos: [{ attr_key: 'pase', nombre: 'Pase', peso: 1, puntaje: 82, banda: 'Destacado' }],
    },
  },
  club: { nombre: 'Club Demo', logo_url: null },
  expira_en: '2027-01-30T00:00:00Z',
  pdf_url: 'https://bff.test/api/v1/public/scouting/tok123/pdf?nombre=Luis%20G%C3%B3mez',
};

beforeEach(() => { h.entrar.mockReset(); document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove()); });

describe('ScoutingPublico', () => {
  it('pone noindex y exige aceptar las condiciones', async () => {
    pintar();
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex,nofollow');
    await userEvent.type(screen.getByLabelText('Tu nombre'), 'Luis Gómez');
    await userEvent.type(screen.getByLabelText('Organización'), 'Club X');
    const boton = screen.getByRole('button', { name: /ver la ficha/i });
    expect(boton).toBeDisabled();
    await userEvent.click(screen.getByLabelText(/acepto las condiciones/i));
    expect(boton).toBeEnabled();
  });

  it('entra, muestra la ficha sin números para menores de 10 y el PDF lleva ?nombre=', async () => {
    h.entrar.mockResolvedValue(respuesta);
    pintar();
    await userEvent.type(screen.getByLabelText('Tu nombre'), 'Luis Gómez');
    await userEvent.type(screen.getByLabelText('Organización'), 'Club X');
    await userEvent.click(screen.getByLabelText(/acepto las condiciones/i));
    await userEvent.click(screen.getByRole('button', { name: /ver la ficha/i }));
    expect(await screen.findByText('Mateo Herrera')).toBeInTheDocument();
    expect(h.entrar).toHaveBeenCalledWith('tok123', { nombre: 'Luis Gómez', organizacion: 'Club X' });
    expect(screen.queryByText('82')).toBeNull();
    expect(screen.queryByText('71')).toBeNull();
    expect(screen.getByText(/no lo contactes directamente/i)).toBeInTheDocument();
    expect(screen.getByText('Destacado')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /descargar pdf/i })).toHaveAttribute('href', 'https://bff.test/api/v1/public/scouting/tok123/pdf?nombre=Luis%20G%C3%B3mez');
  });

  it('cualquier error muestra un único mensaje', async () => {
    h.entrar.mockRejectedValue(new Error('404'));
    pintar();
    await userEvent.type(screen.getByLabelText('Tu nombre'), 'Luis');
    await userEvent.type(screen.getByLabelText('Organización'), 'Club X');
    await userEvent.click(screen.getByLabelText(/acepto las condiciones/i));
    await userEvent.click(screen.getByRole('button', { name: /ver la ficha/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Este enlace no existe o ya no está disponible.'));
  });
});
