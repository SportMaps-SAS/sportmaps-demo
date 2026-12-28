/** Fila de Movimientos: contenido de la tarjeta móvil, columnas de la tabla md+ y botones de acción (≥ 44 px). */
import { Ban, Paperclip } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/utils';
import { dayToLocalDate } from '@/lib/dateUtils';
import { incomeCategoryLabel } from '@/lib/accounting/csv';
import type { ColumnaDinero } from '../TablaOTarjetas';
import { sePuedeAnular, type MovimientoFila } from './movimientosModel';

export interface AccionesMovimiento {
  tieneComprobante: (id: string) => boolean;
  /** Solo quien administra las finanzas; sin permiso los botones de escritura no se dibujan. */
  canManage: boolean;
  onVerComprobante: (fila: MovimientoFila) => void;
  onAnular: (fila: MovimientoFila) => void;
}

export const claveMovimiento = (f: MovimientoFila) => `${f.source}-${f.id}`;

/** `movement_date` es `date`: con `new Date()` se parsea en UTC y se vería un día antes. */
export const fechaMovimiento = (f: MovimientoFila) =>
  f.movement_date ? dayToLocalDate(f.movement_date).toLocaleDateString('es-CO') : 'Sin fecha';

const origen = (f: MovimientoFila) => (f.source === 'payment' ? 'Cobro' : 'Gasto');
const categoriaIngreso = (f: MovimientoFila) => (f.source === 'payment' ? incomeCategoryLabel(f.payment_category, f.concept) : null);

function MontoMovimiento({ fila }: { fila: MovimientoFila }) {
  const ingreso = fila.direction === 'income';
  return (
    <span className={`font-bold tabular-nums ${ingreso ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
      {ingreso ? '+' : '−'}{formatCurrency(Number(fila.amount))}
    </span>
  );
}

function TipoMovimiento({ fila }: { fila: MovimientoFila }) {
  return fila.direction === 'income' ? <Badge className="bg-emerald-600 text-white">Ingreso</Badge> : <Badge variant="destructive">Gasto</Badge>;
}

export function AccionesMovimientoFila({ fila, acciones }: { fila: MovimientoFila; acciones: AccionesMovimiento }) {
  const verComprobante = fila.direction === 'expense' && acciones.tieneComprobante(fila.id);
  const anular = acciones.canManage && sePuedeAnular(fila);
  if (!verComprobante && !anular) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {verComprobante && (
        <Button type="button" variant="ghost" className="h-touch min-w-touch gap-1" aria-label={`Ver comprobante de ${fila.concept}`} onClick={() => acciones.onVerComprobante(fila)}>
          <Paperclip className="h-4 w-4" aria-hidden /> Comprobante
        </Button>
      )}
      {anular && (
        <Button type="button" variant="ghost" className="h-touch min-w-touch gap-1 text-muted-foreground hover:text-destructive" aria-label={`Anular gasto ${fila.concept}`} onClick={() => acciones.onAnular(fila)}>
          <Ban className="h-4 w-4" aria-hidden /> Anular
        </Button>
      )}
    </div>
  );
}

/** Tarjeta móvil (bajo md). */
export function MovimientoTarjeta({ fila, acciones }: { fila: MovimientoFila; acciones: AccionesMovimiento }) {
  const cat = categoriaIngreso(fila);
  return (
    <div className="flex flex-col gap-1" data-testid="movimiento-tarjeta">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 break-words font-medium">{fila.concept}</span>
        <MontoMovimiento fila={fila} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <TipoMovimiento fila={fila} />
        <span>{fechaMovimiento(fila)}</span>
        <span>· {origen(fila)}{cat ? ` · ${cat}` : ''}</span>
      </div>
      <AccionesMovimientoFila fila={fila} acciones={acciones} />
    </div>
  );
}

/** Columnas de la tabla (md+). */
export function columnasMovimientos(acciones: AccionesMovimiento): ColumnaDinero<MovimientoFila>[] {
  return [
    { key: 'fecha', titulo: 'Fecha', celda: (f) => <span className="text-sm">{fechaMovimiento(f)}</span> },
    { key: 'tipo', titulo: 'Tipo', celda: (f) => <TipoMovimiento fila={f} /> },
    { key: 'concepto', titulo: 'Concepto', celda: (f) => <span className="font-medium">{f.concept}</span> },
    {
      key: 'origen',
      titulo: 'Origen',
      celda: (f) => {
        const cat = categoriaIngreso(f);
        return (
          <span className="text-xs text-muted-foreground">
            {origen(f)}
            {cat && <span className="block">{cat}</span>}
          </span>
        );
      },
    },
    { key: 'monto', titulo: 'Monto', alinear: 'der', celda: (f) => <MontoMovimiento fila={f} /> },
    { key: 'acciones', titulo: <span className="sr-only">Acciones</span>, celda: (f) => <AccionesMovimientoFila fila={f} acciones={acciones} /> },
  ];
}
