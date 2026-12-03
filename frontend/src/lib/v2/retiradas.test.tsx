import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, renderHook } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  RUTAS_RETIRADAS, retiroActivo, destinoRetirada, rutaVigente, estaRetirada, sinRetiradas,
} from './retiradas';
import { RutaRetirada } from '@/components/v2/RutaRetirada';
import { getNavigationByRole, getVendorNavGroup, type NavItem, type NavRole } from '@/config/navigation';
import { useDashboardConfig } from '@/hooks/useDashboardConfig';
import type { UserRole } from '@/types/dashboard';

const ROLES: NavRole[] = [
  'athlete', 'parent', 'coach', 'school', 'school_admin', 'super_admin', 'wellness_professional',
  'store_owner', 'admin', 'organizer', 'reporter', 'personal_trainer', 'accountant', 'facility_manager',
];

/** Ruta concreta para probar (`:id` → `abc`). */
const concreta = (ruta: string) => ruta.replace(/:([A-Za-z]+)/g, 'abc');

function Donde() {
  const l = useLocation();
  return <p data-testid="donde">{l.pathname + l.search}</p>;
}

function navegarA(ruta: string, url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path={ruta} element={<RutaRetirada><p data-testid="vieja">pantalla vieja</p></RutaRetirada>} />
        <Route path="*" element={<Donde />} />
      </Routes>
    </MemoryRouter>,
  );
}

const aplanar = (items: NavItem[]): NavItem[] => items.flatMap((i) => [i, ...aplanar(i.submenu ?? [])]);

function todosLosHrefsDeMenu(): string[] {
  const hrefs: string[] = [];
  for (const rol of ROLES) {
    for (const g of getNavigationByRole(rol, () => true, () => true, true)) {
      hrefs.push(...aplanar(g.items).map((i) => i.href ?? ''));
    }
  }
  for (const canSellProducts of [true, false]) {
    for (const canSellServices of [true, false]) {
      for (const isSchool of [true, false]) {
        const g = getVendorNavGroup({ canSellProducts, canSellServices, verificationStatus: 'pending', storeEnabled: true, isSchool, storeOpen: true });
        hrefs.push(...aplanar(g.items).map((i) => i.href ?? ''));
      }
    }
  }
  return hrefs.filter(Boolean);
}

function hrefsDelDashboard(): string[] {
  const out: string[] = [];
  for (const rol of ROLES.filter((r) => r !== 'facility_manager') as UserRole[]) {
    const { result } = renderHook(() => useDashboardConfig(rol));
    const c = result.current as unknown as { quickActions?: { href?: string }[]; onboardingSteps?: { href?: string }[] };
    out.push(...(c.quickActions ?? []).map((q) => q.href ?? ''), ...(c.onboardingSteps ?? []).map((q) => q.href ?? ''));
  }
  return out.filter(Boolean);
}

afterEach(() => { vi.unstubAllEnvs(); });

describe('V2-A · lista de retiradas', () => {
  it('son las 27 del inventario (28 menos /vendor/subscribers, que no es segura)', () => {
    expect(RUTAS_RETIRADAS).toHaveLength(27);
    expect(new Set(RUTAS_RETIRADAS.map((r) => r.ruta)).size).toBe(27);
    expect(RUTAS_RETIRADAS.some((r) => r.ruta === '/vendor/subscribers')).toBe(false);
    // ningún destino es a su vez una ruta retirada (sin cadenas de redirección)
    for (const r of RUTAS_RETIRADAS) expect(estaRetirada(concreta(r.destino))).toBe(false);
  });

  it('los 3 alias engañosos de store_owner van a la pantalla que dicen ser', () => {
    expect(destinoRetirada('/suppliers')).toBe('/inventory');
    expect(destinoRetirada('/promotions')).toBe('/vendor/promotions');
    expect(destinoRetirada('/store-reports')).toBe('/vendor/dashboard');
  });

  it('App.tsx envuelve cada ruta retirada en <RutaRetirada>', () => {
    const app = fs.readFileSync(path.resolve(__dirname, '../../App.tsx'), 'utf8');
    for (const r of RUTAS_RETIRADAS) {
      const i = app.indexOf(`<Route path="${r.ruta.slice(1)}" element={`);
      expect(i, r.ruta).toBeGreaterThan(-1);
      expect(app.slice(i, i + 200), r.ruta).toContain('<RutaRetirada>');
    }
  });
});

