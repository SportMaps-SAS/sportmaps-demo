/**
 * Datos de la revisión de una jornada. Lecturas con la RLS de quien consulta
 * (el entrenador solo recibe los resultados de SUS grupos) y sin N+1: las
 * mediciones van en tandas por api.listarMediciones.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import * as api from '@/lib/bateria/api';
import type { Jornada } from '@/lib/bateria/types';

export type RolBateria = 'admin' | 'metodologo' | 'coach' | 'familia' | 'ninguno';

/** Categorías de la temporada de la jornada (para la categoría sugerida del aspirante). */
async function listarCategorias(schoolId: string, temporada: number): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any)
    .from('categorias_temporada')
    .select('nombre, orden')
    .eq('school_id', schoolId)
    .eq('temporada', temporada)
    .order('orden');
  if (error) return [];
  return [...new Set(((data ?? []) as Array<{ nombre: string }>).map((c) => c.nombre))];
}

export function useRevisionData(jornadaId: string | undefined) {
  const qc = useQueryClient();
  const jornada = useQuery({
    queryKey: ['bateria', 'jornada', jornadaId],
    queryFn: () => api.obtenerJornada(jornadaId as string),
    enabled: !!jornadaId,
  });
  const j: Jornada | null = jornada.data ?? null;
  const schoolId = j?.school_id ?? null;

  const resultados = useQuery({
    queryKey: ['bateria', 'resultados', jornadaId],
    queryFn: () => api.listarResultados(jornadaId as string),
    enabled: !!jornadaId && !!j,
  });
  const ids = (resultados.data ?? []).map((r) => r.id).sort();
  const mediciones = useQuery({
    queryKey: ['bateria', 'mediciones-jornada', jornadaId, ids.join(',')],
    queryFn: () => api.listarMediciones(ids),
    enabled: !!resultados.data,
  });
  const pruebas = useQuery({
    queryKey: ['bateria', 'pruebas', j?.bateria_id],
    queryFn: () => api.listarPruebas(j!.bateria_id),
    enabled: !!j,
    staleTime: 10 * 60_000,
  });
  const posiciones = useQuery({
    queryKey: ['bateria', 'posiciones', schoolId],
    queryFn: () => api.listarPosiciones(schoolId as string).catch(() => []),
    enabled: !!schoolId,
    staleTime: 10 * 60_000,
  });
  const evaluados = useQuery({
    queryKey: ['bateria', 'evaluados', jornadaId],
    queryFn: () => api.listarEvaluados(j!),
    enabled: !!j,
  });
  const aspirantes = useQuery({
    queryKey: ['bateria', 'aspirantes', jornadaId],
    queryFn: () => api.listarAspirantes(jornadaId as string),
    enabled: !!j && j.tipo === 'convocatoria',
  });
  const categorias = useQuery({
    queryKey: ['bateria', 'categorias', schoolId, j?.temporada],
    queryFn: () => listarCategorias(schoolId as string, j!.temporada),
    enabled: !!schoolId && !!j && j.tipo === 'convocatoria',
    staleTime: 10 * 60_000,
  });
  // El rol en la escuela: con sujeto 'aspirante' la RPC responde admin / metodólogo / coach (staff) sin mirar al sujeto.
  const rol = useQuery({
    queryKey: ['bateria', 'rol', schoolId],
    queryFn: async (): Promise<RolBateria> => {
      try {
        return await api.puedeVer('aspirante', jornadaId as string, schoolId as string);
      } catch {
        return 'ninguno';
      }
    },
    enabled: !!schoolId && !!jornadaId,
    staleTime: 5 * 60_000,
  });

  const recargar = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['bateria', 'resultados', jornadaId] }),
      qc.invalidateQueries({ queryKey: ['bateria', 'mediciones-jornada', jornadaId] }),
      qc.invalidateQueries({ queryKey: ['bateria', 'aspirantes', jornadaId] }),
      qc.invalidateQueries({ queryKey: ['bateria', 'evaluados', jornadaId] }),
      qc.invalidateQueries({ queryKey: ['bateria', 'resultados-de'] }),
    ]);
  };

  const cargando = jornada.isLoading || resultados.isLoading || pruebas.isLoading || mediciones.isLoading;
  const error = jornada.error ?? resultados.error ?? pruebas.error ?? mediciones.error ?? null;

  // Grupos del entrenador conectado: el Resumen abre en ellos (vacío = «Todos»).
  const misGrupos = useQuery({
    queryKey: ['bateria', 'mis-grupos', schoolId],
    queryFn: () => api.misGruposEnEscuela(schoolId as string),
    enabled: !!schoolId,
    staleTime: 5 * 60_000,
  });
  return {
    jornada: j, jornadaQuery: jornada, schoolId, resultados, mediciones, pruebas, posiciones, evaluados,
    aspirantes, categorias, misGrupos, rol: rol.data ?? 'ninguno', cargando, error, recargar,
  };
}
