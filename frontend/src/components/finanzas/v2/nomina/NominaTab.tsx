/**
 * Pestaña «Nómina» del hub Dinero (spec finanzas-v2-front §2.7 y §5.1 D).
 * Liquidaciones (calcular, ver items, desprendible, pagar) y empleados (alta, edición, inactivar con Deshacer 8 s).
 * El cálculo y el pago son RPC; los casos dorados no se tocan. Uso en el hub: `<NominaTab />`.
 */
import { useMemo, useState } from 'react';
import { AlertCircle, DollarSign, FileText, Loader2, Pencil, Play, Plus, UserMinus } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { todayColombia } from '@/lib/dateUtils';
import { cn, formatCurrency } from '@/lib/utils';
import { useYearInput } from '@/lib/accounting/year';
import { MoneyState } from '../MoneyState';
import { TablaOTarjetas, type ColumnaDinero } from '../TablaOTarjetas';
import { DESHACER_MS } from '../useDeshacerDinero';
import { BotonVerLiquidacion, EstadoLiquidacionBadge, LiquidacionTarjeta } from './LiquidacionTarjeta';
import { EmpleadoSheet } from './EmpleadoSheet';
import { PagarNominaSheet } from './PagarNominaSheet';
import {
  MESES, avisoConfigAnioSiguiente, contarLiquidaciones, costoCaja, estaPagada, etiquetaContrato, filtrarLiquidaciones, htmlDesprendible,
  htmlDesprendibleEmpleado, nombrePeriodo, type Empleado, type FiltroLiquidaciones, type ItemNomina, type Liquidacion,
} from './nominaModel';
import { useNomina } from './useNomina';

const ETIQUETA_FILTRO: Record<FiltroLiquidaciones, string> = { todas: 'Todas', pagadas: 'Pagadas', borradores: 'Borradores' };

/** Ventana de impresión del desprendible (el HTML ya viene escapado desde nominaModel). */
function imprimir(html: string) {
  const w = window.open('', '_blank');
  if (!w) { toast.error('Permite las ventanas emergentes para imprimir el desprendible.'); return; }
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
}

function BotonDesprendible({ run, item }: { run: Liquidacion; item: ItemNomina }) {
  return (
    <Button type="button" variant="ghost" className="h-touch min-w-touch" aria-label={`Desprendible de ${item.employee_name}`}
      onClick={() => imprimir(htmlDesprendibleEmpleado(run, item))}>
      <FileText className="h-4 w-4" aria-hidden />
    </Button>
  );
}

function ItemTarjeta({ run, item }: { run: Liquidacion; item: ItemNomina }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="truncate font-medium">{item.employee_name}{item.exonerated && <Badge variant="outline" className="ml-2 text-[10px]">exonerada</Badge>}</p>
        <p className="text-xs text-muted-foreground">
          Salario {formatCurrency(Number(item.base_salary))} · Auxilio {formatCurrency(Number(item.transport_aid))}
        </p>
        <p className="text-xs text-red-600">Deducciones −{formatCurrency(Number(item.total_deductions))}</p>
        <p className="mt-1 text-lg font-semibold tabular-nums">Neto {formatCurrency(Number(item.net_pay))}</p>
      </div>
      <BotonDesprendible run={run} item={item} />
    </div>
  );
}

function AccionesEmpleado({ e, onEditar, onInactivar }: { e: Empleado; onEditar: (e: Empleado) => void; onInactivar: (e: Empleado) => void }) {
  return (
    <div className="flex gap-2">
      <Button type="button" variant="ghost" className="h-touch min-w-touch" aria-label={`Editar ${e.full_name}`}
        onClick={() => onEditar(e)}>
        <Pencil className="h-4 w-4" aria-hidden />
      </Button>
      <Button type="button" variant="ghost" className="h-touch min-w-touch text-muted-foreground hover:text-destructive" aria-label={`Inactivar a ${e.full_name}`}
        onClick={() => onInactivar(e)}>
        <UserMinus className="h-4 w-4" aria-hidden />
      </Button>
    </div>
  );
}

