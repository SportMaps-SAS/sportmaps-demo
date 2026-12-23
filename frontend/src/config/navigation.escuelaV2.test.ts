/**
 * El menú V2 de la escuela REAGRUPA, no quita: para cada rol de escuela y cada
 * combinación de gates, el V2 debe ofrecer exactamente los mismos destinos que
 * el menú clásico. Si esta prueba falla, el V2 le está quitando (o regalando)
 * una pantalla a alguien.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NavGroup, NavItem, NavRole } from './navigation';
import { MODULE_CATALOG, type ModuleKey } from './module-catalog';
import { ADDONS, type AddonKey } from './saas-plans';

const ROLES = ['school', 'school_admin'] as NavRole[];
const MODULOS = Object.keys(MODULE_CATALOG) as ModuleKey[];
const ADDON_KEYS = Object.keys(ADDONS) as AddonKey[];

interface Gates {
  addon: (k: AddonKey) => boolean;
  modulo: (k: ModuleKey) => boolean;
  tienda: boolean;
}

const TODO: Gates = { addon: () => true, modulo: () => true, tienda: true };

const ESCENARIOS: Array<[string, Gates]> = [
  ['todo prendido', TODO],
  ['sin addons y tienda apagada', { addon: () => false, modulo: () => true, tienda: false }],
  ['todos los módulos apagados', { addon: () => true, modulo: () => false, tienda: true }],
  ['solo tienda apagada', { ...TODO, tienda: false }],
  ...MODULOS.map((m): [string, Gates] => [`módulo ${m} apagado`, { ...TODO, modulo: (k) => k !== m }]),
  ...ADDON_KEYS.map((a): [string, Gates] => [`addon ${a} ausente`, { ...TODO, addon: (k) => k !== a }]),
];

type GetNav = typeof import('./navigation').getNavigationByRole;

async function cargar(finanzasV2: boolean): Promise<GetNav> {
  vi.resetModules();
  vi.doMock('@/lib/feature-flags', async (orig) => ({ ...(await orig<Record<string, unknown>>()), FINANZAS_V2: finanzasV2 }));
  return (await import('./navigation')).getNavigationByRole;
}

const aplanar = (xs: readonly NavItem[]): NavItem[] => xs.flatMap((i) => [i, ...(i.submenu ? aplanar(i.submenu) : [])]);
const hrefs = (gs: readonly NavGroup[]): string[] =>
  aplanar(gs.flatMap((g) => g.items)).map((i) => i.href).filter((h): h is string => !!h).sort();

afterEach(() => { vi.doUnmock('@/lib/feature-flags'); });

describe.each([true, false])('menú V2 de la escuela (FINANZAS_V2=%s)', (finanzasV2) => {
  it.each(ROLES)('%s: mismos destinos que el clásico en cada escenario de gates', async (rol) => {
    const get = await cargar(finanzasV2);
    for (const [nombre, g] of ESCENARIOS) {
      const clasico = hrefs(get(rol, g.addon, g.modulo, g.tienda));
      const v2 = hrefs(get(rol, g.addon, g.modulo, g.tienda, undefined, false, true));
      expect(v2, `${rol} · ${nombre}`).toEqual(clasico);
    }
  });

  it.each(ROLES)('%s: ningún destino aparece dos veces', async (rol) => {
    const get = await cargar(finanzasV2);
    const v2 = hrefs(get(rol, TODO.addon, TODO.modulo, TODO.tienda, undefined, false, true));
    expect(v2.filter((h, i) => v2.indexOf(h) !== i)).toEqual([]);
  });
});

describe('forma del menú V2', () => {
  it.each(ROLES)('%s: los módulos de primer nivel, en este orden', async (rol) => {
    const get = await cargar(true);
    const grupos = get(rol, TODO.addon, TODO.modulo, TODO.tienda, undefined, false, true);
    expect(grupos).toHaveLength(1);
    expect(grupos[0].items.map((i) => i.title)).toEqual([
      'Hoy', 'Deportistas', 'Entrenadores', 'Asistencia', 'Calendario', 'Cobros', 'WhatsApp', 'Escuela', 'Configuración',
    ]);
  });

  it('Hoy y Configuración son enlaces directos; el resto, módulos con hijos', async () => {
    const get = await cargar(true);
    const items = get('school', TODO.addon, TODO.modulo, TODO.tienda, undefined, false, true)[0].items;
    const por = Object.fromEntries(items.map((i) => [i.title, i]));
    expect(por['Hoy'].href).toBe('/dashboard');
    expect(por['Configuración'].href).toBe('/settings');
    for (const t of ['Deportistas', 'Entrenadores', 'Asistencia', 'Calendario', 'Cobros', 'WhatsApp', 'Escuela']) {
      expect(por[t].href, t).toBeUndefined();
      expect(por[t].submenu?.length, t).toBeGreaterThan(0);
    }
  });

  it('las decisiones del lienzo: Planes en Cobros, Dotación en Escuela, Personal en Escuela', async () => {
    const get = await cargar(true);
    const items = get('school', TODO.addon, TODO.modulo, TODO.tienda, undefined, false, true)[0].items;
    const hijos = (t: string) => (items.find((i) => i.title === t)?.submenu ?? []).map((i) => i.href);
    expect(hijos('Cobros')).toContain('/offerings');
    expect(hijos('Escuela')).toEqual(expect.arrayContaining(['/school/equipment', '/staff']));
    expect(hijos('Deportistas')).toContain('/carnets-constancias');
  });

  it('una escuela sin cobros y sin tienda sigue viendo todo lo demás (sin módulos vacíos)', async () => {
    const get = await cargar(true);
    const sinAddons: Gates = { addon: () => false, modulo: () => true, tienda: false };
    const items = get('school_admin', sinAddons.addon, sinAddons.modulo, sinAddons.tienda, undefined, false, true)[0].items;
    for (const i of items) if (!i.href) expect(i.submenu?.length, i.title).toBeGreaterThan(0);
  });
});
