import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const toastMock = vi.hoisted(() => {
  const fn = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return fn;
});
vi.mock('sonner', () => ({ toast: toastMock }));

import { useDeshacerDinero, DESHACER_MS } from './useDeshacerDinero';

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => vi.useRealTimers());

describe('useDeshacerDinero', () => {
  it('programa, avisa con Deshacer 8 s y escribe al vencer', async () => {
    const run = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useDeshacerDinero());
    act(() => result.current.programar({ id: 'ppto-2026', mensaje: 'Presupuesto guardado', run }));
    expect(toastMock.success).toHaveBeenCalledWith('Presupuesto guardado', expect.objectContaining({ duration: DESHACER_MS }));
    expect(result.current.hayPendiente('ppto-2026')).toBe(true);
    expect(run).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(DESHACER_MS); });
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.current.hayPendiente('ppto-2026')).toBe(false);
  });

  it('Deshacer cancela sin escribir y restaura la pantalla', async () => {
    const run = vi.fn().mockResolvedValue(undefined);
    const onDeshacer = vi.fn();
    const { result } = renderHook(() => useDeshacerDinero());
    act(() => result.current.programar({ id: 'x', mensaje: 'Empleado inactivado', run, onDeshacer }));
    const accion = toastMock.success.mock.calls[0][1].action as { onClick: () => void };
    act(() => accion.onClick());
    await act(async () => { await vi.advanceTimersByTimeAsync(DESHACER_MS * 2); });
    expect(run).not.toHaveBeenCalled();
    expect(onDeshacer).toHaveBeenCalledTimes(1);
  });

  it('al salir de la pantalla ejecuta lo pendiente ya (no se pierde)', async () => {
    const run = vi.fn().mockResolvedValue(undefined);
    const { result, unmount } = renderHook(() => useDeshacerDinero());
    act(() => result.current.programar({ id: 'y', mensaje: 'Guardado', run }));
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('si la escritura falla avisa y llama onError', async () => {
    const onError = vi.fn();
    const { result } = renderHook(() => useDeshacerDinero());
    act(() => result.current.programar({ id: 'z', mensaje: 'Guardado', run: () => Promise.reject(new Error('boom')), mensajeError: 'No se pudo guardar el presupuesto', onError }));
    await act(async () => { await vi.advanceTimersByTimeAsync(DESHACER_MS); });
    expect(toastMock.error).toHaveBeenCalledWith('No se pudo guardar el presupuesto');
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('reprogramar el mismo id reemplaza la anterior', async () => {
    const a = vi.fn().mockResolvedValue(undefined);
    const b = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useDeshacerDinero());
    act(() => { result.current.programar({ id: 'k', mensaje: 'a', run: a }); result.current.programar({ id: 'k', mensaje: 'b', run: b }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(DESHACER_MS); });
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });
});
