/**
 * Definición de las pestañas del hub «Dinero» (spec finanzas-v2-front §2.1 y §3.3).
 * Sin React: la usan el hub, RutaDinero y los tests.
 */
import type { ModuleKey } from '@/config/module-catalog';

export type DineroTabKey = 'resumen' | 'movimientos' | 'por-pagar' | 'nomina' | 'presupuesto' | 'reportes';

export interface DineroTabDef {
  key: DineroTabKey;
  label: string;
  moduleKey: ModuleKey;
  /** Ruta de la pantalla actual que esta pestaña reemplaza (null si es nueva). */
  rutaVieja: string | null;
}

export const DINERO_TABS: readonly DineroTabDef[] = [
  { key: 'resumen', label: 'Resumen', moduleKey: 'finanzas_contabilidad', rutaVieja: null },
  { key: 'movimientos', label: 'Movimientos', moduleKey: 'finanzas_contabilidad', rutaVieja: '/accounting' },
  { key: 'por-pagar', label: 'Por pagar', moduleKey: 'finanzas_contabilidad', rutaVieja: '/accounting/suppliers' },
  { key: 'nomina', label: 'Nómina', moduleKey: 'finanzas_contabilidad', rutaVieja: '/accounting/payroll' },
  { key: 'presupuesto', label: 'Presupuesto', moduleKey: 'finanzas_contabilidad', rutaVieja: '/accounting/budget' },
  { key: 'reportes', label: 'Reportes', moduleKey: 'finanzas_contabilidad', rutaVieja: '/accounting/reports' },
];

export const DINERO_TAB_DEFAULT: DineroTabKey = 'resumen';
export const DINERO_TAB_KEYS: readonly string[] = DINERO_TABS.map((t) => t.key);

const quitarBarraFinal = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);

/** `/accounting/suppliers` → `por-pagar`; cualquier otra ruta → null. */
export function tabDeRutaVieja(pathname: string): DineroTabKey | null {
  const p = quitarBarraFinal(pathname);
  return DINERO_TABS.find((t) => t.rutaVieja === p)?.key ?? null;
}

/** Destino en el hub para una ruta vieja, conservando la query (`?mes=…`). null si no es una ruta vieja. */
export function destinoDinero(pathname: string, search = ''): string | null {
  const tab = tabDeRutaVieja(pathname);
  if (!tab) return null;
  const params = new URLSearchParams(search);
  params.set('tab', tab);
  // El orden de la URL: tab primero, el resto como venía.
  const resto = new URLSearchParams();
  params.forEach((v, k) => { if (k !== 'tab') resto.append(k, v); });
  const extra = resto.toString();
  return `/dinero?tab=${tab}${extra ? `&${extra}` : ''}`;
}
