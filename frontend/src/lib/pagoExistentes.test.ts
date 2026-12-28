import { describe, it, expect, vi } from 'vitest';

// El módulo de datos importa el cliente de Supabase y el del BFF: aquí solo se prueba el armado del cuerpo.
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/lib/api/bffClient', () => ({ bffClient: { get: vi.fn(), post: vi.fn() } }));

import {
    armarLineas, sumaNeto, validarPago, descuentoEnPesos, clasificarCobros, familiaUnica, MAX_COBROS_FAMILIA,
    type ChargeAbierto, type LineaPagoExistente,
} from './pagoExistentes';
import { MENSAJE_RECIBIDO_MENOR } from './payments/pagoFamilia';
import { cuerpoDescuentoHermanos } from './api/pagoExistentes';

const HOY = '2026-12-11';
const cobro = (over: Partial<ChargeAbierto> = {}): ChargeAbierto => ({
    id: 'p1', child_id: 'c1', athlete_name: 'Manuela', concept: 'Mensualidad noviembre',
    amount: 122500, amount_paid: 0, late_fee_amount: 0, due_date: '2026-12-01', status: 'overdue',
    period_year: 2026, period_month: 11, ...over,
});
const pago = (lineas: LineaPagoExistente[], over: Partial<Parameters<typeof validarPago>[0]> = {}) => ({
    lineas, recibido: sumaNeto(lineas), metodo: 'transfer' as const, recibidoPor: 'Ana', fecha: '2026-11-09', hoy: HOY, ...over,
});

describe('armarLineas / sumaNeto — escalones 5 % y 10 % de Dreamers', () => {
    const manuela = cobro({ id: 'p1', child_id: 'c1' });
    const valeria = cobro({ id: 'p2', child_id: 'c2', athlete_name: 'Valeria' });

    it('122.500 con 5 % → 116.375 y con 10 % → 110.250; suman 226.625 (el recibo de Carolina Fonseca)', () => {
        const l = armarLineas([manuela, valeria], { c1: 5, c2: 10 });
        expect(l.map((x) => x.neto)).toEqual([116375, 110250]);
        expect(sumaNeto(l)).toBe(226625);
        expect(l.map((x) => x.saldoBase)).toEqual([122500, 122500]);
    });

    it('el total no depende de a cuál hermana le toca cada porcentaje', () => {
        expect(sumaNeto(armarLineas([manuela, valeria], { c1: 10, c2: 5 }))).toBe(226625);
    });

    it('sin porcentaje (primera hermana) no hay descuento', () => {
        const [l] = armarLineas([manuela], {});
        expect(l.pct).toBe(0);
        expect(l.neto).toBe(122500);
    });

    it('el recargo NO se descuenta: se descuenta solo el valor sin recargo', () => {
        const conMora = cobro({ amount: 130000, late_fee_amount: 7500 }); // 122.500 + 7.500 de mora
        const [l] = armarLineas([conMora], { c1: 5 });
        expect(descuentoEnPesos(conMora, 5)).toBe(6125);
        expect(l.neto).toBe(123875); // 130.000 − 6.125, la mora sigue entera
        expect(l.saldoBase).toBe(122500);
    });

    it('el neto es lo que cobra la RPC (amount − descuento): un abono previo NO se resta, por eso esos cobros se excluyen', () => {
        const [l] = armarLineas([cobro({ amount_paid: 50000 })], { c1: 10 });
        expect(l.neto).toBe(122500 - 12250);
        expect(l.saldoBase).toBe(122500);
    });

    it('I2: el recargo se muestra aparte y «condonar» lo resta del neto (el % sigue sobre el valor sin recargo)', () => {
        const conMora = cobro({ amount: 125000, late_fee_amount: 2500 });
        const [sin] = armarLineas([conMora], { c1: 5 });
        expect(sin.recargo).toBe(2500);
        expect(sin.saldoBase).toBe(122500);
        expect(sin.neto).toBe(125000 - 6125);
        expect(sin.condonaRecargo).toBeUndefined();
        const [con] = armarLineas([conMora], { c1: 5 }, { condonar: { p1: true } });
        expect(con.condonaRecargo).toBe(true);
        expect(con.neto).toBe(125000 - 6125 - 2500);
    });

    it('condonar sin recargo no hace nada', () => {
        const [l] = armarLineas([cobro()], {}, { condonar: { p1: true } });
        expect(l.condonaRecargo).toBeUndefined();
        expect(l.neto).toBe(122500);
    });

    it('un cobro que ya trae descuento de hermanos no recibe otro (no se rebaja dos veces)', () => {
        const [l] = armarLineas([cobro({ amount: 116375, descuento_hermanos_previo: 6125 })], { c1: 5 });
        expect(l.pct).toBe(0);
        expect(l.yaConDescuento).toBe(true);
        expect(l.neto).toBe(116375);
    });

    it('porcentajes fuera de rango se acotan a 0–100', () => {
        expect(armarLineas([cobro()], { c1: 250 })[0].neto).toBe(0);
        expect(armarLineas([cobro()], { c1: -5 })[0].neto).toBe(122500);
    });

    it('dos cobros de la MISMA deportista (mismo child) son válidos y suman por separado', () => {
        const l = armarLineas([cobro({ id: 'a' }), cobro({ id: 'b', period_month: 12 })], { c1: 10 });
        expect(l).toHaveLength(2);
        expect(sumaNeto(l)).toBe(110250 * 2);
    });
});

