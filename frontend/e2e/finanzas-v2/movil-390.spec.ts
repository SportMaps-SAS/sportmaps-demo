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

const sinScrollHorizontal = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
// ───────── fin del preludio ─────────

/**
 * Finanzas V2 · móvil 390x844 (spec §2.5, §6.2 caso 4). Solo lectura (abre y cierra hojas, no guarda nada).
 * Criterios: tarjetas en vez de tabla, sin scroll horizontal, objetivos táctiles >= 44x44, hojas inferiores,
 * el botón flotante no tapa la barra inferior.
 */
const MIN_TACTIL = 44;

test.describe('Dinero en móvil 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test.beforeEach(async ({ page }) => { await entrar(page); });

  for (const t of TABS) {
    test('«' + t.nombre + '»: sin scroll horizontal y sin tabla (tarjetas)', async ({ page }) => {
      await irADinero(page, '?tab=' + t.clave);
      await page.waitForLoadState('networkidle').catch(() => undefined);
      expect(await sinScrollHorizontal(page), 'hay scroll horizontal en ' + t.nombre).toBe(true);
      expect(await page.locator('main table:visible').count(), 'hay <table> visible a 390 px en ' + t.nombre).toBe(0);
    });

    test('«' + t.nombre + '»: cada botón, enlace y pestaña tocable mide al menos 44x44', async ({ page }) => {
      await irADinero(page, '?tab=' + t.clave);
      await page.waitForLoadState('networkidle').catch(() => undefined);
      const pequenos = await page.locator('main button:visible, main [role="tab"]:visible, main a:visible, main input:visible, main select:visible').evaluateAll(
        (els, min) => els
          .map((el) => {
            const r = el.getBoundingClientRect();
            const texto = (el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 40);
            return { texto, w: Math.round(r.width), h: Math.round(r.height), enParrafo: !!el.closest('p, li > span') && el.tagName === 'A' };
          })
          .filter((e) => !e.enParrafo && (e.w < min || e.h < min)),
        MIN_TACTIL,
      );
      expect(pequenos, 'objetivos táctiles menores de 44 px en ' + t.nombre).toEqual([]);
    });
  }

  test('la tira de pestañas deja visible la pestaña activa (se centra al abrir)', async ({ page }) => {
    await irADinero(page, '?tab=reportes');
    const caja = await pestana(page, 'Reportes').boundingBox();
    expect(caja, 'la pestaña Reportes no tiene caja').not.toBeNull();
    expect(caja!.x).toBeGreaterThanOrEqual(0);
    expect(caja!.x + caja!.width).toBeLessThanOrEqual(390 + 1);
  });

  test('Movimientos: «Registrar gasto» abre una HOJA INFERIOR (no un diálogo centrado) y no tapa la barra inferior', async ({ page }) => {
    await irADinero(page, '?tab=movimientos');
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const fab = page.getByRole('button', { name: /Registrar gasto/i }).first();
    test.skip(!(await fab.isVisible().catch(() => false)), 'No hay botón Registrar gasto (¿cuenta de solo lectura?).');

    // Safe-area: el botón flotante queda por encima de la barra de navegación inferior, si existe.
    const barra = page.locator('nav:visible').last();
    const cajaFab = await fab.boundingBox();
    const cajaBarra = await barra.boundingBox().catch(() => null);
    if (cajaFab && cajaBarra && cajaBarra.y > 400) {
      expect(cajaFab.y + cajaFab.height, 'el botón flotante tapa la barra inferior').toBeLessThanOrEqual(cajaBarra.y + 1);
    }

    await fab.click();
    const hoja = page.getByRole('dialog').last();
    await expect(hoja).toBeVisible();
    const cajaHoja = await hoja.boundingBox();
    expect(cajaHoja).not.toBeNull();
    // Hoja inferior: pegada al borde de abajo y a todo el ancho.
    expect(cajaHoja!.y + cajaHoja!.height, 'la hoja no está pegada abajo (¿es un Dialog centrado?)').toBeGreaterThanOrEqual(844 - 4);
    expect(cajaHoja!.width).toBeGreaterThanOrEqual(380);
    // Cerrar sin guardar.
    await page.keyboard.press('Escape');
    await expect(hoja).toBeHidden();
  });

  test('modo claro y oscuro: el Resumen no pierde legibilidad (captura de evidencia, sin aserción visual)', async ({ page }, info) => {
    for (const esquema of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: esquema });
      await irADinero(page);
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await info.attach('resumen-390-' + esquema, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    }
  });
});
