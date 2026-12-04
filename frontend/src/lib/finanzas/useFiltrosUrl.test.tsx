import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useFiltrosUrl } from './useFiltrosUrl';

const TABS = ['resumen', 'movimientos', 'por-pagar'] as const;
const esquema = () => ({
  tab: { tipo: 'enum', valores: TABS, def: 'resumen' } as const,
  mes: { tipo: 'mes', def: () => '2026-12' } as const,
  tipo: { tipo: 'enum', valores: ['todos', 'ingreso', 'gasto'], def: 'todos' } as const,
  solo: { tipo: 'bool', def: false } as const,
  q: { tipo: 'texto', def: '' } as const,
});

function montar(url: string) {
  const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>;
  return renderHook(() => ({ f: useFiltrosUrl(esquema()), loc: useLocation() }), { wrapper });
}

afterEach(() => vi.useRealTimers());

describe('useFiltrosUrl', () => {
  it('sin parámetros devuelve los defaults (el dinámico se evalúa)', () => {
    const { result } = montar('/dinero');
    expect(result.current.f.valores).toEqual({ tab: 'resumen', mes: '2026-12', tipo: 'todos', solo: false, q: '' });
    expect(result.current.f.activos).toBe(0);
  });

  it('lee de la URL y un valor inválido cae al default sin romper', () => {
    const { result } = montar('/dinero?tab=movimientos&tipo=ingreso&mes=2026-13&solo=1&q=luz');
    expect(result.current.f.valores).toEqual({ tab: 'movimientos', mes: '2026-12', tipo: 'ingreso', solo: true, q: 'luz' });
    const r2 = montar('/dinero?tab=xxx&tipo=zzz');
    expect(r2.result.current.f.valores.tab).toBe('resumen');
    expect(r2.result.current.f.valores.tipo).toBe('todos');
  });

  it('escribe en la URL y no ensucia con defaults', () => {
    const { result } = montar('/dinero?tipo=gasto');
    act(() => result.current.f.set({ tipo: 'ingreso', mes: '2026-11' }));
    expect(result.current.loc.search).toBe('?tipo=ingreso&mes=2026-11');
    act(() => result.current.f.set({ tipo: 'todos', mes: '2026-12' })); // ambos son default
    expect(result.current.loc.search).toBe('');
    act(() => result.current.f.set({ solo: true, q: 'luz' }));
    expect(result.current.loc.search).toBe('?solo=1&q=luz');
    act(() => result.current.f.set({ solo: false }));
    expect(result.current.loc.search).toBe('?q=luz');
  });

  it('no escribe valores inválidos', () => {
    const { result } = montar('/dinero');
    act(() => result.current.f.set({ tipo: 'basura' as 'todos' }));
    expect(result.current.loc.search).toBe('');
  });

  it('cambiar de pestaña hace push (atrás vuelve) y filtros hacen replace', () => {
    const { result } = montar('/dinero');
    const pila = () => (window.history.length, result.current.loc.key);
    const k0 = pila();
    act(() => result.current.f.set({ tab: 'movimientos' }));
    expect(result.current.loc.search).toBe('?tab=movimientos');
    expect(result.current.loc.key).not.toBe(k0);
    act(() => result.current.f.set({ tipo: 'gasto' }));
    expect(result.current.loc.search).toBe('?tab=movimientos&tipo=gasto');
  });

  it('limpiar quita los filtros pero conserva la pestaña; activos cuenta los no-default sin tab ni mes', () => {
    const { result } = montar('/dinero?tab=movimientos&tipo=gasto&mes=2026-10&solo=1');
    expect(result.current.f.activos).toBe(2);
    act(() => result.current.f.limpiar());
    expect(result.current.loc.search).toBe('?tab=movimientos');
    expect(result.current.f.activos).toBe(0);
  });
});
