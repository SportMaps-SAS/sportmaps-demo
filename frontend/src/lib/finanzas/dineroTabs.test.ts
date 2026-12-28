import { describe, expect, it } from 'vitest';
import { DINERO_TABS, DINERO_TAB_DEFAULT, destinoDinero, tabDeRutaVieja } from './dineroTabs';

describe('dineroTabs', () => {
  it('define las 6 pestañas en el orden del spec', () => {
    expect(DINERO_TABS.map((t) => t.label)).toEqual(['Resumen', 'Movimientos', 'Por pagar', 'Nómina', 'Presupuesto', 'Reportes']);
    expect(DINERO_TABS.map((t) => t.key)).toEqual(['resumen', 'movimientos', 'por-pagar', 'nomina', 'presupuesto', 'reportes']);
    expect(DINERO_TAB_DEFAULT).toBe('resumen');
  });

  it('todas usan el módulo finanzas_contabilidad', () => {
    expect(new Set(DINERO_TABS.map((t) => t.moduleKey))).toEqual(new Set(['finanzas_contabilidad']));
  });

  it.each([
    ['/accounting', 'movimientos'],
    ['/accounting/suppliers', 'por-pagar'],
    ['/accounting/payroll', 'nomina'],
    ['/accounting/reports', 'reportes'],
    ['/accounting/budget', 'presupuesto'],
    ['/accounting/', 'movimientos'],
  ])('ruta vieja %s → %s', (ruta, tab) => {
    expect(tabDeRutaVieja(ruta)).toBe(tab);
  });

  it('rutas que no son viejas no mapean', () => {
    expect(tabDeRutaVieja('/finances')).toBeNull();
    expect(tabDeRutaVieja('/dinero')).toBeNull();
    expect(tabDeRutaVieja('/facturacion-electronica')).toBeNull();
    expect(destinoDinero('/finances')).toBeNull();
  });

  it('destinoDinero conserva la query', () => {
    expect(destinoDinero('/accounting/suppliers')).toBe('/dinero?tab=por-pagar');
    expect(destinoDinero('/accounting', '?mes=2026-11&tipo=gasto')).toBe('/dinero?tab=movimientos&mes=2026-11&tipo=gasto');
    expect(destinoDinero('/accounting/reports', '?tab=x&mes=2026-10')).toBe('/dinero?tab=reportes&mes=2026-10');
  });
});
