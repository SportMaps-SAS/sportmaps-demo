/** Resumen del estado de la facturación electrónica (spec §2.8). Cada bloque falla solo (MoneyState). */
import { Button } from '@/components/ui/button';
import { MoneyState } from '../MoneyState';
import { estadoFactura } from '@/lib/finanzas/estadosFactura';
import { CREDIT_NOTE_RANGE_KEY, type InvoiceListPage, type OwnerType } from '@/lib/api/invoicing';
import { cn } from '@/lib/utils';
import { useFacturadorEstado } from './useFacturadorEstado';

export interface EstadoFacturacionCardProps {
  ownerType: OwnerType;
  ownerId: string;
  /** Abre el asistente para completar lo que falta. */
  onConfigurar?: () => void;
  /** Abre la lista completa de facturas. */
  onVerFacturas?: () => void;
}

export function EstadoFacturacionCard({ ownerType, ownerId, onConfigurar, onVerFacturas }: EstadoFacturacionCardProps) {
  const { providers, recientes, provider, evaluacion } = useFacturadorEstado(ownerType, ownerId);

  return (
    <section className="rounded-xl border bg-card p-4 text-card-foreground" aria-label="Estado de la facturación electrónica">
      <MoneyState
        query={providers}
        que="el estado de la facturación electrónica"
        isEmpty={(d) => (d.providers?.length ?? 0) === 0}
        vacio="Todavía no has activado la facturación electrónica."
      >
        {() => (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold">
                Facturación electrónica: {evaluacion.lista ? (evaluacion.modo === 'pruebas' ? 'en pruebas' : 'lista') : `falta ${evaluacion.faltantes.length === 1 ? 'un paso' : 'completar'}`}
              </h3>
              <span className={cn('rounded-full border px-2 py-0.5 text-xs', evaluacion.activo ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300' : 'border-muted-foreground/40 text-muted-foreground')}>
                {evaluacion.activo ? 'Encendida' : 'Apagada'}
              </span>
              <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                {evaluacion.modo === 'produccion' ? 'Producción' : 'Modo pruebas'}
              </span>
            </div>

            <dl className="grid gap-1 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Consecutivo de facturas</dt>
                <dd className="font-medium">{provider?.config?.numbering_range_id ?? 'Sin configurar'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Consecutivo de correcciones</dt>
                <dd className="font-medium">{provider?.config?.[CREDIT_NOTE_RANGE_KEY] ?? 'Sin configurar'}</dd>
              </div>
            </dl>

            {evaluacion.faltantes.length > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
                <p className="font-medium">Falta:</p>
                <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                  {evaluacion.faltantes.map((f) => <li key={f}>{f}</li>)}
                </ul>
                {onConfigurar && (
                  <Button type="button" variant="outline" className="mt-3 h-touch" onClick={onConfigurar}>Completar</Button>
                )}
              </div>
            )}

            <FacturasRecientes query={recientes} />

            {onVerFacturas && (
              <Button type="button" variant="outline" className="h-touch" onClick={onVerFacturas}>Ver todas las facturas</Button>
            )}
          </div>
        )}
      </MoneyState>
    </section>
  );
}

function FacturasRecientes({ query }: { query: ReturnType<typeof useFacturadorEstado>['recientes'] }) {
  return (
    <div className="grid gap-2">
      <MoneyState
        query={query}
        que="las facturas recientes"
        isEmpty={(d: InvoiceListPage) => d.invoices.length === 0}
        vacio="Aún no hay facturas emitidas."
      >
        {(d: InvoiceListPage) => {
          const rechazadas = d.summary?.rejected.count;
          return (
            <div className="grid gap-2">
              {rechazadas == null ? (
                <p className="text-sm text-muted-foreground">No pudimos contar las facturas rechazadas.</p>
              ) : rechazadas > 0 ? (
                <p role="status" className="rounded-lg border border-red-500/40 bg-red-500/10 p-2 text-sm text-red-700 dark:text-red-300">
                  {rechazadas === 1 ? 'La DIAN rechazó 1 factura' : `La DIAN rechazó ${rechazadas} facturas`} — corrige los datos y reintenta.
                </p>
              ) : null}
              <ul className="grid gap-1">
                {d.invoices.map((f) => {
                  const e = estadoFactura(f.status);
                  return (
                    <li key={f.id} className="flex min-h-touch items-center justify-between gap-2 text-sm">
                      <span className="truncate">{f.number ?? 'Sin número'}</span>
                      <span title={e.codigo} className={cn('rounded-full border px-2 py-0.5 text-xs', e.clases)}>{e.frase}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        }}
      </MoneyState>
    </div>
  );
}

export default EstadoFacturacionCard;
