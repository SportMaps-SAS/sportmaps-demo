/**
 * navegar — por dónde sale la app hacia el cliente OAuth del conector MCP.
 * Regresión de la auditoría del conector (H-01, 2026-12-17): un `redirect_uri` con `javascript:` llegaba
 * a `window.location.assign`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { esLoopback, irA, navegador, redirectUriValida } from './navegar';

const asignar = vi.spyOn(navegador, 'asignar');
beforeEach(() => { asignar.mockReset(); asignar.mockImplementation(() => undefined); });

describe('redirectUriValida (la regla del BFF)', () => {
  it.each([
    'https://claude.ai/api/mcp/auth_callback',
    'http://localhost:8765/callback',
    'http://127.0.0.1:8765/callback',
    'http://[::1]:8765/callback',
  ])('acepta %s', (uri) => {
    expect(redirectUriValida(uri)).toBe(true);
  });

  it.each([
    ['javascript:', 'javascript:alert(document.domain)//'],
    ['javascript: con espacios y mayúsculas', '  JaVaScRiPt:alert(1)'],
    ['javascript: partido con un tabulador', 'java\tscript:alert(1)'],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['vbscript:', 'vbscript:msgbox(1)'],
    ['blob:', 'blob:https://app.sportmaps.co/3a1f'],
    ['file:', 'file:///etc/passwd'],
    ['intent:', 'intent://evil.example#Intent;end'],
    ['http fuera de loopback', 'http://evil.example/cb'],
    ['un anfitrión que solo empieza por localhost', 'http://localhost.evil.example/cb'],
    ['usuario en la URL', 'https://claude.ai@evil.example/cb'],
    ['fragmento', 'https://claude.ai/cb#x'],
    ['comodín', 'https://*.example.com/cb'],
    ['comodín escapado (así lo escribe Chromium)', 'https://%2A.example.com/cb'],
    ['ruta relativa', '/dashboard'],
    ['texto sin esquema', 'evil.example/cb'],
    ['vacío', ''],
    ['más de 500 caracteres', `https://claude.ai/${'a'.repeat(500)}`],
  ])('rechaza %s', (_caso, uri) => {
    expect(redirectUriValida(uri)).toBe(false);
  });

  it('rechaza lo que no es texto', () => {
    for (const v of [null, undefined, 123, {}, ['https://claude.ai/cb']]) expect(redirectUriValida(v)).toBe(false);
  });
});

describe('irA', () => {
  it('navega a https y a http de loopback', () => {
    expect(irA('https://claude.ai/api/mcp/auth_callback?code=abc&state=xyz')).toBe(true);
    expect(irA('http://localhost:8765/callback?error=access_denied')).toBe(true);
    expect(asignar.mock.calls.map((c) => c[0])).toEqual([
      'https://claude.ai/api/mcp/auth_callback?code=abc&state=xyz',
      'http://localhost:8765/callback?error=access_denied',
    ]);
  });

  it('no navega a javascript:, data:, http remoto ni rutas relativas, y lo dice', () => {
    for (const url of ['javascript:alert(1)', '  JaVaScRiPt:alert(1)', 'data:text/html,x', 'http://evil.example/cb', '/dashboard', '', null, undefined]) {
      expect(irA(url)).toBe(false);
    }
    expect(asignar).not.toHaveBeenCalled();
  });

  it('el tope de 500 caracteres es del redirect_uri, no del destino que ya lleva code y state', () => {
    const destino = `https://claude.ai/api/mcp/auth_callback?code=${'c'.repeat(43)}&state=${'s'.repeat(500)}`;
    expect(redirectUriValida(destino)).toBe(false);
    expect(irA(destino)).toBe(true);
    expect(asignar).toHaveBeenCalledWith(destino);
  });
});

describe('esLoopback', () => {
  it('reconoce la propia máquina y nada más', () => {
    expect(esLoopback('http://localhost:8765/callback')).toBe(true);
    expect(esLoopback('http://127.0.0.1/cb')).toBe(true);
    expect(esLoopback('http://[::1]:9000/cb')).toBe(true);
    expect(esLoopback('https://claude.ai/api/mcp/auth_callback')).toBe(false);
    expect(esLoopback('http://localhost.evil.example/cb')).toBe(false);
    expect(esLoopback('no es una url')).toBe(false);
  });
});
