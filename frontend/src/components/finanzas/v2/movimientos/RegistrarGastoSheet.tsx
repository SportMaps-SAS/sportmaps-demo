/** Registrar gasto con comprobante opcional: hoja inferior bajo md, diálogo desde md. */
import { useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { formatCurrency } from '@/lib/utils';
import { todayColombia } from '@/lib/dateUtils';
import { HojaAccion } from '../HojaAccion';
import type { Categoria, GastoNuevo, ResultadoGasto } from './useMovimientos';
import { ETIQUETA_METODO, METODOS_PAGO, validarGasto, type MetodoPago } from './movimientosModel';

export interface RegistrarGastoSheetProps {
  abierta: boolean;
  onAbiertaChange: (abierta: boolean) => void;
  categorias: readonly Categoria[];
  /** Debe lanzar si no se pudo crear el gasto (el formulario se conserva). */
  onGuardar: (gasto: GastoNuevo) => Promise<ResultadoGasto>;
}

const CAMPO = 'h-touch w-full rounded-md border border-input bg-background px-3 text-base';
const Error_ = ({ msg }: { msg?: string }) => (msg ? <p className="mt-1 text-xs text-destructive">{msg}</p> : null);

export function RegistrarGastoSheet({ abierta, onAbiertaChange, categorias, onGuardar }: RegistrarGastoSheetProps) {
  const { toast } = useToast();
  const [categoria, setCategoria] = useState('');
  const [concepto, setConcepto] = useState('');
  const [monto, setMonto] = useState('');
  const [fecha, setFecha] = useState(() => todayColombia());
  const [metodo, setMetodo] = useState<MetodoPago>('transfer');
  const [referencia, setReferencia] = useState('');
  const [notas, setNotas] = useState('');
  const [archivo, setArchivo] = useState<File | null>(null);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const enCurso = useRef(false);

  const limpiar = () => {
    setCategoria(''); setConcepto(''); setMonto(''); setFecha(todayColombia());
    setMetodo('transfer'); setReferencia(''); setNotas(''); setArchivo(null); setErrores({});
  };

  const guardar = async () => {
    if (enCurso.current) return; // guard de doble clic
    const errs = validarGasto({ category_id: categoria, concept: concepto, amount: monto, expense_date: fecha });
    setErrores(errs);
    if (Object.keys(errs).length > 0) return;
    enCurso.current = true;
    setGuardando(true);
    const valor = Number(monto);
    try {
      const r = await onGuardar({
        category_id: categoria, concept: concepto.trim(), amount: valor, expense_date: fecha,
        payment_method: metodo, reference: referencia.trim(), notes: notas.trim(), file: archivo,
      });
      if (r.comprobanteFallo) {
        // Aviso aparte: el gasto SÍ quedó registrado, lo que falló es el comprobante.
        toast({
          title: 'Gasto registrado, pero el comprobante falló',
          description: `${r.comprobanteFallo}. Anula el gasto y vuelve a registrarlo con el comprobante, o adjúntalo de otra forma.`,
          variant: 'destructive',
        });
      } else {
        toast({ title: 'Gasto registrado', description: `${concepto.trim()} · ${formatCurrency(valor)}` });
      }
      limpiar();
      onAbiertaChange(false);
    } catch (e) {
      // El formulario NO se limpia: quien escribió no pierde lo que puso.
      toast({ title: 'No se pudo registrar', description: e instanceof Error ? e.message : 'Error desconocido', variant: 'destructive' });
    } finally {
      enCurso.current = false;
      setGuardando(false);
    }
  };

  return (
    <HojaAccion
      abierta={abierta}
      onAbiertaChange={(v) => { if (!guardando) onAbiertaChange(v); }}
      titulo="Registrar gasto"
      descripcion="Queda registrado como gasto pagado en Movimientos."
      pie={
        <>
          <Button type="button" variant="outline" className="h-touch" onClick={() => onAbiertaChange(false)} disabled={guardando}>
            Volver
          </Button>
          <Button type="button" className="h-touch" onClick={() => void guardar()} disabled={guardando}>
            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
            Guardar gasto
          </Button>
        </>
      }
    >
      <form className="grid gap-4 py-2" onSubmit={(e) => { e.preventDefault(); void guardar(); }} noValidate>
        <div className="grid gap-1">
          <Label htmlFor="gasto-categoria">Categoría <span className="text-destructive">*</span></Label>
          <select id="gasto-categoria" className={CAMPO} value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-invalid={!!errores.category_id}>
            <option value="">Elige una categoría</option>
            {categorias.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <Error_ msg={errores.category_id} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="gasto-concepto">Concepto <span className="text-destructive">*</span></Label>
          <Input id="gasto-concepto" className="h-touch text-base" value={concepto} onChange={(e) => setConcepto(e.target.value)} placeholder="Ej. Arriendo julio sede norte" aria-invalid={!!errores.concept} />
          <Error_ msg={errores.concept} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1">
            <Label htmlFor="gasto-monto">Monto (COP) <span className="text-destructive">*</span></Label>
            <Input id="gasto-monto" className="h-touch text-base" type="number" inputMode="numeric" min="1" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="0" aria-invalid={!!errores.amount} />
            <Error_ msg={errores.amount} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="gasto-fecha">Fecha</Label>
            <Input id="gasto-fecha" className="h-touch text-base" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} aria-invalid={!!errores.expense_date} />
            <Error_ msg={errores.expense_date} />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1">
            <Label htmlFor="gasto-metodo">Método de pago</Label>
            <select id="gasto-metodo" className={CAMPO} value={metodo} onChange={(e) => setMetodo(e.target.value as MetodoPago)}>
              {METODOS_PAGO.map((m) => <option key={m} value={m}>{ETIQUETA_METODO[m]}</option>)}
            </select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="gasto-referencia">Referencia (opcional)</Label>
            <Input id="gasto-referencia" className="h-touch text-base" value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="# comprobante" />
          </div>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="gasto-notas">Notas (opcional)</Label>
          <Textarea id="gasto-notas" value={notas} onChange={(e) => setNotas(e.target.value)} rows={2} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="gasto-archivo">Comprobante (opcional)</Label>
          <Input id="gasto-archivo" className="h-touch text-base" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
          {archivo && <span className="text-xs text-muted-foreground">{archivo.name}</span>}
        </div>
      </form>
    </HojaAccion>
  );
}
