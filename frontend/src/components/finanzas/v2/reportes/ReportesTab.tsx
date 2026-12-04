/**
 * Pestaña «Reportes» de Dinero: Resultado del año (base caja), gráfico mensual, ingresos por concepto,
 * gastos por categoría y exportar CSV. Solo lectura. Error o carga nunca se muestran como $0.
 */
import { Download } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatCurrency, cn } from '@/lib/utils';
import { downloadCsv, STORE_SALES_LABEL } from '@/lib/accounting/csv';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MoneyStates } from '../MoneyState';
import { TablaOTarjetas, type ColumnaDinero } from '../TablaOTarjetas';
import { useReportes } from './useReportes';
import {
  filasCsv, hayParaExportar, nombreArchivoCsv, porcentajeDelTotal,
  type FilaNombreValor, type MesReporte, type Reporte,
} from './reportesModel';

interface FilaMes extends MesReporte {
  esTotal?: boolean;
}

export function ReportesTab() {
  const { anioInput, pnl, tienda, categorias, reporte } = useReportes();
  const { year, text, setText, onBlur, invalid } = anioInput;

  const exportar = () => {
    if (reporte) downloadCsv(nombreArchivoCsv(year), filasCsv(reporte, year));
  };

  return (
    <div className="space-y-4" data-testid="reportes-tab">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <p className="text-sm text-muted-foreground">
          Resultado del año en base caja: cada ingreso cuenta en el mes en que se cobró y cada gasto en el mes en que se pagó.
        </p>
        <div className="flex items-end gap-2">
          <div className="grid gap-1.5">
            <Label htmlFor="reportes-anio" className="text-xs">Año</Label>
            <Input
              id="reportes-anio" type="number" min={2000} max={2100} inputMode="numeric" className="h-touch w-28"
              value={text} aria-invalid={invalid}
              onChange={(e) => setText(e.target.value)} onBlur={onBlur}
            />
          </div>
          <Button type="button" variant="outline" className="h-touch" onClick={exportar} disabled={!reporte || !hayParaExportar(reporte)}>
            <Download className="mr-2 h-4 w-4" /> Exportar CSV
          </Button>
        </div>
      </div>

      <MoneyStates
        queries={[
          { query: pnl, que: 'el resultado del año' },
          { query: tienda, que: 'las ventas de la tienda' },
          { query: categorias, que: 'las categorías' },
        ]}
        esqueleto={<div className="h-48 animate-pulse rounded-xl bg-muted" data-testid="reportes-cargando" />}
      >
        {() => (reporte ? <Contenido reporte={reporte} year={year} /> : null)}
      </MoneyStates>
    </div>
  );
}

