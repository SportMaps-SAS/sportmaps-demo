/**
 * Pestaña «Por pagar» del hub Dinero (spec finanzas-v2-front §2.1 y §5.1 D).
 * KPIs Por pagar / Vencido, antigüedad, facturas (tarjetas bajo md), proveedores y las
 * acciones de escritura (ocultas si el usuario no administra las finanzas).
 *
 * Uso en el hub: `<PorPagarTab filtro={valores.filtro} onFiltroChange={(f) => set({ filtro: f })} />`
 * (el filtro es opcional; sin él la pestaña lleva su propio estado).
 */
import { useMemo, useState } from 'react';
import { AlertCircle, Pencil, Plus } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { todayColombia } from '@/lib/dateUtils';
import { formatCurrency, cn } from '@/lib/utils';
import { MoneyCard } from '../MoneyCard';
import { MoneyState } from '../MoneyState';
import { TablaOTarjetas, type ColumnaDinero } from '../TablaOTarjetas';
import { AccionesFactura, EstadoFacturaBadge, FacturaProveedorTarjeta } from './FacturaProveedorTarjeta';
import { FacturaProveedorSheet } from './FacturaProveedorSheet';
import { PagarFacturaSheet } from './PagarFacturaSheet';
import { AnularFacturaDialog } from './AnularFacturaDialog';
import { ProveedorSheet } from './ProveedorSheet';
import {
  BILLS_LIMIT, agingBuckets, estaTruncada, fechaCorta, filtrarFacturas, ordenarFacturas, saldoDe, totalesPorPagar,
  type FacturaProveedor, type FiltroPorPagar, type Proveedor,
} from './porPagarModel';
import { usePorPagar } from './usePorPagar';

const ETIQUETA_FILTRO: Record<FiltroPorPagar, string> = { todas: 'Todas', vencidas: 'Vencidas', semana: 'Esta semana' };

export interface PorPagarTabProps {
  /** Filtro controlado desde la URL (`?filtro=semana`). Opcional. */
  filtro?: FiltroPorPagar;
  onFiltroChange?: (f: FiltroPorPagar) => void;
}

