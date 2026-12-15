// Capturas para el video de marketing (2026-11-25), contra el GEMELO local con la escuela
// demo «Club Campestre Demo» (is_demo). Modo oscuro, sin la franja de QA.
//
//   BASE_URL=http://localhost:3102 node docs/manuales/_src/marketing-capturas/capturar.mjs [nombre…]
//
// Celular: 390×844 a 3x (como una captura nativa de iPhone). Portátil: 1440×900 a 2x.
// Salida: docs/manuales/marketing/capturas-video-2026-11/NN-nombre.png
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../..');
const { chromium } = createRequire(path.join(repo, 'frontend', 'package.json'))('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:3102';
if (!/localhost|127\.0\.0\.1/.test(BASE)) throw new Error('Solo gemelo local');
const OUT = path.join(repo, 'docs/manuales/marketing/capturas-video-2026-11');
fs.mkdirSync(OUT, { recursive: true });
const SB = 'http://127.0.0.1:54321';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const CLAVE = 'Demo2026!'; // cuentas demo copiadas al gemelo (clonar-demo.mjs)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const DUENO = 'gerencia@demo.sportmaps.co';
export const ENTRENADOR = 'entrenador.futbol@demo.sportmaps.co';
export const ACUDIENTE = 'mherrera@demo.sportmaps.co';
const TOMAS = '7167931e-0798-43e8-a286-d4985b0965b6';

const CEL = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const PC = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

async function sesion(correo) {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: correo, password: CLAVE }) });
  if (!r.ok) throw new Error(`login ${correo}: ${r.status}`);
  return r.json();
}

// Limpieza visual: franja «AMBIENTE DE QA», avisos de instalar la app.
const LIMPIAR = `(() => { const f = () => {
  for (const el of document.querySelectorAll('body *')) if (el.childElementCount === 0 && /AMBIENTE DE QA/i.test(el.textContent || '')) (el.closest('div[class*="fixed"],div[class*="sticky"]') || el.parentElement || el).remove();
}; setInterval(f, 150); })();`;

