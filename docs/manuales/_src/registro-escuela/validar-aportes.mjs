// Validación en el GEMELO de lo que la migración 20261213102103 agrega encima de la
// etapa 1-2 del onboarding de origin: el tipo de organización del registro y
// crear_mi_escuela para /setup/school (registro con Google). 2026-12-01.
//
//   BASE_URL=http://localhost:3102 node docs/manuales/_src/registro-escuela/validar-aportes.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../..');
const { chromium } = createRequire(path.join(repo, 'frontend', 'package.json'))('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:3102';
if (!/localhost|127\.0\.0\.1/.test(BASE)) throw new Error('Solo gemelo local');
const SB = 'http://127.0.0.1:54321';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SHOTS = path.join(here, 'shots-validacion-aportes'); fs.mkdirSync(SHOTS, { recursive: true });
const sql = (q) => execFileSync('docker', ['exec', '-i', 'supabase_db_sportmaps-qa-twin', 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], { input: q, encoding: 'utf8' }).trim();
const CLAVE = 'Tigres2026!'; // solo existe en el gemelo
const CORREO = 'aportes.correo@qa.sportmaps.test';
const GOOGLE = 'aportes.google@qa.sportmaps.test';

function borrar(correo) {
  sql(`begin; set local session_replication_role = replica;
    create temp table u as select id from auth.users where email = '${correo}';
    create temp table s as select id from public.schools where owner_id in (select id from u);
    delete from public.school_settings where school_id in (select id from s);
    delete from public.school_branches where school_id in (select id from s);
    delete from public.school_members where school_id in (select id from s) or profile_id in (select id from u);
    delete from public.school_subscriptions where school_id in (select id from s);
    delete from public.teams where school_id in (select id from s);
    delete from public.analytics_events where user_id in (select id from u);
    delete from public.schools where id in (select id from s);
    delete from public.profiles where id in (select id from u);
    delete from auth.identities where user_id in (select id from u);
    delete from auth.users where id in (select id from u);
    commit;`);
}

let fallas = 0;
const caso = (ok, nombre, detalle = '') => { if (!ok) fallas++; console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${detalle ? ' · ' + detalle : ''}`); };
const login = async (correo) => (await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: correo, password: correo.endsWith('@demo.sportmaps.co') ? 'Demo2026!' : CLAVE }) })).json();
const rpc = async (token, args) => fetch(`${SB}/rest/v1/rpc/crear_mi_escuela`, { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });

borrar(CORREO); borrar(GOOGLE);
const browser = await chromium.launch();

// ── 1 y 2. Registro por correo: sin tipo no deja; con «Club Deportivo» la escuela nace club ──
{
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'es-CO' });
  const p = await ctx.newPage();
  await p.goto(`${BASE}/register`);
  await p.getByPlaceholder('tu@correo.com').fill(CORREO);
  await p.getByPlaceholder('Min. 8 caracteres').fill(CLAVE);
  await p.getByPlaceholder('Ej: Carlos Ortiz').fill('Aportes Correo');
  await p.getByText('Escuela', { exact: true }).first().click();
  await p.getByPlaceholder('Ej: Academy Los Tigres').fill('Club Aportes QA');
  await p.getByRole('combobox').filter({ hasText: /Buscar Deporte/ }).click();
  await p.getByPlaceholder('Filtrar por nombre...').fill('Fútbol');
  await p.getByRole('option', { name: 'Fútbol', exact: true }).click();
  await p.locator('p', { hasText: 'Acepto los' }).locator('xpath=preceding-sibling::div[1]').click();
  await p.getByRole('button', { name: /Crear mi cuenta/ }).click();
  await p.getByText('Elige el tipo de organización').first().waitFor({ timeout: 8000 }).then(() => caso(true, 'sin tipo no deja crear la cuenta'), () => caso(false, 'sin tipo no deja crear la cuenta'));
  await p.screenshot({ path: path.join(SHOTS, '1-sin-tipo.png') });
  const nadie = sql(`select count(*) from auth.users where email = '${CORREO}'`);
  caso(nadie === '0', 'y no se creó la cuenta', `usuarios=${nadie}`);

  await p.getByRole('radio', { name: 'Club Deportivo' }).click();
  await p.screenshot({ path: path.join(SHOTS, '2-con-tipo.png') });
  await p.getByRole('button', { name: /Crear mi cuenta/ }).click();
  await p.waitForURL(/onboarding|dashboard/, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(1500);
  await p.screenshot({ path: path.join(SHOTS, '3-despues-de-crear.png') });
  const fila = sql(`select school_type || '|' || coalesce(array_to_string(sports, ','), '') || '|' || name from public.schools where owner_id = (select id from auth.users where email = '${CORREO}')`);
  caso(fila === 'club|Fútbol|Club Aportes QA', 'por correo la escuela nace con tipo y deporte', fila || '(sin escuela)');
  await ctx.close();
}

// ── 3. Ruta Google: cuenta de escuela SIN escuela → /setup/school con crear_mi_escuela ──
{
  // Mismo estado que deja complete_role_selection tras Google: rol school, sin escuela.
  await fetch(`${SB}/auth/v1/signup`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: GOOGLE, password: CLAVE, data: { full_name: 'Aportes Google', role: 'school' } }) });
  sql(`update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where email = '${GOOGLE}'`);
  const antes = sql(`select count(*) from public.schools where owner_id = (select id from auth.users where email = '${GOOGLE}')`);
  caso(antes === '0', 'la cuenta de Google arranca sin escuela', `escuelas=${antes}`);
  const ses = await login(GOOGLE);

  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'es-CO' });
  await ctx.addInitScript((t) => localStorage.setItem('sb-127-auth-token', t), JSON.stringify(ses));
  const p = await ctx.newPage();
  await p.goto(`${BASE}/dashboard`);
  await p.waitForURL(/setup\/school/, { timeout: 30000 }).then(() => caso(true, 'el panel lo manda a /setup/school'), () => caso(false, 'el panel lo manda a /setup/school', p.url()));
  await p.getByLabel(/Nombre/).first().fill('Gimnasio Aportes QA');
  await p.getByRole('combobox').first().click();
  await p.getByRole('option', { name: 'Gimnasio/Fitness' }).click();
  const deporte = p.getByRole('combobox').filter({ hasText: /deporte|Buscar/i }).first();
  await deporte.click();
  await p.getByPlaceholder(/Filtrar|Buscar/).first().fill('Natación');
  await p.getByRole('option', { name: 'Natación', exact: true }).click();
  await p.screenshot({ path: path.join(SHOTS, '4-setup-school.png') });
  await p.getByRole('button', { name: /Registrar|Crear|Continuar/ }).last().click();
  await p.waitForURL(/dashboard|onboarding/, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(2000);
  await p.screenshot({ path: path.join(SHOTS, '5-despues-setup.png') });
  const fila = sql(`select s.school_type || '|' || coalesce(array_to_string(s.sports, ','), '') || '|' || (select count(*) from public.school_members m where m.school_id = s.id and m.profile_id = s.owner_id) || '|' || (select count(*) from public.school_branches b where b.school_id = s.id) from public.schools s where s.owner_id = (select id from auth.users where email = '${GOOGLE}')`);
  caso(/^gimnasio\|Natación\|1\|[1-9]/.test(fila), 'crear_mi_escuela: tipo, deporte, membresía de dueño y sede en una sola llamada', fila || '(sin escuela)');
  await ctx.close();

  const r = await rpc(ses.access_token, { p_nombre: 'Otra', p_tipo: 'club', p_deporte: 'Tenis' });
  const t = await r.text();
  caso(!r.ok && t.includes('Ya tienes una academia registrada'), 'un segundo intento no crea otra escuela', `${r.status}`);
  const total = sql(`select count(*) from public.schools where owner_id = (select id from auth.users where email = '${GOOGLE}')`);
  caso(total === '1', 'sigue habiendo una sola escuela', total);
}

// ── 4. Alcance: otros roles y sin sesión no pueden ──
{
  const papa = await login('mherrera@demo.sportmaps.co');
  const r = await rpc(papa.access_token, { p_nombre: 'Escuela del papá', p_tipo: 'club' });
  caso(!r.ok && (await r.text()).includes('Tu cuenta no es de escuela'), 'un acudiente no puede crear escuela', `${r.status}`);
  const anon = await fetch(`${SB}/rest/v1/rpc/crear_mi_escuela`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_nombre: 'X', p_tipo: 'club' }) });
  caso(anon.status === 401 || anon.status === 403 || anon.status === 404, 'sin sesión no hay EXECUTE', `${anon.status}`);
  const malo = sql(`select count(*) from public.schools where name in ('Escuela del papá', 'X', 'Otra')`);
  caso(malo === '0', 'no quedó ninguna escuela intrusa', malo);
}

await browser.close();
console.log(fallas ? `\n${fallas} falla(s)` : '\nTodo OK');
process.exit(fallas ? 1 : 0);
