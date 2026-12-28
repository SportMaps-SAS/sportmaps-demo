import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ADDONS, type AddonKey } from './saas-plans';
import { addonEnVenta, addonVisibleParaEscuela } from './addons-venta';
import { UpgradeModal } from '@/components/entitlements/UpgradeModal';

const enVenta = () => (Object.keys(ADDONS) as AddonKey[]).filter(addonEnVenta);

function modalNutricion() {
  return render(
    <MemoryRouter>
      <UpgradeModal open onOpenChange={() => {}} mode="addonRequired" addon="nutrition" currentPlan="start" />
    </MemoryRouter>,
  );
}

describe('addon nutrition fuera de la venta (F0, VITE_ADDON_NUTRICION_VENTA)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('por defecto (flag sin definir) NO se ofrece', () => {
    vi.stubEnv('VITE_ADDON_NUTRICION_VENTA', undefined as unknown as string);
    expect(addonEnVenta('nutrition')).toBe(false);
    expect(enVenta()).not.toContain('nutrition');
  });

  it("cualquier valor distinto de 'true' lo deja oculto", () => {
    for (const v of ['', 'false', '1', 'TRUE']) {
      vi.stubEnv('VITE_ADDON_NUTRICION_VENTA', v);
      expect(addonEnVenta('nutrition')).toBe(false);
    }
  });

  it("con 'true' vuelve a la venta", () => {
    vi.stubEnv('VITE_ADDON_NUTRICION_VENTA', 'true');
    expect(addonEnVenta('nutrition')).toBe(true);
    expect(enVenta()).toContain('nutrition');
  });

  it('los demás addons no cambian con el flag', () => {
    const otros = (Object.keys(ADDONS) as AddonKey[]).filter((k) => k !== 'nutrition');
    vi.stubEnv('VITE_ADDON_NUTRICION_VENTA', 'false');
    expect(enVenta()).toEqual(otros);
    vi.stubEnv('VITE_ADDON_NUTRICION_VENTA', 'true');
    expect(enVenta()).toEqual(Object.keys(ADDONS));
  });

  it('una escuela que YA lo tiene lo sigue viendo en el panel (para apagarlo); el resto no', () => {
    vi.stubEnv('VITE_ADDON_NUTRICION_VENTA', 'false');
    expect(addonVisibleParaEscuela('nutrition', true)).toBe(true);
    expect(addonVisibleParaEscuela('nutrition', false)).toBe(false);
    expect(addonVisibleParaEscuela('tournaments', false)).toBe(true);
  });

  it('el modal de upgrade no ofrece «Activar Nutrición» con el flag por defecto', () => {
    vi.stubEnv('VITE_ADDON_NUTRICION_VENTA', undefined as unknown as string);
    modalNutricion();
    expect(screen.queryByText(/Activar Nutrición/)).toBeNull();
    expect(screen.queryByText(/Activa el módulo Nutrición/)).toBeNull();
  });

  it("el modal de upgrade sí lo ofrece con 'true'", () => {
    vi.stubEnv('VITE_ADDON_NUTRICION_VENTA', 'true');
    modalNutricion();
    expect(screen.getByText(/Activa el módulo Nutrición/)).toBeTruthy();
    expect(screen.getByText(/Activar Nutrición/)).toBeTruthy();
  });
});
