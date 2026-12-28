import { describe, expect, it, vi } from 'vitest';
import type { Prueba, Resultado } from '@/lib/bateria/types';
import type { FilaExcel } from '@/lib/bateria/importarExcel';
import { ejecutarImportacion, type DepsImportacion, type EntradaImportacion } from './ejecutarImportacion';

const P = (clave: string, orden: number, aplica_a: string[] | null = null): Prueba => ({
  id: clave, bateria_id: 'b', clave, nombre: clave, grupo: 'tecnica', calculo: 'aciertos', total: 20, unidad: '%',
  campos: [{ clave: 'z1', max: 20 }], reglas: {}, aplica_a, por_posicion: {}, instructivo: null, montaje_url: null, orden, activo: true,
});
const PRUEBAS = [P('saque', 1), P('armado', 2, ['armador'])];

const fila = (n: number, nombre: string, extra: Partial<FilaExcel> = {}): FilaExcel => ({
  fila: n, nombre, sexo: 'F', nacimiento: '2012-01-01', posicionTexto: 'Pasador', posicionKey: 'armador',
  observacion: null, capturas: { saque: { z1: 10 }, armado: { z1: 5 } }, observaciones: {},
  calculadas: {} as FilaExcel['calculadas'], ...extra,
});

function deps(over: Partial<DepsImportacion> = {}): DepsImportacion {
  return {
    registrarAspirante: vi.fn(async () => ({ id: 'asp-1' })),
    completarDatos: vi.fn(async () => ({})),
    guardarLote: vi.fn(async (_j, _p, filas) => ({ guardadas: filas.length })),
    listarResultados: vi.fn(async () => []),
    guardarObservacion: vi.fn(async () => undefined),
    mensajeDeError: (e) => (e instanceof Error ? e.message : String(e)),
    ...over,
  };
}

const entrada = (over: Partial<EntradaImportacion> = {}): EntradaImportacion => ({
  jornada: { id: 'j1', tipo: 'convocatoria' },
  pruebas: PRUEBAS,
  filas: [fila(6, 'Laura'), fila(7, 'Nueva', { observacion: 'Buena actitud' })],
  decisiones: {
    6: { tipo: 'existente', subject_type: 'child', subject_id: 'c1', team_id: 't1', nombre: 'Laura' },
    7: { tipo: 'crear_aspirante' },
  },
  resultados: [],
  ...over,
});

