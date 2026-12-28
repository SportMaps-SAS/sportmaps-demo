/**
 * AdjuntarSoporteDialog — «Adjuntar soporte» a un pago ya registrado.
 *
 * Para un pago pagado por transferencia que quedó con «N/A» en Soporte. Sube el archivo y lo liga al
 * pago; no cambia el valor, la fecha, el método ni el estado. El BFF lee el archivo guardado y la base
 * (RPC adjuntar_soporte_a_pago) decide: su mensaje se muestra aquí. Solo se monta para la administración.
 * Si el pago figura en efectivo, explica que primero se corrige el método.
 */
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AlertTriangle, Loader2, Paperclip } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { FileUpload } from '@/components/common/FileUpload';
import { adjuntarSoporte, NOTA_MAX, type ElegibilidadSoporte } from '@/lib/payments/adjuntarSoporte';

export interface PagoParaAdjuntar {
  id: string;
  concept?: string | null;
  persona?: string | null;
  /** Lo pagado en el cobro: contra esto se compara la lectura del soporte. */
  pagado?: number | null;
  elegibilidad: ElegibilidadSoporte;
}

interface Props {
  pago: PagoParaAdjuntar | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schoolId?: string | null;
  onSuccess?: () => void;
}

export function AdjuntarSoporteDialog({ pago, open, onOpenChange, schoolId, onSuccess }: Props) {
  const { toast } = useToast();
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [nota, setNota] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadKey, setUploadKey] = useState(0);

  useEffect(() => {
    if (open) {
      setReceiptUrl(null);
      setNota('');
      setError(null);
      setEnviando(false);
      setUploadKey((k) => k + 1);
    }
  }, [open, pago?.id]);

  if (!pago) return null;
  const cambiaMetodo = pago.elegibilidad.estado === 'cambia_metodo';
  const puede = pago.elegibilidad.estado === 'listo' && !!receiptUrl && !enviando;

  const confirmar = async () => {
    if (!puede || !receiptUrl) return;
    setEnviando(true);
    setError(null);
    const r = await adjuntarSoporte({ paymentId: pago.id, receiptUrl, nota });
    setEnviando(false);
    if (r.ok === false) {
      setError(r.message);
      return;
    }
    toast({
      title: 'Soporte adjuntado',
      description: r.aviso ?? 'Ya quedó guardado en el pago. No cambió el valor ni la fecha.',
    });
    onOpenChange(false);
    onSuccess?.();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!enviando) onOpenChange(o); }}>
      <DialogContent className="w-[95vw] max-w-md max-h-[90vh] overflow-y-auto" data-testid="adjuntar-soporte-dialog">
        <DialogHeader>
          <DialogTitle>Adjuntar soporte</DialogTitle>
          <DialogDescription>
            {pago.persona ? `${pago.persona} · ` : ''}{pago.concept ?? 'Pago registrado'}
          </DialogDescription>
        </DialogHeader>

        {cambiaMetodo ? (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800" data-testid="adjuntar-soporte-efectivo">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Este pago figura en <strong>efectivo</strong>. Si fue una transferencia, primero usa{' '}
              <strong>«Corregir método»</strong> para pasarlo a transferencia y luego adjunta el soporte.
            </span>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm">
              Sube el soporte de la transferencia. <strong>No cambia el valor, la fecha ni el estado</strong> del pago;
              solo queda guardado para consultarlo. Queda registrado quién lo adjuntó.
            </p>

            {!receiptUrl ? (
              <FileUpload
                key={uploadKey}
                bucket="payment-receipts"
                accept="image/*,application/pdf"
                validateReceipt
                // El soporte llegó días después (WhatsApp, correo): no se valida la fecha.
                dateMode="any"
                // La administración ya vio la plata: un rojo se le muestra pero no le bloquea.
                blockOnRedVerdict={false}
                schoolId={schoolId || undefined}
                expectedAmount={pago.pagado && pago.pagado > 0 ? Math.round(pago.pagado) : undefined}
                paymentId={pago.id}
                onUploadComplete={(url) => setReceiptUrl(url)}
              />
            ) : (
              <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/40 p-2 text-sm" data-testid="adjuntar-soporte-listo">
                <span className="flex items-center gap-1.5 min-w-0"><Paperclip className="h-4 w-4 shrink-0" /> Archivo listo para adjuntar</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => { setReceiptUrl(null); setUploadKey((k) => k + 1); }} disabled={enviando}>
                  Cambiar
                </Button>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="nota-adjuntar-soporte">Nota (opcional)</Label>
              <Textarea
                id="nota-adjuntar-soporte"
                value={nota}
                onChange={(e) => setNota(e.target.value.slice(0, NOTA_MAX))}
                placeholder="Ej: el comprobante llegó por WhatsApp el 9 de noviembre"
                rows={2}
                disabled={enviando}
              />
              <p className="text-[11px] text-muted-foreground text-right">{nota.trim().length}/{NOTA_MAX}</p>
            </div>

            {error && (
              <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800" data-testid="adjuntar-soporte-error">
                {error}
              </div>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={enviando}>
            {cambiaMetodo ? 'Entendido' : 'Cancelar'}
          </Button>
          {!cambiaMetodo && (
            <Button type="button" onClick={() => void confirmar()} disabled={!puede} data-testid="adjuntar-soporte-confirmar">
              {enviando && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Adjuntar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
