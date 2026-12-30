import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { EstadoScouting } from '@/lib/scouting/scoutingApi';

const h = vi.hoisted(() => ({
  estado: null as unknown, crear: vi.fn(), revocar: vi.fn(), previa: vi.fn(), aperturas: vi.fn(), ok: vi.fn(), error: vi.fn(),
}));
vi.mock('@/lib/scouting/scoutingApi', async (orig) => ({
  ...(await orig<typeof import('@/lib/scouting/scoutingApi')>()),
  scoutingApi: {
    estado: vi.fn(async () => h.estado),
    crearEnlace: (...a: unknown[]) => h.crear(...a),
    revocar: (...a: unknown[]) => h.revocar(...a),
    vistaPrevia: (...a: unknown[]) => h.previa(...a),
    aperturas: (...a: unknown[]) => h.aperturas(...a),
  },
}));
vi.mock('sonner', () => ({ toast: { success: (...a: unknown[]) => h.ok(...a), error: (...a: unknown[]) => h.error(...a) } }));

import { CompartirConOjeador } from './CompartirConOjeador';

const base: EstadoScouting = {
  habilitado: true, puede: true, motivo: null, evaluacion_id: 'e1', edad_minima: 12, perfil: null, contacto: null, enlaces: [],
};
const futuro = new Date(Date.now() + 10 * 864e5).toISOString();

function pintar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><CompartirConOjeador subjectType="child" subjectId="c1" /></QueryClientProvider>);
}

beforeEach(() => {
  h.estado = base;
  h.crear.mockReset().mockResolvedValue({ id: 'n1', url: 'https://app.sportmaps.co/scouting/abc', token: 'abc', expira_en: futuro });
  h.revocar.mockReset().mockResolvedValue({ ok: true });
  h.previa.mockReset().mockResolvedValue({ snapshot: { deportista: { nombre: 'Mateo Herrera' } }, snapshot_sha256: 'a'.repeat(64), texto_sha256: 'b'.repeat(64), policy_version: 'v1' });
  h.aperturas.mockReset().mockResolvedValue({ aperturas: [{ accion: 'abrio', visitante_nombre: 'Luis Gómez', visitante_organizacion: 'Club X', created_at: '2026-12-29T15:00:00Z' }] });
  h.ok.mockReset(); h.error.mockReset();
});

