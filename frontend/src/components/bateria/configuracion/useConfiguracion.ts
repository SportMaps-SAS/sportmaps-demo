/**
 * Datos de la configuración de la batería. Lecturas con la RLS de quien consulta
 * (staff de la escuela); escrituras solo por RPC (lib/bateria/configuracion.ts).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@/lib/bateria/api';
import * as cfg from '@/lib/bateria/configuracion';
import type { Bateria } from '@/lib/bateria/types';

export type RolConfig = 'admin' | 'metodologo' | 'coach' | 'familia' | 'ninguno';

export const CLAVE = 'bateria-config';

export function useConfiguracion(schoolId: string | null) {
  const qc = useQueryClient();
  const rol = useQuery({
    queryKey: [CLAVE, 'rol', schoolId],
    enabled: !!schoolId,
    // Con sujeto 'aspirante' la RPC responde el rol en la escuela sin mirar al sujeto.
    queryFn: async (): Promise<RolConfig> => {
      try {
        return await api.puedeVer('aspirante', schoolId as string, schoolId as string);
      } catch {
        return 'ninguno';
      }
    },
  });
  const habilitada = useQuery({
    queryKey: [CLAVE, 'habilitada', schoolId],
    enabled: !!schoolId,
    queryFn: () => cfg.leerHabilitada(schoolId as string),
  });
  const baterias = useQuery({
    queryKey: [CLAVE, 'baterias', schoolId],
    enabled: !!schoolId,
    queryFn: () => cfg.listarBaterias(schoolId as string),
  });
  return {
    rol, habilitada, baterias,
    recargar: () => qc.invalidateQueries({ queryKey: [CLAVE] }),
  };
}

export function useDetalleBateria(schoolId: string | null, bateria: Bateria | null) {
  const id = bateria?.id ?? null;
  const pruebas = useQuery({
    queryKey: [CLAVE, 'pruebas', id],
    enabled: !!id,
    queryFn: () => cfg.listarTodasLasPruebas(id as string),
  });
  const baremos = useQuery({
    queryKey: [CLAVE, 'baremos', id],
    enabled: !!id,
    queryFn: () => api.listarBaremos(id as string),
  });
  const conResultados = useQuery({
    queryKey: [CLAVE, 'con-resultados', id],
    enabled: !!id,
    queryFn: () => cfg.tieneResultados(id as string).catch(() => false),
  });
  const posiciones = useQuery({
    queryKey: [CLAVE, 'posiciones', schoolId, bateria?.sport_key],
    enabled: !!schoolId && !!bateria,
    staleTime: 10 * 60_000,
    queryFn: () => api.listarPosiciones(schoolId as string, bateria!.sport_key).catch(() => []),
  });
  return { pruebas, baremos, conResultados, posiciones };
}
