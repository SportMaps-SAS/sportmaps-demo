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
  await page.getByPlaceholder('tu@correo.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: /Entrar ahora/i }).click();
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
 * Finanzas V2 · Resumen y Reportes (spec §2.2, §6.2 casos 3). Solo lectura.
 */
const RED_RPC = /\/rest\/v1\/(rpc\/|supplier_bills|payroll_|expenses)/;

test.describe('Resumen y Reportes (escritorio)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.beforeEach(async ({ page }) => { await entrar(page); });

  test('las 4 tarjetas del Resumen son enlaces a su detalle con el mes correcto', async ({ page }) => {
    await irADinero(page);
    const destinos: Array<{ sel: string; url: RegExp }> = [
      { sel: 'a[href*="tab=movimientos"][href*="tipo=ingreso"]', url: /tab=movimientos.*tipo=ingreso|tipo=ingreso.*tab=movimientos/ },
      { sel: 'a[href*="tab=movimientos"][href*="tipo=gasto"]', url: /tab=movimientos.*tipo=gasto|tipo=gasto.*tab=movimientos/ },
      { sel: 'a[href*="tab=reportes"]', url: /tab=reportes/ },
      { sel: 'a[href*="tab=por-pagar"][href*="filtro=semana"]', url: /tab=por-pagar.*filtro=semana|filtro=semana.*tab=por-pagar/ },
    ];
    for (const d of destinos) {
      await irADinero(page);
      const enlace = page.locator(d.sel).first();
      await expect(enlace, 'no hay tarjeta enlazada a ' + d.sel).toBeVisible({ timeout: 20_000 });
      const href = (await enlace.getAttribute('href')) ?? '';
      if (!/filtro=semana/.test(href)) expect(href, 'la tarjeta no lleva ?mes=AAAA-MM').toMatch(/mes=\d{4}-\d{2}/);
      await enlace.click();
      await expect(page).toHaveURL(d.url);
    }
  });

  test('la frase de atención del Resumen existe y no usa vocabulario viejo', async ({ page }) => {
    await irADinero(page);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const texto = await page.locator('main').first().innerText();
    expect(texto).toMatch(/(Esta semana|por revisar|Todo en orden|al día)/i);
    expect(texto).not.toMatch(PROHIBIDAS);
  });

  test('red caída en las RPC: el Resumen muestra «No se pudo cargar… Reintentar», ningún monto, y se recupera', async ({ page }) => {
    await page.route(RED_RPC, (r) => r.abort());
    await irADinero(page);
    await expect(page.getByText(/No se pudo cargar/i).first()).toBeVisible({ timeout: 20_000 });
    const botones = page.getByRole('button', { name: /Reintentar/i });
    expect(await botones.count()).toBeGreaterThan(0);
    // Ninguna tarjeta enseña un monto ni «$0» mientras falla.
    const tarjetas = page.locator('a[href*="tab="]');
    for (let i = 0; i < (await tarjetas.count()); i++) {
      expect(await tarjetas.nth(i).innerText()).not.toMatch(/\$\s*\d/);
    }
    await page.unroute(RED_RPC);
    for (let i = 0; i < 6 && (await botones.count()) > 0; i++) await botones.first().click({ timeout: 3000 }).catch(() => undefined); // cada bloque trae su «Reintentar»
    await expect(page.getByText(/No se pudo cargar/i)).toHaveCount(0, { timeout: 25_000 });
  });

  test('Reportes: se llama «Resultado del año», con filtro de periodo en la URL, sin «Estado de resultados»', async ({ page }) => {
    await irADinero(page, '?tab=reportes&mes=2026-11');
    await expect(pestana(page, 'Reportes')).toHaveAttribute('aria-selected', 'true');
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const texto = await page.locator('main').first().innerText();
    expect(texto).toMatch(/Resultado del (mes|año)/i);
    expect(texto).not.toMatch(/Estado de resultados/i);
    await page.reload();
    await expect(page).toHaveURL(/mes=2026-11/);
  });

  test('Presupuesto: carga; con el «ejecutado» caído muestra error visible, nunca $0', async ({ page }) => {
    await page.route(/\/rest\/v1\/(rpc\/|payroll_|budgets|expenses|cash_ledger)/, (r) => r.abort());
    await irADinero(page, '?tab=presupuesto');
    await expect(page.getByText(/No se pudo cargar/i).first()).toBeVisible({ timeout: 20_000 });
    expect(await page.locator('main').first().innerText()).not.toMatch(/\$\s*0(?![\d.,])/);
  });
});
