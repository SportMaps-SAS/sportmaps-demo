/**
 * calculo.ts contra los casos del Excel de Monster (spec §3) y contra la lógica de
 * bateria_calcular_resultado() / bateria_nivel() / _bateria_validar_valores() de la
 * migración 20261203154948.
 *
 * `pruebasMonster` copia TAL CUAL los 16 INSERT de bateria_pruebas de la siembra de
 * Monster (clave, nombre, grupo, cálculo, campos, reglas, total, aplica_a, orden): si
 * la migración cambia, este fixture tiene que cambiar con ella.
 */
import { describe, it, expect } from 'vitest';
import {
  aplicaA, calcularPrueba, calcularResultado, calificar, edadA, nivelPorBaremo, normalizarSexo, pct, validarValores,
} from './calculo';
import type { Baremo, Bateria, CampoPrueba, GrupoPrueba, Prueba, ReglasPrueba, TipoCalculo, Valores } from './types';

const TODOS_MENOS_PASADOR = ['punta', 'central', 'opuesto', 'libero'];

function prueba(
  clave: string, nombre: string, grupo: GrupoPrueba, calculo: TipoCalculo, campos: string, reglas: string,
  total: number | null, unidad: Prueba['unidad'], aplica_a: string[] | null, orden: number,
): Prueba {
  return {
    id: `p-${clave}`, bateria_id: 'bat-monster', clave, nombre, grupo, calculo,
    campos: JSON.parse(campos) as CampoPrueba[], reglas: JSON.parse(reglas) as ReglasPrueba,
    total, unidad, aplica_a, por_posicion: {}, instructivo: null, montaje_url: null, orden, activo: true,
  };
}

