/**
 * MOD-37 — lesiones del club (athlete_injury_log). Lectura por RLS (admin de la
 * escuela o entrenador del equipo), escritura solo por RPC (save_injury,
 * delete_injury), que valida adentro el flag y el alcance.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { FormLesion, Lesion, SujetoLesion } from '@/lib/lesiones/lesionesModel';

// La tabla nace en 20261125190617; types.ts se regenera al final del lote.
const db = supabase as any;

const COLS = 'id, school_id, team_id, subject_type, subject_id, started_on, expected_return_on, returned_on, body_zone, context, note, created_at';

/** Lesiones vigentes o futuras-abiertas del equipo (para marcar «Lesionado» en la lista). */
export function useLesionesEquipo(teamId: string | null, habilitado: boolean) {
  return useQuery<Lesion[]>({
    queryKey: ['lesiones-club', 'equipo', teamId],
    enabled: habilitado && !!teamId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await db
        .from('athlete_injury_log')
        .select(COLS)
        .eq('team_id', teamId)
        .is('returned_on', null)
        .order('started_on', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as Lesion[];
    },
  });
}

/** Historial de lesiones de un deportista (todas las que la RLS deje ver). */
export function useLesionesDeportista(subjectType: SujetoLesion | null, subjectId: string | null, habilitado: boolean) {
  return useQuery<Lesion[]>({
    queryKey: ['lesiones-club', 'deportista', subjectType, subjectId],
    enabled: habilitado && !!subjectType && !!subjectId,
    queryFn: async () => {
      const { data, error } = await db
        .from('athlete_injury_log')
        .select(COLS)
        .eq('subject_type', subjectType)
        .eq('subject_id', subjectId)
        .order('started_on', { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as Lesion[];
    },
  });
}

export function useGuardarLesion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { id: string | null; teamId: string; subjectType: SujetoLesion; subjectId: string; form: FormLesion }) => {
      const { data, error } = await db.rpc('save_injury', {
        p_injury: p.id,
        p_team: p.teamId,
        p_subject_type: p.subjectType,
        p_subject_id: p.subjectId,
        p_started_on: p.form.started_on,
        p_body_zone: p.form.body_zone,
        p_context: p.form.context,
        p_expected_return_on: p.form.expected_return_on || null,
        p_returned_on: p.form.returned_on || null,
        p_note: p.form.note.trim() || null,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['lesiones-club'] });
      void qc.invalidateQueries({ queryKey: ['v2-asis-sesion'] });
    },
  });
}

export function useBorrarLesion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.rpc('delete_injury', { p_injury: id });
      if (error) throw error;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['lesiones-club'] });
      void qc.invalidateQueries({ queryKey: ['v2-asis-sesion'] });
    },
  });
}

/** Mensaje humano para los errores de las RPC (42501 = sin permiso / flag apagado). */
export function mensajeErrorLesion(e: unknown): string {
  const err = e as { code?: string; message?: string } | null;
  if (err?.code === '42501') return 'No tienes permiso para registrar lesiones de este equipo.';
  if (err?.code === '22023' || err?.code === '23514') return err?.message ?? 'Revisa los datos de la lesión.';
  return 'No pudimos guardar la lesión. Inténtalo de nuevo.';
}
