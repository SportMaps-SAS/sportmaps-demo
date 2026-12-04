/**
 * Facturación electrónica V2 (spec finanzas-v2-front §2.8): asistente si no hay facturador,
 * y si lo hay, estado + acceso a la lista completa (InvoicingTab, sin modificar).
 * Gate: addon 'invoicing' (incluido en todos los planes según saas-plans.ts; aquí solo falta activarlo).
 */
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FileText, Lock } from 'lucide-react';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useEntitlements } from '@/hooks/useEntitlements';
import { InvoicingTab } from '@/components/accounting/InvoicingTab';
import { MoneyState } from '@/components/finanzas/v2/MoneyState';
import { AsistenteActivarFactura } from '@/components/finanzas/v2/facturacion/AsistenteActivarFactura';
import { EstadoFacturacionCard } from '@/components/finanzas/v2/facturacion/EstadoFacturacionCard';
import { useFacturadorEstado } from '@/components/finanzas/v2/facturacion/useFacturadorEstado';

export default function FacturacionElectronicaV2Page() {
  const { schoolId } = useSchoolContext();
  const { hasAddon, isLoading: cargandoPlan } = useEntitlements();
  const [params] = useSearchParams();
  const [verLista, setVerLista] = useState(params.has('estado'));
  const [reconfigurando, setReconfigurando] = useState(false);
  const { providers, provider, supported } = useFacturadorEstado('school', schoolId);

  const encabezado = (
    <div>
      <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
        <FileText className="h-6 w-6 text-primary" aria-hidden /> Facturación electrónica
      </h1>
      <p className="text-sm text-muted-foreground">Emite factura electrónica DIAN sobre tus cobros.</p>
    </div>
  );

  let cuerpo: JSX.Element;
  if (!cargandoPlan && !hasAddon('invoicing')) {
    cuerpo = (
      <div className="mx-auto max-w-lg rounded-2xl border bg-card p-6 text-center">
        <Lock className="mx-auto h-6 w-6 text-primary" aria-hidden />
        <h2 className="mt-2 text-lg font-bold">Facturación electrónica</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Tu plan ya incluye la integración con la DIAN, pero todavía no está activa en esta escuela. Solo pagas el paquete según la cantidad de facturas.
        </p>
        <Link to="/mi-plan" className="mt-4 inline-flex min-h-touch items-center justify-center rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground">
          Ver planes y activar
        </Link>
      </div>
    );
  } else if (!schoolId) {
    cuerpo = <p className="text-sm text-muted-foreground">Selecciona una escuela para configurar la facturación.</p>;
  } else {
    cuerpo = (
      <MoneyState
        query={providers}
        que="la facturación electrónica"
        isEmpty={() => false}
        vacio=""
      >
        {(d) =>
          (d.providers?.length ?? 0) === 0 || reconfigurando ? (
            <AsistenteActivarFactura
              ownerType="school"
              ownerId={schoolId}
              supported={supported}
              existente={reconfigurando ? provider : null}
              onTerminado={() => setReconfigurando(false)}
              onCancelar={reconfigurando ? () => setReconfigurando(false) : undefined}
            />
          ) : (
            <div className="grid gap-4">
              <EstadoFacturacionCard ownerType="school" ownerId={schoolId} onConfigurar={() => setReconfigurando(true)} onVerFacturas={() => setVerLista(true)} />
              {verLista && <InvoicingTab ownerType="school" ownerId={schoolId} />}
            </div>
          )
        }
      </MoneyState>
    );
  }

  return (
    <div className="mx-auto w-full max-w-page space-y-4 p-4 pb-nav-safe md:p-6">
      {encabezado}
      {cuerpo}
    </div>
  );
}
