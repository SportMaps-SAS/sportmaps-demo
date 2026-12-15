// Foto del aviso «Todavía no se puede dar el paz y salvo» en el celular, para los PDF de padres y
// deportistas (el aviso se va antes de la foto del paso en los videos). Requiere las plantillas
// sembradas (corre después de video-padres.mjs o video-deportistas.mjs).
//
//   BASE_URL=http://localhost:3102 node docs/manuales/_src/constancias/foto-paz-y-salvo.mjs
import path from 'node:path';
import { createRequire } from 'node:module';
import { here, ACUDIENTE, DEPORTISTA } from './comun.mjs';

const { chromium } = createRequire(path.join(here, '../../../../frontend/package.json'))('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:3102';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const LIMPIAR = `setInterval(() => { for (const el of document.querySelectorAll('body *')) if (el.childElementCount === 0 && /AMBIENTE DE QA/i.test(el.textContent || '')) (el.closest('div[class*="fixed"],div[class*="sticky"]') || el.parentElement || el).remove(); }, 150);`;

const browser = await chromium.launch();
for (const [correo, quien, carpeta] of [[ACUDIENTE, /Tomás/, 'fotos-padres'], [DEPORTISTA, /^Yo/, 'fotos-deportistas']]) {
  const s = await (await fetch('http://127.0.0.1:54321/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: correo, password: 'Demo2026!' }) })).json();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'es-CO' });
  await ctx.addInitScript((t) => { localStorage.setItem('sb-127-auth-token', t); localStorage.setItem('sm_push_banner_dismissed', '1'); }, JSON.stringify(s));
  await ctx.addInitScript(LIMPIAR);
  const p = await ctx.newPage();
  await p.goto(`${BASE}/my-certificates`);
  await p.getByRole('button', { name: /Pedir una constancia/ }).first().click();
  const d = p.getByRole('dialog').last();
  await d.getByRole('combobox').first().click(); await p.getByRole('option').filter({ hasText: quien }).first().click();
  await d.getByRole('combobox').last().click(); await p.getByRole('option').filter({ hasText: /Paz y salvo/i }).first().click();
  await d.getByRole('button', { name: /^Pedir/ }).last().click();
  await p.getByText('Todavía no se puede dar el paz y salvo').first().waitFor({ timeout: 15000 });
  await p.waitForTimeout(600);
  await p.screenshot({ path: path.join(here, carpeta, 'paz-y-salvo.png') });
  console.log('ok', carpeta);
  await ctx.close();
}
await browser.close();
