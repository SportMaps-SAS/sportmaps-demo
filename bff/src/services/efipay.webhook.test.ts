import { describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import {
    verifyEfipaySignature, mapEfipayStatus, mapEfipayPaymentMethod, parseEfipayWebhook, buildEfipayDedupKey,
} from './efipay.webhook';
import {
    crearCobroRedirect, consultarEstadoCobro, reembolsarTransaccion, listarSucursales, type EfipayFetch,
} from './efipay.service';

const TOKEN = 'tok_webhook_TEST';
const firmar = (b: Buffer, k = TOKEN) => crypto.createHmac('sha256', k).update(b).digest('hex');
const cuerpo = (o: unknown) => Buffer.from(JSON.stringify(o));
const aprobado = {
    transaction: { transaction_id: 20481, amount: 50000, payment_method: 'credit', reference_1: 'SCH-abc', status: 'Aprobada', status_key: 'approved' },
    checkout: { payment_gateway_id: 'pg-1' },
    meta: { event_id: 'ev-1', event_type: 'transaction.status_changed' },
};

describe('verifyEfipaySignature', () => {
    it('firma valida sobre bytes crudos -> true', () => {
        const b = cuerpo(aprobado);
        expect(verifyEfipaySignature({ rawBody: b, signatureHeader: firmar(b), webhookToken: TOKEN })).toBe(true);
    });
    it('acepta mayusculas/espacios y header en arreglo', () => {
        const b = cuerpo(aprobado);
        expect(verifyEfipaySignature({ rawBody: b, signatureHeader: [` ${firmar(b).toUpperCase()} `], webhookToken: TOKEN })).toBe(true);
    });
    it('cuerpo re-serializado distinto -> false', () => {
        const b = Buffer.from('{"a":1,"b":2}');
        const otro = Buffer.from('{"b":2,"a":1}');
        expect(verifyEfipaySignature({ rawBody: otro, signatureHeader: firmar(b), webhookToken: TOKEN })).toBe(false);
    });
    it('llave equivocada / sin header / sin cuerpo / sin llave -> false', () => {
        const b = cuerpo(aprobado);
        expect(verifyEfipaySignature({ rawBody: b, signatureHeader: firmar(b, 'otra'), webhookToken: TOKEN })).toBe(false);
        expect(verifyEfipaySignature({ rawBody: b, signatureHeader: undefined, webhookToken: TOKEN })).toBe(false);
        expect(verifyEfipaySignature({ rawBody: undefined, signatureHeader: firmar(b), webhookToken: TOKEN })).toBe(false);
        expect(verifyEfipaySignature({ rawBody: Buffer.alloc(0), signatureHeader: firmar(b), webhookToken: TOKEN })).toBe(false);
        expect(verifyEfipaySignature({ rawBody: b, signatureHeader: firmar(b), webhookToken: '' })).toBe(false);
    });
    it('firma malformada no lanza', () => {
        const b = cuerpo(aprobado);
        for (const h of ['zz', 'g'.repeat(64), 'ab', '', firmar(b) + 'ff', 'é'.repeat(64)]) {
            expect(() => verifyEfipaySignature({ rawBody: b, signatureHeader: h, webhookToken: TOKEN })).not.toThrow();
            expect(verifyEfipaySignature({ rawBody: b, signatureHeader: h, webhookToken: TOKEN })).toBe(false);
        }
    });
});

describe('mapeos', () => {
    it('status_key', () => {
        expect(mapEfipayStatus('approved')).toBe('paid');
        expect(mapEfipayStatus('rejected')).toBe('rejected');
        expect(mapEfipayStatus('failed')).toBe('failed');
        expect(mapEfipayStatus('cancelled')).toBe('refunded');
        expect(mapEfipayStatus('reversed')).toBe('refunded');
        for (const k of ['authorized', 'for_pay', 'pending', 'algo_nuevo', '', null, undefined]) expect(mapEfipayStatus(k as any)).toBe('pending');
    });
    it('medio de pago', () => {
        expect(mapEfipayPaymentMethod('credit')).toBe('card');
        expect(mapEfipayPaymentMethod('debit')).toBe('card');
        expect(mapEfipayPaymentMethod('pse')).toBe('pse');
        expect(mapEfipayPaymentMethod('cash')).toBe('cash');
        expect(mapEfipayPaymentMethod(null)).toBe('other');
    });
});

describe('parseEfipayWebhook', () => {
    it('status_changed aprobado', () => {
        const e = parseEfipayWebhook(cuerpo(aprobado))!;
        expect(e).toMatchObject({
            eventId: 'ev-1', transactionId: '20481', paymentGatewayId: 'pg-1', internalStatus: 'paid',
            amount: 50000, paymentMethod: 'card', references: ['SCH-abc'], isExpired: false, dedupKey: 'ev-1',
        });
    });
    it('expired: sin transaction_id ni monto, dedup por id del cobro', () => {
        const e = parseEfipayWebhook(cuerpo({
            transaction: { transaction_id: null, payment_gateway_id: 'pg-9', amount: null, status_key: 'rejected' },
            meta: { event_type: 'transaction.expired' },
        }))!;
        expect(e.isExpired).toBe(true);
        expect(e.transactionId).toBeNull();
        expect(e.amount).toBeNull();
        expect(e.internalStatus).toBe('rejected');
        expect(e.dedupKey).toBe('pg-pg-9:rejected');
    });
    it('sin event_id usa transaction_id:status_key', () => {
        const e = parseEfipayWebhook(cuerpo({ transaction: { transaction_id: 7, status_key: 'approved' } }))!;
        expect(e.dedupKey).toBe('7:approved');
    });
    it('basura -> null sin lanzar', () => {
        for (const x of ['no json', '[]', 'null', '1']) expect(parseEfipayWebhook(x)).toBeNull();
    });
    it('buildEfipayDedupKey sin datos -> null', () => {
        expect(buildEfipayDedupKey({ transactionId: null, paymentGatewayId: null, statusKey: 'approved' })).toBeNull();
    });
});

describe('cliente HTTP (fetch inyectado)', () => {
    const resp = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
    const T = 'SECRETO-API-123';

    it('crearCobroRedirect arma el body y devuelve url', async () => {
        const f = vi.fn(async () => resp(200, { saved: true, payment_id: 'p-1', url: 'https://sag.efipay.co/x' })) as unknown as EfipayFetch;
        const r = await crearCobroRedirect({ token: T, fetchImpl: f }, { office: 3, amountCop: 50000, description: 'Mensualidad', references: ['SCH-1'], idempotent: true });
        expect(r).toEqual({ ok: true, data: { paymentId: 'p-1', url: 'https://sag.efipay.co/x' } });
        const [url, init] = (f as any).mock.calls[0];
        expect(url).toBe('https://sag.efipay.co/api/v1/payment/generate-payment');
        expect(init.headers.Authorization).toBe(`Bearer ${T}`);
        expect(init.headers['X-Idempotency-Enabled']).toBe('true');
        const b = JSON.parse(init.body);
        expect(b).toMatchObject({ office: 3, payment: { amount: 50000, currency_type: 'COP', checkout_type: 'redirect' }, advanced_options: { references: ['SCH-1'] } });
    });
    it('valida monto y descripcion sin llamar', async () => {
        const f = vi.fn() as any;
        expect((await crearCobroRedirect({ token: T, fetchImpl: f }, { office: 1, amountCop: 0, description: 'Mensualidad', references: [] })).ok).toBe(false);
        expect((await crearCobroRedirect({ token: T, fetchImpl: f }, { office: 1, amountCop: 10, description: 'ab', references: [] })).ok).toBe(false);
        expect(f).not.toHaveBeenCalled();
    });
    it('error HTTP y de red nunca filtran el token', async () => {
        const f1: EfipayFetch = async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => `bad Bearer ${T} ${T}` });
        const r1 = await consultarEstadoCobro({ token: T, fetchImpl: f1 }, 'abcdef12-3456');
        expect(r1.ok).toBe(false);
        expect(JSON.stringify(r1)).not.toContain(T);
        const f2: EfipayFetch = async () => { throw new Error(`boom ${T}`); };
        const r2 = await consultarEstadoCobro({ token: T, fetchImpl: f2 }, 'abcdef12-3456');
        expect(r2.ok).toBe(false);
        expect(JSON.stringify(r2)).not.toContain(T);
    });
    it('consultarEstadoCobro normaliza estado; rechaza id con caracteres raros', async () => {
        const f = (async () => resp(200, { transaction_id: 5, status: 'Aprobada', status_key: 'approved', amount: 1000, payment_gateway_id: 'pg' })) as unknown as EfipayFetch;
        const r = await consultarEstadoCobro({ token: T, fetchImpl: f }, 'abcdef12-3456');
        expect(r.ok && r.data).toMatchObject({ transactionId: '5', internalStatus: 'paid', amount: 1000 });
        expect((await consultarEstadoCobro({ token: T, fetchImpl: f }, '../x')).ok).toBe(false);
    });
    it('consultarEstadoCobro entiende el sobre {data:{...}}', async () => {
        const f = (async () => resp(200, { data: { transaction_id: 9, status: 'Aprobada', status_key: 'approved', amount: '20000.00', reference_1: 'SCH-1' } })) as unknown as EfipayFetch;
        const r = await consultarEstadoCobro({ token: T, fetchImpl: f }, 'abcdef12-3456');
        expect(r.ok && r.data).toMatchObject({ transactionId: '9', internalStatus: 'paid', amount: 20000, references: ['SCH-1'] });
    });
    it('crearCobroRedirect manda result_urls y rechaza las que no son https', async () => {
        const f = vi.fn(async () => resp(200, { saved: true, payment_id: 'p-1', url: 'https://sag.efipay.co/x' })) as unknown as EfipayFetch;
        const base = { office: 1, amountCop: 5000, description: 'Prueba', references: ['SCH-1'] };
        await crearCobroRedirect({ token: T, fetchImpl: f }, { ...base, resultUrls: { webhook: 'https://bff.example/api/v1/webhooks/efipay/sandbox' } });
        expect(JSON.parse((f as any).mock.calls[0][1].body).advanced_options).toEqual({
            references: ['SCH-1'], result_urls: { webhook: 'https://bff.example/api/v1/webhooks/efipay/sandbox' },
        });
        const r = await crearCobroRedirect({ token: T, fetchImpl: f }, { ...base, resultUrls: { webhook: 'http://localhost:3000/x' } });
        expect(r).toEqual({ ok: false, error: 'efipay_url_invalida' });
        expect(f).toHaveBeenCalledTimes(1);
    });
    it('listarSucursales usa GET sin cuerpo y normaliza', async () => {
        const f = vi.fn(async () => resp(200, [{ id: 7, name: 'Principal', main: true, active: true }, { name: 'sin id' }])) as unknown as EfipayFetch;
        const r = await listarSucursales({ token: T, fetchImpl: f });
        expect(r).toEqual({ ok: true, data: [{ id: 7, name: 'Principal', main: true, active: true }] });
        const [url, init] = (f as any).mock.calls[0];
        expect(url).toBe('https://sag.efipay.co/api/v1/offices/get');
        expect(init.method).toBe('GET');
        expect(init.body).toBeUndefined();
    });
    it('reembolso: comentario obligatorio y respuesta', async () => {
        const f = (async () => resp(200, { reversed: true, message: 'ok' })) as unknown as EfipayFetch;
        expect((await reembolsarTransaccion({ token: T, fetchImpl: f }, { transactionId: 5, comment: ' ' })).ok).toBe(false);
        const r = await reembolsarTransaccion({ token: T, fetchImpl: f }, { transactionId: 5, comment: 'Duplicado', amountCop: 1000 });
        expect(r).toEqual({ ok: true, data: { reversed: true, message: 'ok' } });
    });
});
