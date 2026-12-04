/**
 * Anular un gasto (void_expense). NO es reversible y NO lleva Deshacer (spec §2.7):
 * pide motivo de al menos 10 caracteres y el botón repite el monto.
 */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatCurrency } from '@/lib/utils';
import { HojaAccion } from '../HojaAccion';
import { MIN_MOTIVO_ANULAR, motivoValido, type MovimientoFila } from './movimientosModel';

export interface AnularGastoDialogProps {
  /** Gasto a anular; null = cerrado. */
  gasto: MovimientoFila | null;
  onCerrar: () => void;
  /** Debe lanzar si falla (la hoja se queda abierta con el motivo escrito). */
  onAnular: (gasto: MovimientoFila, motivo: string) => Promise<void>;
}

export function AnularGastoDialog({ gasto, onCerrar, onAnular }: AnularGastoDialogProps) {
  // La clave por gasto reinicia el motivo al abrir otro.
  return gasto ? <Contenido key={gasto.id} gasto={gasto} onCerrar={onCerrar} onAnular={onAnular} /> : null;
}

function Contenido({ gasto, onCerrar, onAnular }: { gasto: MovimientoFila; onCerrar: () => void; onAnular: AnularGastoDialogProps['onAnular'] }) {
  const [motivo, setMotivo] = useState('');
  const [anulando, setAnulando] = useState(false);
  const monto = formatCurrency(Number(gasto.amount));
  const largo = motivo.trim().length;
  const valido = motivoValido(motivo);

  const confirmar = async () => {
    if (anulando || !valido) return; // guard de doble clic
    setAnulando(true);
    try {
      await onAnular(gasto, motivo.trim());
      onCerrar();
    } catch {
      // el aviso de error lo da quien llama; la hoja queda abierta con el motivo
    } finally {
      setAnulando(false);
    }
  };

  return (
    <HojaAccion
      abierta
      onAbiertaChange={(v) => { if (!v && !anulando) onCerrar(); }}
      titulo="Anular gasto"
      descripcion={
        <>
          {gasto.concept} · {monto}. El gasto no se borra: sale de Movimientos y queda registrado quién lo anuló y por qué.
          Esta acción no se puede deshacer; para recuperarlo tendrías que registrarlo otra vez. Si es un pago a un proveedor,
          el saldo de esa factura vuelve a quedar pendiente; si es una nómina, se anula la liquidación del mes completa.
        </>
      }
      pie={
        <>
          <Button type="button" variant="outline" className="h-touch" onClick={onCerrar} disabled={anulando}>
            Volver
          </Button>
          <Button type="button" variant="destructive" className="h-touch" onClick={() => void confirmar()} disabled={anulando || !valido}>
            {anulando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
            Anular gasto de {monto}
          </Button>
        </>
      }
    >
      <div className="grid gap-2 py-2">
        <Label htmlFor="anular-motivo">Motivo <span className="text-destructive">*</span></Label>
        <Textarea
          id="anular-motivo"
          rows={3}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          placeholder="Ej. Se registró dos veces el arriendo de octubre"
        />
        <p className={`text-xs ${valido ? 'text-muted-foreground' : 'text-destructive'}`}>
          Mínimo {MIN_MOTIVO_ANULAR} caracteres ({largo}/{MIN_MOTIVO_ANULAR}).
        </p>
      </div>
    </HojaAccion>
  );
}
