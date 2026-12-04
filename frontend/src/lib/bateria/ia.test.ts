/**
 * Cliente de la IA de la batería (spec §9b): manejo de 402/429, revisión de la propuesta,
 * guardado reanudable y conversión de una planilla leída por la IA al formato del importador.
 * Datos inventados: nunca los de un club.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const bff = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn(), getSchoolId: vi.fn(() => 's1') }));
vi.mock('@/lib/api/bffClient', async () => {
  class BFFError extends Error {
    constructor(public status: number, message: string, public body?: unknown, public retryAfterSeconds?: number) {
      super(message);
    }
  }
  return { bffClient: bff, BFFError, BFF_URL: 'http://bff.test' };
});
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: vi.fn(), auth: { getSession: vi.fn() } } }));

import { BFFError } from '@/lib/api/bffClient';
import type { Prueba } from './types';
import {
  analizarDeportista, analizarJornada, armarFormData, configurarDesdeDocumentos, contarDudosos, enlaceQuieroMas,
  esConfianzaBaja, explicarCalculo, guardarPropuesta, humanizarAnalisis, lecturaDesdeFilasIa, marcaDe, normalizarPropuesta,
  rutaDeMarca,
  resultadoDeError, textoCupo, tipoSugerido, validarArchivos, validarPropuesta, MAX_BYTES_ARCHIVO,
  type DepsGuardar, type PropuestaBff,
} from './ia';

beforeEach(() => vi.clearAllMocks());

describe('IA de la batería: errores del BFF', () => {
  it('402 → needs_more con el mensaje para el comercial', async () => {
    bff.post.mockRejectedValueOnce(new BFFError(402, 'x', { error: 'Usaste tu IA de este mes.', needs_more: true, request_more_message: 'Hola, quiero más' }));
    const r = await configurarDesdeDocumentos('s1', ['d1']);
    expect(r).toEqual({ kind: 'needs_more', message: 'Usaste tu IA de este mes.', requestMoreMessage: 'Hola, quiero más', balance: null });
    expect(bff.post).toHaveBeenCalledWith('/api/v1/bateria/ia/configurar', { school_id: 's1', documento_ids: ['d1'] });
  });

  it('429 → rate_limit con los segundos de espera', () => {
    const r = resultadoDeError(new BFFError(429, 'x', {}, 30));
    expect(r).toMatchObject({ kind: 'rate_limit', retryAfterSeconds: 30 });
  });

  it('sin red → mensaje de conexión; 500 → la IA no está disponible', () => {
    expect(resultadoDeError(new TypeError('Failed to fetch')).message).toMatch(/conexión/);
    expect(resultadoDeError(new BFFError(503, 'x')).message).toMatch(/no está disponible/);
  });

  it('el análisis de grupo se limpia antes de mostrarlo', async () => {
    bff.post.mockResolvedValueOnce({
      jornada_id: 'j1', team_id: 't1', cached: false, modelo: 'x',
      analisis: {
        resumen: ' Grupo parejo. ', fortalezas: [{ texto: 'Saque fuerte', pruebas: ['saque'] }, { texto: '' }, 3],
        debilidades: null, progreso: { mejoraron: [{ id: 'd1', detalle: '+10 %' }], retrocedieron: 'x' },
        propuestas: [{ titulo: 'Recepción', detalle: 'Dos sesiones', pruebas: ['recepcion'] }],
      },
      ids: { d1: { resultado_id: 'r1', subject_type: 'child', subject_id: 'c1' } },
    });
    const r = await analizarJornada('j1', 't1');
    expect(bff.post).toHaveBeenCalledWith('/api/v1/bateria/ia/analizar', { jornada_id: 'j1', team_id: 't1' });
    expect(r.kind === 'ok' && r.data.analisis).toEqual({
      resumen: 'Grupo parejo.',
      fortalezas: [{ texto: 'Saque fuerte', pruebas: ['saque'] }],
      debilidades: [],
      progreso: { mejoraron: [{ id: 'd1', detalle: '+10 %' }], retrocedieron: [] },
      propuestas: [{ titulo: 'Recepción', detalle: 'Dos sesiones', pruebas: ['recepcion'] }],
    });
    expect(r.kind === 'ok' && r.data.ids.d1.subject_id).toBe('c1');
  });

  it('d1, d2… se cambian por el nombre; sin nombre, «Deportista N»', () => {
    const a = humanizarAnalisis({
      resumen: 'd1 y d2 mejoraron; d12 no.', fortalezas: [{ texto: 'd1 lidera el saque', pruebas: [] }], debilidades: [],
      progreso: { mejoraron: [{ id: 'd2', detalle: 'd2 subió' }], retrocedieron: [] }, propuestas: [],
    }, {
      d1: { resultado_id: 'r1', subject_type: 'child', subject_id: 'c1' },
      d2: { resultado_id: 'r2', subject_type: 'child', subject_id: 'c2' },
    }, { c1: 'Laura Pérez' });
    expect(a.resumen).toBe('Laura Pérez y Deportista 2 mejoraron; Deportista 12 no.');
    expect(a.fortalezas[0].texto).toBe('Laura Pérez lidera el saque');
    expect(a.progreso.mejoraron[0]).toEqual({ id: 'd2', nombre: 'Deportista 2', detalle: 'Deportista 2 subió' });
  });

  it('borrador de observación: usa borrador.observacion; vacío → error', async () => {
    bff.post.mockResolvedValueOnce({ resultado_id: 'r1', borrador: { observacion: '   ', fortalezas: [], a_mejorar: [] } });
    expect((await analizarDeportista('r1')).kind).toBe('error');
    bff.post.mockResolvedValueOnce({ resultado_id: 'r1', borrador: { observacion: ' Buen saque. ', fortalezas: ['Saque'], a_mejorar: null } });
    expect(await analizarDeportista('r1')).toEqual({
      kind: 'ok', data: { resultado_id: 'r1', borrador: { observacion: 'Buen saque.', fortalezas: ['Saque'], a_mejorar: [] } },
    });
  });

  it('422, 502 y 504 con su mensaje', () => {
    expect(resultadoDeError(new BFFError(422, 'x', { error: 'La jornada no tiene resultados.' })).message).toBe('La jornada no tiene resultados.');
    expect(resultadoDeError(new BFFError(504, 'x')).message).toMatch(/tardó demasiado/);
    expect(resultadoDeError(new BFFError(502, 'x', {})).message).toMatch(/no pudimos usar/);
  });

  it('402 trae limited_by aparte del balance', () => {
    const r = resultadoDeError(new BFFError(402, 'x', { error: 'Sin IA', needs_more: true, limited_by: 'school', balance: { remaining_pct: 0 } }));
    expect(r.kind === 'needs_more' && r.balance?.limited_by).toBe('school');
  });

  it('cupo y «Quiero más»', () => {
    expect(textoCupo(null)).toBeNull();
    expect(textoCupo({ remaining_pct: 62.4, exhausted: false } as never)).toBe('Te queda el 62 % de tu IA este mes');
    expect(textoCupo({ remaining_pct: 0, exhausted: true } as never)).toBe('Usaste tu IA de este mes');
    expect(enlaceQuieroMas('Hola')).toMatch(/^https:\/\/wa\.me\/\d+\?text=Hola$/);
    expect(decodeURIComponent(enlaceQuieroMas(null))).toMatch(/batería de pruebas/);
  });
});

describe('IA de la batería: archivos', () => {
  const f = (name: string, type: string, size = 1000) => ({ name, type, size });

  it('acepta PDF, Excel, Word y fotos; máximo 5 y 20 MB', () => {
    const r = validarArchivos([
      f('manual.pdf', 'application/pdf'), f('foto.HEIC', ''), f('notas.txt', 'text/plain'),
      f('grande.pdf', 'application/pdf', MAX_BYTES_ARCHIVO + 1), f('planilla.xlsx', ''),
    ], 3);
    expect(r.aceptados).toEqual([0, 1]);
    expect(r.rechazos).toHaveLength(3);
    expect(r.rechazos.join(' ')).toMatch(/solo PDF/);
    expect(r.rechazos.join(' ')).toMatch(/20 MB/);
    expect(r.rechazos.join(' ')).toMatch(/máximo 5/);
  });

  it('sugiere el tipo por el archivo', () => {
    expect(tipoSugerido(f('hoja.jpg', 'image/jpeg'))).toBe('foto');
    expect(tipoSugerido(f('baremo_2026.xlsx', ''))).toBe('baremo');
    expect(tipoSugerido(f('planilla.xlsx', ''))).toBe('planilla');
    expect(tipoSugerido(f('manual.docx', ''))).toBe('manual');
  });

  it('el multipart lleva files[], school_id, tipo y los ids opcionales', () => {
    const file = new File(['x'], 'm.pdf', { type: 'application/pdf' });
    const foto = new File(['y'], 'h.jpg', { type: 'image/jpeg' });
    const fd = armarFormData({ schoolId: 's1', archivos: [{ file, tipo: 'manual' }, { file: foto, tipo: 'foto' }], jornadaId: 'j1' });
    expect(fd.get('school_id')).toBe('s1');
    expect(fd.getAll('tipo')).toEqual(['manual', 'foto']);
    expect(fd.getAll('files')).toHaveLength(2);
    expect(fd.get('tipos')).toBeNull();
    expect(fd.get('jornada_id')).toBe('j1');
    expect(fd.get('bateria_id')).toBeNull();
  });
});

const propuestaBase = (): PropuestaBff => ({
  definicion: {
    nombre: 'Batería del club', sport_key: 'voleibol',
    pruebas: [
      { clave: 'Saque', nombre: 'Saque', grupo: 'tecnica', calculo: 'aciertos', total: 20, unidad: '%', campos: [{ clave: 'z1', max: 5 }] },
      { clave: 'salto', nombre: 'Salto loco', grupo: 'fisica', calculo: 'formula_magica', unidad: 'cm', campos: [{ clave: 'valor' }] },
    ],
  },
  baremo: [
    { prueba_clave: 'salto', sexo: 'F', edad_min: 12, edad_max: 13, medio_min: 20, medio_max: 30, fuente: 'Manual p. 4' },
  ],
  categorias: { temporada: 2027, filas: [{ nombre: 'U15', anio_desde: 2012, anio_hasta: 2013, fuente: 'Fedevoleibol' }] },
  marcas: { 'pruebas.Saque': 'leido', 'pruebas.Saque.total': 'propuesto', 'baremo.salto': 'dudoso', cortes: 'leido' },
  dudas: [{ texto: 'El manual dice 20 balones y la planilla 15.', fuente_en_documento: 'p. 3' }, { texto: '' }],
});

describe('IA de la batería: revisión de la propuesta', () => {
  it('un tipo de cálculo que no existe se baja a «medida» y queda dudoso (§9b.1.4)', () => {
    const p = normalizarPropuesta(propuestaBase());
    expect(p.definicion.pruebas[1].calculo).toBe('medida');
    expect(marcaDe(p.marcas, 'pruebas.salto.calculo')).toBe('dudoso');
    expect(p.definicion.pruebas[0].clave).toBe('saque');
    expect(p.categorias).toEqual([{ temporada: 2027, filas: [{ nombre: 'U15', anio_desde: 2012, anio_hasta: 2013, fuente: 'Fedevoleibol' }] }]);
    expect(normalizarPropuesta({ ...propuestaBase(), categorias: null }).categorias).toEqual([]);
    expect(p.dudas).toHaveLength(1);
    expect(contarDudosos(p.marcas)).toBe(2);
  });

  it('la marca se hereda del padre y, sin marca, es «propuesto»', () => {
    const p = normalizarPropuesta(propuestaBase());
    // Las marcas del BFF (por clave) siguen a la clave normalizada «Saque» → «saque».
    const m = (ruta: string) => marcaDe(p.marcas, rutaDeMarca(p, ruta));
    expect(m('definicion.pruebas[0].nombre')).toBe('leido');
    expect(m('definicion.pruebas[0].campos[0].max')).toBe('leido');
    expect(m('definicion.pruebas[0].total')).toBe('propuesto');
    expect(m('baremo[0].medio_min')).toBe('dudoso');
    expect(m('definicion.corte_alto')).toBe('leido');
    expect(m('categorias[0].filas[0].nombre')).toBe('propuesto');
    expect(m('definicion.nombre')).toBe('propuesto');
  });

  it('rutaDeMarca traduce la ruta de la pantalla al vocabulario del BFF', () => {
    const p = normalizarPropuesta(propuestaBase());
    expect(rutaDeMarca(p, 'definicion.pruebas[1].calculo')).toBe('pruebas.salto.calculo');
    expect(rutaDeMarca(p, 'baremo[0].fuente')).toBe('baremo.salto.0.fuente');
    expect(rutaDeMarca(p, 'definicion.corte_bajo')).toBe('cortes.bajo');
    expect(rutaDeMarca(p, 'categorias[0].filas[2].anio_desde')).toBe('categorias.0.2.anio_desde');
  });

  it('explica cada tipo de cálculo en palabras', () => {
    expect(explicarCalculo({ calculo: 'aciertos', total: 20, campos: [{ clave: 'a' }, { clave: 'b' }], unidad: '%' })).toMatch(/2 campos.*20 intentos/);
    expect(explicarCalculo({ calculo: 'diferencia', total: null, campos: [], unidad: 'cm', reglas: { ref: 'alcance' } })).toMatch(/«alcance».*cm/);
    expect(explicarCalculo({ calculo: 'otra', total: null, campos: [], unidad: 'cm' })).toMatch(/sin cálculo automático/);
  });

  it('valida lo que la base rechazaría: total, edades y categorías solapadas', () => {
    const p = normalizarPropuesta(propuestaBase());
    expect(validarPropuesta(p)).toEqual([]);
    p.definicion.pruebas[0].total = null;
    p.baremo.push({ ...p.baremo[0], edad_min: 13, edad_max: 14 });
    p.categorias[0].filas.push({ nombre: 'U17', anio_desde: 2013, anio_hasta: 2014 });
    const errores = validarPropuesta(p).join(' | ');
    expect(errores).toMatch(/falta el total/);
    expect(errores).toMatch(/se cruzan/);
    expect(errores).toMatch(/U15.*U17/);
  });
});

describe('IA de la batería: guardar lo confirmado', () => {
  const deps = (): DepsGuardar => ({
    guardarDefinicion: vi.fn(async () => ({ id: 'b9', version: 1, estado: 'borrador', version_subio: false })),
    cargarBaremo: vi.fn(async () => 1),
    cargarCategorias: vi.fn(async () => 1),
  });

  it('definición → baremo → categorías, en borrador si no se activa', async () => {
    const d = deps();
    const p = normalizarPropuesta(propuestaBase());
    const r = await guardarPropuesta('s1', p, { activar: false }, undefined, d);
    expect(r.error).toBeNull();
    expect(d.guardarDefinicion).toHaveBeenCalledWith('s1', expect.objectContaining({ estado: 'borrador', nombre: 'Batería del club' }));
    expect(d.cargarBaremo).toHaveBeenCalledWith('b9', p.baremo);
    expect(d.cargarCategorias).toHaveBeenCalledWith('s1', 'voleibol', 2027, p.categorias[0].filas);
  });

  it('si el baremo falla, el reintento actualiza la MISMA batería (no crea otra)', async () => {
    const d = deps();
    (d.cargarBaremo as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('baremo_edades_solapadas'));
    const p = normalizarPropuesta(propuestaBase());
    const r1 = await guardarPropuesta('s1', p, { activar: true }, undefined, d);
    expect(r1.error).toBeInstanceOf(Error);
    expect(r1.estado).toEqual({ bateriaId: 'b9', baremoHecho: false, temporadasHechas: [] });
    const r2 = await guardarPropuesta('s1', p, { activar: true }, r1.estado, d);
    expect(r2.error).toBeNull();
    expect(d.guardarDefinicion).toHaveBeenLastCalledWith('s1', expect.objectContaining({ id: 'b9', estado: 'activa' }));
    expect(d.cargarCategorias).toHaveBeenCalledTimes(1);
  });
});

describe('IA de la batería: planilla o foto → importador', () => {
  const saque: Prueba = {
    id: 'p1', bateria_id: 'b1', clave: 'saque', nombre: 'Saque', grupo: 'tecnica', calculo: 'aciertos', total: 20, unidad: '%',
    campos: ['z1', 'z6'].map((c) => ({ clave: c, max: 5 })), reglas: {}, aplica_a: null, por_posicion: {},
    instructivo: null, montaje_url: null, orden: 1, activo: true,
  };

  it('confianza baja: número < 0,7, «baja»/«media» o sin dato', () => {
    expect(esConfianzaBaja(0.9)).toBe(false);
    expect(esConfianzaBaja(0.5)).toBe(true);
    expect(esConfianzaBaja('alta')).toBe(false);
    expect(esConfianzaBaja('baja')).toBe(true);
    expect(esConfianzaBaja(null)).toBe(true);
  });

  it('agrupa por deportista, ignora campos y pruebas que no existen y resalta lo dudoso', () => {
    const { lectura, dudosas, celdasDudosas } = lecturaDesdeFilasIa([
      { nombre_leido: 'Laura Pérez', confianza: 0.95, prueba_clave: 'saque', valores: { z1: 4, z6: '3', zz: 9 } },
      { nombre_leido: 'laura perez', confianza: 0.4, prueba_clave: 'recepcion', valores: { a: 1 } },
      { nombre_leido: 'Ana Ruiz', confianza: 0.9, baja_confianza: false, prueba_clave: 'saque', valores: { z1: 'x', z6: 2 }, campos_dudosos: ['z6', 'otro'] },
      { nombre_leido: '', confianza: 1, prueba_clave: 'saque', valores: { z1: 1 } },
    ], {
      temporada: 2027, fechaEvaluacion: '2026-12-01', pruebas: [saque], baremos: [],
      bateria: { corte_alto: 0.75, corte_bajo: 0.5, formula_fisico: 'con_nivel' },
    });
    expect(lectura.filas.map((f) => f.nombre)).toEqual(['Laura Pérez', 'Ana Ruiz']);
    expect(lectura.filas[0].capturas).toEqual({ saque: { z1: 4, z6: 3 } });
    // La prueba de cruce no inventa diferencias: «calculadas» = lo que calcula la app.
    expect(lectura.filas[0].calculadas.saque).toBeCloseTo(0.35);
    expect(lectura.errores).toHaveLength(1);
    expect(lectura.errores[0].mensaje).toMatch(/«x» no es un número/);
    expect(lectura.avisos.some((a) => /recepcion/.test(a.mensaje))).toBe(true);
    expect(dudosas[2]).toEqual(['saque']);
    expect(celdasDudosas).toEqual({ 2: { saque: ['z6'] } });
    expect(dudosas[1]).toBeUndefined();
    expect(lectura.avisos.some((a) => /Ana Ruiz.*no está segura/.test(a.mensaje))).toBe(true);
  });
});

describe('IA de la batería: editar un valor de la propuesta', () => {
  it('conValor cambia solo esa ruta y no muta el original', async () => {
    const { conValor } = await import('./ia');
    const p = normalizarPropuesta(propuestaBase());
    const q = conValor(p, 'definicion.pruebas[0].total', 15);
    expect(q.definicion.pruebas[0].total).toBe(15);
    expect(p.definicion.pruebas[0].total).toBe(20);
    expect(conValor(p, 'baremo.0.sexo', 'M').baremo[0].sexo).toBe('M');
    expect(() => conValor(p, 'nada.x.y', 1)).toThrow(/ruta_invalida/);
  });
});
