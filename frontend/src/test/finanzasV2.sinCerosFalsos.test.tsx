/**
 * Paquete G · «sin ceros falsos» (spec finanzas-v2-front §2.3, §6.1 y §6.4.4).
 *
 * Con la red caída (Supabase responde error en cada consulta y `fetch` al BFF rechaza) NINGUNA
 * pestaña V2 puede mostrar un monto ni «$0»: debe mostrar «No se pudo cargar … Reintentar».
 *
 * Cada pestaña se carga con import dinámico y se prueba SOLO si su archivo ya existe
 * (`describe.skipIf`). Si el archivo existe pero no exporta el componente del contrato, el test
 * FALLA con mensaje claro (no se salta en silencio).
 *
 * Supuesto de montaje: las pestañas se renderizan SIN props (`<MovimientosTab />`), dentro de
 * QueryClientProvider + MemoryRouter, con useAuth / useSchoolContext / useEntitlements simulados
 * como un dueño de escuela con todos los add-ons. Si una pestaña exige props, ajustar `PROPS` abajo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ComponentType } from 'react';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const ERROR_RED = { message: 'Failed to fetch (red caída simulada)', code: 'NETWORK' };

vi.mock('@/integrations/supabase/client', () => {
  // Constructor encadenable: cualquier cadena .from().select().eq()… o .rpc() resuelve con error.
  const construir = (): unknown => {
    const alAwait = { data: null, error: { message: 'Failed to fetch (red caída simulada)', code: 'NETWORK' }, count: null };
    const f: unknown = new Proxy(function () { /* callable */ }, {
      get: (_t, prop) => {
        if (prop === 'then') return (res: (v: unknown) => unknown) => Promise.resolve(alAwait).then(res);
        return f;
      },
      apply: () => f,
    });
    return f;
  };
  const supabase = {
    from: () => construir(),
    rpc: () => construir(),
    functions: { invoke: async () => ({ data: null, error: { message: 'Failed to fetch' } }) },
    storage: { from: () => construir() },
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      getUser: async () => ({ data: { user: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: () => undefined,
  };
  return { supabase };
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-1', email: 'dueno@demo.test' },
    profile: { id: 'u-1', role: 'school', full_name: 'Dueño Demo' },
    realRole: 'school', session: { access_token: 'x' }, loading: false,
    roleContexts: [], activeRoleContext: null, needsRoleChoice: false,
  }),
}));

vi.mock('@/hooks/useSchoolContext', () => ({
  useSchoolContext: () => ({
    schoolId: 'school-1', schoolName: 'Club Demo', currentUserRole: 'school', schoolType: 'academy',
    availableSchools: [], activeBranchId: null, isGlobalAdmin: true, schoolSettings: null,
  }),
}));

vi.mock('@/hooks/useEntitlements', () => ({
  useEntitlements: () => ({ hasAddon: () => true, isModuleEnabled: () => true, loading: false, isLoading: false }),
}));

vi.mock('@/hooks/useCanManageFinances', () => ({ useCanManageFinances: () => true }));

// import.meta.glob no falla si el archivo aún no existe (un import literal sí rompería la suite).
const MODULOS = import.meta.glob<Record<string, unknown>>([
  '../components/finanzas/v2/*/*Tab.tsx',
  '../pages/FacturacionElectronicaV2Page.tsx',
]);
const cargar = (rutaSinSrc: string): Promise<Record<string, unknown>> => {
  const hit = MODULOS[`../${rutaSinSrc}.tsx`];
  if (!hit) throw new Error(`No existe ${rutaSinSrc}.tsx`);
  return hit();
};

interface Contrato { nombre: string; archivo: string; exportado: string; carga: () => Promise<Record<string, unknown>> }