describe('CompartirConOjeador', () => {
  it('módulo apagado para la escuela: no pinta nada', async () => {
    h.estado = { ...base, habilitado: false };
    const { container } = pintar();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('si no puede, explica el motivo en claro y no ofrece crear', async () => {
    h.estado = { ...base, puede: false, motivo: 'edad_minima' };
    pintar();
    await userEvent.click(await screen.findByRole('button', { name: /compartir con un ojeador/i }));
    expect(await screen.findByRole('note')).toHaveTextContent(/edad mínima/);
    expect(screen.queryByRole('button', { name: /crear enlace/i })).toBeNull();
  });

  const abrirYRevisar = async () => {
    await userEvent.click(await screen.findByRole('button', { name: /compartir con un ojeador/i }));
    await userEvent.click(screen.getByRole('button', { name: /ver lo que verá el ojeador/i }));
    expect(await screen.findByText('Mateo Herrera')).toBeInTheDocument();
  };

  it('Crear exige vista previa y la casilla de autorización', async () => {
    pintar();
    await userEvent.click(await screen.findByRole('button', { name: /compartir con un ojeador/i }));
    expect(screen.getByRole('button', { name: /crear enlace/i })).toBeDisabled();
    expect(screen.getByLabelText(/autorizo compartir/i)).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /ver lo que verá el ojeador/i }));
    await screen.findByText('Mateo Herrera');
    expect(screen.getByRole('button', { name: /crear enlace/i })).toBeDisabled();
    await userEvent.click(screen.getByLabelText(/autorizo compartir/i));
    expect(screen.getByRole('button', { name: /crear enlace/i })).toBeEnabled();
    expect(h.previa).toHaveBeenCalledWith('child', 'c1', ['progreso', 'posicion', 'fisico', 'contacto']);
  });

  it('crea el enlace con secciones, 30 días, etiqueta y las huellas; muestra la URL una vez', async () => {
    pintar();
    await userEvent.click(await screen.findByRole('button', { name: /compartir con un ojeador/i }));
    await userEvent.click(screen.getByLabelText(/^video/i));
    await userEvent.type(screen.getByLabelText(/para quién es/i), 'Club X');
    await userEvent.click(screen.getByRole('button', { name: /ver lo que verá el ojeador/i }));
    await screen.findByText('Mateo Herrera');
    await userEvent.click(screen.getByLabelText(/autorizo compartir/i));
    await userEvent.click(screen.getByRole('button', { name: /crear enlace/i }));
    await waitFor(() => expect(h.crear).toHaveBeenCalledWith('child', 'c1', {
      secciones: ['progreso', 'posicion', 'fisico', 'contacto', 'video'], dias: 30, etiqueta: 'Club X',
      acepto: true, texto_sha256: 'b'.repeat(64), snapshot_sha256: 'a'.repeat(64),
    }));
    expect(await screen.findByDisplayValue('https://app.sportmaps.co/scouting/abc')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /entendido/i }));
    expect(screen.queryByDisplayValue('https://app.sportmaps.co/scouting/abc')).toBeNull();
  });

  it('cambiar secciones invalida la vista previa y la autorización', async () => {
    pintar();
    await abrirYRevisar();
    await userEvent.click(screen.getByLabelText(/autorizo compartir/i));
    await userEvent.click(screen.getByLabelText(/^video/i));
    expect(screen.queryByText('Mateo Herrera')).toBeNull();
    expect(screen.getByRole('button', { name: /crear enlace/i })).toBeDisabled();
    expect(screen.getByLabelText(/autorizo compartir/i)).not.toBeChecked();
  });

  it('409 vista_previa_desactualizada: avisa y recarga la vista previa', async () => {
    const { BFFError } = await import('@/lib/api/bffClient');
    h.crear.mockRejectedValue(new BFFError(409, 'x', { error: 'vista_previa_desactualizada' }));
    pintar();
    await abrirYRevisar();
    await userEvent.click(screen.getByLabelText(/autorizo compartir/i));
    await userEvent.click(screen.getByRole('button', { name: /crear enlace/i }));
    await waitFor(() => expect(h.error).toHaveBeenCalledWith('La ficha cambió mientras la revisabas, revisa de nuevo.'));
    await waitFor(() => expect(h.previa).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText(/autorizo compartir/i)).not.toBeChecked();
  });

  it('error 429 muestra el mensaje de demasiados enlaces', async () => {
    const { BFFError } = await import('@/lib/api/bffClient');
    h.crear.mockRejectedValue(new BFFError(429, 'x', { error: 'demasiados_enlaces' }));
    pintar();
    await abrirYRevisar();
    await userEvent.click(screen.getByLabelText(/autorizo compartir/i));
    await userEvent.click(screen.getByRole('button', { name: /crear enlace/i }));
    await waitFor(() => expect(h.error).toHaveBeenCalledWith(expect.stringMatching(/Revoca alguno/)));
  });

  it('el aviso no promete verificar la identidad del visitante', async () => {
    pintar();
    await userEvent.click(await screen.findByRole('button', { name: /compartir con un ojeador/i }));
    expect(screen.getByText(/no verificamos su identidad/i)).toBeInTheDocument();
  });

  it('lista enlaces con estado y aperturas; revocar pide confirmación; ver quién abrió', async () => {
    h.estado = { ...base, enlaces: [
      { id: 'a', etiqueta: 'Club X', secciones: ['progreso'], created_at: '2026-12-01T00:00:00Z', expira_en: futuro, revocado_en: null, aperturas: 2, ultima_apertura: '2026-12-29T15:00:00Z' },
      { id: 'b', etiqueta: null, secciones: ['progreso'], created_at: '2026-10-01T00:00:00Z', expira_en: '2026-11-01T00:00:00Z', revocado_en: null, aperturas: 0, ultima_apertura: null },
      { id: 'c', etiqueta: 'Otro', secciones: ['progreso'], created_at: '2026-12-01T00:00:00Z', expira_en: futuro, revocado_en: '2026-12-10T00:00:00Z', aperturas: 1, ultima_apertura: null },
    ] };
    pintar();
    await userEvent.click(await screen.findByRole('button', { name: /compartir con un ojeador/i }));
    const lista = await screen.findByRole('region', { name: /enlaces creados/i });
    expect(within(lista).getByText('Vigente')).toBeInTheDocument();
    expect(within(lista).getByText('Vencido')).toBeInTheDocument();
    expect(within(lista).getByText('Revocado')).toBeInTheDocument();
    expect(within(lista).getAllByRole('button', { name: 'Revocar' })).toHaveLength(1);

    await userEvent.click(within(lista).getAllByRole('button', { name: /ver quién abrió/i })[0]);
    expect(await screen.findByText(/Luis Gómez/)).toBeInTheDocument();
    expect(screen.getByText(/Club X\)/)).toBeInTheDocument();

    await userEvent.click(within(lista).getByRole('button', { name: 'Revocar' }));
    expect(h.revocar).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: /sí, revocar/i }));
    await waitFor(() => expect(h.revocar).toHaveBeenCalledWith('a'));
  });
});