// Copia exacta de la siembra (20261203154948, líneas 1641–1704).
const pruebasMonster: Prueba[] = [
  prueba('saque', 'Saque con dirección', 'tecnica', 'aciertos',
    '[{"clave":"z1","etiqueta":"Zona 1","max":5},{"clave":"z6","etiqueta":"Zona 6","max":5},{"clave":"z5","etiqueta":"Zona 5","max":5},{"clave":"adelante","etiqueta":"Adelante 2-3-4","max":5}]',
    '{}', 20, '%', null, 1),
  prueba('recepcion', 'Recepción', 'tecnica', 'calidad_ponderada',
    '[{"clave":"dp","etiqueta":"Doble positiva (DP)","max":20,"peso":1},{"clave":"p","etiqueta":"Positiva (P)","max":20,"peso":0.5},{"clave":"e","etiqueta":"Exclamativa (E)","max":20,"peso":0.5}]',
    '{}', 20, '%', null, 2),
  prueba('armado', 'Armado', 'tecnica', 'aciertos',
    '[{"clave":"z4","etiqueta":"Zona 4","max":7},{"clave":"z3","etiqueta":"Zona 3","max":6},{"clave":"z2","etiqueta":"Zona 2","max":7}]',
    '{}', 20, '%', ['armador'], 3),
  prueba('levantada', 'Levantada', 'tecnica', 'calidad_ponderada',
    '[{"clave":"dentro_z5","etiqueta":"Desde zona 5 · dentro","max":7,"peso":1,"grupo":"z5"},{"clave":"cerca_z5","etiqueta":"Desde zona 5 · cerca","max":7,"peso":0.5,"grupo":"z5"},{"clave":"dentro_z6","etiqueta":"Desde zona 6 · dentro","max":6,"peso":1,"grupo":"z6"},{"clave":"cerca_z6","etiqueta":"Desde zona 6 · cerca","max":6,"peso":0.5,"grupo":"z6"},{"clave":"dentro_z1","etiqueta":"Desde zona 1 · dentro","max":7,"peso":1,"grupo":"z1"},{"clave":"cerca_z1","etiqueta":"Desde zona 1 · cerca","max":7,"peso":0.5,"grupo":"z1"}]',
    '{"grupos":{"z5":7,"z6":6,"z1":7}}', 20, '%', TODOS_MENOS_PASADOR, 4),
  prueba('ataque', 'Ataque', 'tecnica', 'aciertos',
    '[{"clave":"si","etiqueta":"Remates en la zona SÍ","max":20}]',
    '{}', 20, '%', ['armador', 'punta', 'central', 'opuesto'], 5),
  prueba('defensa', 'Defensa', 'tecnica', 'calidad_ponderada',
    '[{"clave":"positiva","etiqueta":"Positiva","max":20,"peso":1},{"clave":"exclamativa","etiqueta":"Exclamativa","max":20,"peso":0.5}]',
    '{}', 20, '%', null, 6),
  prueba('abdominales', 'Abdominales (1 min)', 'fisica', 'repeticiones',
    '[{"clave":"valor","etiqueta":"Repeticiones","max":150}]', '{}', null, 'rep', null, 7),
  prueba('flexiones', 'Flexiones de brazos (1 min)', 'fisica', 'repeticiones',
    '[{"clave":"valor","etiqueta":"Repeticiones","max":150}]', '{}', null, 'rep', null, 8),
  prueba('lumbares', 'Lumbares (1 min)', 'fisica', 'repeticiones',
    '[{"clave":"valor","etiqueta":"Repeticiones","max":150}]', '{}', null, 'rep', null, 9),
  prueba('sentadillas', 'Sentadillas (1 min)', 'fisica', 'repeticiones',
    '[{"clave":"valor","etiqueta":"Repeticiones","max":150}]', '{}', null, 'rep', null, 10),
  prueba('flexibilidad', 'Flexibilidad', 'fisica', 'mejor_intento',
    '[{"clave":"intento_1","etiqueta":"Intento 1 (cm)","min":-50,"max":60},{"clave":"intento_2","etiqueta":"Intento 2 (cm)","min":-50,"max":60}]',
    '{}', null, 'cm', null, 11),
  prueba('estatura', 'Estatura', 'medida', 'medida',
    '[{"clave":"valor","etiqueta":"Estatura (cm)","min":60,"max":230}]', '{}', null, 'cm', null, 12),
  prueba('alcance', 'Alcance', 'medida', 'medida',
    '[{"clave":"derecha","etiqueta":"Alcance derecha (cm)","min":80,"max":330},{"clave":"izquierda","etiqueta":"Alcance izquierda (cm)","min":80,"max":330}]',
    '{"ref":"estatura"}', null, 'cm', null, 13),
  prueba('salto_estatico', 'Salto estático', 'medida', 'diferencia',
    '[{"clave":"altura","etiqueta":"Altura que tocó (cm)","min":80,"max":420}]',
    '{"ref":"alcance"}', null, 'cm', null, 14),
  prueba('salto_carrera', 'Salto con carrera', 'medida', 'diferencia',
    '[{"clave":"intento_1","etiqueta":"Intento 1 (cm)","min":80,"max":420},{"clave":"intento_2","etiqueta":"Intento 2 (cm)","min":80,"max":420}]',
    '{"ref":"alcance"}', null, 'cm', null, 15),
  prueba('salto_bloqueo', 'Salto de bloqueo', 'medida', 'diferencia',
    '[{"clave":"intento_1","etiqueta":"Intento 1 (cm)","min":80,"max":420},{"clave":"intento_2","etiqueta":"Intento 2 (cm)","min":80,"max":420}]',
    '{"ref":"alcance"}', null, 'cm', null, 16),
];

const P = Object.fromEntries(pruebasMonster.map((x) => [x.clave, x])) as Record<string, Prueba>;

function baremo(prueba_clave: string, sexo: 'M' | 'F', edad_min: number, edad_max: number, medio_min: number, medio_max: number): Baremo {
  return { prueba_clave, sexo, edad_min, edad_max, medio_min, medio_max, fuente: 'fixture', ajustado_por_sportmaps: false, nota: null };
}

// Subconjunto del baremo sembrado (mismas filas que la migración).
const baremosMonster: Baremo[] = [
  baremo('abdominales', 'M', 12, 12, 29, 39),
  baremo('abdominales', 'F', 12, 12, 23, 34),
  baremo('abdominales', 'M', 6, 6, 18, 27),
  baremo('flexiones', 'M', 12, 12, 10, 20),
  baremo('lumbares', 'M', 11, 11, 34, 56),
  baremo('lumbares', 'M', 12, 12, 34, 56),
  baremo('sentadillas', 'M', 12, 12, 55, 65),
  baremo('sentadillas', 'M', 17, 17, 41, 57),
  baremo('sentadillas', 'F', 17, 17, 39, 55),
  baremo('flexibilidad', 'M', 12, 12, -10, 6),
];

const bateriaMonster: Pick<Bateria, 'corte_alto' | 'corte_bajo' | 'formula_fisico'> = {
  corte_alto: 0.75, corte_bajo: 0.5, formula_fisico: 'con_nivel',
};

