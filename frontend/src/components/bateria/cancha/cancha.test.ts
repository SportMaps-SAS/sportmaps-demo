import { describe, it, expect } from 'vitest';
import type { Baremo, Evaluado, Posicion, Prueba } from '@/lib/bateria/types';
import { evaluadosPropios, posicionAutomatica, posicionesElegibles, puedeAnotar } from './canchaModel';
import {
  agruparPruebas, ajustarContador, alternarChip, aplicabilidad, capturasDesde, claveSujeto, conOtra,
  datosAspiranteValidos, datosDe, filaLote, filtrarEvaluados, GRUPO_CONVOCATORIA, GRUPO_MIOS, grupoInicial, gruposDe, leerNumero, otraDe, progresoPrueba,
  puedeSumar, quienLaHace, superponerCola, textoContador, textoPorPosicion, textoProgreso, tieneDato,
  valoresParaEnviar, vistaPrueba, type CapturaFila, type DatosPersona,
} from './canchaModel';

const base = { bateria_id: 'b', reglas: {}, por_posicion: {}, instructivo: null, montaje_url: null, activo: true } as const;
const P = (x: Partial<Prueba> & Pick<Prueba, 'clave' | 'nombre' | 'grupo' | 'calculo' | 'campos'>): Prueba => ({
  id: x.clave, total: null, unidad: '%', aplica_a: null, orden: 1, ...base, ...x,
} as Prueba);

const saque = P({
  clave: 'saque', nombre: 'Saque con dirección', grupo: 'tecnica', calculo: 'aciertos', total: 20, orden: 1,
  campos: [{ clave: 'z1', etiqueta: 'Zona 1', max: 5 }, { clave: 'z6', max: 5 }, { clave: 'z5', max: 5 }, { clave: 'adelante', max: 5 }],
});
const armado = P({
  clave: 'armado', nombre: 'Armado', grupo: 'tecnica', calculo: 'aciertos', total: 20, orden: 3, aplica_a: ['armador'],
  campos: [{ clave: 'z4', max: 7 }, { clave: 'z3', max: 6 }, { clave: 'z2', max: 7 }],
});
const levantada = P({
  clave: 'levantada', nombre: 'Levantada', grupo: 'tecnica', calculo: 'calidad_ponderada', total: 20, orden: 4,
  aplica_a: ['punta', 'central', 'opuesto', 'libero'], reglas: { grupos: { z5: 7, z6: 6, z1: 7 } },
  campos: [
    { clave: 'dentro_z5', max: 7, peso: 1, grupo: 'z5' }, { clave: 'cerca_z5', max: 7, peso: 0.5, grupo: 'z5' },
    { clave: 'dentro_z6', max: 6, peso: 1, grupo: 'z6' }, { clave: 'cerca_z6', max: 6, peso: 0.5, grupo: 'z6' },
    { clave: 'dentro_z1', max: 7, peso: 1, grupo: 'z1' }, { clave: 'cerca_z1', max: 7, peso: 0.5, grupo: 'z1' },
  ],
});
const ataque = P({
  clave: 'ataque', nombre: 'Ataque', grupo: 'tecnica', calculo: 'aciertos', total: 20, orden: 5,
  aplica_a: ['armador', 'punta', 'central', 'opuesto'], por_posicion: { punta: 'Ataca desde zona 4' },
  campos: [{ clave: 'si', max: 20 }],
});
const abdominales = P({
  clave: 'abdominales', nombre: 'Abdominales (1 min)', grupo: 'fisica', calculo: 'repeticiones', unidad: 'rep', orden: 7,
  campos: [{ clave: 'valor', max: 150 }],
});
const flexibilidad = P({
  clave: 'flexibilidad', nombre: 'Flexibilidad', grupo: 'fisica', calculo: 'mejor_intento', unidad: 'cm', orden: 11,
  campos: [{ clave: 'intento_1', min: -50, max: 60 }, { clave: 'intento_2', min: -50, max: 60 }],
});
const estatura = P({ clave: 'estatura', nombre: 'Estatura', grupo: 'medida', calculo: 'medida', unidad: 'cm', orden: 12, campos: [{ clave: 'valor', min: 60, max: 230 }] });
const alcance = P({
  clave: 'alcance', nombre: 'Alcance', grupo: 'medida', calculo: 'medida', unidad: 'cm', orden: 13, reglas: { ref: 'estatura' },
  campos: [{ clave: 'derecha', min: 80, max: 330 }, { clave: 'izquierda', min: 80, max: 330 }],
});
const saltoCarrera = P({
  clave: 'salto_carrera', nombre: 'Salto con carrera', grupo: 'medida', calculo: 'diferencia', unidad: 'cm', orden: 15, reglas: { ref: 'alcance' },
  campos: [{ clave: 'intento_1', min: 80, max: 420 }, { clave: 'intento_2', min: 80, max: 420 }],
});
const pruebas = [saque, armado, levantada, ataque, abdominales, flexibilidad, estatura, alcance, saltoCarrera];
const bateria = { corte_alto: 0.75, corte_bajo: 0.5, formula_fisico: 'con_nivel' as const };
const baremos: Baremo[] = [
  { prueba_clave: 'abdominales', sexo: 'M', edad_min: 12, edad_max: 12, medio_min: 29, medio_max: 39, fuente: 'x', ajustado_por_sportmaps: false, nota: null },
];
const posiciones: Posicion[] = [
  { position_key: 'armador', sigla: 'PAS', nombre: 'Pasador', orden: 1 },
  { position_key: 'punta', sigla: 'AUX', nombre: 'Auxiliar', orden: 2 },
  { position_key: 'central', sigla: 'CEN', nombre: 'Central', orden: 3 },
  { position_key: 'opuesto', sigla: 'OPU', nombre: 'Opuesto', orden: 4 },
  { position_key: 'libero', sigla: 'LIB', nombre: 'Líbero', orden: 5 },
];

