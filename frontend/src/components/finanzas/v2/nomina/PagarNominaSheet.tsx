/**
 * Pagar una liquidación (post_payroll_run). NO es reversible desde esta pantalla: sin Deshacer,
 * con confirmación explícita (monto en el botón) y selector de fecha. El padre lo monta con
 * `key={run.id}` para que la fecha nazca en «hoy» (Bogotá) por liquidación.
 */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { todayColombia } from '@/lib/dateUtils';
import { formatCurrency } from '@/lib/utils';
import { HojaAccion } from '../HojaAccion';
import { costoCaja, nombrePeriodo, validarFechaPagoNomina, type Liquidacion } from './nominaModel';

export interface PagarNominaSheetProps {
  run: Liquidacion | null;
  onCerrar: () => void;
  pagando: boolean;
  onPagar: (p: { runId: string; fecha: string }, alTerminar: () => void) => void;
}

export function PagarNominaSheet({ run, onCerrar, pagando, onPagar }: PagarNominaSheetProps) {
  const [fecha, setFecha] = useState(todayColombia());
  const error = validarFechaPagoNomina(fecha);
  const monto = run ? costoCaja(run) : 0;

  return (
    <HojaAccion
      abierta={!!run}
      onAbiertaChange={(a) => { if (!a && !pagando) onCerrar(); }}
      titulo={run ? `¿Pagar la nómina de ${nombrePeriodo(run)}?` : 'Pagar nómina'}
      descripcion={`Se registra un gasto de ${formatCurrency(monto)} en Movimientos y el período queda cerrado. Este pago no se puede deshacer desde aquí: revisa el monto y la fecha antes de confirmar.`}
      pie={
        <>
          <Button type="button" variant="outline" className="h-touch" onClick={onCerrar} disabled={pagando}>Cancelar</Button>
          <Button type="button" className="h-touch" disabled={pagando || !!error}
            onClick={() => run && !error && !pagando && onPagar({ runId: run.id, fecha }, onCerrar)}>
            {pagando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />} Pagar {formatCurrency(monto)}
          </Button>
        </>
      }
    >
      <div className="grid gap-1.5 py-2">
        <Label htmlFor="nomina-fecha-pago">Fecha de pago</Label>
        <Input id="nomina-fecha-pago" className="h-11" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} aria-invalid={!!error} />
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
    </HojaAccion>
  );
}
