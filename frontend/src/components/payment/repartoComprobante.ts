/**
 * Reparto de UN comprobante entre varios cobros (lógica pura, sin React).
 *
 * Orden por defecto: primero los vencidos (por vencimiento ascendente), luego los pendientes/parciales,
 * luego los futuros. El reparto automático es voraz: a cada cobro le da min(saldo, lo que queda del
 * comprobante). Lo que el usuario editó a mano se respeta y se descuenta antes de repartir el resto.
 */

export interface CobroReparto {
    id: string;
    /** 'overdue' | 'pending' | 'partial' | … */
    estado: string;
    /** Fecha de vencimiento (YYYY-MM-DD o ISO) o null. */
    vence: string | null;
    /** Lo que falta por pagar del cobro. */
    saldo: number;
}

const dia = (v: string | null): string | null => (v ? String(v).slice(0, 10) : null);

function rango(c: CobroReparto, hoy: string): number {
    if (c.estado === 'overdue') return 0;
    const v = dia(c.vence);
    if (v && v > hoy) return 2;
    return 1;
}

/** Orden por defecto (no muta la entrada). `hoy` = YYYY-MM-DD. */
export function ordenPorDefecto<T extends CobroReparto>(cobros: T[], hoy: string = new Date().toISOString().slice(0, 10)): T[] {
    return cobros
        .map((c, i) => ({ c, i }))
        .sort((a, b) => {
            const ra = rango(a.c, hoy), rb = rango(b.c, hoy);
            if (ra !== rb) return ra - rb;
            const va = dia(a.c.vence), vb = dia(b.c.vence);
            if (va !== vb) {
                if (va === null) return 1;
                if (vb === null) return -1;
                return va < vb ? -1 : 1;
            }
            return a.i - b.i;
        })
        .map((x) => x.c);
}

/**
 * Reparte `monto` sobre los cobros EN EL ORDEN DADO. `manuales` fija el monto de algunos cobros (lo editado a mano);
 * esos se descuentan del comprobante y el resto se reparte voraz. Devuelve un monto por cada cobro (0 si no alcanza).
 */
export function repartoAutomatico(
    orden: { id: string; saldo: number }[], monto: number, manuales: Record<string, number> = {},
): Record<string, number> {
    const out: Record<string, number> = {};
    let resto = Math.max(0, monto);
    for (const c of orden) {
        if (c.id in manuales) { out[c.id] = manuales[c.id]; resto -= Math.max(0, manuales[c.id]); }
    }
    resto = Math.max(0, resto);
    for (const c of orden) {
        if (c.id in manuales) continue;
        const asignado = Math.max(0, Math.min(c.saldo, resto));
        out[c.id] = asignado;
        resto -= asignado;
    }
    return out;
}

export interface ResumenReparto {
    repartido: number;
    sobrante: number;
    /** Cobros con monto > 0: lo que se manda al backend. */
    asignaciones: { payment_id: string; monto: number }[];
    excedeSaldo: boolean;
    excedeComprobante: boolean;
    montoInvalido: boolean;
    valido: boolean;
}

const TOL = 0.5;

/** Valida el reparto actual. `mezcla` = cobros de personas distintas. */
export function resumenReparto(
    orden: { id: string; saldo: number }[], montos: Record<string, number>, comprobante: number, mezcla = false,
): ResumenReparto {
    const asignaciones = orden
        .map((c) => ({ payment_id: c.id, monto: Number(montos[c.id] ?? 0) }))
        .filter((a) => a.monto > 0);
    const repartido = asignaciones.reduce((s, a) => s + a.monto, 0);
    const montoInvalido = orden.some((c) => { const m = Number(montos[c.id] ?? 0); return !Number.isFinite(m) || m < 0; });
    const excedeSaldo = orden.some((c) => Number(montos[c.id] ?? 0) > c.saldo + TOL);
    const excedeComprobante = repartido > comprobante + TOL;
    return {
        repartido,
        sobrante: Math.max(0, comprobante - repartido),
        asignaciones,
        excedeSaldo,
        excedeComprobante,
        montoInvalido,
        valido: asignaciones.length >= 1 && !excedeSaldo && !excedeComprobante && !montoInvalido && !mezcla,
    };
}
