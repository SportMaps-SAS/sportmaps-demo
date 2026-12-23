import { useEntitlements } from '@/hooks/useEntitlements';
import { escuelaV2Activa } from '@/lib/v2/escuelaV2';

/**
 * ¿Esta escuela ve la V2? Ver `lib/v2/escuelaV2.ts` para el orden de prioridad.
 * Mientras cargan los entitlements responde `false` (clásica): nunca se muestra
 * una pantalla nueva y luego se cambia por la vieja.
 */
export function useEscuelaV2(): { activa: boolean; cargando: boolean } {
  const { isLoading, isTestAccount } = useEntitlements();
  if (isLoading) return { activa: false, cargando: true };
  return { activa: escuelaV2Activa(isTestAccount ? 'test' : 'real'), cargando: false };
}