describe('validarPago', () => {
    const lineas = armarLineas(
        [cobro({ id: 'p1', child_id: 'c1' }), cobro({ id: 'p2', child_id: 'c2' })],
        { c1: 5, c2: 10 },
    );

    it('el pago completo del recibo es válido', () => {
        expect(validarPago(pago(lineas, { recibido: 226625 }))).toBeNull();
    });

    it('recibido menor que la suma → el mensaje de «registra cada cobro con su abono»', () => {
        expect(validarPago(pago(lineas, { recibido: 226624 }))).toBe(MENSAJE_RECIBIDO_MENOR);
        // Sin aplicar el descuento (suma 245.000), lo que pagaron (226.625) no alcanza.
        const sinDescuento = armarLineas([cobro({ id: 'p1' }), cobro({ id: 'p2', child_id: 'c2' })], {});
        expect(validarPago(pago(sinDescuento, { recibido: 226625 }))).toBe(MENSAJE_RECIBIDO_MENOR);
    });

    it('recibir de más es válido (el excedente lo reparte la RPC como saldo a favor)', () => {
        expect(validarPago(pago(lineas, { recibido: 230000 }))).toBeNull();
    });

    it('monto vacío, cero o inválido', () => {
        expect(validarPago(pago(lineas, { recibido: 0 }))).toBe('Escribe cuánto recibiste.');
        expect(validarPago(pago(lineas, { recibido: Number.NaN }))).toBe('Escribe cuánto recibiste.');
    });

    it('un mismo cobro repetido en la lista', () => {
        const repetidas = armarLineas([cobro({ id: 'p1' }), cobro({ id: 'P1' })], {});
        expect(validarPago(pago(repetidas))).toMatch(/repetido/);
    });

    it('sin cobros marcados', () => {
        expect(validarPago(pago([]))).toBe('Marca al menos un cobro para registrar su pago.');
    });

    it('falta el método', () => {
        expect(validarPago(pago(lineas, { metodo: null }))).toMatch(/cómo recibiste el pago/);
    });

    it('falta la fecha, fecha mal formada o futura', () => {
        expect(validarPago(pago(lineas, { fecha: '' }))).toMatch(/fecha/);
        expect(validarPago(pago(lineas, { fecha: '09/11/2026' }))).toMatch(/fecha/);
        expect(validarPago(pago(lineas, { fecha: '2026-12-12' }))).toMatch(/futura/);
    });

    it('un mes pasado SÍ se puede registrar (la fecha del pago es la real, 9-nov)', () => {
        expect(validarPago(pago(lineas, { fecha: '2026-11-09' }))).toBeNull();
    });

    it('falta quién recibió; con comprobante ya no se exige', () => {
        expect(validarPago(pago(lineas, { recibidoPor: '' }))).toMatch(/quién recibió/);
        expect(validarPago(pago(lineas, { recibidoPor: ' ' }))).toMatch(/quién recibió/);
        expect(validarPago(pago(lineas, { recibidoPor: '', conComprobante: true }))).toBeNull();
    });
});

