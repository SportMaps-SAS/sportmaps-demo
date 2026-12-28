import { describe, expect, it } from 'vitest';
import type { Baremo, Bateria, Jornada, Prueba } from '@/lib/bateria/types';
import { validarPrueba } from '@/lib/bateria/configuracion';
import {
  baremoPorEdad, cambiaProtocolo, cambiarCalculo, correrTemporada, EXPLICACION_CALCULO, filasDeTemporada,
  formJornadaVacio, jornadaAPayload, moverPrueba, nombreSugerido, ordenarJornadas, payloadDesdeBateria,
  pruebaAPayload, pruebaNueva, sugerirClave, temporadasDe, textoAnios, textoTramo, validarJornada,
} from './configuracionModel';

const P = (clave: string, orden: number, over: Partial<Prueba> = {}): Prueba => ({
  id: clave, bateria_id: 'b', clave, nombre: clave, grupo: 'tecnica', calculo: 'aciertos', total: 20, unidad: '%',
  campos: [{ clave: 'z1', max: 20 }], reglas: {}, aplica_a: null, por_posicion: {}, instructivo: null, montaje_url: null,
  orden, activo: true, ...over,
});
const BAT: Bateria = {
  id: 'b', school_id: 's', nombre: 'Batería', sport_key: 'voleibol', version: 1, estado: 'borrador',
  corte_alto: 0.75, corte_bajo: 0.5, formula_fisico: 'con_nivel', visible_familia: true, ajustes_sportmaps: [],
};

describe('explicación de los cálculos', () => {
  it('hay texto simple para los 6 tipos', () => {
    expect(Object.keys(EXPLICACION_CALCULO).sort()).toEqual(
      ['aciertos', 'calidad_ponderada', 'diferencia', 'medida', 'mejor_intento', 'repeticiones'],
    );
  });
});

describe('pruebas', () => {
  it('payloadDesdeBateria manda solo las encendidas, en orden, sin tocar sus campos', () => {
    const pr = [P('b', 2), P('a', 1), P('c', 3, { activo: false })];
    const pl = payloadDesdeBateria(BAT, pr, 'activa');
    expect(pl).toMatchObject({ id: 'b', estado: 'activa', sport_key: 'voleibol' });
    expect(pl.pruebas.map((p) => p.clave)).toEqual(['a', 'b']);
    expect(pl.pruebas[0].campos).toBe(pr[1].campos);
  });

  it('sugerirClave: minúsculas, sin tildes ni espacios, válida y sin repetir', () => {
    expect(sugerirClave('Velocidad 30 m', [])).toBe('velocidad_30_m');
    expect(sugerirClave('Salto con Carrera', ['salto_con_carrera'])).toBe('salto_con_carrera_2');
    expect(sugerirClave('Ñandú áéí', [])).toBe('nandu_aei');
    expect(sugerirClave('30', [])).toMatch(/^prueba/);
    expect(sugerirClave('', [])).toMatch(/^[a-z][a-z0-9_]{1,40}$/);
  });

  it('pruebaNueva es válida en los tres grupos', () => {
    for (const g of ['tecnica', 'fisica', 'medida'] as const) {
      const p = pruebaNueva(g, []);
      expect(validarPrueba(p), g).toEqual([]);
    }
  });

  it('cambiarCalculo deja la prueba coherente con los CHECK', () => {
    const tec = pruebaNueva('tecnica', []);
    const rep = cambiarCalculo(tec, 'repeticiones');
    expect(rep.total).toBeNull();
    expect(rep.unidad).toBe('rep');
    const vuelta = cambiarCalculo(rep, 'calidad_ponderada');
    expect(vuelta.total).toBe(20);
    expect(vuelta.campos.every((c) => c.peso === 1)).toBe(true);
    const dif = cambiarCalculo({ ...pruebaNueva('medida', []), reglas: { ref: 'alcance' } }, 'diferencia');
    expect(dif.reglas?.ref).toBe('alcance');
    expect(cambiarCalculo(dif, 'repeticiones').reglas?.ref).toBeUndefined();
  });

  it('moverPrueba sube/baja y renumera; en los bordes no hace nada', () => {
    const l = [{ c: 'a', orden: 1 }, { c: 'b', orden: 2 }, { c: 'c', orden: 3 }];
    expect(moverPrueba(l, 2, -1).map((x) => `${x.c}${x.orden}`)).toEqual(['a1', 'c2', 'b3']);
    expect(moverPrueba(l, 0, -1)).toBe(l);
    expect(moverPrueba(l, 2, 1)).toBe(l);
  });

  it('cambiaProtocolo: mismo criterio que la RPC (orden, nombre e instructivo NO cuentan)', () => {
    const antes = [P('a', 1), P('b', 2), P('off', 3, { activo: false })];
    const igual = antes.filter((p) => p.activo).map(pruebaAPayload);
    expect(cambiaProtocolo(antes, igual)).toBe(false);
    expect(cambiaProtocolo(antes, moverPrueba(igual, 1, -1).map((p) => ({ ...p, nombre: 'otro', instructivo: 'x' })))).toBe(false);
    expect(cambiaProtocolo(antes, [igual[0]])).toBe(true); // se apaga b
    expect(cambiaProtocolo(antes, [...igual, pruebaNueva('fisica', ['a', 'b'])])).toBe(true);
    expect(cambiaProtocolo(antes, [{ ...igual[0], total: 25 }, igual[1]])).toBe(true);
    expect(cambiaProtocolo(antes, [{ ...igual[0], aplica_a: ['armador'] }, igual[1]])).toBe(true);
    expect(cambiaProtocolo(antes, [{ ...igual[0], campos: [{ clave: 'z1', max: 10 }] }, igual[1]])).toBe(true);
    // Volver a encender una apagada sin cambiarla: la RPC no la cuenta como cambio.
    expect(cambiaProtocolo(antes, [...igual, pruebaAPayload(antes[2])])).toBe(false);
    // Orden distinto de las llaves de un campo: es lo mismo.
    expect(cambiaProtocolo([P('a', 1, { campos: [{ max: 20, clave: 'z1' } as never] })], [pruebaAPayload(P('a', 1))])).toBe(false);
  });
});

