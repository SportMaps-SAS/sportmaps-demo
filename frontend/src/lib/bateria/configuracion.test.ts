import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpcMock = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { rpc: (...a: unknown[]) => rpcMock(...a), from: vi.fn() },
}));

import type { Baremo } from './types';
import {
  cargarBaremo, cargarCategorias, combinarBaremo, guardarAjustes, guardarDefinicion, habilitar, limpiarPrueba,
  mensajeDeError, parsearBaremoPegado, solapesBaremo, validarCategorias, validarCortes, validarDefinicion,
  validarPrueba, type PruebaPayload,
} from './configuracion';

const base = (over: Partial<PruebaPayload> = {}): PruebaPayload => ({
  clave: 'saque', nombre: 'Saque', grupo: 'tecnica', calculo: 'aciertos', campos: [{ clave: 'z1', max: 5 }],
  reglas: {}, total: 20, unidad: '%', aplica_a: null, ...over,
});

describe('validarPrueba (espejo de los CHECK de bateria_pruebas)', () => {
  it('una prueba bien armada no tiene errores', () => {
    expect(validarPrueba(base())).toEqual([]);
  });

  it('aciertos y calidad_ponderada exigen total', () => {
    expect(validarPrueba(base({ total: null })).join()).toMatch(/total de intentos/);
    expect(validarPrueba(base({ calculo: 'calidad_ponderada', total: 0 })).join()).toMatch(/total de intentos/);
  });

  it('los demás cálculos NO llevan total (el CHECK es una igualdad)', () => {
    expect(validarPrueba(base({ grupo: 'fisica', calculo: 'repeticiones', unidad: 'rep', total: 20 })).join()).toMatch(/déjalo vacío/);
    expect(validarPrueba(base({ grupo: 'fisica', calculo: 'repeticiones', unidad: 'rep', total: null }))).toEqual([]);
  });

  it('diferencia exige reglas.ref, y no contra sí misma', () => {
    const salto = base({ clave: 'salto', grupo: 'medida', calculo: 'diferencia', unidad: 'cm', total: null });
    expect(validarPrueba(salto).join()).toMatch(/contra la que se resta/);
    expect(validarPrueba({ ...salto, reglas: { ref: 'alcance' } })).toEqual([]);
    expect(validarPrueba({ ...salto, reglas: { ref: 'salto' } }).join()).toMatch(/sí misma/);
  });

  it('clave ^[a-z][a-z0-9_]{1,40}$', () => {
    for (const mala of ['', 'a', 'Saque', '1saque', 'saque fuerte', 'sáque', 'x'.repeat(42)]) {
      expect(validarPrueba(base({ clave: mala })).length, mala).toBeGreaterThan(0);
    }
    for (const buena of ['ab', 'salto_carrera', 'v30', 'x'.repeat(41)]) {
      expect(validarPrueba(base({ clave: buena })), buena).toEqual([]);
    }
  });

  it('entre 1 y 12 campos, sin claves repetidas y con mín ≤ máx', () => {
    expect(validarPrueba(base({ campos: [] })).join()).toMatch(/al menos un dato/);
    const trece = Array.from({ length: 13 }, (_, i) => ({ clave: `c${i}`, max: 1 }));
    expect(validarPrueba(base({ campos: trece })).join()).toMatch(/Máximo 12/);
    const doce = trece.slice(0, 12);
    expect(validarPrueba(base({ campos: doce }))).toEqual([]);
    expect(validarPrueba(base({ campos: [{ clave: 'a' }, { clave: 'a' }] })).join()).toMatch(/repetida/);
    expect(validarPrueba(base({ campos: [{ clave: 'a', min: 5, max: 1 }] })).join()).toMatch(/mínimo pasa/);
    expect(validarPrueba(base({ campos: [{ clave: 'a', max: Number.NaN }] })).join()).toMatch(/tienen que ser números/);
  });

  it('las zonas de reglas.grupos necesitan campos de esa zona', () => {
    const lev = base({ calculo: 'calidad_ponderada', campos: [{ clave: 'd', grupo: 'z5', max: 7 }], reglas: { grupos: { z5: 7, z6: 6 } } });
    expect(validarPrueba(lev).join()).toMatch(/«z6» no tiene datos/);
  });
});

