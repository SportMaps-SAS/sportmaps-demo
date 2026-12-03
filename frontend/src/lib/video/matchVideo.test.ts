import { describe, it, expect, vi, beforeEach } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api/bffClient', () => ({ bffClient: api }));

import {
  validarEnlaceVideo, proveedorDeEnlace, sitioDelEnlace, etiquetaGrabacion, enlaceAbrible, mensajeVideoError,
  fetchVideoDePartidos, crearGrabacion, guardarTransmision, cambiarPartidoEnVivo, editarGrabacion, borrarGrabacion,
} from './matchVideo';

beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); });

describe('validarEnlaceVideo (validateStreamUrl + reglas de la base)', () => {
  it('vacío y hosts admitidos → null', () => {
    for (const ok of ['', '  ', 'https://app.veo.co/matches/1', 'https://www.youtube.com/live/a', 'https://youtu.be/x', 'https://fb.watch/z', 'https://vimeo.com/1', 'https://m.facebook.com/watch/1']) {
      expect(validarEnlaceVideo(ok), ok).toBeNull();
    }
  });
  it('lo que la base rechaza también se rechaza acá', () => {
    for (const bad of ['http://youtube.com/x', 'https://youtube.com.evil.com/x', 'https://twitch.tv/x', 'https://youtube.com:8443/x',
      'https://user@youtube.com/x', `https://youtu.be/${'a'.repeat(500)}`, 'no es un enlace']) {
      expect(validarEnlaceVideo(bad), bad).not.toBeNull();
    }
  });
});

describe('proveedor, sitio y etiquetas', () => {
  it('proveedorDeEnlace = recording_provider_for_url', () => {
    expect(proveedorDeEnlace('https://app.veo.co/m')).toBe('veo');
    expect(proveedorDeEnlace('https://youtu.be/m')).toBe('youtube');
    expect(proveedorDeEnlace('https://vimeo.com/m')).toBe('link');
    expect(proveedorDeEnlace('https://evil.com')).toBeNull();
  });
  it('sitioDelEnlace', () => {
    expect(sitioDelEnlace('https://app.veo.co/m')).toBe('Veo');
    expect(sitioDelEnlace('https://www.youtube.com/x')).toBe('YouTube');
    expect(sitioDelEnlace('https://vimeo.com/1')).toBe('Vimeo');
    expect(sitioDelEnlace('https://fb.watch/1')).toBe('Facebook');
    expect(sitioDelEnlace('https://evil.com')).toBe('el sitio del enlace');
  });
  it('etiquetaGrabacion y enlaceAbrible', () => {
    expect(etiquetaGrabacion({ title: null, part_label: null })).toBe('Ver grabación del partido');
    expect(etiquetaGrabacion({ title: null, part_label: null }, 2)).toBe('Ver grabación');
    expect(etiquetaGrabacion({ title: 'Cámara Veo', part_label: '1T' })).toBe('Ver grabación · Cámara Veo · 1T');
    expect(enlaceAbrible(' https://youtu.be/x ')).toBe('https://youtu.be/x');
    expect(enlaceAbrible('javascript:alert(1)')).toBeNull();
    expect(enlaceAbrible(null)).toBeNull();
  });
  it('mensajeVideoError', () => {
    expect(mensajeVideoError({ status: 403, body: { error: 'Sin permiso sobre esta escuela' } }, 'x')).toBe('Sin permiso sobre esta escuela');
    expect(mensajeVideoError({ status: 422, body: { error: 'Ese enlace ya está cargado en este partido' } }, 'x')).toBe('Ese enlace ya está cargado en este partido');
    expect(mensajeVideoError({ status: 503 }, 'x')).toBe('El video del partido todavía no está disponible.');
    expect(mensajeVideoError(new Error('boom'), 'Por defecto')).toBe('Por defecto');
  });
});

describe('llamadas al BFF', () => {
  it('fetchVideoDePartidos: sin ids no llama; con ids deduplica y arma la query', async () => {
    expect(await fetchVideoDePartidos({})).toEqual({ available: true, items: [] });
    expect(api.get).not.toHaveBeenCalled();
    api.get.mockResolvedValue({ available: false, items: [] });
    const r = await fetchVideoDePartidos({ matchIds: ['a', 'a', 'b'], calendarEventIds: ['e'] });
    expect(api.get).toHaveBeenCalledWith('/api/v1/match-video?match_ids=a%2Cb&calendar_event_ids=e');
    expect(r.available).toBe(false);
  });
  it('escrituras van a las rutas correctas con el cuerpo limpio', async () => {
    await crearGrabacion({ matchId: 'm1', url: ' https://youtu.be/x ', title: ' ', partLabel: '2T', visibility: 'team' });
    expect(api.post).toHaveBeenCalledWith('/api/v1/match-video/recordings', { match_id: 'm1', url: 'https://youtu.be/x', title: null, part_label: '2T', visibility: 'team' });
    await guardarTransmision('m1', '  ');
    expect(api.put).toHaveBeenCalledWith('/api/v1/match-video/matches/m1/stream-url', { url: null });
    await cambiarPartidoEnVivo('s1', true);
    expect(api.put).toHaveBeenCalledWith('/api/v1/match-video/schools/s1/live-match', { enabled: true });
    await editarGrabacion('r1', { visibility: 'staff' });
    expect(api.patch).toHaveBeenCalledWith('/api/v1/match-video/recordings/r1', { visibility: 'staff' });
    await borrarGrabacion('r1');
    expect(api.delete).toHaveBeenCalledWith('/api/v1/match-video/recordings/r1');
  });
});