describe('baremo', () => {
  const b = (sexo: 'M' | 'F', min: number, max: number, aj = false): Baremo => ({
    prueba_clave: 'abd', sexo, edad_min: min, edad_max: max, medio_min: 1, medio_max: 2, fuente: 'f', ajustado_por_sportmaps: aj, nota: null,
  });
  it('agrupa por tramo con hombres y mujeres lado a lado', () => {
    const filas = baremoPorEdad([b('F', 12, 12), b('M', 11, 11), b('M', 12, 12), b('M', 40, 99, true)], 'abd');
    expect(filas.map((f) => [f.edad_min, !!f.M, !!f.F])).toEqual([[11, true, false], [12, true, true], [40, true, false]]);
    expect(baremoPorEdad([b('M', 5, 5)], 'otra')).toEqual([]);
  });
  it('textoTramo', () => {
    expect(textoTramo(12, 12)).toBe('12 años');
    expect(textoTramo(17, 29)).toBe('17 a 29 años');
    expect(textoTramo(40, 99)).toBe('40 años o más');
  });
});

describe('categorías', () => {
  const cats = [
    { id: '1', school_id: 's', sport_key: 'voleibol', temporada: 2027, nombre: 'U13', anio_desde: 2015, anio_hasta: 2016, orden: 2, fuente: null },
    { id: '2', school_id: 's', sport_key: 'voleibol', temporada: 2027, nombre: 'Minivoleibol', anio_desde: 2017, anio_hasta: null, orden: 1, fuente: 'FIVB' },
    { id: '3', school_id: 's', sport_key: 'voleibol', temporada: 2028, nombre: 'Mayores', anio_desde: null, anio_hasta: 2007, orden: 1, fuente: null },
  ];
  it('temporadas (la más nueva primero) y filas en su orden', () => {
    expect(temporadasDe(cats)).toEqual([2028, 2027]);
    expect(filasDeTemporada(cats, 2027).map((f) => f.nombre)).toEqual(['Minivoleibol', 'U13']);
  });
  it('correr una temporada suma los años y respeta los vacíos', () => {
    expect(correrTemporada(filasDeTemporada(cats, 2027), 1)).toEqual([
      { nombre: 'Minivoleibol', anio_desde: 2018, anio_hasta: null, fuente: 'FIVB' },
      { nombre: 'U13', anio_desde: 2016, anio_hasta: 2017, fuente: null },
    ]);
  });
  it('textoAnios', () => {
    expect(textoAnios({ nombre: 'x', anio_desde: 2015, anio_hasta: 2016 })).toBe('2015–2016');
    expect(textoAnios({ nombre: 'x', anio_desde: 2017, anio_hasta: null })).toBe('2017 o después');
    expect(textoAnios({ nombre: 'x', anio_desde: null, anio_hasta: 2006 })).toBe('2006 o antes');
  });
});

describe('jornadas', () => {
  it('formulario vacío: temporada siguiente desde noviembre', () => {
    expect(formJornadaVacio('b', '2026-12-04').temporada).toBe('2027');
    expect(formJornadaVacio('b', '2027-03-01').temporada).toBe('2027');
  });
  it('valida nombre, temporada y fechas', () => {
    const f = { ...formJornadaVacio('b', '2026-12-04'), nombre: 'T1 2027' };
    expect(validarJornada(f)).toEqual([]);
    expect(validarJornada({ ...f, bateria_id: '' }).join()).toMatch(/batería activa/);
    expect(validarJornada({ ...f, nombre: 'x' }).join()).toMatch(/3 a 140/);
    expect(validarJornada({ ...f, temporada: '27' }).join()).toMatch(/temporada/);
    expect(validarJornada({ ...f, fecha_fin: '2026-12-01' }).join()).toMatch(/después/);
  });
  it('payload: vacíos como null y la oferta del bot solo en convocatoria', () => {
    const f = { ...formJornadaVacio('b', '2026-12-04'), nombre: ' T1 ', bot_oferta_id: 'o1' };
    expect(jornadaAPayload('s', f)).toEqual({
      school_id: 's', bateria_id: 'b', tipo: 'trimestre', nombre: 'T1', temporada: 2027, fecha_inicio: '2026-12-04',
      fecha_fin: null, branch_id: null, team_ids: null, bot_oferta_id: null,
    });
    expect(jornadaAPayload('s', { ...f, tipo: 'convocatoria', team_ids: ['t1'] })).toMatchObject({ bot_oferta_id: 'o1', team_ids: ['t1'] });
  });
  it('nombre sugerido', () => {
    expect(nombreSugerido('convocatoria', '2026-12-04', 'Suba')).toBe('Convocatoria diciembre 2026 · Suba');
    expect(nombreSugerido('trimestre', '2027-02-10')).toBe('T1 2027');
    expect(nombreSugerido('libre', '')).toBe('');
  });
  it('ordenar: abiertas primero y las más recientes arriba', () => {
    const j = (id: string, estado: Jornada['estado'], fecha: string) => ({ id, estado, fecha_inicio: fecha }) as Jornada;
    expect(ordenarJornadas([j('a', 'cerrada', '2026-12-01'), j('b', 'abierta', '2026-10-01'), j('c', 'abierta', '2026-11-01')]).map((x) => x.id))
      .toEqual(['c', 'b', 'a']);
  });
});