const ev = (id: string, nombre: string, team: string | null, tipo: Evaluado['subject_type'] = 'child'): Evaluado => ({
  subject_type: tipo, subject_id: id, nombre, avatar_url: null, team_id: team, team_name: team ? `Grupo ${team}` : 'Aspirante', fecha_nacimiento: null,
});

describe('agrupar pruebas', () => {
  it('Técnicas, Físicas, Medidas y saltos, en su orden', () => {
    const g = agruparPruebas([alcance, abdominales, saque, ataque]);
    expect(g.map((x) => x.titulo)).toEqual(['Técnicas', 'Físicas', 'Medidas y saltos']);
    expect(g[0].pruebas.map((p) => p.clave)).toEqual(['saque', 'ataque']);
  });
  it('omite grupos vacíos y pruebas inactivas', () => {
    const g = agruparPruebas([saque, { ...abdominales, activo: false }]);
    expect(g.map((x) => x.grupo)).toEqual(['tecnica']);
  });
});

describe('qué filas aplican', () => {
  it('sin aplica_a la hacen todos, aun sin posición', () => {
    expect(aplicabilidad(saque, null)).toBe('aplica');
  });
  it('si depende de la posición y falta, pide la posición', () => {
    expect(aplicabilidad(ataque, null)).toBe('falta_posicion');
  });
  it('el líbero no ataca; el pasador arma y no levanta', () => {
    expect(aplicabilidad(ataque, 'libero')).toBe('no_aplica');
    expect(aplicabilidad(armado, 'armador')).toBe('aplica');
    expect(aplicabilidad(levantada, 'armador')).toBe('no_aplica');
  });
  it('texto por posición y quién la hace con los nombres del club', () => {
    expect(textoPorPosicion(ataque, 'punta')).toBe('Ataca desde zona 4');
    expect(textoPorPosicion(ataque, 'central')).toBeNull();
    expect(quienLaHace(armado, posiciones)).toBe('Solo Pasador');
    expect(quienLaHace(ataque, posiciones)).toBe('Todos menos Líbero');
    expect(quienLaHace(saque, posiciones)).toBeNull();
  });
});