describe('validarDefinicion', () => {
  it('nombre, deporte, claves únicas y ref que exista', () => {
    const d = { nombre: 'Mi batería', sport_key: 'futbol', pruebas: [base()] };
    expect(validarDefinicion(d)).toEqual([]);
    expect(validarDefinicion({ ...d, nombre: 'ab' }).join()).toMatch(/3 a 120/);
    expect(validarDefinicion({ ...d, sport_key: 'Fútbol' }).join()).toMatch(/deporte/);
    expect(validarDefinicion({ ...d, pruebas: [] }).join()).toMatch(/entre 1 y 40/);
    expect(validarDefinicion({ ...d, pruebas: [base(), base()] }).join()).toMatch(/repetida en dos pruebas/);
    const salto = base({ clave: 'salto', grupo: 'medida', calculo: 'diferencia', unidad: 'cm', total: null, reglas: { ref: 'alcance' } });
    expect(validarDefinicion({ ...d, pruebas: [salto] }).join()).toMatch(/no está en la batería/);
  });

  it('cortes como en bateria_definiciones_cortes_check', () => {
    expect(validarCortes(0.75, 0.5)).toEqual([]);
    expect(validarCortes(1, 0.01)).toEqual([]);
    expect(validarCortes(0.5, 0.5).length).toBe(1);
    expect(validarCortes(1.1, 0.5).length).toBe(1);
    expect(validarCortes(0.75, 0).length).toBe(1);
  });
});

describe('parsearBaremoPegado', () => {
  const pruebas = [{ clave: 'abdominales', nombre: 'Abdominales (1 min)' }, { clave: 'flexiones', nombre: 'Flexiones' }];

  it('cada «edad desde» va hasta la siguiente − 1 y la última hasta 99; H = M y M = F', () => {
    const texto = [
      'Edad desde\tH mín\tH máx\tM mín\tM máx',
      '11\t27\t37\t24\t33',
      '12\t29\t39\t25\t34',
      '40\t20\t30\t15\t25',
    ].join('\n');
    const r = parsearBaremoPegado(texto, { pruebas: pruebas.slice(0, 1), fuente: 'PROESP-Br' });
    expect(r.errores).toEqual([]);
    expect(r.filas).toEqual([
      { prueba_clave: 'abdominales', sexo: 'M', edad_min: 11, edad_max: 11, medio_min: 27, medio_max: 37, fuente: 'PROESP-Br' },
      { prueba_clave: 'abdominales', sexo: 'F', edad_min: 11, edad_max: 11, medio_min: 24, medio_max: 33, fuente: 'PROESP-Br' },
      { prueba_clave: 'abdominales', sexo: 'M', edad_min: 12, edad_max: 39, medio_min: 29, medio_max: 39, fuente: 'PROESP-Br' },
      { prueba_clave: 'abdominales', sexo: 'F', edad_min: 12, edad_max: 39, medio_min: 25, medio_max: 34, fuente: 'PROESP-Br' },
      { prueba_clave: 'abdominales', sexo: 'M', edad_min: 40, edad_max: 99, medio_min: 20, medio_max: 30, fuente: 'PROESP-Br' },
      { prueba_clave: 'abdominales', sexo: 'F', edad_min: 40, edad_max: 99, medio_min: 15, medio_max: 25, fuente: 'PROESP-Br' },
    ]);
  });

  it('celdas vacías = sin baremo (no es fila); coma decimal; «40+»', () => {
    const texto = '5\t\t\t\t\r\n6\t3,5\t8\t\t\r\n40+\t1\t2\t1\t2';
    const r = parsearBaremoPegado(texto, { pruebas: pruebas.slice(0, 1), fuente: 'Tabla del club' });
    expect(r.errores).toEqual([]);
    expect(r.filas.map((f) => [f.sexo, f.edad_min, f.edad_max, f.medio_min])).toEqual([
      ['M', 6, 39, 3.5], ['M', 40, 99, 1], ['F', 40, 99, 1],
    ]);
  });

  it('varias pruebas: un bloque de 4 columnas por prueba, en el orden elegido', () => {
    const texto = '10\t1\t2\t3\t4\t5\t6\t7\t8';
    const r = parsearBaremoPegado(texto, { pruebas, fuente: 'Fuente X' });
    expect(r.pruebas).toEqual(['abdominales', 'flexiones']);
    expect(r.filas.map((f) => `${f.prueba_clave}.${f.sexo}=${f.medio_min}-${f.medio_max}`)).toEqual([
      'abdominales.M=1-2', 'abdominales.F=3-4', 'flexiones.M=5-6', 'flexiones.F=7-8',
    ]);
  });

  it('si el encabezado nombra las pruebas, manda el encabezado', () => {
    const texto = ['\tFlexiones\t\t\t\tAbdominales (1 min)', 'Edad desde\tH mín\tH máx\tM mín\tM máx\tH mín\tH máx\tM mín\tM máx', '10\t1\t2\t3\t4\t5\t6\t7\t8'].join('\n');
    const r = parsearBaremoPegado(texto, { pruebas, fuente: 'Fuente X' });
    expect(r.errores).toEqual([]);
    expect(r.filas[0]).toMatchObject({ prueba_clave: 'flexiones', medio_min: 1 });
    expect(r.filas[2]).toMatchObject({ prueba_clave: 'abdominales', medio_min: 5 });
  });

  it('errores: fuente, edades desordenadas, mín > máx, celda que no es número, falta una punta, más bloques que pruebas', () => {
    expect(parsearBaremoPegado('10\t1\t2\t1\t2', { pruebas, fuente: '' }).errores.join()).toMatch(/fuente/);
    expect(parsearBaremoPegado('12\t1\t2\t1\t2\n11\t1\t2\t1\t2', { pruebas, fuente: 'abc' }).errores.join()).toMatch(/menor a mayor/);
    expect(parsearBaremoPegado('12\t5\t2\t\t', { pruebas, fuente: 'abc' }).errores.join()).toMatch(/pasa del máximo/);
    expect(parsearBaremoPegado('12\tx\t2\t\t', { pruebas, fuente: 'abc' }).errores.join()).toMatch(/no es número/);
    expect(parsearBaremoPegado('12\t1\t\t\t', { pruebas, fuente: 'abc' }).errores.join()).toMatch(/falta el mínimo o el máximo/);
    expect(parsearBaremoPegado('12\t1\t2\t1\t2\t1\t2\t1\t2', { pruebas: pruebas.slice(0, 1), fuente: 'abc' }).errores.join()).toMatch(/bloque de columnas 2/);
    expect(parsearBaremoPegado('Edad\tH', { pruebas, fuente: 'abc' }).errores.join()).toMatch(/No encontramos filas/);
  });
});

