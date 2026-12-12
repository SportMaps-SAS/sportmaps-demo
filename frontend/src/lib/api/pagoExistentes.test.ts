import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/lib/api/chargeBatches', () => ({
    chargeBatchesApi: { preview: vi.fn(), create: vi.fn() },
    CHARGE_BATCH_ERROR_MESSAGE: { PAGO_EN_CURSO: 'La familia tiene un pago en línea en curso.' },
}));

import { chargeBatchesApi } from '@/lib/api/chargeBatches';
import { aplicarDescuentos, cargarCobrosAbiertos, DescuentoError } from './pagoExistentes';
import { armarLineas, type ChargeAbierto } from '@/lib/pagoExistentes';

const m = vi.mocked(chargeBatchesApi);
const cobro = (id: string, child: string, over: Partial<ChargeAbierto> = {}): ChargeAbierto => ({
    id, child_id: child, athlete_name: child, concept: 'Mensualidad', amount: 122500, amount_paid: 0,
    late_fee_amount: 0, due_date: '2026-12-01', status: 'overdue', period_year: 2026, period_month: 11, ...over,
});

beforeEach(() => {
    vi.resetAllMocks();
    m.preview.mockResolvedValue({ preview_hash: 'h', errors: [] } as never);
    m.create.mockResolvedValue({ batch_id: 'b', duplicated: false, discount_total: 6125 } as never);
});

describe('C1 — aplicarDescuentos LANZA en el primer fallo', () => {
    const lineas = () => armarLineas([cobro('p1', 'c1'), cobro('p2', 'c2')], { c1: 5, c2: 10 });

    it('si falla la 2.ª hermana lanza DescuentoError con quién falló y lo que sí se aplicó', async () => {
        m.create.mockResolvedValueOnce({ batch_id: 'b1', duplicated: false, discount_total: 6125 } as never)
            .mockRejectedValueOnce(new Error('El cobro cambió de estado'));
        const err = await aplicarDescuentos(lineas()).catch((e) => e);
        expect(err).toBeInstanceOf(DescuentoError);
        expect(err.childId).toBe('c2');
        expect(err.message).toBe('El cobro cambió de estado');
        expect(err.aplicados.map((r: { childId: string }) => r.childId)).toEqual(['c1']);
        expect(m.create).toHaveBeenCalledTimes(2);
    });

    it('si la vista previa trae un bloqueo, lanza con el mensaje en español del código', async () => {
        m.preview.mockResolvedValueOnce({ preview_hash: 'h', errors: [{ code: 'PAGO_EN_CURSO' }] } as never);
        const err = await aplicarDescuentos(lineas()).catch((e) => e);
        expect(err).toBeInstanceOf(DescuentoError);
        expect(err.message).toMatch(/pago en línea en curso/);
        expect(m.create).not.toHaveBeenCalled();
    });

    it('si todo sale bien devuelve un resultado ok por hermana y no lanza', async () => {
        const r = await aplicarDescuentos(lineas());
        expect(r.map((x) => [x.childId, x.ok])).toEqual([['c1', true], ['c2', true]]);
    });

    it('un cobro sin descuento ni recargo que condonar no genera ninguna llamada', async () => {
        const r = await aplicarDescuentos(armarLineas([cobro('p1', 'c1')], {}));
        expect(r).toEqual([]);
        expect(m.preview).not.toHaveBeenCalled();
    });
});

describe('I1 — cargarCobrosAbiertos exige el mes', () => {
    it('sin periodo no carga nada y avisa', async () => {
        await expect(cargarCobrosAbiertos('s1', ['c1'], null)).rejects.toThrow(/de qué mes/);
    });
});