const valorDe = (clave: string, v: Valores) => calcularPrueba(P[clave], v).valor;

describe('técnicas: «% bien» de los ejemplos del Excel (spec §3.2)', () => {
  it('saque 4·3·2·5 = 0,70 (MEDIO)', () => {
    const v = valorDe('saque', { z1: 4, z6: 3, z5: 2, adelante: 5 });
    expect(v).toBeCloseTo(0.7, 10);
    expect(calificar(v, 0.75, 0.5)).toBe('medio');
  });
  it('recepción DP 8, P 6, E 2 = (8 + 3 + 1) ÷ 20 = 0,60', () => {
    expect(valorDe('recepcion', { dp: 8, p: 6, e: 2 })).toBeCloseTo(0.6, 10);
  });
  it('armado 6·5·6 = 0,85 (ALTO)', () => {
    const v = valorDe('armado', { z4: 6, z3: 5, z2: 6 });
    expect(v).toBeCloseTo(0.85, 10);
    expect(calificar(v, 0.75, 0.5)).toBe('alto');
  });
  it('levantada dentro 3·2·4, cerca 2·2·1 = (9 + 2,5) ÷ 20 = 0,575', () => {
    expect(valorDe('levantada', {
      dentro_z5: 3, dentro_z6: 2, dentro_z1: 4, cerca_z5: 2, cerca_z6: 2, cerca_z1: 1,
    })).toBeCloseTo(0.575, 10);
  });
  it('ataque 12 = 0,60', () => {
    expect(valorDe('ataque', { si: 12 })).toBeCloseTo(0.6, 10);
  });
  it('defensa P 10, E 4 = 0,60', () => {
    expect(valorDe('defensa', { positiva: 10, exclamativa: 4 })).toBeCloseTo(0.6, 10);
  });
  it('75 % exacto es ALTO; 50 % exacto es MEDIO; 49,99 % es BAJO', () => {
    const v = valorDe('saque', { z1: 5, z6: 5, z5: 5, adelante: 0 });
    expect(v).toBe(0.75);
    expect(calificar(v, 0.75, 0.5)).toBe('alto');
    expect(calificar(0.5, 0.75, 0.5)).toBe('medio');
    expect(calificar(0.4999, 0.75, 0.5)).toBe('bajo');
    expect(calificar(null, 0.75, 0.5)).toBeNull();
  });
  it('una prueba sin ningún número queda vacía (null), no en 0', () => {
    expect(calcularPrueba(P.saque, {})).toEqual({ valor: null, derivado: null });
    expect(calcularPrueba(P.saque, { z1: null, z6: null })).toEqual({ valor: null, derivado: null });
    // Un 0 anotado sí cuenta: 0 %.
    expect(valorDe('saque', { z1: 0 })).toBe(0);
  });
});

describe('físicas, medidas y saltos', () => {
  it('flexibilidad: intentos −3 y 2 → cuenta el mejor, 2', () => {
    expect(valorDe('flexibilidad', { intento_1: -3, intento_2: 2 })).toBe(2);
    expect(valorDe('flexibilidad', { intento_1: -3, intento_2: -7 })).toBe(-3);
  });
  it('repeticiones: el número anotado', () => {
    expect(valorDe('abdominales', { valor: 33 })).toBe(33);
  });
  it('estatura 162, alcance 210/205 → alcance sobre la estatura 48', () => {
    const est = calcularPrueba(P.estatura, { valor: 162 });
    expect(est).toEqual({ valor: 162, derivado: null });
    expect(calcularPrueba(P.alcance, { derecha: 210, izquierda: 205 }, { estatura: 162 })).toEqual({ valor: 210, derivado: 48 });
    // Sin estatura, el alcance vale pero no hay derivado.
    expect(calcularPrueba(P.alcance, { derecha: 210, izquierda: 205 }, {})).toEqual({ valor: 210, derivado: null });
  });
  it('salto con carrera 250/254 sobre alcance 210 → 44 cm saltados, tocó 254', () => {
    expect(calcularPrueba(P.salto_carrera, { intento_1: 250, intento_2: 254 }, { alcance: 210 })).toEqual({ valor: 44, derivado: 254 });
    // Sin alcance: queda la marca pero no los cm saltados.
    expect(calcularPrueba(P.salto_carrera, { intento_1: 250, intento_2: 254 }, {})).toEqual({ valor: null, derivado: 254 });
  });
  it('el resultado completo encadena estatura → alcance → saltos aunque se capturen en otro orden', () => {
    const r = calcularResultado({
      bateria: bateriaMonster, pruebas: [...pruebasMonster].reverse(), baremos: baremosMonster,
      capturas: {
        salto_carrera: { intento_1: 250, intento_2: 254 },
        alcance: { derecha: 210, izquierda: 205 },
        estatura: { valor: 162 },
      },
      edad: 12, sexo: 'M', posicionKey: 'punta',
    });
    expect(r.mediciones.estatura).toEqual({ valor: 162, derivado: null, nivel: null });
    expect(r.mediciones.alcance).toEqual({ valor: 210, derivado: 48, nivel: null });
    expect(r.mediciones.salto_carrera).toEqual({ valor: 44, derivado: 254, nivel: null });
    // Las medidas no cuentan en % ni en fortalezas.
    expect(r.pct_tecnico).toBeNull();
    expect(r.pct_fisico).toBeNull();
    expect(r.resumen.fortalezas).toEqual([]);
  });
});

