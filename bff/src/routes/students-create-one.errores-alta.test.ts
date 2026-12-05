import { describe, it, expect, vi, beforeEach } from 'vitest';

// Cadena mínima de supabase: cada tabla devuelve lo que diga `estado`.
const estado = vi.hoisted(() => ({
  conteos: {} as Record<string, number>,
  errorConteo: null as any,
  errorDelete: null as any,
  deletes: [] as Array<{ id?: string; school_id?: string }>,
}));

vi.mock('../config/supabase', () => ({
  supabase: {
    from: (tabla: string) => ({
      select: () => ({ eq: async () => ({ count: estado.conteos[tabla] ?? 0, error: estado.errorConteo }) }),
      delete: () => {
        const filtros: Record<string, string> = {};
        const c: any = {
          eq: (k: string, v: string) => { filtros[k] = v; return c; },
          then: (res: any) => { estado.deletes.push({ ...filtros }); return Promise.resolve({ error: estado.errorDelete }).then(res); },
        };
        return c;
      },
    }),
  },
}));

import {
  AltaError, mapearErrorDuplicadoChildren, mapearErrorHermanosDesactualizado, revertirMenorHuerfano,
} from './students-create-one.route';

beforeEach(() => {
  estado.conteos = {}; estado.errorConteo = null; estado.errorDelete = null; estado.deletes = [];
});

describe('mapearErrorDuplicadoChildren — guard de duplicados → 409 legible', () => {
  const err = {
    code: '23505',
    message: 'Ya existe Ana Pérez en esta escuela (documento 123, nacido 2015-01-01). Si es la misma persona, edita esa ficha en vez de crear otra.',
    details: 'atleta_existente_id=11111111-2222-3333-4444-555555555555',
  };
  it('devuelve 409 ATLETA_DUPLICADO con el nombre y el id del posible duplicado', () => {
    const e = mapearErrorDuplicadoChildren(err)!;
    expect(e).toBeInstanceOf(AltaError);
    expect(e.status).toBe(409);
    expect(e.code).toBe('ATLETA_DUPLICADO');
    expect(e.message).toContain('"Ana Pérez"');
    expect(e.extra.existing_id).toBe('11111111-2222-3333-4444-555555555555');
  });
  it('reconoce también el choque con una ficha precargada', () => {
    const e = mapearErrorDuplicadoChildren({
      code: '23505',
      message: 'Ya existe una ficha de Luis Gómez en esta escuela (documento X, nacido Y), pendiente de vincular.',
      details: 'ficha_existente_id=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    })!;
    expect(e.extra.existing_name).toBe('Luis Gómez');
  });
  it('otro error de la base NO se disfraza de duplicado', () => {
    expect(mapearErrorDuplicadoChildren({ code: '42501', message: 'permission denied' })).toBeNull();
    expect(mapearErrorDuplicadoChildren(null)).toBeNull();
  });
});

describe('mapearErrorHermanosDesactualizado', () => {
  it('mapea el error de la RPC a 409 HERMANOS_DESACTUALIZADO', () => {
    const e = mapearErrorHermanosDesactualizado('hermanos_desactualizado: descuento esperado 10, recibido 0')!;
    expect(e.status).toBe(409);
    expect(e.code).toBe('HERMANOS_DESACTUALIZADO');
  });
  it('ignora otros mensajes', () => {
    expect(mapearErrorHermanosDesactualizado('plan_no_encontrado')).toBeNull();
  });
});

describe('revertirMenorHuerfano — sin huérfanos tras un alta fallida', () => {
  it('borra solo ese menor (por id y escuela) cuando no tiene dependientes', async () => {
    expect(await revertirMenorHuerfano('c-1', 's-1')).toBe(true);
    expect(estado.deletes).toEqual([{ id: 'c-1', school_id: 's-1' }]);
  });
  it('NO borra si ya tiene inscripción o cobros', async () => {
    estado.conteos = { payments: 1 };
    expect(await revertirMenorHuerfano('c-1', 's-1')).toBe(false);
    expect(estado.deletes).toEqual([]);
  });
  it('NO borra si no pudo verificar las dependencias', async () => {
    estado.errorConteo = { message: 'boom' };
    expect(await revertirMenorHuerfano('c-1', 's-1')).toBe(false);
    expect(estado.deletes).toEqual([]);
  });
  it('si el borrado falla, devuelve false sin lanzar', async () => {
    estado.errorDelete = { message: 'fk' };
    expect(await revertirMenorHuerfano('c-1', 's-1')).toBe(false);
  });
});
