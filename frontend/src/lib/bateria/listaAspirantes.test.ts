import { describe, expect, it } from 'vitest';
import type { Posicion } from './types';
import {
  ListaInvalidaError, campoDeEncabezado, leerFilasLista, matrizDeHoja, posicionDeTexto,
  resumenLote, resumenTraer, sexoDeTexto, telefonoDeTexto,
} from './listaAspirantes';

const POSICIONES: Posicion[] = [
  { position_key: 'armador', sigla: 'A', nombre: 'Pasador', orden: 1 },
  { position_key: 'punta', sigla: 'P', nombre: 'Auxiliar', orden: 2 },
  { position_key: 'libero', sigla: 'L', nombre: 'Líbero', orden: 3 },
  { position_key: 'central', sigla: 'C', nombre: 'Central', orden: 4 },
];
const HOY = '2026-12-04';

describe('campoDeEncabezado', () => {
  it.each([
    ['Nombre completo', 'nombre'], ['NOMBRES', 'nombre'], ['Deportista', 'nombre'], ['Apellidos', 'apellidos'],
    ['Fecha de nacimiento', 'fecha'], ['F. Nac', 'fecha'], ['Año', 'anio'], ['Año de nacimiento', 'anio'],
    ['Sexo', 'sexo'], ['Género', 'sexo'], ['Rama', 'sexo'], ['Celular', 'telefono'], ['Teléfono acudiente', 'telefono'],
    ['WhatsApp', 'telefono'], ['Documento', 'documento'], ['Cédula', 'documento'], ['TI', 'documento'],
    ['Posición', 'posicion'],
  ])('«%s» → %s', (enc, campo) => {
    expect(campoDeEncabezado(enc)).toBe(campo);
  });

  it('ignora lo que no conoce y el documento del acudiente', () => {
    expect(campoDeEncabezado('Observaciones')).toBeNull();
    expect(campoDeEncabezado('Nombre del acudiente')).toBeNull();
    expect(campoDeEncabezado('Documento del acudiente')).toBeNull();
    expect(campoDeEncabezado('')).toBeNull();
  });
});

describe('valores sueltos', () => {
  it('sexo tolerante', () => {
    expect(sexoDeTexto('F')).toBe('F');
    expect(sexoDeTexto('Femenina')).toBe('F');
    expect(sexoDeTexto('Damas')).toBe('F');
    expect(sexoDeTexto('masc.')).toBe('M');
    expect(sexoDeTexto('Varones')).toBe('M');
    expect(sexoDeTexto('mixto')).toBeNull();
  });

  it('celular en dígitos; con letras o muy corto no es número', () => {
    expect(telefonoDeTexto('+57 300 111 2233')).toBe('573001112233');
    expect(telefonoDeTexto('wau-CO.-b-c')).toBeNull();
    expect(telefonoDeTexto('12')).toBeNull();
  });

  it('posición por clave, nombre del club o sigla; «(a)» no estorba', () => {
    expect(posicionDeTexto('Armador(a)', POSICIONES)).toBe('armador');
    expect(posicionDeTexto('pasador', POSICIONES)).toBe('armador');
    expect(posicionDeTexto('LIBERO', POSICIONES)).toBe('libero');
    expect(posicionDeTexto('L', POSICIONES)).toBe('libero');
    expect(posicionDeTexto('Delantero', POSICIONES)).toBeNull();
    expect(posicionDeTexto(null, POSICIONES)).toBeNull();
  });

  it('«No aplica» (los más chicos sin posición) solo si el club tiene esa posición', () => {
    const conNoAplica = [...POSICIONES, { position_key: 'sin_posicion', sigla: 'N/A', nombre: 'No aplica', orden: 9 }];
    expect(posicionDeTexto('No aplica', conNoAplica)).toBe('sin_posicion');
    expect(posicionDeTexto('N/A', conNoAplica)).toBe('sin_posicion');
    expect(posicionDeTexto('Aún no tengo posición', conNoAplica)).toBe('sin_posicion');
    expect(posicionDeTexto('No aplica', POSICIONES)).toBeNull();
    expect(posicionDeTexto('N/A', POSICIONES)).toBeNull();
  });

  it('posición en femenino, con «/a» y con nombres comunes', () => {
    const VOLEY: Posicion[] = [
      { position_key: 'armador', sigla: 'ARM', nombre: 'Armador', orden: 1 },
      { position_key: 'punta', sigla: 'PUN', nombre: 'Punta', orden: 2 },
      { position_key: 'central', sigla: 'CEN', nombre: 'Central', orden: 3 },
      { position_key: 'opuesto', sigla: 'OPU', nombre: 'Opuesto', orden: 4 },
      { position_key: 'libero', sigla: 'LIB', nombre: 'Líbero', orden: 5 },
    ];
    expect(posicionDeTexto('Armadora', VOLEY)).toBe('armador');
    expect(posicionDeTexto('Opuesta', VOLEY)).toBe('opuesto');
    expect(posicionDeTexto('Armador/a', VOLEY)).toBe('armador');
    expect(posicionDeTexto('Opuesto/a', VOLEY)).toBe('opuesto');
    expect(posicionDeTexto('Punta receptora', VOLEY)).toBe('punta');
    expect(posicionDeTexto('Receptora', VOLEY)).toBe('punta');
    expect(posicionDeTexto('Colocadora', VOLEY)).toBe('armador');
    expect(posicionDeTexto('Levantador', VOLEY)).toBe('armador');
    expect(posicionDeTexto('Punta', VOLEY)).toBe('punta');
    expect(posicionDeTexto('Pasadora', POSICIONES)).toBe('armador');
    // Sinónimo de una posición que el club no tiene: no se inventa.
    expect(posicionDeTexto('Opuesta', POSICIONES)).toBeNull();
    expect(posicionDeTexto('Delantera', VOLEY)).toBeNull();
    expect(posicionDeTexto('Aún no tengo posición', VOLEY)).toBeNull();
  });
});

