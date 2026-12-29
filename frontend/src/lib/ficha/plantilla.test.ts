import { describe, expect, it } from 'vitest';
import {
  atributoNuevo, claveDesdeNombre, fijosDelDeporte, mensajeErrorPlantilla, payloadAjustar, plantillaCambio,
  plantillaDeFilas, validarPlantilla, type AtributoEditable, type FilaAtributoDb,
} from './plantilla';

const ESC = 'escuela-1';
const fila = (o: Partial<FilaAtributoDb>): FilaAtributoDb => ({
  school_id: null, sport_key: 'futbol', position_key: 'volante', attr_key: 'pase', nombre: 'Pase', descripcion: null,
  peso: 1, orden: 0, activo: true, tipo: 'tecnico', fijo_en_todas: false, guia_por_nivel: null, ...o,
});
const attr = (o: Partial<AtributoEditable> = {}): AtributoEditable => ({
  attr_key: 'pase', nombre: 'Pase', descripcion: '', peso: 1, activo: true, tipo: 'tecnico', fijo_en_todas: false,
  guia: { inicial: '', en_proceso: '', logrado: '', destacado: '' }, ...o,
});

describe('plantillaDeFilas', () => {
  const filas = [
    fila({ attr_key: 'pase', orden: 2 }),
    fila({ attr_key: 'vision', nombre: 'Visión', orden: 1 }),
    fila({ school_id: ESC, attr_key: 'remate_propio', nombre: 'Remate', orden: 0, activo: false }),
    fila({ position_key: 'delantero', attr_key: 'remate' }),
  ];

  it('sin filas del club usa SportMaps, ordenado', () => {
    const r = plantillaDeFilas(filas, ESC, 'futbol', 'delantero');
    expect(r.delClub).toBe(false);
    expect(r.atributos.map((a) => a.attr_key)).toEqual(['remate']);
  });

  it('con ALGUNA fila del club (aunque esté inactiva) usa solo las del club', () => {
    const r = plantillaDeFilas(filas, ESC, 'futbol', 'volante');
    expect(r.delClub).toBe(true);
    expect(r.atributos.map((a) => a.attr_key)).toEqual(['remate_propio']);
    expect(r.atributos[0].activo).toBe(false);
  });

  it('filas de otra escuela no cuentan; guía y peso se normalizan', () => {
    const r = plantillaDeFilas(
      [fila({ school_id: 'otra', attr_key: 'x' }), fila({ attr_key: 'y', peso: '1.50', guia_por_nivel: { logrado: 'Bien' }, tipo: 'raro' })],
      ESC, 'futbol', 'volante',
    );
    expect(r.atributos).toHaveLength(1);
    expect(r.atributos[0]).toMatchObject({ attr_key: 'y', peso: 1.5, tipo: 'otro' });
    expect(r.atributos[0].guia).toEqual({ inicial: '', en_proceso: '', logrado: 'Bien', destacado: '' });
  });
});

describe('claveDesdeNombre / atributoNuevo', () => {
  it('quita tildes y signos, evita choques y cumple el patrón de la base', () => {
    expect(claveDesdeNombre('Pase corto', [])).toBe('pase_corto');
    expect(claveDesdeNombre('  ¡Visión de juego! ', [])).toBe('vision_de_juego');
    expect(claveDesdeNombre('Pase', ['pase', 'pase_2'])).toBe('pase_3');
    expect(claveDesdeNombre('7 metros', [])).toMatch(/^[a-z][a-z0-9_]{1,40}$/);
    expect(claveDesdeNombre('???', [])).toBe('atributo');
    expect(claveDesdeNombre('x'.repeat(80), [])).toMatch(/^[a-z][a-z0-9_]{1,40}$/);
  });
  it('un atributo nuevo nace activo, peso 1 y no fijo', () => {
    expect(atributoNuevo('Saque', ['pase'])).toMatchObject({ attr_key: 'saque', nombre: 'Saque', peso: 1, activo: true, fijo_en_todas: false });
  });
});