/** Capturas: nombre, cuenta, dispositivo, ruta, texto que confirma la carga, y acciones previas. */
const CAPTURAS = [
  { n: 1, nombre: 'pagos-admin', quien: DUENO, disp: PC, ruta: '/payments-automation?tab=history', espera: /Pagos recibidos/,
    antes: async (p) => {
      // La tabla queda debajo de la descripción de la pestaña: se baja hasta ella.
      const t = p.locator('table').first(); await t.waitFor({ timeout: 15000 });
      await t.evaluate((e) => e.scrollIntoView({ block: 'start' }));
    } },
  { n: 11, nombre: 'pagos-papa-estados', quien: ACUDIENTE, disp: CEL, ruta: '/my-payments', espera: /Por pagar/ },
  { n: 2, nombre: 'pago-comprobante-ia', quien: DUENO, disp: PC, ruta: '/payments-automation', espera: /Aprobar/,
    antes: async (p) => {
      // El pago de Tomás (julio) trae el comprobante leído por IA (sembrar-gemelo.sql).
      const fila = p.locator('tr').filter({ hasText: '280.000' }).filter({ has: p.getByRole('button', { name: /Aprobar/ }) }).first();
      await fila.getByRole('button', { name: /Aprobar/ }).first().click();
      await p.getByText(/Comprobante \(OCR\)/).first().waitFor({ timeout: 15000 });
    } },
  { n: 3, nombre: 'asistencia', quien: ENTRENADOR, disp: CEL, ruta: '/coach-attendance', espera: /De quién tomas lista/i,
    antes: async (p) => { await p.getByText(/Fútbol — Sub-12/).first().click(); await p.waitForLoadState('networkidle').catch(() => {}); } },
  { n: 4, nombre: 'acceso-huella', quien: DUENO, disp: PC, ruta: '/school/access-control', espera: /Torniquete|Acceso/i },
  { n: 5, nombre: 'app-papas', quien: ACUDIENTE, disp: CEL, ruta: '/dashboard', espera: /Tomás|Sofía/ },
  { n: 6, nombre: 'whatsapp-bot', quien: DUENO, disp: PC, ruta: '/whatsapp?tab=conversaciones', espera: /Conversaciones/,
    antes: async (p) => { const todas = p.getByText(/Ver todas las conversaciones/).first(); if (await todas.count()) await todas.click(); await p.getByText('Mauricio Herrera').first().click(); await p.getByText(/Leí tu comprobante/).first().waitFor({ timeout: 15000 }); } },
  { n: 7, nombre: 'pizarra-tactica', quien: ENTRENADOR, disp: PC, ruta: '/pizarra', espera: /Fútbol — Sub-12/,
    antes: async (p) => {
      await p.getByText(/Fútbol — Sub-12/).first().click(); await p.waitForLoadState('networkidle').catch(() => {}); await sleep(2000);
      const poner = p.getByRole('button', { name: /Poner jugadores/ }).first();
      if (await poner.count()) { await poner.click(); await sleep(2500); }
    } },
  { n: 12, nombre: 'pizarra-3d', quien: ENTRENADOR, disp: PC, ruta: '/pizarra', espera: /Fútbol — Sub-12/,
    antes: async (p) => {
      // Sub-12 con 11 jugadores (sembrar-gemelo.sql) → arranca en 4-3-3; luego «Ver en 3D».
      await p.getByText(/Fútbol — Sub-12/).first().click(); await p.waitForLoadState('networkidle').catch(() => {}); await sleep(2000);
      const poner = p.getByRole('button', { name: /Poner jugadores/ }).first();
      if (await poner.count()) { await poner.click(); await sleep(2500); }
      await p.evaluate(() => { window.__TACTICAL3D_MIN_FPS__ = 0; }); // render por software: que no caiga a 2D
      await p.getByRole('button', { name: /Ver en 3D/ }).first().click();
      await p.locator('canvas').last().waitFor({ timeout: 30000 }); await sleep(4000);
      // «Transmisión TV» deja al arquero fuera del cuadro; CAM3D elige otra cámara.
      const cam = process.env.CAM3D || 'Isométrica';
      await p.getByRole('group', { name: 'Cámara' }).getByRole('button', { name: cam, exact: true }).click();
      await sleep(5000);
    } },
  { n: 8, nombre: 'rendimiento', quien: ACUDIENTE, disp: CEL, ruta: `/children/${TOMAS}/progress`, espera: /Progreso|Rendimiento|Tomás/i },
  { n: 9, nombre: 'factura-electronica', quien: DUENO, disp: PC, ruta: '/facturacion-electronica', espera: /Factura/i,
    antes: async (p) => {
      await p.getByText('Facturas emitidas').first().click(); await sleep(2000);
      // La lista de facturas emitidas va debajo de «Emitir facturas de un periodo».
      const t = p.locator('table').last(); await t.waitFor({ timeout: 15000 });
      await t.evaluate((e) => e.scrollIntoView({ block: 'start' }));
    } },
  { n: 10, nombre: 'dashboard-portatil', quien: DUENO, disp: PC, ruta: '/dashboard', espera: /Panel|Dashboard/i },
];

const pedidos = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
for (const c of CAPTURAS.filter((x) => !pedidos.length || pedidos.includes(x.nombre))) {
  const s = await sesion(c.quien);
  const ctx = await browser.newContext({ ...c.disp, colorScheme: 'dark', locale: 'es-CO', timezoneId: 'America/Bogota' });
  await ctx.addInitScript(([tok]) => {
    try { localStorage.setItem('sb-127-auth-token', tok); localStorage.setItem('theme', 'dark'); localStorage.setItem('sm_push_banner_dismissed', '1'); } catch {}
  }, [JSON.stringify(s)]);
  await ctx.addInitScript(LIMPIAR);
  const p = await ctx.newPage();
  const errores = [];
  p.on('response', (r) => { if (r.status() >= 400 && /\/api\/|\/rest\/|\/rpc\//.test(r.url())) errores.push(`${r.status()} ${r.url().replace(/\?.*/, '').replace(/^https?:\/\/[^/]+/, '')}`); });
  let nota = '';
  try {
    await p.goto(BASE + c.ruta);
    await p.getByText(c.espera).first().waitFor({ timeout: 30000 }).catch(() => { nota = 'no apareció el texto esperado'; });
    await p.waitForLoadState('networkidle').catch(() => {});
    await sleep(1500);
    if (c.antes) await c.antes(p);
    await sleep(1200);
  } catch (e) { nota = e.message.split('\n')[0]; }
  const archivo = path.join(OUT, `${String(c.n).padStart(2, '0')}-${c.nombre}.png`);
  await p.screenshot({ path: archivo });
  console.log(`${String(c.n).padStart(2, '0')} ${c.nombre.padEnd(22)} ${nota || 'ok'}${errores.length ? ' · red: ' + [...new Set(errores)].slice(0, 4).join(', ') : ''}`);
  await ctx.close();
}
await browser.close();
