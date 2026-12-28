/**
 * Relectura de comprobantes que quedaron SIN lectura automática (LECTURA_FALLIDA) porque los
 * proveedores de IA estaban caídos o sin saldo. Evita que alguien tenga que revisarlos a mano cuando
 * el lector vuelve: cada 10 min toma los más viejos y los pasa otra vez por `sellarComprobante`
 * (el mismo camino del servidor que habría corrido al subirlos).
 *
 * Mientras los proveedores sigan caídos cuesta UNA lectura fallida por corrida: en cuanto una
 * relectura vuelve a fallar, la corrida se detiene. Solo producción (los 3 BFF comparten la base);
 * kill-switch DISABLE_RELEER_LECTURAS=true.
 */
import { supabase } from '../config/supabase';
import { sellarComprobante, type ResultadoSellado } from '../services/comprobante-sellado.service';

export const LOTE_RELECTURA = 4;
export const MAX_DIAS_RELECTURA = 14;

export function releerLecturasActivo(env: NodeJS.ProcessEnv = process.env): boolean {
    if (env.DISABLE_RELEER_LECTURAS === 'true') return false;
    if (env.NODE_ENV === 'production') return true;
    return env.RELEER_LECTURAS_FUERA_DE_PROD === 'true';
}

/** ¿El sellado volvió a fallar por el lector (sigue caído)? Pura. */
export function sigueCaido(r: ResultadoSellado): boolean {
    return r.ok && r.verdict === 'amarillo' && r.motivo === 'lectura_fallida';
}

export interface DepsRelectura {
    candidatos(desdeIso: string, limite: number): Promise<string[]>;
    sellar(paymentId: string): Promise<ResultadoSellado>;
}

const DEPS: DepsRelectura = {
    async candidatos(desdeIso, limite) {
        const { data, error } = await supabase.from('payments').select('id')
            .eq('status', 'awaiting_approval')
            .eq('receipt_verdict', 'amarillo')
            .contains('receipt_verdict_reasons', [{ code: 'LECTURA_FALLIDA', detail: { etapa: 'ocr' } }])
            .gte('created_at', desdeIso)
            .order('receipt_verdict_at', { ascending: true })
            .limit(limite);
        if (error) { console.warn('[releer-lecturas] no se pudieron leer los candidatos', { err: error.message }); return []; }
        return ((data ?? []) as Array<{ id: string }>).map((f) => f.id);
    },
    sellar: (id) => sellarComprobante(id, { sistema: true }),
};

export async function runReleerLecturas(
    opts: { ahora?: number; deps?: Partial<DepsRelectura> } = {},
): Promise<{ intentadas: number; leidas: number; sigueCaido: boolean }> {
    const ahora = opts.ahora ?? Date.now();
    const d = { ...DEPS, ...(opts.deps ?? {}) };
    const ids = await d.candidatos(new Date(ahora - MAX_DIAS_RELECTURA * 86_400_000).toISOString(), LOTE_RELECTURA);
    const r = { intentadas: 0, leidas: 0, sigueCaido: false };
    for (const id of ids) {
        r.intentadas++;
        let res: ResultadoSellado;
        try { res = await d.sellar(id); } catch { r.sigueCaido = true; break; }
        if (sigueCaido(res)) { r.sigueCaido = true; break; }
        if (res.ok) r.leidas++;
    }
    return r;
}
