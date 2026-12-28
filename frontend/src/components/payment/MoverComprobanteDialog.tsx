/**
 * MoverComprobanteDialog — «Este comprobante es de otro cobro».
 *
 * Lista los cobros abiertos de la familia del teléfono (todas sus cuentas y
 * fichas: mamá, hija sin cuenta, atleta adulta…) y permite buscar por
 * deportista o acudiente. Lo elegido queda POR APROBAR (no se aprueba nada
 * aquí) y el cobro de origen vuelve a como estaba antes del comprobante.
 * Ver lib/payments/moverComprobante.ts y la migración 20261127130509.
 */
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AlertTriangle, ArrowRightLeft, Loader2, Search, Users } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import {
  cargarCandidatosConEstado, moverComprobante, resumenSeleccion, MENSAJE_MOVER_NO_DISPONIBLE,
  type CandidatosComprobante,
} from '@/lib/payments/moverComprobante';

export interface ComprobanteOrigen {
  id: string;
  concept?: string | null;
  persona?: string | null;
  ocr_amount?: number | null;
  receipt_amount_confirmed?: number | null;
}

interface Props {
  origen: ComprobanteOrigen | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  /** Nota ya escrita (p. ej. la de la aclaración): se propone como motivo. */
  notaInicial?: string;
}

