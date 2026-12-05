/**
 * «Aplicar saldo a favor» a un cobro que NO es mensualidad (copa, torneo,
 * vacacional, cobro único, clase extra…). Muestra el saldo disponible y el tope
 * aplicable a ESTE cobro, deja elegir el monto (por defecto el tope) y llama a la
 * RPC `aplicar_saldo_a_favor`. La base valida todo; aquí solo se evita lo obvio.
 * Solo se monta para quien gestiona cobros (canManageCharges).
 */
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import {
  formatearPesos, mensajeExito, normalizarSaldoInfo, validarMontoAplicar,
  type SaldoDisponibleInfo,
} from '@/lib/payments/aplicarSaldoAFavor';
import { aplicarSaldoAFavor, leerSaldoDisponible } from '@/lib/payments/aplicarSaldoAFavorApi';

export interface CobroParaSaldo {
  id: string;
  concept: string;
}

interface Props {
  cobro: CobroParaSaldo | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApplied?: () => void;
}

export function AplicarSaldoAFavorDialog({ cobro, open, onOpenChange, onApplied }: Props) {
  const { toast } = useToast();
  const [info, setInfo] = useState<SaldoDisponibleInfo | null>(null);
  const [cargando, setCargando] = useState(false);
  const [monto, setMonto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Una lectura puntual al abrir: trae el tope de ESTE cobro.
  useEffect(() => {
    if (!open || !cobro) return;
    let vivo = true;
    setInfo(null);
    setError(null);
    setEnviando(false);
    setCargando(true);
    leerSaldoDisponible(cobro.id).then((r) => {
      if (!vivo) return;
      const i = r ?? normalizarSaldoInfo(null);
      setInfo(i);
      setMonto(String(Math.floor(i.topeAplicable)));
      setCargando(false);
    });
    return () => { vivo = false; };
  }, [open, cobro?.id]);

  if (!cobro) return null;
  const tope = info ? Math.floor(info.topeAplicable) : 0;
  const v = validarMontoAplicar(monto, tope);
  const sinSaldo = !!info && (!info.habilitado || info.saldoDisponible <= 0 || tope <= 0);

  const confirmar = async () => {
    if (v.ok === false || enviando) return;
    setEnviando(true);
    setError(null);
    const r = await aplicarSaldoAFavor({ paymentId: cobro.id, monto: v.monto });
    setEnviando(false);
    if (r.ok === false) { setError(r.message); return; }
    toast({ title: 'Saldo a favor aplicado', description: mensajeExito(r.resultado) });
    onOpenChange(false);
    onApplied?.();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!enviando) onOpenChange(o); }}>
      <DialogContent className="w-[95vw] max-w-md max-h-[90vh] overflow-y-auto" data-testid="aplicar-saldo-dialog">
        <DialogHeader>
          <DialogTitle>Aplicar saldo a favor</DialogTitle>
          <DialogDescription>{cobro.concept}</DialogDescription>
        </DialogHeader>

        {cargando && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Consultando el saldo…</p>
        )}

        {info && sinSaldo && (
          <p className="text-sm text-muted-foreground" data-testid="aplicar-saldo-sin-saldo">
            {info.habilitado ? 'No hay saldo a favor aplicable a este cobro.' : 'Esta escuela no tiene activa la aplicación manual del saldo a favor.'}
          </p>
        )}

        {info && !sinSaldo && (
          <div className="space-y-3">
            <dl className="grid grid-cols-2 gap-2 rounded-lg border bg-emerald-50 p-3 text-sm dark:bg-emerald-950/30">
              <dt className="text-muted-foreground">Saldo a favor disponible</dt>
              <dd className="text-right font-bold tabular-nums">{formatearPesos(info.saldoDisponible)}</dd>
              <dt className="text-muted-foreground">Se puede aplicar a este cobro</dt>
              <dd className="text-right font-bold tabular-nums" data-testid="aplicar-saldo-tope">{formatearPesos(tope)}</dd>
            </dl>
            <div className="space-y-1.5">
              <Label htmlFor="monto-aplicar-saldo">Monto a aplicar</Label>
              <Input
                id="monto-aplicar-saldo"
                inputMode="numeric"
                value={monto}
                onChange={(e) => setMonto(e.target.value)}
                disabled={enviando}
                aria-invalid={v.ok === false}
              />
              {v.ok === false && <p className="text-xs text-destructive" data-testid="aplicar-saldo-validacion">{v.error}</p>}
              {monto !== String(tope) && (
                <Button type="button" variant="link" size="sm" className="h-6 px-0 text-xs" onClick={() => setMonto(String(tope))}>
                  Usar el máximo ({formatearPesos(tope)})
                </Button>
              )}
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800" data-testid="aplicar-saldo-error">{error}</div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={enviando}>Cancelar</Button>
          <Button type="button" onClick={() => void confirmar()} disabled={cargando || sinSaldo || v.ok === false || enviando} data-testid="aplicar-saldo-confirmar">
            {enviando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {v.ok ? `Aplicar ${formatearPesos(v.monto)}` : 'Aplicar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
