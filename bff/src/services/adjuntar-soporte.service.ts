/**
 * adjuntar-soporte.service — «Adjuntar soporte» a un pago YA registrado.
 *
 * Spec: docs/specs/adjuntar-soporte-a-pago-registrado.md.
 *
 * Un pago registrado como transferencia sin comprobante no tenía cómo recibir el archivo después.
 * Aquí el SERVIDOR (no el navegador) lee el archivo guardado en `payment-receipts`, calcula su
 * huella sha256 y su lectura (informativa), y llama la RPC `adjuntar_soporte_a_pago` con la sesión
 * de la administración (la RPC valida el alcance con auth.uid(), por eso NO va con service role).
 *
 * No cambia plata: la RPC solo liga el archivo, anota el libro de comprobantes y la auditoría.
 * La lectura del OCR es una pista: nunca bloquea; si el valor leído difiere de lo pagado se devuelve
 * como aviso (`aviso`) para que la pantalla lo muestre en amarillo.
 */

import crypto from 'crypto';
import type { Logger } from 'pino';
import { supabase } from '../config/supabase';
import { extractReceiptWithFallback, listConfiguredProviders, tipoPorFirma } from './ocr.service';
import { normalizeReference } from './receipt-verdict';
import {
    BUCKET_COMPROBANTES, MAX_BYTES_COMPROBANTE, rutaDelComprobante, rutaEsDeLaCarpeta, tipoPorExtension,
    administraLaEscuela,
} from './comprobante-sellado.service';

export const NOTA_MAX = 200;

export type RpcFn = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;

export type ResultadoAdjuntar =
    | {
        ok: true;
        paymentId: string;
        receiptUrl: string;
        /** Valor que el servidor leyó del archivo (null si no pudo leerlo). */
        valorLeido: number | null;
        /** Lo pagado en el cobro, para comparar. */
        valorPagado: number;
        /** Texto para la pantalla si la lectura no coincide con lo pagado (solo informativo). */
        aviso: string | null;
        mesCerrado: boolean;
    }
    | { ok: false; status: 400 | 403 | 404 | 409 | 422 | 500; code: string; error: string };

const fallo = (status: 400 | 403 | 404 | 409 | 422 | 500, code: string, error: string): ResultadoAdjuntar =>
    ({ ok: false, status, code, error });

/** Pura: ruta válida del soporte y de la carpeta de quien lo sube; si no, null. */
export function rutaDelSoporte(receiptUrl: unknown, uid: string): string | null {
    const ruta = rutaDelComprobante(typeof receiptUrl === 'string' ? receiptUrl : null);
    return ruta && rutaEsDeLaCarpeta(ruta, uid) ? ruta : null;
}

/** Pura: la nota opcional, recortada; null si no hay; 'larga' si pasa del tope. */
export function normalizarNota(nota: unknown): { ok: true; nota: string | null } | { ok: false } {
    if (nota == null || nota === '') return { ok: true, nota: null };
    if (typeof nota !== 'string') return { ok: false };
    const n = nota.trim();
    if (n.length > NOTA_MAX) return { ok: false };
    return { ok: true, nota: n || null };
}

