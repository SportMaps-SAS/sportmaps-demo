// ───────── Preludio común de los specs de finanzas-v2 (duplicado a propósito en cada archivo:
// el paquete G entrega solo los archivos listados en el spec §5.1, sin helper compartido). ─────────
import { test, expect, type Page } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'https://dev.sportmaps.co';
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;
/** 'true' | 'false': qué build del demo esperas (VITE_FINANZAS_V2). Vacío = se detecta. */
const V2_ESPERADO = process.env.FINANZAS_V2_ESPERADO;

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
 * Finanzas V2 · rutas viejas y reversa (spec §3.3, §6.2 casos 1 y 10, §6.4.3).
 *
 * Con VITE_FINANZAS_V2 activo, /accounting* redirige a /dinero?tab=… conservando la query.
 * Con VITE_FINANZAS_V2=false (reversa) las URLs de siempre muestran la página clásica y /dinero no está en el menú.
 * Para que NINGUNA de las dos ramas se salte en silencio, declara el build que esperas:
 *   FINANZAS_V2_ESPERADO=true  → exige redirecciones (V2)
 *   FINANZAS_V2_ESPERADO=false → exige página clásica (reversa)
 * Sin la variable, el spec detecta el modo y lo anota; solo se prueba la rama que corresponde.
 */
const VIEJAS = [
  { ruta: '/accounting', tab: 'movimientos' },
  { ruta: '/accounting/suppliers', tab: 'por-pagar' },
  { ruta: '/accounting/payroll', tab: 'nomina' },
  { ruta: '/accounting/reports', tab: 'reportes' },
  { ruta: '/accounting/budget', tab: 'presupuesto' },
] as const;

async function detectarModo(page: Page): Promise<'v2' | 'clasico'> {
  await page.goto('/accounting');
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(2000); // el redirect es del cliente
  const modo = /\/dinero/.test(new URL(page.url()).pathname) ? 'v2' : 'clasico';
  if (V2_ESPERADO && (V2_ESPERADO === 'true') !== (modo === 'v2')) {
    throw new Error('FINANZAS_V2_ESPERADO=' + V2_ESPERADO + ' pero el demo está en modo «' + modo + '» (URL final: ' + page.url() + '). ¿Cambió VITE_FINANZAS_V2 en Vercel?');
  }
  test.info().annotations.push({ type: 'modo-detectado', description: modo });
  return modo;
}

test.describe('Rutas viejas y reversa (escritorio)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.beforeEach(async ({ page }) => { await entrar(page); });

  test('modo V2: las 5 rutas /accounting* redirigen a /dinero?tab=… conservando la query (caso 1)', async ({ page }) => {
    const modo = await detectarModo(page);
    test.skip(modo !== 'v2', 'El demo está en modo clásico (VITE_FINANZAS_V2=false): se prueba la reversa en el test siguiente.');
    for (const v of VIEJAS) {
      await page.goto(v.ruta + '?x=1');
      await exigirAddon(page, 'accounting');
      await expect(page).toHaveURL(new RegExp('/dinero.*tab=' + v.tab));
      await expect(page).toHaveURL(/x=1/);
    }
  });

  test('modo V2: /dinero?tab=… cargado a mano abre la pestaña y el botón Atrás no entra en bucle', async ({ page }) => {
    const modo = await detectarModo(page);
    test.skip(modo !== 'v2', 'Modo clásico: no hay hub.');
    await page.goto('/accounting/payroll?x=1');
    await expect(page).toHaveURL(/tab=nomina/);
    await page.goBack();
    expect(new URL(page.url()).pathname, 'Atrás volvió a la ruta vieja (redirect sin replace → bucle)').not.toBe('/accounting/payroll');
  });

  test('modo clásico (reversa): /accounting* muestra la página de siempre y el menú no tiene «Dinero» (caso 10)', async ({ page }) => {
    const modo = await detectarModo(page);
    test.skip(modo !== 'clasico', 'El demo está en modo V2: la reversa solo se prueba con un build VITE_FINANZAS_V2=false.');
    for (const v of VIEJAS) {
      await page.goto(v.ruta);
      await exigirAddon(page, 'accounting');
      expect(new URL(page.url()).pathname).toBe(v.ruta);
    }
    expect(await page.locator('a[href="/dinero"]:visible').count()).toBe(0);
  });

  test('rutas que NO cambian: /finances y /payments-automation siguen donde estaban', async ({ page }) => {
    for (const ruta of ['/finances', '/payments-automation']) {
      await page.goto(ruta);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(1500);
      expect(new URL(page.url()).pathname, ruta + ' fue redirigida').toBe(ruta);
    }
  });

  test('/facturacion-electronica sigue siendo su propia ruta (no se mete en /dinero)', async ({ page }) => {
    await page.goto('/facturacion-electronica');
    await page.waitForTimeout(1500);
    expect(new URL(page.url()).pathname).toBe('/facturacion-electronica');
  });
});
