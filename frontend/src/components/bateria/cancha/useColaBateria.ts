/**
 * Adaptador de la cola sin señal de la batería (lib/bateria/colaBateria) para la
 * cancha: cuántos quedan sin enviar de esta jornada, «Enviar ahora» y el envío
 * automático al volver la señal (online) o al volver a la pestaña (visibilitychange).
 * Sincroniza con bateria_guardar_lote (una transacción por envío).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { guardarLote } from '@/lib/bateria/api';
import {
  encolar, enviarPendientes, pendientesDe, suscribir, descartar, claveEnvio, type EnvioBateria,
} from '@/lib/bateria/colaBateria';

export { encolar, descartar, claveEnvio };

export function useColaBateria(jornadaId: string | null | undefined, onEnviados?: (n: number) => void) {
  const [lista, setLista] = useState<EnvioBateria[]>(() => (jornadaId ? pendientesDe(jornadaId) : []));
  const [enviando, setEnviando] = useState(false);
  const enCurso = useRef(false);
  const onEnviadosRef = useRef(onEnviados);
  onEnviadosRef.current = onEnviados;

  useEffect(() => {
    if (!jornadaId) { setLista([]); return; }
    const leer = () => setLista(pendientesDe(jornadaId));
    leer();
    return suscribir(leer);
  }, [jornadaId]);

  const enviarAhora = useCallback(async () => {
    if (enCurso.current) return null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    enCurso.current = true;
    setEnviando(true);
    try {
      const r = await enviarPendientes((j, p, filas) => guardarLote(j, p, filas));
      if (r.enviados > 0) onEnviadosRef.current?.(r.enviados);
      return r;
    } catch {
      return null;
    } finally {
      enCurso.current = false;
      setEnviando(false);
      if (jornadaId) setLista(pendientesDe(jornadaId));
    }
  }, [jornadaId]);

  useEffect(() => {
    void enviarAhora();
    const on = () => { void enviarAhora(); };
    const vis = () => { if (document.visibilityState === 'visible') void enviarAhora(); };
    window.addEventListener('online', on);
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.removeEventListener('online', on);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [enviarAhora]);

  return { pendientes: lista, sinEnviar: lista.length, enviando, enviarAhora };
}
