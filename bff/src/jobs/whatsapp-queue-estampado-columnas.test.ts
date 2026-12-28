/**
 * `estamparComprobante` escribe la lectura COMPLETA del servidor (spec
 * seguridad-veredicto-comprobante §3.4, §7.3): con el guard de la base, lo que
 * mande la familia se ignora, así que `ocr_currency`, `ocr_time`,
 * `ocr_destination_name`, `ocr_raw_response` y `receipt_reference_norm` (antes
 * solo del navegador) los pone el servidor. Y el sellado de la app escribe solo
 * si el cobro sigue con el MISMO archivo. Datos inventados.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const llamadas: { op: string; args: any[] }[] = [];
let respuesta: { data: any; error: any } = { data: [{ id: 'p1' }], error: null };
/** (N5, auditoría 7) La fila que lee `mediosVacios` (método y canal del cobro). */
let filaLeida: any = null;

function chain() {
    const c: any = {};
    for (const m of ['select', 'eq', 'in', 'not', 'neq', 'limit', 'update', 'is']) {
        c[m] = (...args: any[]) => { llamadas.push({ op: m, args }); return c; };
    }
    c.maybeSingle = () => Promise.resolve({ data: filaLeida, error: null });
    c.then = (ok: any, ko: any) => Promise.resolve(respuesta).then(ok, ko);
    return c;
}

vi.mock('../config/supabase', () => ({
    supabase: { from: () => chain(), rpc: () => Promise.resolve({ data: null, error: null }) },
}));

const contexto = vi.fn();
vi.mock('../services/receipt-context.service', () => ({
    buildVerdictContext: (...a: any[]) => { contexto(...a); return Promise.resolve({ today: '2026-11-25', expectedAmount: a[1]?.expectedAmount }); },
}));

import { estamparComprobante, columnasDeLectura } from './whatsapp-queue.job';
import { evaluateVerdict } from '../services/receipt-verdict';

const OCR = {
    amount: 142500, currency: 'COP', date: '2026-11-25', time: '10:31', bank: 'Nequi', reference: 'M-00944183',
    destination: '3001112222', destinationName: 'Escuela Demo', originName: 'Familia Demo', isReceipt: true,
    isTransactionList: false, missingFields: [], provider: 'gemini', rawResponse: '{"amount":142500,"currency":"COP"}',
};
const SHA = 'a'.repeat(64);
const PAGO = { id: 'p1', amount: 150000, concept: 'Mensualidad 11/2026', due_date: null, child_id: 'h1', atleta: null };

beforeEach(() => { llamadas.length = 0; contexto.mockClear(); respuesta = { data: [{ id: 'p1' }], error: null }; filaLeida = null; });

describe('columnasDeLectura', () => {
    it('incluye las columnas que antes solo escribía el navegador', () => {
        const v = evaluateVerdict(OCR, { today: '2026-11-25' });
        const cols = columnasDeLectura(OCR, v, SHA);
        expect(cols).toMatchObject({
            receipt_image_sha256: SHA,
            receipt_image_sha256_source: 'server_verified',
            ocr_amount: 142500, ocr_currency: 'COP', ocr_date: '2026-11-25', ocr_time: '10:31',
            ocr_bank: 'Nequi', ocr_reference: 'M-00944183', ocr_destination: '3001112222',
            ocr_destination_name: 'Escuela Demo', ocr_origin_name: 'Familia Demo', ocr_provider: 'gemini',
            ocr_raw_response: { amount: 142500, currency: 'COP' },
            receipt_reference_norm: v.referenceNorm,
            receipt_verdict: v.verdict,
        });
        expect(cols.receipt_reference_norm).toBeTruthy();
        expect(typeof cols.receipt_verdict_at).toBe('string');
    });

    it('respuesta cruda que no es JSON: se guarda el texto', () => {
        const v = evaluateVerdict(OCR, { today: '2026-11-25' });
        expect(columnasDeLectura({ ...OCR, rawResponse: 'no json' }, v, SHA).ocr_raw_response).toBe('no json');
        expect(columnasDeLectura({ ...OCR, rawResponse: undefined }, v, SHA).ocr_raw_response).toBeNull();
    });
});

