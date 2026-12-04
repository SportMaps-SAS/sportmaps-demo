/**
 * Pagar o abonar una factura de proveedor (pay_supplier_bill). Mueve dinero: NO lleva Deshacer;
 * la confirmación es el botón con el monto («Pagar $1.250.000»).
 * El padre lo monta con `key={factura.id}` para que el formulario nazca limpio por factura.
 */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { todayColombia } from '@/lib/dateUtils';
import { formatCurrency } from '@/lib/utils';
import { HojaAccion } from '../HojaAccion';
import { METODOS_PAGO, saldoDe, validarPago, type FacturaProveedor, type MetodoPago } from './porPagarModel';

export interface PagarFacturaSheetProps {
  factura: FacturaProveedor | null;
  onCerrar: () => void;
  pagando: boolean;
  onPagar: (p: { id: string; monto: number; fecha: string; metodo: MetodoPago; referencia: string }, alTerminar: () => void) => void;
}

export function PagarFacturaSheet({ factura, onCerrar, pagando, onPagar }: PagarFacturaSheetProps) {
  const hoy = todayColombia();
  const saldo = factura ? saldoDe(factura) : 0;
  const [montoTexto, setMontoTexto] = useState('');
  const [fecha, setFecha] = useState(hoy);
  const [metodo, setMetodo] = useState<MetodoPago>('transfer');
  const [referencia, setReferencia] = useState('');
  const v = validarPago({ montoTexto, saldo, fecha, hoy });
  const parcial = v.ok && v.monto < saldo;
  const verbo = parcial ? 'Abonar' : 'Pagar';

  const enviar = () => {
    if (!factura || !v.ok || pagando) return;
    onPagar({ id: factura.id, monto: v.monto, fecha, metodo, referencia }, onCerrar);
  };

  return (
    <HojaAccion
      abierta={!!factura}
      onAbiertaChange={(a) => { if (!a && !pagando) onCerrar(); }}
      titulo="Registrar pago"
      descripcion={factura ? `${factura.suppliers?.name ?? 'Proveedor'} · saldo ${formatCurrency(saldo)}` : undefined}
      pie={
        <>
          <Button type="button" variant="outline" className="h-touch" onClick={onCerrar} disabled={pagando}>Cancelar</Button>
          <Button type="button" className="h-touch" onClick={enviar} disabled={pagando || !v.ok}>
            {pagando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />} {verbo} {formatCurrency(v.ok ? v.monto : saldo)}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 py-2">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="pf-monto">Monto (vacío = saldo total)</Label>
            <Input id="pf-monto" className="h-11" type="number" inputMode="numeric" min="1" value={montoTexto}
              onChange={(e) => setMontoTexto(e.target.value)} placeholder={String(saldo)} aria-invalid={!!v.errores.monto} />
            {v.errores.monto && <p className="text-xs text-destructive">{v.errores.monto}</p>}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="pf-fecha">Fecha de pago</Label>
            <Input id="pf-fecha" className="h-11" type="date" max={hoy} value={fecha} onChange={(e) => setFecha(e.target.value)} aria-invalid={!!v.errores.fecha} />
            {v.errores.fecha && <p className="text-xs text-destructive">{v.errores.fecha}</p>}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label>Método</Label>
            <Select value={metodo} onValueChange={(m) => setMetodo(m as MetodoPago)}>
              <SelectTrigger className="h-11" aria-label="Método de pago"><SelectValue /></SelectTrigger>
              <SelectContent>{METODOS_PAGO.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="pf-ref">Referencia</Label>
            <Input id="pf-ref" className="h-11" value={referencia} onChange={(e) => setReferencia(e.target.value)} />
          </div>
        </div>
      </div>
    </HojaAccion>
  );
}
