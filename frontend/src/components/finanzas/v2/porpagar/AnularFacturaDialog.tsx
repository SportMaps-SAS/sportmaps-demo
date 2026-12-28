/** Anular una factura SIN pagos (void_supplier_bill) con motivo ≥ 10 caracteres. La factura no se borra. */
import { useState } from 'react';
import { Ban, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatCurrency } from '@/lib/utils';
import { HojaAccion } from '../HojaAccion';
import { MIN_VOID_REASON, motivoValido, type FacturaProveedor } from './porPagarModel';

export interface AnularFacturaDialogProps {
  factura: FacturaProveedor | null;
  onCerrar: () => void;
  anulando: boolean;
  onAnular: (p: { id: string; motivo: string }, alTerminar: () => void) => void;
}

export function AnularFacturaDialog({ factura, onCerrar, anulando, onAnular }: AnularFacturaDialogProps) {
  const [motivo, setMotivo] = useState('');
  const ok = motivoValido(motivo);
  const cerrar = () => { setMotivo(''); onCerrar(); };
  return (
    <HojaAccion
      abierta={!!factura}
      onAbiertaChange={(a) => { if (!a && !anulando) cerrar(); }}
      titulo="Anular factura"
      descripcion={factura
        ? `${factura.suppliers?.name ?? 'Proveedor'} · ${factura.invoice_no || 'sin número'} · ${formatCurrency(Number(factura.amount))}. La factura no se borra: queda anulada, con su motivo.`
        : undefined}
      pie={
        <>
          <Button type="button" variant="outline" className="h-touch" onClick={cerrar} disabled={anulando}>Cancelar</Button>
          <Button
            type="button" variant="destructive" className="h-touch" disabled={anulando || !ok}
            onClick={() => factura && onAnular({ id: factura.id, motivo }, cerrar)}
          >
            {anulando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Ban className="mr-2 h-4 w-4" aria-hidden />} Anular factura
          </Button>
        </>
      }
    >
      <div className="grid gap-2 py-2">
        <Label htmlFor="bill-void-reason">Motivo <span className="text-destructive">*</span></Label>
        <Textarea id="bill-void-reason" rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. El proveedor anuló la factura y emitió otra" />
        <p className={`text-xs ${ok ? 'text-muted-foreground' : 'text-destructive'}`}>
          Mínimo {MIN_VOID_REASON} caracteres ({motivo.trim().length}/{MIN_VOID_REASON}).
        </p>
      </div>
    </HojaAccion>
  );
}
