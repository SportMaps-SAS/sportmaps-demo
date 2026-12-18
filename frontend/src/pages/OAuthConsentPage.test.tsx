/**
 * /oauth/consent — la pantalla donde el administrador aprueba o niega que un asistente de IA lea su escuela.
 *
 * Regresión de la auditoría del conector (H-01, 2026-12-17). La pantalla se abre con un enlace que cualquiera
 * puede armar y mandar a alguien con sesión: «Cancelar» navegaba al `redirect_uri` de ese enlace sin validarlo
 * y aunque el BFF hubiera rechazado la solicitud (ejecutaba un `javascript:`). Aquí se prueba a dónde sale la
 * persona en cada caso.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('@/lib/api/bffClient', () => ({ bffClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
import { bffClient } from '@/lib/api/bffClient';
import { navegador } from '@/lib/mcp/navegar';
import type { InfoConsentimiento } from '@/lib/mcp/api';
import OAuthConsentPage from './OAuthConsentPage';

const get = vi.mocked(bffClient.get);
const post = vi.mocked(bffClient.post);
const asignar = vi.spyOn(navegador, 'asignar');

const RETORNO_CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const RETORNO_LOCAL = 'http://localhost:8765/callback';
const RETORNO_AJENO = 'https://sitio-ajeno.example/cb';
/** Si esto llega a ejecutarse, cambia el título del documento: es la señal de que el enlace mandó. */
const CARGA = 'javascript:void(document.title="XSS en "+location.host)//';
const ESCUELA = '11111111-1111-4111-8111-111111111111';

const consulta = (redirect: string) => `?${new URLSearchParams({
  client_id: 'cliente_de_prueba_0123456789', redirect_uri: redirect, state: 'estado-123',
  code_challenge: 'c'.repeat(43), code_challenge_method: 'S256',
}).toString()}`;

const info = (cliente: Partial<InfoConsentimiento['cliente']> = {}): InfoConsentimiento => ({
  cliente: { nombre: 'Claude', sitio_destino: 'claude.ai', verificado: true, ...cliente },
  escuelas: [{ id: ESCUELA, name: 'Escuela de prueba', conector_activo: true }],
  herramientas: [{ nombre: 'recaudo', titulo: 'Recaudo', descripcion: 'Dinero cobrado por la escuela.' }],
  version_herramientas: '2026-12-17.1',
  conector_disponible: true,
  no_ve: ['Nombres de deportistas o menores'],
});

const pintar = (redirect: string) => render(
  <MemoryRouter initialEntries={[`/oauth/consent${consulta(redirect)}`]}>
    <Routes>
      <Route path="/oauth/consent" element={<OAuthConsentPage />} />
      <Route path="/dashboard" element={<p>Tablero de SportMaps</p>} />
    </Routes>
  </MemoryRouter>,
);

const cancelar = async () => fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
/** jsdom ejecuta un `javascript:` de forma diferida: se le da tiempo antes de afirmar que NO pasó. */
const esperarUnMomento = () => new Promise((r) => setTimeout(r, 300));

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  asignar.mockReset();
  asignar.mockImplementation(() => undefined);
  document.title = 'antes';
});

