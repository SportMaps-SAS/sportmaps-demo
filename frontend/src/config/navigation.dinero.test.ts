import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NavItem } from './navigation';

type Rol = Parameters<typeof import('./navigation').getNavigationByRole>[0];

async function menu(rol: Rol, finanzasV2: boolean, addons: string[] = ['accounting', 'invoicing']) {
  vi.resetModules();
  vi.doMock('@/lib/feature-flags', async (orig) => ({ ...(await orig<Record<string, unknown>>()), FINANZAS_V2: finanzasV2 }));
  const { getNavigationByRole } = await import('./navigation');
  const aplanar = (xs: NavItem[]): NavItem[] => xs.flatMap((i) => [i, ...(i.submenu ? aplanar(i.submenu) : [])]);
  const items = aplanar(getNavigationByRole(rol, (k) => addons.includes(k as string), () => true, true).flatMap((g) => g.items));
  return { items, hrefs: items.map((i) => i.href).filter(Boolean) as string[], titulos: items.map((i) => i.title) };
}

const VIEJAS = ['/accounting', '/accounting/suppliers', '/accounting/payroll', '/accounting/reports', '/accounting/budget'];

afterEach(() => { vi.doUnmock('@/lib/feature-flags'); });

describe('menú con FINANZAS_V2 activo', () => {
  it.each(['school', 'school_admin'] as Rol[])('%s: una entrada Dinero + Facturación aparte, sin Contabilidad', async (rol) => {
    const m = await menu(rol, true);
    expect(m.hrefs).toContain('/dinero');
    expect(m.hrefs.filter((h) => h === '/dinero')).toHaveLength(1);
    expect(m.hrefs).toContain('/facturacion-electronica');
    for (const v of VIEJAS) expect(m.hrefs).not.toContain(v);
    expect(m.titulos).not.toContain('Contabilidad');
  });

  it.each(['school', 'school_admin'] as Rol[])('%s: Facturación sigue visible aunque tenga Contabilidad (ya no hay hideIfAddon)', async (rol) => {
    expect((await menu(rol, true, ['accounting', 'invoicing'])).hrefs).toContain('/facturacion-electronica');
  });

  it.each(['school', 'school_admin'] as Rol[])('%s: sin add-on accounting no ve Dinero pero sí Facturación', async (rol) => {
    const m = await menu(rol, true, ['invoicing']);
    expect(m.hrefs).not.toContain('/dinero');
    expect(m.hrefs).toContain('/facturacion-electronica');
  });

  it('accountant: Dinero + Cambios de plan, sin las 5 rutas viejas', async () => {
    const m = await menu('accountant', true);
    expect(m.hrefs).toContain('/dinero');
    expect(m.hrefs).toContain('/school/plan-changes');
    for (const v of VIEJAS) expect(m.hrefs).not.toContain(v);
  });
});

describe('menú con FINANZAS_V2 en false (idéntico a hoy)', () => {
  it.each(['school', 'school_admin'] as Rol[])('%s: Contabilidad con 5 hijos y sin Dinero', async (rol) => {
    const m = await menu(rol, false);
    expect(m.hrefs).not.toContain('/dinero');
    for (const v of VIEJAS) expect(m.hrefs).toContain(v);
    expect(m.titulos).toContain('Contabilidad');
  });

  it.each(['school', 'school_admin'] as Rol[])('%s: Facturación standalone se oculta si hay accounting (hideIfAddon)', async (rol) => {
    expect((await menu(rol, false, ['accounting', 'invoicing'])).hrefs).not.toContain('/facturacion-electronica');
    expect((await menu(rol, false, ['invoicing'])).hrefs).toContain('/facturacion-electronica');
  });

  it('accountant: las 5 rutas viejas y sin Dinero', async () => {
    const m = await menu('accountant', false);
    expect(m.hrefs).not.toContain('/dinero');
    for (const v of VIEJAS) expect(m.hrefs).toContain(v);
  });
});

describe('roles sin dinero (con el flag en cualquier valor)', () => {
  it.each([true, false])('coach, athlete, parent no ven Dinero ni Contabilidad (flag=%s)', async (flag) => {
    for (const rol of ['coach', 'athlete', 'parent'] as Rol[]) {
      const m = await menu(rol, flag);
      expect(m.hrefs).not.toContain('/dinero');
      for (const v of VIEJAS) expect(m.hrefs).not.toContain(v);
    }
  });
});