export function MoverComprobanteDialog({ origen, open, onOpenChange, onSuccess, notaInicial }: Props) {
  const { toast } = useToast();
  const [datos, setDatos] = useState<CandidatosComprobante | null>(null);
  const [cargando, setCargando] = useState(false);
  const [buscar, setBuscar] = useState('');
  const [elegidos, setElegidos] = useState<string[]>([]);
  const [nota, setNota] = useState('');
  const [monto, setMonto] = useState('');
  const [enviando, setEnviando] = useState(false);
  // La base aún no tiene «mover» (front subido antes que 20261127130509).
  const [noDisponible, setNoDisponible] = useState(false);

  // Valor del comprobante: el que calcula la base (confirmado VIGENTE o lectura,
  // propio o del grupo). El receipt_amount_confirmed de la fila puede ser de un
  // comprobante anterior (N1): no se usa. Si no, la lectura de la fila (al entrar
  // un comprobante la base la limpia).
  // Sin valor, la base exige escribirlo (B1).
  const montoLeido = datos?.monto_comprobante ?? origen?.ocr_amount ?? null;
  const yaAcreditado = datos?.ya_acreditado ?? 0;

  const cargar = async (q?: string) => {
    if (!origen) return;
    setCargando(true);
    const r = await cargarCandidatosConEstado(origen.id, q);
    setNoDisponible(r.estado === 'no_disponible');
    setDatos(r.estado === 'ok' ? r.datos : null);
    setCargando(false);
  };

  useEffect(() => {
    if (!open || !origen) return;
    setElegidos([]);
    setBuscar('');
    setNota(notaInicial ?? '');
    setMonto('');
    setDatos(null);
    setNoDisponible(false);
    void cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, origen?.id]);

  const cobros = datos?.cobros ?? [];
  const montoNum = Number(monto) || 0;
  const montoBase = montoLeido ?? (montoNum > 0 ? montoNum : null);
  const res = resumenSeleccion(cobros, elegidos, montoBase, yaAcreditado);
  const pideMonto = montoLeido == null && datos != null;
  const notaOk = nota.trim().length >= 3;
  const puede = !noDisponible && elegidos.length > 0 && notaOk && !res.excede && (!pideMonto || montoNum > 0) && !enviando;

  const alternar = (id: string) =>
    setElegidos((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const enviar = async () => {
    if (!origen || !puede) return;
    setEnviando(true);
    const r = await moverComprobante({
      origenId: origen.id,
      destinos: elegidos,
      nota,
      montoConfirmado: pideMonto ? montoNum : null,
    });
    setEnviando(false);
    if ('message' in r) {
      toast({ title: 'No se movió el comprobante', description: r.message, variant: 'destructive' });
      return;
    }
    const nombres = cobros.filter((c) => elegidos.includes(c.id))
      .map((c) => `${c.concept ?? 'Cobro'}${c.persona ? ` (${c.persona})` : ''}`).join(', ');
    toast({
      title: 'Comprobante movido',
      description: `Quedó por aprobar en: ${nombres}. «${origen.concept ?? 'El cobro de origen'}» volvió a pendiente.`,
    });
    onOpenChange(false);
    onSuccess?.();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!enviando) onOpenChange(o); }}>
      <DialogContent className="w-[95vw] max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArrowRightLeft className="h-5 w-5 text-blue-600" /> Este comprobante es de otro cobro
          </DialogTitle>
          <DialogDescription>
            Hoy está en <strong>{origen?.concept || 'este cobro'}{origen?.persona ? ` — ${origen.persona}` : ''}</strong>
            {montoLeido != null && <> · comprobante de <strong>{formatCurrency(montoLeido)}</strong></>}
            {yaAcreditado > 0 && <> (ya se acreditaron <strong>{formatCurrency(yaAcreditado)}</strong> en otros cobros)</>}.
            Elige a qué cobro(s) corresponde. Quedan <strong>por aprobar</strong>; este cobro vuelve a pendiente.
          </DialogDescription>
        </DialogHeader>

        {datos && datos.reclamos.length > 0 && (
          <div className="rounded-xl border-2 border-red-300 bg-red-50 p-3 space-y-1" data-testid="mover-reclamo">
            <p className="text-xs font-bold uppercase text-red-700 flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4" /> La familia corrigió por WhatsApp
            </p>
            {datos.reclamos.map((r, i) => <p key={i} className="text-sm text-red-900">{r.texto}</p>)}
          </div>
        )}
        {datos && (datos.cuentas > 1 || datos.varias_identidades) && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 flex items-center gap-1.5" data-testid="mover-cuentas">
            <Users className="h-4 w-4 shrink-0" />
            Este teléfono tiene {datos.cuentas > 1 ? `${datos.cuentas} cuentas` : 'más de una identidad'}
            {' '}(acudiente, deportista o ficha sin cuenta): revisa de quién es cada cobro.
          </p>
        )}

        <div className="flex gap-2">
          <Input
            placeholder="Buscar por deportista, acudiente o concepto"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void cargar(buscar); }}
          />
          <Button type="button" variant="outline" onClick={() => void cargar(buscar)} disabled={cargando}>
            {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          </Button>
        </div>

        <div className="rounded-xl border divide-y max-h-72 overflow-y-auto" data-testid="mover-lista">
          {cargando && !datos ? (
            <p className="p-3 text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Cargando cobros…</p>
          ) : noDisponible ? (
            <p className="p-3 text-sm text-amber-800 bg-amber-50" data-testid="mover-no-disponible">{MENSAJE_MOVER_NO_DISPONIBLE}</p>
          ) : !datos ? (
            <p className="p-3 text-sm text-red-700">No se pudieron cargar los cobros. Intenta de nuevo.</p>
          ) : cobros.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">No hay cobros abiertos de esta familia. Busca por nombre (mínimo 3 letras).</p>
          ) : cobros.map((c) => (
            <label key={c.id} className="flex items-center justify-between gap-2 p-2.5 text-sm cursor-pointer hover:bg-slate-50">
              <span className="flex items-center gap-2 min-w-0">
                <input type="checkbox" checked={elegidos.includes(c.id)} onChange={() => alternar(c.id)} aria-label={`${c.concept ?? 'Cobro'} ${c.persona ?? ''}`} />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{c.concept || 'Cobro'}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {c.persona || 'Sin nombre'}{c.acudiente && c.acudiente !== c.persona ? ` · acudiente ${c.acudiente}` : ''}
                    {c.due_date ? ` · vence ${c.due_date}` : ''}{c.de_la_familia ? ' · de la familia' : ''}
                  </span>
                </span>
              </span>
              <span className="font-semibold whitespace-nowrap">{formatCurrency(c.saldo)}</span>
            </label>
          ))}
        </div>

        {elegidos.length > 0 && (
          <div className={`text-sm rounded-lg p-2 border ${res.excede ? 'border-red-300 bg-red-50 text-red-800' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
            Elegidos: <strong>{formatCurrency(res.suma)}</strong>
            {montoBase != null && <> · {yaAcreditado > 0 ? 'quedan del comprobante' : 'comprobante'}: <strong>{formatCurrency(yaAcreditado > 0 ? res.disponible : montoBase)}</strong></>}
            {res.excede && <> · suman más de lo que queda del comprobante: desmarca alguno.</>}
            {!res.excede && montoBase != null && res.falta > 0 && <> · faltan {formatCurrency(res.falta)}: al aprobar quedará como abono.</>}
            {!res.excede && montoBase != null && res.sobra > 0 && <> · sobran {formatCurrency(res.sobra)}: revísalo al aprobar.</>}
          </div>
        )}

        {pideMonto && (
          <div className="space-y-1">
            <Label htmlFor="mover-monto">Valor del comprobante (no se pudo leer: míralo en la foto)</Label>
            <Input id="mover-monto" type="number" min="0" value={monto} onChange={(e) => setMonto(e.target.value)} />
          </div>
        )}

        <div className="space-y-1">
          <Label htmlFor="mover-nota">¿Por qué es de otro cobro? (obligatorio, queda en el historial)</Label>
          <Textarea id="mover-nota" rows={2} value={nota} onChange={(e) => setNota(e.target.value)}
            placeholder="Ej.: no es del torneo, es la mensualidad de noviembre y los uniformes de Sara" />
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={enviando}>Cancelar</Button>
          <Button onClick={() => void enviar()} disabled={!puede} className="bg-blue-600 hover:bg-blue-700">
            {enviando ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ArrowRightLeft className="h-4 w-4 mr-2" />}
            Mover comprobante{elegidos.length > 1 ? ` a ${elegidos.length} cobros` : ''}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
