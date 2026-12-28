/**
 * Paquete G · interruptor VITE_FINANZAS_V2 (spec finanzas-v2-front §3 y §6.1).
 *
 * Dos bloques:
 *  - REVERSA (activo desde ya): con VITE_FINANZAS_V2='false' el menú de school / school_admin /
 *    accountant es el de hoy (submenú «Contabilidad» con las 5 rutas /accounting*, sin /dinero).
 *    Es el contrato «diff funcional cero» de §6.4.3; no depende de que el hub exista.
 *  - V2 ENCENDIDA (se activa solo cuando el paquete B aterriza `FINANZAS_V2` en feature-flags.ts y
 *    `/dinero` en navigation.ts): menú con UNA entrada «Dinero» y UNA «Facturación electrónica»,
 *    y `RutaDinero` redirige las 5 rutas viejas conservando la query (o renderiza la página con el flag en false).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ComponentType, ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const SRC = resolve(__dirname, '..');
const leer = (rel: string) => (existsSync(resolve(SRC, rel)) ? readFileSync(resolve(SRC, rel), 'utf8') : '');

/** Lo que el paquete B debe haber dejado para que el bloque «V2 encendida» tenga sentido. */
const FLAG_EN_CODIGO = /export const FINANZAS_V2\b/.test(leer('lib/feature-flags.ts'));
const MENU_CON_DINERO = leer('config/navigation.ts').includes("'/dinero'");
const HUB_LISTO = FLAG_EN_CODIGO && MENU_CON_DINERO;
const RUTA_DINERO_LISTA = existsSync(resolve(SRC, 'components/finanzas/v2/RutaDinero.tsx'));

const RUTAS_VIEJAS = ['/accounting', '/accounting/suppliers', '/accounting/payroll', '/accounting/reports', '/accounting/budget'] as const;
const DESTINO_TAB: Record<(typeof RUTAS_VIEJAS)[number], string> = {
  '/accounting': 'movimientos',
  '/accounting/suppliers': 'por-pagar',
  '/accounting/payroll': 'nomina',
  '/accounting/reports': 'reportes',
  '/accounting/budget': 'presupuesto',
};

interface ItemMenu { title: string; href?: string; addon?: string; moduleKey?: string; submenu?: ItemMenu[] }
type Grupo = { title: string; items: ItemMenu[] };

function aplanar(grupos: Grupo[]): ItemMenu[] {
  const out: ItemMenu[] = [];
  const visitar = (items: ItemMenu[]) => items.forEach((i) => { out.push(i); if (i.submenu) visitar(i.submenu); });
  grupos.forEach((g) => visitar(g.items));
  return out;
}

async function menuCon(flag: 'true' | 'false', rol: 'school' | 'school_admin' | 'accountant',
  hasAddon: (k: string) => boolean = () => true, isModuleEnabled: (k: string) => boolean = () => true) {
  vi.resetModules();
  vi.stubEnv('VITE_FINANZAS_V2', flag);
  flagHolder.valor = flag === 'true'; // el mock de feature-flags (abajo) manda sobre import.meta.env
  const { getNavigationByRole } = await import('@/config/navigation');
  const grupos = (getNavigationByRole as unknown as (...a: unknown[]) => Grupo[])(rol, hasAddon, isModuleEnabled);
  return aplanar(grupos);
}

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe('finanzasV2.flag · reversa: VITE_FINANZAS_V2=false deja el menú de hoy', () => {
  for (const rol of ['school', 'school_admin', 'accountant'] as const) {
    it(`${rol}: sigue el submenú Contabilidad con sus 5 rutas y no aparece /dinero`, async () => {
      const items = await menuCon('false', rol);
      const hrefs = items.map((i) => i.href).filter(Boolean);
      for (const r of RUTAS_VIEJAS) expect(hrefs, `${rol} perdió ${r}`).toContain(r);
      expect(hrefs, `${rol}: /dinero no debe existir con el flag en false`).not.toContain('/dinero');
      expect(items.some((i) => i.title === 'Dinero')).toBe(false);
    });
  }

  it('school conserva «Contabilidad» gateada por el addon accounting y Facturación electrónica por invoicing', async () => {
    const items = await menuCon('false', 'school');
    const conta = items.find((i) => i.title === 'Contabilidad' && i.submenu);
    expect(conta?.addon).toBe('accounting');
    // Hoy (flag en false) Facturación electrónica solo se ve si NO hay accounting (hideIfAddon).
    const soloFe = await menuCon('false', 'school', (k) => k === 'invoicing');
    expect(soloFe.find((i) => i.href === '/facturacion-electronica')?.addon).toBe('invoicing');
    expect(soloFe.some((i) => i.title === 'Contabilidad')).toBe(false);
  });
});

