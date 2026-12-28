/**
 * Barrido de respaldo de «Por clasificar»: ningún comprobante con plata se queda en el buzón sin dueño.
 *
 * (Monster 2026-12-03, «todos los pagos deben llegar a validar o a Por clasificar»: 9 comprobantes con monto leído
 * —hasta $380.000— quedaron `ignored` y no estaban en ningún lado: el pase a «Por clasificar» solo ocurre al cerrar la
 * fila en el worker y varios caminos de cierre no pasan por ahí.)
 *
 * Cada pasada mira las filas `ignored` con imagen/documento de los últimos días de las escuelas con «Por clasificar»
 * activo, que ya traen lectura con monto y todavía no están en la tabla, y les aplica la MISMA decisión de siempre
 * (`pasarFilaCerradaAPorClasificar`: motivo de plata + destino de la escuela + no «fuera de SportMaps» + sin cobro
 * con esa referencia). Lo que esa decisión rechaza se marca (`pregunta_ocr.barrido`) para no reevaluarlo cada vez.
 * No escribe a nadie ni aprueba nada. Lecturas en lote: dos consultas por pasada, sin N+1.
 */
import { supabase } from '../config/supabase';
import { pasarFilaCerradaAPorClasificar } from './whatsapp-queue.job';
import { porClasificarActivoPara } from '../services/wa-comprobante-por-clasificar.service';

const DIAS_ATRAS = 5;
const MAX_POR_PASADA = 25;

interface FilaBarrido { id: string; school_id: string; error_message: string | null; pregunta_ocr: Record<string, any> | null }

/** Pura: las filas que vale la pena reevaluar (con monto leído, sin marca de barrido y fuera de la tabla). */
export function candidatasDelBarrido(filas: readonly FilaBarrido[], yaEnTabla: ReadonlySet<string>): FilaBarrido[] {
    return filas.filter((f) => {
        if (yaEnTabla.has(f.id) || f.pregunta_ocr?.barrido) return false;
        const monto = Number(f.pregunta_ocr?.ocr?.amount);
        return Number.isFinite(monto) && monto > 0;
    });
}

export async function runPorClasificarBarrido(ahora: Date = new Date()): Promise<number> {
    const escuelas = (process.env.WA_POR_CLASIFICAR_ESCUELAS ?? '').split(',').map((x) => x.trim()).filter((x) => x && porClasificarActivoPara(x));
    if (!escuelas.length) return 0;
    const desde = new Date(ahora.getTime() - DIAS_ATRAS * 86_400_000).toISOString();
    const { data, error } = await supabase.from('whatsapp_inbound_queue')
        .select('id, school_id, error_message, pregunta_ocr')
        .in('school_id', escuelas).eq('status', 'ignored').in('message_type', ['image', 'document'])
        .gte('created_at', desde).not('pregunta_ocr->ocr', 'is', null)
        .order('created_at', { ascending: false }).limit(300);
    if (error || !data?.length) return 0;
    const filas = data as unknown as FilaBarrido[];
    const { data: ya } = await supabase.from('wa_comprobantes_por_clasificar').select('queue_id').in('queue_id', filas.map((f) => f.id));
    const enTabla = new Set(((ya ?? []) as { queue_id: string }[]).map((x) => x.queue_id));
    const pendientes = candidatasDelBarrido(filas, enTabla).slice(0, MAX_POR_PASADA);
    let pasadas = 0;
    for (const f of pendientes) {
        await pasarFilaCerradaAPorClasificar(f.id, f.error_message ?? '');
        const { data: w } = await supabase.from('wa_comprobantes_por_clasificar').select('id').eq('queue_id', f.id).maybeSingle();
        if (w) { pasadas++; continue; }
        // La decisión la rechazó (duplicado, ya está en un cobro, destino ajeno…): no se vuelve a evaluar.
        await supabase.from('whatsapp_inbound_queue')
            .update({ pregunta_ocr: { ...(f.pregunta_ocr ?? {}), barrido: ahora.toISOString() } }).eq('id', f.id);
    }
    return pasadas;
}
