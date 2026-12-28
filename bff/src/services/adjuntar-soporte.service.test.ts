/**
 * «Adjuntar soporte» a un pago ya registrado (spec adjuntar-soporte-a-pago-registrado).
 * El servidor lee el archivo guardado, calcula la huella y llama la RPC con la sesión del usuario.
 * Datos inventados.
 */
import crypto from 'crypto';
import { describe, it, expect, vi, beforeEach } from 'vitest';

let pago: any = null;
let pagoError: any = null;
let archivo: { bytes: Buffer | null; error: any } = { bytes: null, error: null };
let administra = true;
const descargas: string[] = [];

vi.mock('../config/supabase', () => ({
    supabase: {
        from: () => {
            const b: any = {};
            for (const m of ['select', 'eq']) b[m] = () => b;
            b.maybeSingle = () => Promise.resolve({ data: pago, error: pagoError });
            return b;
        },
        storage: {
            from: () => ({
                download: (ruta: string) => {
                    descargas.push(ruta);
                    if (archivo.error || !archivo.bytes) return Promise.resolve({ data: null, error: archivo.error ?? { message: 'not found' } });
                    const bytes = archivo.bytes;
                    return Promise.resolve({ data: { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }, error: null });
                },
            }),
        },
    },
}));

const lecturaMock = vi.fn();
vi.mock('./ocr.service', () => ({
    extractReceiptWithFallback: (...a: any[]) => lecturaMock(...a),
    listConfiguredProviders: () => ['gemini'],
    tipoPorFirma: () => 'image/png',
}));

vi.mock('./comprobante-sellado.service', () => {
    return {
        BUCKET_COMPROBANTES: 'payment-receipts',
        MAX_BYTES_COMPROBANTE: 12 * 1024 * 1024,
        rutaDelComprobante: (u: string | null) => {
            const r = typeof u === 'string' ? u.trim() : '';
            if (!r || /^[a-z][a-z0-9+.-]*:/i.test(r) || r.startsWith('/') || r.split('/').includes('..')) return null;
            return r;
        },
        rutaEsDeLaCarpeta: (ruta: string, uid: string) => !!uid && ruta.startsWith(`${uid}/`),
        tipoPorExtension: () => 'image/png',
        administraLaEscuela: async () => administra,
    };
});

import {
    adjuntarSoporte, errorDeLaRpc, avisoDeLectura, normalizarNota, rutaDelSoporte, NOTA_MAX,
} from './adjuntar-soporte.service';

const ADMIN = '33333333-3333-4333-8333-333333333333';
const PAGO = '44444444-4444-4444-8444-444444444444';
const ESCUELA = '55555555-5555-4555-8555-555555555555';
const RUTA = `${ADMIN}/1700000000_abc.png`;
const BYTES = Buffer.from('soporte-de-prueba');
const SHA = crypto.createHash('sha256').update(BYTES).digest('hex');

const pagoBase = () => ({
    id: PAGO, school_id: ESCUELA, status: 'paid', receipt_url: null,
    amount_paid: 116375, amount: 122500, early_payment_discount_applied: 6125,
});

let rpcs: { name: string; args: any }[] = [];
let rpcRespuesta: { data: any; error: any } = { data: { ok: true, mes_cerrado: false }, error: null };
const rpc = (name: string, args: any) => { rpcs.push({ name, args }); return Promise.resolve(rpcRespuesta); };

beforeEach(() => {
    pago = pagoBase();
    pagoError = null;
    archivo = { bytes: BYTES, error: null };
    administra = true;
    descargas.length = 0;
    rpcs = [];
    rpcRespuesta = { data: { ok: true, mes_cerrado: false }, error: null };
    lecturaMock.mockReset();
    lecturaMock.mockResolvedValue({
        provider: 'gemini',
        result: { amount: 226625, currency: 'COP', date: '2026-11-05', bank: 'Bancolombia', reference: 'M1234567' },
    });
});