describe('leerFilasLista', () => {
  it('encuentra el encabezado bajo un título y lee cada columna', () => {
    const m: unknown[][] = [
      ['Convocatoria diciembre — Club Monster'],
      [],
      ['Nombres', 'Apellidos', 'Fecha de nacimiento', 'Sexo', 'Celular', 'Documento', 'Posición', 'Observaciones'],
      ['Mariana', 'Gómez Rojas', new Date(Date.UTC(2011, 4, 20)), 'F', '300 111 2233', '1.000.111', 'Armador(a)', 'x'],
      ['Juan Pablo', 'Ruiz', 2010, 'Masculino', null, null, 'Aún no tengo posición', null],
      ['Sofía', 'Pérez', '14/03/2012', 'mujer', 'wau-CO', null, 'Delantera', null],
      [null, null, null, null, null, null, null, 'nota suelta'],
      ['', '', null, null, null, null, null, null],
      ['', '', '2011-01-01', null, null, null, null, null],
      ['Fecha Mala', '', '31/02/2011', null, null, null, null, null],
      ['Año Futuro', '', 2030, null, null, null, null, null],
    ];
    const r = leerFilasLista(m, POSICIONES, HOY);
    expect(r.filaEncabezado).toBe(3);
    expect(r.columnas).toMatchObject({ nombre: 'Nombres', apellidos: 'Apellidos', fecha: 'Fecha de nacimiento', posicion: 'Posición' });
    expect(r.filas).toEqual([
      { fila: 4, nombre: 'Mariana Gómez Rojas', fecha_nacimiento: '2011-05-20', anio: null, sexo: 'F', telefono: '3001112233', documento: '1.000.111', posicion_key: 'armador' },
      { fila: 5, nombre: 'Juan Pablo Ruiz', fecha_nacimiento: null, anio: 2010, sexo: 'M', telefono: null, documento: null, posicion_key: null },
      { fila: 6, nombre: 'Sofía Pérez', fecha_nacimiento: '2012-03-14', anio: null, sexo: 'F', telefono: null, documento: null, posicion_key: null },
    ]);
    // «Aún no tengo posición» no es un aviso; «Delantera» y el celular «wau-CO» sí.
    expect(r.avisos.map((a) => a.fila)).toEqual([6, 6]);
    expect(r.errores).toEqual([
      { fila: 9, motivo: 'Falta el nombre' },
      { fila: 10, motivo: 'Fecha de nacimiento inválida (usa dd/mm/aaaa)' },
      { fila: 11, motivo: 'Año de nacimiento inválido' },
    ]);
  });

  it('columna de año aparte (y la fecha exacta gana si las dos vienen)', () => {
    const r = leerFilasLista([
      ['Nombre', 'Año', 'Fecha nacimiento'],
      ['Ana Uno', '2013', null],
      ['Ana Dos', 2012, '2012-08-09'],
      ['Ana Tres', 'dos mil', null],
    ], POSICIONES, HOY);
    expect(r.filas.map((f) => [f.nombre, f.fecha_nacimiento, f.anio])).toEqual([
      ['Ana Uno', null, 2013],
      ['Ana Dos', '2012-08-09', null],
    ]);
    expect(r.errores).toEqual([{ fila: 4, motivo: 'Año de nacimiento inválido' }]);
  });

  it('sin columna de nombre: error claro', () => {
    expect(() => leerFilasLista([['Fecha', 'Sexo'], ['2011-01-01', 'F']], POSICIONES, HOY)).toThrow(ListaInvalidaError);
    expect(() => leerFilasLista([], POSICIONES, HOY)).toThrow(/columna del nombre/);
  });

  it('nombre muy largo y documento muy largo no se suben', () => {
    const r = leerFilasLista([
      ['Nombre', 'Documento'],
      ['x'.repeat(141), null],
      ['Ana Larga', '1'.repeat(31)],
    ], POSICIONES, HOY);
    expect(r.filas).toEqual([]);
    expect(r.errores.map((e) => e.motivo)).toEqual(['El nombre pasa de 140 letras', 'El documento pasa de 30 caracteres']);
  });
});