describe('nivel por baremo (bateria_nivel)', () => {
  it('abdominales niño de 12 (29–39): 28 BAJO, 29 MEDIO, 39 MEDIO, 40 ALTO', () => {
    expect(nivelPorBaremo(baremosMonster, 'abdominales', 28, 12, 'M')).toBe('bajo');
    expect(nivelPorBaremo(baremosMonster, 'abdominales', 29, 12, 'M')).toBe('medio');
    expect(nivelPorBaremo(baremosMonster, 'abdominales', 39, 12, 'M')).toBe('medio');
    expect(nivelPorBaremo(baremosMonster, 'abdominales', 40, 12, 'M')).toBe('alto');
  });
  it('sentadillas M 17 (41–57, R2) y F 17 (39–55)', () => {
    expect(nivelPorBaremo(baremosMonster, 'sentadillas', 40, 17, 'M')).toBe('bajo');
    expect(nivelPorBaremo(baremosMonster, 'sentadillas', 57, 17, 'M')).toBe('medio');
    expect(nivelPorBaremo(baremosMonster, 'sentadillas', 58, 17, 'M')).toBe('alto');
    expect(nivelPorBaremo(baremosMonster, 'sentadillas', 56, 17, 'F')).toBe('alto');
  });
  it('flexibilidad M 12 (−10–6) con negativos', () => {
    expect(nivelPorBaremo(baremosMonster, 'flexibilidad', -11, 12, 'M')).toBe('bajo');
    expect(nivelPorBaremo(baremosMonster, 'flexibilidad', -10, 12, 'M')).toBe('medio');
    expect(nivelPorBaremo(baremosMonster, 'flexibilidad', 7, 12, 'M')).toBe('alto');
  });
  it('sin fila = sin_baremo: abdominales a los 5 años, lumbares a los 10', () => {
    expect(nivelPorBaremo(baremosMonster, 'abdominales', 20, 5, 'M')).toBe('sin_baremo');
    expect(nivelPorBaremo(baremosMonster, 'lumbares', 40, 10, 'M')).toBe('sin_baremo');
    expect(nivelPorBaremo(baremosMonster, 'lumbares', 40, 11, 'M')).toBe('medio');
  });
  it('falta_datos sin sexo o sin edad; sin valor = null', () => {
    expect(nivelPorBaremo(baremosMonster, 'abdominales', 30, 12, null)).toBe('falta_datos');
    expect(nivelPorBaremo(baremosMonster, 'abdominales', 30, 12, 'x')).toBe('falta_datos');
    expect(nivelPorBaremo(baremosMonster, 'abdominales', 30, null, 'M')).toBe('falta_datos');
    expect(nivelPorBaremo(baremosMonster, 'abdominales', null, null, null)).toBeNull();
  });
  it('acepta el sexo como viene de la ficha («Masculino», «mujer»)', () => {
    expect(nivelPorBaremo(baremosMonster, 'abdominales', 40, 12, 'Masculino')).toBe('alto');
    expect(nivelPorBaremo(baremosMonster, 'abdominales', 40, 12, 'mujer')).toBe('alto');
  });
});

