/**
 * Pestaña «Presupuesto» de Dinero: presupuesto anual por categoría frente a lo ejecutado.
 * Guardar lleva Deshacer 8 s (spec §2.7). El contador ve todo sin editar (ocultos, no deshabilitados).
 * Si el ejecutado falla se ve el error con Reintentar: jamás un $0 falso.
 */
import { Loader2, Save } from 'lucide-react';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useCanManageFinances } from '@/hooks/useCanManageFinances';
import { formatCurrency, cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { MoneyStates } from '../MoneyState';
import { TablaOTarjetas, type ColumnaDinero } from '../TablaOTarjetas';
import { usePresupuesto } from './usePresupuesto';
import { SIN_CATEGORIA, type FilaCategoria } from './presupuestoModel';

export function PresupuestoTab() {
  const { schoolId } = useSchoolContext();
  const canManage = useCanManageFinances(schoolId);
  const p = usePresupuesto();
  const { year, text, setText, onBlur, invalid } = p.anioInput;

  const campo = (f: FilaCategoria) => {
    if (f.sinCategoria) return <span className="text-sm text-muted-foreground">—</span>;
    // El contador ve el monto, no un campo que la base le iba a rechazar.
    if (!canManage) {
      return (
        <span className="text-sm" data-testid="budget-readonly">
          {f.presupuesto > 0 ? formatCurrency(f.presupuesto) : '—'}
        </span>
      );
    }
    return (
      <Input
        type="number" min="0" step="1000" inputMode="numeric" className="h-touch w-full md:w-40" placeholder="0"
        aria-label={`Presupuesto de ${f.nombre}`}
        value={p.montos[f.id] ?? ''}
        onChange={(e) => p.cambiarMonto(f.id, e.target.value)}
      />
    );
  };

  const avance = (f: FilaCategoria) =>
    f.presupuesto > 0 ? (
      <div className="space-y-1">
        <Progress value={Math.min(f.pct, 100)} className={f.excedido ? '[&>div]:bg-red-500' : ''} />
        <div className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">{f.pct.toFixed(0)}%</span>
          {f.excedido && <Badge variant="destructive" className="text-[10px]">Excedido</Badge>}
        </div>
      </div>
    ) : (
      <span className="text-xs text-muted-foreground">Sin presupuesto</span>
    );

  const columnas: ColumnaDinero<FilaCategoria>[] = [
    { key: 'cat', titulo: 'Categoría', celda: (f) => <span className={cn('font-medium', f.sinCategoria && 'italic')}>{f.nombre}</span> },
    { key: 'ppto', titulo: 'Presupuesto anual', celda: campo },
    { key: 'ejec', titulo: 'Ejecutado', alinear: 'der', celda: (f) => formatCurrency(f.ejecutado) },
    { key: 'avance', titulo: 'Avance', className: 'w-48', celda: avance },
  ];

  return (
    <div className="space-y-4" data-testid="presupuesto-tab">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <p className="text-sm text-muted-foreground">
          {canManage
            ? 'Define el presupuesto por categoría y compáralo con lo ejecutado.'
            : 'Presupuesto por categoría frente a lo ejecutado (solo lectura).'}
        </p>
        <div className="flex items-end gap-2">
          <div className="grid gap-1.5">
            <Label htmlFor="presupuesto-anio" className="text-xs">Año</Label>
            <Input
              id="presupuesto-anio" type="number" min={2000} max={2100} inputMode="numeric" className="h-touch w-28"
              value={text} aria-invalid={invalid}
              onChange={(e) => setText(e.target.value)} onBlur={onBlur}
            />
          </div>
          {canManage && (
            <Button type="button" className="h-touch" onClick={p.guardar} disabled={p.pendiente}>
              {p.pendiente ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Guardar
            </Button>
          )}
        </div>
      </div>

      <MoneyStates
        queries={[
          { query: p.categorias, que: 'las categorías' },
          { query: p.guardado, que: 'el presupuesto' },
          { query: p.ejecutado, que: 'lo ejecutado' },
        ]}
        esqueleto={<div className="h-40 animate-pulse rounded-xl bg-muted" data-testid="presupuesto-cargando" />}
      >
        {() => (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Kpi titulo="Presupuestado" valor={formatCurrency(p.totales.presupuestado)} />
              <Kpi titulo="Ejecutado" valor={p.totales.ejecutado === null ? '—' : formatCurrency(p.totales.ejecutado)} />
              <Kpi
                titulo="Disponible"
                valor={p.totales.disponible === null ? '—' : formatCurrency(p.totales.disponible)}
                tono={p.totales.disponible === null || p.totales.disponible >= 0 ? 'ok' : 'mal'}
              />
            </div>
            {p.filas && p.filas.length > 0 ? (
              <TablaOTarjetas
                etiqueta={`Presupuesto ${year} por categoría`}
                filas={p.filas}
                clave={(f) => f.id}
                columnas={columnas}
                tarjeta={(f) => (
                  <div className="space-y-2" data-fila={f.id === SIN_CATEGORIA ? 'sin-categoria' : f.id}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={cn('font-medium', f.sinCategoria && 'italic')}>{f.nombre}</span>
                      <span className="text-sm tabular-nums">{formatCurrency(f.ejecutado)}</span>
                    </div>
                    <div>{campo(f)}</div>
                    {avance(f)}
                  </div>
                )}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Aún no hay categorías de gasto para presupuestar.</p>
            )}
          </div>
        )}
      </MoneyStates>
    </div>
  );
}

function Kpi({ titulo, valor, tono }: { titulo: string; valor: string; tono?: 'ok' | 'mal' }) {
  return (
    <section className="rounded-xl border bg-card p-4" aria-label={titulo}>
      <h3 className="text-sm font-medium text-muted-foreground">{titulo}</h3>
      <p className={cn('mt-1 text-2xl font-semibold tabular-nums', tono === 'ok' && 'text-emerald-600', tono === 'mal' && 'text-red-600')}>{valor}</p>
    </section>
  );
}

export default PresupuestoTab;
