/**
 * Pestaña «Movimientos» del hub Dinero (spec finanzas-v2-front §2.1, paquete C).
 * Filtros en la URL (`mes`, `tipo`, `sinfecha`); el hub conserva `tab`. Monta con:
 *   <MovimientosTab />
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Loader2, Lock, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useToast } from '@/hooks/use-toast';
import { formatCurrency, cn } from '@/lib/utils';
import { useFiltrosUrl } from '@/lib/finanzas/useFiltrosUrl';
import { nombreMes } from '@/lib/finanzas/periodo';
import { todayColombia } from '@/lib/dateUtils';
import { MoneyState, MoneyStates } from '../MoneyState';
import { TablaOTarjetas } from '../TablaOTarjetas';
import { HojaFiltros } from '../HojaFiltros';
import { HojaAccion } from '../HojaAccion';
import { SelectorPeriodo } from '../SelectorPeriodo';
import { AnularGastoDialog } from './AnularGastoDialog';
import { RegistrarGastoSheet } from './RegistrarGastoSheet';
import { MovimientoTarjeta, claveMovimiento, columnasMovimientos, type AccionesMovimiento } from './MovimientoTarjeta';
import { useMovimientos, type Comprobante } from './useMovimientos';
import {
  TIPOS_FILTRO, calcularResumen, direccionDeTipo, filasEsperadas, montoSinFecha, partirSinFecha,
  type MovimientoFila, type TipoFiltro, type TotalesLibro,
} from './movimientosModel';

export interface MovimientosTabProps {
  className?: string;
}

const ESQUEMA = {
  mes: { tipo: 'mes', def: () => todayColombia().slice(0, 7) },
  tipo: { tipo: 'enum', valores: TIPOS_FILTRO, def: 'todos' },
  sinfecha: { tipo: 'bool', def: false },
} as const;

const ETIQUETA_TIPO: Record<TipoFiltro, string> = { todos: 'Todos', ingreso: 'Ingresos', gasto: 'Gastos' };

export function MovimientosTab({ className }: MovimientosTabProps) {
  const { hasAddon, isLoading: cargandoPlan } = useEntitlements();
  if (!cargandoPlan && !hasAddon('accounting')) return <SinModulo />;
  return <Contenido className={className} />;
}

function SinModulo() {
  return (
    <div className="mx-auto mt-4 max-w-lg rounded-2xl border bg-card p-8 text-center">
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
        <Lock className="h-7 w-7 text-primary" aria-hidden />
      </div>
      <h2 className="text-xl font-bold">Movimientos</h2>
      <p className="mt-2 text-muted-foreground">
        Este módulo no está activo en tu plan. La contabilidad viene incluida en el plan Elite, o se activa como módulo aparte.
      </p>
      <Button asChild className="mt-6 h-touch">
        <Link to="/mi-plan">Ver planes y activar</Link>
      </Button>
    </div>
  );
}

function Contenido({ className }: { className?: string }) {
  const { toast } = useToast();
  const { valores, set, limpiar, activos } = useFiltrosUrl(ESQUEMA);
  const mes = valores.mes;
  const tipo = valores.tipo as TipoFiltro;
  const incluirSinFecha = valores.sinfecha;
  const direccion = direccionDeTipo(tipo);

  const m = useMovimientos({ mes, direccion, incluirSinFecha });
  const [registrando, setRegistrando] = useState(false);
  const [aAnular, setAAnular] = useState<MovimientoFila | null>(null);
  const [comprobantes, setComprobantes] = useState<{ concepto: string; lista: Comprobante[] } | null>(null);

  // Comprobante: se abre la pestaña ANTES del await (el navegador la permite porque nace del clic)
  // y luego se le pone la URL firmada. Si el navegador la bloquea, se ofrece el enlace en una hoja.
  const verComprobante = async (fila: MovimientoFila) => {
    const ventana = window.open('about:blank', '_blank');
    try {
      const lista = await m.firmarComprobantes(fila.id);
      if (lista.length === 0) {
        ventana?.close();
        toast({ title: 'Sin comprobante', description: 'Este gasto no tiene soporte adjunto.' });
        return;
      }
      if (ventana && lista.length === 1) {
        ventana.location.href = lista[0].url;
        return;
      }
      ventana?.close();
      setComprobantes({ concepto: fila.concept, lista });
    } catch (e) {
      ventana?.close();
      toast({ title: 'No se pudo abrir el comprobante', description: e instanceof Error ? e.message : 'Error desconocido', variant: 'destructive' });
    }
  };

  const acciones: AccionesMovimiento = {
    tieneComprobante: m.tieneComprobante,
    canManage: m.canManage,
    onVerComprobante: (f) => void verComprobante(f),
    onAnular: setAAnular,
  };

  const totalesData = m.totales.data;
  const sinFechaN = totalesData?.undatedN ?? 0; // palabras-lint: ok · es un conteo de filas, no un monto

  return (
    <div className={cn('space-y-4 pb-24 md:pb-4', className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SelectorPeriodo valor={{ tipo: 'mes', mes }} onChange={(p) => p.tipo === 'mes' && set({ mes: p.mes })} />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" className="h-touch gap-2" onClick={() => void m.exportar()} disabled={m.exportando || !m.schoolId}>
            {m.exportando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
            Exportar (CSV)
          </Button>
          {m.canManage && (
            <Button type="button" className="hidden h-touch gap-2 md:inline-flex" onClick={() => setRegistrando(true)} disabled={!m.schoolId}>
              <Plus className="h-4 w-4" aria-hidden /> Registrar gasto
            </Button>
          )}
        </div>
      </div>

      <MoneyStates<readonly [TotalesLibro, number | null]>
        queries={[
          { query: m.totales, que: 'los totales del mes' },
          { query: m.tienda, que: 'las ventas de la tienda' },
        ]}
        esqueleto={<div className="grid gap-3 md:grid-cols-3"><Esqueleto /><Esqueleto /><Esqueleto /></div>}
      >
        {([totales, tienda]) => <Totales resumen={calcularResumen(totales, incluirSinFecha, tienda)} tienda={tienda} />}
      </MoneyStates>

      <HojaFiltros activos={activos} onLimpiar={() => limpiar()}>
        <div role="group" aria-label="Tipo de movimiento" className="flex flex-wrap gap-2">
          {TIPOS_FILTRO.map((t) => (
            <Button
              key={t}
              type="button"
              variant={tipo === t ? 'default' : 'outline'}
              aria-pressed={tipo === t}
              className="h-touch"
              onClick={() => set({ tipo: t })}
            >
              {ETIQUETA_TIPO[t]}{totalesData ? ` (${contar(totalesData, t)})` : ''}
            </Button>
          ))}
        </div>
        {sinFechaN > 0 && totalesData && (
          <label className="flex min-h-touch items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" className="h-5 w-5" checked={incluirSinFecha} onChange={(e) => set({ sinfecha: e.target.checked })} />
            Incluir {sinFechaN} movimiento(s) sin fecha ({formatCurrency(montoSinFecha(totalesData))})
          </label>
        )}
      </HojaFiltros>

      {m.adjuntos.isError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <span>No se pudo verificar qué gastos tienen comprobante; el botón puede no aparecer aunque exista.</span>
          <Button type="button" variant="outline" className="h-touch" onClick={() => void m.adjuntos.refetch()}>Reintentar</Button>
        </div>
      )}

      <MoneyState
        query={m.listaQuery}
        que="los movimientos"
        vacio={
          <p className="py-10 text-center">
            {direccion
              ? `No hay ${direccion === 'income' ? 'ingresos' : 'gastos'} en ${nombreMes(mes)}.`
              : `Aún no hay movimientos en ${nombreMes(mes)}. Registra un gasto o confirma un cobro.`}
          </p>
        }
        esqueleto={<div className="space-y-2"><Esqueleto /><Esqueleto /><Esqueleto /></div>}
      >
        {(filas) => (
          <div className="space-y-3">
            <TablaOTarjetas
              filas={filas}
              clave={claveMovimiento}
              etiqueta="Movimientos"
              columnas={columnasMovimientos(acciones)}
              tarjeta={(f) => <MovimientoTarjeta fila={f} acciones={acciones} />}
            />
            {m.libro.hasNextPage && (
              <div className="flex justify-center">
                <Button type="button" variant="outline" className="h-touch" onClick={() => void m.libro.fetchNextPage()} disabled={m.libro.isFetchingNextPage}>
                  {m.libro.isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
                  Cargar más
                </Button>
              </div>
            )}
            <Pie filas={filas} esperadas={totalesData ? filasEsperadas(totalesData, direccion, incluirSinFecha) : null} />
          </div>
        )}
      </MoneyState>

      {m.canManage && (
        <Button
          type="button"
          className="fixed right-4 z-30 h-14 gap-2 rounded-full px-5 shadow-lg md:hidden"
          style={{ bottom: 'calc(var(--bottom-nav-h, 0px) + 1rem + env(safe-area-inset-bottom))' }}
          onClick={() => setRegistrando(true)}
          disabled={!m.schoolId}
        >
          <Plus className="h-5 w-5" aria-hidden /> Registrar gasto
        </Button>
      )}

      {m.canManage && (
        <RegistrarGastoSheet abierta={registrando} onAbiertaChange={setRegistrando} categorias={m.categorias.data ?? []} onGuardar={m.registrarGasto} />
      )}
      {m.canManage && (
        <AnularGastoDialog
          gasto={aAnular}
          onCerrar={() => setAAnular(null)}
          onAnular={(g, motivo) => m.anular.mutateAsync({ id: g.id, motivo })}
        />
      )}

      <HojaAccion
        abierta={!!comprobantes}
        onAbiertaChange={(v) => { if (!v) setComprobantes(null); }}
        titulo="Comprobantes"
        descripcion={comprobantes ? `Soportes de ${comprobantes.concepto}. Los enlaces vencen en unos minutos.` : undefined}
      >
        <ul className="flex flex-col gap-2">
          {comprobantes?.lista.map((c) => (
            <li key={c.url}>
              <Button asChild variant="outline" className="h-touch w-full justify-start">
                <a href={c.url} target="_blank" rel="noopener noreferrer">{c.nombre}</a>
              </Button>
            </li>
          ))}
        </ul>
      </HojaAccion>
    </div>
  );
}

const contar = (t: TotalesLibro, tipo: TipoFiltro) => (tipo === 'ingreso' ? t.incomeN : tipo === 'gasto' ? t.expenseN : t.incomeN + t.expenseN);

function Esqueleto() {
  return <div data-testid="movimientos-esqueleto" aria-hidden className="h-20 w-full animate-pulse rounded-xl bg-muted" />;
}

function Totales({ resumen, tienda }: { resumen: ReturnType<typeof calcularResumen>; tienda: number | null }) {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <section aria-label="Ingresos" className="rounded-xl border bg-card p-4">
        <h3 className="text-sm font-medium text-muted-foreground">Ingresos</h3>
        <p className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400" data-testid="movimientos-ingresos">{formatCurrency(resumen.ingresos)}</p>
        {tienda !== null && (
          <p className="mt-1 text-xs text-muted-foreground" data-testid="movimientos-ingresos-detalle">
            Cobros de la escuela {formatCurrency(resumen.cobros)} · Tienda {formatCurrency(tienda)}
          </p>
        )}
      </section>
      <section aria-label="Gastos" className="rounded-xl border bg-card p-4">
        <h3 className="text-sm font-medium text-muted-foreground">Gastos</h3>
        <p className="mt-1 text-2xl font-bold text-red-600 dark:text-red-400" data-testid="movimientos-gastos">{formatCurrency(resumen.gastos)}</p>
      </section>
      <section aria-label="Resultado" className="rounded-xl border bg-card p-4">
        <h3 className="text-sm font-medium text-muted-foreground">Resultado</h3>
        <p className={cn('mt-1 text-2xl font-bold', resumen.resultado >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400')} data-testid="movimientos-resultado">
          {formatCurrency(resumen.resultado)}
        </p>
      </section>
    </div>
  );
}

function Pie({ filas, esperadas }: { filas: readonly MovimientoFila[]; esperadas: number | null }) {
  const { sinFecha } = partirSinFecha(filas);
  return (
    <p className="text-center text-xs text-muted-foreground">
      {esperadas === null ? `${filas.length} movimiento(s)` : `${filas.length} de ${esperadas} movimiento(s)`}
      {sinFecha.length > 0 ? ` · ${sinFecha.length} sin fecha` : ''}
    </p>
  );
}