/** Pura: aviso (solo informativo) cuando el valor leído no cuadra con lo pagado. */
export function avisoDeLectura(leido: number | null, pagado: number): string | null {
    if (leido == null) return 'No se pudo leer el valor del soporte: queda adjunto igual, revísalo a ojo.';
    const dif = Math.abs(leido - pagado);
    if (dif <= Math.max(1, pagado * 0.005)) return null;
    const cop = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`;
    return leido > pagado
        ? `El soporte trae ${cop(leido)} y este pago es de ${cop(pagado)}: puede cubrir también otros pagos de la familia.`
        : `El soporte trae ${cop(leido)} y este pago es de ${cop(pagado)}: revisa que sea el soporte correcto.`;
}

/** Pura: traduce el error de la RPC a estado HTTP + palabras de la escuela. */
export function errorDeLaRpc(err: { code?: string; message?: string } | null | undefined): Extract<ResultadoAdjuntar, { ok: false }> {
    const m = String(err?.message ?? '');
    const codigo = /^([a-z_]+):/.exec(m)?.[1] ?? '';
    const texto = (() => {
        const corte = m.indexOf(':');
        return (corte > 0 && corte < 40 ? m.slice(corte + 1) : m).trim();
    })();
    if (err?.code === 'PGRST202' || err?.code === '42883' || /Could not find the function/i.test(m)) {
        return { ok: false, status: 500, code: 'rpc_faltante', error: 'Esta opción todavía no está activa (falta una actualización del servidor). Inténtalo más tarde.' };
    }
    if (err?.code === '23505' || codigo === 'soporte_ya_vinculado') {
        return { ok: false, status: 409, code: 'soporte_ya_vinculado', error: texto || 'Este soporte ya está vinculado a otro pago de la escuela. Revísalo en Validación de Cobros.' };
    }
    if (codigo === 'sin_permiso' || codigo === 'escuela_no_operativa' || err?.code === '42501') {
        return { ok: false, status: 403, code: codigo || 'sin_permiso', error: texto || 'Solo la administración de la escuela puede adjuntar el soporte.' };
    }
    if (codigo === 'pago_no_encontrado' || err?.code === 'P0002') {
        return { ok: false, status: 404, code: 'pago_no_encontrado', error: 'No encontramos ese pago. Actualiza la lista.' };
    }
    if (['ya_tiene_soporte', 'pago_no_pagado', 'efectivo_corrige_primero', 'metodo_no_adjuntable', 'libro_ya_respalda', 'comprobante_otra_familia'].includes(codigo)) {
        return { ok: false, status: 409, code: codigo, error: texto };
    }
    if (['soporte_obligatorio', 'soporte_ruta_invalida', 'huella_invalida', 'nota_invalida', 'pago_obligatorio'].includes(codigo)) {
        return { ok: false, status: 422, code: codigo, error: texto };
    }
    return { ok: false, status: 500, code: 'error', error: 'No se pudo adjuntar el soporte.' };
}

/**
 * Adjunta el soporte. Nunca lanza: los errores vuelven como `{ ok: false, status, code, error }`.
 * `rpc` es la RPC con la sesión del usuario (`userClient(req).rpc`).
 */
export async function adjuntarSoporte(
    paymentId: string,
    uid: string,
    body: { receipt_url?: unknown; nota?: unknown },
    rpc: RpcFn,
    log?: Logger,
): Promise<ResultadoAdjuntar> {
    try {
        const ruta = rutaDelSoporte(body.receipt_url, uid);
        if (!ruta) return fallo(422, 'soporte_ruta_invalida', 'El soporte tiene que ser un archivo que subiste tú.');
        const nota = normalizarNota(body.nota);
        if (!nota.ok) return fallo(422, 'nota_invalida', `La nota no puede pasar de ${NOTA_MAX} caracteres.`);

        const { data, error } = await supabase.from('payments')
            .select('id, school_id, status, receipt_url, amount_paid, amount, early_payment_discount_applied')
            .eq('id', paymentId).maybeSingle();
        if (error) return fallo(500, 'error', 'No se pudo leer el pago.');
        const p = data as { id: string; school_id: string | null; status: string; receipt_url: string | null;
            amount_paid: number | null; amount: number; early_payment_discount_applied: number | null } | null;
        if (!p) return fallo(404, 'pago_no_encontrado', 'Pago no encontrado.');

        // Autorización antes de gastar una lectura: la RPC la vuelve a validar adentro con auth.uid().
        if (!p.school_id || !(await administraLaEscuela(uid, p.school_id))) {
            return fallo(403, 'sin_permiso', 'Solo la administración de la escuela puede adjuntar el soporte.');
        }
        if (p.status !== 'paid') return fallo(409, 'pago_no_pagado', 'Solo se adjunta el soporte a un pago ya registrado como pagado.');
        if (p.receipt_url) return fallo(409, 'ya_tiene_soporte', 'Este pago ya tiene un soporte adjunto.');

        const { data: blob, error: dlErr } = await supabase.storage.from(BUCKET_COMPROBANTES).download(ruta);
        if (dlErr || !blob) {
            (log ?? console).warn?.({ paymentId, err: dlErr?.message }, '[adjuntar-soporte] no se pudo descargar el archivo');
            return fallo(422, 'soporte_no_encontrado', 'No encontramos el archivo en el almacenamiento. Súbelo de nuevo.');
        }
        const buf = Buffer.from(await blob.arrayBuffer());
        if (buf.length === 0 || buf.length > MAX_BYTES_COMPROBANTE) {
            return fallo(422, 'soporte_tamano', 'El archivo está vacío o pesa demasiado.');
        }
        const sha = crypto.createHash('sha256').update(buf).digest('hex');

        // Lectura informativa: si falla o no responde, el soporte se adjunta igual (sin valor).
        let fields: Record<string, unknown> = {};
        let leido: number | null = null;
        try {
            const base64 = buf.toString('base64');
            const mime = tipoPorFirma(base64) ?? tipoPorExtension(ruta);
            const lectura = await extractReceiptWithFallback(listConfiguredProviders(), base64, mime);
            if (lectura) {
                const r = lectura.result;
                leido = typeof r.amount === 'number' && r.amount > 0 ? r.amount : null;
                fields = {
                    amount: leido,
                    currency: r.currency ?? null,
                    date: r.date ?? null,
                    bank: r.bank ?? null,
                    reference: r.reference ?? null,
                    reference_norm: normalizeReference(r.reference),
                    provider: lectura.provider,
                };
            }
        } catch (err) {
            (log ?? console).warn?.({ err, paymentId }, '[adjuntar-soporte] la lectura falló; se adjunta sin ella');
        }

        const r = await rpc('adjuntar_soporte_a_pago', {
            p_payment_id: paymentId,
            p_receipt_url: ruta,
            p_receipt_sha256: sha,
            p_receipt_fields: fields,
            p_nota: nota.nota,
        });
        if (r.error) {
            (log ?? console).info?.({ paymentId, code: r.error.code, msg: r.error.message }, '[adjuntar-soporte] la base lo rechazó');
            return errorDeLaRpc(r.error);
        }
        const out = (r.data ?? {}) as { mes_cerrado?: boolean };
        const pagado = Math.max(Number(p.amount_paid ?? (Number(p.amount) - Number(p.early_payment_discount_applied ?? 0))), 0);
        return {
            ok: true,
            paymentId,
            receiptUrl: ruta,
            valorLeido: leido,
            valorPagado: pagado,
            aviso: avisoDeLectura(leido, pagado),
            mesCerrado: out.mes_cerrado === true,
        };
    } catch (err) {
        (log ?? console).warn?.({ err, paymentId }, '[adjuntar-soporte] falló');
        return fallo(500, 'error', 'No se pudo adjuntar el soporte.');
    }
}
