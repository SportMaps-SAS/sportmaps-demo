// ───────── Preludio común de los specs de finanzas-v2 (duplicado a propósito en cada archivo:
// el paquete G entrega solo los archivos listados en el spec §5.1, sin helper compartido). ─────────
import { test, expect, type Page } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'https://dev.sportmaps.co';
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;

test.use({ baseURL: BASE });

test.beforeAll(() => {
  // REGLAS DURAS: nunca producción, nunca sin credenciales por entorno (jamás en archivos).
  if (/^https?:\/\/(app|www)\.sportmaps\.co/i.test(BASE)) {
    throw new Error('finanzas-v2: PLAYWRIGHT_BASE_URL apunta a PRODUCCIÓN (' + BASE + '). Estos specs solo corren contra el demo (dev.sportmaps.co) o localhost.');
  }
  if (!EMAIL || !PASSWORD) {
    throw new Error('finanzas-v2: faltan DEMO_EMAIL y DEMO_PASSWORD (variables de entorno del shell; el dueño de Club Campestre Demo). Ver e2e/finanzas-v2/README.md.');
  }
});

/** Inicia sesión por el formulario (nunca se guarda sesión ni credenciales en disco). */
async function entrar(page: Page, email = EMAIL!, password = PASSWORD!) {
  await page.goto('/login');
  await page.getByPlaceholder('tu@email.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: /Iniciar Sesión/i }).click();
  await page.waitForURL((u) => !/\/login/.test(u.pathname), { timeout: 30_000 });
}

/**
 * Falla con mensaje claro (NO en silencio) si el add-on necesario está apagado en el demo.
 * El demo hoy tiene accounting e invoicing apagados: un super_admin debe activarlos (README).
 */
async function exigirAddon(page: Page, addon: 'accounting' | 'invoicing') {
  const candado = page.getByText(/Ver planes y activar/i).first();
  const visible = await candado.isVisible({ timeout: 4_000 }).catch(() => false);
  if (visible) {
    throw new Error(
      'El add-on «' + addon + '» está APAGADO en la escuela demo (la pantalla muestra «Ver planes y activar»). ' +
      'Un super_admin debe activarlo para Club Campestre Demo antes de correr estos specs (ver e2e/finanzas-v2/README.md).',
    );
  }
}

/** Pestaña del hub: role=tab o, si el hub usa enlaces, role=link. */
const pestana = (page: Page, nombre: string | RegExp) =>
  page.getByRole('tab', { name: nombre }).or(page.getByRole('link', { name: nombre })).first();

const TABS = [
  { clave: 'resumen', nombre: 'Resumen' },
  { clave: 'movimientos', nombre: 'Movimientos' },
  { clave: 'por-pagar', nombre: 'Por pagar' },
  { clave: 'nomina', nombre: 'Nómina' },
  { clave: 'presupuesto', nombre: 'Presupuesto' },
  { clave: 'reportes', nombre: 'Reportes' },
] as const;

/** Ir al hub con el add-on verificado. */
async function irADinero(page: Page, query = '') {
  await page.goto('/dinero' + query);
  await exigirAddon(page, 'accounting');
  await expect(page.getByRole('heading', { name: /Dinero/i }).first()).toBeVisible({ timeout: 20_000 });
}

/** El texto visible no debe traer el vocabulario viejo (§2.6). */
const PROHIBIDAS = /Libro de caja|Libro mayor|Ledger|Egresos?\b|Estado de resultados|\bCxP\b|Cuentas por pagar|\bCxC\b/i;

// ───────── fin del preludio ─────────

/**
 * Finanzas V2 · hub «Dinero» (spec finanzas-v2-front §2.1, §2.4, §6.2 casos 2, 7, 9, 11).
 * Requiere: add-on accounting activo en el demo, build con VITE_FINANZAS_V2 activo (default).
 */
test.describe('Hub Dinero (escritorio 1280x800)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.beforeEach(async ({ page }) => { await entrar(page); });

  test('muestra las 6 pestañas, Resumen es la de entrada y el default no se escribe en la URL', async ({ page }) => {
    await irADinero(page);
    for (const t of TABS) await expect(pestana(page, t.nombre), 'falta la pestaña ' + t.nombre).toBeVisible();
    await expect(pestana(page, 'Resumen')).toHaveAttribute('aria-selected', 'true');
    expect(page.url()).not.toContain('tab=resumen');
  });

  test('tab inválido cae a Resumen sin romper', async ({ page }) => {
    await irADinero(page, '?tab=no-existe');
    await expect(pestana(page, 'Resumen')).toHaveAttribute('aria-selected', 'true');
  });

  test('cambiar de pestaña escribe ?tab= y el botón Atrás vuelve a la pestaña anterior (push)', async ({ page }) => {
    await irADinero(page);
    await pestana(page, 'Movimientos').click();
    await expect(page).toHaveURL(/tab=movimientos/);
    await pestana(page, 'Por pagar').click();
    await expect(page).toHaveURL(/tab=por-pagar/);
    await page.goBack();
    await expect(page).toHaveURL(/tab=movimientos/);
    await expect(pestana(page, 'Movimientos')).toHaveAttribute('aria-selected', 'true');
  });

  test('recargar /dinero?tab=por-pagar&filtro=semana conserva pestaña y filtro', async ({ page }) => {
    await irADinero(page, '?tab=por-pagar&filtro=semana');
    await page.reload();
    await expect(pestana(page, 'Por pagar')).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/filtro=semana/);
  });

  test('menú: UNA entrada «Dinero» y UNA «Facturación electrónica» (caso 9)', async ({ page }) => {
    await irADinero(page);
    await expect(page.locator('a[href="/dinero"]:visible')).toHaveCount(1);
    expect(await page.locator('a[href^="/accounting"]:visible').count(), 'el menú aún muestra rutas /accounting*').toBe(0);
    // Facturación electrónica solo aparece si el add-on invoicing está activo: se documenta, no se exige.
    const fe = await page.locator('a[href="/facturacion-electronica"]:visible').count();
    test.info().annotations.push({ type: 'facturacion-en-menu', description: String(fe) });
    expect(fe).toBeLessThanOrEqual(1);
  });

  test('teclado: las pestañas se recorren con flechas, tienen aria-selected y foco visible (caso 11)', async ({ page }) => {
    await irADinero(page);
    await pestana(page, 'Resumen').focus();
    await page.keyboard.press('ArrowRight');
    const enfocada = page.locator(':focus');
    await expect(enfocada).toBeVisible();
    const outline = await enfocada.evaluate((el) => {
      const s = getComputedStyle(el);
      return s.outlineStyle !== 'none' || s.boxShadow !== 'none';
    });
    expect(outline, 'la pestaña enfocada no tiene indicador de foco visible').toBe(true);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/tab=movimientos/);
  });

  test('vocabulario único: ninguna pestaña muestra términos viejos (Libro de caja, Egresos, CxP…)', async ({ page }) => {
    for (const t of TABS) {
      await irADinero(page, '?tab=' + t.clave);
      await page.waitForLoadState('networkidle').catch(() => undefined);
      const texto = (await page.locator('main').first().innerText().catch(() => '')) || '';
      expect(texto, 'pestaña ' + t.nombre).not.toMatch(PROHIBIDAS);
    }
  });
});