export function PorPagarTab({ filtro: filtroProp, onFiltroChange }: PorPagarTabProps = {}) {
  const d = usePorPagar();
  const { canManage, facturas, proveedores, categorias } = d;
  // Hoy en Bogotá, calculado al montar (no al cargar el módulo).
  const hoy = useMemo(() => todayColombia(), []);

  const [filtroLocal, setFiltroLocal] = useState<FiltroPorPagar>('todas');
  const filtro = filtroProp ?? filtroLocal;
  const cambiarFiltro = (f: FiltroPorPagar) => (onFiltroChange ? onFiltroChange(f) : setFiltroLocal(f));

  const [provSheet, setProvSheet] = useState<{ n: number; proveedor: Proveedor | null } | null>(null);
  const [nuevaFactura, setNuevaFactura] = useState<number | null>(null);
  const [aperturas, setAperturas] = useState(0);
  const [editar, setEditar] = useState<FacturaProveedor | null>(null);
  const [pagar, setPagar] = useState<FacturaProveedor | null>(null);
  const [anular, setAnular] = useState<FacturaProveedor | null>(null);

  const acciones = { canManage, onPagar: setPagar, onEditar: setEditar, onAnular: setAnular };

  const columnas: ColumnaDinero<FacturaProveedor>[] = [
    { key: 'prov', titulo: 'Proveedor', celda: (b) => <span className="font-medium">{b.suppliers?.name ?? '—'}</span> },
    { key: 'num', titulo: 'Factura', celda: (b) => b.invoice_no || '—' },
    { key: 'vence', titulo: 'Vence', celda: (b) => fechaCorta(b.due_date) },
    { key: 'monto', titulo: 'Monto', alinear: 'der', celda: (b) => formatCurrency(Number(b.amount)) },
    { key: 'saldo', titulo: 'Saldo', alinear: 'der', celda: (b) => <span className="font-medium">{formatCurrency(saldoDe(b))}</span> },
    { key: 'estado', titulo: 'Estado', celda: (b) => <EstadoFacturaBadge factura={b} hoy={hoy} /> },
    { key: 'acc', titulo: '', celda: (b) => <AccionesFactura factura={b} {...acciones} /> },
  ];

  const columnasProv: ColumnaDinero<Proveedor>[] = [
    { key: 'n', titulo: 'Nombre', celda: (p) => <span className="font-medium">{p.name}</span> },
    { key: 'nit', titulo: 'NIT o cédula', celda: (p) => p.nit || '—' },
    { key: 'c', titulo: 'Contacto', celda: (p) => p.contact_name || p.email || '—' },
    { key: 't', titulo: 'Teléfono', celda: (p) => p.phone || '—' },
    {
      key: 'acc', titulo: '',
      celda: (p) => canManage ? (
        <Button type="button" variant="ghost" className="h-touch" onClick={() => setProvSheet({ n: aperturas, proveedor: p })}>Editar</Button>
      ) : null,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <p className="text-sm text-muted-foreground">Registra proveedores, facturas y sus pagos.</p>
        {canManage && (
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="h-touch" disabled={!d.schoolId}
              onClick={() => { setAperturas((n) => n + 1); setProvSheet({ n: aperturas + 1, proveedor: null }); }}>
              <Plus className="mr-2 h-4 w-4" aria-hidden /> Proveedor
            </Button>
            <Button type="button" className="h-touch" disabled={!d.schoolId || (proveedores.data ?? []).length === 0}
              onClick={() => { setAperturas((n) => n + 1); setNuevaFactura(aperturas + 1); }}>
              <Plus className="mr-2 h-4 w-4" aria-hidden /> Factura
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <MoneyCard
          titulo="Por pagar" query={facturas} que="lo que debes a proveedores" isEmpty={() => false}
          valor={(b) => formatCurrency(totalesPorPagar(b, hoy).porPagar)}
        />
        <MoneyCard
          titulo="Vencido" query={facturas} que="lo vencido" isEmpty={() => false}
          tono={(b) => (totalesPorPagar(b, hoy).vencido > 0 ? 'negativo' : 'neutro')}
          valor={(b) => formatCurrency(totalesPorPagar(b, hoy).vencido)}
        />
      </div>

      <section className="rounded-xl border bg-card p-4" aria-label="Antigüedad de saldos por pagar">
        <h3 className="mb-2 text-sm font-medium">Antigüedad de saldos por pagar</h3>
        <MoneyState query={facturas} que="la antigüedad de saldos" isEmpty={() => false} vacio="">
          {(b) => {
            const a = agingBuckets(b, hoy);
            const celdas: [string, number][] = [
              ['Al día', a.alDia], ['1-30 días', a.d1_30], ['31-60 días', a.d31_60], ['61-90 días', a.d61_90], ['Más de 90 días', a.d90plus],
            ];
            return (
              <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-5">
                {celdas.map(([etq, v]) => (
                  <div key={etq}>
                    <p className="text-xs text-muted-foreground">{etq}</p>
                    <p className="font-semibold tabular-nums">{formatCurrency(v)}</p>
                  </div>
                ))}
              </div>
            );
          }}
        </MoneyState>
      </section>

      {estaTruncada(facturas.data?.length ?? 0) && (
        <Alert>
          <AlertCircle className="h-4 w-4" aria-hidden />
          <AlertTitle>Lista incompleta</AlertTitle>
          <AlertDescription>
            Se muestran solo las primeras {BILLS_LIMIT} facturas (por vencimiento); los totales y la antigüedad pueden quedar cortos.
          </AlertDescription>
        </Alert>
      )}

      <section className="space-y-3" aria-label="Facturas por pagar">
        <h2 className="text-base font-semibold">Facturas por pagar</h2>
        <div role="group" aria-label="Filtrar facturas" className="flex flex-wrap gap-2">
          {(Object.keys(ETIQUETA_FILTRO) as FiltroPorPagar[]).map((f) => (
            <Button key={f} type="button" variant={filtro === f ? 'default' : 'outline'} aria-pressed={filtro === f}
              className={cn('h-touch rounded-full')} onClick={() => cambiarFiltro(f)}>
              {ETIQUETA_FILTRO[f]}
            </Button>
          ))}
        </div>
        <MoneyState query={facturas} que="las facturas por pagar" vacio="Aún no hay facturas registradas.">
          {(todas) => {
            const lista = ordenarFacturas(filtrarFacturas(todas, filtro, hoy));
            if (lista.length === 0) {
              return <p className="text-sm text-muted-foreground">No hay facturas {filtro === 'vencidas' ? 'vencidas' : 'que venzan esta semana'}.</p>;
            }
            return (
              <TablaOTarjetas
                etiqueta="Facturas por pagar" filas={lista} clave={(b) => b.id} columnas={columnas}
                tarjeta={(b) => <FacturaProveedorTarjeta factura={b} hoy={hoy} {...acciones} />}
              />
            );
          }}
        </MoneyState>
      </section>

      <section className="space-y-3" aria-label="Proveedores">
        <h2 className="text-base font-semibold">Proveedores</h2>
        <MoneyState query={proveedores} que="los proveedores" vacio="Aún no hay proveedores. Agrega el primero.">
          {(lista) => (
            <TablaOTarjetas
              etiqueta="Proveedores" filas={lista} clave={(p) => p.id} columnas={columnasProv}
              tarjeta={(p) => (
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{p.name}</p>
                    <p className="text-xs text-muted-foreground">{[p.nit, p.contact_name || p.email, p.phone].filter(Boolean).join(' · ') || 'Sin más datos'}</p>
                  </div>
                  {canManage && (
                    <Button type="button" variant="ghost" className="h-touch min-w-touch" aria-label={`Editar ${p.name}`}
                      onClick={() => setProvSheet({ n: aperturas, proveedor: p })}>
                      <Pencil className="h-4 w-4" aria-hidden />
                    </Button>
                  )}
                </div>
              )}
            />
          )}
        </MoneyState>
      </section>

      {canManage && (
        <>
          {provSheet && (
            <ProveedorSheet
              key={provSheet.proveedor?.id ?? `nuevo-${provSheet.n}`} abierta proveedor={provSheet.proveedor}
              onAbiertaChange={(a) => !a && setProvSheet(null)} guardando={d.guardarProveedor.isPending}
              onGuardar={(datos, fin) => d.guardarProveedor.mutate({ id: provSheet.proveedor?.id, datos }, { onSuccess: fin })}
            />
          )}
          {nuevaFactura !== null && (
            <FacturaProveedorSheet
              key={`nueva-${nuevaFactura}`} abierta onAbiertaChange={(a) => !a && setNuevaFactura(null)}
              proveedores={proveedores.data ?? []} categorias={categorias.data ?? []} guardando={d.crearFactura.isPending}
              onGuardar={(datos, fin) => d.crearFactura.mutate(datos, { onSuccess: fin })}
            />
          )}
          {editar && (
            <FacturaProveedorSheet
              key={editar.id} abierta factura={editar} onAbiertaChange={(a) => !a && setEditar(null)}
              proveedores={proveedores.data ?? []} categorias={categorias.data ?? []} guardando={d.editarFactura.isPending}
              onGuardar={(datos, fin) => d.editarFactura.mutate({ id: editar.id, datos }, { onSuccess: fin })}
            />
          )}
          <PagarFacturaSheet
            key={pagar?.id ?? 'ninguna'} factura={pagar} onCerrar={() => setPagar(null)} pagando={d.pagarFactura.isPending}
            onPagar={(p, fin) => d.pagarFactura.mutate(p, { onSuccess: fin })}
          />
          <AnularFacturaDialog
            key={anular?.id ?? 'ninguna'} factura={anular} onCerrar={() => setAnular(null)} anulando={d.anularFactura.isPending}
            onAnular={(p, fin) => d.anularFactura.mutate(p, { onSuccess: fin })}
          />
        </>
      )}
    </div>
  );
}