describe('resultado del jugador (bateria_calcular_resultado)', () => {
  const tecnicasPunta = {
    saque: { z1: 4, z6: 3, z5: 2, adelante: 5 },
    recepcion: { dp: 8, p: 6, e: 2 },
    levantada: { dentro_z5: 3, dentro_z6: 2, dentro_z1: 4, cerca_z5: 2, cerca_z6: 2, cerca_z1: 1 },
    ataque: { si: 12 },
    defensa: { positiva: 10, exclamativa: 4 },
  };
  const fisicas12M = {
    abdominales: { valor: 40 }, // alto
    flexiones: { valor: 15 }, // medio
    lumbares: { valor: 20 }, // bajo
    sentadillas: { valor: 60 }, // medio
    flexibilidad: { intento_1: -3, intento_2: 2 }, // 2 → medio
  };

  it('% técnico = promedio de las 5 técnicas con dato = 0,615 (MEDIO)', () => {
    const r = calcularResultado({
      bateria: bateriaMonster, pruebas: pruebasMonster, baremos: baremosMonster,
      capturas: tecnicasPunta, edad: 12, sexo: 'M', posicionKey: 'punta',
    });
    expect(r.pct_tecnico).toBeCloseTo(0.615, 10);
    expect(r.calif_tecnico).toBe('medio');
    expect(r.resumen.tecnicas_con_dato).toBe(5);
    expect(r.mediciones.saque.nivel).toBe('medio');
    expect(r.mediciones.levantada.valor).toBeCloseTo(0.575, 10);
    // Ninguna técnica en ALTO ni en BAJO.
    expect(r.resumen.fortalezas).toEqual([]);
    expect(r.resumen.a_mejorar).toEqual([]);
  });

  it('una técnica vacía no cuenta en el promedio (AVERAGE del Excel)', () => {
    const r = calcularResultado({
      bateria: bateriaMonster, pruebas: pruebasMonster, baremos: baremosMonster,
      capturas: { saque: { z1: 4, z6: 3, z5: 2, adelante: 5 }, ataque: {} }, edad: 12, sexo: 'M', posicionKey: 'punta',
    });
    expect(r.pct_tecnico).toBeCloseTo(0.7, 10);
    expect(r.resumen.tecnicas_con_dato).toBe(1);
    expect(r.mediciones.ataque).toEqual({ valor: null, derivado: null, nivel: null });
  });

  it('físico: 1 alto, 3 medio, 1 bajo = 10/15 ≈ 0,6667 (MEDIO), con fortalezas y a mejorar', () => {
    const r = calcularResultado({
      bateria: bateriaMonster, pruebas: pruebasMonster, baremos: baremosMonster,
      capturas: fisicas12M, edad: 12, sexo: 'M', posicionKey: 'punta',
    });
    expect(r.mediciones.flexibilidad).toEqual({ valor: 2, derivado: null, nivel: 'medio' });
    expect(r.pct_fisico).toBeCloseTo(10 / 15, 10);
    expect(r.calif_fisico).toBe('medio');
    expect(r.resumen.fisicas_con_nivel).toBe(5);
    expect(r.resumen.fortalezas).toEqual(['Abdominales (1 min)']);
    expect(r.resumen.a_mejorar).toEqual(['Lumbares (1 min)']);
    expect(r.pct_tecnico).toBeNull();
  });

  it('sin_baremo y falta_datos no cuentan en el % físico', () => {
    const r = calcularResultado({
      bateria: bateriaMonster, pruebas: pruebasMonster, baremos: baremosMonster,
      capturas: { abdominales: { valor: 40 }, lumbares: { valor: 20 } }, edad: 5, sexo: 'M', posicionKey: null,
    });
    // A los 5 el baremo sembrado no tiene fila de abdominales (empieza en 6) ni de lumbares (empieza en 11).
    expect(r.mediciones.abdominales.nivel).toBe('sin_baremo');
    expect(r.mediciones.lumbares.nivel).toBe('sin_baremo');
    expect(r.pct_fisico).toBeNull();
    expect(r.calif_fisico).toBeNull();

    const sinSexo = calcularResultado({
      bateria: bateriaMonster, pruebas: pruebasMonster, baremos: baremosMonster,
      capturas: fisicas12M, edad: 12, sexo: null, posicionKey: 'punta',
    });
    expect(sinSexo.mediciones.abdominales.nivel).toBe('falta_datos');
    expect(sinSexo.mediciones.abdominales.valor).toBe(40);
    expect(sinSexo.pct_fisico).toBeNull();
    expect(sinSexo.resumen.fisicas_con_nivel).toBe(0);
  });

  it("formula_fisico 'fija' divide entre las físicas que le tocan a la posición (5), no entre las con nivel", () => {
    const capturas = { abdominales: { valor: 40 }, flexiones: { valor: 15 } }; // 3 + 2 = 5 puntos
    const conNivel = calcularResultado({
      bateria: bateriaMonster, pruebas: pruebasMonster, baremos: baremosMonster,
      capturas, edad: 12, sexo: 'M', posicionKey: 'punta',
    });
    expect(conNivel.pct_fisico).toBeCloseTo(5 / 6, 10);
    const fija = calcularResultado({
      bateria: { ...bateriaMonster, formula_fisico: 'fija' }, pruebas: pruebasMonster, baremos: baremosMonster,
      capturas, edad: 12, sexo: 'M', posicionKey: 'punta',
    });
    expect(fija.pct_fisico).toBeCloseTo(5 / 15, 10);
    expect(fija.calif_fisico).toBe('bajo');
    // Sin ninguna física con nivel sigue siendo null también en 'fija'.
    const vacia = calcularResultado({
      bateria: { ...bateriaMonster, formula_fisico: 'fija' }, pruebas: pruebasMonster, baremos: baremosMonster,
      capturas: {}, edad: 12, sexo: 'M', posicionKey: 'punta',
    });
    expect(vacia.pct_fisico).toBeNull();
  });

  it('un 75 % de técnico exacto es ALTO y entra en fortalezas', () => {
    const r = calcularResultado({
      bateria: bateriaMonster, pruebas: pruebasMonster, baremos: baremosMonster,
      capturas: { saque: { z1: 5, z6: 5, z5: 5, adelante: 0 } }, edad: 12, sexo: 'M', posicionKey: 'punta',
    });
    expect(r.pct_tecnico).toBe(0.75);
    expect(r.calif_tecnico).toBe('alto');
    expect(r.resumen.fortalezas).toEqual(['Saque con dirección']);
  });

  it('pruebas inactivas no cuentan', () => {
    const pruebas = pruebasMonster.map((x) => (x.clave === 'ataque' ? { ...x, activo: false } : x));
    const r = calcularResultado({
      bateria: bateriaMonster, pruebas, baremos: baremosMonster,
      capturas: { saque: { z1: 4, z6: 3, z5: 2, adelante: 5 }, ataque: { si: 20 } }, edad: 12, sexo: 'M', posicionKey: 'punta',
    });
    expect(r.mediciones.ataque).toBeUndefined();
    expect(r.pct_tecnico).toBeCloseTo(0.7, 10);
  });
});

