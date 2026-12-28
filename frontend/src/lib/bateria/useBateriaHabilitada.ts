/**
 * ¿La escuela activa tiene una batería de pruebas activa? Decide si el menú
 * muestra «Pruebas». La RLS de bateria_definiciones solo deja leer al staff de la
 * escuela (sin padres ni atletas), así que para la familia siempre da false. El
 * gate real está en las RPCs (bateria_enabled se valida ADENTRO): esto solo esconde
 * el menú donde no aplica.
 */
import { useQuery } from '@tanstack/react-query';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { obtenerBateriaActiva } from './api';

export function useBateriaHabilitada(): boolean {
  const { schoolId } = useSchoolContext();
  const { data } = useQuery({
    queryKey: ['bateria-habilitada', schoolId],
    enabled: !!schoolId,
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      try {
        return (await obtenerBateriaActiva(schoolId!)) !== null;
      } catch {
        return false;
      }
    },
  });
  return data === true;
}