describe('cuerpoDescuentoHermanos — el cuerpo que viaja al BFF', () => {
    it('modo un atleta, sin cobros nuevos, descuento % con motivo «hermanos» y pay_amount 0 (no paga)', () => {
        const [l] = armarLineas([cobro({ id: '11111111-1111-4111-8111-111111111111' })], { c1: 5 });
        expect(cuerpoDescuentoHermanos('c1', [l])).toEqual({
            mode: 'single',
            target: { kind: 'athlete', ids: ['c1'] },
            athletes: [{ type: 'child', id: 'c1' }],
            lines: [],
            pending: [{
                payment_id: '11111111-1111-4111-8111-111111111111',
                seen: { amount: 122500, amount_paid: 0 },
                discount: {
                    basis: 'porcentaje', value: 5, reason_code: 'hermanos',
                    reason_text: 'Descuento por hermanos (escalón de la escuela)',
                },
                pay_amount: 0,
                close_mode: 'abono',
            }],
        });
    });

    it('I2: «condonar recargo» viaja como waive_late_fee (sin value = todo el recargo), con o sin descuento', () => {
        const conMora = cobro({ id: '22222222-2222-4222-8222-222222222222', amount: 125000, late_fee_amount: 2500 });
        const [l] = armarLineas([conMora], { c1: 5 }, { condonar: { [conMora.id]: true } });
        const [p] = cuerpoDescuentoHermanos('c1', [l]).pending;
        expect(p.waive_late_fee).toEqual({ reason_text: 'Recargo condonado al registrar el pago atrasado' });
        expect(p.discount).toMatchObject({ basis: 'porcentaje', value: 5, reason_code: 'hermanos' });

        const [soloCondona] = armarLineas([conMora], { c1: 0 }, { condonar: { [conMora.id]: true } });
        const [q] = cuerpoDescuentoHermanos('c1', [soloCondona]).pending;
        expect(q.discount).toBeUndefined();
        expect(q.waive_late_fee).toBeDefined();
    });

    it('sin condonar no manda waive_late_fee', () => {
        const [l] = armarLineas([cobro({ id: '33333333-3333-4333-8333-333333333333', amount: 125000, late_fee_amount: 2500 })], { c1: 5 });
        expect(cuerpoDescuentoHermanos('c1', [l]).pending[0].waive_late_fee).toBeUndefined();
    });
});

describe('I1/I3 — clasificarCobros: solo mensualidades pendientes/vencidas sin abono', () => {
    it('una mensualidad (categoría nula o «mensualidad») pendiente o vencida se puede pagar', () => {
        const r = clasificarCobros([cobro({ id: 'a', payment_category: null }), cobro({ id: 'b', status: 'pending', payment_category: 'mensualidad' })]);
        expect(r.pagables.map((c) => c.id)).toEqual(['a', 'b']);
        expect(r.excluidos).toEqual([]);
    });

    it('un cobro «partial» o con abono queda fuera con su motivo', () => {
        const r = clasificarCobros([cobro({ id: 'a', status: 'partial' }), cobro({ id: 'b', amount_paid: 1000 })]);
        expect(r.pagables).toEqual([]);
        expect(r.excluidos.map((x) => x.charge.id)).toEqual(['a', 'b']);
        expect(r.excluidos.every((x) => /abono/.test(x.motivo))).toBe(true);
    });

    it('un torneo o un artículo con periodo queda fuera: no es mensualidad', () => {
        const r = clasificarCobros([cobro({ id: 't', payment_category: 'torneo' }), cobro({ id: 'x', payment_category: 'articulos' })]);
        expect(r.pagables).toEqual([]);
        expect(r.excluidos.every((x) => /no es una mensualidad/.test(x.motivo))).toBe(true);
    });
});