export function NominaTab() {
  const [selectedRun, setSelectedRun] = useState<string | null>(null);
  const d = useNomina(selectedRun);
  const { canManage, empleados, liquidaciones, items, configAnios } = d;

  // Hoy en Bogotá, calculado al montar (no al cargar el módulo).
  const hoy = useMemo(() => todayColombia(), []);
  const year = useYearInput(Number(hoy.slice(0, 4)));
  const [mes, setMes] = useState(() => Number(hoy.slice(5, 7)));
  const [filtro, setFiltro] = useState<FiltroLiquidaciones>('todas');
  const [pagarRun, setPagarRun] = useState<Liquidacion | null>(null);
  const [empSheet, setEmpSheet] = useState<{ n: number; empleado: Empleado | null } | null>(null);
  const [aperturas, setAperturas] = useState(0);
  /** Empleados inactivados que esperan sus 8 s de Deshacer: se ocultan de la lista (optimista). */
  const [ocultos, setOcultos] = useState<ReadonlySet<string>>(new Set());

  const aviso = avisoConfigAnioSiguiente(hoy, configAnios.data);
  const runSel = (liquidaciones.data ?? []).find((r) => r.id === selectedRun) ?? null;

  const mostrar = (id: string) => setOcultos((s) => { const n = new Set(s); n.delete(id); return n; });
  const inactivar = (e: Empleado) => {
    setOcultos((s) => new Set(s).add(e.id));
    d.inactivarEmpleado(e.id).then(
      () => toast(`${e.full_name} inactivado. Dejará de entrar en las próximas nóminas.`, {
        duration: DESHACER_MS,
        action: {
          label: 'Deshacer',
          onClick: () => {
            mostrar(e.id);
            d.reactivarEmpleado(e.id).catch(() => { setOcultos((s) => new Set(s).add(e.id)); toast.error(`No se pudo reactivar a ${e.full_name}.`); });
          },
        },
      }),
      () => { mostrar(e.id); toast.error(`No se pudo inactivar a ${e.full_name}.`); },
    );
  };

  const editarEmp = (e: Empleado) => setEmpSheet({ n: aperturas, empleado: e });

  const columnasRuns: ColumnaDinero<Liquidacion>[] = [
    { key: 'p', titulo: 'Período', celda: (r) => <span className="font-medium">{nombrePeriodo(r)}</span> },
    { key: 'n', titulo: 'Empleados', alinear: 'der', celda: (r) => r.employee_count },
    { key: 'neto', titulo: 'Neto', alinear: 'der', celda: (r) => formatCurrency(Number(r.total_net)) },
    { key: 'caja', titulo: 'Costo caja', alinear: 'der', celda: (r) => formatCurrency(costoCaja(r)) },
    { key: 'e', titulo: 'Estado', celda: (r) => <EstadoLiquidacionBadge run={r} /> },
    { key: 'v', titulo: '', celda: (r) => <BotonVerLiquidacion run={r} seleccionada={r.id === selectedRun} onVer={(x) => setSelectedRun(x.id)} /> },
  ];

  const columnasItems = (run: Liquidacion): ColumnaDinero<ItemNomina>[] => [
    {
      key: 'n', titulo: 'Empleado',
      celda: (i) => <span className="font-medium">{i.employee_name}{i.exonerated && <Badge variant="outline" className="ml-2 text-[10px]">exonerada</Badge>}</span>,
    },
    { key: 's', titulo: 'Salario', alinear: 'der', celda: (i) => formatCurrency(Number(i.base_salary)) },
    { key: 'a', titulo: 'Auxilio', alinear: 'der', celda: (i) => formatCurrency(Number(i.transport_aid)) },
    { key: 'd', titulo: 'Deducciones', alinear: 'der', celda: (i) => <span className="text-red-600">−{formatCurrency(Number(i.total_deductions))}</span> },
    { key: 'ap', titulo: 'Aportes patr.', alinear: 'der', celda: (i) => <span className="text-muted-foreground">{formatCurrency(Number(i.total_employer))}</span> },
    { key: 'pv', titulo: 'Provisiones', alinear: 'der', celda: (i) => <span className="text-muted-foreground">{formatCurrency(Number(i.total_provisions))}</span> },
    { key: 'nt', titulo: 'Neto', alinear: 'der', celda: (i) => <b>{formatCurrency(Number(i.net_pay))}</b> },
    { key: 'x', titulo: '', celda: (i) => <BotonDesprendible run={run} item={i} /> },
  ];

  const columnasEmp: ColumnaDinero<Empleado>[] = [
    { key: 'n', titulo: 'Nombre', celda: (e) => <span className="font-medium">{e.full_name}</span> },
    { key: 'doc', titulo: 'Documento', celda: (e) => e.document_id },
    { key: 'c', titulo: 'Contrato', celda: (e) => etiquetaContrato(e.contract_type) },
    { key: 's', titulo: 'Salario', alinear: 'der', celda: (e) => formatCurrency(Number(e.base_salary)) },
    { key: 'arl', titulo: 'ARL', celda: (e) => (e.arl_class ? `Clase ${e.arl_class}` : '—') },
    { key: 'acc', titulo: '', celda: (e) => (canManage ? <AccionesEmpleado e={e} onEditar={editarEmp} onInactivar={inactivar} /> : null) },
  ];

  const empleadosVisibles = (empleados.data ?? []).filter((e) => !ocultos.has(e.id));
  const sinEmpleados = empleados.status === 'success' && empleadosVisibles.length === 0;

  return (
    <div className="space-y-6">
      {canManage && aviso.falta && (
        <Alert>
          <AlertCircle className="h-4 w-4" aria-hidden />
          <AlertTitle>Faltan los parámetros de nómina de {aviso.anio}</AlertTitle>
          <AlertDescription>
            Sin salario mínimo, auxilio de transporte y UVT de {aviso.anio} no se podrá calcular la nómina de enero.
            Escríbele al equipo de SportMaps desde el <a href="/ayuda" className="inline-flex min-h-11 items-center font-medium underline">Centro de Ayuda</a> pidiendo que los carguen antes de fin de año.
          </AlertDescription>
        </Alert>
      )}

      <Tabs defaultValue="liquidaciones" className="space-y-4">
        <TabsList className="h-touch">
          <TabsTrigger value="liquidaciones" className="h-touch px-4">Liquidaciones</TabsTrigger>
          <TabsTrigger value="empleados" className="h-touch px-4">Empleados</TabsTrigger>
        </TabsList>

        <TabsContent value="liquidaciones" className="space-y-6">
          {canManage && (
            <section className="rounded-xl border bg-card p-4" aria-label="Calcular nómina de un período">
              <h2 className="mb-3 text-base font-semibold">Calcular nómina de un período</h2>
              <div className="flex flex-wrap items-end gap-3">
                <div className="grid gap-1.5">
                  <Label className="text-xs">Mes</Label>
                  <Select value={String(mes)} onValueChange={(v) => setMes(Number(v))}>
                    <SelectTrigger className="h-11 w-32" aria-label="Mes"><SelectValue /></SelectTrigger>
                    <SelectContent>{MESES.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="nomina-anio" className="text-xs">Año</Label>
                  <Input id="nomina-anio" type="number" min={2000} max={2100} className="h-11 w-28" value={year.text}
                    aria-invalid={year.invalid} onChange={(e) => year.setText(e.target.value)} onBlur={year.onBlur} />
                </div>
                <Button type="button" className="h-touch"
                  disabled={d.calcular.isPending || year.invalid || empleadosVisibles.length === 0}
                  onClick={() => d.calcular.mutate({ anio: year.year, mes }, { onSuccess: (res) => res?.run_id && setSelectedRun(res.run_id) })}>
                  {d.calcular.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Play className="mr-2 h-4 w-4" aria-hidden />}
                  Calcular nómina
                </Button>
              </div>
              {sinEmpleados && <p className="mt-2 text-xs text-muted-foreground">Agrega empleados primero (pestaña Empleados).</p>}
            </section>
          )}

          {runSel && (
            <section className="space-y-3 rounded-xl border bg-card p-4" aria-label={`Items de ${nombrePeriodo(runSel)}`}>
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <h2 className="flex items-center gap-2 text-base font-semibold">
                  <FileText className="h-5 w-5" aria-hidden /> {nombrePeriodo(runSel)} <EstadoLiquidacionBadge run={runSel} />
                </h2>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" className="h-touch" disabled={!items.data || items.data.length === 0}
                    onClick={() => items.data && imprimir(htmlDesprendible(runSel, items.data))}>
                    <FileText className="mr-2 h-4 w-4" aria-hidden /> Desprendible (PDF)
                  </Button>
                  {canManage && !estaPagada(runSel) && (
                    <Button type="button" className="h-touch" disabled={d.pagar.isPending} onClick={() => setPagarRun(runSel)}>
                      <DollarSign className="mr-2 h-4 w-4" aria-hidden /> Pagar {formatCurrency(costoCaja(runSel))}
                    </Button>
                  )}
                </div>
              </div>
              <MoneyState query={items} que="los items de la nómina" vacio="Esta liquidación no tiene items.">
                {(lista) => (
                  <TablaOTarjetas
                    etiqueta={`Items de ${nombrePeriodo(runSel)}`} filas={lista} clave={(i) => i.id} columnas={columnasItems(runSel)}
                    tarjeta={(i) => <ItemTarjeta run={runSel} item={i} />}
                  />
                )}
              </MoneyState>
            </section>
          )}

          <section className="space-y-3" aria-label="Períodos">
            <h2 className="text-base font-semibold">Períodos</h2>
            <MoneyState query={liquidaciones} que="las liquidaciones" vacio="Aún no has calculado nóminas.">
              {(runs) => {
                const cuenta = contarLiquidaciones(runs);
                const lista = filtrarLiquidaciones(runs, filtro);
                return (
                  <div className="space-y-3">
                    <div role="group" aria-label="Filtrar liquidaciones" className="flex flex-wrap gap-2">
                      {(Object.keys(ETIQUETA_FILTRO) as FiltroLiquidaciones[]).map((f) => (
                        <Button key={f} type="button" variant={filtro === f ? 'default' : 'outline'} aria-pressed={filtro === f}
                          className={cn('h-touch rounded-full')} onClick={() => setFiltro(f)}>
                          {ETIQUETA_FILTRO[f]} ({cuenta[f]})
                        </Button>
                      ))}
                    </div>
                    {lista.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No hay nóminas en este estado.</p>
                    ) : (
                      <TablaOTarjetas
                        etiqueta="Períodos de nómina" filas={lista} clave={(r) => r.id} columnas={columnasRuns}
                        tarjeta={(r) => <LiquidacionTarjeta run={r} seleccionada={r.id === selectedRun} onVer={(x) => setSelectedRun(x.id)} />}
                      />
                    )}
                  </div>
                );
              }}
            </MoneyState>
          </section>
        </TabsContent>

        <TabsContent value="empleados" className="space-y-4">
          {canManage && (
            <div className="flex justify-end">
              <Button type="button" className="h-touch" disabled={!d.schoolId}
                onClick={() => { setAperturas((n) => n + 1); setEmpSheet({ n: aperturas + 1, empleado: null }); }}>
                <Plus className="mr-2 h-4 w-4" aria-hidden /> Empleado
              </Button>
            </div>
          )}
          <MoneyState
            query={empleados} que="los empleados" vacio="Sin empleados. Agrega el primero."
            isEmpty={(l) => l.filter((e) => !ocultos.has(e.id)).length === 0}
          >
            {(lista) => (
              <TablaOTarjetas
                etiqueta="Empleados" filas={lista.filter((e) => !ocultos.has(e.id))} clave={(e) => e.id} columnas={columnasEmp}
                tarjeta={(e) => (
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{e.full_name}</p>
                      <p className="text-xs text-muted-foreground">{e.document_id} · {etiquetaContrato(e.contract_type)}{e.arl_class ? ` · ARL ${e.arl_class}` : ''}</p>
                      <p className="mt-1 font-semibold tabular-nums">{formatCurrency(Number(e.base_salary))}</p>
                    </div>
                    {canManage && <AccionesEmpleado e={e} onEditar={editarEmp} onInactivar={inactivar} />}
                  </div>
                )}
              />
            )}
          </MoneyState>
        </TabsContent>
      </Tabs>

      {canManage && (
        <>
          {empSheet && (
            <EmpleadoSheet
              key={empSheet.empleado?.id ?? `nuevo-${empSheet.n}`} abierta empleado={empSheet.empleado}
              onAbiertaChange={(a) => !a && setEmpSheet(null)} guardando={d.guardarEmpleado.isPending}
              onGuardar={(datos, fin) => d.guardarEmpleado.mutate({ id: empSheet.empleado?.id, datos }, { onSuccess: fin })}
            />
          )}
          <PagarNominaSheet
            key={pagarRun?.id ?? 'ninguna'} run={pagarRun} onCerrar={() => setPagarRun(null)} pagando={d.pagar.isPending}
            onPagar={(p, fin) => d.pagar.mutate(p, { onSuccess: fin })}
          />
        </>
      )}
    </div>
  );
}
