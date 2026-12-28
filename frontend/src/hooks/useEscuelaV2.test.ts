import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useEscuelaV2 } from './useEscuelaV2';

const estado = vi.hoisted(() => ({
  escuela: 'escuela-1',
  ent: { isLoading: false, error: null as Error | null, isTestAccount: false, schoolId: 'escuela-1' as string | null },
}));

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' }, profile: null }) }));
vi.mock('@/hooks/useSchoolContext', () => ({ useSchoolContext: () => ({ schoolId: estado.escuela }) }));
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => estado.ent }));

const cargandoBff = { isLoading: true, error: null, isTestAccount: false, schoolId: null };
const respuesta = (isTestAccount: boolean, schoolId = 'escuela-1') => ({ isLoading: false, error: null, isTestAccount, schoolId });
const ver = () => renderHook(() => useEscuelaV2()).result.current;

beforeEach(() => {
  window.localStorage.clear();
  estado.escuela = 'escuela-1';
});

describe('useEscuelaV2 no hace esperar a la pantalla', () => {
  it('sin recuerdo y con el BFF cargando: clásica de inmediato', () => {
    estado.ent = cargandoBff;
    expect(ver()).toEqual({ activa: false, cargando: false });
  });

  it('recuerda la escuela de prueba y la siguiente vez no espera al BFF', () => {
    estado.ent = respuesta(true);
    expect(ver().activa).toBe(true);
    estado.ent = cargandoBff;
    expect(ver().activa).toBe(true);
  });

  it('si el BFF falla, conserva lo recordado', () => {
    estado.ent = respuesta(true);
    ver();
    estado.ent = { isLoading: false, error: new Error('504'), isTestAccount: false, schoolId: null };
    expect(ver().activa).toBe(true);
  });

  it('lo recordado de una escuela no se aplica a otra', () => {
    estado.ent = respuesta(true);
    ver();
    estado.escuela = 'escuela-2';
    estado.ent = cargandoBff;
    expect(ver().activa).toBe(false);
  });

  it('una respuesta real del BFF manda sobre el recuerdo', () => {
    estado.ent = respuesta(true);
    ver();
    estado.ent = respuesta(false);
    expect(ver().activa).toBe(false);
    estado.ent = cargandoBff;
    expect(ver().activa).toBe(false);
  });
});
