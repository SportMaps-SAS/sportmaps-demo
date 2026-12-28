import { describe, it, expect } from 'vitest';
import type { Posicion, Prueba } from '@/lib/bateria/types';
import {
  avanceGrupo, avisoLinea, claveModoVista, claveSoloFaltan, claveUltimaPrueba, faltaEnPrueba, filtrarFaltantes,
  grupoAbiertoInicial, guardarPref, leerPref, modoVistaInicial, pruebaLista, siglaPosicion, siguientePendiente,
  textoAvanceGrupo,
} from './canchaVista';

const P = (x: Partial<Prueba>): Prueba => ({
  id: 'x', clave: 'x', nombre: 'X', grupo: 'tecnica', calculo: 'aciertos', campos: [{ clave: 'v', max: 5 }],
  total: null, unidad: '%', aplica_a: null, orden: 1, bateria_id: 'b', reglas: {}, por_posicion: {},
  instructivo: null, montaje_url: null, activo: true, ...x,
} as Prueba);
const armado = P({ clave: 'armado', aplica_a: ['armador'] });
const saque = P({ clave: 'saque' });
const datos = (posicionKey: string | null, sexo: 'F' | 'M' | null = 'F') => ({ posicionKey, sexo, edad: 12 });
const ev = (id: string) => ({ subject_type: 'child' as const, subject_id: id });

describe('avance por grupo', () => {
  it('lista = todos los que la hacen la tienen anotada; nadie la hace no cuenta', () => {
    expect(pruebaLista({ anotados: 3, total: 3 })).toBe(true);
    expect(pruebaLista({ anotados: 2, total: 3 })).toBe(false);
    expect(pruebaLista({ anotados: 0, total: 0 })).toBe(false);
    const a = avanceGrupo([{ anotados: 3, total: 3 }, { anotados: 1, total: 3 }, { anotados: 0, total: 0 }]);
    expect(a).toEqual({ listas: 1, total: 2 });
    expect(textoAvanceGrupo(a)).toBe('1 de 2 listas');
    expect(textoAvanceGrupo({ listas: 6, total: 6 })).toBe('Todas listas');
    expect(textoAvanceGrupo({ listas: 0, total: 1 })).toBe('0 de 1 lista');
    expect(textoAvanceGrupo({ listas: 0, total: 0 })).toBe('Nadie las hace');
  });

  it('abre el de la última prueba si le falta algo; si no, el primero pendiente; uno solo', () => {
    const g = [
      { grupo: 'tecnica' as const, pendiente: false },
      { grupo: 'fisica' as const, pendiente: true },
      { grupo: 'medida' as const, pendiente: true },
    ];
    expect(grupoAbiertoInicial(g, null)).toBe('fisica');
    expect(grupoAbiertoInicial(g, 'medida')).toBe('medida');
    expect(grupoAbiertoInicial(g, 'tecnica')).toBe('fisica');
    const listos = g.map((x) => ({ ...x, pendiente: false }));
    expect(grupoAbiertoInicial(listos, 'medida')).toBe('medida');
    expect(grupoAbiertoInicial(listos, null)).toBeNull();
  });
});

describe('solo los que faltan', () => {
  it('no hacerla no es faltar; sin posición sí falta; con un número ya no falta', () => {
    expect(faltaEnPrueba(armado, datos('punta'), undefined)).toBe(false);
    expect(faltaEnPrueba(armado, datos(null), undefined)).toBe(true);
    expect(faltaEnPrueba(saque, datos('punta'), { valores: {}, observacion: 'lesión' })).toBe(true);
    expect(faltaEnPrueba(saque, datos('punta'), { valores: { v: 0 }, observacion: null })).toBe(false);
  });

  it('esconde a los anotados pero retiene los que se tocaron en esta pasada', () => {
    const lista = [ev('a'), ev('b'), ev('c')];
    const faltan = new Set(['child:a']);
    const r = filtrarFaltantes(lista, (k) => faltan.has(k), new Set(['child:c']));
    expect(r.map((e) => e.subject_id)).toEqual(['a', 'c']);
    expect(filtrarFaltantes(lista, () => false, new Set())).toEqual([]);
  });

  it('siguiente pendiente: después del actual, da la vuelta, nunca el mismo', () => {
    const claves = ['a', 'b', 'c', 'd'];
    const faltan = new Set(['a', 'c']);
    const f = (k: string) => faltan.has(k);
    expect(siguientePendiente(claves, 'a', f)).toBe('c');
    expect(siguientePendiente(claves, 'c', f)).toBe('a');
    expect(siguientePendiente(claves, 'd', f)).toBe('a');
    expect(siguientePendiente(claves, null, f)).toBe('a');
    expect(siguientePendiente(claves, 'a', (k) => k === 'a')).toBeNull();
    expect(siguientePendiente([], null, f)).toBeNull();
  });
});

describe('vista compacta', () => {
  it('por defecto compacta con más de 8; lo elegido manda', () => {
    expect(modoVistaInicial(null, 8)).toBe('completa');
    expect(modoVistaInicial(null, 9)).toBe('compacta');
    expect(modoVistaInicial('completa', 40)).toBe('completa');
    expect(modoVistaInicial('compacta', 3)).toBe('compacta');
    expect(modoVistaInicial('basura', 3)).toBe('completa');
  });

  it('la línea muestra lo que bloquea: error, posición, sexo (no si no la hace o está cerrado)', () => {
    expect(avisoLinea({ prueba: saque, datos: datos('punta', null), hayError: true, cerrado: false })).toBe('error');
    expect(avisoLinea({ prueba: armado, datos: datos(null), hayError: false, cerrado: false })).toBe('falta_posicion');
    expect(avisoLinea({ prueba: saque, datos: datos('punta', null), hayError: false, cerrado: false })).toBe('falta_sexo');
    expect(avisoLinea({ prueba: armado, datos: datos('punta', null), hayError: false, cerrado: false })).toBeNull();
    expect(avisoLinea({ prueba: saque, datos: datos('punta', null), hayError: false, cerrado: true })).toBeNull();
    expect(avisoLinea({ prueba: saque, datos: datos('punta'), hayError: false, cerrado: false })).toBeNull();
  });

  it('sigla corta de la posición', () => {
    const pos: Posicion[] = [{ position_key: 'armador', sigla: 'PAS', nombre: 'Pasador', orden: 1 }];
    expect(siglaPosicion(pos, 'armador')).toBe('PAS');
    expect(siglaPosicion(pos, 'otra')).toBe('otra');
    expect(siglaPosicion(pos, null)).toBeNull();
  });
});

describe('preferencias', () => {
  it('claves con el usuario adentro (teléfono compartido)', () => {
    expect(claveUltimaPrueba('u1', 'j1')).toBe('sm.bateria.ultima.u1.j1');
    expect(claveUltimaPrueba(null, 'j1')).toBe('sm.bateria.ultima.anon.j1');
    expect(claveSoloFaltan('u1')).toBe('sm.bateria.soloFaltan.u1');
    expect(claveModoVista('u2')).toBe('sm.bateria.vista.u2');
  });

  it('leer/guardar no revientan sin almacenamiento', () => {
    const m = new Map<string, string>();
    const almacen = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    guardarPref('k', 'v', almacen);
    expect(leerPref('k', almacen)).toBe('v');
    const roto = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
    expect(() => guardarPref('k', 'v', roto)).not.toThrow();
    expect(leerPref('k', roto)).toBeNull();
    expect(leerPref('k', null)).toBeNull();
  });
});