describe('matrizDeHoja', () => {
  it('arma la matriz 1-based de exceljs como 0-based', () => {
    const celdas: Record<string, unknown> = { '1:1': 'Nombre', '2:1': 'Ana', '2:2': 'F' };
    const ws = {
      name: 'Hoja1', rowCount: 2, columnCount: 2,
      getRow: (f: number) => ({ getCell: (c: number) => ({ value: celdas[`${f}:${c}`] ?? null }) }),
    };
    expect(matrizDeHoja(ws)).toEqual([['Nombre', null], ['Ana', 'F']]);
  });
});

describe('resúmenes en palabras', () => {
  it('traer', () => {
    expect(resumenTraer({ creados: 5, ya_estaban: 2, sin_datos: 1, total: 8, descartadas: 1 }))
      .toBe('Listo: 5 aspirantes nuevos y 2 ya estaban en la lista. 1 inscripción no trae el nombre: no se pudo pasar. Las descartadas (1) no se traen.');
    expect(resumenTraer({ creados: 1, ya_estaban: 0, sin_datos: 0, total: 1 })).toBe('Listo: 1 aspirante nuevo.');
    expect(resumenTraer({ creados: 0, ya_estaban: 0, sin_datos: 0, total: 0 })).toBe('Todavía no hay inscritos en esta convocatoria.');
    expect(resumenTraer({ creados: 0, ya_estaban: 0, sin_datos: 0, total: 0, descartadas: 2 }))
      .toBe('No hay inscritos para traer: 2 inscripciones están descartadas.');
    expect(resumenTraer({ creados: 0, ya_estaban: 5, sin_datos: 0, total: 5, sede_ambigua: 2 }))
      .toBe('Listo: 0 aspirantes nuevos y 5 ya estaban en la lista. 2 inscripciones viejas solo dicen la sede y esa sede tiene más de una convocatoria: agrégalas a mano si son de esta.');
    expect(resumenTraer({ creados: 0, ya_estaban: 0, sin_datos: 0, total: 0, sede_ambigua: 1 }))
      .toBe('Todavía no hay inscritos en esta convocatoria. 1 inscripción vieja solo dice la sede y esa sede tiene más de una convocatoria: agrégala a mano si es de esta.');
  });

  it('lote', () => {
    expect(resumenLote({ creados: 3, ya_estaban: 1, errores: [{ fila: 4, motivo: 'x' }] }))
      .toBe('Listo: 3 aspirantes nuevos y 1 ya estaba en la lista. 1 fila no se subió.');
  });
});
