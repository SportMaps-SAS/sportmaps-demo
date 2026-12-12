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
    const miembros = (Array.isArray(fam.data) ? fam.data : []) as Array<{ child_id: string; full_name?: string | null; active?: boolean }>;
    if (miembros.length < 2) return null; // sin hermanas no hay «familia» que mostrar
    return armarSaldoFamilia(miembros, (Array.isArray(saldos.data) ? saldos.data : []) as FilaSaldoEscuela[], childId);
  } catch {
    return null;
  }
}
