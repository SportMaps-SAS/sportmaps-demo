/**
 * efipay.service — cliente HTTP de Efipay (solo funciones puras con fetch inyectable).
 * Sin rutas, sin BD, sin enum. Spec: docs/specs/pasarela-efipay.md.
 *
 * Base unica https://sag.efipay.co/api/v1; el TIPO de token decide prueba/produccion.
 * Montos en pesos (no centavos). Un payment_id admite UNA sola transaccion.
 * El token va solo en el header Authorization; jamas en logs ni en mensajes de error.
 */
import { mapEfipayStatus, type EfipayInternalStatus } from './efipay.webhook';

export const EFIPAY_API_BASE = 'https://sag.efipay.co/api/v1';

export type EfipayFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) =>
    Promise<{ ok: boolean; status: number; json(): Promise<any>; text(): Promise<string> }>;

export interface EfipayClientOpts {
    token: string;
    fetchImpl?: EfipayFetch;
    baseUrl?: string;
    timeoutMs?: number;
}

export type EfipayResult<T> = { ok: true; data: T } | { ok: false; error: string; status?: number };

/** Redacta el token y recorta: un error de red/respuesta nunca debe filtrar la llave. */
function seguro(msg: string, token: string): string {
    let s = String(msg ?? '');
    if (token) s = s.split(token).join('[redacted]');
    return s.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 300);
}

async function llamar(
    opts: EfipayClientOpts, path: string, body: unknown, extra: Record<string, string> = {}, method: 'POST' | 'GET' = 'POST',
): Promise<EfipayResult<any>> {
    const f: EfipayFetch = opts.fetchImpl ?? ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(opts.timeoutMs ?? 15000) }) as any);
    try {
        const res = await f(`${opts.baseUrl ?? EFIPAY_API_BASE}${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${opts.token}`,
                Accept: 'application/json',
                'Content-Type': 'application/json',
                ...extra,
            },
            body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body),
        });
        if (!res.ok) {
            const t = await res.text().catch(() => '');
            return { ok: false, status: res.status, error: seguro(`efipay_http_${res.status}: ${t}`, opts.token) };
        }
        return { ok: true, data: await res.json() };
    } catch (e: any) {
        return { ok: false, error: seguro(`efipay_network: ${e?.message ?? e}`, opts.token) };
    }
}

export interface EfipaySucursal { id: number; name: string; main: boolean; active: boolean }

/** Sucursales del comercio: GET /offices/get. El `id` es el `office` que piden los cobros. */
export async function listarSucursales(opts: EfipayClientOpts): Promise<EfipayResult<EfipaySucursal[]>> {
    const r = await llamar(opts, '/offices/get', undefined, {}, 'GET');
    if (!r.ok) return r;
    const lista = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.data) ? r.data.data : null;
    if (!lista) return { ok: false, error: 'efipay_respuesta_inesperada' };
    return {
        ok: true,
        data: lista
            .filter((o: any) => o && Number.isFinite(Number(o.id)))
            .map((o: any) => ({ id: Number(o.id), name: String(o.name ?? ''), main: !!o.main, active: o.active !== false && o.active !== 0 })),
    };
}

/** advanced_options.result_urls: el webhook se configura POR COBRO, no en el panel. */
export interface EfipayResultUrls { approved?: string; rejected?: string; pending?: string; webhook?: string }

export interface CrearCobroArgs {
    office: number;
    amountCop: number;
    description: string;
    /** hasta 3 (advanced_options.references); la 1 es SCH-<payment_id>. */
    references: string[];
    metadata?: Record<string, string | number>;
    /** Activa X-Idempotency-Enabled: reintentos en 24 h devuelven el mismo cobro. */
    idempotent?: boolean;
    resultUrls?: EfipayResultUrls;
}

/** generate-payment (checkout_type=redirect). */
export async function crearCobroRedirect(
    opts: EfipayClientOpts, a: CrearCobroArgs,
): Promise<EfipayResult<{ paymentId: string; url: string }>> {
    if (!Number.isFinite(a.amountCop) || a.amountCop < 1) return { ok: false, error: 'efipay_monto_invalido' };
    const desc = (a.description ?? '').trim();
    if (desc.length < 4 || desc.length > 191) return { ok: false, error: 'efipay_descripcion_invalida' };
    const refs = a.references.filter(Boolean).slice(0, 3);
    const urls: Record<string, string> = {};
    for (const k of ['approved', 'rejected', 'pending', 'webhook'] as const) {
        const u = a.resultUrls?.[k];
        if (u === undefined) continue;
        if (!/^https:\/\/\S+$/.test(u)) return { ok: false, error: 'efipay_url_invalida' };
        urls[k] = u;
    }
    const avanzadas = {
        ...(refs.length ? { references: refs } : {}),
        ...(Object.keys(urls).length ? { result_urls: urls } : {}),
    };
    const body: any = {
        payment: {
            description: desc,
            amount: Math.round(a.amountCop * 100) / 100,
            currency_type: 'COP',
            checkout_type: 'redirect',
            ...(a.metadata ? { metadata: a.metadata } : {}),
        },
        office: a.office,
        ...(Object.keys(avanzadas).length ? { advanced_options: avanzadas } : {}),
    };
    const r = await llamar(opts, '/payment/generate-payment', body, a.idempotent && refs.length ? { 'X-Idempotency-Enabled': 'true' } : {});
    if (!r.ok) return r;
    if (!r.data?.saved || typeof r.data.payment_id !== 'string' || typeof r.data.url !== 'string') {
        return { ok: false, error: 'efipay_respuesta_inesperada' };
    }
    return { ok: true, data: { paymentId: r.data.payment_id, url: r.data.url } };
}

