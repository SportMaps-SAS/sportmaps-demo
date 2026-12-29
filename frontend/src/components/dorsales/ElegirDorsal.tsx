/**
 * Elegir el dorsal de un deportista en un grupo (familia, deportista adulto o entrenador).
 *
 * `ElegirDorsal` = botón + diálogo con la cuadrícula del pool del grupo. Si el grupo NO tiene
 * numeración configurada, no pinta nada (los deportes sin dorsal no ven esto).
 * Escribe con POST /jersey-numbers/claim; el BFF y la RPC validan quién eres.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Shirt } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { dorsalesApi, mensajeErrorDorsal, type DorsalKind } from '@/lib/api/jerseyNumbers';
import { DorsalGrid } from './DorsalGrid';

interface Props {
  teamId: string;
  kind: DorsalKind;
  athleteId: string;
  /** Nombre del deportista, para el título del diálogo. */
  nombre: string;
  /** Nombre del grupo, para que la familia sepa de cuál es la numeración. */
  grupo?: string | null;
  /** Administración puede tomar números reservados. */
  esAdmin?: boolean;
  className?: string;
  /**
   * Listas largas (pantalla de la escuela): no consulta hasta que se abre el diálogo, así
   * 60 filas no son 60 consultas. El botón usa `numeroActual`, que ya trae la lista.
   */
  perezoso?: boolean;
  numeroActual?: number | null;
}

export const dorsalKey = (teamId: string, kind: DorsalKind, athleteId: string) => ['dorsal', teamId, kind, athleteId] as const;

export function useDorsalDelGrupo(teamId: string, kind: DorsalKind, athleteId: string, enabled = true) {
  return useQuery({
    queryKey: dorsalKey(teamId, kind, athleteId),
    queryFn: () => dorsalesApi.disponibles(teamId, kind, athleteId),
    staleTime: 30_000,
    retry: false,
    enabled,
  });
}

export function ElegirDorsal({ teamId, kind, athleteId, nombre, grupo, esAdmin = false, className, perezoso = false, numeroActual = null }: Props) {
  const [abierto, setAbierto] = useState(false);
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useDorsalDelGrupo(teamId, kind, athleteId, !perezoso || abierto);

  const reservar = useMutation({
    mutationFn: (n: number) => dorsalesApi.reservar(teamId, kind, athleteId, n),
    onSuccess: (r) => {
      toast.success(`Dorsal ${r.number} guardado para ${nombre}.`);
      void qc.invalidateQueries({ queryKey: dorsalKey(teamId, kind, athleteId) });
      void qc.invalidateQueries({ queryKey: ['children'] });
      void qc.invalidateQueries({ queryKey: ['dorsales-escuela'] });
      setAbierto(false);
    },
    onError: (e) => {
      toast.error(mensajeErrorDorsal(e));
      void refetch(); // otro pudo tomarlo en el medio: se muestra la cuadrícula al día
    },
  });

  const liberar = useMutation({
    mutationFn: () => dorsalesApi.liberar(teamId, kind, athleteId),
    onSuccess: () => {
      toast.success(`Liberaste el dorsal de ${nombre}.`);
      void qc.invalidateQueries({ queryKey: dorsalKey(teamId, kind, athleteId) });
      void qc.invalidateQueries({ queryKey: ['children'] });
      void qc.invalidateQueries({ queryKey: ['dorsales-escuela'] });
      setAbierto(false);
    },
    onError: (e) => toast.error(mensajeErrorDorsal(e)),
  });

  const ocupado = reservar.isPending || liberar.isPending;

  // Perezoso y todavía cerrado: solo el botón, con el número que ya trae la lista.
  if (perezoso && !abierto) {
    return (
      <Button type="button" variant="outline" size="sm" className={className} onClick={() => setAbierto(true)}>
        <Shirt className="mr-1.5 h-4 w-4" aria-hidden="true" />
        {numeroActual !== null ? `Dorsal ${numeroActual} · cambiar` : 'Asignar dorsal'}
      </Button>
    );
  }

  // Sin numeración en el grupo, sin permiso o con un error: no estorbar a la pantalla donde cuelga.
  if (isLoading || error || !data || !data.has_pool) {
    return perezoso && abierto ? (
      <Dialog open onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Dorsal de {nombre}</DialogTitle>
            <DialogDescription>
              {isLoading ? 'Cargando los números…' : 'Este grupo no tiene numeración de dorsales o no tienes permiso para verla.'}
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    ) : null;
  }

  const mio = data.mine;

  return (
    <>
      {!perezoso && (
        <Button
          type="button"
          variant="outline"
          className={className ?? 'min-h-touch'}
          onClick={() => setAbierto(true)}
        >
          <Shirt className="mr-2 h-4 w-4" aria-hidden="true" />
          {mio !== null ? `Dorsal ${mio} · cambiar` : 'Escoger dorsal'}
        </Button>
      )}

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Dorsal de {nombre}</DialogTitle>
            <DialogDescription>
              {grupo ? `${grupo}. ` : ''}Los números en gris ya están ocupados en este grupo.
              {data.locked ? ' La escuela cerró la elección: ya no se puede cambiar.' : ''}
            </DialogDescription>
          </DialogHeader>

          <DorsalGrid
            numbers={data.numbers}
            bloqueado={data.locked && !esAdmin}
            esAdmin={esAdmin}
            pendiente={reservar.isPending ? (reservar.variables ?? null) : null}
            onPick={(n) => { if (n !== mio) reservar.mutate(n); }}
          />

          {mio !== null && !data.locked && (
            <div className="flex justify-end">
              <Button type="button" variant="ghost" disabled={ocupado} onClick={() => liberar.mutate()}>
                Quitar mi número
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