function Contenido({ reporte, year }: { reporte: Reporte; year: number }) {
  const conTienda = reporte.tienda !== null;

  const filasMes: FilaMes[] = [
    ...reporte.mensual,
    { month: 'Total', ingresos: reporte.ingresos, gastos: reporte.gastos, cobros: reporte.tienda?.cobros ?? reporte.ingresos, tienda: reporte.tienda?.tienda ?? 0 /* palabras-lint: ok · la columna Tienda solo se pinta si conTienda (tienda !== null) */, esTotal: true },
  ];
  const resultadoDe = (f: FilaMes) => f.ingresos - f.gastos;

  const columnasMes: ColumnaDinero<FilaMes>[] = [
    { key: 'mes', titulo: 'Mes', celda: (f) => <span className={cn(f.esTotal && 'font-semibold')}>{f.month}</span> },
    ...(conTienda
      ? [
        { key: 'cobros', titulo: 'Cobros de la escuela', alinear: 'der' as const, celda: (f: FilaMes) => formatCurrency(f.cobros) },
        { key: 'tienda', titulo: STORE_SALES_LABEL, alinear: 'der' as const, celda: (f: FilaMes) => formatCurrency(f.tienda) },
      ]
      : []),
    { key: 'ingresos', titulo: 'Ingresos', alinear: 'der', celda: (f) => formatCurrency(f.ingresos) },
    { key: 'gastos', titulo: 'Gastos', alinear: 'der', celda: (f) => formatCurrency(f.gastos) },
    {
      key: 'resultado', titulo: 'Resultado', alinear: 'der',
      celda: (f) => <span className={cn('font-medium', resultadoDe(f) < 0 && 'text-red-600 dark:text-red-400')}>{formatCurrency(resultadoDe(f))}</span>,
    },
  ];

  const columnasNombre = (titulo: string, conPct: boolean): ColumnaDinero<FilaNombreValor>[] => [
    { key: 'n', titulo, celda: (f) => <span className="font-medium">{f.name}</span> },
    { key: 'v', titulo: 'Monto', alinear: 'der', celda: (f) => formatCurrency(f.value) },
    ...(conPct
      ? [{ key: 'p', titulo: '% del total', alinear: 'der' as const, celda: (f: FilaNombreValor) => porcentajeDelTotal(f.value, reporte.gastos) ?? '—' }]
      : []),
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Tarjeta titulo={`Ingresos ${year}`} valor={formatCurrency(reporte.ingresos)} tono="ok" testid="pnl-income-total">
          {reporte.tienda && (
            <p className="text-xs text-muted-foreground" data-testid="pnl-income-breakdown">
              Cobros de la escuela {formatCurrency(reporte.tienda.cobros)} · Tienda {formatCurrency(reporte.tienda.tienda)}
            </p>
          )}
        </Tarjeta>
        <Tarjeta titulo={`Gastos ${year}`} valor={formatCurrency(reporte.gastos)} tono="mal" />
        <Tarjeta titulo="Resultado del año" valor={formatCurrency(reporte.resultado)} tono={reporte.resultado >= 0 ? 'ok' : 'mal'} />
      </div>

      {reporte.sinFechaN > 0 && (
        <div role="status" className="rounded-lg border bg-muted/40 p-3 text-sm" data-testid="pnl-sin-fecha">
          <p className="font-medium">
            {reporte.sinFechaN} {reporte.sinFechaN === 1 ? 'movimiento sin fecha' : 'movimientos sin fecha'}
          </p>
          <p className="text-muted-foreground">
            Suman {formatCurrency(reporte.sinFechaMonto)} y no se incluyen en ningún mes ni en el total del año hasta que se les asigne una fecha.
          </p>
        </div>
      )}

      <section className="rounded-xl border bg-card p-4" aria-label="Resultado mensual">
        <h3 className="font-semibold">Resultado mensual</h3>
        <p className="mb-2 text-sm text-muted-foreground">Ingresos y gastos por mes</p>
        <div className="h-64 md:h-80">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={reporte.mensual}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="month" fontSize={12} />
              <YAxis fontSize={11} width={40} tickFormatter={(v: number) => `${(v / 1000).toFixed(0)}k`} />
              <Tooltip formatter={(v: number) => formatCurrency(v)} />
              <Legend />
              {conTienda ? (
                <>
                  <Bar dataKey="cobros" name="Cobros de la escuela" stackId="ing" fill="#22c55e" />
                  <Bar dataKey="tienda" name={STORE_SALES_LABEL} stackId="ing" fill="#0ea5e9" />
                </>
              ) : (
                <Bar dataKey="ingresos" name="Ingresos" fill="#22c55e" />
              )}
              <Bar dataKey="gastos" name="Gastos" fill="#ef4444" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="rounded-xl border bg-card p-4" aria-label="Resultado por mes" data-testid="pnl-monthly-table">
        <h3 className="font-semibold">Resultado por mes</h3>
        <p className="mb-2 text-sm text-muted-foreground">
          Ingresos por origen: cobros de la escuela y, si hay tienda, ventas de la tienda (neto de reembolsos).
        </p>
        <TablaOTarjetas
          etiqueta={`Resultado por mes ${year}`}
          filas={filasMes}
          clave={(f) => f.month}
          columnas={columnasMes}
          tarjeta={(f) => (
            <div className="space-y-1">
              <div className="flex items-baseline justify-between">
                <span className={cn('font-medium', f.esTotal && 'font-semibold')}>{f.month}</span>
                <span className={cn('tabular-nums font-medium', resultadoDe(f) < 0 && 'text-red-600 dark:text-red-400')}>{formatCurrency(resultadoDe(f))}</span>
              </div>
              <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
                <span>Ingresos {formatCurrency(f.ingresos)}</span>
                <span>Gastos {formatCurrency(f.gastos)}</span>
              </div>
              {conTienda && (
                <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
                  <span>Cobros {formatCurrency(f.cobros)}</span>
                  <span>Tienda {formatCurrency(f.tienda)}</span>
                </div>
              )}
            </div>
          )}
        />
      </section>

      <section className="rounded-xl border bg-card p-4" aria-label="Ingresos por concepto">
        <h3 className="font-semibold">Ingresos por concepto</h3>
        <p className="mb-2 text-sm text-muted-foreground">Cobros de la escuela por tipo de concepto (sin tienda).</p>
        {reporte.porConcepto.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Sin cobros en {year}.</p>
        ) : (
          <TablaOTarjetas
            etiqueta={`Ingresos por concepto ${year}`}
            filas={reporte.porConcepto}
            clave={(f) => f.name}
            columnas={columnasNombre('Concepto', false)}
            tarjeta={(f) => (
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium">{f.name}</span>
                <span className="tabular-nums">{formatCurrency(f.value)}</span>
              </div>
            )}
          />
        )}
      </section>

      <section className="rounded-xl border bg-card p-4" aria-label="Gastos por categoría">
        <h3 className="mb-2 font-semibold">Gastos por categoría</h3>
        {reporte.porCategoria.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Sin gastos en {year}.</p>
        ) : (
          <TablaOTarjetas
            etiqueta={`Gastos por categoría ${year}`}
            filas={reporte.porCategoria}
            clave={(f) => f.name}
            columnas={columnasNombre('Categoría', true)}
            tarjeta={(f) => (
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium">{f.name}</span>
                <span className="text-right tabular-nums">
                  {formatCurrency(f.value)}
                  <span className="ml-2 text-xs text-muted-foreground">{porcentajeDelTotal(f.value, reporte.gastos) ?? '—'}</span>
                </span>
              </div>
            )}
          />
        )}
      </section>
    </div>
  );
}

function Tarjeta({ titulo, valor, tono, testid, children }: { titulo: string; valor: string; tono: 'ok' | 'mal'; testid?: string; children?: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-4" aria-label={titulo}>
      <h3 className="text-sm font-medium text-muted-foreground">{titulo}</h3>
      <p data-testid={testid} className={cn('mt-1 text-2xl font-semibold tabular-nums', tono === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400')}>{valor}</p>
      {children}
    </section>
  );
}

export default ReportesTab;