describe('progreso «x de y»', () => {
  const lista = [ev('a', 'Ana', 't1'), ev('b', 'Beto', 't1'), ev('c', 'Caro', 't2'), ev('d', 'Dani', 't2')];
  const datos: Record<string, DatosPersona> = {
    [claveSujeto('child', 'a')]: { posicionKey: 'libero', sexo: null, edad: 12 },
    [claveSujeto('child', 'b')]: { posicionKey: 'punta', sexo: 'M', edad: 12 },
    [claveSujeto('child', 'c')]: { posicionKey: null, sexo: null, edad: null },
  };
  const capturas: Record<string, Record<string, CapturaFila>> = {
    [claveSujeto('child', 'b')]: { ataque: { valores: { si: 12 }, observacion: null }, saque: { valores: { z1: 0 }, observacion: null } },
    [claveSujeto('child', 'c')]: { saque: { valores: {}, observacion: 'lesión' } },
  };
  it('el total excluye a quien no hace la prueba; falta de posición sí cuenta', () => {
    expect(progresoPrueba(ataque, lista, datos, capturas)).toEqual({ anotados: 1, total: 3 });
  });
  it('un 0 anotado cuenta; sin números no cuenta', () => {
    expect(progresoPrueba(saque, lista, datos, capturas)).toEqual({ anotados: 1, total: 4 });
  });
  it('texto', () => {
    expect(textoProgreso({ anotados: 23, total: 41 })).toBe('23 de 41 anotados');
    expect(textoProgreso({ anotados: 0, total: 0 })).toBe('Nadie la hace');
  });
  it('tieneDato', () => {
    expect(tieneDato({})).toBe(false);
    expect(tieneDato({ z1: null })).toBe(false);
    expect(tieneDato({ z1: 0 })).toBe(true);
  });
});

describe('contadores', () => {
  it('+ desde vacío da 1; − desde vacío da 0 (todo malo también se anota)', () => {
    expect(ajustarContador(saque, {}, 'z1', 1)).toEqual({ z1: 1 });
    expect(ajustarContador(saque, {}, 'z1', -1)).toEqual({ z1: 0 });
  });
  it('no baja de 0 ni pasa el máximo', () => {
    expect(ajustarContador(saque, { z1: 0 }, 'z1', -1)).toEqual({ z1: 0 });
    expect(ajustarContador(saque, { z1: 5 }, 'z1', 1)).toEqual({ z1: 5 });
  });
  it('«4/5» y «—/5»', () => {
    expect(textoContador(saque, { z1: 4 }, 'z1')).toBe('4/5');
    expect(textoContador(saque, {}, 'z1')).toBe('—/5');
  });
  it('apaga el + si pasaría el total de la zona (levantada: dentro + cerca ≤ 7)', () => {
    expect(puedeSumar(levantada, { dentro_z5: 5, cerca_z5: 2 }, 'cerca_z5')).toBe(false);
    expect(puedeSumar(levantada, { dentro_z5: 5, cerca_z5: 1 }, 'cerca_z5')).toBe(true);
    expect(puedeSumar(saque, { z1: 5 }, 'z1')).toBe(false);
  });
  it('apaga el + si la suma pasaría de 20 balones', () => {
    const recepcion = P({
      clave: 'recepcion', nombre: 'Recepción', grupo: 'tecnica', calculo: 'calidad_ponderada', total: 20,
      campos: [{ clave: 'dp', max: 20, peso: 1 }, { clave: 'p', max: 20, peso: 0.5 }, { clave: 'e', max: 20, peso: 0.5 }],
    });
    expect(puedeSumar(recepcion, { dp: 10, p: 6, e: 4 }, 'dp')).toBe(false);
    expect(puedeSumar(recepcion, { dp: 10, p: 6, e: 3 }, 'dp')).toBe(true);
  });
});

describe('números escritos y valores para enviar', () => {
  it('lee negativos, coma decimal y vacío', () => {
    expect(leerNumero('-5')).toBe(-5);
    expect(leerNumero('−5')).toBe(-5);
    expect(leerNumero(' 12 ')).toBe(12);
    expect(leerNumero('5,5')).toBe(5.5);
    expect(leerNumero('')).toBeNull();
    expect(leerNumero('abc')).toBeUndefined();
    expect(leerNumero('-')).toBeUndefined();
  });
  it('solo campos de la prueba, sin vacíos', () => {
    expect(valoresParaEnviar(saque, { z1: 4, z6: null, otra: 3 })).toEqual({ z1: 4 });
  });
  it('fila del lote: los aspirantes van sin grupo', () => {
    const c = { valores: { z1: 4, z6: null }, observacion: 'repitió' };
    expect(filaLote(ev('a', 'Ana', 't1'), saque, c)).toEqual({ subject_type: 'child', subject_id: 'a', valores: { z1: 4 }, observacion: 'repitió', team_id: 't1' });
    expect(filaLote(ev('x', 'Xio', 't1', 'aspirante'), saque, c).team_id).toBeNull();
  });
});

