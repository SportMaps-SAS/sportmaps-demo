/**
 * Envoltorio de dinero sobre `ColaDeshacer` / `useAccionConDeshacer` del coach (spec §2.7).
 * Solo para acciones SIN riesgo contable: inactivar empleado, guardar presupuesto, registrar gasto (D-3).
 * Anular, pagar, nómina y facturas NO van aquí: llevan confirmación explícita.
 * Garantías heredadas: lo pendiente se ejecuta ya si se sale de la pantalla, se oculta la app o se recarga.
 */
import { useCallback } from 'react';
import { toast } from 'sonner';
import { DESHACER_MS, useAccionConDeshacer } from '@/components/coach/v2/useAccionConDeshacer';

export { DESHACER_MS };

export interface ProgramarDinero {
  /** Id estable de la acción; reprogramar el mismo id reemplaza la anterior. */
  id: string;
  /** «Presupuesto guardado» (se muestra con el botón Deshacer 8 s). */
  mensaje: string;
  /** La escritura real. Todo (fila + comprobante, etc.) va junto dentro de `run`. */
  run: () => Promise<void>;
  /** Restaura lo que la pantalla ya mostró como hecho (optimista). */
  onDeshacer?: () => void;
  /** Si `run` falla: «No se pudo guardar el presupuesto». Por defecto, mensaje genérico. */
  mensajeError?: string;
  /** Se llama si `run` falla, para revertir la pantalla. */
  onError?: (e: unknown) => void;
}

export function useDeshacerDinero() {
  const { programar: programarBase, hayPendiente, ejecutarYa } = useAccionConDeshacer();

  const programar = useCallback(
    ({ id, mensaje, run, onDeshacer, mensajeError, onError }: ProgramarDinero) => {
      programarBase(
        id,
        mensaje,
        async () => {
          try {
            await run();
          } catch (e) {
            toast.error(mensajeError ?? 'No se pudo guardar. Intenta de nuevo.');
            onError?.(e);
          }
        },
        onDeshacer,
      );
    },
    [programarBase],
  );

  return { programar, hayPendiente, ejecutarYa };
}
