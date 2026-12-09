import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock mínimo de supabase: registra la RPC y el INSERT para ver cuál camino se usa.
const estado = vi.hoisted(() => ({
  rpcs: [] as Array<{ fn: string; args: any }>,
  inserts: [] as any[],
  rpcResp: { data: 'nuevo-id' as any, error: null as any },
  insResp: { data: { id: 'ins-id' } as any, error: null as any },
}));

vi.mock('../config/supabase', () => ({
  supabase: {
    rpc: async (fn: string, args: any) => { estado.rpcs.push({ fn, args }); return estado.rpcResp; },
    from: () => ({
      insert: (row: any) => {
        estado.inserts.push(row);
        return { select: () => ({ single: async () => estado.insResp }) };
      },
    }),
  },
}));

import { insertarMenor } from './students-create-one.route';

const row = { full_name: 'Ana Gómez', school_id: 's1', is_active: true };

beforeEach(() => {
  estado.rpcs = []; estado.inserts = [];
  estado.rpcResp = { data: 'nuevo-id', error: null };
  estado.insResp = { data: { id: 'ins-id' }, error: null };
});

describe('insertarMenor — alta de menor con y sin confirmación de duplicado', () => {
  it('sin allowDuplicate hace el INSERT normal y NO llama la RPC (el guard de la base protege)', async () => {
    const r = await insertarMenor({ schoolId: 's1', row, allowDuplicate: false, actorId: 'u1' });
    expect(estado.rpcs).toHaveLength(0);
    expect(estado.inserts).toEqual([row]);
    expect(r).toEqual({ child: { id: 'ins-id' }, childErr: null });
  });

  it('con allowDuplicate usa la RPC con escuela, datos y quien confirma; no inserta directo', async () => {
    const r = await insertarMenor({ schoolId: 's1', row, allowDuplicate: true, actorId: 'u1' });
    expect(estado.inserts).toHaveLength(0);
    expect(estado.rpcs).toHaveLength(1);
    expect(estado.rpcs[0].fn).toBe('crear_menor_confirmando_duplicado');
    expect(estado.rpcs[0].args).toMatchObject({ p_school_id: 's1', p_menor: row, p_actor: 'u1' });
    expect(r).toEqual({ child: { id: 'nuevo-id' }, childErr: null });
  });

  it('devuelve el error de la RPC (sin_permiso) para que la ruta lo convierta en 403', async () => {
    estado.rpcResp = { data: null, error: { code: '42501', message: 'sin_permiso: solo el equipo de la escuela puede confirmar un duplicado' } };
    const r = await insertarMenor({ schoolId: 's1', row, allowDuplicate: true, actorId: 'u2' });
    expect(r.child).toBeNull();
    expect(r.childErr?.message).toMatch(/^sin_permiso/);
  });

  it('el error del INSERT normal (guard de duplicados) también se devuelve intacto', async () => {
    estado.insResp = { data: null, error: { code: '23505', message: 'Ya existe Ana Gómez en esta escuela', details: 'atleta_existente_id=x' } };
    const r = await insertarMenor({ schoolId: 's1', row, allowDuplicate: false, actorId: 'u1' });
    expect(r.child).toBeNull();
    expect(r.childErr?.code).toBe('23505');
  });
});