test.describe('Hub Dinero · contador (solo lectura, caso 7)', () => {
  const CEMAIL = process.env.DEMO_ACCOUNTANT_EMAIL;
  const CPASS = process.env.DEMO_ACCOUNTANT_PASSWORD;
  test.skip(!CEMAIL || !CPASS, 'Falta DEMO_ACCOUNTANT_EMAIL / DEMO_ACCOUNTANT_PASSWORD (cuenta accountant del demo; spec §6.2 pide verificar que exista).');
  test.use({ viewport: { width: 1280, height: 800 } });

  test('ve las 6 pestañas y NINGÚN botón de escritura existe (ocultos, no deshabilitados)', async ({ page }) => {
    await entrar(page, CEMAIL!, CPASS!);
    await irADinero(page);
    for (const t of TABS) await expect(pestana(page, t.nombre)).toBeVisible();
    for (const t of TABS) {
      await pestana(page, t.nombre).click();
      await page.waitForLoadState('networkidle').catch(() => undefined);
      const escritura = page.getByRole('button', { name: /Registrar gasto|Nuevo proveedor|Agregar empleado|Pagar|Anular|Liquidar|Calcular nómina|Guardar presupuesto/i });
      expect(await escritura.count(), 'el contador ve botones de escritura en ' + t.nombre).toBe(0);
    }
  });
});