describe('V2-A · con el flag activo (por defecto)', () => {
  it('el flag está activo si no se define', () => {
    expect(retiroActivo()).toBe(true);
  });

  it.each(RUTAS_RETIRADAS.map((r) => [r.ruta, r.destino]))('%s redirige a %s', (ruta, destino) => {
    navegarA(ruta, concreta(ruta));
    expect(screen.queryByTestId('vieja')).toBeNull();
    expect(screen.getByTestId('donde').textContent).toBe(concreta(destino));
  });

  it('conserva la query al redirigir (wizard del organizador → detalle del torneo)', () => {
    navegarA('/organizer/event/:id', '/organizer/event/e1?formato=liga&nuevo=1');
    expect(screen.getByTestId('donde').textContent).toBe('/school/tournaments/e1?formato=liga&nuevo=1');
  });

  it('ningún menú (todos los roles, Mi tienda / Tu tienda) lista una ruta retirada', () => {
    const malos = todosLosHrefsDeMenu().filter((h) => estaRetirada(h));
    expect(malos).toEqual([]);
  });

  it('ningún acceso rápido ni paso de onboarding del dashboard apunta a una retirada', () => {
    const malos = hrefsDelDashboard().filter((h) => estaRetirada(h));
    expect(malos).toEqual([]);
    expect(hrefsDelDashboard()).toContain('/vendor/products');
  });

  it('rutaVigente cambia los enlaces sueltos y deja el resto igual', () => {
    expect(rutaVigente('/shop')).toBe('/mi-tienda');
    expect(rutaVigente('/shop?product=p1')).toBe('/mi-tienda?product=p1');
    expect(rutaVigente('/products')).toBe('/vendor/products');
    expect(rutaVigente('/vendor/products')).toBe('/vendor/products');
    expect(rutaVigente('/evaluations/new')).toBe('/pacientes');
    expect(rutaVigente('/evaluations')).toBe('/coach-attendance');
    expect(rutaVigente('/coach/evaluar/s1')).toBe('/coach/evaluar/s1');
  });

  it('sinRetiradas poda submenús que quedan vacíos', () => {
    const items = [{ title: 'Padre', submenu: [{ title: 'x', href: '/pickup' }] }, { title: 'ok', href: '/results' }];
    expect(sinRetiradas(items as never[]).map((i: { title: string }) => i.title)).toEqual(['ok']);
  });
});

describe("V2-A · con VITE_V2A_RETIRAR='false' todo vuelve", () => {
  it.each(RUTAS_RETIRADAS.map((r) => [r.ruta]))('%s muestra su pantalla de siempre', (ruta) => {
    vi.stubEnv('VITE_V2A_RETIRAR', 'false');
    navegarA(ruta, concreta(ruta));
    expect(screen.getByTestId('vieja')).toBeTruthy();
  });

  it('los menús y el dashboard vuelven a listarlas y los enlaces no cambian', () => {
    vi.stubEnv('VITE_V2A_RETIRAR', 'false');
    expect(retiroActivo()).toBe(false);
    const hrefs = todosLosHrefsDeMenu();
    for (const h of ['/suppliers', '/categories', '/customers', '/store-reports', '/promotions', '/vendor/appointments']) {
      expect(hrefs, h).toContain(h);
    }
    expect(hrefsDelDashboard()).toContain('/products');
    expect(rutaVigente('/shop')).toBe('/shop');
    expect(destinoRetirada('/pickup')).toBeNull();
  });
});
