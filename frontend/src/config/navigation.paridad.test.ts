/**
 * Red de seguridad del rediseño V2: congela el menú ACTUAL de cada rol en tres
 * escenarios y comprueba que cada enlace apunte a una ruta que existe.
 *
 * Si esta prueba falla después de tocar `navigation.ts`, no es un error: es el
 * aviso de que el menú cambió. Mira la diferencia del snapshot, confirma que es
 * lo que querías (nada que un rol pierda o gane por accidente) y actualízalo
 * con `npx vitest run src/config/navigation.paridad.test.ts -u`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { matchPath } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { getNavigationByRole, type NavItem, type NavRole } from './navigation';
import { destinoRetirada } from '@/lib/v2/retiradas';

const ROLES: NavRole[] = [
  'school', 'school_admin', 'coach', 'parent', 'athlete', 'wellness_professional',
  'store_owner', 'organizer', 'reporter', 'personal_trainer', 'facility_manager', 'admin',
] as NavRole[];

const ESCENARIOS = {
  // Escuela con todo contratado y todo prendido.
  todo: { addon: () => true, modulo: () => true, tienda: true },
  // Escuela sin ningún addon, módulos prendidos, tienda apagada.
  sinAddons: { addon: () => false, modulo: () => true, tienda: false },
  // Escuela con addons, pero el Super Admin apagó todos los módulos.
  modulosApagados: { addon: () => true, modulo: () => false, tienda: true },
} as const;

function aplanar(xs: NavItem[]): NavItem[] {
  return xs.flatMap((i) => [i, ...(i.submenu ? aplanar(i.submenu) : [])]);
}

function menuComoTexto(rol: NavRole, esc: (typeof ESCENARIOS)[keyof typeof ESCENARIOS]): string[] {
  const grupos = getNavigationByRole(rol, esc.addon as never, esc.modulo as never, esc.tienda);
  return grupos.flatMap((g) => aplanar(g.items).map((i) => `${g.title} › ${i.title} → ${i.href ?? '(grupo)'}`));
}

describe('paridad del menú por rol (snapshot)', () => {
  for (const [nombre, esc] of Object.entries(ESCENARIOS)) {
    for (const rol of ROLES) {
      it(`${rol} · ${nombre}`, () => {
        expect(menuComoTexto(rol, esc)).toMatchSnapshot();
      });
    }
  }
});

describe('cada enlace del menú apunta a una ruta que existe', () => {
  const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');
  // `path="*"` es la página 404: haría que cualquier enlace roto «existiera».
  const rutas = [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]).filter((r) => r !== '*');

  const existe = (href: string): boolean => {
    const path = href.split(/[?#]/)[0] || '/';
    if (destinoRetirada(path)) return true; // retirada con redirección
    return rutas.some((r) => !!matchPath({ path: r, end: true }, path) || (r.endsWith('/*') && !!matchPath({ path: r, end: false }, path)));
  };

  it('App.tsx se pudo leer y trae rutas', () => {
    expect(rutas.length).toBeGreaterThan(100);
  });

  it('todos los hrefs de todos los roles y escenarios existen en App.tsx', () => {
    const rotos = new Set<string>();
    for (const esc of Object.values(ESCENARIOS)) {
      for (const rol of ROLES) {
        const grupos = getNavigationByRole(rol, esc.addon as never, esc.modulo as never, esc.tienda);
        for (const i of grupos.flatMap((g) => aplanar(g.items))) {
          if (i.href && !/^https?:/.test(i.href) && !existe(i.href)) rotos.add(`${rol}: ${i.title} → ${i.href}`);
        }
      }
    }
    expect([...rotos].sort()).toEqual([]);
  });
});
