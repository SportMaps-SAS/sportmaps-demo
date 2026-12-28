// Mora de la suscripción SaaS: tipos y funciones puras. La decisión de bloquear
// viene de la BD (school_billing_block_state); aquí solo se interpreta y se formatea.
// Spec: docs/specs/bloqueo-por-mora-saas.md

export type EstadoMora =
    | { state: 'none' }
    | { state: 'blocked'; level: 'staff' }
    | {
        state: 'warning' | 'blocked';
        level: 'admin';
        invoice_id: string;
        invoice_number: string;
        amount_cents: number;
        due_date: string;     // YYYY-MM-DD
        days_overdue: number;
        block_date: string;   // YYYY-MM-DD, primer día bloqueado
        days_left: number;    // días que faltan para el bloqueo
    };

export const SIN_MORA: EstadoMora = { state: 'none' };

/** Normaliza lo que devuelve la RPC; cualquier cosa rara = sin mora (fail-open, como el BFF). */
export function normalizarEstadoMora(data: unknown): EstadoMora {
    if (!data || typeof data !== 'object') return SIN_MORA;
    const d = data as Record<string, unknown>;
    if (d.state === 'blocked' && d.level === 'staff') return { state: 'blocked', level: 'staff' };
    if ((d.state === 'warning' || d.state === 'blocked') && d.level === 'admin' && typeof d.invoice_id === 'string') {
        return {
            state: d.state,
            level: 'admin',
            invoice_id: d.invoice_id,
            invoice_number: String(d.invoice_number ?? ''),
            amount_cents: Number(d.amount_cents ?? 0),
            due_date: String(d.due_date ?? ''),
            days_overdue: Number(d.days_overdue ?? 0),
            block_date: String(d.block_date ?? ''),
            days_left: Number(d.days_left ?? 0),
        };
    }
    return SIN_MORA;
}

/**
 * Pantallas que el muro deja ver. Solo la factura que se debe (para poder pagarla);
 * el resto de la app queda detrás del muro.
 */
export function rutaLibreEnMuro(pathname: string): boolean {
    return /^\/facturacion\/recibo\/[^/]+\/?$/.test(pathname);
}

export const formatCopMora = (cents: number) => `$${Math.round(cents / 100).toLocaleString('es-CO')}`;

/** '2026-12-05' → '5 de diciembre'. Se ancla a mediodía para que la zona horaria no corra el día. */
export function fechaLarga(ymd: string): string {
    const d = new Date(`${ymd}T12:00:00`);
    if (Number.isNaN(d.getTime())) return ymd;
    return d.toLocaleDateString('es-CO', { day: 'numeric', month: 'long' });
}

export const textoDiasRestantes = (n: number) =>
    n <= 0 ? 'hoy' : n === 1 ? 'mañana' : `en ${n} días`;
