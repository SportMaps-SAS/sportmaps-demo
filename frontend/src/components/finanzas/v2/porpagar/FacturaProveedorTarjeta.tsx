/** Tarjeta de una factura de proveedor (móvil) y sus acciones (también usadas en la fila de escritorio). */
import { Ban, DollarSign, Pencil } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/utils';
import { estadoDe, fechaCorta, saldoDe, sePuedePagar, sinPagos, textoVencimiento, type EstadoFactura, type FacturaProveedor } from './porPagarModel';

export function EstadoFacturaBadge({ factura, hoy }: { factura: FacturaProveedor; hoy: string }) {
  const e: EstadoFactura = estadoDe(factura, hoy);
  switch (e) {
    case 'anulada': return <Badge variant="outline" title={factura.void_reason ?? undefined}>Anulada</Badge>;
    case 'pagada': return <Badge className="bg-emerald-500 text-white">Pagada</Badge>;
    case 'vencida': return <Badge variant="destructive">Vencida</Badge>;
    case 'abonada': return <Badge className="bg-amber-500 text-white">Abonada</Badge>;
    default: return <Badge variant="secondary">Abierta</Badge>;
  }
}

export interface AccionesFacturaProps {
  factura: FacturaProveedor;
  /** Contador = solo lectura: los botones de escritura se OCULTAN. */
  canManage: boolean;
  onPagar: (f: FacturaProveedor) => void;
  onEditar: (f: FacturaProveedor) => void;
  onAnular: (f: FacturaProveedor) => void;
}

export function AccionesFactura({ factura, canManage, onPagar, onEditar, onAnular }: AccionesFacturaProps) {
  if (!canManage) return null;
  const pagar = sePuedePagar(factura);
  // Con pagos no se edita ni se anula: primero se anulan los pagos desde Movimientos (eso devuelve el saldo).
  const directa = sinPagos(factura);
  if (!pagar && !directa) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {pagar && (
        <Button type="button" variant="outline" className="h-touch min-w-touch" onClick={() => onPagar(factura)}>
          <DollarSign className="mr-1 h-4 w-4" aria-hidden /> {Number(factura.amount_paid) > 0 ? 'Abonar' : 'Pagar'}
        </Button>
      )}
      {directa && (
        <>
          <Button type="button" variant="ghost" className="h-touch min-w-touch" aria-label="Editar factura" onClick={() => onEditar(factura)}>
            <Pencil className="h-4 w-4" aria-hidden />
          </Button>
          <Button type="button" variant="ghost" className="h-touch min-w-touch text-muted-foreground hover:text-destructive" aria-label="Anular factura" onClick={() => onAnular(factura)}>
            <Ban className="h-4 w-4" aria-hidden />
          </Button>
        </>
      )}
    </div>
  );
}

export interface FacturaProveedorTarjetaProps extends Omit<AccionesFacturaProps, 'factura'> {
  factura: FacturaProveedor;
  hoy: string;
}

export function FacturaProveedorTarjeta({ factura, hoy, ...acciones }: FacturaProveedorTarjetaProps) {
  const saldo = saldoDe(factura);
  const cuando = textoVencimiento(factura, hoy);
  return (
    <div className="flex flex-col gap-2" data-testid="factura-tarjeta">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{factura.suppliers?.name ?? '—'}</p>
          <p className="text-xs text-muted-foreground">
            {factura.invoice_no ? `Factura ${factura.invoice_no} · ` : ''}vence {fechaCorta(factura.due_date)}
          </p>
        </div>
        <EstadoFacturaBadge factura={factura} hoy={hoy} />
      </div>
      <div className="flex items-end justify-between gap-2">
        <div>
          <p className="text-xs text-muted-foreground">Saldo</p>
          <p className="text-lg font-semibold tabular-nums">{formatCurrency(saldo)}</p>
        </div>
        <div className="text-right text-xs text-muted-foreground">
          <p>de {formatCurrency(Number(factura.amount))}</p>
          {cuando && <p>{cuando}</p>}
        </div>
      </div>
      <AccionesFactura factura={factura} {...acciones} />
    </div>
  );
}
