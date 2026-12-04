/** Cupo de IA del mes (el de la pizarra, D14). Comparte caché entre los botones de la pantalla. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiBalance } from '@/lib/school/tacticalAi';
import { obtenerCupoIa } from '@/lib/bateria/ia';

const CLAVE_CUPO = ['bateria', 'ia', 'cupo'] as const;

export function useCupoIa() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: CLAVE_CUPO, queryFn: obtenerCupoIa, staleTime: 60_000 });
  const actualizar = (b: AiBalance | null | undefined) => { if (b) qc.setQueryData(CLAVE_CUPO, b); };
  return { balance: q.data ?? null, actualizar };
}