describe.skipIf(!HUB_LISTO)('finanzasV2.flag · V2 encendida (activa cuando aterriza el paquete B: FINANZAS_V2 + /dinero en navigation.ts)', () => {
  for (const rol of ['school', 'school_admin', 'accountant'] as const) {
    it(`${rol}: UNA entrada «Dinero» (/dinero) y ninguna ruta /accounting* en el menú`, async () => {
      const items = await menuCon('true', rol);
      expect(items.filter((i) => i.href === '/dinero')).toHaveLength(1);
      expect(items.find((i) => i.href === '/dinero')?.title).toBe('Dinero');
      expect(items.filter((i) => i.href?.startsWith('/accounting'))).toEqual([]);
      expect(items.some((i) => i.title === 'Contabilidad')).toBe(false);
    });
  }

  for (const rol of ['school', 'school_admin'] as const) {
    it(`${rol}: «Facturación electrónica» queda como entrada propia, UNA sola vez, sin hideIfAddon`, async () => {
      const items = await menuCon('true', rol);
      const fe = items.filter((i) => i.href === '/facturacion-electronica');
      expect(fe).toHaveLength(1);
      expect(fe[0].addon).toBe('invoicing');
      expect((fe[0] as unknown as Record<string, unknown>).hideIfAddon).toBeUndefined();
    });
  }

  it('«Dinero» exige el addon accounting y el módulo finanzas_contabilidad', async () => {
    const dinero = (await menuCon('true', 'school')).find((i) => i.href === '/dinero');
    expect(dinero?.addon).toBe('accounting');
    expect(dinero?.moduleKey).toBe('finanzas_contabilidad');
  });

  it('el accountant conserva «Cambios de plan» y no pierde Dinero', async () => {
    const items = await menuCon('true', 'accountant');
    expect(items.some((i) => i.href === '/school/plan-changes')).toBe(true);
    expect(items.some((i) => i.href === '/dinero')).toBe(true);
  });
});

/* ---------- RutaDinero: redirecciones de las rutas viejas ---------- */
const flagHolder = vi.hoisted(() => ({ valor: true }));
vi.mock('@/lib/feature-flags', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return { ...real, get FINANZAS_V2() { return flagHolder.valor; } };
});

function Destino() {
  const { pathname, search } = useLocation();
  return <div data-testid="destino">{pathname}{search}</div>;
}

const MODULOS_RUTA = import.meta.glob<Record<string, unknown>>('../components/finanzas/v2/RutaDinero.tsx');

async function montarRuta(ruta: string, flag: boolean): Promise<JSX.Element> {
  flagHolder.valor = flag;
  const cargarRuta = MODULOS_RUTA['../components/finanzas/v2/RutaDinero.tsx'];
  if (!cargarRuta) throw new Error('No existe components/finanzas/v2/RutaDinero.tsx');
  const { RutaDinero } = (await cargarRuta()) as unknown as { RutaDinero: ComponentType<{ children: ReactNode }> };
  const base = ruta.split('?')[0];
  return (
    <MemoryRouter initialEntries={[ruta]}>
      <Routes>
        <Route path={base} element={<RutaDinero><div data-testid="pagina-clasica">clásica</div></RutaDinero>} />
        <Route path="/dinero" element={<Destino />} />
      </Routes>
    </MemoryRouter>
  );
}

describe.skipIf(!RUTA_DINERO_LISTA)('finanzasV2.flag · RutaDinero (activa cuando existe components/finanzas/v2/RutaDinero.tsx, paquete B)', () => {
  beforeEach(() => { flagHolder.valor = true; });

  for (const r of RUTAS_VIEJAS) {
    it(`flag activo: ${r}?x=1 redirige a /dinero?tab=${DESTINO_TAB[r]} conservando la query`, async () => {
      render(await montarRuta(`${r}?x=1`, true));
      const destino = (await screen.findByTestId('destino')).textContent ?? '';
      expect(destino).toContain('/dinero');
      expect(destino).toContain(`tab=${DESTINO_TAB[r]}`);
      expect(destino).toContain('x=1');
    });

    it(`flag en false: ${r} muestra la página de siempre, sin redirigir`, async () => {
      render(await montarRuta(r, false));
      expect(await screen.findByTestId('pagina-clasica')).toBeTruthy();
      expect(screen.queryByTestId('destino')).toBeNull();
    });
  }
});