describe('baremo: solapes y combinación', () => {
  it('detecta solapes por prueba y sexo, como bateria_cargar_baremo', () => {
    const f = (sexo: 'M' | 'F', a: number, b: number) => ({ prueba_clave: 'abd', sexo, edad_min: a, edad_max: b, medio_min: 1, medio_max: 2, fuente: 'abc' });
    expect(solapesBaremo([f('M', 5, 9), f('M', 10, 99), f('F', 5, 99)])).toEqual([]);
    expect(solapesBaremo([f('M', 5, 10), f('M', 10, 99)]).length).toBe(1);
  });

  it('lo pegado reemplaza su prueba completa y deja las demás (con su marca de SportMaps)', () => {
    const actual: Baremo[] = [
      { prueba_clave: 'abd', sexo: 'M', edad_min: 5, edad_max: 99, medio_min: 1, medio_max: 2, fuente: 'vieja', ajustado_por_sportmaps: false, nota: null },
      { prueba_clave: 'sent', sexo: 'M', edad_min: 17, edad_max: 29, medio_min: 41, medio_max: 57, fuente: 'Strassmann', ajustado_por_sportmaps: true, nota: 'R2' },
    ];
    const nuevo = [{ prueba_clave: 'abd', sexo: 'F' as const, edad_min: 5, edad_max: 99, medio_min: 3, medio_max: 4, fuente: 'nueva' }];
    const r = combinarBaremo(actual, nuevo, ['abd']);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ prueba_clave: 'sent', ajustado_por_sportmaps: true, nota: 'R2' });
    expect(r[1]).toMatchObject({ prueba_clave: 'abd', fuente: 'nueva' });
  });
});

describe('categorías', () => {
  it('rechaza solapes (vacío = sin límite) y años inválidos', () => {
    const ok = [
      { nombre: 'Minivoleibol', anio_desde: 2017, anio_hasta: null },
      { nombre: 'U13', anio_desde: 2015, anio_hasta: 2016 },
      { nombre: 'Mayores', anio_desde: null, anio_hasta: 2006 },
    ];
    expect(validarCategorias(ok)).toEqual([]);
    expect(validarCategorias([...ok, { nombre: 'U15', anio_desde: 2013, anio_hasta: 2015 }]).join()).toMatch(/comparten años/);
    expect(validarCategorias([{ nombre: 'X', anio_desde: null, anio_hasta: null }]).join()).toMatch(/al menos un año/);
    expect(validarCategorias([{ nombre: 'X', anio_desde: 2010, anio_hasta: 2009 }]).join()).toMatch(/«desde» va antes/);
    expect(validarCategorias([{ nombre: 'U13', anio_desde: 2015, anio_hasta: 2015 }, { nombre: 'u13', anio_desde: 2010, anio_hasta: 2010 }]).join()).toMatch(/repetida/);
  });
});

