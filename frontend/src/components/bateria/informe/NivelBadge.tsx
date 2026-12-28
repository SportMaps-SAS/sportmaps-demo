/**
 * Semáforo de la batería (spec §3.5): SOLO ALTO / MEDIO / BAJO llevan color.
 * Verde = fortaleza, amarillo = bien o en progreso, rojo = tiene que mejorar.
 * «Sin baremo», «Falta edad/sexo» y lo vacío van en gris.
 */
import { ArrowDown, ArrowUp, Equal } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Nivel } from '@/lib/bateria/types';
import { SEMAFORO, type Flecha } from './informeModel';

const TEXTO: Record<Nivel, string> = {
  alto: 'ALTO', medio: 'MEDIO', bajo: 'BAJO', sin_baremo: 'Sin baremo', falta_datos: 'Falta edad/sexo',
};

export function NivelBadge({ nivel, className }: { nivel: Nivel | null | undefined; className?: string }) {
  if (!nivel) return <span className={cn('text-xs text-muted-foreground', className)}>—</span>;
  const color = nivel === 'alto' || nivel === 'medio' || nivel === 'bajo'
    ? SEMAFORO[nivel]
    : 'bg-muted text-muted-foreground ring-border';
  return (
    <span
      data-nivel={nivel}
      className={cn('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset', color, className)}
    >
      {TEXTO[nivel]}
    </span>
  );
}

/** Flecha de progreso. Sin color de semáforo: el color es solo para los niveles. */
export function FlechaProgreso({ flecha, texto }: { flecha: Flecha | null | undefined; texto?: string }) {
  if (!flecha) return null;
  const Icono = flecha === 'sube' ? ArrowUp : flecha === 'baja' ? ArrowDown : Equal;
  const etiqueta = flecha === 'sube' ? 'Mejoró' : flecha === 'baja' ? 'Bajó' : 'Igual';
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-muted-foreground" title={etiqueta}>
      <Icono className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="sr-only">{etiqueta}</span>
      {texto && flecha !== 'igual' && <span aria-hidden="true">{texto}</span>}
    </span>
  );
}