describe('ejecutarImportacion', () => {
  it('crea aspirantes, completa datos, guarda un lote por prueba y la observación general', async () => {
    const d = deps({
      listarResultados: vi.fn(async () => [{ id: 'r-asp', subject_type: 'aspirante', subject_id: 'asp-1', estado: 'borrador' } as Resultado]),
    });
    const e = await ejecutarImportacion(entrada(), d);
    expect(e.terminado).toBe(true);
    expect(d.registrarAspirante).toHaveBeenCalledWith('j1', { nombre: 'Nueva', fecha_nacimiento: '2012-01-01', sexo: 'F', posicion_key: 'armador' });
    expect(d.completarDatos).toHaveBeenCalledWith({ jornadaId: 'j1', subjectType: 'child', subjectId: 'c1', sexo: 'F', posicionKey: 'armador', teamId: 't1' });
    expect(vi.mocked(d.guardarLote).mock.calls.map((c) => [c[1], c[2].map((x) => x.subject_id)])).toEqual([
      ['saque', ['asp-1', 'c1']], ['armado', ['asp-1', 'c1']],
    ]);
    expect(d.guardarObservacion).toHaveBeenCalledWith('r-asp', 'Buena actitud');
    expect(e.guardadas).toBe(4);
  });

  it('no pide datos que el resultado ya tiene, y no toca los cerrados', async () => {
    const d = deps();
    const resultados = [
      { id: 'r1', subject_type: 'child', subject_id: 'c1', sexo: 'F', posicion_key: 'armador', estado: 'borrador' },
      { id: 'r2', subject_type: 'child', subject_id: 'c2', sexo: null, posicion_key: null, estado: 'cerrado' },
    ] as Resultado[];
    const e = await ejecutarImportacion(entrada({
      filas: [fila(6, 'Laura'), fila(7, 'Cerrada')],
      decisiones: {
        6: { tipo: 'existente', subject_type: 'child', subject_id: 'c1', team_id: null, nombre: 'Laura' },
        7: { tipo: 'existente', subject_type: 'child', subject_id: 'c2', team_id: null, nombre: 'Cerrada' },
      },
      resultados,
    }), d);
    expect(d.completarDatos).not.toHaveBeenCalled();
    expect(vi.mocked(d.guardarLote).mock.calls.every((c) => c[2].every((x) => x.subject_id === 'c1'))).toBe(true);
    expect(e.avisos.some((a) => a.includes('Cerrada'))).toBe(true);
  });

  it('un solo Excel mezclado: deportistas a la jornada y aspirantes a su convocatoria', async () => {
    const d = deps({
      registrarAspirante: vi.fn(async () => ({ id: 'asp-nuevo' })),
      listarResultados: vi.fn(async () => []),
    });
    const e = await ejecutarImportacion(entrada({
      jornada: { id: 'dic', tipo: 'trimestre' },
      filas: [fila(6, 'Laura'), fila(7, 'Aspirante Suba'), fila(8, 'Nueva Norte')],
      decisiones: {
        6: { tipo: 'existente', subject_type: 'child', subject_id: 'c1', team_id: 't1', nombre: 'Laura' },
        7: { tipo: 'existente', subject_type: 'aspirante', subject_id: 'a-suba', team_id: null, nombre: 'Aspirante Suba', jornada_id: 'suba' },
        8: { tipo: 'crear_aspirante', jornada_id: 'norte' },
      },
    }), d);
    expect(e.terminado).toBe(true);
    expect(d.registrarAspirante).toHaveBeenCalledWith('norte', expect.objectContaining({ nombre: 'Nueva Norte' }));
    const porJornada = vi.mocked(d.guardarLote).mock.calls.map((c) => [c[0], c[1], c[2].map((x) => x.subject_id)]);
    expect(porJornada).toEqual([
      ['dic', 'saque', ['c1']], ['dic', 'armado', ['c1']],
      ['suba', 'saque', ['a-suba']], ['suba', 'armado', ['a-suba']],
      ['norte', 'saque', ['asp-nuevo']], ['norte', 'armado', ['asp-nuevo']],
    ]);
    expect(d.listarResultados).toHaveBeenCalledWith('suba');
    expect(d.listarResultados).toHaveBeenCalledWith('norte');
    expect(e.avisos).toEqual([]);
  });

  it('quien no es de los grupos del entrenador no tumba la prueba de los demás: se avisa y se guarda el resto', async () => {
    const sinPermiso = new Error('sin_permiso');
    const d = deps({
      guardarLote: vi.fn(async (_j, _p, filas) => {
        if (filas.some((f) => f.subject_id === 'ajeno')) throw sinPermiso;
        return { guardadas: filas.length };
      }),
    });
    const e = await ejecutarImportacion(entrada({
      jornada: { id: 'dic', tipo: 'trimestre' },
      filas: [fila(6, 'Laura'), fila(7, 'Ajeno')],
      decisiones: {
        6: { tipo: 'existente', subject_type: 'child', subject_id: 'c1', team_id: 't1', nombre: 'Laura' },
        7: { tipo: 'existente', subject_type: 'child', subject_id: 'ajeno', team_id: 't9', nombre: 'Ajeno' },
      },
      resultados: [
        { id: 'r1', subject_type: 'child', subject_id: 'c1', sexo: 'F', posicion_key: 'armador', estado: 'borrador' },
        { id: 'r2', subject_type: 'child', subject_id: 'ajeno', sexo: 'F', posicion_key: 'armador', estado: 'borrador' },
      ] as Resultado[],
    }), d);
    expect(e.terminado).toBe(true);
    expect(e.fallas).toEqual([]);
    expect(e.guardadas).toBe(2); // saque y armado de Laura
    expect(e.avisos.some((a) => a.includes('Ajeno') && a.includes('no es de tus grupos'))).toBe(true);
    // La segunda prueba ya no manda al ajeno.
    const ultima = vi.mocked(d.guardarLote).mock.calls.at(-1)!;
    expect(ultima[2].map((x) => x.subject_id)).toEqual(['c1']);
  });

  it('fuera de una convocatoria no crea aspirantes: los omite con aviso', async () => {
    const d = deps();
    const e = await ejecutarImportacion(entrada({ jornada: { id: 'j1', tipo: 'trimestre' } }), d);
    expect(d.registrarAspirante).not.toHaveBeenCalled();
    expect(e.avisos[0]).toMatch(/solo en una convocatoria/);
    expect(vi.mocked(d.guardarLote).mock.calls.flatMap((c) => c[2].map((x) => x.subject_id))).toEqual(['c1', 'c1']);
  });

  it('si un lote falla, «Volver a intentar» repite solo lo pendiente y no crea otra vez al aspirante', async () => {
    let falla = true;
    const d = deps({
      guardarLote: vi.fn(async (_j, p, filas) => {
        if (p === 'armado' && falla) throw new Error('Failed to fetch');
        return { guardadas: filas.length };
      }),
    });
    const e1 = await ejecutarImportacion(entrada(), d);
    expect(e1.terminado).toBe(false);
    expect(e1.fallas).toEqual([{ paso: 'lote', clave: 'armado', detalle: 'Failed to fetch' }]);
    expect(e1.lotesHechos).toEqual(['saque#0']);

    falla = false;
    const e2 = await ejecutarImportacion(entrada(), d, e1);
    expect(e2.terminado).toBe(true);
    expect(d.registrarAspirante).toHaveBeenCalledTimes(1);
    expect(d.completarDatos).toHaveBeenCalledTimes(1);
    expect(vi.mocked(d.guardarLote).mock.calls.map((c) => c[1])).toEqual(['saque', 'armado', 'armado']);
    expect(e2.guardadas).toBe(4);
  });

  it('si completar datos falla, ese deportista queda fuera de los lotes (no tumba a los demás)', async () => {
    const d = deps({ completarDatos: vi.fn(async () => { throw new Error('posicion_desconocida'); }) });
    const e = await ejecutarImportacion(entrada(), d);
    expect(e.fallas).toEqual([{ paso: 'datos', clave: 'Laura', detalle: 'posicion_desconocida' }]);
    expect(vi.mocked(d.guardarLote).mock.calls.flatMap((c) => c[2].map((x) => x.subject_id))).toEqual(['asp-1', 'asp-1']);
  });
});