describe('validarValores (_bateria_validar_valores)', () => {
  it('lo bien anotado pasa', () => {
    expect(validarValores(P.saque, { z1: 4, z6: 3, z5: 2, adelante: 5 })).toBeNull();
    expect(validarValores(P.saque, { z1: null })).toBeNull();
    expect(validarValores(P.saque, {})).toBeNull();
  });
  it('valor_fuera_de_rango: pasa el máximo del campo o queda bajo 0', () => {
    expect(validarValores(P.saque, { z1: 6 })).toBe('valor_fuera_de_rango: saque.z1 = 6');
    expect(validarValores(P.saque, { z1: -1 })).toBe('valor_fuera_de_rango: saque.z1 = -1');
    expect(validarValores(P.estatura, { valor: 59 })).toBe('valor_fuera_de_rango: estatura.valor = 59');
  });
  it('negativos solo donde min < 0 (flexibilidad hasta −50)', () => {
    expect(validarValores(P.flexibilidad, { intento_1: -3, intento_2: -50 })).toBeNull();
    expect(validarValores(P.flexibilidad, { intento_1: -51 })).toBe('valor_fuera_de_rango: flexibilidad.intento_1 = -51');
    expect(validarValores(P.abdominales, { valor: -1 })).toBe('valor_fuera_de_rango: abdominales.valor = -1');
  });
  it('suma_excede_total: lo anotado pasa de los 20 balones', () => {
    expect(validarValores(P.recepcion, { dp: 10, p: 8, e: 3 })).toBe('suma_excede_total: recepcion (21 > 20)');
    expect(validarValores(P.recepcion, { dp: 10, p: 8, e: 2 })).toBeNull();
  });
  it('suma_de_zona_excede: en levantada dentro + cerca pasa de los balones de la zona', () => {
    expect(validarValores(P.levantada, { dentro_z6: 4, cerca_z6: 3 })).toBe('suma_de_zona_excede: levantada.z6');
    expect(validarValores(P.levantada, { dentro_z6: 4, cerca_z6: 2 })).toBeNull();
  });
  it('campo_desconocido y valor_invalido', () => {
    expect(validarValores(P.saque, { z9: 1 })).toBe('campo_desconocido: saque.z9');
    // Aunque venga en null, una clave que no existe es campo_desconocido (igual que la base).
    expect(validarValores(P.saque, { z9: null })).toBe('campo_desconocido: saque.z9');
    expect(validarValores(P.saque, { z1: '3' as unknown as number })).toBe('valor_invalido: saque.z1');
    expect(validarValores(P.saque, { z1: Number.NaN })).toBe('valor_invalido: saque.z1');
  });
});