describe('observación de un toque', () => {
  it('prende y apaga chips sin perder lo demás', () => {
    let o = alternarChip(null, 'lesión');
    expect(o).toBe('lesión');
    o = alternarChip(o, 'repitió');
    expect(o).toBe('lesión · repitió');
    o = conOtra(o, 'se cansó');
    expect(o).toBe('lesión · repitió · se cansó');
    expect(otraDe(o)).toBe('se cansó');
    o = alternarChip(o, 'lesión');
    expect(o).toBe('repitió · se cansó');
    expect(alternarChip('repitió', 'repitió')).toBeNull();
  });
  it('«otra…» reemplaza solo el texto libre', () => {
    expect(conOtra('lesión · vieja', 'nueva')).toBe('lesión · nueva');
    expect(conOtra('lesión · vieja', '')).toBe('lesión');
  });
});

describe('resultado al instante (casos del Excel)', () => {
  const d12: DatosPersona = { posicionKey: 'punta', sexo: 'M', edad: 12 };
  const vista = (p: Prueba, capturas: Record<string, Record<string, number | null>>, datos = d12) =>
    vistaPrueba({ prueba: p, pruebas, bateria, baremos, capturas, datos });

  it('saque 4·3·2·5 → 70 % · MEDIO con semáforo', () => {
    const v = vista(saque, { saque: { z1: 4, z6: 3, z5: 2, adelante: 5 } });
    expect(v.texto).toBe('70 %');
    expect(v.etiqueta).toBe('MEDIO');
    expect(v.semaforo).toBe('medio');
  });
  it('prueba sin datos queda vacía, nunca 0 %', () => {
    expect(vista(saque, { saque: {} }).texto).toBeNull();
  });
  it('abdominales a los 12 años: 28 BAJO, 39 MEDIO, 40 ALTO', () => {
    expect(vista(abdominales, { abdominales: { valor: 28 } }).etiqueta).toBe('BAJO');
    expect(vista(abdominales, { abdominales: { valor: 39 } }).etiqueta).toBe('MEDIO');
    const v = vista(abdominales, { abdominales: { valor: 40 } });
    expect(v.etiqueta).toBe('ALTO');
    expect(v.texto).toBe('40 rep');
  });
  it('sin sexo: «Falta edad/sexo», sin semáforo', () => {
    const v = vista(abdominales, { abdominales: { valor: 30 } }, { posicionKey: null, sexo: null, edad: 12 });
    expect(v.etiqueta).toBe('Falta edad/sexo');
    expect(v.semaforo).toBeNull();
  });
  it('sin fila de baremo: «Sin baremo»', () => {
    expect(vista(abdominales, { abdominales: { valor: 30 } }, { posicionKey: null, sexo: 'M', edad: 5 }).etiqueta).toBe('Sin baremo');
  });
  it('flexibilidad: cuenta el mejor intento, admite negativos', () => {
    expect(vista(flexibilidad, { flexibilidad: { intento_1: -5, intento_2: -2 } }).texto).toBe('-2 cm');
  });
  it('medidas del manual: 162 / 210 / 254 → +48 sobre la estatura y 44 saltados', () => {
    const caps = { estatura: { valor: 162 }, alcance: { derecha: 210, izquierda: 205 }, salto_carrera: { intento_1: 250, intento_2: 254 } };
    const a = vista(alcance, caps);
    expect(a.texto).toBe('210 cm');
    expect(a.detalle).toBe('+48 cm sobre la estatura');
    const s = vista(saltoCarrera, caps);
    expect(s.texto).toBe('44 cm saltados');
    expect(s.detalle).toBe('Tocó 254 cm');
    expect(s.semaforo).toBeNull();
  });
  it('salto sin alcance: muestra la marca y avisa', () => {
    const s = vista(saltoCarrera, { salto_carrera: { intento_1: 250 } });
    expect(s.texto).toBe('250 cm');
    expect(s.detalle).toMatch(/Falta el alcance/);
  });
});