export interface EfipayTransaccion {
    transactionId: string | null;
    statusKey: string | null;
    internalStatus: EfipayInternalStatus;
    amount: number | null;
    paymentGatewayId: string | null;
    references: string[];
}

function normalizar(raw: any): EfipayTransaccion {
    // Las consultas responden {data:{...}}; el webhook trae {transaction:{...}}. Se toleran ambas y la forma plana.
    const j = raw?.data && typeof raw.data === 'object' && !Array.isArray(raw.data) ? raw.data : raw;
    const t = j?.transaction && typeof j.transaction === 'object' ? j.transaction : j ?? {};
    const sk = typeof t.status_key === 'string' ? t.status_key : typeof j?.status_key === 'string' ? j.status_key : null;
    const amount = Number(t.amount);
    const idv = t.transaction_id ?? j?.transaction_id;
    return {
        transactionId: idv === null || idv === undefined ? null : String(idv),
        statusKey: sk,
        internalStatus: mapEfipayStatus(sk),
        amount: t.amount === null || t.amount === undefined || !Number.isFinite(amount) ? null : amount,
        paymentGatewayId: t.payment_gateway_id ?? j?.payment_gateway_id ?? null,
        references: [t.reference_1 ?? j?.reference_1, t.reference_2 ?? j?.reference_2, t.reference_3 ?? j?.reference_3]
            .filter((x) => typeof x === 'string' && x) as string[],
    };
}

/** Ultimo intento de un cobro: POST /payment/transaction-status/{payment_id}. Usar para re-consultar antes de marcar pagado. */
export async function consultarEstadoCobro(opts: EfipayClientOpts, paymentId: string): Promise<EfipayResult<EfipayTransaccion>> {
    if (!/^[0-9a-fA-F-]{8,64}$/.test(paymentId)) return { ok: false, error: 'efipay_payment_id_invalido' };
    const r = await llamar(opts, `/payment/transaction-status/${paymentId}`, undefined);
    if (!r.ok) return r;
    const t = normalizar(r.data);
    // Visto en sandbox: cuando ya hay transaccion la respuesta NO trae payment_gateway_id.
    return { ok: true, data: { ...t, paymentGatewayId: t.paymentGatewayId ?? paymentId } };
}

/** Una transaccion por su id: POST /payment/transaction/{id}. */
export async function consultarTransaccion(opts: EfipayClientOpts, transactionId: string | number): Promise<EfipayResult<EfipayTransaccion>> {
    const id = String(transactionId);
    if (!/^[0-9a-zA-Z-]{1,64}$/.test(id)) return { ok: false, error: 'efipay_transaction_id_invalido' };
    const r = await llamar(opts, `/payment/transaction/${id}`, undefined);
    return r.ok ? { ok: true, data: normalizar(r.data) } : r;
}

/** refund-transaction (solo tarjeta Visa/MC; amount omitido = total). */
export async function reembolsarTransaccion(
    opts: EfipayClientOpts, a: { transactionId: string | number; comment: string; amountCop?: number },
): Promise<EfipayResult<{ reversed: boolean; message: string }>> {
    const comment = (a.comment ?? '').trim().slice(0, 255);
    if (!comment) return { ok: false, error: 'efipay_comentario_requerido' };
    if (a.amountCop !== undefined && (!Number.isFinite(a.amountCop) || a.amountCop <= 0)) return { ok: false, error: 'efipay_monto_invalido' };
    const body: any = { transaction_id: a.transactionId, comment, ...(a.amountCop !== undefined ? { amount: a.amountCop } : {}) };
    const r = await llamar(opts, '/payment/refund-transaction', body);
    if (!r.ok) return r;
    return { ok: true, data: { reversed: r.data?.reversed === true, message: String(r.data?.message ?? '').slice(0, 200) } };
}
