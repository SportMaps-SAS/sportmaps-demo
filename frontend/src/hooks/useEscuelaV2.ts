import { useAuth } from '@/contexts/AuthContext';
import { useEntitlements } from '@/hooks/useEntitlements';
import { escuelaV2Activa } from '@/lib/v2/escuelaV2';

/**
 * ¿Esta escuela ve la V2? Ver `lib/v2/escuelaV2.ts` para el orden de prioridad.
 * Mientras cargan los entitlements responde `false` (clásica): nunca se muestra
 * una pantalla nueva y luego se cambia por la vieja.
 */
export function useEscuelaV2(): { activa: boolean; cargando: boolean } {
  const { user, profile } = useAuth();
  const { isLoading, isTestAccount } = useEntitlements();
  const userId = user?.id ?? profile?.id ?? null;
  if (isLoading) return { activa: false, cargando: true };
  return { activa: escuelaV2Activa(isTestAccount ? 'test' : 'real', undefined, userId), cargando: false };
}