describe('OAuthConsentPage — a dónde sale la persona', () => {
  it('un enlace con redirect_uri «javascript:» se trata como solicitud incompleta: no consulta al BFF y Cancelar lleva al tablero sin ejecutar nada', async () => {
    pintar(CARGA);
    expect((await screen.findByRole('alert')).textContent).toMatch(/incompleta/);
    expect(get).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Permitir/ })).toBeNull();

    await cancelar();
    expect(await screen.findByText('Tablero de SportMaps')).toBeTruthy();
    await esperarUnMomento();
    expect(asignar).not.toHaveBeenCalled();
    expect(document.title).not.toMatch(/^XSS/);
  });

  it('si el BFF rechaza la solicitud, Cancelar no sale de SportMaps aunque la URL del enlace sea https', async () => {
    get.mockRejectedValue(new Error('La solicitud de conexión no es válida.'));
    pintar(RETORNO_AJENO);
    expect((await screen.findByRole('alert')).textContent).toMatch(/no es válida/);

    await cancelar();
    expect(await screen.findByText('Tablero de SportMaps')).toBeTruthy();
    expect(asignar).not.toHaveBeenCalled();
  });

  it('con un conector verificado, Cancelar devuelve access_denied y el state al asistente', async () => {
    get.mockResolvedValue(info());
    pintar(RETORNO_CLAUDE);
    await screen.findByRole('button', { name: /Permitir/ });
    expect(get).toHaveBeenCalledTimes(1);
    expect(String(get.mock.calls[0][0])).toContain(`redirect_uri=${encodeURIComponent(RETORNO_CLAUDE)}`);

    await cancelar();
    expect(asignar).toHaveBeenCalledTimes(1);
    const destino = new URL(String(asignar.mock.calls[0][0]));
    expect(`${destino.origin}${destino.pathname}`).toBe(RETORNO_CLAUDE);
    expect(destino.searchParams.get('error')).toBe('access_denied');
    expect(destino.searchParams.get('state')).toBe('estado-123');
    expect(screen.queryByText('Tablero de SportMaps')).toBeNull();
  });

  it('con un cliente local (loopback), Cancelar también le avisa al cliente', async () => {
    get.mockResolvedValue(info({ nombre: 'Cliente local', sitio_destino: 'localhost', verificado: false }));
    pintar(RETORNO_LOCAL);
    await screen.findByRole('button', { name: /Permitir/ });

    await cancelar();
    expect(asignar).toHaveBeenCalledTimes(1);
    const destino = new URL(String(asignar.mock.calls[0][0]));
    expect(`${destino.origin}${destino.pathname}`).toBe(RETORNO_LOCAL);
    expect(destino.searchParams.get('error')).toBe('access_denied');
  });

  it('con un sitio remoto que no es un conector conocido, Cancelar se queda en SportMaps', async () => {
    get.mockResolvedValue(info({ nombre: 'Claude', sitio_destino: 'sitio-ajeno.example', verificado: false }));
    pintar(RETORNO_AJENO);
    await screen.findByRole('button', { name: /Permitir/ });

    await cancelar();
    expect(await screen.findByText('Tablero de SportMaps')).toBeTruthy();
    expect(asignar).not.toHaveBeenCalled();
  });

  it('H-08 · el aviso «aprueba solo si tú la iniciaste» y la cuenta salen siempre, también con un conector verificado', async () => {
    get.mockResolvedValue({ ...info(), cuenta: 'admin@escuela.example' });
    pintar(RETORNO_CLAUDE);
    expect(await screen.findByText(/Aprueba solo si tú acabas de iniciar esta conexión/)).toBeTruthy();
    expect(screen.getByText(/WhatsApp o por correo, cancela/)).toBeTruthy();
    expect(screen.getByText('admin@escuela.example')).toBeTruthy();
  });

  it('aprobar manda el consentimiento al BFF y lleva al asistente con el código', async () => {
    get.mockResolvedValue(info());
    post.mockResolvedValue({ redirect_to: `${RETORNO_CLAUDE}?code=codigo-abc&state=estado-123` });
    pintar(RETORNO_CLAUDE);

    fireEvent.click(await screen.findByRole('button', { name: /Permitir acceso de lectura/ }));
    await waitFor(() => expect(asignar).toHaveBeenCalledWith(`${RETORNO_CLAUDE}?code=codigo-abc&state=estado-123`));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toBe('/api/v1/mcp/consent');
    expect(post.mock.calls[0][1]).toMatchObject({ redirect_uri: RETORNO_CLAUDE, school_id: ESCUELA, state: 'estado-123', version_herramientas: '2026-12-17.1' });
  });

  it('si la respuesta de aprobar trae un destino que no es una URL de retorno, no navega y lo avisa', async () => {
    get.mockResolvedValue(info());
    post.mockResolvedValue({ redirect_to: CARGA });
    pintar(RETORNO_CLAUDE);

    fireEvent.click(await screen.findByRole('button', { name: /Permitir acceso de lectura/ }));
    expect(await screen.findByText(/No pudimos volver a tu asistente/)).toBeTruthy();
    await esperarUnMomento();
    expect(asignar).not.toHaveBeenCalled();
    expect(document.title).not.toMatch(/^XSS/);
  });
});
