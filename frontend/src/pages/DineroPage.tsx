/**
 * Hub «Dinero» (spec finanzas-v2-front §2.1 y §3.3): Resumen · Movimientos · Por pagar ·
 * Nómina · Presupuesto · Reportes. La pestaña activa vive en la URL (?tab=).
 * Gate de add-on unificado: TODAS las pestañas exigen 'accounting'.
 */
import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { Lock, Wallet } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useEntitlements } from '@/hooks/useEntitlements';
import { DineroTabs } from '@/components/finanzas/v2/DineroTabs';
import { EsqueletoDinero } from '@/components/finanzas/v2/MoneyState';
import { useFiltrosUrl } from '@/lib/finanzas/useFiltrosUrl';
import { mesActual } from '@/lib/finanzas/periodo';
import { DINERO_TABS, DINERO_TAB_DEFAULT, DINERO_TAB_KEYS, type DineroTabKey } from '@/lib/finanzas/dineroTabs';
import type { FiltroPorPagar } from '@/components/finanzas/v2/porpagar/porPagarModel';

const ResumenTab = lazy(() => import('@/components/finanzas/v2/resumen/ResumenTab').then((m) => ({ default: m.ResumenTab })));
const MovimientosTab = lazy(() => import('@/components/finanzas/v2/movimientos/MovimientosTab').then((m) => ({ default: m.MovimientosTab })));
const PorPagarTab = lazy(() => import('@/components/finanzas/v2/porpagar/PorPagarTab').then((m) => ({ default: m.PorPagarTab })));
const NominaTab = lazy(() => import('@/components/finanzas/v2/nomina/NominaTab').then((m) => ({ default: m.NominaTab })));
const PresupuestoTab = lazy(() => import('@/components/finanzas/v2/presupuesto/PresupuestoTab').then((m) => ({ default: m.PresupuestoTab })));
const ReportesTab = lazy(() => import('@/components/finanzas/v2/reportes/ReportesTab').then((m) => ({ default: m.ReportesTab })));

const FILTROS_POR_PAGAR = ['todas', 'vencidas', 'semana'] as const;

const ESQUEMA = {
  tab: { tipo: 'enum', valores: DINERO_TAB_KEYS, def: DINERO_TAB_DEFAULT },
  mes: { tipo: 'mes', def: () => mesActual() },
  filtro: { tipo: 'enum', valores: FILTROS_POR_PAGAR, def: 'todas' },
} as const;

function Bloqueo({ titulo, texto, cta }: { titulo: string; texto: React.ReactNode; cta?: boolean }) {
  return (
    <div className="container mx-auto p-6">
      <div className="mx-auto mt-8 max-w-lg rounded-2xl border bg-card p-10 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
          <Lock className="h-7 w-7 text-primary" aria-hidden />
        </div>
        <h1 className="text-2xl font-bold">{titulo}</h1>
        <p className="mt-2 text-muted-foreground">{texto}</p>
        {cta && (
          <Link to="/mi-plan" className="mt-6 inline-flex items-center justify-center rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90">
            Ver planes y activar
          </Link>
        )}
      </div>
    </div>
  );
}

export default function DineroPage() {
  const { profile } = useAuth();
  const { hasAddon, isModuleEnabled, isLoading } = useEntitlements();
  const { valores, set } = useFiltrosUrl(ESQUEMA);

  // El rol de plataforma entra sin add-on (soporte); el resto necesita 'accounting' en TODAS las pestañas.
  const esPlataforma = profile?.role === 'admin' || profile?.role === 'super_admin';

  if (isLoading) return <div className="container mx-auto p-6"><EsqueletoDinero className="h-24 w-full" /></div>;

  if (!esPlataforma && !hasAddon('accounting')) {
    return (
      <Bloqueo
        titulo="Dinero"
        cta
        texto={<>Este módulo no está activo en tu plan. La <strong>Contabilidad</strong> viene incluida en el plan <strong>Elite</strong>, o se activa como módulo aparte.</>}
      />
    );
  }

  const visibles = DINERO_TABS.filter((t) => isModuleEnabled(t.moduleKey));
  if (visibles.length === 0) {
    return <Bloqueo titulo="Dinero" texto="Este módulo está apagado para tu escuela. Escríbenos si necesitas que lo activemos." />;
  }

  const tab: DineroTabKey = visibles.some((t) => t.key === valores.tab) ? (valores.tab as DineroTabKey) : visibles[0].key;

  return (
    <div className="container mx-auto space-y-4 p-4 md:p-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Wallet className="h-6 w-6 text-primary" aria-hidden /> Dinero
        </h1>
      </div>
      <DineroTabs tabs={visibles} activa={tab} onChange={(key) => set({ tab: key })} />
      <div role="tabpanel" id="dinero-panel" aria-labelledby={`dinero-tab-${tab}`}>
        <Suspense fallback={<EsqueletoDinero className="h-40 w-full" />}>
          {tab === 'resumen' && <ResumenTab mes={valores.mes} onMesChange={(mes) => set({ mes })} />}
          {tab === 'movimientos' && <MovimientosTab />}
          {tab === 'por-pagar' && (
            <PorPagarTab filtro={valores.filtro as FiltroPorPagar} onFiltroChange={(filtro) => set({ filtro })} />
          )}
          {tab === 'nomina' && <NominaTab />}
          {tab === 'presupuesto' && <PresupuestoTab />}
          {tab === 'reportes' && <ReportesTab />}
        </Suspense>
      </div>
    </div>
  );
}