describe('lista: filtro, grupos y armado desde lo guardado', () => {
  const lista = [ev('a', 'Ángela Pérez', 't1'), ev('b', 'Beto Ruiz', 't2'), ev('x', 'Xio', null, 'aspirante')];
  it('busca sin tildes y filtra por grupo', () => {
    expect(filtrarEvaluados(lista, null, 'angela').map((e) => e.subject_id)).toEqual(['a']);
    expect(filtrarEvaluados(lista, 't2', '').map((e) => e.subject_id)).toEqual(['b']);
    expect(filtrarEvaluados(lista, null, '')).toHaveLength(3);
  });
  it('los aspirantes van en «Convocatoria», primero', () => {
    expect(gruposDe(lista)).toEqual([
      { id: GRUPO_CONVOCATORIA, nombre: 'Convocatoria (1)' },
      { id: 't1', nombre: 'Grupo t1' }, { id: 't2', nombre: 'Grupo t2' },
    ]);
    expect(gruposDe(lista.slice(0, 2))).toHaveLength(2);
    expect(filtrarEvaluados(lista, GRUPO_CONVOCATORIA, '').map((e) => e.subject_id)).toEqual(['x']);
  });
  it('una convocatoria con aspirantes abre en «Convocatoria»', () => {
    expect(grupoInicial('convocatoria', lista)).toBe(GRUPO_CONVOCATORIA);
    expect(grupoInicial('convocatoria', lista.slice(0, 2))).toBeNull();
    expect(grupoInicial('trimestre', lista)).toBeNull();
  });
  it('el entrenador abre en sus grupos: uno → ese grupo; varios → «Mis grupos»', () => {
    const club = [ev('a', 'Ana', 't1'), ev('b', 'Beto', 't2'), ev('c', 'Caro', 't3'), ev('d', 'Dani', 't2')];
    // Sin grupos propios (metodólogo, administración): «Todos».
    expect(grupoInicial('trimestre', club, [])).toBeNull();
    // Un grupo: ese grupo, sin chip extra.
    expect(grupoInicial('trimestre', club, ['t2'])).toBe('t2');
    expect(gruposDe(club, ['t2']).map((g) => g.id)).toEqual(['t1', 't2', 't3']);
    // Varios: «Mis grupos» con cuántos deportistas, y filtra solo esos.
    expect(grupoInicial('libre', club, ['t2', 't3', 'otro'])).toBe(GRUPO_MIOS);
    expect(gruposDe(club, ['t2', 't3'])[0]).toEqual({ id: GRUPO_MIOS, nombre: 'Mis grupos (3)' });
    expect(filtrarEvaluados(club, GRUPO_MIOS, '', ['t2', 't3']).map((e) => e.subject_id)).toEqual(['b', 'c', 'd']);
    // Un grupo suyo que no está en la jornada no cuenta.
    expect(grupoInicial('trimestre', club, ['otro'])).toBeNull();
    // La convocatoria con aspirantes sigue mandando.
    expect(grupoInicial('convocatoria', lista, ['t1'])).toBe(GRUPO_CONVOCATORIA);
    expect(gruposDe(lista, ['t1', 't2']).map((g) => g.id)).toEqual([GRUPO_CONVOCATORIA, GRUPO_MIOS, 't1', 't2']);
  });
  it('capturas desde resultados + mediciones, y la cola manda', () => {
    const caps = capturasDesde(
      [{ id: 'r1', subject_type: 'child', subject_id: 'a' }],
      [{ resultado_id: 'r1', prueba_clave: 'saque', valores: { z1: 2 }, observacion: null }, { resultado_id: 'otro', prueba_clave: 'saque', valores: {}, observacion: null }],
    );
    expect(caps).toEqual({ 'child:a': { saque: { valores: { z1: 2 }, observacion: null } } });
    const conCola = superponerCola(caps, [{ pruebaClave: 'saque', filas: [{ subject_type: 'child', subject_id: 'a', valores: { z1: 4 }, observacion: 'repitió' }] }]);
    expect(conCola['child:a'].saque).toEqual({ valores: { z1: 4 }, observacion: 'repitió' });
    expect(caps['child:a'].saque.valores.z1).toBe(2); // no muta
  });
  it('datos: manda el resultado; si no hay, la ficha; edad a hoy', () => {
    const persona = { posicionKey: 'punta', sexo: 'F' as const };
    expect(datosDe(undefined, persona, '2014-12-05', '2026-12-04')).toEqual({ posicionKey: 'punta', sexo: 'F', edad: 11 });
    expect(datosDe({ id: 'r', version: 1, estado: 'borrador', posicionKey: null, sexo: null, edad: 12 }, persona, '2014-12-05', '2026-12-04'))
      .toEqual({ posicionKey: null, sexo: 'F', edad: 12 });
  });
  it('posición automática del grupo: llena el vacío y no pisa la que ya tiene', () => {
    const pos: Posicion[] = [
      { position_key: 'punta', sigla: 'AUX', nombre: 'Auxiliar', orden: 2 },
      { position_key: 'sin_posicion', sigla: 'N/A', nombre: 'No aplica', orden: 6, auto_team_ids: ['u9', 'u13'] },
    ];
    expect(posicionAutomatica(pos, 'u13')).toBe('sin_posicion');
    expect(posicionAutomatica(pos, 'u17')).toBeNull();
    expect(posicionAutomatica(pos, null)).toBeNull();
    // En su grupo y sin grupo (aspirante) se ofrece; en otro grupo no.
    expect(posicionesElegibles(pos, 'u9').map((p) => p.position_key)).toEqual(['punta', 'sin_posicion']);
    expect(posicionesElegibles(pos, null).map((p) => p.position_key)).toEqual(['punta', 'sin_posicion']);
    expect(posicionesElegibles(pos, 'u17').map((p) => p.position_key)).toEqual(['punta']);
    const auto = posicionAutomatica(pos, 'u13');
    expect(datosDe(undefined, undefined, null, '2026-12-04', auto).posicionKey).toBe('sin_posicion');
    expect(datosDe(undefined, { posicionKey: 'punta', sexo: null }, null, '2026-12-04', auto).posicionKey).toBe('punta');
    expect(datosDe({ id: 'r', version: 1, estado: 'borrador', posicionKey: null, sexo: null, edad: 12 }, undefined, null, '2026-12-04', auto).posicionKey)
      .toBe('sin_posicion');
  });
});

