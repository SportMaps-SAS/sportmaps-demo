/**
 * Estado único de cualquier dato de dinero (spec finanzas-v2-front §2.3).
 * `children` SOLO se invoca con datos reales: nunca hay un monto que salga de un `?? 0`
 * ni un «$0» falso ante un error de red.
 */
import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

export type QueryLike<T> = Pick<UseQueryResult<T>, 'status' | 'data' | 'error' | 'refetch' | 'isFetching'>;

export interface MoneyStateProps<T> {
  query: QueryLike<T>;
  /** ¿«vacío» para este dato? Por defecto: null/undefined/[] */
  isEmpty?: (data: T) => boolean;
  /** Frase de vacío concreta: «Aún no hay movimientos en diciembre». */
  vacio: ReactNode;
  /** Qué se está cargando, para el error: «los movimientos» → «No se pudo cargar los movimientos». */
  que: string;
  /** Esqueleto con la forma del contenido (por defecto una barra). */
  esqueleto?: ReactNode;
  /** Solo se llama con datos reales (status==='success' y no vacío). */
  children: (data: T) => ReactNode;
}

const vacioPorDefecto = (d: unknown) => d == null || (Array.isArray(d) && d.length === 0);

export function EsqueletoDinero({ className }: { className?: string }) {
  return <Skeleton data-testid="money-esqueleto" aria-hidden className={className ?? 'h-10 w-full'} />;
}

export function ErrorDinero({ que, onReintentar, reintentando }: { que: string; onReintentar: () => void; reintentando?: boolean }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
      <p>
        No se pudo cargar {que}. Esto no significa que no haya datos.
      </p>
      <Button type="button" variant="outline" className="h-touch min-w-touch" disabled={reintentando} onClick={onReintentar}>
        Reintentar
      </Button>
    </div>
  );
}

export function BarraActualizando() {
  return (
    <div role="status" aria-label="Actualizando" className="h-0.5 w-full overflow-hidden rounded bg-muted">
      <div className="h-full w-1/3 animate-pulse bg-primary" />
    </div>
  );
}

export function MoneyState<T>({ query, isEmpty = vacioPorDefecto, vacio, que, esqueleto, children }: MoneyStateProps<T>) {
  if (query.status === 'pending') return <>{esqueleto ?? <EsqueletoDinero />}</>;
  if (query.status === 'error') {
    return <ErrorDinero que={que} reintentando={query.isFetching} onReintentar={() => void query.refetch()} />;
  }
  const data = query.data;
  if (data === undefined || isEmpty(data as T)) return <div className="text-sm text-muted-foreground">{vacio}</div>;
  return (
    <>
      {query.isFetching && <BarraActualizando />}
      {children(data as T)}
    </>
  );
}

type Datas<T extends readonly unknown[]> = { [K in keyof T]: T[K] };
export interface MoneyStatesProps<T extends readonly unknown[]> {
  queries: { [K in keyof T]: { query: QueryLike<T[K]>; que: string } };
  esqueleto?: ReactNode;
  /** Solo se llama cuando TODAS las consultas tienen datos. */
  children: (datas: Datas<T>) => ReactNode;
}

/** Para tarjetas que dependen de varias consultas: error si cualquiera falla, diciendo cuál. */
export function MoneyStates<T extends readonly unknown[]>({ queries, esqueleto, children }: MoneyStatesProps<T>) {
  const lista = queries as readonly { query: QueryLike<unknown>; que: string }[];
  const falladas = lista.filter((q) => q.query.status === 'error');
  if (falladas.length > 0) {
    return (
      <ErrorDinero
        que={falladas.map((q) => q.que).join(' y ')}
        reintentando={falladas.some((q) => q.query.isFetching)}
        onReintentar={() => falladas.forEach((q) => void q.query.refetch())}
      />
    );
  }
  if (lista.some((q) => q.query.status === 'pending' || q.query.data === undefined)) return <>{esqueleto ?? <EsqueletoDinero />}</>;
  return (
    <>
      {lista.some((q) => q.query.isFetching) && <BarraActualizando />}
      {children(lista.map((q) => q.query.data) as unknown as Datas<T>)}
    </>
  );
}
