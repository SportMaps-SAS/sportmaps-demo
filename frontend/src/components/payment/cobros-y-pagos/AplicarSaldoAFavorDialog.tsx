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
  formatearPesos, mensajeExito, mensajeExitoHermana, normalizarSaldoInfo, topeDeHermana, validarMontoAplicar,
  type SaldoDisponibleInfo,
} from '@/lib/payments/aplicarSaldoAFavor';
import { aplicarSaldoAFavor, aplicarSaldoDeHermana, leerSaldoDisponible } from '@/lib/payments/aplicarSaldoAFavorApi';

export interface CobroParaSaldo {
  id: string;
  concept: string;
  /** Lo pendiente del cobro sin la mora (tope al usar el saldo de una hermana). */
  pendiente?: number;
}

export interface HermanaConSaldo {
  childId: string;
  nombre: string;
  disponible: number;
}

const PROPIA = 'propia';

interface Props {
  cobro: CobroParaSaldo | null;
  /** Otras hermanas con saldo a favor (de dónde se puede tomar además del saldo propio). */
  hermanas?: HermanaConSaldo[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApplied?: () => void;
}

export function AplicarSaldoAFavorDialog({ cobro, hermanas = [], open, onOpenChange, onApplied }: Props) {
  const { toast } = useToast();
  const [info, setInfo] = useState<SaldoDisponibleInfo | null>(null);
  const [cargando, setCargando] = useState(false);
  const [monto, setMonto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [origen, setOrigen] = useState<string>(PROPIA);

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
      // Sin saldo propio pero con hermanas que sí tienen: se parte de la primera hermana.
      const primera = i.saldoDisponible <= 0 ? hermanas[0] : undefined;
      setOrigen(primera ? primera.childId : PROPIA);
      setMonto(String(primera ? topeDeHermana(primera.disponible, cobro.pendiente) : Math.floor(i.topeAplicable)));
      setCargando(false);
    });
    return () => { vivo = false; };
  }, [open, cobro?.id]);

  if (!cobro) return null;
  const hermanaElegida = origen === PROPIA ? undefined : hermanas.find((h) => h.childId === origen);
  const tope = !info ? 0 : hermanaElegida ? topeDeHermana(hermanaElegida.disponible, cobro.pendiente) : Math.floor(info.topeAplicable);
  const v = validarMontoAplicar(monto, tope);
  const hayOrigenes = !!info && (info.saldoDisponible > 0 || hermanas.length > 0);
  const sinSaldo = !!info && (!info.habilitado || !hayOrigenes || tope <= 0);

  const elegirOrigen = (id: string) => {
    setOrigen(id);
    setError(null);
    const h = id === PROPIA ? undefined : hermanas.find((x) => x.childId === id);
    setMonto(String(h ? topeDeHermana(h.disponible, cobro.pendiente) : Math.floor(info?.topeAplicable ?? 0)));
  };

  const confirmar = async () => {
    if (v.ok === false || enviando) return;
    setEnviando(true);
    setError(null);
    const r = hermanaElegida
      ? await aplicarSaldoDeHermana({ paymentId: cobro.id, childIdOrigen: hermanaElegida.childId, monto: v.monto })
      : await aplicarSaldoAFavor({ paymentId: cobro.id, monto: v.monto });
    setEnviando(false);
    if (r.ok === false) { setError(r.message); return; }
    toast({
      title: 'Saldo a favor aplicado',
      description: hermanaElegida ? mensajeExitoHermana(r.resultado, hermanaElegida.nombre) : mensajeExito(r.resultado),
    });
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
            {hermanas.length > 0 && (
              <div className="space-y-1.5" data-testid="aplicar-saldo-origen">
                <Label htmlFor="origen-saldo">¿De quién es el saldo?</Label>
                <select
                  id="origen-saldo"
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  value={origen}
                  onChange={(e) => elegirOrigen(e.target.value)}
                  disabled={enviando}
                >
                  {info.saldoDisponible > 0 && <option value={PROPIA}>De esta deportista · {formatearPesos(info.saldoDisponible)}</option>}
                  {hermanas.map((h) => (
                    <option key={h.childId} value={h.childId}>Hermana {h.nombre} · {formatearPesos(h.disponible)}</option>
                  ))}
                </select>
              </div>
            )}
            <dl className="grid grid-cols-2 gap-2 rounded-lg border bg-emerald-50 p-3 text-sm dark:bg-emerald-950/30">
              <dt className="text-muted-foreground">Saldo a favor disponible</dt>
              <dd className="text-right font-bold tabular-nums">{formatearPesos(hermanaElegida ? hermanaElegida.disponible : info.saldoDisponible)}</dd>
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
