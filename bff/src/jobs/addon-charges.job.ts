import { supabase } from '../config/supabase';
import { todayInZone } from '../utils/businessDate';

/**
 * Servicios adicionales mensuales (migración 20261211153226): una vez al día emite el
 * cobro del mes en curso de cada servicio activo. Idempotente: la RPC deja una fila por
 * (servicio, mes) y no repite. Una consulta para saber qué escuelas tienen servicios
 * y una RPC por escuela (pocas): sin N+1 por deportista.
 */
export async function runAddonCharges(): Promise<{ escuelas: number; emitidos: number; errores: number }> {
  const [y, m] = todayInZone().split('-').map(Number);
  const { data, error } = await supabase
    .from('enrollment_addons')
    .select('school_id')
    .eq('status', 'active');
  if (error) throw new Error(error.message);

  const escuelas = [...new Set((data ?? []).map((r: { school_id: string }) => r.school_id))];
  let emitidos = 0;
  let errores = 0;
  for (const schoolId of escuelas) {
    const { data: n, error: errRpc } = await supabase.rpc('emit_addon_charges', {
      p_school_id: schoolId, p_year: y, p_month: m,
    });
    if (errRpc) { errores++; console.error('[CRON] emit_addon_charges', schoolId, errRpc.message); continue; }
    emitidos += Number(n ?? 0);
  }
  return { escuelas: escuelas.length, emitidos, errores };
}
