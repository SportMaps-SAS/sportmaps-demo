/**
 * Sanea las repeticiones que manda el cliente antes de guardarlas en biomech_analyses.metrics.reps.
 * El cliente es el dispositivo del deportista: nada de lo que llegue se guarda sin forma ni límites.
 * Solo se conservan campos numéricos conocidos y las métricas numéricas (máx. 12 por repetición).
 */
const CAMPOS = ['start_s', 'end_s', 'to_peak_s', 'hold_s', 'from_peak_s', 'speed_drop_pct'] as const;
export const MAX_REPS = 100;

export interface RepGuardada {
    index: number;
    start_s: number;
    end_s: number;
    to_peak_s: number;
    hold_s: number;
    from_peak_s: number;
    speed_drop_pct: number;
    metrics: Record<string, number>;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function sanearReps(input: unknown): RepGuardada[] {
    if (!Array.isArray(input)) return [];
    const out: RepGuardada[] = [];
    for (const raw of input.slice(0, MAX_REPS)) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const index = num(r.index);
        if (index === null || index < 1) continue;
        const rep: Record<string, unknown> = { index: Math.round(index) };
        let ok = true;
        for (const c of CAMPOS) {
            const v = num(r[c]);
            if (v === null) { ok = false; break; }
            rep[c] = Math.round(v * 100) / 100;
        }
        if (!ok) continue;
        const metrics: Record<string, number> = {};
        if (r.metrics && typeof r.metrics === 'object') {
            for (const [k, v] of Object.entries(r.metrics as Record<string, unknown>).slice(0, 12)) {
                const n = num(v);
                if (n !== null && /^[a-z_]{1,40}$/.test(k)) metrics[k] = n;
            }
        }
        rep.metrics = metrics;
        out.push(rep as unknown as RepGuardada);
    }
    return out;
}
