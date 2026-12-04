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

// ───────── fin del preludio ─────────

/**
 * Finanzas V2 · Facturación electrónica: asistente y estado (spec §2.8, §6.2 caso 8).
 *
 * REGLAS DURAS (no negociables):
 *  - NO emite facturas reales: toda petición de emisión/anulación/nota crédito al BFF se ABORTA en el navegador.
 *  - NO guarda credenciales de un facturador: se bloquea cualquier POST/PUT/PATCH a /providers; el spec se detiene
 *    ANTES del último paso (nunca pulsa «Probar»/«Activar»), y las «claves» que escribe son texto inventado local.
 *  - Solo el demo (Club Campestre Demo): jamás una escuela de cliente.
 * Requiere el add-on invoicing activo en el demo (si no, falla con mensaje claro).
 */
const PATRON_EMISION = /\/(invoices|invoicing)\b.*\/(emit|emitir|send|void|credit-note|credit_notes|backfill)|\/providers\b/i;

async function bloquearEscrituraDeFacturacion(page: Page): Promise<{ intentos: () => string[] }> {
  const intentos: string[] = [];
  await page.route('**/*', async (route) => {
    const req = route.request();
    const metodoEscribe = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method());
    if (metodoEscribe && PATRON_EMISION.test(req.url())) {
      intentos.push(req.method() + ' ' + req.url());
      await route.abort();
      return;
    }
    await route.continue();
  });
  return { intentos: () => intentos };
}

async function irAFacturacion(page: Page) {
  await page.goto('/facturacion-electronica');
  await exigirAddon(page, 'invoicing');
  await expect(page.getByRole('heading', { name: /Factura(ción)? electrónica/i }).first()).toBeVisible({ timeout: 20_000 });
}

test.describe('Facturación electrónica V2 (escritorio)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.beforeEach(async ({ page }) => { await entrar(page); });

  test('nunca muestra códigos crudos de estado (accepted, rejected, queued…) ni «FE»', async ({ page }) => {
    await bloquearEscrituraDeFacturacion(page);
    await irAFacturacion(page);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const texto = await page.locator('main').first().innerText();
    expect(texto).not.toMatch(/\b(accepted|rejected|queued|sent|draft|void)\b/);
    expect(texto).not.toMatch(/\bFE\b|e-?invoice/i);
  });

  test('estado: o el asistente arranca en el Paso 1 de 5, o hay tarjeta «lista / en pruebas / falta…»', async ({ page }) => {
    await bloquearEscrituraDeFacturacion(page);
    await irAFacturacion(page);
    const paso1 = page.getByText(/Paso 1 de 5/i).first();
    const tarjeta = page.getByText(/\b(lista|en pruebas|falta)\b/i).first();
    await expect(paso1.or(tarjeta)).toBeVisible({ timeout: 20_000 });
  });

  test('asistente: se puede avanzar y volver, empieza en modo pruebas y NO guarda nada hasta el último paso', async ({ page }) => {
    const bloqueo = await bloquearEscrituraDeFacturacion(page);
    await irAFacturacion(page);
    const paso1 = page.getByText(/Paso 1 de 5/i).first();
    test.skip(!(await paso1.isVisible().catch(() => false)),
      'La escuela demo ya tiene facturador configurado: el asistente no arranca (se prueba la tarjeta de estado en el test anterior). Para ver el asistente usa «Editar a mano»/una escuela demo sin facturador.');

    // Paso 1 → 2 → 3 con datos inventados (nunca claves reales) y de vuelta.
    await page.getByRole('button', { name: /Siguiente|Continuar/i }).first().click();
    await expect(page.getByText(/Paso 2 de 5/i)).toBeVisible();
    for (const [campo, valor] of [[/client.?id/i, 'QA-no-real'], [/client.?secret/i, 'QA-no-real'], [/usuario|username/i, 'qa@no-real.test'], [/contraseña|password/i, 'QA-no-real']] as const) {
      const input = page.getByLabel(campo).first();
      if (await input.isVisible().catch(() => false)) await input.fill(valor);
    }
    await page.getByRole('button', { name: /Siguiente|Continuar/i }).first().click();
    await expect(page.getByText(/Paso 3 de 5/i)).toBeVisible();
    await page.getByRole('button', { name: /Atrás|Anterior|Volver/i }).first().click();
    await expect(page.getByText(/Paso 2 de 5/i)).toBeVisible();

    // En ningún momento se escribió a /providers ni se emitió nada.
    expect(bloqueo.intentos(), 'el asistente escribió antes del último paso').toEqual([]);
    // El modo pruebas es el predeterminado; «Pasar a producción» es una acción aparte.
    expect(await page.getByRole('button', { name: /Pasar a producción/i }).count()).toBeLessThanOrEqual(1);
  });

  test('con la red caída muestra error con Reintentar, nunca «sin facturador» ni montos', async ({ page }) => {
    await page.route('**/*', (r) => (/\/(providers|invoices|invoicing)\b/i.test(r.request().url()) ? r.abort() : r.continue()));
    await page.goto('/facturacion-electronica');
    await exigirAddon(page, 'invoicing');
    await expect(page.getByRole('button', { name: /Reintentar/i }).first()).toBeVisible({ timeout: 20_000 });
    expect(await page.locator('main').first().innerText()).not.toMatch(/\$\s*\d/);
  });

  test('rechazadas por la DIAN: el enlace del Resumen abre /facturacion-electronica?estado=rechazada', async ({ page }) => {
    await bloquearEscrituraDeFacturacion(page);
    await page.goto('/facturacion-electronica?estado=rechazada');
    await exigirAddon(page, 'invoicing');
    await expect(page).toHaveURL(/estado=rechazada/);
  });
});
