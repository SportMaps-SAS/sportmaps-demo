/**
 * V2 · Ola A — pantallas retiradas (2026-11-26).
 *
 * Fuente: docs/v2-ola-a-inventario-pantallas-sin-uso.md, lista «Retirar que es
 * segura hoy». Cada ruta de aquí:
 *   - en App.tsx redirige (replace) a su destino (`<RutaRetirada>`);
 *   - sale de todos los menús y accesos rápidos (`sinRetiradas`, `rutaVigente`).
 *
 * Flag `VITE_V2A_RETIRAR`: por defecto ACTIVO. Con 'false' todo vuelve a como
 * estaba (la ruta muestra su pantalla vieja y los menús la listan).
 * Este es el ÚNICO lugar que lee el flag.
 *
 * Los archivos de las páginas NO se borran todavía: se borran después del
 * 2026-12-26 si nadie las reclamó.
 *
 * Fuera a propósito: `/vendor/subscribers` (#53). El inventario la daba como
 * «sin menú», pero es un acceso rápido del Inicio del entrenador personal
 * (rol con uso real) y lee un endpoint vivo del BFF (`/recurring/vendor/subscriptions`).
 */
import { matchPath } from 'react-router-dom';

export interface RutaRetiradaDef {
  /** Ruta tal como está en App.tsx (con `/` inicial; admite `:param`). */
  ruta: string;
  /** Destino V2 (o `/dashboard` si no hay reemplazo). Admite los mismos `:param`. */
  destino: string;
  /** # del inventario. */
  n: number;
}

export const RUTAS_RETIRADAS: readonly RutaRetiradaDef[] = [
  // Mock o placeholder
  { n: 18, ruta: '/results-overview', destino: '/results' },
  { n: 21, ruta: '/pickup', destino: '/dashboard' },
  { n: 64, ruta: '/nutrition', destino: '/dashboard' },
  // Huérfanas o reemplazadas
  { n: 74, ruta: '/evaluations', destino: '/coach-attendance' }, // «Evaluar al equipo» vive en Asistencia V2 (/coach/evaluar/:sessionId)
  { n: 98, ruta: '/shop', destino: '/mi-tienda' },
  // Organizador (0 organizadores): ya eran redirecciones
  { n: 86, ruta: '/organizer/dashboard', destino: '/school/tournaments' },
  { n: 87, ruta: '/organizer/events', destino: '/school/tournaments' },
  { n: 88, ruta: '/organizer/calendar', destino: '/school/tournaments' },
  { n: 89, ruta: '/organizer/finances', destino: '/school/tournaments' },
  { n: 90, ruta: '/organizer/reports', destino: '/school/tournaments' },
  { n: 91, ruta: '/organizer/create-event', destino: '/school/tournaments/new' },
  { n: 92, ruta: '/organizer/torneo-rapido', destino: '/school/tournaments/nuevo-rapido' },
  { n: 93, ruta: '/organizer/event/:id', destino: '/school/tournaments/:id' },
  { n: 94, ruta: '/organizer/profile', destino: '/settings' },
  { n: 95, ruta: '/organizer/settings', destino: '/settings' },
  // Alias de store_owner (rol legacy oculto) y /products
  { n: 38, ruta: '/products', destino: '/vendor/products' },
  { n: 39, ruta: '/suppliers', destino: '/inventory' }, // decía «Proveedores» y mostraba el inventario
  { n: 40, ruta: '/categories', destino: '/vendor/products' },
  { n: 41, ruta: '/customers', destino: '/orders' },
  { n: 42, ruta: '/promotions', destino: '/vendor/promotions' }, // decía «Promociones» y mostraba productos; los cupones son /vendor/promotions
  { n: 43, ruta: '/store-reports', destino: '/vendor/dashboard' }, // mostraba los reportes de la ESCUELA; las ventas de la tienda están en el panel
  // Redirecciones viejas
  { n: 35, ruta: '/tienda-escuela', destino: '/tienda-escuela/ajustes' },
  { n: 47, ruta: '/vendor/appointments', destino: '/schedule' },
  { n: 65, ruta: '/athletes', destino: '/pacientes' },
  { n: 66, ruta: '/evaluations/new', destino: '/pacientes' },
  { n: 67, ruta: '/medical-history', destino: '/historias' },
  { n: 68, ruta: '/follow-ups', destino: '/historias' },
];

/** ¿Está activo el retiro? Se evalúa en cada llamada (las pruebas cambian el env). */
export function retiroActivo(): boolean {
  return import.meta.env.VITE_V2A_RETIRAR !== 'false';
}

function soloPath(href: string): string {
  const corte = href.search(/[?#]/);
  const p = corte === -1 ? href : href.slice(0, corte);
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

/** Definición de la ruta retirada que corresponde a `href` (sin mirar el flag). */
export function buscarRetirada(href: string): RutaRetiradaDef | null {
  const path = soloPath(href);
  return RUTAS_RETIRADAS.find((r) => matchPath({ path: r.ruta, end: true }, path)) ?? null;
}

/** Destino de `href` si está retirada y el flag está activo; si no, `null`. */
export function destinoRetirada(href: string): string | null {
  if (!retiroActivo()) return null;
  const def = buscarRetirada(href);
  if (!def) return null;
  const m = matchPath({ path: def.ruta, end: true }, soloPath(href));
  let destino = def.destino;
  for (const [k, v] of Object.entries(m?.params ?? {})) {
    if (v != null) destino = destino.replace(`:${k}`, encodeURIComponent(v));
  }
  return destino;
}

/** ¿`href` apunta a una ruta retirada (con el flag activo)? */
export function estaRetirada(href: string | undefined | null): boolean {
  return !!href && destinoRetirada(href) !== null;
}

/**
 * El href que hay que usar hoy: si está retirada, su destino (conserva `?query`);
 * si no, el mismo href. Para enlaces sueltos (`navigate('/shop')`).
 */
export function rutaVigente(href: string): string {
  const destino = destinoRetirada(href);
  if (destino === null) return href;
  const corte = href.search(/[?#]/);
  return corte === -1 ? destino : destino + href.slice(corte);
}

/** Quita de una lista de ítems de menú los que apuntan a rutas retiradas (recursivo en `submenu`). */
export function sinRetiradas<T extends { href?: string; submenu?: T[] }>(items: T[]): T[] {
  if (!retiroActivo()) return items;
  return items
    .filter((i) => !estaRetirada(i.href))
    .map((i) => (i.submenu ? { ...i, submenu: sinRetiradas(i.submenu) } : i))
    .filter((i) => !i.submenu || i.submenu.length > 0 || !!i.href);
}
