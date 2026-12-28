/**
 * Cola de la batería sin señal: reemplazo por (jornada, prueba, sujeto), lotes de
 * 120, backoff ante red/5xx/429, rechazo de regla aislado fila por fila, varias
 * pestañas sobre el mismo storage y una sola enviando a la vez.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { backoffDelay, type QueueStorage } from '@/lib/tournamentActionQueue';
import {
  COLA_BATERIA_KEY, MAX_FILAS_LOTE, claveEnvio, descartar, encolar, enviarPendientes, esReintentable,
  pendientes, pendientesDe, suscribir,
} from './colaBateria';
import type { FilaLote } from './types';

function memoria(): QueueStorage & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}

const fila = (id: string, valores: FilaLote['valores'] = { z1: 3 }): FilaLote => ({
  subject_type: 'child', subject_id: id, valores,
});

// Cada anotación 1 ms después de la anterior: el orden de la cola es el de la cancha.
const anotar = (storage: QueueStorage, id: string, opts: { jornada?: string; prueba?: string; valores?: FilaLote['valores'] } = {}) => {
  vi.setSystemTime(Date.now() + 1);
  return encolar({
    schoolId: 's1', jornadaId: opts.jornada ?? 'j1', pruebaClave: opts.prueba ?? 'saque',
    fila: fila(id, opts.valores), etiqueta: `${id} · ${opts.prueba ?? 'saque'}`,
  }, storage);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-04T15:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('encolar', () => {
  it('una entrada por (jornada, prueba, sujeto): volver a anotar la reemplaza y sube la versión', () => {
    const st = memoria();
    const a = anotar(st, 'a', { valores: { z1: 2 } });
    expect(a.key).toBe(claveEnvio('j1', 'saque', 'child', 'a'));
    expect(a.version).toBe(1);
    const b = anotar(st, 'a', { valores: { z1: 5 } });
    expect(b.version).toBe(2);
    expect(b.creadoEn).toBe(a.creadoEn);
    const cola = pendientes(st);
    expect(cola).toHaveLength(1);
    expect(cola[0].filas).toEqual([fila('a', { z1: 5 })]);
    // Otra prueba u otra jornada de la misma persona son entradas distintas.
    anotar(st, 'a', { prueba: 'recepcion' });
    anotar(st, 'a', { jornada: 'j2' });
    expect(pendientes(st)).toHaveLength(3);
    expect(pendientesDe('j2', st).map((i) => i.pruebaClave)).toEqual(['saque']);
  });

  it('re-anotar limpia el error y la espera', async () => {
    const st = memoria();
    anotar(st, 'a');
    await enviarPendientes(async () => { throw new Error('resultado_cerrado'); }, { storage: st });
    expect(pendientes(st)[0].error).toBe('resultado_cerrado');
    const n = anotar(st, 'a', { valores: { z1: 1 } });
    expect(n.error).toBeNull();
    expect(n.intentos).toBe(0);
  });

  it('descartar la saca; una nueva anotación no reusa el número de versión', () => {
    const st = memoria();
    anotar(st, 'a');
    anotar(st, 'a');
    descartar(claveEnvio('j1', 'saque', 'child', 'a'), st);
    expect(pendientes(st)).toEqual([]);
    expect(anotar(st, 'a').version).toBe(3);
  });

  it('storage ilegible: arranca vacío sin romper', () => {
    const st = memoria();
    st.data[COLA_BATERIA_KEY] = '{no es json';
    expect(pendientes(st)).toEqual([]);
    anotar(st, 'a');
    expect(pendientes(st)).toHaveLength(1);
  });
});

describe('enviarPendientes', () => {
  it('agrupa por (jornada, prueba) y sube en lotes de máx. 120 filas', async () => {
    const st = memoria();
    for (let i = 0; i < 130; i++) anotar(st, `n${i}`);
    anotar(st, 'x', { prueba: 'recepcion' });
    anotar(st, 'y', { jornada: 'j2' });
    const llamadas: Array<[string, string, number]> = [];
    const r = await enviarPendientes(async (j, p, filas) => { llamadas.push([j, p, filas.length]); }, { storage: st });
    expect(r).toEqual({ enviados: 132, fallidos: 0, conRegla: 0 });
    expect(llamadas).toEqual([
      ['j1', 'saque', MAX_FILAS_LOTE],
      ['j1', 'saque', 10],
      ['j1', 'recepcion', 1],
      ['j2', 'saque', 1],
    ]);
    expect(pendientes(st)).toEqual([]);
  });

  it('sin señal: se queda con espera creciente y no reintenta antes de tiempo', async () => {
    const st = memoria();
    anotar(st, 'a');
    anotar(st, 'b');
    let t = Date.now();
    const ahora = () => t;
    const enviar = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    expect(await enviarPendientes(enviar, { storage: st, ahora })).toEqual({ enviados: 0, fallidos: 2, conRegla: 0 });
    let cola = pendientes(st);
    expect(cola.map((i) => [i.intentos, i.esperaHasta, i.error ?? null])).toEqual([
      [1, t + backoffDelay(1), null], [1, t + backoffDelay(1), null],
    ]);
    // Antes de que venza la espera no se intenta.
    expect(await enviarPendientes(enviar, { storage: st, ahora })).toEqual({ enviados: 0, fallidos: 0, conRegla: 0 });
    expect(enviar).toHaveBeenCalledTimes(1);
    // Vence: reintenta y la espera crece.
    t += backoffDelay(1);
    await enviarPendientes(enviar, { storage: st, ahora });
    cola = pendientes(st);
    expect(cola[0].intentos).toBe(2);
    expect(cola[0].esperaHasta).toBe(t + backoffDelay(2));
    expect(backoffDelay(2)).toBeGreaterThan(backoffDelay(1));
    // Vuelve la señal: sube.
    t += backoffDelay(2);
    expect(await enviarPendientes(async () => ({ guardadas: 2 }), { storage: st, ahora })).toEqual({ enviados: 2, fallidos: 0, conRegla: 0 });
    expect(pendientes(st)).toEqual([]);
  });

  it('5xx y 429 también son reintentables; las reglas no', () => {
    expect(esReintentable(new Error('503 Service Unavailable'))).toBe(true);
    expect(esReintentable({ status: 429, message: 'x' })).toBe(true);
    expect(esReintentable(new Error('429 Too Many Requests'))).toBe(true);
    expect(esReintentable(new TypeError('Failed to fetch'))).toBe(true);
    expect(esReintentable(new Error('resultado_cerrado'))).toBe(false);
    expect(esReintentable(new Error('prueba_no_aplica: armado'))).toBe(false);
    expect(esReintentable(new Error('valor_fuera_de_rango: saque.z1 = 500'))).toBe(false);
  });

  it('error de regla en un lote: reintenta de a una, entran las buenas y la mala queda marcada', async () => {
    const st = memoria();
    anotar(st, 'a');
    anotar(st, 'malo');
    anotar(st, 'c');
    const llamadas: string[][] = [];
    const enviar = vi.fn(async (_j: string, _p: string, filas: FilaLote[]) => {
      llamadas.push(filas.map((f) => f.subject_id));
      if (filas.some((f) => f.subject_id === 'malo')) throw new Error('prueba_no_aplica: armado');
      return { guardadas: filas.length };
    });
    const r = await enviarPendientes(enviar, { storage: st });
    expect(r).toEqual({ enviados: 2, fallidos: 0, conRegla: 1 });
    expect(llamadas).toEqual([['a', 'malo', 'c'], ['a'], ['malo'], ['c']]);
    const cola = pendientes(st);
    expect(cola).toHaveLength(1);
    expect(cola[0].filas[0].subject_id).toBe('malo');
    expect(cola[0].error).toBe('prueba_no_aplica: armado');
    // Lo rechazado no se vuelve a mandar solo: el entrenador decide.
    enviar.mockClear();
    expect(await enviarPendientes(enviar, { storage: st })).toEqual({ enviados: 0, fallidos: 0, conRegla: 0 });
    expect(enviar).not.toHaveBeenCalled();
    descartar(cola[0].key, st);
    expect(pendientes(st)).toEqual([]);
  });

  it('una sola fila con regla queda marcada sin reintentos de a una', async () => {
    const st = memoria();
    anotar(st, 'a');
    const enviar = vi.fn(async () => { throw new Error('resultado_cerrado'); });
    expect(await enviarPendientes(enviar, { storage: st })).toEqual({ enviados: 0, fallidos: 0, conRegla: 1 });
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it('si se cae la señal mientras aísla, las que faltan siguen pendientes sin error', async () => {
    const st = memoria();
    anotar(st, 'a');
    anotar(st, 'b');
    anotar(st, 'c');
    let n = 0;
    const enviar = vi.fn(async () => {
      n += 1;
      if (n === 1) throw new Error('resultado_cerrado');
      if (n === 2) return {};
      throw new TypeError('Failed to fetch');
    });
    expect(await enviarPendientes(enviar, { storage: st })).toEqual({ enviados: 1, fallidos: 1, conRegla: 0 });
    const cola = pendientes(st);
    expect(cola.map((i) => i.filas[0].subject_id)).toEqual(['b', 'c']);
    expect(cola.every((i) => !i.error)).toBe(true);
    expect(cola[0].intentos).toBe(1);
    expect(cola[1].intentos).toBe(0);
  });

  it('si la vuelven a anotar mientras viajaba, la versión nueva NO se borra', async () => {
    const st = memoria();
    anotar(st, 'a', { valores: { z1: 1 } });
    let soltar: () => void = () => {};
    const enviados: FilaLote[][] = [];
    const enviar = vi.fn((_j: string, _p: string, filas: FilaLote[]) => {
      enviados.push(JSON.parse(JSON.stringify(filas)));
      return new Promise<void>((res) => { soltar = res; });
    });
    const p = enviarPendientes(enviar, { storage: st });
    await vi.waitFor(() => expect(enviar).toHaveBeenCalledTimes(1));
    anotar(st, 'a', { valores: { z1: 4 } }); // corrección en cancha mientras subía v1
    soltar();
    expect(await p).toEqual({ enviados: 1, fallidos: 0, conRegla: 0 });
    const cola = pendientes(st);
    expect(cola).toHaveLength(1);
    expect(cola[0].version).toBe(2);
    expect(cola[0].filas[0].valores).toEqual({ z1: 4 });
    // Y sube la corregida.
    enviar.mockImplementation(async (_j: string, _p: string, filas: FilaLote[]) => { enviados.push(filas); });
    await enviarPendientes(enviar, { storage: st });
    expect(enviados.map((f) => f[0].valores)).toEqual([{ z1: 1 }, { z1: 4 }]);
    expect(pendientes(st)).toEqual([]);
  });

  it('dos llamadas a la vez en la misma pestaña no duplican el envío', async () => {
    const st = memoria();
    anotar(st, 'a');
    let soltar: () => void = () => {};
    const enviar = vi.fn(() => new Promise<void>((res) => { soltar = res; }));
    const p1 = enviarPendientes(enviar, { storage: st });
    const p2 = enviarPendientes(enviar, { storage: st });
    await vi.waitFor(() => expect(enviar).toHaveBeenCalledTimes(1));
    soltar();
    expect(await p1).toEqual({ enviados: 1, fallidos: 0, conRegla: 0 });
    expect(await p2).toEqual({ enviados: 1, fallidos: 0, conRegla: 0 });
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it('si otra pestaña tiene el candado vigente, esta no envía; vencido, sí', async () => {
    const st = memoria();
    anotar(st, 'a');
    let t = Date.now();
    st.setItem(`${COLA_BATERIA_KEY}:candado`, JSON.stringify({ dueno: 'otra-pestana', hasta: t + 10_000 }));
    const enviar = vi.fn(async () => {});
    expect(await enviarPendientes(enviar, { storage: st, ahora: () => t })).toEqual({ enviados: 0, fallidos: 0, conRegla: 0 });
    expect(enviar).not.toHaveBeenCalled();
    t += 10_001;
    expect(await enviarPendientes(enviar, { storage: st, ahora: () => t })).toEqual({ enviados: 1, fallidos: 0, conRegla: 0 });
    // Suelta el candado al terminar.
    expect(JSON.parse(st.getItem(`${COLA_BATERIA_KEY}:candado`) ?? '{}').hasta).toBe(0);
  });

  it('cola vacía: no llama a enviar', async () => {
    const enviar = vi.fn();
    expect(await enviarPendientes(enviar, { storage: memoria() })).toEqual({ enviados: 0, fallidos: 0, conRegla: 0 });
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe('varias pestañas sobre el mismo storage', () => {
  it('cada escritura relee: lo que anotó la otra pestaña no se pierde', () => {
    const st = memoria();
    // «Pestaña» A y B no guardan copia en memoria: todo pasa por el storage.
    anotar(st, 'a');
    anotar(st, 'b', { prueba: 'recepcion' });
    descartar(claveEnvio('j1', 'saque', 'child', 'zzz'), st); // descartar algo que no está no borra nada
    expect(pendientes(st).map((i) => i.filas[0].subject_id)).toEqual(['a', 'b']);
  });

  it('lo que otra pestaña anotó mientras esta enviaba queda en la cola', async () => {
    const st = memoria();
    anotar(st, 'a');
    let soltar: () => void = () => {};
    const p = enviarPendientes(() => new Promise<void>((res) => { soltar = res; }), { storage: st });
    await Promise.resolve();
    anotar(st, 'nuevo', { prueba: 'defensa' });
    soltar();
    await p;
    expect(pendientes(st).map((i) => i.filas[0].subject_id)).toEqual(['nuevo']);
  });
});

describe('suscribir', () => {
  it('avisa los cambios locales y los de otra pestaña (evento storage); se puede dejar de escuchar', () => {
    const st = memoria();
    const fn = vi.fn();
    const soltar = suscribir(fn);
    anotar(st, 'a');
    expect(fn).toHaveBeenCalledTimes(1);
    descartar(claveEnvio('j1', 'saque', 'child', 'a'), st);
    expect(fn).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new StorageEvent('storage', { key: COLA_BATERIA_KEY }));
    expect(fn).toHaveBeenCalledTimes(3);
    window.dispatchEvent(new StorageEvent('storage', { key: 'otra-cosa' }));
    expect(fn).toHaveBeenCalledTimes(3);
    soltar();
    anotar(st, 'b');
    window.dispatchEvent(new StorageEvent('storage', { key: COLA_BATERIA_KEY }));
    expect(fn).toHaveBeenCalledTimes(3);
  });
});