describe('estamparComprobante', () => {
    const ctx = { schoolId: 's1', storagePath: 'u1/a.png', sha: SHA, ocr: OCR, queueId: 'q1' };

    it('el bot: escribe las columnas nuevas, sin condición de archivo', async () => {
        const r = await estamparComprobante(ctx, PAGO);
        expect(r.ok).toBe(true);
        const upd = llamadas.find((l) => l.op === 'update')!.args[0];
        expect(upd).toMatchObject({
            receipt_url: 'u1/a.png', status: 'awaiting_approval',
            ocr_currency: 'COP', ocr_time: '10:31', ocr_destination_name: 'Escuela Demo',
            ocr_raw_response: { amount: 142500, currency: 'COP' },
        });
        expect(upd.receipt_reference_norm).toBe('M00944183');
        // (N5) No se pudo leer el método/canal (filaLeida null): ante la duda no se tocan.
        expect(upd).not.toHaveProperty('payment_method');
        expect(upd).not.toHaveProperty('payment_channel');
        expect(llamadas).toContainEqual({ op: 'in', args: ['status', ['pending', 'overdue']] });
        expect(llamadas.some((l) => l.op === 'eq' && l.args[0] === 'receipt_url')).toBe(false);
        // (2026-11-27) Nunca sobre un cobro que ya tiene comprobante: un cobro guarda UN archivo.
        expect(llamadas).toContainEqual({ op: 'is', args: ['receipt_url', null] });
    });

    it('(2026-11-27) el bot sobre un cobro que YA tiene comprobante: la base no toca nada → actualizado: false (no pisa el archivo)', async () => {
        respuesta = { data: [], error: null };
        const r = await estamparComprobante(ctx, PAGO);
        expect(r).toMatchObject({ ok: true, actualizado: false });
        expect(llamadas).toContainEqual({ op: 'is', args: ['receipt_url', null] });
    });

    it('caminos con estados propios (saldo de un abono, enlace público) no exigen receipt_url vacío', async () => {
        await estamparComprobante(ctx, PAGO, 50000, { estados: ['partial'] });
        expect(llamadas.some((l) => l.op === 'is')).toBe(false);
    });

    it('el sellado: solo si el cobro sigue con ESE archivo, desde awaiting_approval, con la categoría real', async () => {
        await estamparComprobante(ctx, PAGO, 142500, {
            estados: ['awaiting_approval'],
            archivo: 'u1/a.png',
            categoria: { paymentCategory: 'mensualidad', concept: 'Mensualidad 11/2026' },
        });
        expect(llamadas).toContainEqual({ op: 'in', args: ['status', ['awaiting_approval']] });
        expect(llamadas).toContainEqual({ op: 'eq', args: ['receipt_url', 'u1/a.png'] });
        expect(contexto).toHaveBeenCalledWith('s1', expect.objectContaining({
            imageSha256: SHA, expectedAmount: 142500, paymentId: 'p1',
            paymentCategory: 'mensualidad', concept: 'Mensualidad 11/2026',
        }));
    });

    it('archivo cambiado en el medio → actualizado: false', async () => {
        respuesta = { data: [], error: null };
        const r = await estamparComprobante(ctx, PAGO, 142500, { estados: ['awaiting_approval'], archivo: 'u1/a.png' });
        expect(r).toMatchObject({ ok: true, actualizado: false });
    });

    it('(D-A8) `archivo: null` con estados propios (Por clasificar sin archivo previo): solo si el cobro SIGUE sin comprobante', async () => {
        await estamparComprobante(ctx, PAGO, 50000, { estados: ['pending', 'overdue', 'partial'], archivo: null });
        expect(llamadas).toContainEqual({ op: 'is', args: ['receipt_url', null] });
        expect(llamadas.some((l) => l.op === 'eq' && l.args[0] === 'receipt_url')).toBe(false);
    });

    it('(N5) método/canal con valor (efectivo de un abono, o el «manual» por defecto) NUNCA se cambian', async () => {
        for (const fila of [
            { payment_method: 'cash', payment_channel: 'cash' },
            { payment_method: 'transfer', payment_channel: 'saldo_a_favor' },
            { payment_method: 'pse', payment_channel: 'pse' },
        ]) {
            llamadas.length = 0;
            filaLeida = fila;
            await estamparComprobante(ctx, PAGO, 100000, { estados: ['pending', 'overdue', 'partial'], archivo: null });
            const upd = llamadas.find((l) => l.op === 'update')!.args[0];
            expect(upd).not.toHaveProperty('payment_method');
            expect(upd).not.toHaveProperty('payment_channel');
            expect(upd).toMatchObject({ status: 'awaiting_approval', receipt_url: 'u1/a.png' });
        }
        // Con `estados` de awaiting_approval (el sellado de la app, el caso de N5): igual.
        llamadas.length = 0;
        filaLeida = { payment_method: 'cash', payment_channel: 'cash' };
        await estamparComprobante(ctx, PAGO, 100000, { estados: ['awaiting_approval'], archivo: 'u1/a.png' });
        expect(llamadas.find((l) => l.op === 'update')!.args[0]).not.toHaveProperty('payment_channel');
    });

    it('(N5) solo lo VACÍO (NULL) se llena con transfer, y la escritura exige que siga vacío', async () => {
        filaLeida = { payment_method: null, payment_channel: 'manual' };
        await estamparComprobante(ctx, PAGO, 150000, { estados: ['pending', 'overdue', 'partial'] });
        let upd = llamadas.find((l) => l.op === 'update')!.args[0];
        expect(upd).toMatchObject({ payment_method: 'transfer' });
        expect(upd).not.toHaveProperty('payment_channel');
        expect(llamadas).toContainEqual({ op: 'is', args: ['payment_method', null] });
        expect(llamadas).not.toContainEqual({ op: 'is', args: ['payment_channel', null] });
        llamadas.length = 0;
        filaLeida = { payment_method: null, payment_channel: null };
        await estamparComprobante(ctx, PAGO);
        upd = llamadas.find((l) => l.op === 'update')!.args[0];
        expect(upd).toMatchObject({ payment_method: 'transfer', payment_channel: 'transfer' });
        expect(llamadas).toContainEqual({ op: 'is', args: ['payment_channel', null] });
    });

    it('(Base v7, punto 4) archivo nuevo sin referencia ni lectura: sha, ocr_reference y norm DEL NUEVO o NULL, nunca los anteriores', async () => {
        const sinRef = { ...OCR, reference: undefined, date: undefined, bank: undefined, destination: undefined } as any;
        await estamparComprobante({ ...ctx, ocr: sinRef, sha: 'b'.repeat(64) }, PAGO);
        const upd = llamadas.find((l) => l.op === 'update')!.args[0];
        // Las llaves están (con null): PostgREST omite las `undefined` y dejaba la lectura del archivo anterior.
        expect(upd).toHaveProperty('ocr_reference', null);
        expect(upd).toHaveProperty('receipt_reference_norm', null);
        expect(upd).toHaveProperty('ocr_date', null);
        expect(upd).toHaveProperty('ocr_bank', null);
        expect(upd).toHaveProperty('ocr_destination', null);
        expect(upd).toHaveProperty('receipt_image_sha256', 'b'.repeat(64));
        // Sin huella del archivo nuevo: null explícito, nunca la del anterior.
        llamadas.length = 0;
        await estamparComprobante({ ...ctx, sha: '' }, PAGO);
        const sinSha = llamadas.find((l) => l.op === 'update')!.args[0];
        expect(sinSha).toHaveProperty('receipt_image_sha256', null);
        expect(sinSha).toHaveProperty('receipt_image_sha256_source', null);
        // Referencia corta (< 6 tras normalizar) = sin referencia.
        llamadas.length = 0;
        await estamparComprobante({ ...ctx, ocr: { ...OCR, reference: 'A-12' } }, PAGO);
        expect(llamadas.find((l) => l.op === 'update')!.args[0]).toMatchObject({ ocr_reference: 'A-12', receipt_reference_norm: null });
        // Con puntos y barras: igual que el libro.
        llamadas.length = 0;
        await estamparComprobante({ ...ctx, ocr: { ...OCR, reference: 'a71.ref/445-566' } }, PAGO);
        expect(llamadas.find((l) => l.op === 'update')!.args[0]).toMatchObject({ receipt_reference_norm: 'A71REF445566' });
    });
});