describe('validarPlantilla (espejo de la RPC)', () => {
  const posicion = { esComun: false, fijosDelDeporte: 0 };
  it('lista vacía = volver a SportMaps: válida', () => {
    expect(validarPlantilla([], posicion)).toEqual([]);
  });
  it('una posición válida no da errores', () => {
    expect(validarPlantilla([attr(), attr({ attr_key: 'b', nombre: 'B' })], posicion)).toEqual([]);
  });
  it('pide nombre, sin repetidos, peso 0–10 y guías de hasta 140', () => {
    const e = validarPlantilla([
      attr({ nombre: ' ' }), attr({ attr_key: 'pase', nombre: 'Repetido' }),
      attr({ attr_key: 'c', nombre: 'C', peso: 11, guia: { inicial: 'x'.repeat(141), en_proceso: '', logrado: '', destacado: '' } }),
    ], posicion);
    expect(e.join(' | ')).toMatch(/necesitan un nombre/);
    expect(e.join(' | ')).toMatch(/Repetido.*repetido/);
    expect(e.join(' | ')).toMatch(/peso va de 0 a 10/);
    expect(e.join(' | ')).toMatch(/guía de «Inicial» pasa de 140/);
  });
  it('activos + fijos del deporte ≤ 8', () => {
    const nueve = Array.from({ length: 6 }, (_, i) => attr({ attr_key: `a${i}`, nombre: `A${i}` }));
    expect(validarPlantilla(nueve, { esComun: false, fijosDelDeporte: 2 })).toEqual([]);
    expect(validarPlantilla(nueve, { esComun: false, fijosDelDeporte: 3 }).join()).toMatch(/pasan de 8/);
    // los inactivos no cuentan
    expect(validarPlantilla([...nueve, attr({ attr_key: 'z', nombre: 'Z', activo: false })], { esComun: false, fijosDelDeporte: 2 })).toEqual([]);
  });
  it('al menos un activo y al menos uno con peso', () => {
    expect(validarPlantilla([attr({ activo: false })], posicion).join()).toMatch(/al menos un atributo activo\./i);
    expect(validarPlantilla([attr({ peso: 0 })], posicion).join()).toMatch(/pesar más de 0/);
  });
  it('comunes: máximo 3 fijos, y los comunes no exigen peso ni activos', () => {
    const fijos = (n: number) => Array.from({ length: n }, (_, i) => attr({ attr_key: `f${i}`, nombre: `F${i}`, fijo_en_todas: true }));
    expect(validarPlantilla(fijos(3), { esComun: true, fijosDelDeporte: 0 })).toEqual([]);
    expect(validarPlantilla(fijos(4), { esComun: true, fijosDelDeporte: 0 }).join()).toMatch(/3 atributos fijos/);
    expect(validarPlantilla([attr({ activo: false, peso: 0 })], { esComun: true, fijosDelDeporte: 0 })).toEqual([]);
  });
});

describe('payloadAjustar y cambios', () => {
  it('manda orden por posición, texto recortado y guía solo con los niveles escritos', () => {
    const p = payloadAjustar([
      attr({ nombre: ' Pase ', descripcion: ' ', guia: { inicial: '', en_proceso: '', logrado: ' Conecta ', destacado: '' } }),
      attr({ attr_key: 'b', nombre: 'B', activo: false }),
    ], false);
    expect(p[0]).toEqual({
      attr_key: 'pase', nombre: 'Pase', descripcion: null, peso: 1, orden: 0, activo: true, tipo: 'tecnico', guia_por_nivel: { logrado: 'Conecta' },
    });
    expect(p[1]).toMatchObject({ orden: 1, activo: false, guia_por_nivel: null });
    expect('fijo_en_todas' in p[0]).toBe(false);
  });
  it('en los comunes manda fijo_en_todas', () => {
    expect(payloadAjustar([attr({ fijo_en_todas: true })], true)[0].fijo_en_todas).toBe(true);
  });
  it('plantillaCambio ignora espacios y detecta lo real', () => {
    const o = [attr()];
    expect(plantillaCambio(o, [attr({ nombre: 'Pase ' })], false)).toBe(false);
    expect(plantillaCambio(o, [attr({ peso: 2 })], false)).toBe(true);
    expect(plantillaCambio(o, [], false)).toBe(true);
  });
  it('fijosDelDeporte cuenta solo activos y fijos', () => {
    expect(fijosDelDeporte([attr({ fijo_en_todas: true }), attr({ fijo_en_todas: true, activo: false }), attr()])).toBe(1);
  });
});

describe('mensajeErrorPlantilla', () => {
  it('traduce los códigos de la RPC', () => {
    expect(mensajeErrorPlantilla({ message: 'entre_1_y_8_atributos_activos (hay 9 propios + 0 fijos)' })).toMatch(/entre 1 y 8/);
    expect(mensajeErrorPlantilla({ message: 'permission denied for function' })).toMatch(/No tienes permiso/);
    expect(mensajeErrorPlantilla({ message: 'maximo_3_atributos_fijos (hay 4)' })).toMatch(/3 atributos fijos/);
    expect(mensajeErrorPlantilla(new Error('algo raro'))).toMatch(/No pudimos guardar/);
  });
});