describe('piezas puras', () => {
    it('rutaDelSoporte exige la carpeta de quien sube y rechaza URL absoluta o ..', () => {
        expect(rutaDelSoporte(RUTA, ADMIN)).toBe(RUTA);
        expect(rutaDelSoporte(`otro/${'x'}.png`, ADMIN)).toBeNull();
        expect(rutaDelSoporte(`https://x.co/${ADMIN}/a.png`, ADMIN)).toBeNull();
        expect(rutaDelSoporte(`${ADMIN}/../a.png`, ADMIN)).toBeNull();
        expect(rutaDelSoporte(undefined, ADMIN)).toBeNull();
    });
    it('normalizarNota: vacía → null, larga → error', () => {
        expect(normalizarNota(undefined)).toEqual({ ok: true, nota: null });
        expect(normalizarNota('  ')).toEqual({ ok: true, nota: null });
        expect(normalizarNota(' llegó por WhatsApp ')).toEqual({ ok: true, nota: 'llegó por WhatsApp' });
        expect(normalizarNota('x'.repeat(NOTA_MAX + 1))).toEqual({ ok: false });
        expect(normalizarNota(5)).toEqual({ ok: false });
    });
    it('avisoDeLectura: igual → sin aviso; mayor → puede cubrir otros; menor → revisa; sin lectura → aviso', () => {
        expect(avisoDeLectura(116375, 116375)).toBeNull();
        expect(avisoDeLectura(226625, 116375)).toMatch(/puede cubrir también otros pagos/);
        expect(avisoDeLectura(50000, 116375)).toMatch(/revisa que sea el soporte correcto/);
        expect(avisoDeLectura(null, 116375)).toMatch(/No se pudo leer/);
    });
    it('errorDeLaRpc traduce los códigos de la base', () => {
        expect(errorDeLaRpc({ code: '23505', message: 'soporte_ya_vinculado: ya respalda otro pago' })).toMatchObject({ status: 409, code: 'soporte_ya_vinculado' });
        expect(errorDeLaRpc({ code: '42501', message: 'sin_permiso: solo la administración' })).toMatchObject({ status: 403 });
        expect(errorDeLaRpc({ code: 'P0001', message: 'comprobante_otra_familia: ya pagó $1 a otra familia' })).toMatchObject({ status: 409, code: 'comprobante_otra_familia' });
        expect(errorDeLaRpc({ code: 'P0001', message: 'efectivo_corrige_primero: usa «Corregir método»' })).toMatchObject({ status: 409, code: 'efectivo_corrige_primero' });
        expect(errorDeLaRpc({ code: 'P0001', message: 'ya_tiene_soporte: ya hay uno' })).toMatchObject({ status: 409, code: 'ya_tiene_soporte' });
        expect(errorDeLaRpc({ code: 'PGRST202', message: 'Could not find the function' })).toMatchObject({ status: 500, code: 'rpc_faltante' });
        expect(errorDeLaRpc({ code: 'XX000', message: 'boom' })).toMatchObject({ status: 500, code: 'error' });
    });
});

