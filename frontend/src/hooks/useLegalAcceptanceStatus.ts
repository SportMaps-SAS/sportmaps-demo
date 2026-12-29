import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import type { LegalDoc } from '@/lib/legalVersions';
import { calcularPendientes, claveCache, type FilaAceptacion } from '@/lib/legalGate';

/**
 * Documentos legales pendientes de aceptar para la persona con sesión.
 * Lee SUS filas directo (policy `legal_acceptances_select_own`); una consulta por
 * sesión: si ya estaba al día, queda en sessionStorage por usuario+versiones.
 * Si no se puede consultar (sin red, error), NO bloquea: devuelve `error` y pendientes [].
 */
export function useLegalAcceptanceStatus(enabled: boolean) {
  const { user } = useAuth();
  const [pendientes, setPendientes] = useState<LegalDoc[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const userId = user?.id ?? null;

  const refrescar = useCallback(async () => {
    if (!enabled || !userId) {
      setPendientes([]);
      return;
    }
    try {
      if (sessionStorage.getItem(claveCache(userId)) === '1') {
        setPendientes([]);
        return;
      }
    } catch {
      /* sessionStorage no disponible: se consulta igual */
    }
    setLoading(true);
    setError(false);
    // La tabla es nueva y types.ts aún no se regenera (una sola vez, al final del lote).
    const { data, error: err } = await (supabase as any)
      .from('legal_acceptances')
      .select('document,version')
      .eq('user_id', userId);
    setLoading(false);
    if (err) {
      setError(true);
      setPendientes([]);
      return;
    }
    const faltan = calcularPendientes((data ?? []) as FilaAceptacion[]);
    setPendientes(faltan);
    if (faltan.length === 0) {
      try {
        sessionStorage.setItem(claveCache(userId), '1');
      } catch {
        /* ignorar */
      }
    }
  }, [enabled, userId]);

  useEffect(() => {
    void refrescar();
  }, [refrescar]);

  return { pendientes, loading, error, refrescar };
}
