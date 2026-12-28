/** Tarjeta KPI enlazable (spec §2.2). Usa MoneyState: error/carga/vacío nunca muestran un monto. */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { MoneyState, type QueryLike } from './MoneyState';

export type TonoMoneyCard = 'neutro' | 'positivo' | 'negativo';

export interface MoneyCardProps<T> {
  titulo: string;
  query: QueryLike<T>;
  /** «los ingresos del mes» para el error. */
  que: string;
  /** El monto ya formateado (ej. formatCOP(data.total)). */
  valor: (data: T) => ReactNode;
  /** Línea pequeña bajo el monto: «cobros de la escuela / tienda». */
  detalle?: (data: T) => ReactNode;
  /** Enlace con sus filtros: `?tab=movimientos&tipo=ingreso&mes=2026-12`. */
  to?: string;
  /** Verde/rojo del Resultado; por defecto neutro. */
  tono?: TonoMoneyCard | ((data: T) => TonoMoneyCard);
  isEmpty?: (data: T) => boolean;
  /** Por defecto «Sin datos todavía». */
  vacio?: ReactNode;
  className?: string;
}

const TONO: Record<TonoMoneyCard, string> = {
  neutro: 'text-foreground',
  positivo: 'text-emerald-600 dark:text-emerald-400',
  negativo: 'text-red-600 dark:text-red-400',
};

export function MoneyCard<T>({ titulo, query, que, valor, detalle, to, tono = 'neutro', isEmpty, vacio, className }: MoneyCardProps<T>) {
  return (
    <section className={cn('rounded-xl border bg-card p-4 text-card-foreground', className)} aria-label={titulo}>
      <h3 className="text-sm font-medium text-muted-foreground">{titulo}</h3>
      <div className="mt-1">
        <MoneyState query={query} que={que} isEmpty={isEmpty} vacio={vacio ?? 'Sin datos todavía'}>
          {(data) => {
            const t = typeof tono === 'function' ? tono(data) : tono;
            const cuerpo = (
              <>
                <p className={cn('text-2xl font-semibold tabular-nums', TONO[t])}>{valor(data)}</p>
                {detalle && <p className="text-xs text-muted-foreground">{detalle(data)}</p>}
              </>
            );
            return to ? (
              <Link to={to} className="-m-1 block min-h-touch rounded-md p-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                {cuerpo}
              </Link>
            ) : (
              <div>{cuerpo}</div>
            );
          }}
        </MoneyState>
      </div>
    </section>
  );
}
