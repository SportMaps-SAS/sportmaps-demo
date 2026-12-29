/**
 * Cuadrícula de dorsales de un pool: libres para escoger, ocupados en gris, el propio resaltado.
 * Presentacional: no llama a nada. Los ocupados NO dicen de quién son (la RPC no lo devuelve).
 */
import { cn } from '@/lib/utils';
import type { CasillaDorsal } from '@/lib/api/jerseyNumbers';

interface Props {
  numbers: CasillaDorsal[];
  onPick: (n: number) => void;
  /** Número en trámite: se marca y bloquea el resto. */
  pendiente?: number | null;
  /** La escuela cerró la elección. */
  bloqueado?: boolean;
  /** Administración puede tomar los reservados; una familia no. */
  esAdmin?: boolean;
}

export function etiquetaCasilla(c: CasillaDorsal): string {
  if (c.mine) return `Número ${c.n}, es el tuyo`;
  if (c.reserved) return `Número ${c.n}, reservado por la escuela`;
  if (c.taken) return `Número ${c.n}, ocupado`;
  return `Número ${c.n}, libre`;
}

export function DorsalGrid({ numbers, onPick, pendiente = null, bloqueado = false, esAdmin = false }: Props) {
  return (
    <ul className="grid grid-cols-5 gap-1.5 sm:grid-cols-10" aria-label="Números de dorsal">
      {numbers.map((c) => {
        const ocupadoPorOtro = c.taken && !c.mine;
        const sinAdmin = c.reserved && !esAdmin;
        const deshabilitado = bloqueado || pendiente !== null || sinAdmin || (ocupadoPorOtro && !c.reserved);
        return (
          <li key={c.n}>
            <button
              type="button"
              disabled={deshabilitado}
              aria-pressed={c.mine}
              aria-label={etiquetaCasilla(c)}
              onClick={() => onPick(c.n)}
              className={cn(
                'flex h-11 w-full items-center justify-center rounded-lg border text-sm font-semibold tabular-nums transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                c.mine && 'border-primary bg-primary text-primary-foreground',
                !c.mine && !c.taken && 'border-border bg-background hover:border-primary hover:bg-primary/10',
                !c.mine && c.taken && !c.reserved && 'cursor-not-allowed border-transparent bg-muted text-muted-foreground/60 line-through',
                !c.mine && c.reserved && 'border-dashed border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300',
                pendiente === c.n && 'animate-pulse',
                deshabilitado && !c.taken && 'opacity-50',
              )}
            >
              {c.n}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
