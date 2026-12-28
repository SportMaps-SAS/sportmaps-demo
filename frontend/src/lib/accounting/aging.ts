/** Antigüedad de saldos de cuentas por pagar (cálculo en cliente). */
export interface AgingBill {
    due_date: string; // YYYY-MM-DD
    amount: number | string;
    amount_paid: number | string;
    status: string;
}

export interface AgingBuckets {
    /** Aún no vence (o vence hoy). */
    alDia: number;
    d1_30: number;
    d31_60: number;
    d61_90: number;
    d90plus: number;
}

const dayNumber = (iso: string): number => {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000);
};

/** Días de atraso de `due` respecto de `today` (ambos YYYY-MM-DD). Negativo = aún no vence. */
export function daysOverdue(due: string, today: string): number {
    return dayNumber(today) - dayNumber(due);
}

export function agingBuckets(bills: AgingBill[], today: string): AgingBuckets {
    const out: AgingBuckets = { alDia: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 };
    for (const b of bills) {
        if (b.status === 'paid' || b.status === 'void') continue;
        const saldo = Number(b.amount) - Number(b.amount_paid);
        if (!(saldo > 0)) continue;
        const d = daysOverdue(b.due_date, today);
        if (d <= 0) out.alDia += saldo;
        else if (d <= 30) out.d1_30 += saldo;
        else if (d <= 60) out.d31_60 += saldo;
        else if (d <= 90) out.d61_90 += saldo;
        else out.d90plus += saldo;
    }
    return out;
}

/** Abiertas primero (vencimiento más próximo arriba); pagadas/anuladas al final, las más recientes primero. */
export function sortBillsOpenFirst<T extends { due_date: string; status: string }>(bills: T[]): T[] {
    const closed = (b: T) => b.status === 'paid' || b.status === 'void';
    return [...bills].sort((a, b) => {
        const ca = closed(a), cb = closed(b);
        if (ca !== cb) return ca ? 1 : -1;
        return ca ? b.due_date.localeCompare(a.due_date) : a.due_date.localeCompare(b.due_date);
    });
}
