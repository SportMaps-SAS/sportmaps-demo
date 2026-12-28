/**
 * Auditoría de abonos (2026-11-27, Monster: 14 clínicas pagadas por $300.000 con
 * comprobantes de $150.000). Desde 20261127130504 la aprobación de un cobro CON
 * comprobante va por la RPC aprobar_comprobante: la base decide pago completo o
 * abono con lo que trae el comprobante. approvePayment manda los argumentos
 * correctos y cuenta lo que DE VERDAD quedó (no activa ni avisa nada por su
 * cuenta: lo hace el núcleo). Sin comprobante (constancia) sigue el UPDATE.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const st = vi.hoisted(() => ({
    rpcResult: { data: null as unknown, error: null as null | { message: string } },
    updates: [] as Array<{ tabla: string; cambios: Record<string, unknown> }>,
    rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
}));

vi.mock('@/integrations/supabase/client', () => {
    function builder(tabla: string) {
        const api: any = {
            update: (c: Record<string, unknown>) => { st.updates.push({ tabla, cambios: c }); return api; },
            eq: () => api, in: () => api, is: () => api,
            maybeSingle: () => Promise.resolve({ data: { notes: null }, error: null }),
            select: (cols?: string) => (cols === 'notes' ? api
                : Promise.resolve({ data: [{ id: 'c1', payment_category: 'mensualidad', status: 'paid', amount_paid: 300000 }], error: null })),
            then: (ok: any, ko: any) => Promise.resolve({ data: null, error: null }).then(ok, ko),
        };
        return api;
    }
    return {
        supabase: {
            from: (t: string) => builder(t),
            rpc: (fn: string, args: Record<string, unknown>) => {
                st.rpcCalls.push({ fn, args });
                return Promise.resolve(fn === 'aprobar_comprobante' ? st.rpcResult : { data: null, error: null });
            },
        },
    };
});

const { approvePayment, approvalMath, resultadoReal, argsAprobarComprobante, mensajeErrorAprobar, notifyGroupApproved } =
    await import('@/lib/approvePayment');

const CLINICA = { id: 'c1', amount: 300000, amount_paid: 0, concept: 'Clínica', child_id: 'k1', parent_id: 'p1' };
const OPTS = { userId: 'admin-1', schoolId: 'esc-1', schoolName: 'Monster' };

beforeEach(() => {
    st.updates = [];
    st.rpcCalls = [];
    st.rpcResult = { data: { ok: true, estado: 'paid', es_abono: false, abono: 300000, saldo_pendiente: 0 }, error: null };
});

describe('argsAprobarComprobante (pura)', () => {
    it('sin abono ni confirmación: la base decide (p_abono null) y se manda lo pagado antes', () => {
        expect(argsAprobarComprobante({ ...CLINICA, amount_paid: 50000 }, OPTS)).toEqual({
            p_payment_id: 'c1', p_abono: null, p_pagado_antes: 50000,
            p_monto_confirmado: null, p_motivo_confirmado: null, p_avisar: true,
        });
    });
    it('abono explícito menor que el saldo', () => {
        expect(argsAprobarComprobante(CLINICA, { ...OPTS, abonoAmount: 150000 }).p_abono).toBe(150000);
    });
    it('un «abono» igual o mayor que el saldo no es abono', () => {
        expect(argsAprobarComprobante(CLINICA, { ...OPTS, abonoAmount: 300000 }).p_abono).toBeNull();
    });
    it('I3: pago completo confirmado con comprobante menor → abono = saldo + motivo, SIN valor confirmado falso', () => {
        const a = argsAprobarComprobante(CLINICA, { ...OPTS, confirmaPagoCompleto: true, motivoPagoCompleto: 'resto en efectivo' });
        expect(a).toMatchObject({ p_abono: 300000, p_monto_confirmado: null, p_motivo_confirmado: 'resto en efectivo' });
    });
    it('escuela con valor editable: el valor confirmado es el del comprobante', () => {
        const a = argsAprobarComprobante(CLINICA, { ...OPTS, confirmedAmount: 150000, confirmedReason: 'leyó mal' });
        expect(a).toMatchObject({ p_monto_confirmado: 150000, p_motivo_confirmado: 'leyó mal' });
    });
    it('notify:false no avisa (grupo: un solo aviso)', () => {
        expect(argsAprobarComprobante(CLINICA, { ...OPTS, notify: false }).p_avisar).toBe(false);
    });
});

describe('approvePayment con comprobante → RPC', () => {
    it('la base lo dejó como abono: lo dice el resultado y el front no activa ni avisa por su cuenta', async () => {
        st.rpcResult = { data: { ok: true, estado: 'partial', es_abono: true, abono: 150000, saldo_pendiente: 150000 }, error: null };
        const r = await approvePayment(CLINICA, OPTS);
        expect(r).toEqual({ ok: true, isAbono: true, abono: 150000, saldoPendiente: 150000 });
        expect(st.rpcCalls.map((c) => c.fn)).toEqual(['aprobar_comprobante']);
        expect(st.updates).toHaveLength(0);
    });
    it('pago completo', async () => {
        const r = await approvePayment(CLINICA, OPTS);
        expect(r).toEqual({ ok: true, isAbono: false, abono: 300000, saldoPendiente: 0 });
    });
    it('cobro que cambió o ya no está abierto → already_handled', async () => {
        st.rpcResult = { data: null, error: { message: 'cobro_cambio: el cobro cambió desde que se preparó' } };
        expect(await approvePayment(CLINICA, OPTS)).toMatchObject({ ok: false, reason: 'already_handled' });
        st.rpcResult = { data: null, error: { message: 'cobro_no_abierto: x' } };
        expect(await approvePayment(CLINICA, OPTS)).toMatchObject({ ok: false, reason: 'already_handled' });
    });
    it('comprobante ya acreditado en otros cobros → error legible', async () => {
        st.rpcResult = { data: null, error: { message: 'comprobante_ya_aplicado: x' } };
        const r = await approvePayment(CLINICA, OPTS);
        expect(r).toMatchObject({ ok: false, reason: 'error' });
        expect((r as { message: string }).message).toMatch(/ya se acreditó/);
    });
    it('errores del libro de comprobantes → mensajes legibles, sin códigos', () => {
        expect(mensajeErrorAprobar('comprobante_ya_acreditado: el comprobante ($90.000) ya acreditó $90.000').message).toMatch(/no se puede usar otra vez/);
        expect(mensajeErrorAprobar('supera_comprobante: el comprobante trae $150.000').message).toMatch(/confirma el pago completo/);
        expect(mensajeErrorAprobar('comprobante_otra_familia: este comprobante ya pagó').message).toMatch(/otra familia/);
    });
    it('mensajeErrorAprobar deja pasar lo desconocido', () => {
        expect(mensajeErrorAprobar('algo raro')).toEqual({ reason: 'error', message: 'algo raro' });
    });
});

describe('resultadoReal (pura, camino sin comprobante)', () => {
    it('la fila volvió partial: es abono por lo acreditado', () => {
        const pedido = approvalMath(CLINICA);
        expect(resultadoReal(pedido, { status: 'partial', amount_paid: 150000 }))
            .toEqual({ isAbono: true, abono: 150000, saldoPendiente: 150000 });
    });
    it('quedó paid: lo pedido', () => {
        expect(resultadoReal(approvalMath(CLINICA), { status: 'paid', amount_paid: 300000 }))
            .toEqual({ isAbono: false, abono: 300000, saldoPendiente: 0 });
    });
});

describe('notifyGroupApproved con lo que de verdad quedó', () => {
    it('si uno quedó como abono, el aviso lo dice', async () => {
        await notifyGroupApproved([
            { payment: CLINICA, label: 'Septiembre', isAbono: false, abono: 200000, saldoPendiente: 0 },
            { payment: { ...CLINICA, id: 'c2' }, label: 'Octubre', isAbono: true, abono: 50000, saldoPendiente: 150000 },
        ], 'Monster');
        const aviso = st.rpcCalls.find((c) => c.fn === 'notify_user');
        expect(aviso?.args.p_title).toBe('💰 Pago registrado');
        expect(String(aviso?.args.p_message)).toMatch(/confirmó tu pago de .*200\.000.* por Septiembre y registró un abono de .*50\.000.* por Octubre/);
    });
});