describe('adjuntarSoporte', () => {
    it('camino feliz: calcula la huella en el servidor, manda la lectura y devuelve el aviso', async () => {
        const r = await adjuntarSoporte(PAGO, ADMIN, { receipt_url: RUTA, nota: 'llegó por WhatsApp' }, rpc);
        expect(r.ok).toBe(true);
        expect(rpcs).toHaveLength(1);
        expect(rpcs[0].name).toBe('adjuntar_soporte_a_pago');
        expect(rpcs[0].args).toMatchObject({
            p_payment_id: PAGO, p_receipt_url: RUTA, p_receipt_sha256: SHA, p_nota: 'llegó por WhatsApp',
        });
        expect(rpcs[0].args.p_receipt_fields).toMatchObject({ amount: 226625, reference: 'M1234567', reference_norm: 'M1234567', provider: 'gemini' });
        if (r.ok) {
            expect(r.valorLeido).toBe(226625);
            expect(r.valorPagado).toBe(116375);
            expect(r.aviso).toMatch(/puede cubrir también otros pagos/);
        }
        expect(descargas).toEqual([RUTA]);
    });

    it('la huella NO viene del cliente: se ignora cualquier receipt_sha256 del body', async () => {
        await adjuntarSoporte(PAGO, ADMIN, { receipt_url: RUTA, receipt_sha256: 'a'.repeat(64) } as any, rpc);
        expect(rpcs[0].args.p_receipt_sha256).toBe(SHA);
    });

    it('si la lectura falla, adjunta igual (sin valor) con aviso', async () => {
        lecturaMock.mockRejectedValue(new Error('ocr caído'));
        const r = await adjuntarSoporte(PAGO, ADMIN, { receipt_url: RUTA }, rpc);
        expect(r.ok).toBe(true);
        expect(rpcs[0].args.p_receipt_fields).toEqual({});
        if (r.ok) { expect(r.valorLeido).toBeNull(); expect(r.aviso).toMatch(/No se pudo leer/); }
    });

    it('ruta fuera de la carpeta del usuario: 422 y NO llama la base ni descarga', async () => {
        const r = await adjuntarSoporte(PAGO, ADMIN, { receipt_url: 'otra-persona/a.png' }, rpc);
        expect(r).toMatchObject({ ok: false, status: 422, code: 'soporte_ruta_invalida' });
        expect(rpcs).toHaveLength(0);
        expect(descargas).toHaveLength(0);
    });

    it('quien no administra la escuela: 403 antes de descargar o leer', async () => {
        administra = false;
        const r = await adjuntarSoporte(PAGO, ADMIN, { receipt_url: RUTA }, rpc);
        expect(r).toMatchObject({ ok: false, status: 403 });
        expect(descargas).toHaveLength(0);
        expect(lecturaMock).not.toHaveBeenCalled();
        expect(rpcs).toHaveLength(0);
    });

    it('pago inexistente: 404', async () => {
        pago = null;
        expect(await adjuntarSoporte(PAGO, ADMIN, { receipt_url: RUTA }, rpc)).toMatchObject({ ok: false, status: 404 });
    });

    it('pago no pagado o con soporte: 409 sin tocar la base', async () => {
        pago = { ...pagoBase(), status: 'pending' };
        expect(await adjuntarSoporte(PAGO, ADMIN, { receipt_url: RUTA }, rpc)).toMatchObject({ ok: false, status: 409, code: 'pago_no_pagado' });
        pago = { ...pagoBase(), receipt_url: `${ADMIN}/viejo.png` };
        expect(await adjuntarSoporte(PAGO, ADMIN, { receipt_url: RUTA }, rpc)).toMatchObject({ ok: false, status: 409, code: 'ya_tiene_soporte' });
        expect(rpcs).toHaveLength(0);
    });

    it('archivo que no está en el almacenamiento: 422', async () => {
        archivo = { bytes: null, error: { message: 'not found' } };
        expect(await adjuntarSoporte(PAGO, ADMIN, { receipt_url: RUTA }, rpc)).toMatchObject({ ok: false, status: 422, code: 'soporte_no_encontrado' });
        expect(rpcs).toHaveLength(0);
    });

    it('nota demasiado larga: 422', async () => {
        const r = await adjuntarSoporte(PAGO, ADMIN, { receipt_url: RUTA, nota: 'x'.repeat(NOTA_MAX + 1) }, rpc);
        expect(r).toMatchObject({ ok: false, status: 422, code: 'nota_invalida' });
    });

    it('el rechazo de la base (mismo soporte en otro pago) vuelve como 409 con su mensaje', async () => {
        rpcRespuesta = { data: null, error: { code: '23505', message: 'soporte_ya_vinculado: este soporte ya respalda otro pago de la escuela' } };
        const r = await adjuntarSoporte(PAGO, ADMIN, { receipt_url: RUTA }, rpc);
        expect(r).toMatchObject({ ok: false, status: 409, code: 'soporte_ya_vinculado' });
        if (!r.ok) expect(r.error).toMatch(/ya respalda otro pago/);
    });

    it('mes cerrado: se informa pero no bloquea', async () => {
        rpcRespuesta = { data: { ok: true, mes_cerrado: true }, error: null };
        const r = await adjuntarSoporte(PAGO, ADMIN, { receipt_url: RUTA }, rpc);
        expect(r.ok && r.mesCerrado).toBe(true);
    });
});
