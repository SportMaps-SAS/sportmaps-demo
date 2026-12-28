import { useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { escuelaV2Activa, leerTipoCuenta, recordarTipoCuenta } from '@/lib/v2/escuelaV2';

/**
 * ¿Esta escuela ve la V2? Ver `lib/v2/escuelaV2.ts` para el orden de prioridad.
 *
 * NUNCA hace esperar a la pantalla (`cargando` es siempre `false`): mientras el
 * BFF no responde usa el último tipo de cuenta recordado, y sin recuerdo muestra
 * la clásica. Una escuela real no paga ni un milisegundo por la V2; una de
 * prueba ve la clásica solo la primera vez en un navegador nuevo.
 */
export function useEscuelaV2(): { activa: boolean; cargando: boolean } {
  const { user, profile } = useAuth();
  const { schoolId } = useSchoolContext();
  const { isLoading, error, isTestAccount, schoolId: respondida } = useEntitlements();
  const userId = user?.id ?? profile?.id ?? null;

  const resuelta = !isLoading && !error && !!schoolId && respondida === schoolId;
  const fresco = resuelta ? (isTestAccount ? 'test' : 'real') : null;

  useEffect(() => {
    if (fresco) recordarTipoCuenta(userId, schoolId, fresco);
  }, [userId, schoolId, fresco]);

  const tipo = fresco ?? leerTipoCuenta(userId, schoolId) ?? 'real';
  return { activa: escuelaV2Activa(tipo, undefined, userId), cargando: false };
}
