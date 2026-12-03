/**
 * MOD-37 — duración del partido y % de minutos (solo Carmel, flag
 * stage_evaluations_enabled). Spec §2.3:
 *   · duración del partido = formato del partido (periodos × minutos) o, si no
 *     tiene, la de su categoría (teams.default_match_minutes, D15);
 *   · % por partido = minutos jugados ÷ duración. El entrenador nunca escribe el %.
 */
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

// default_match_minutes nace en 20261125190617; types.ts se regenera al final del lote.
const db = supabase as any;

export function duracionDelPartido(
  partido: { live_periods_count?: number | null; live_period_minutes?: number | null } | null | undefined,
  minutosCategoria: number | null | undefined,
): number | null {
  const propia = partido?.live_periods_count && partido?.live_period_minutes
    ? partido.live_periods_count * partido.live_period_minutes
    : null;
  return propia ?? minutosCategoria ?? null;
}

/** «45 de 60 = 75 %». null sin duración o sin minutos. Tope 100 % (tiempo añadido). */
export function porcentajeMinutos(minutos: number | '' | null | undefined, duracion: number | null): number | null {
  if (minutos === '' || minutos === null || minutos === undefined || !duracion || duracion <= 0) return null;
  return Math.round((Math.min(minutos, duracion) / duracion) * 100);
}

/** Atajos del formulario: completo, medio tiempo, no jugó. */
export function atajosMinutos(duracion: number | null): { etiqueta: string; valor: number }[] {
  if (!duracion) return [];
  return [
    { etiqueta: `Completo (${duracion}′)`, valor: duracion },
    { etiqueta: `Medio tiempo (${Math.round(duracion / 2)}′)`, valor: Math.round(duracion / 2) },
    { etiqueta: 'No jugó', valor: 0 },
  ];
}

export const DURACIONES_SUGERIDAS = [45, 60, 70, 80, 90] as const;

/** Duración del partido de la categoría. Solo se consulta con el flag encendido. */
export function useMinutosCategoria(teamId: string | null | undefined, habilitado: boolean) {
  return useQuery<number | null>({
    queryKey: ['minutos-categoria', teamId],
    enabled: habilitado && !!teamId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await db.from('teams').select('default_match_minutes').eq('id', teamId).maybeSingle();
      if (error) throw error;
      return (data?.default_match_minutes as number | null) ?? null;
    },
  });
}

/** Solo el admin (la RPC lo valida adentro). null = quitar la duración. */
export async function guardarMinutosCategoria(teamId: string, minutos: number | null): Promise<void> {
  const { error } = await db.rpc('set_team_match_minutes', { p_team: teamId, p_minutes: minutos });
  if (error) throw error;
}
