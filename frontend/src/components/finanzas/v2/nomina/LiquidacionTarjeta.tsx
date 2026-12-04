/** Tarjeta de una liquidación (período) para móvil; el botón «Ver items» abre el detalle. */
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/utils';
import { costoCaja, estaPagada, nombrePeriodo, type Liquidacion } from './nominaModel';

export function EstadoLiquidacionBadge({ run }: { run: Liquidacion }) {
  return estaPagada(run) ? <Badge className="bg-emerald-500 text-white">Pagada</Badge> : <Badge variant="secondary">Borrador</Badge>;
}

export interface LiquidacionTarjetaProps {
  run: Liquidacion;
  seleccionada?: boolean;
  onVer: (r: Liquidacion) => void;
}

export function BotonVerLiquidacion({ run, seleccionada, onVer }: LiquidacionTarjetaProps) {
  return (
    <Button type="button" variant={seleccionada ? 'secondary' : 'outline'} className="h-touch min-w-touch" aria-pressed={!!seleccionada}
      aria-label={`Ver items de ${nombrePeriodo(run)}`} onClick={() => onVer(run)}>
      Ver items
    </Button>
  );
}

export function LiquidacionTarjeta({ run, seleccionada, onVer }: LiquidacionTarjetaProps) {
  return (
    <div className="flex flex-col gap-2" data-testid="liquidacion-tarjeta">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">{nombrePeriodo(run)}</p>
        <EstadoLiquidacionBadge run={run} />
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <div>
          <p className="text-xs text-muted-foreground">Neto</p>
          <p className="font-semibold tabular-nums">{formatCurrency(Number(run.total_net))}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Costo caja</p>
          <p className="font-semibold tabular-nums">{formatCurrency(costoCaja(run))}</p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{run.employee_count} empleados</p>
        <BotonVerLiquidacion run={run} seleccionada={seleccionada} onVer={onVer} />
      </div>
    </div>
  );
}
