import { describe, expect, it } from 'vitest';
import { copiarPlantilla, PLANTILLAS } from './plantillas';
import { validarDefinicion, validarPrueba } from './configuracion';

/**
 * Estructura de la batería sembrada para el primer club (migración 20261203154948,
 * §9 Siembra): clave → [cálculo, claves de campos, total, aplica_a, reglas].
 * La plantilla de voleibol tiene que dar EXACTAMENTE esto (los textos no).
 */
const ESTRUCTURA_VOLEIBOL: Record<string, [string, string[], number | null, string[] | null, Record<string, unknown>]> = {
  saque: ['aciertos', ['z1', 'z6', 'z5', 'adelante'], 20, null, {}],
  recepcion: ['calidad_ponderada', ['dp', 'p', 'e'], 20, null, {}],
  armado: ['aciertos', ['z4', 'z3', 'z2'], 20, ['armador'], {}],
  levantada: ['calidad_ponderada', ['dentro_z5', 'cerca_z5', 'dentro_z6', 'cerca_z6', 'dentro_z1', 'cerca_z1'], 20, ['punta', 'central', 'opuesto', 'libero'], { grupos: { z5: 7, z6: 6, z1: 7 } }],
  ataque: ['aciertos', ['si'], 20, ['armador', 'punta', 'central', 'opuesto'], {}],
  defensa: ['calidad_ponderada', ['positiva', 'exclamativa'], 20, null, {}],
  abdominales: ['repeticiones', ['valor'], null, null, {}],
  flexiones: ['repeticiones', ['valor'], null, null, {}],
  lumbares: ['repeticiones', ['valor'], null, null, {}],
  sentadillas: ['repeticiones', ['valor'], null, null, {}],
  flexibilidad: ['mejor_intento', ['intento_1', 'intento_2'], null, null, {}],
  estatura: ['medida', ['valor'], null, null, {}],
  alcance: ['medida', ['derecha', 'izquierda'], null, null, { ref: 'estatura' }],
  salto_estatico: ['diferencia', ['altura'], null, null, { ref: 'alcance' }],
  salto_carrera: ['diferencia', ['intento_1', 'intento_2'], null, null, { ref: 'alcance' }],
  salto_bloqueo: ['diferencia', ['intento_1', 'intento_2'], null, null, { ref: 'alcance' }],
};

/** Frases del manual del club: NO pueden estar en la plantilla (D10). */
const TEXTOS_DEL_CLUB = [
  'Cancha de enfrente', 'cuadro de 4 m', 'Blancos de 1,5 m', 'Dos entrenadores en cajón', 'diagonal larga',
  'Silla sin brazos contra la pared', 'borde en la cadera', 'Anote',
];

describe('plantilla «Voleibol técnico y físico»', () => {
  const p = PLANTILLAS.find((x) => x.id === 'voleibol_tecnico_fisico')!;

  it('tiene las 16 pruebas del primer club, en su orden, con la misma estructura', () => {
    expect(p.payload.pruebas.map((x) => x.clave)).toEqual(Object.keys(ESTRUCTURA_VOLEIBOL));
    for (const prueba of p.payload.pruebas) {
      const [calculo, campos, total, aplica, reglas] = ESTRUCTURA_VOLEIBOL[prueba.clave];
      expect(prueba.calculo, prueba.clave).toBe(calculo);
      expect(prueba.campos.map((c) => c.clave), prueba.clave).toEqual(campos);
      expect(prueba.total ?? null, prueba.clave).toBe(total);
      expect(prueba.aplica_a ?? null, prueba.clave).toEqual(aplica);
      expect(prueba.reglas ?? {}, prueba.clave).toEqual(reglas);
    }
    expect(p.payload.pruebas.map((x) => x.orden)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
  });

  it('mismos máximos y pesos que la siembra (recepción y levantada)', () => {
    const rec = p.payload.pruebas.find((x) => x.clave === 'recepcion')!;
    expect(rec.campos.map((c) => [c.max, c.peso])).toEqual([[20, 1], [20, 0.5], [20, 0.5]]);
    const lev = p.payload.pruebas.find((x) => x.clave === 'levantada')!;
    expect(lev.campos.map((c) => [c.max, c.peso, c.grupo])).toEqual([
      [7, 1, 'z5'], [7, 0.5, 'z5'], [6, 1, 'z6'], [6, 0.5, 'z6'], [7, 1, 'z1'], [7, 0.5, 'z1'],
    ]);
    const flex = p.payload.pruebas.find((x) => x.clave === 'flexibilidad')!;
    expect(flex.campos.every((c) => c.min === -50 && c.max === 60)).toBe(true);
  });

  it('instructivos propios: ninguno copia el manual del club (D10) y todos existen', () => {
    for (const prueba of p.payload.pruebas) {
      expect(prueba.instructivo, prueba.clave).toBeTruthy();
      for (const frase of TEXTOS_DEL_CLUB) expect(prueba.instructivo, `${prueba.clave}: ${frase}`).not.toContain(frase);
    }
  });

  it('pasa las validaciones de la base', () => {
    expect(validarDefinicion(p.payload)).toEqual([]);
  });
});

describe('plantilla «Físicas generales»', () => {
  const p = PLANTILLAS.find((x) => x.id === 'fisicas_generales')!;

  it('trae las 7 pruebas, sin posiciones y sin total', () => {
    expect(p.payload.pruebas.map((x) => x.clave)).toEqual([
      'abdominales', 'flexiones', 'sentadillas', 'flexibilidad', 'salto_largo', 'velocidad_30m', 'estatura',
    ]);
    for (const prueba of p.payload.pruebas) {
      expect(prueba.aplica_a ?? null).toBeNull();
      expect(prueba.total ?? null).toBeNull();
      expect(validarPrueba(prueba), prueba.clave).toEqual([]);
    }
  });

  it('velocidad va como medida (menos es mejor: no se nivela con el baremo, que premia lo alto)', () => {
    const v = p.payload.pruebas.find((x) => x.clave === 'velocidad_30m')!;
    expect(v.grupo).toBe('medida');
    expect(v.unidad).toBe('s');
  });

  it('pasa las validaciones de la base', () => {
    expect(validarDefinicion(p.payload)).toEqual([]);
  });
});

describe('copiarPlantilla', () => {
  it('devuelve una copia (no muta la constante) con nombre y deporte nuevos', () => {
    const c = copiarPlantilla('fisicas_generales', { nombre: 'Físicas fútbol', sport_key: 'futbol' });
    c.pruebas[0].nombre = 'cambiado';
    expect(c.nombre).toBe('Físicas fútbol');
    expect(c.sport_key).toBe('futbol');
    expect(PLANTILLAS[1].payload.pruebas[0].nombre).not.toBe('cambiado');
    expect(copiarPlantilla('voleibol_tecnico_fisico', { nombre: '' }).nombre).toBe('Voleibol técnico y físico');
  });
});
