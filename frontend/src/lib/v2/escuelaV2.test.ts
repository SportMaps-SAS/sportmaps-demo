import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLAVE_ESCUELA_V2, claveEscuelaV2, escuelaV2Activa, leerPreferencia, resolverEscuelaV2 } from './escuelaV2';

describe('resolverEscuelaV2 (pura)', () => {
  it('escuela real: clásica por defecto', () => {
    expect(resolverEscuelaV2({ tipoCuenta: 'real' })).toBe(false);
    expect(resolverEscuelaV2({})).toBe(false);
  });

  it('escuela de pruebas o demo: V2 completa por defecto', () => {
    expect(resolverEscuelaV2({ tipoCuenta: 'test' })).toBe(true);
    expect(resolverEscuelaV2({ tipoCuenta: 'demo' })).toBe(true);
  });

  it('la palanca de emergencia gana sobre todo, incluso sobre el navegador y la escuela de pruebas', () => {
    expect(resolverEscuelaV2({ tipoCuenta: 'test', envFlag: 'false' })).toBe(false);
    expect(resolverEscuelaV2({ tipoCuenta: 'real', preferencia: 'on', envFlag: 'false' })).toBe(false);
    expect(resolverEscuelaV2({ tipoCuenta: 'real', pilotoEscuela: true, envFlag: 'false' })).toBe(false);
  });

  it('el navegador manda sobre el tipo de cuenta', () => {
    expect(resolverEscuelaV2({ tipoCuenta: 'real', preferencia: 'on' })).toBe(true);
    expect(resolverEscuelaV2({ tipoCuenta: 'test', preferencia: 'off' })).toBe(false);
  });

  it('el piloto por escuela enciende una real y la exclusión apaga una de pruebas', () => {
    expect(resolverEscuelaV2({ tipoCuenta: 'real', pilotoEscuela: true })).toBe(true);
    expect(resolverEscuelaV2({ tipoCuenta: 'test', pilotoEscuela: false })).toBe(false);
  });

  it('cualquier valor distinto de "false" en el build no apaga nada', () => {
    expect(resolverEscuelaV2({ tipoCuenta: 'test', envFlag: 'true' })).toBe(true);
    expect(resolverEscuelaV2({ tipoCuenta: 'test', envFlag: undefined })).toBe(true);
  });
});

describe('interruptor del navegador (?v2=)', () => {
  beforeEach(() => { window.localStorage.clear(); window.history.replaceState({}, '', '/'); });
  afterEach(() => { vi.unstubAllEnvs(); window.localStorage.clear(); window.history.replaceState({}, '', '/'); });

  it('?v2=escuela enciende y se recuerda al volver sin el parámetro', () => {
    window.history.replaceState({}, '', '/?v2=escuela');
    expect(leerPreferencia()).toBe('on');
    window.history.replaceState({}, '', '/dashboard');
    expect(leerPreferencia()).toBe('on');
    expect(escuelaV2Activa('real')).toBe(true);
  });

  it('?v2=clasica apaga incluso la escuela de pruebas', () => {
    window.history.replaceState({}, '', '/?v2=clasica');
    expect(escuelaV2Activa('test')).toBe(false);
  });

  it('?v2=auto olvida la preferencia y vuelve a la regla por tipo de cuenta', () => {
    window.localStorage.setItem(CLAVE_ESCUELA_V2, 'on');
    window.history.replaceState({}, '', '/?v2=auto');
    expect(leerPreferencia()).toBeNull();
    expect(window.localStorage.getItem(CLAVE_ESCUELA_V2)).toBeNull();
    expect(escuelaV2Activa('real')).toBe(false);
  });

  it('un valor guardado raro se ignora', () => {
    window.localStorage.setItem(CLAVE_ESCUELA_V2, 'quizas');
    expect(leerPreferencia()).toBeNull();
  });

  it('VITE_ESCUELA_V2=false apaga todo aunque el navegador diga que sí', () => {
    vi.stubEnv('VITE_ESCUELA_V2', 'false');
    window.localStorage.setItem(CLAVE_ESCUELA_V2, 'on');
    expect(escuelaV2Activa('test')).toBe(false);
  });
});

describe('la preferencia es por usuario', () => {
  beforeEach(() => { window.localStorage.clear(); window.history.replaceState({}, '', '/'); });
  afterEach(() => { window.localStorage.clear(); window.history.replaceState({}, '', '/'); });

  it('lo que un usuario enciende no se le aplica a otro del mismo navegador', () => {
    window.history.replaceState({}, '', '/?v2=escuela');
    expect(leerPreferencia('ana')).toBe('on');
    window.history.replaceState({}, '', '/dashboard');
    expect(leerPreferencia('ana')).toBe('on');
    expect(leerPreferencia('beto')).toBeNull();
    expect(escuelaV2Activa('real', undefined, 'beto')).toBe(false);
    expect(window.localStorage.getItem(claveEscuelaV2('ana'))).toBe('on');
    expect(window.localStorage.getItem(CLAVE_ESCUELA_V2)).toBeNull();
  });

  it('?v2=auto solo olvida la preferencia de quien lo pide', () => {
    window.localStorage.setItem(claveEscuelaV2('ana'), 'on');
    window.localStorage.setItem(claveEscuelaV2('beto'), 'on');
    window.history.replaceState({}, '', '/?v2=auto');
    expect(leerPreferencia('ana')).toBeNull();
    expect(window.localStorage.getItem(claveEscuelaV2('beto'))).toBe('on');
  });

  it('una preferencia de la clave sin usuario no se le cuela a un usuario concreto', () => {
    window.localStorage.setItem(CLAVE_ESCUELA_V2, 'on');
    expect(leerPreferencia('ana')).toBeNull();
  });
});
