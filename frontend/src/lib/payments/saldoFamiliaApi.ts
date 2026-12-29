/**
 * Lecturas para «Saldo de la familia» (solo informativo): `get_sibling_family` (una llamada) y
 * `saldos_a_favor_escuela` (una llamada por escuela, ya valida el alcance de finanzas adentro).
 * Sin N+1. Si algo falla devuelve null y la pantalla simplemente no muestra el bloque.
 */
import { supabase } from '@/integrations/supabase/client';
import { armarSaldoFamilia, type FilaSaldoEscuela, type SaldoFamilia } from './saldoFamilia';

const db = supabase as any;

export async function leerSaldoFamilia(schoolId: string, childId: string): Promise<SaldoFamilia | null> {
  try {
    if (!schoolId || !childId) return null;
    const [fam, saldos] = await Promise.all([
      db.rpc('get_sibling_family', { p_school_id: schoolId, p_child_id: childId }),
      db.rpc('saldos_a_favor_escuela', { p_school_id: schoolId }),
    ]);
    if (fam.error || saldos.error) return null;
    let miembros = (Array.isArray(fam.data) ? fam.data : []) as Array<{ child_id: string; full_name?: string | null; active?: boolean }>;
    // Sin hermanas NO se devuelve null: el modal usa esta lectura como respaldo del saldo PROPIO cuando el
    // deportista no tiene cobros abiertos (si no, «Usar saldo a favor» no aparece). El bloque «de la familia»
    // se sigue ocultando solo, porque `hayQueMostrarFamilia` exige que alguna OTRA hermana tenga saldo.
    if (!miembros.some((m) => m?.child_id === childId)) miembros = [{ child_id: childId }, ...miembros];
    return armarSaldoFamilia(miembros, (Array.isArray(saldos.data) ? saldos.data : []) as FilaSaldoEscuela[], childId);
  } catch {
    return null;
  }
}
