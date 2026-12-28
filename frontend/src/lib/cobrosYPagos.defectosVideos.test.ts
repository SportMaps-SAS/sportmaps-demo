import { describe, expect, it } from 'vitest';
import type { AdjustmentTag, OpenCharge } from '@/lib/api/chargeBatches';
import {
    adjustmentLabel,
    computeSingle,
    detallePorAtleta,
    newPendingDraft,
    saldoAplicadoEnCobro,
    sinRepetidos,
    textoDetalleAtleta,
} from './cobrosYPagos';

/** Camiseta de $80.000 a la que se le aplicó $45.000 de saldo de una hermana (caso del video 03c). */
function camisetaConSaldo(over: Partial<OpenCharge> = {}): OpenCharge {
    const adjustments: AdjustmentTag[] = [
        // El consumo deja DOS filas con el mismo origen: el crédito que recibió el cobro y el descuento que lo cubre.
        { origin: 'saldo_a_favor', kind: 'saldo_a_favor', amount: 45_000, sequence: 1 },
        { origin: 'saldo_a_favor', kind: 'descuento', amount: 45_000, sequence: 2 },
    ];
    return {
        id: 'p-camiseta',
        concept: 'Camiseta',
        payment_category: 'articulos',
        status: 'pending',
        due_date: '2026-12-20',
        amount: 35_000,
        list_amount: 80_000,
        discount_amount: 45_000,
        late_fee_amount: 0,
        amount_paid: 0,
        early_payment_discount_applied: null,
        en_revision: false,
        pago_en_curso: false,
        adjustments,
        ...over,
    } as OpenCharge;
}

const sel = (c: OpenCharge) => ({ charge: c, draft: { ...newPendingDraft(c.id, true) } });

describe('cobro con saldo a favor aplicado (chips repetidos y «Descuento total 56 %»)', () => {
    it('el saldo a favor tiene rótulo propio (no «saldo_a_favor» crudo)', () => {
        expect(adjustmentLabel({ origin: 'saldo_a_favor', kind: 'descuento', amount: 45_000 })).toBe('Saldo a favor −$45.000');
    });

    it('muestra UNA sola etiqueta del saldo (la fila-crédito no es una etiqueta)', () => {
        const r = computeSingle({ pending: [sel(camisetaConSaldo())], lines: [], global: null, paymentOn: false });
        const etiquetas = r.lines[0].tags.map((t) => t.label);
        expect(etiquetas).toEqual(['Saldo a favor −$45.000']);
    });

    it('el saldo aplicado NO dispara el aviso del 50 % (es medio de pago, no descuento)', () => {
        const r = computeSingle({ pending: [sel(camisetaConSaldo())], lines: [], global: null, paymentOn: false });
        expect(r.lines[0].over50).toBe(false);
        expect(r.lines[0].discountRatio).toBe(0);
    });

    it('un descuento comercial real >50 % sigue avisando, con o sin saldo aplicado', () => {
        const dosDescuentos = camisetaConSaldo({
            discount_amount: 45_000 + 20_000, // saldo 45.000 + convenio 20.000 = 81 % de la lista
            adjustments: [
                { origin: 'saldo_a_favor', kind: 'descuento', amount: 45_000, sequence: 1 },
                { origin: 'modal', kind: 'descuento', reason_code: 'convenio', amount: 20_000, sequence: 2 },
            ],
        });
        const r = computeSingle({ pending: [sel(dosDescuentos)], lines: [], global: null, paymentOn: false });
        expect(r.lines[0].discountRatio).toBeCloseTo(20_000 / 80_000);
        expect(r.lines[0].over50).toBe(false); // 25 %: el saldo no cuenta

        const mucho = camisetaConSaldo({
            discount_amount: 45_000 + 50_000,
            adjustments: [
                { origin: 'saldo_a_favor', kind: 'descuento', amount: 45_000, sequence: 1 },
                { origin: 'modal', kind: 'descuento', reason_code: 'convenio', amount: 50_000, sequence: 2 },
            ],
        });
        const r2 = computeSingle({ pending: [sel(mucho)], lines: [], global: null, paymentOn: false });
        expect(r2.lines[0].over50).toBe(true); // 62,5 % comercial
    });

    it('un descuento de hermanos junto al saldo conserva sus dos etiquetas distintas', () => {
        const c = camisetaConSaldo({
            discount_amount: 4_000 + 45_000,
            adjustments: [
                { origin: 'hermanos', kind: 'descuento', pct: 5, basis: 'porcentaje', amount: 4_000, sequence: 1 },
                { origin: 'saldo_a_favor', kind: 'saldo_a_favor', amount: 45_000, sequence: 2 },
                { origin: 'saldo_a_favor', kind: 'descuento', amount: 45_000, sequence: 3 },
            ],
        });
        const r = computeSingle({ pending: [sel(c)], lines: [], global: null, paymentOn: false });
        expect(r.lines[0].tags.map((t) => t.label)).toEqual(['Hermanos −5 %', 'Saldo a favor −$45.000']);
        expect(r.lines[0].over50).toBe(false);
    });

    it('saldoAplicadoEnCobro ignora lo revertido y la fila-crédito', () => {
        expect(saldoAplicadoEnCobro(camisetaConSaldo())).toBe(45_000);
        expect(saldoAplicadoEnCobro(camisetaConSaldo({
            adjustments: [{ origin: 'saldo_a_favor', kind: 'descuento', amount: 45_000, reverted: true }],
        }))).toBe(0);
        expect(saldoAplicadoEnCobro({ adjustments: undefined })).toBe(0);
    });

    it('sinRepetidos quita solo lo idéntico', () => {
        const t = (label: string, amount: number) => ({ label, amount, kind: 'auto' as const });
        expect(sinRepetidos([t('A', 1), t('A', 1), t('A', 2), t('B', 1)]).map((x) => `${x.label}${x.amount}`)).toEqual(['A1', 'A2', 'B1']);
    });
});

describe('detalle por atleta de «Nuevos cobros»', () => {
    const lines = [
        { ref: 'new:0:ana', amount_before: 150_000, amount_after: 150_000 },
        { ref: 'new:0:bea', amount_before: 150_000, amount_after: 142_500 },
        { ref: 'new:0:cami', amount_before: 150_000, amount_after: 135_000 },
        { ref: 'new:1:cami', amount_before: 30_000, amount_after: 30_000 },
    ];

    it('agrupa por atleta y calcula descuento y porcentaje', () => {
        const d = detallePorAtleta(lines);
        expect(d.ana).toEqual({ lista: 150_000, descuento: 0, neto: 150_000, pct: null });
        expect(d.bea).toEqual({ lista: 150_000, descuento: 7_500, neto: 142_500, pct: 5 });
        expect(d.cami).toEqual({ lista: 180_000, descuento: 15_000, neto: 165_000, pct: 8 });
    });

    it('el texto sigue el formato «lista · −% · neto»', () => {
        const d = detallePorAtleta(lines);
        expect(textoDetalleAtleta(d.bea)).toBe('lista $150.000 · −5 % · $142.500');
        expect(textoDetalleAtleta(d.ana)).toBe('lista $150.000');
    });

    it('ignora refs sin atleta y listas vacías', () => {
        expect(detallePorAtleta([{ ref: 'new:0', amount_before: 10, amount_after: 5 }])).toEqual({});
        expect(detallePorAtleta(undefined)).toEqual({});
    });
});