describe('wrappers de las RPC', () => {
  beforeEach(() => {
    rpcMock.mockReset();
    rpcMock.mockResolvedValue({ data: null, error: null });
  });

  it('guardarDefinicion manda p_school_id y p_payload con las pruebas limpias', async () => {
    rpcMock.mockResolvedValue({ data: { id: 'b1', version: 2, estado: 'borrador', version_subio: true }, error: null });
    const r = await guardarDefinicion('s1', {
      nombre: 'X batería', sport_key: 'futbol',
      pruebas: [base({ instructivo: '  ', aplica_a: [], campos: [{ clave: 'z1', etiqueta: '', max: 5 }] })],
    });
    expect(r.version_subio).toBe(true);
    const [fn, args] = rpcMock.mock.calls[0];
    expect(fn).toBe('bateria_guardar_definicion');
    expect(args.p_school_id).toBe('s1');
    expect(args.p_payload.pruebas[0]).toMatchObject({ instructivo: null, aplica_a: null, campos: [{ clave: 'z1', max: 5 }] });
    expect(args.p_payload.pruebas[0].campos[0]).not.toHaveProperty('etiqueta');
  });

  it('limpiarPrueba no inventa claves en los campos (si no, la base vería un cambio y subiría la versión)', () => {
    const campos = [{ clave: 'dp', etiqueta: 'Doble positiva', max: 20, peso: 1 }, { clave: 'p', max: 20, peso: 0.5 }];
    expect(limpiarPrueba(base({ calculo: 'calidad_ponderada', campos })).campos).toEqual(campos);
    expect(limpiarPrueba(base({ grupo: 'fisica', calculo: 'repeticiones', total: 20 })).total).toBeNull();
  });

  it('habilitar, guardarAjustes, cargarBaremo y cargarCategorias usan los nombres de parámetro de la base', async () => {
    await habilitar('s1', true);
    await guardarAjustes('b1', { corte_alto: 0.8 });
    await cargarBaremo('b1', []);
    await cargarCategorias('s1', 'voleibol', 2027, [{ nombre: ' U13 ', anio_desde: 2015, anio_hasta: 2016, fuente: '' }]);
    expect(rpcMock.mock.calls.map((c) => c[0])).toEqual([
      'bateria_habilitar', 'bateria_guardar_ajustes', 'bateria_cargar_baremo', 'bateria_cargar_categorias',
    ]);
    expect(rpcMock.mock.calls[0][1]).toEqual({ p_school_id: 's1', p_valor: true });
    expect(rpcMock.mock.calls[1][1]).toEqual({ p_bateria_id: 'b1', p_datos: { corte_alto: 0.8 } });
    expect(rpcMock.mock.calls[2][1]).toEqual({ p_bateria_id: 'b1', p_filas: [] });
    expect(rpcMock.mock.calls[3][1]).toEqual({
      p_school_id: 's1', p_sport: 'voleibol', p_temporada: 2027,
      p_filas: [{ nombre: 'U13', anio_desde: 2015, anio_hasta: 2016, fuente: null }],
    });
  });

  it('un error de la RPC llega como Error con su clave', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'clave_repetida: saque' } });
    await expect(guardarDefinicion('s1', { nombre: 'abc', sport_key: 'futbol', pruebas: [base()] })).rejects.toThrow('clave_repetida');
  });
});

describe('mensajeDeError', () => {
  it('traduce los errores de configuración y cae en los de api.ts', () => {
    expect(mensajeDeError(new Error('clave_repetida: saque'))).toMatch(/misma clave/);
    expect(mensajeDeError(new Error('payload_invalido'))).toMatch(/no llegaron bien/);
    expect(mensajeDeError(new Error('pruebas_requeridas: entre 1 y 40'))).toMatch(/entre 1 y 40/);
    expect(mensajeDeError(new Error('baremo_edades_solapadas'))).toMatch(/edades que se cruzan/);
    expect(mensajeDeError(new Error('categorias_solapadas'))).toMatch(/comparten años/);
    expect(mensajeDeError(new Error('escuela_sin_ajustes'))).toMatch(/ajustes/);
    expect(mensajeDeError(new Error('Could not find the function public.bateria_habilitar'))).toMatch(/todavía no está disponible/);
    expect(mensajeDeError(new Error('solo_admin'))).toMatch(/administrador/);
    expect(mensajeDeError(new Error('Failed to fetch'))).toMatch(/Revisa tu internet/);
  });
});
