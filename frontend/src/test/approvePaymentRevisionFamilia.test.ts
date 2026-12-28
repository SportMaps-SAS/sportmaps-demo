/**
 * v7 (N6, séptima auditoría): aprobar_comprobante devuelve `revision_familia` y
 * `nota_revision` cuando el comprobante también se relaciona con otra cuenta o
 * identidad de la escuela. La app lo muestra (aviso visible) SIN los datos de la
 * otra familia: la nota trae lo que se acreditó en el cobro de la otra identidad.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), from: vi.fn() } }));

import {
  approvePayment, avisoRevisionFamilia, notaEsRevisionFamilia, AVISO_REVISION_FAMILIA,
} from '@/lib/approvePayment';

const NOTA_DB = 'Revisar: este comprobante también acreditó $300.000 en un cobro de otra identidad de la escuela (sin cuenta o sin datos en común); confirma que es la misma familia.';

describe('avisoRevisionFamilia', () => {
  it('con revision_familia devuelve el aviso fijo, sin el monto de la otra familia', () => {
    const a = avisoRevisionFamilia({ revision_familia: true, nota_revision: NOTA_DB });
    expect(a).toBe(AVISO_REVISION_FAMILIA);
    expect(a).toMatch(/^Revisar: este comprobante también se relaciona con otra cuenta/);
    expect(a).not.toMatch(/\$|300/);
  });

  it('sin revisión no hay aviso', () => {
    expect(avisoRevisionFamilia({ revision_familia: false, nota_revision: null })).toBeNull();
    expect(avisoRevisionFamilia(null)).toBeNull();
  });

  it('notaEsRevisionFamilia reconoce la nota del libro y no la de la pasarela', () => {
    expect(notaEsRevisionFamilia(`${NOTA_DB} · otra nota`)).toBe(true);
    expect(notaEsRevisionFamilia('Pago rechazado por la pasarela')).toBe(false);
    expect(notaEsRevisionFamilia(null)).toBe(false);
  });
});

describe('approvePayment con comprobante: resultado con revision_familia', () => {
  beforeEach(() => rpc.mockReset());

  it('propaga revisionFamilia y el aviso seguro', async () => {
    rpc.mockResolvedValue({
      data: { ok: true, estado: 'paid', es_abono: false, abono: 100000, saldo_pendiente: 0, revision_familia: true, nota_revision: NOTA_DB },
      error: null,
    });
    const r = await approvePayment({ id: 'p1', amount: 100000 }, { userId: 'u1', schoolId: 's1' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.revisionFamilia).toBe(true);
    expect(r.avisoRevision).toBe(AVISO_REVISION_FAMILIA);
  });

  it('sin revisión: el resultado de siempre (sin revisionFamilia ni aviso)', async () => {
    rpc.mockResolvedValue({ data: { ok: true, estado: 'paid', es_abono: false, abono: 100000, revision_familia: false, nota_revision: null }, error: null });
    const r = await approvePayment({ id: 'p1', amount: 100000 }, { userId: 'u1', schoolId: 's1' });
    expect(r).toEqual({ ok: true, isAbono: false, abono: 100000, saldoPendiente: 0 });
  });
});