describe('C2 — familiaUnica: la misma regla que la RPC (familia_distinta)', () => {
    it('una sola menor siempre es válida', () => {
        expect(familiaUnica(['c1'], null).ok).toBe(true);
    });
    it('mismo acudiente (parent_id no nulo) → ok', () => {
        expect(familiaUnica(['c1', 'c2'], { parentPorChild: { c1: 'p', c2: 'p' }, grupoPorChild: {} }).ok).toBe(true);
    });
    it('acudientes distintos → no es una familia', () => {
        const r = familiaUnica(['c1', 'c2'], { parentPorChild: { c1: 'p', c2: 'q' }, grupoPorChild: {} });
        expect(r.ok).toBe(false);
        expect(r.mensaje).toMatch(/misma familia/);
    });
    it('sin acudiente (parent_id nulo) y sin vínculo → no es una familia', () => {
        expect(familiaUnica(['c1', 'c2'], { parentPorChild: { c1: null, c2: null }, grupoPorChild: {} }).ok).toBe(false);
    });
    it('sin acudiente pero en el mismo grupo de hermanas vinculadas → ok (el caso Alfonso Fonseca)', () => {
        expect(familiaUnica(['c1', 'c2'], { parentPorChild: { c1: 'p', c2: null }, grupoPorChild: { c1: 'g', c2: 'g' } }).ok).toBe(true);
    });
    it('una está vinculada y la otra no → no es una familia', () => {
        expect(familiaUnica(['c1', 'c2'], { parentPorChild: { c1: null, c2: null }, grupoPorChild: { c1: 'g' } }).ok).toBe(false);
    });
    it('grupos distintos → no es una familia', () => {
        expect(familiaUnica(['c1', 'c2'], { parentPorChild: {}, grupoPorChild: { c1: 'g', c2: 'h' } }).ok).toBe(false);
    });
    it('sin poder comprobarlo (info null) con 2 menores no se deja pasar', () => {
        expect(familiaUnica(['c1', 'c2'], null).ok).toBe(false);
    });
});

describe('C2 — validarPago revisa ANTES del paso 1 lo que la RPC va a rechazar', () => {
    const mk = (n: number) => armarLineas(
        Array.from({ length: n }, (_, i) => cobro({ id: `p${i}`, child_id: `c${i}` })), {},
    );

    it(`más de ${MAX_COBROS_FAMILIA} cobros → error con el máximo`, () => {
        expect(validarPago(pago(mk(MAX_COBROS_FAMILIA)))).toBeNull();
        expect(validarPago(pago(mk(MAX_COBROS_FAMILIA + 1)))).toMatch(/máximo por pago es 12/);
    });

    it('un cobro con abono o «partial» → se manda a «Un atleta»', () => {
        const abono = armarLineas([cobro({ amount_paid: 5000 })], {});
        expect(validarPago(pago(abono))).toMatch(/abono.*Un atleta/);
        const parcial = armarLineas([cobro({ status: 'partial' })], {});
        expect(validarPago(pago(parcial))).toMatch(/abono.*Un atleta/);
    });

    it('familia distinta → el mensaje de la familia', () => {
        const l = mk(2);
        expect(validarPago(pago(l, { familia: { ok: false, mensaje: 'No son hermanas.' } }))).toBe('No son hermanas.');
        expect(validarPago(pago(l, { familia: { ok: true } }))).toBeNull();
    });
});
