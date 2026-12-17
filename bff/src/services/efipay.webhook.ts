/**
 * efipay.webhook — piezas PURAS del webhook de Efipay (sin red, sin BD, sin rutas).
 *
 * Spec: docs/specs/pasarela-efipay.md. Hechos de docs.efipay.co (leidos 2026-12-17):
 *  - Header `Signature` = HMAC-SHA256 hex minuscula (64) del CUERPO CRUDO, con el token de webhooks.
 *  - Sin timestamp en la firma: no hay anti-replay -> quien llame DEBE re-consultar la transaccion
 *    antes de marcar pagado.
 *  - `meta.event_id` es estable entre reintentos (clave de dedup).
 *  - Decidir por `transaction.status_key`, nunca por `status` (texto de pantalla).
 *
 * Nunca se loguean ni se devuelven la llave ni el cuerpo.
 */
import crypto from 'crypto';

export type EfipayInternalStatus = 'paid' | 'rejected' | 'failed' | 'refunded' | 'pending';

const HEX64 = /^[0-9a-f]{64}$/;

/** Verifica la firma sobre el Buffer crudo. Nunca lanza; false ante cualquier anomalia. */
export function verifyEfipaySignature(params: {
    rawBody: Buffer | undefined | null;
    signatureHeader: string | string[] | undefined | null;
    webhookToken: string | undefined | null;
}): boolean {
    const { rawBody, webhookToken } = params;
    let header = params.signatureHeader;
    if (Array.isArray(header)) header = header[0];
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) return false;
    if (!webhookToken || typeof header !== 'string') return false;
    const recibida = header.trim().toLowerCase();
    if (!HEX64.test(recibida)) return false;
    const esperada = crypto.createHmac('sha256', webhookToken).update(rawBody).digest();
    return crypto.timingSafeEqual(esperada, Buffer.from(recibida, 'hex'));
}

/**
 * status_key -> estado interno (payments.status es TEXT).
 * approved->paid; rejected->rejected; failed->failed; cancelled/reversed->refunded;
 * authorized/for_pay/desconocido->pending (nunca marcar fallo por un estado nuevo: "Pendiente" no es rechazo).
 */
export function mapEfipayStatus(statusKey: string | null | undefined): EfipayInternalStatus {
    switch ((statusKey ?? '').toString().trim().toLowerCase()) {
        case 'approved': return 'paid';
        case 'rejected': return 'rejected';
        case 'failed': return 'failed';
        case 'cancelled':
        case 'canceled':
        case 'reversed': return 'refunded';
        default: return 'pending';
    }
}

/** payment_method de Efipay -> CHECK de payments (pse|card|transfer|cash|other). */
export function mapEfipayPaymentMethod(method: string | null | undefined): 'pse' | 'card' | 'cash' | 'other' {
    switch ((method ?? '').toString().trim().toLowerCase()) {
        case 'pse': return 'pse';
        case 'credit':
        case 'debit': return 'card';
        case 'cash': return 'cash';
        default: return 'other';
    }
}

export interface EfipayWebhookEvent {
    eventId: string | null;
    eventType: string | null;
    /** transaction.transaction_id (null en transaction.expired). */
    transactionId: string | null;
    /** id del cobro (payment_id de generate-payment). */
    paymentGatewayId: string | null;
    statusKey: string | null;
    internalStatus: EfipayInternalStatus;
    /** Pesos enteros/decimales tal como llegan; null si no viene (expired). */
    amount: number | null;
    paymentMethod: ReturnType<typeof mapEfipayPaymentMethod>;
    references: string[];
    isExpired: boolean;
    /** Clave de dedup para webhook_events.event_id. null si el cuerpo no sirve. */
    dedupKey: string | null;
}

const str = (v: unknown): string | null =>
    typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : null;

/** Interpreta el cuerpo (ya verificado). Devuelve null si no es JSON objeto. No lanza. */
export function parseEfipayWebhook(rawBody: Buffer | string): EfipayWebhookEvent | null {
    let j: any;
    try {
        j = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody);
    } catch {
        return null;
    }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
    const tx = j.transaction && typeof j.transaction === 'object' ? j.transaction : {};
    const eventType = str(j.meta?.event_type);
    const isExpired = eventType === 'transaction.expired';
    const statusKey = str(tx.status_key);
    const transactionId = str(tx.transaction_id);
    const paymentGatewayId =
        str(j.checkout?.payment_gateway_id) ?? str(tx.payment_gateway_id) ?? str(j.payment_gateway?.id);
    const amountRaw = tx.amount;
    const amount = typeof amountRaw === 'number' && Number.isFinite(amountRaw)
        ? amountRaw
        : typeof amountRaw === 'string' && amountRaw.trim() !== '' && Number.isFinite(Number(amountRaw))
            ? Number(amountRaw)
            : null;
    const references = [tx.reference_1, tx.reference_2, tx.reference_3]
        .map(str)
        .filter((x): x is string => !!x);
    const eventId = str(j.meta?.event_id);
    const dedupKey = eventId ?? buildEfipayDedupKey({ transactionId, paymentGatewayId, statusKey });
    return {
        eventId, eventType, transactionId, paymentGatewayId, statusKey,
        internalStatus: mapEfipayStatus(statusKey),
        amount, paymentMethod: mapEfipayPaymentMethod(tx.payment_method),
        references, isExpired, dedupKey,
    };
}

/** Respaldo si falta meta.event_id: `${transaction_id}:${status_key}`; en expired usa el id del cobro. */
export function buildEfipayDedupKey(p: {
    transactionId: string | null; paymentGatewayId: string | null; statusKey: string | null;
}): string | null {
    const base = p.transactionId ?? (p.paymentGatewayId ? `pg-${p.paymentGatewayId}` : null);
    if (!base || !p.statusKey) return null;
    return `${base}:${p.statusKey}`;
}