const CONTRATOS: Contrato[] = [
  { nombre: 'Movimientos', archivo: 'components/finanzas/v2/movimientos/MovimientosTab.tsx', exportado: 'MovimientosTab', carga: () => cargar('components/finanzas/v2/movimientos/MovimientosTab') },
  { nombre: 'Por pagar', archivo: 'components/finanzas/v2/porpagar/PorPagarTab.tsx', exportado: 'PorPagarTab', carga: () => cargar('components/finanzas/v2/porpagar/PorPagarTab') },
  { nombre: 'Nómina', archivo: 'components/finanzas/v2/nomina/NominaTab.tsx', exportado: 'NominaTab', carga: () => cargar('components/finanzas/v2/nomina/NominaTab') },
  { nombre: 'Resumen', archivo: 'components/finanzas/v2/resumen/ResumenTab.tsx', exportado: 'ResumenTab', carga: () => cargar('components/finanzas/v2/resumen/ResumenTab') },
  { nombre: 'Presupuesto', archivo: 'components/finanzas/v2/presupuesto/PresupuestoTab.tsx', exportado: 'PresupuestoTab', carga: () => cargar('components/finanzas/v2/presupuesto/PresupuestoTab') },
  { nombre: 'Reportes', archivo: 'components/finanzas/v2/reportes/ReportesTab.tsx', exportado: 'ReportesTab', carga: () => cargar('components/finanzas/v2/reportes/ReportesTab') },
  { nombre: 'Facturación electrónica (página)', archivo: 'pages/FacturacionElectronicaV2Page.tsx', exportado: 'FacturacionElectronicaV2Page', carga: () => cargar('pages/FacturacionElectronicaV2Page') },
];

/** Props por pestaña si alguna las exige (el contrato del spec no las define). */
const PROPS: Record<string, Record<string, unknown>> = {};

const SRC = resolve(__dirname, '..');
/** Un monto: «$» seguido de dígito (incluye «$0», «$ 1.250.000»). */
const MONTO = /\$\s*\d/;

function montar(Componente: ComponentType<Record<string, unknown>>, props: Record<string, unknown>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <Componente {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch (red caída simulada)'); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('finanzasV2.sinCerosFalsos · autoprueba', () => {
  it('el patrón de monto detecta «$0» y «$ 1.250.000» y no el texto de error', () => {
    expect(MONTO.test('Total $0')).toBe(true);
    expect(MONTO.test('$ 1.250.000')).toBe(true);
    expect(MONTO.test('No se pudo cargar los movimientos. Esto no significa que no haya datos.')).toBe(false);
    expect(ERROR_RED.code).toBe('NETWORK');
  });
});

for (const c of CONTRATOS) {
  const existe = existsSync(resolve(SRC, c.archivo));
  describe.skipIf(!existe)(`finanzasV2.sinCerosFalsos · ${c.nombre} (activa cuando existe ${c.archivo})`, () => {
    it('con la red caída no muestra «$0» ni ningún monto, y ofrece Reintentar', async () => {
      const mod = await c.carga();
      const Componente = (mod[c.exportado] ?? (c.exportado.endsWith('Page') ? mod.default : undefined)) as ComponentType<Record<string, unknown>> | undefined;
      expect(Componente, `${c.archivo} existe pero no exporta «${c.exportado}» (contrato del spec §5.2)`).toBeTypeOf('function');

      const { container } = montar(Componente!, PROPS[c.exportado] ?? {});

      // Esperar a que las consultas fallen: aparece el estado de error de MoneyState.
      const reintentar = await screen.findAllByRole('button', { name: /reintentar/i }, { timeout: 8000 });
      expect(reintentar.length).toBeGreaterThan(0);
      await waitFor(() => expect(screen.getAllByText(/No se pudo cargar/i).length).toBeGreaterThan(0));

      const texto = container.textContent ?? '';
      expect(texto, `«${c.nombre}» mostró un monto con la red caída: ${texto.match(MONTO)?.[0]}`).not.toMatch(MONTO);
      expect(texto).not.toMatch(/\$\s*0\b/);
    });
  });
}
