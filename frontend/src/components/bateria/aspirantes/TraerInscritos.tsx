/**
 * «Traer inscritos de la convocatoria»: pasa a la lista de aspirantes de la jornada
 * a quienes se inscribieron por el bot (bateria_traer_inscritos). Se puede tocar las
 * veces que haga falta: lo que ya estaba no se duplica, solo se completa.
 * Autocontenido: lo montan la revisión (pestaña Aspirantes) y la cancha.
 */
import { useState } from 'react';
import { CheckCircle2, Download, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { esErrorDeRed, mensajeDeError, traerInscritos } from '@/lib/bateria/api';
import { resumenTraer } from '@/lib/bateria/listaAspirantes';
import type { Jornada } from '@/lib/bateria/types';

interface Props {
  jornada: Pick<Jornada, 'id' | 'tipo' | 'estado' | 'bot_oferta_id'>;
  /** Después de traer (para recargar la lista). */
  onListo?: () => void | Promise<void>;
}

export function TraerInscritos({ jornada, onListo }: Props) {
  const [trayendo, setTrayendo] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (jornada.tipo !== 'convocatoria' || jornada.estado !== 'abierta') return null;

  if (!jornada.bot_oferta_id) {
    return (
      <p className="text-sm text-muted-foreground">
        Esta jornada no está atada a una convocatoria del bot, así que no hay inscritos para traer.
        Puedes subir la lista en Excel o registrarlos en la cancha.
      </p>
    );
  }

  const traer = async () => {
    setTrayendo(true);
    setError(null);
    setResultado(null);
    try {
      const r = await traerInscritos(jornada.id);
      setResultado(resumenTraer(r));
      await onListo?.();
    } catch (e) {
      setError(esErrorDeRed(e)
        ? 'Sin conexión. Inténtalo cuando vuelva la señal.'
        : mensajeDeError(e).replace('No se pudo guardar', 'No se pudieron traer los inscritos'));
    } finally {
      setTrayendo(false);
    }
  };

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" className="min-h-touch w-full gap-2 sm:w-auto" disabled={trayendo} onClick={traer}>
        {trayendo
          ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          : <Download className="h-4 w-4" aria-hidden="true" />}
        Traer inscritos de la convocatoria
      </Button>
      <div aria-live="polite">
        {resultado && (
          <p className="flex items-start gap-2 text-sm">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span>{resultado}</span>
          </p>
        )}
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </div>
    </div>
  );
}
