/**
 * CorregirMetodoPagoDialog — «Corregir método de pago».
 *
 * Para un pago YA registrado como pagado en efectivo o transferencia. Cambia al
 * otro método, con motivo obligatorio. No cambia montos, fechas ni saldo a favor.
 * La base (RPC corregir_metodo_pago, migración 20261204201118) decide: bloquea si
 * el pago tiene factura electrónica, sesión de caja o mes cerrado, y su mensaje
 * se muestra aquí tal cual. Solo se monta para la administración de la escuela.
 */
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import {
  corregirMetodoPago, ETIQUETA_METODO, metodoOpuesto, MOTIVO_MAX, validarMotivo,
  type MetodoCorregible,
} from '@/lib/payments/corregirMetodoPago';

export interface PagoACorregir {
  id: string;
  concept?: string | null;
  persona?: string | null;
  metodoActual: MetodoCorregible;
}

interface Props {
  pago: PagoACorregir | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
}

export function CorregirMetodoPagoDialog({ pago, open, onOpenChange, onSuccess }: Props) {
  const { toast } = useToast();
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMotivo('');
      setError(null);
      setEnviando(false);
    }
  }, [open, pago?.id]);

  if (!pago) return null;
  const nuevo = metodoOpuesto(pago.metodoActual);
  const valido = validarMotivo(motivo).ok;

  const confirmar = async () => {
    if (!valido || enviando) return;
    setEnviando(true);
    setError(null);
    const r = await corregirMetodoPago({ paymentId: pago.id, nuevoMetodo: nuevo, motivo });
    setEnviando(false);
    if (r.ok === false) {
      setError(r.message);
      return;
    }
    toast({
      title: 'Método de pago corregido',
      description: `Ahora figura como ${ETIQUETA_METODO[nuevo].toLowerCase()}.`,
    });
    onOpenChange(false);
    onSuccess?.();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!enviando) onOpenChange(o); }}>
      <DialogContent className="w-[95vw] max-w-md max-h-[90vh] overflow-y-auto" data-testid="corregir-metodo-dialog">
        <DialogHeader>
          <DialogTitle>Corregir método de pago</DialogTitle>
          <DialogDescription>
            {pago.persona ? `${pago.persona} · ` : ''}{pago.concept ?? 'Pago registrado'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <p className="text-sm">
            Este pago figura como <strong>{ETIQUETA_METODO[pago.metodoActual].toLowerCase()}</strong>. Pasará a{' '}
            <strong>{ETIQUETA_METODO[nuevo].toLowerCase()}</strong>. No cambia el valor, la fecha ni el saldo a favor.
          </p>

          <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              No se puede corregir si el pago ya tiene <strong>factura electrónica</strong> (se corrige con una nota
              crédito), si pertenece a una <strong>sesión de caja</strong> o si su <strong>mes está cerrado</strong>.
              {pago.metodoActual === 'transfer' && ' Un pago con comprobante adjunto tampoco puede pasar a efectivo.'}
              {' '}Queda registrado quién lo corrigió y por qué.
            </span>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="motivo-corregir-metodo">Motivo (obligatorio)</Label>
            <Textarea
              id="motivo-corregir-metodo"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value.slice(0, MOTIVO_MAX))}
              placeholder="Ej: la familia pagó por transferencia, se marcó en efectivo por error"
              rows={3}
              disabled={enviando}
            />
            <p className="text-[11px] text-muted-foreground text-right">{motivo.trim().length}/{MOTIVO_MAX}</p>
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800" data-testid="corregir-metodo-error">
              {error}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={enviando}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => void confirmar()} disabled={!valido || enviando} data-testid="corregir-metodo-confirmar">
            {enviando && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            Pasar a {ETIQUETA_METODO[nuevo].toLowerCase()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