describe('aplicaA (quién hace qué, spec §3.1)', () => {
  it('armado solo el pasador (armador)', () => {
    expect(aplicaA(P.armado, 'armador')).toBe(true);
    expect(aplicaA(P.armado, 'punta')).toBe(false);
    expect(aplicaA(P.levantada, 'armador')).toBe(false);
    expect(aplicaA(P.levantada, 'libero')).toBe(true);
  });
  it('ataque: todos menos el líbero', () => {
    for (const pos of ['armador', 'punta', 'central', 'opuesto']) expect(aplicaA(P.ataque, pos)).toBe(true);
    expect(aplicaA(P.ataque, 'libero')).toBe(false);
  });
  it('sin posición: null si la prueba depende de ella; true si es para todos', () => {
    expect(aplicaA(P.armado, null)).toBeNull();
    expect(aplicaA(P.ataque, null)).toBeNull();
    expect(aplicaA(P.saque, null)).toBe(true);
    expect(aplicaA(P.abdominales, null)).toBe(true);
  });
});

describe('edadA (age() de Postgres, a la fecha de la prueba)', () => {
  it('cumpleaños el mismo día de la prueba: ya los cumplió', () => {
    expect(edadA('2014-12-04', '2026-12-04')).toBe(12);
  });
  it('cumpleaños al día siguiente: todavía no', () => {
    expect(edadA('2014-12-05', '2026-12-04')).toBe(11);
  });
  it('mes posterior y anterior; acepta timestamp; sin fecha = null', () => {
    expect(edadA('2014-01-31', '2026-12-04')).toBe(12);
    expect(edadA('2014-12-31', '2026-12-04')).toBe(11);
    expect(edadA('2014-12-04T00:00:00Z', '2026-12-04T15:00:00Z')).toBe(12);
    expect(edadA(null, '2026-12-04')).toBeNull();
    expect(edadA('', '2026-12-04')).toBeNull();
  });
  it('29 de febrero en año no bisiesto: el 28 aún no los cumple (como age())', () => {
    expect(edadA('2016-02-29', '2027-02-28')).toBe(10);
    expect(edadA('2016-02-29', '2027-03-01')).toBe(11);
  });
});

describe('normalizarSexo (_bateria_norm_sexo)', () => {
  it.each([
    ['M', 'M'], ['m', 'M'], [' male ', 'M'], ['Masculino', 'M'], ['hombre', 'M'], ['h', 'M'], ['niño', 'M'], ['nino', 'M'], ['varon', 'M'], ['Varón', 'M'],
    ['F', 'F'], ['female', 'F'], ['FEMENINO', 'F'], ['mujer', 'F'], ['niña', 'F'], ['nina', 'F'],
  ])('%s → %s', (entrada, esperado) => {
    expect(normalizarSexo(entrada)).toBe(esperado);
  });
  it('lo demás es null', () => {
    expect(normalizarSexo(null)).toBeNull();
    expect(normalizarSexo(undefined)).toBeNull();
    expect(normalizarSexo('')).toBeNull();
    expect(normalizarSexo('otro')).toBeNull();
  });
});

describe('pct()', () => {
  it('fracción a «%» con coma decimal', () => {
    expect(pct(0.7)).toBe('70 %');
    expect(pct(0.575)).toBe('57,5 %');
    expect(pct(0.615)).toBe('61,5 %');
    expect(pct(10 / 15)).toBe('66,7 %');
    expect(pct(0)).toBe('0 %');
    expect(pct(1)).toBe('100 %');
    expect(pct(null)).toBe('—');
    expect(pct(undefined)).toBe('—');
  });
});