describe('alta de aspirante', () => {
  it('pide nombre y una fecha válida', () => {
    expect(datosAspiranteValidos({ nombre: 'A', fechaNacimiento: '' }, '2026-12-04')).toMatch(/nombre/);
    expect(datosAspiranteValidos({ nombre: 'Ana', fechaNacimiento: '' }, '2026-12-04')).toBeNull();
    expect(datosAspiranteValidos({ nombre: 'Ana', fechaNacimiento: '2030-01-01' }, '2026-12-04')).toMatch(/futuro/);
    expect(datosAspiranteValidos({ nombre: 'Ana', fechaNacimiento: '2013-05-02' }, '2026-12-04')).toBeNull();
  });
});

describe('quién puede anotar a quién', () => {
  const lista = [
    { subject_type: 'child', team_id: 'mio' },
    { subject_type: 'child', team_id: 'otro' },
    { subject_type: 'child', team_id: null },
    { subject_type: 'aspirante', team_id: null },
  ];
  it('el entrenador anota sus grupos y a los aspirantes; a los de otro grupo no', () => {
    expect(lista.map((e) => puedeAnotar(e, ['mio']))).toEqual([true, false, false, true]);
    expect(evaluadosPropios(lista, ['mio'])).toHaveLength(2);
  });
  it('admin y metodólogo (null) anotan a todos y el avance cuenta a todo el club', () => {
    expect(lista.every((e) => puedeAnotar(e, null))).toBe(true);
    expect(evaluadosPropios(lista, null)).toHaveLength(4);
  });
});
