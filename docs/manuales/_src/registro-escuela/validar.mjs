// Validación de punta a punta del registro de escuelas (fase 0, 2026-11-23) contra el
// GEMELO local. Entra por /register como una escuela real (sin sesión inyectada).
//
//   BASE_URL=http://localhost:3102 node docs/manuales/_src/registro-escuela/validar.mjs [correo|google]
//
// Cada caso imprime OK / FALLA / HALLAZGO y deja una captura en shots-validacion/.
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
const SHOTS = path.join(here, 'shots-validacion');
fs.mkdirSync(SHOTS, { recursive: true });

const sql = (q) => execFileSync('docker', ['exec', '-i', 'supabase_db_sportmaps-qa-twin', 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], { input: q, encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CLAVE = 'Tigres2026!'; // cuenta de prueba que crea este mismo script en el gemelo

/** Borra (solo en el gemelo) la cuenta de prueba y lo que colgó de ella. */
function borrarCuenta(correo) {
  sql(`begin; set local session_replication_role = replica;
    with u as (select id from auth.users where email = '${correo}'),
         s as (select id from public.schools where owner_id in (select id from u))
    , d1 as (delete from public.invitations where school_id in (select id from s))
    , d2 as (delete from public.school_staff where school_id in (select id from s))
    , d3 as (delete from public.teams where school_id in (select id from s))
    , d4 as (delete from public.offering_plans where school_id in (select id from s))
    , d5 as (delete from public.offerings where school_id in (select id from s))
    , d6 as (delete from public.school_settings where school_id in (select id from s))
    , d7 as (delete from public.school_branches where school_id in (select id from s))
    , d8 as (delete from public.school_members where school_id in (select id from s) or profile_id in (select id from u))
    , d9 as (delete from public.school_subscriptions where school_id in (select id from s))
    , d10 as (delete from public.schools where id in (select id from s))
    , d11 as (delete from public.profiles where id in (select id from u))
    , d12 as (delete from auth.identities where user_id in (select id from u))
    delete from auth.users where id in (select id from u);
    commit;`);
}

const resultados = [];
let n = 0;
async function caso(page, titulo, fn) {
  n++;
  const id = String(n).padStart(2, '0');
  try {
    const nota = await fn();
    const tipo = typeof nota === 'string' && nota.startsWith('HALLAZGO') ? 'HALLAZGO' : 'OK';
    resultados.push({ id, titulo, tipo, nota: nota ?? '' });
    console.log(`${id} ${tipo.padEnd(8)} ${titulo}${nota ? ' — ' + nota : ''}`);
  } catch (e) {
    resultados.push({ id, titulo, tipo: 'FALLA', nota: e.message.split('\n')[0] });
    console.log(`${id} FALLA    ${titulo} — ${e.message.split('\n')[0]}`);
  }
  try { await page.screenshot({ path: path.join(SHOTS, `${id}.png`), fullPage: false }); } catch {}
}
const texto = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ');
const escuela = (correo) => sql(`select s.name, s.school_type, s.sports, s.onboarding_status from schools s join auth.users u on u.id = s.owner_id where u.email = '${correo}'`);

// ── Camino 1: registro por correo ────────────────────────────────────────────
async function porCorreo(page) {
  const CORREO = 'carolina.tigres@demo.sportmaps.co';
  borrarCuenta(CORREO);

  await caso(page, 'Formulario: Escuela sin tipo ni deporte muestra los errores', async () => {
    await page.goto(`${BASE}/register`);
    await page.getByText('Escuela', { exact: true }).first().click(); // tarjeta (div con clic)
    await page.getByRole('button', { name: /Crear mi cuenta/ }).click();
    await sleep(600);
    const errores = ['Elige el tipo de organización', 'El deporte es requerido para academias', 'El nombre es requerido']
      .filter(() => true);
    const vistos = [];
    for (const e of errores) if (await page.getByText(e).count()) vistos.push(e);
    if (vistos.length < 3) throw new Error(`solo se vieron: ${JSON.stringify(vistos)}`);
    return vistos.map((v) => `«${v}»`).join(', ');
  });

  await caso(page, 'Crear cuenta: Academia Los Tigres, Club Deportivo, Fútbol', async () => {
    await page.getByPlaceholder('tu@correo.com').fill(CORREO);
    await page.getByPlaceholder(/Min\. 8 caracteres/).fill(CLAVE);
    await page.getByPlaceholder('Ej: Carlos Ortiz').fill('Carolina Ortiz');
    await page.getByPlaceholder('Ej: Academy Los Tigres').fill('Academia Los Tigres');
    await page.getByRole('radio', { name: 'Club Deportivo' }).click();
    await page.getByRole('combobox').filter({ hasText: /Buscar Deporte/ }).click();
    await page.getByPlaceholder('Filtrar por nombre...').fill('Fútbol');
    await page.getByRole('option', { name: 'Fútbol', exact: true }).first().click();
    const pista = await page.getByText('Lo usaremos para crear tu primer equipo.').count();
    await page.locator('p', { hasText: 'Acepto los' }).locator('xpath=preceding-sibling::div[1]').click(); // casilla (div con clic)
    await page.getByRole('button', { name: /Crear mi cuenta/ }).click();
    await page.waitForURL(/onboarding\/school|dashboard|setup\/school/, { timeout: 30000 });
    await sleep(2500);
    const avisosError = await page.getByText(/Error (en el|de) registro/).count();
    return `${pista ? 'pista nueva visible · ' : 'HALLAZGO: no se ve la pista nueva · '}url ${new URL(page.url()).pathname} · base: ${escuela(CORREO)} · avisos de error: ${avisosError}`;
  });

  await caso(page, 'El asistente arranca en «Tu Sede» (la sede nace sin dirección)', async () => {
    await page.waitForURL(/onboarding\/school/, { timeout: 20000 });
    await page.getByText(/Paso 1 de/).first().waitFor({ timeout: 15000 });
    return await texto(page.getByText(/Paso \d+ de \d+/).first());
  });

  await caso(page, 'Sede: solo dirección (sin ciudad) se rechaza; con ciudad se confirma', async () => {
    await page.getByPlaceholder('Calle 123 #45-67, Barrio Centro').fill('Calle 152 # 58-50, Suba');
    await page.getByRole('button', { name: 'Confirmar Sede' }).click();
    const rechazo = await page.getByText('Ingresa la dirección y la ciudad de tu sede').first().isVisible({ timeout: 4000 }).catch(() => false);
    // Ciudad: el combobox de ciudades.
    const ciudad = page.getByRole('combobox').first();
    await ciudad.click();
    await page.keyboard.type('Bogot');
    await sleep(800);
    await page.getByRole('option', { name: /Bogot/ }).first().click();
    await page.getByRole('button', { name: 'Confirmar Sede' }).click();
    await page.getByText(/Paso 2 de/).first().waitFor({ timeout: 10000 });
    const sede = sql(`select b.address, b.city from school_branches b join schools s on s.id=b.school_id join auth.users u on u.id=s.owner_id where u.email='${CORREO}' and b.is_main`);
    return `${rechazo ? 'sin ciudad: rechazado · ' : 'HALLAZGO: aceptó sin ciudad · '}base: ${sede}`;
  });

  await caso(page, 'Modelo «Ambos» → «Primer Equipo» trae Fútbol precargado', async () => {
    await page.getByText('Ambos', { exact: true }).first().click();
    await page.getByPlaceholder('Ej: Fútbol Sub-15, Natación Iniciación').waitFor({ timeout: 10000 });
    await sleep(1500);
    const deporte = await texto(page.getByRole('combobox').first());
    return /Fútbol/.test(deporte) ? `deporte del equipo: «${deporte}»` : `HALLAZGO: el deporte no vino precargado («${deporte}»)`;
  });

  await caso(page, 'Crear el primer equipo y el primer plan', async () => {
    await page.getByPlaceholder('Ej: Fútbol Sub-15, Natación Iniciación').fill('Fútbol Sub-12');
    const modalidad = page.getByRole('combobox').nth(1);
    if (await modalidad.count() && /Selecciona|modalidad/i.test(await modalidad.innerText().catch(() => ''))) {
      await modalidad.click(); await page.getByRole('option').first().click();
    }
    await page.getByRole('button', { name: /Crear Equipo/ }).click();
    await page.getByPlaceholder('Ej: Mensualidad ilimitada, Paquete 10 clases').waitFor({ timeout: 15000 });
    await page.getByPlaceholder('Ej: Mensualidad ilimitada, Paquete 10 clases').fill('Mensualidad ilimitada');
    await page.getByRole('button', { name: /Crear Plan/ }).click();
    await page.getByPlaceholder('Carlos Rodriguez').waitFor({ timeout: 15000 });
    return sql(`select (select count(*) from teams t join schools s on s.id=t.school_id join auth.users u on u.id=s.owner_id where u.email='${CORREO}') || ' equipo(s), ' ||
      (select count(*) from offering_plans p join schools s on s.id=p.school_id join auth.users u on u.id=s.owner_id where u.email='${CORREO}') || ' plan(es)'`);
  });

  await caso(page, 'Invitar entrenador: queda contratado, invitado y el paso marcado', async () => {
    await page.getByPlaceholder('Carlos Rodriguez').fill('Andrés Vélez');
    await page.getByPlaceholder('coach@email.com').fill('andres.velez.tigres@demo.sportmaps.co');
    await page.getByRole('button', { name: /Invitar Entrenador/ }).click();
    await page.getByText(/Registra a tu primer deportista|Nombre del atleta/).first().waitFor({ timeout: 20000 });
    const aviso = await texto(page.getByText(/Entrenador contratado|sin invitación/).first()).catch(() => '(sin aviso)');
    const base = sql(`select (select count(*) from school_staff x join schools s on s.id=x.school_id join auth.users u on u.id=s.owner_id where u.email='${CORREO}') || ' staff, ' ||
      (select count(*) from invitations i join schools s on s.id=i.school_id join auth.users u on u.id=s.owner_id where u.email='${CORREO}' and i.role_to_assign='coach' and i.status='pending') || ' invitación coach'`);
    return `aviso «${aviso}» · base: ${base}`;
  });

  await caso(page, '«Terminar después» → panel con «Te falta» (sin volver al asistente)', async () => {
    await page.getByRole('button', { name: /Terminar después/ }).click();
    await page.waitForURL(/dashboard/, { timeout: 20000 });
    await page.getByText('Te falta').first().waitFor({ timeout: 20000 });
    await sleep(1500);
    const estado = escuela(CORREO);
    const lista = await texto(page.getByText('Te falta').first().locator('xpath=ancestor::*[self::div or self::section][3]'));
    if (/onboarding\/school/.test(page.url())) throw new Error('volvió al asistente');
    return `base: ${estado} · lista: ${lista.slice(0, 260)}`;
  });

  await caso(page, 'Recargar el panel no lo manda al asistente', async () => {
    await page.reload(); await sleep(4000);
    if (/onboarding\/school/.test(page.url())) throw new Error('la recarga lo mandó al asistente');
    return new URL(page.url()).pathname;
  });

  await caso(page, '«Cobros» desde «Te falta» → solo Nequi → «Guardar y Finalizar»', async () => {
    await page.getByText('Cobros', { exact: true }).last().click();
    await page.waitForURL(/onboarding\/school\?paso=payments/, { timeout: 15000 });
    await page.getByText(/Configura cómo vas a recibir pagos|Número Nequi/).first().waitFor({ timeout: 15000 });
    await page.getByPlaceholder('Número de 10 dígitos').fill('3001234567');
    await page.getByRole('button', { name: /Guardar y Finalizar/ }).click();
    await page.waitForURL(/dashboard/, { timeout: 20000 });
    await sleep(3000);
    const sigue = await page.getByText('Te falta').count();
    return `${sigue ? 'HALLAZGO: «Te falta» sigue visible · ' : ''}base: ${escuela(CORREO)} · pago: ${sql(`select nequi_number from school_settings x join schools s on s.id=x.school_id join auth.users u on u.id=s.owner_id where u.email='${CORREO}'`)}`;
  });
}

// ── Camino 2: Google (simulado) ──────────────────────────────────────────────
// En el gemelo no hay Google: se crea la cuenta como la deja el regreso de OAuth
// (sin rol → needs_role_selection) y se entra con clave.
async function porGoogle(page) {
  const CORREO = 'club.google@demo.sportmaps.co';
  borrarCuenta(CORREO);
  sql(`insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '${CORREO}', crypt('${CLAVE}', gen_salt('bf')), now(),
      '{"provider":"google","providers":["google"]}', '{"full_name":"Martín Gómez"}', now(), now(), '', '', '', '', '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at, last_sign_in_at)
    select gen_random_uuid(), id, id::text, 'email', jsonb_build_object('sub', id::text, 'email', email), now(), now(), now() from auth.users where email = '${CORREO}';`);

  await caso(page, 'Google: «¿Cómo usarás SportMaps?» → Escuela / Centro', async () => {
    await page.goto(`${BASE}/login`);
    await page.getByPlaceholder('tu@correo.com').fill(CORREO);
    await page.getByPlaceholder('••••••••').fill(CLAVE);
    await page.getByRole('button', { name: /Entrar ahora/ }).click();
    await page.waitForURL(/onboarding\/role/, { timeout: 30000 });
    await page.getByText(/Escuela \/ Centro/).first().click();
    await page.getByRole('button', { name: /Continuar/ }).click();
    await page.waitForURL(/setup\/school/, { timeout: 30000 });
    return new URL(page.url()).pathname;
  });

  await caso(page, '«Registra tu Academia» pide nombre, tipo y deporte', async () => {
    await page.getByRole('button', { name: /Continuar al Dashboard/ }).click();
    await sleep(500);
    const errores = [];
    for (const e of ['Escribe el nombre de tu academia', 'Elige el tipo de organización', 'El deporte es requerido para academias'])
      if (await page.getByText(e).count()) errores.push(e);
    if (errores.length < 3) throw new Error(`solo: ${JSON.stringify(errores)}`);
    return errores.map((e) => `«${e}»`).join(', ');
  });

  await caso(page, 'Crear «Club Los Halcones», Gimnasio/Fitness, Natación', async () => {
    await page.getByLabel('Nombre de la Academia').fill('Club Los Halcones');
    await page.getByRole('combobox').filter({ hasText: /Selecciona el tipo/ }).click();
    await page.getByRole('option', { name: 'Gimnasio/Fitness' }).click();
    await page.getByRole('combobox').filter({ hasText: /Buscar Deporte/ }).click();
    await page.getByPlaceholder('Filtrar por nombre...').fill('Natación');
    await page.getByRole('option', { name: 'Natación', exact: true }).first().click();
    await page.getByRole('button', { name: /Continuar al Dashboard/ }).click();
    await page.waitForURL(/onboarding\/school/, { timeout: 30000 });
    await sleep(1500);
    return `url ${new URL(page.url()).pathname} · base: ${escuela(CORREO)} · sede: ${sql(`select count(*) from school_branches b join schools s on s.id=b.school_id join auth.users u on u.id=s.owner_id where u.email='${CORREO}'`)} · prueba: ${sql(`select status from school_subscriptions x join schools s on s.id=x.school_id join auth.users u on u.id=s.owner_id where u.email='${CORREO}'`)}`;
  });
}

const pedidos = process.argv.slice(2).length ? process.argv.slice(2) : ['correo', 'google'];
const browser = await chromium.launch();
for (const g of pedidos) {
  console.log(`\n── ${g}`);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-CO', timezoneId: 'America/Bogota' });
  await ctx.addInitScript(() => { try { localStorage.setItem('sm_push_banner_dismissed', '1'); } catch {} });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  page.on('response', (r) => { if (r.status() >= 400 && /\/api\/|\/rest\/|\/rpc\/|\/auth\//.test(r.url())) errores.push(`${r.status()} ${r.request().method()} ${r.url().replace(/\?.*/, '')}`); });
  await (g === 'correo' ? porCorreo(page) : porGoogle(page));
  if (errores.length) console.log('  Errores de red / página:\n    ' + [...new Set(errores)].join('\n    '));
  await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(SHOTS, `resultados-${pedidos.join('-')}.json`), JSON.stringify(resultados, null, 2));
