/**
 * Una sola fuente de datos, dos presentaciones (spec §2.5): tarjetas bajo `md`
 * (fila entera tocable, ≥ 44 px) y la `Table` de siempre desde `md`.
 */
import type { ReactNode } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { useBajoMd } from '@/lib/finanzas/useBajoMd';

export interface ColumnaDinero<T> {
  key: string;
  titulo: ReactNode;
  celda: (fila: T) => ReactNode;
  /** Montos: 'der'. */
  alinear?: 'izq' | 'der';
  className?: string;
}

export interface TablaOTarjetasProps<T> {
  filas: readonly T[];
  clave: (fila: T) => string;
  /** Columnas para md+. */
  columnas: readonly ColumnaDinero<T>[];
  /** Contenido de la tarjeta móvil. */
  tarjeta: (fila: T) => ReactNode;
  /** Tocar la fila/tarjeta (abre detalle u hoja de acciones). Si no hay, no es tocable. */
  onFila?: (fila: T) => void;
  /** Nombre accesible de la lista. */
  etiqueta: string;
  className?: string;
}

export function TablaOTarjetas<T>({ filas, clave, columnas, tarjeta, onFila, etiqueta, className }: TablaOTarjetasProps<T>) {
  const bajoMd = useBajoMd();

  if (bajoMd) {
    return (
      <ul aria-label={etiqueta} className={cn('flex flex-col gap-2', className)}>
        {filas.map((f) => (
          <li key={clave(f)} className="rounded-xl border bg-card text-card-foreground">
            {onFila ? (
              <button type="button" onClick={() => onFila(f)} className="block min-h-touch w-full rounded-xl p-3 text-left active:bg-muted/60">
                {tarjeta(f)}
              </button>
            ) : (
              <div className="min-h-touch p-3">{tarjeta(f)}</div>
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Table aria-label={etiqueta} className={className}>
      <TableHeader>
        <TableRow>
          {columnas.map((c) => (
            <TableHead key={c.key} className={cn(c.alinear === 'der' && 'text-right', c.className)}>
              {c.titulo}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {filas.map((f) => (
          <TableRow key={clave(f)} onClick={onFila ? () => onFila(f) : undefined} className={cn(onFila && 'cursor-pointer')}>
            {columnas.map((c) => (
              <TableCell key={c.key} className={cn(c.alinear === 'der' && 'text-right tabular-nums', c.className)}>
                {c.celda(f)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
