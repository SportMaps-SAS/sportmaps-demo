/**
 * Video del partido F0/F1: «Ver transmisión» / «Ver grabación» (link-out, nueva
 * pestaña, sin incrustar) y el bloque del staff (guardar transmisión, agregar,
 * compartir y quitar grabaciones). BFF mockeado.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api/bffClient', () => ({ bffClient: api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from 'sonner';
import { VideoPartidoEnlaces } from './VideoPartidoEnlaces';
import { VideoDelPartido } from './VideoDelPartido';
import type { MatchVideo } from '@/lib/video/matchVideo';

const M = 'match-1';
const rec = (over: Partial<MatchVideo['recordings'][number]> = {}) => ({
  id: 'r1', match_id: M, tournament_match_id: null, team_id: 't1', provider: 'veo', external_url: 'https://app.veo.co/matches/1',
  title: 'Cámara Veo', part_label: '1T', visibility: 'team' as const, created_at: '2026-11-27', ...over,
});
const video = (over: Partial<MatchVideo> = {}): MatchVideo => ({
  match_id: M, calendar_event_id: null, team_id: 't1', stream_url: 'https://www.youtube.com/live/abc', recordings: [rec()], ...over,
});

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); vi.mocked(toast.success).mockReset(); vi.mocked(toast.error).mockReset(); });

describe('VideoPartidoEnlaces (familia / calendario)', () => {
  it('muestra «Ver transmisión» y «Ver grabación» como enlaces externos seguros', () => {
    render(<VideoPartidoEnlaces video={video()} />);
    const t = screen.getByRole('link', { name: /Ver transmisión/ });
    expect(t).toHaveAttribute('href', 'https://www.youtube.com/live/abc');
    expect(t).toHaveAttribute('target', '_blank');
    expect(t).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('link', { name: /Ver grabación · Cámara Veo · 1T/ })).toHaveAttribute('href', 'https://app.veo.co/matches/1');
    expect(document.querySelector('iframe')).toBeNull(); // link-out: nunca se incrusta
  });
  it('sin video, o con enlaces que no pasan la validación, no pinta nada', () => {
    const { container, rerender } = render(<VideoPartidoEnlaces video={null} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<VideoPartidoEnlaces video={video({ stream_url: 'javascript:alert(1)', recordings: [rec({ external_url: 'https://evil.com/x' })] })} />);
    expect(container).toBeEmptyDOMElement();
  });
  it('soloTransmision (partido en vivo) no lista grabaciones', () => {
    render(<VideoPartidoEnlaces video={video()} soloTransmision compacto />);
    expect(screen.getByRole('link', { name: /Ver transmisión/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Ver grabación/ })).toBeNull();
  });
});

describe('VideoDelPartido (staff)', () => {
  it('migración sin aplicar (available:false) → no se muestra', async () => {
    api.get.mockResolvedValue({ available: false, items: [] });
    const { container } = wrap(<VideoDelPartido matchId={M} />);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(container.querySelector('section')).toBeNull();
  });

  it('lista lo cargado y guarda una transmisión válida', async () => {
    api.get.mockResolvedValue({ available: true, items: [video({ stream_url: null })] });
    api.put.mockResolvedValue({ stream_url: 'https://youtu.be/vivo' });
    wrap(<VideoDelPartido matchId={M} />);
    expect(await screen.findByText('Video del partido')).toBeInTheDocument();
    expect(screen.getByText('Cámara Veo · 1T')).toBeInTheDocument();
    expect(screen.getByText('Veo · Equipo y familias')).toBeInTheDocument();

    const input = screen.getByLabelText('Transmisión en vivo');
    fireEvent.change(input, { target: { value: 'http://youtu.be/vivo' } });
    expect(screen.getByRole('alert')).toHaveTextContent('https://');
    expect(screen.getByRole('button', { name: /Guardar transmisión/ })).toBeDisabled();

    fireEvent.change(input, { target: { value: 'https://youtu.be/vivo' } });
    fireEvent.click(screen.getByRole('button', { name: /Guardar transmisión/ }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith(`/api/v1/match-video/matches/${M}/stream-url`, { url: 'https://youtu.be/vivo' }));
    expect(toast.success).toHaveBeenCalledWith('Transmisión guardada.');
  });

  it('agrega una grabación compartida con las familias', async () => {
    api.get.mockResolvedValue({ available: true, items: [video({ recordings: [] })] });
    api.post.mockResolvedValue({ id: 'nuevo' });
    wrap(<VideoDelPartido matchId={M} />);
    expect(await screen.findByText('Todavía no hay grabaciones de este partido.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Agregar grabación (enlace)'), { target: { value: 'https://app.veo.co/matches/9' } });
    expect(screen.getByText(/Este enlace lo controla Veo/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Parte del partido'), { target: { value: '2T' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Compartir con las familias del equipo al agregar' }));
    fireEvent.click(screen.getByRole('button', { name: /Agregar grabación/ }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/v1/match-video/recordings', {
      match_id: M, url: 'https://app.veo.co/matches/9', title: null, part_label: '2T', visibility: 'team',
    }));
  });

  it('partido sin equipo: no ofrece compartir con familias (queda solo cuerpo técnico)', async () => {
    api.get.mockResolvedValue({ available: true, items: [video({ recordings: [] })] });
    api.post.mockResolvedValue({ id: 'nuevo' });
    wrap(<VideoDelPartido matchId={M} tieneEquipo={false} />);
    await screen.findByText('Video del partido');
    expect(screen.queryByRole('switch', { name: /familias/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Agregar grabación (enlace)'), { target: { value: 'https://youtu.be/z' } });
    fireEvent.click(screen.getByRole('button', { name: /Agregar grabación/ }));
    await waitFor(() => expect(api.post.mock.calls[0][1]).toMatchObject({ visibility: 'staff' }));
  });

  it('cambia la visibilidad y quita; un 403 muestra el mensaje del servidor', async () => {
    api.get.mockResolvedValue({ available: true, items: [video({ stream_url: null })] });
    api.patch.mockRejectedValue({ status: 403, body: { error: 'Sin permiso para compartir con las familias' } });
    api.delete.mockResolvedValue({ ok: true });
    wrap(<VideoDelPartido matchId={M} />);
    await screen.findByText('Cámara Veo · 1T');
    fireEvent.click(screen.getByRole('switch', { name: 'Compartir con las familias del equipo' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/v1/match-video/recordings/r1', { visibility: 'staff' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Sin permiso para compartir con las familias'));
    fireEvent.click(screen.getByRole('button', { name: /Quitar/ }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/api/v1/match-video/recordings/r1'));
  });
});
