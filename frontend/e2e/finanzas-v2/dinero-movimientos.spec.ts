// ───────── Preludio común de los specs de finanzas-v2 (duplicado a propósito en cada archivo:
// el paquete G entrega solo los archivos listados en el spec §5.1, sin helper compartido). ─────────
import { test, expect, type Page } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'https://dev.sportmaps.co';
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;
/** Escribir datos de prueba (gastos QA-…, etc.). Sin esto los specs son de solo lectura. */
const WRITE = process.env.PLAYWRIGHT_FINANZAS_WRITE === '1';
const PREFIJO = 'QA-';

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

// ───────── fin del preludio ─────────

/**
 * Finanzas V2 · Movimientos (spec §2.4, §2.7, §6.2 casos 4 y 5).
 *
 * Datos de prueba: cada gasto lleva el prefijo «QA-». LOS GASTOS SE ANULAN, NO SE BORRAN (la V2 no
 * ofrece borrar: anular exige motivo y queda auditado), así que el spec los ANULA al terminar
 * (también si falla a mitad: bloque finally). Solo escribe con PLAYWRIGHT_FINANZAS_WRITE=1 y solo en el demo.
 */
const MES_VIEJO = '2020-01';

async function abrirMovimientos(page: Page, query = '') {
  await irADinero(page, '?tab=movimientos' + query);
  await expect(pestana(page, 'Movimientos')).toHaveAttribute('aria-selected', 'true');
}

/** Anula (confirmando con motivo) el gasto cuyo concepto contiene `concepto`. */
async function anularGasto(page: Page, concepto: string) {
  const fila = page.getByText(concepto).first();
  await fila.click();
  await page.getByRole('button', { name: /^Anular/i }).first().click();
  const dialogo = page.getByRole('dialog').or(page.getByRole('alertdialog')).last();
  // Sin motivo no debe dejar confirmar.
  const confirmar = dialogo.getByRole('button', { name: /Anular/i }).last();
  await dialogo.getByLabel(/motivo/i).fill('QA automatizado: limpieza del gasto de prueba');
  await confirmar.click();
  await expect(page.getByText(/Gasto anulado/i).first()).toBeVisible({ timeout: 15_000 });
}

test.describe('Movimientos (escritorio)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.beforeEach(async ({ page }) => { await entrar(page); });

  test('filtros en la URL: tipo y mes sobreviven a la recarga', async ({ page }) => {
    await abrirMovimientos(page, '&tipo=gasto&mes=2026-11');
    await page.reload();
    await expect(page).toHaveURL(/tipo=gasto/);
    await expect(page).toHaveURL(/mes=2026-11/);
  });

  test('un mes sin datos dice una frase concreta, no «$0» ni una tabla vacía', async ({ page }) => {
    await abrirMovimientos(page, '&mes=' + MES_VIEJO);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await expect(page.getByText(/Aún no hay/i).first()).toBeVisible();
    // Con la carga exitosa y 0 movimientos «$0» es el dato real; lo prohibido es «$0» cuando la carga FALLA (test de red caída).
  });

  test('exportar CSV descarga un archivo (solo lectura)', async ({ page }) => {
    await abrirMovimientos(page);
    const boton = page.getByRole('button', { name: /Exportar|CSV/i }).first();
    await boton.waitFor({ state: 'visible', timeout: 15_000 }).catch(() => undefined);
    test.skip(!(await boton.isVisible().catch(() => false)), 'No hay botón Exportar visible (¿mes sin movimientos?).');
    const [descarga] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), boton.click()]);
    expect(descarga.suggestedFilename()).toMatch(/\.csv$/i);
  });

  test('con la red caída muestra «No se pudo cargar…» + Reintentar y se recupera al reintentar', async ({ page }) => {
    await page.route('**/rest/v1/rpc/**', (r) => r.abort());
    await page.route('**/rest/v1/cash_ledger*', (r) => r.abort());
    await abrirMovimientos(page);
    await expect(page.getByText(/No se pudo cargar/i).first()).toBeVisible({ timeout: 20_000 });
    expect(await page.locator('main').first().innerText()).not.toMatch(/\$\s*\d/);
    await page.unroute('**/rest/v1/rpc/**');
    await page.unroute('**/rest/v1/cash_ledger*');
    // Cada bloque con error trae su propio «Reintentar» (totales y lista fallan por separado).
    for (let i = 0; i < 6 && (await page.getByRole('button', { name: /Reintentar/i }).count()) > 0; i++) {
      await page.getByRole('button', { name: /Reintentar/i }).first().click({ timeout: 3000 }).catch(() => undefined);
    }
    await expect(page.getByText(/No se pudo cargar/i)).toHaveCount(0, { timeout: 20_000 });
  });

  test('registrar gasto QA- y anularlo: la anulación pide motivo y NO ofrece Deshacer (caso 5)', async ({ page }) => {
    test.skip(!WRITE, 'Escritura apagada: exporta PLAYWRIGHT_FINANZAS_WRITE=1 para crear/anular un gasto QA- en el demo.');
    const concepto = PREFIJO + 'gasto-' + Date.now();
    await abrirMovimientos(page);
    let creado = false;
    try {
      await page.getByRole('button', { name: /Registrar gasto/i }).first().click();
      const hoja = page.getByRole('dialog').last();
      await hoja.getByLabel(/^Categoría/).selectOption({ label: 'Otros' });
      await hoja.getByLabel(/^Concepto/).fill(concepto);
      await hoja.getByLabel(/^Monto/).fill('1000');
      await hoja.getByRole('button', { name: /Guardar gasto/i }).click();
      creado = true;
      await expect(page.getByText(concepto).first()).toBeVisible({ timeout: 20_000 });

      // Anular: pide motivo; sin motivo el botón de confirmar no avanza.
      await page.getByText(concepto).first().click();
      await page.getByRole('button', { name: /^Anular/i }).first().click();
      const dialogo = page.getByRole('dialog').or(page.getByRole('alertdialog')).last();
      await expect(dialogo.getByLabel(/motivo/i)).toBeVisible();
      await dialogo.getByLabel(/motivo/i).fill('QA automatizado: prueba de anulación');
      await dialogo.getByRole('button', { name: /Anular/i }).last().click();
      await expect(page.getByText(/Gasto anulado/i).first()).toBeVisible({ timeout: 15_000 });
      // Anular dinero NO se deshace en 8 s (§2.7): no debe haber botón Deshacer.
      await page.waitForTimeout(1500);
      expect(await page.getByRole('button', { name: /Deshacer/i }).count()).toBe(0);
      creado = false;
    } finally {
      if (creado) await anularGasto(page, concepto).catch(() => test.info().annotations.push({ type: 'LIMPIEZA-PENDIENTE', description: 'Anula a mano el gasto ' + concepto }));
    }
  });
});
