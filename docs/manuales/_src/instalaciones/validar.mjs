// Validación del módulo Instalaciones (/facilities) contra el GEMELO local, con la sesión de
// cgonzalez (dueño de ACADEMIA SUPERIOR BOGOTA, escuela de pruebas copiada con
// clonar-academia.mjs). 2026-11-09.
//
//   BASE_URL=http://localhost:3102 node docs/manuales/_src/instalaciones/validar.mjs [grupo…]
//
// Cada caso imprime OK / FALLA / HALLAZGO y deja una captura en shots-validacion/.
// Las comprobaciones de fondo van contra la base del gemelo (docker exec psql).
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
export const ESCUELA = '773a4c06-2e33-4ecc-8b20-68c0a428a8f2';
const USUARIO = 'cgonzalez@gmail.com';
const CLAVE = 'Demo2026!'; // clave de prueba que fija clonar-academia.mjs en el gemelo
const SHOTS = path.join(here, 'shots-validacion');
fs.mkdirSync(SHOTS, { recursive: true });

export const sql = (q) => execFileSync('docker', ['exec', '-i', 'supabase_db_sportmaps-qa-twin', 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], { input: q, encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  try { await page.screenshot({ path: path.join(SHOTS, `${id}.png`) }); } catch {}
}

const toast = async (page, re, ms = 8000) => {
  await page.getByText(re).first().waitFor({ timeout: ms });
  return (await page.getByText(re).first().innerText()).replace(/\s+/g, ' ');
};
const cerrarDialogos = async (page) => { for (let i = 0; i < 3; i++) { await page.keyboard.press('Escape'); await sleep(150); } };
const pestana = async (page, nombre) => { await page.getByRole('tab', { name: new RegExp(`^${nombre}`) }).click(); await sleep(800); };
const elegir = async (page, trigger, opcion) => { await trigger.click(); await page.getByRole('option', { name: opcion }).first().click(); };

// ── Grupos ───────────────────────────────────────────────────────────────────
const GRUPOS = {};

GRUPOS.instalaciones = async (page) => {
  // Repetible: borra lo que dejó una corrida anterior (solo filas de prueba «QA …»).
  sql(`begin; set local session_replication_role = replica;
    delete from facility_reservations where facility_id in (select id from facilities where school_id='${ESCUELA}' and name like 'QA %');
    delete from facility_blackouts where facility_id in (select id from facilities where school_id='${ESCUELA}' and name like 'QA %');
    delete from facility_rates where facility_id in (select id from facilities where school_id='${ESCUELA}' and name like 'QA %');
    delete from facility_availability where facility_id in (select id from facilities where school_id='${ESCUELA}' and name like 'QA %');
    delete from facilities where school_id='${ESCUELA}' and name like 'QA %'; commit;`);
  await page.reload(); await page.getByRole('tab', { name: /^Instalaciones/ }).waitFor({ timeout: 30000 });
  await pestana(page, 'Instalaciones');
  await caso(page, 'Formulario vacío muestra las validaciones', async () => {
    await page.getByRole('button', { name: 'Agregar Instalación' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Crear Instalación' }).click();
    const nombre = await toast(page, /Nombre es requerido/, 3000);
    const tipo = await page.getByText(/Tipo es requerido/).count();
    if (!tipo) return `HALLAZGO: sale «${nombre}» pero no «Tipo es requerido»`;
    return `«${nombre}» y «Tipo es requerido»`;
  });
  await caso(page, 'Crear «QA Cancha Sintética» (tarifa por hora 80000, ventanas 2 h)', async () => {
    const d = page.getByRole('dialog').last();
    await d.locator('#name').fill('QA Cancha Sintética');
    await elegir(page, d.getByRole('combobox').first(), 'Cancha Sintética');
    const pasos = d.locator('input[inputmode="numeric"]');
    await pasos.nth(0).fill('12');
    await pasos.nth(1).fill('2');
    await pasos.nth(2).fill('2');
    await d.locator('#hourly_rate').fill('80000');
    await d.locator('#description').fill('Cancha de prueba del manual.');
    if (await d.locator('#address').count()) await d.locator('#address').fill('Calle 100 # 10-10');
    await d.getByRole('button', { name: 'Crear Instalación' }).click();
    const t = await toast(page, /Instalación creada/).catch(async (e) => {
      const msgs = await d.locator('.text-destructive, [id$="-form-item-message"], p.text-red-500, p[class*="destructive"]').allInnerTexts();
      const tipo = await d.getByRole('combobox').first().innerText();
      throw new Error(`no se creó; mensajes: ${JSON.stringify(msgs)} · tipo elegido: ${tipo}`);
    });
    await sleep(1500);
    const fila = sql(`select name, type, capacity, hourly_rate, booking_enabled, bookable_by, min_booking_advance_hours, min_cancellation_hours from facilities where school_id='${ESCUELA}' and name='QA Cancha Sintética'`);
    if (!fila) throw new Error('no quedó en la base');
    return `toast «${t}» · base: ${fila}`;
  });
  await caso(page, 'La tarjeta nueva aparece con «Disponible» y capacidad', async () => {
    const card = page.getByText('QA Cancha Sintética').first();
    await card.waitFor({ timeout: 8000 });
    return (await page.getByText(/espacios? deportivos?/).first().innerText()).replace(/\s+/g, ' ');
  });
  await caso(page, 'Editar: capacidad a 20 y ventana de cancelación a 6 h', async () => {
    const tarjeta = page.locator('div').filter({ has: page.getByText('QA Cancha Sintética', { exact: true }) }).filter({ has: page.locator('button') }).last();
    const botones = tarjeta.locator('button');
    await botones.nth(1).click(); // reloj, lápiz, papelera
    const d = page.getByRole('dialog').last();
    await d.getByText('Editar Instalación').first().waitFor({ timeout: 5000 });
    const pasos = d.locator('input[inputmode="numeric"]');
    await pasos.nth(0).fill('20');
    await pasos.nth(2).fill('6');
    await d.getByRole('button', { name: 'Actualizar Instalación' }).click();
    const t = await toast(page, /Instalación actualizada/);
    await sleep(1500);
    return `toast «${t}» · base: ${sql(`select capacity, min_cancellation_hours from facilities where name='QA Cancha Sintética'`)}`;
  });
  await caso(page, 'Disponibilidad: L-V 08:00-12:00, bloques de 1 hora, aforo 10', async () => {
    const tarjeta = page.locator('div').filter({ has: page.getByText('QA Cancha Sintética', { exact: true }) }).filter({ has: page.locator('button') }).last();
    await tarjeta.locator('button').nth(0).click();
    const d = page.getByRole('dialog').last();
    await d.getByText(/Configurar Disponibilidad/).first().waitFor({ timeout: 5000 });
    for (const dia of ['Lun', 'Mar', 'Mié', 'Jue', 'Vie']) await d.getByRole('button', { name: new RegExp(`${dia}$`) }).click();
    const combos = d.getByRole('combobox');
    await elegir(page, combos.nth(0), '8:00 am');
    await elegir(page, combos.nth(1), '12:00 pm');
    const previa = (await d.getByText(/bloques? de/).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    await d.getByRole('button', { name: /Añadir a la Lista/ }).click();
    await d.getByRole('button', { name: /Agregar Horarios/ }).click();
    await sleep(4000);
    const toasts = await page.getByText(/Horario guardado/).count();
    const filas = sql(`select count(*) from facility_availability fa join facilities f on f.id=fa.facility_id where f.name='QA Cancha Sintética'`);
    await cerrarDialogos(page);
    return `${previa} · ${filas} bloques en la base · ${toasts} toasts «Horario guardado» visibles`;
  });
};

const QA = () => sql(`select id from facilities where school_id='${ESCUELA}' and name='QA Cancha Sintética'`);

/** Franjas libres del BFF para un día (como staff), con precio. */
export async function franjas(token, fid, dia, aud = 'public', dur = 60) {
  const r = await fetch(`http://127.0.0.1:3103/api/v1/reservations/availability?school_id=${ESCUELA}&from=${dia}&to=${dia}&facility_id=${fid}&duration_min=${dur}&audience=${aud}`, { headers: { Authorization: `Bearer ${token}` } }).then((x) => x.json());
  if (!r.facilities) return r;
  return r.facilities.flatMap((f) => (f.days ?? []).flatMap((d) => d.slots ?? []));
}

GRUPOS.tarifas = async (page, token) => {
  sql(`delete from facility_rates where facility_id in (select id from facilities where school_id='${ESCUELA}' and name like 'QA %'); delete from cancellation_policies where school_id='${ESCUELA}';`);
  await pestana(page, 'Tarifas');
  const panel = page.getByRole('tabpanel');
  await elegir(page, panel.getByRole('combobox', { name: 'Instalación' }), 'QA Cancha Sintética');
  await caso(page, 'Tarifa: «Hasta» antes de «Desde» se rechaza', async () => {
    await panel.getByRole('button', { name: /Nueva tarifa/ }).click();
    const d = page.getByRole('dialog').last();
    await d.locator('#rate_from').fill('20:00'); await d.locator('#rate_to').fill('18:00'); await d.locator('#rate_price').fill('120000');
    await d.getByRole('button', { name: 'Guardar' }).click();
    return `«${await toast(page, /posterior a la de inicio/, 4000)}»`;
  });
  await caso(page, 'Tarifa Público L-V 18:00-22:00 a $120.000/h', async () => {
    const d = page.getByRole('dialog').last();
    for (const dia of ['Dom', 'Sáb']) await d.getByRole('button', { name: dia, exact: true }).click();
    await d.locator('#rate_from').fill('18:00'); await d.locator('#rate_to').fill('22:00');
    await d.getByRole('button', { name: 'Guardar' }).click();
    const t = await toast(page, /Tarifa guardada/);
    await sleep(1200);
    return `«${t}» · base: ${sql(`select audience, weekdays, from_time, to_time, price_per_hour from facility_rates where facility_id='${QA()}'`)}`;
  });
  await caso(page, 'Tarifa Socio todos los días 06:00-22:00 a $60.000/h', async () => {
    await panel.getByRole('button', { name: /Nueva tarifa/ }).click();
    const d = page.getByRole('dialog').last();
    await elegir(page, d.getByRole('combobox', { name: 'Audiencia' }), 'Socio');
    await d.locator('#rate_from').fill('06:00'); await d.locator('#rate_to').fill('22:00'); await d.locator('#rate_price').fill('60000');
    await d.getByRole('button', { name: 'Guardar' }).click();
    await toast(page, /Tarifa guardada/);
    await sleep(1200);
    return (await panel.innerText()).match(/Tarifas por franja[\s\S]*?Política/)?.[0].replace(/\s+/g, ' ').slice(0, 260) ?? '';
  });
  await caso(page, 'Precio que cobra el servidor (jueves 12-nov)', async () => {
    const fid = QA();
    const pub = await franjas(token, fid, '2026-11-12', 'public');
    const soc = await franjas(token, fid, '2026-11-12', 'member');
    const sab = await franjas(token, fid, '2026-11-14', 'public');
    const p = (arr, h) => arr.find?.((s) => s.start_local === h)?.price ?? '—';
    return `Público 10:00=${p(pub, '10:00')} · 19:00=${p(pub, '19:00')} | Socio 19:00=${p(soc, '19:00')} | Público sábado 10:00=${p(sab, '10:00')}`;
  });
  await caso(page, 'Política: parcial mayor que total se rechaza', async () => {
    await panel.locator('#pol_full').fill('6'); await panel.locator('#pol_partial').fill('24'); await panel.locator('#pol_pct').fill('50');
    await panel.getByRole('button', { name: 'Guardar política' }).click();
    return `«${await toast(page, /no pueden ser más que/, 4000)}»`;
  });
  await caso(page, 'Política de toda la escuela 24 h / 6 h / 50 %', async () => {
    await panel.locator('#pol_full').fill('24'); await panel.locator('#pol_partial').fill('6'); await panel.locator('#pol_pct').fill('50');
    const previa = (await panel.getByText(/devolución del 100/).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    await panel.getByRole('button', { name: 'Guardar política' }).click();
    const t = await toast(page, /Política guardada/);
    await sleep(1000);
    return `«${t}» · vista previa: ${previa} · base: ${sql(`select facility_id, hours_full_refund, hours_partial_refund, partial_pct, is_active from cancellation_policies where school_id='${ESCUELA}'`)}`;
  });
};

/** Clic en un día del calendario del diálogo (react-day-picker). */
async function diaCal(d, dia) {
  const b = d.locator('table button, [role="grid"] button').filter({ hasText: new RegExp(`^${dia}$`) }).first();
  try { await b.click({ timeout: 5000 }); } catch {
    const html = await d.evaluate((x) => [...x.querySelectorAll('button')].map((y) => `${y.getAttribute('name') ?? ''}:${y.textContent.trim().slice(0, 12)}:${y.disabled}`).join(' | ')).catch(() => '?');
    throw new Error(`día ${dia} no clicable; botones: ${html.slice(0, 600)}`);
  }
}
/** Recorre «Nueva Reserva» hasta el resumen (paso 3). Devuelve el diálogo. */
async function nuevaReserva(page, { bloqueo = false, quien = 'guest', invitado, tarifa, instalacion = 'QA Cancha Sintética', dia, hora, tipoBloqueo }) {
  await page.getByRole('button', { name: 'Nueva Reserva' }).click();
  const d = page.getByRole('dialog').last();
  if (bloqueo) await d.getByRole('button', { name: /Bloqueo Interno/ }).click();
  await elegir(page, d.getByRole('combobox').first(), instalacion);
  if (!bloqueo) {
    await d.getByRole('button', { name: { guest: /Invitado \(teléfono\)/, internal: /Uso interno/, user: /Usuario de SportMaps/ }[quien] }).click();
    if (quien === 'guest') {
      await d.getByPlaceholder('Nombre completo *').fill(invitado.nombre);
      await d.getByPlaceholder('Teléfono *').fill(invitado.tel);
    }
    if (tarifa) await elegir(page, d.getByRole('combobox', { name: 'Tarifa' }), tarifa);
  } else if (tipoBloqueo) {
    await elegir(page, d.getByRole('combobox', { name: 'Tipo de bloqueo' }), tipoBloqueo);
  }
  await d.getByRole('button', { name: 'Continuar' }).click();
  await diaCal(d, dia);
  const grid = d.getByTestId('slot-grid');
  await grid.waitFor({ timeout: 10000 });
  await grid.getByRole('button', { name: new RegExp(`^${hora}`) }).first().click();
  await d.getByRole('button', { name: 'Confirmar Horario' }).click();
  return d;
}
const resumen = async (d) => (await d.innerText()).replace(/\s+/g, ' ').match(/Instalación.*?(?=Revisar)/)?.[0]?.slice(0, 330) ?? '';
const ultimaReserva = (extra = '', donde = 'true') => sql(`select r.status, to_char(r.starts_at at time zone 'America/Bogota','DD Mon HH24:MI'), to_char(r.ends_at at time zone 'America/Bogota','HH24:MI'), r.price, r.payment_status, r.channel, r.booker_type, r.user_id is null as sin_usuario, r.guest_booker_id is not null as con_invitado ${extra}
  from facility_reservations r join facilities f on f.id = r.facility_id where f.name='QA Cancha Sintética' and ${donde} order by r.created_at desc limit 1`);
const fila = (page, texto) => page.getByRole('row').filter({ hasText: texto });

GRUPOS.reservas = async (page, token) => {
  sql(`begin; set local session_replication_role = replica;
    delete from facility_blackouts where facility_id in (select id from facilities where school_id='${ESCUELA}' and name like 'QA %');
    delete from facility_reservations where facility_id in (select id from facilities where school_id='${ESCUELA}' and name like 'QA %'); commit;`);
  await page.reload(); await page.getByRole('tab', { name: /^Instalaciones/ }).waitFor({ timeout: 30000 });
  await pestana(page, 'Reservas');
  const fid = QA();

  await caso(page, 'Reserva a nombre de un invitado: jueves 12 de noviembre a las 19:00 (Tarifa Público)', async () => {
    const d = await nuevaReserva(page, { invitado: { nombre: 'Laura Invitada', tel: '3001112233' }, dia: 12, hora: '19:00' });
    const r = await resumen(d);
    await d.getByRole('button', { name: 'Finalizar Registro' }).click();
    const t = await toast(page, /Reserva creada/);
    await sleep(1500);
    return `resumen: ${r} · «${t}» · base: ${ultimaReserva()}`;
  });
  await caso(page, 'La reserva aparece en la tabla (columna «Solicitante»)', async () => {
    await page.getByRole('button', { name: 'Actualizar' }).first().click(); await sleep(2000);
    const f = fila(page, 'QA Cancha Sintética').first();
    await f.waitFor({ timeout: 8000 });
    const txt = (await f.innerText()).replace(/\s+/g, ' ');
    return /Laura/.test(txt) ? txt : `HALLAZGO: el invitado no aparece como solicitante → «${txt}»`;
  });
  await caso(page, 'Uso interno: sábado 14 a las 10:00 (sin costo, confirmada)', async () => {
    const d = await nuevaReserva(page, { quien: 'internal', dia: 14, hora: '10:00' });
    const r = await resumen(d);
    await d.getByRole('button', { name: 'Finalizar Registro' }).click();
    const t = await toast(page, /Reserva creada/);
    await sleep(1200);
    return `resumen: ${r} · «${t}» · base: ${ultimaReserva()}`;
  });
  await caso(page, 'Bloqueo por mantenimiento: viernes 13 a las 09:00', async () => {
    const d = await nuevaReserva(page, { bloqueo: true, dia: 13, hora: '09:00' });
    const r = await resumen(d);
    await d.getByRole('button', { name: 'Confirmar Bloqueo' }).click();
    const t = await toast(page, /Bloqueo creado/);
    await sleep(1500);
    const bloqueos = (await page.getByText('Bloqueos próximos').locator('xpath=ancestor::*[self::section or self::div][2]').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
    return `resumen: ${r} · «${t}» · base: ${sql(`select kind, to_char(starts_at at time zone 'America/Bogota','DD HH24:MI'), reason from facility_blackouts where facility_id='${fid}'`)} · panel: ${bloqueos}`;
  });
  await caso(page, 'El horario bloqueado ya no se ofrece (viernes 13 09:00)', async () => {
    const s = await franjas(token, fid, '2026-11-13');
    const libre = s.some?.((x) => x.start_local === '09:00');
    return libre ? 'HALLAZGO: la franja bloqueada sigue ofreciéndose' : `09:00 no aparece; franjas ofrecidas: ${s.length}`;
  });
  await caso(page, 'Bloquear encima de una reserva vigente (jueves 12 19:00) se rechaza', async () => {
    // La grilla solo ofrece franjas libres: se intenta por el BFF, como lo haría el modal.
    const r = await fetch('http://127.0.0.1:3103/api/v1/reservations-admin/blackouts', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ facility_id: fid, starts_at: '2026-11-13T00:00:00Z', ends_at: '2026-11-13T01:00:00Z', kind: 'maintenance', reason: 'prueba' }) });
    const b = await r.text();
    return `${r.status} ${b.slice(0, 160)}`;
  });
  await caso(page, 'Reprogramar la reserva del invitado al viernes 13 a las 19:00', async () => {
    await page.getByRole('button', { name: 'Actualizar' }).first().click(); await sleep(1500);
    const f = fila(page, 'QA Cancha Sintética').filter({ hasText: '19:00' }).first();
    await f.getByRole('button').last().click();
    await page.getByRole('menuitem', { name: 'Reprogramar' }).click();
    const d = page.getByRole('dialog').last();
    await diaCal(d, 13);
    const grid = d.getByTestId('slot-grid');
    await grid.waitFor({ timeout: 10000 }).catch(async () => { throw new Error(`sin grilla tras elegir el 13: «${(await d.innerText()).replace(/\s+/g, ' ').slice(-300)}»`); });
    await grid.getByRole('button', { name: /^19:00/ }).click({ timeout: 5000 }).catch(async () => { throw new Error(`sin 19:00; franjas: ${(await grid.innerText()).replace(/\s+/g, ' ').slice(0, 300)}`); });
    await d.getByRole('button', { name: 'Confirmar Horario' }).click();
    await d.getByRole('button', { name: 'Reprogramar' }).click({ timeout: 5000 }).catch(async () => { throw new Error(`sin botón Reprogramar: «${(await d.innerText()).replace(/\s+/g, ' ').slice(-300)}»`); });
    const t = await toast(page, /reprogramada/);
    await sleep(1200);
    const n = await page.getByText(/reprogramada/).count();
    return `«${t}» (${n} avisos) · base: ${ultimaReserva('', 'r.guest_booker_id is not null')}`;
  });
  await caso(page, 'Cancelar la reserva del invitado (dueño cancela: devolución total)', async () => {
    await page.getByRole('button', { name: 'Actualizar' }).first().click(); await sleep(1500);
    const f = fila(page, 'QA Cancha Sintética').filter({ hasText: '19:00' }).filter({ hasText: /13 nov/ }).first();
    await f.getByRole('button').last().click();
    await page.getByRole('menuitem', { name: 'Cancelar' }).click();
    const a = page.getByRole('alertdialog').last();
    const texto = (await a.innerText()).replace(/\s+/g, ' ');
    await a.getByPlaceholder(/Motivo/).fill('Lluvia fuerte, la cancha no está en condiciones.');
    await a.getByRole('button', { name: /Sí, cancelar/ }).click();
    await toast(page, /Reserva cancelada|ya estaba cancelada|Error/);
    const t = (await page.locator('li[role="status"], [data-sonner-toast], ol > li').filter({ hasText: /cancelada|Error/ }).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    await sleep(1200);
    return `diálogo: «${texto.slice(0, 200)}» · aviso: «${t}» · base: ${ultimaReserva(", r.refund_status, r.cancellation_reason", 'r.guest_booker_id is not null')}`;
  });
  await caso(page, 'Eliminar una reserva confirmada (uso interno) — ¿lo permite?', async () => {
    await page.getByRole('button', { name: 'Actualizar' }).first().click(); await sleep(1500);
    const f = fila(page, 'QA Cancha Sintética').filter({ hasText: /Confirmada/ }).filter({ hasText: /14 nov/ }).first();
    await f.getByRole('button').last().click();
    await page.getByRole('menuitem', { name: 'Eliminar' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: /Sí, eliminar/ }).click();
    const t = await toast(page, /Reserva eliminada|Error/);
    await sleep(1000);
    const quedan = sql(`select count(*) from facility_reservations where facility_id='${fid}' and status='confirmed' and starts_at::date = '2026-11-14'`);
    return quedan === '0' ? `HALLAZGO: borró en duro una reserva confirmada («${t}»)` : `«${t}»`;
  });
  await caso(page, '«Bloqueos próximos» muestra el bloqueo del viernes (tras recargar)', async () => {
    await page.reload(); await page.getByRole('tab', { name: /^Reservas/ }).waitFor({ timeout: 30000 }); await pestana(page, 'Reservas');
    const sel = page.getByText('Bloqueos próximos').locator('xpath=following::button[@role="combobox"][1]');
    await elegir(page, sel, 'QA Cancha Sintética'); await sleep(1500);
    const todo = (await page.getByRole('tabpanel').innerText()).replace(/\s+/g, ' ');
    const cont = todo.slice(todo.indexOf('Bloqueos próximos'));
    return /No hay bloqueos/.test(cont) ? `HALLAZGO: el panel no muestra el bloqueo → «${cont.slice(0, 160)}»` : cont.slice(0, 220);
  });
  await caso(page, 'Eliminar la instalación cuando tiene reservas', async () => {
    const antes = sql(`select count(*) from facility_reservations where facility_id='${fid}'`);
    await pestana(page, 'Instalaciones');
    const tarjeta = page.locator('div').filter({ has: page.getByText('QA Cancha Sintética', { exact: true }) }).filter({ has: page.locator('button') }).last();
    await tarjeta.locator('button').nth(2).click();
    const a = page.getByRole('alertdialog').last();
    const texto = (await a.innerText()).replace(/\s+/g, ' ');
    await a.getByRole('button', { name: /Eliminar espacio/ }).click();
    const t = await toast(page, /Instalación eliminada|Error/);
    await sleep(1500);
    const sigue = sql(`select count(*) from facilities where id='${fid}'`);
    const despues = sql(`select count(*) from facility_reservations where facility_id='${fid}'`);
    if (sigue === '1') return `HALLAZGO: el diálogo dice «${texto.slice(0, 170)}» pero falla: «${t}»`;
    return `HALLAZGO: «${t}». El diálogo promete «${texto.match(/Se perderá[^.]*\./)?.[0] ?? texto.slice(0, 120)}» pero las reservas pasaron de ${antes} a ${despues} (se borraron en cascada)`;
  });
  await caso(page, 'Buscar «Usuario de SportMaps» trae gente de otras escuelas', async () => {
    await pestana(page, 'Reservas');
    await page.getByRole('button', { name: 'Nueva Reserva' }).click();
    const d = page.getByRole('dialog').last();
    await d.getByPlaceholder(/Busca por nombre o correo/).fill('demo');
    await sleep(2500);
    const txt = (await d.innerText()).replace(/\s+/g, ' ');
    const ajenos = (txt.match(/@demo\.sportmaps\.co/g) ?? []).length;
    await cerrarDialogos(page);
    return ajenos ? `HALLAZGO: aparecen ${ajenos} cuentas de la escuela demo (otra escuela)` : 'solo gente de la escuela';
  });
};

async function agendarPrueba(page, { nombre, correo, whatsapp = '+57 300 555 0101', esperarError = false }) {
  await page.getByRole('button', { name: /Agendar Clase de Prueba/ }).first().click();
  const d = page.getByRole('dialog').last();
  const combos = d.getByRole('combobox');
  await combos.nth(0).click(); await page.getByRole('option').first().click();
  await elegir(page, combos.nth(1), 'GIMNASIO A');
  await elegir(page, combos.nth(2), 'Entrenador 1');
  await d.getByRole('button', { name: /Ver horarios disponibles/ }).click();
  const hora = d.getByRole('button', { name: /\d{1,2}:\d{2}/ }).first();
  await hora.waitFor({ timeout: 10000 }).catch(async () => { throw new Error(`sin horarios: «${(await d.innerText()).replace(/\s+/g, ' ').slice(-200)}»`); });
  const elegido = (await hora.innerText()).replace(/\s+/g, ' ');
  await hora.click();
  await d.getByRole('button', { name: 'Continuar' }).click();
  await d.getByText('Mayor de Edad', { exact: true }).first().click();
  await d.getByPlaceholder('Nombre completo').fill(nombre);
  await d.getByPlaceholder('correo@ejemplo.com').fill(correo);
  await d.getByPlaceholder('+57 300 000 0000').fill(whatsapp);
  await d.getByRole('button', { name: /^Agendar$/ }).click();
  if (esperarError) {
    await sleep(3000);
    const err = (await page.locator('li[role="status"], [data-sonner-toast], ol > li').allInnerTexts()).join(' | ').replace(/\s+/g, ' ');
    const enDialogo = (await d.innerText()).replace(/\s+/g, ' ').slice(-200);
    await cerrarDialogos(page);
    return { elegido, err, enDialogo };
  }
  await d.getByText(/Clase de prueba agendada/).first().waitFor({ timeout: 10000 });
  const fin = (await d.innerText()).replace(/\s+/g, ' ').slice(0, 260);
  await cerrarDialogos(page);
  return { elegido, fin };
}
const accionPrueba = async (page, quien, accion) => {
  await page.getByRole('button', { name: 'Actualizar' }).first().click(); await sleep(1500);
  const f = page.getByRole('row').filter({ hasText: quien }).first();
  await f.getByRole('button').last().click();
  const items = (await page.getByRole('menuitem').allInnerTexts()).join(' / ');
  if (accion) await page.getByRole('menuitem', { name: accion }).click();
  else await page.keyboard.press('Escape');
  return items;
};
const estadoPrueba = (correo) => sql(`select status, scheduled_date || ' ' || start_time from trial_class_bookings where prospect_email='${correo}'`);

GRUPOS.clases = async (page) => {
  sql(`delete from trial_class_bookings where prospect_email like 'qa.prueba%@qa.sportmaps.test'`);
  await page.reload(); await page.getByRole('tab', { name: /^Instalaciones/ }).waitFor({ timeout: 30000 });
  await pestana(page, 'Clases de Prueba');
  await caso(page, 'Agendar clase de prueba (mayor de edad) en GIMNASIO A con Entrenador 1', async () => {
    const r = await agendarPrueba(page, { nombre: 'Andrea Prospecto', correo: 'qa.prueba1@qa.sportmaps.test' });
    const base = estadoPrueba('qa.prueba1@qa.sportmaps.test');
    const pasada = sql(`select (scheduled_date + start_time) < (now() at time zone 'America/Bogota') from trial_class_bookings where prospect_email='qa.prueba1@qa.sportmaps.test'`) === 't';
    return `${pasada ? 'HALLAZGO: se ofreció y agendó una hora que ya pasó · ' : ''}franja ${r.elegido} · ${r.fin} · base: ${base}`;
  });
  await caso(page, 'Marcar realizada', async () => {
    const menu = await accionPrueba(page, 'qa.prueba1', 'Marcar realizada');
    await toast(page, /Estado actualizado/); await sleep(800);
    return `menú: ${menu} · base: ${estadoPrueba('qa.prueba1@qa.sportmaps.test')}`;
  });
  await caso(page, 'Marcar convertida', async () => {
    const menu = await accionPrueba(page, 'qa.prueba1', 'Marcar convertida');
    await toast(page, /Estado actualizado/); await sleep(800);
    return `menú: ${menu} · base: ${estadoPrueba('qa.prueba1@qa.sportmaps.test')}`;
  });
  await caso(page, 'Segunda clase con el mismo WhatsApp', async () => {
    const r = await agendarPrueba(page, { nombre: 'Andrea Prospecto', correo: 'qa.prueba3@qa.sportmaps.test', esperarError: true });
    return /duplicate key|violates/.test(r.err + r.enDialogo) ? `HALLAZGO: el usuario ve el error crudo de la base → «${r.err}»` : `aviso: «${r.err}» · diálogo: «${r.enDialogo}»`;
  });
  await caso(page, 'Agendar otra y cancelarla', async () => {
    await agendarPrueba(page, { nombre: 'Bruno Prospecto', correo: 'qa.prueba2@qa.sportmaps.test', whatsapp: '+57 300 555 0202' });
    await accionPrueba(page, 'qa.prueba2', 'Cancelar');
    const a = page.getByRole('alertdialog').last();
    const texto = (await a.innerText()).replace(/\s+/g, ' ');
    await a.getByRole('button', { name: /Sí, cancelar clase/ }).click();
    await sleep(2500);
    const aviso = (await page.getByRole('dialog').last().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 220);
    await cerrarDialogos(page);
    return `diálogo: «${texto.slice(0, 180)}» · después: «${aviso}» · base: ${estadoPrueba('qa.prueba2@qa.sportmaps.test')}`;
  });
  await caso(page, 'Menú de una clase cancelada', async () => {
    const menu = await accionPrueba(page, 'qa.prueba2', null);
    return /Reenviar correo/.test(menu) ? `HALLAZGO: a una clase cancelada se le ofrece «${menu}»` : `menú: ${menu}`;
  });
};

// ── Ejecución ────────────────────────────────────────────────────────────────
async function sesion() {
  const res = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: USUARIO, password: CLAVE }) });
  if (!res.ok) throw new Error(`login: ${res.status}`);
  return res.json();
}

const pedidos = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(GRUPOS);
const s = await sesion();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-CO', timezoneId: 'America/Bogota' });
await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); localStorage.setItem('sm_push_banner_dismissed', '1'); } catch {} }, ['sb-127-auth-token', JSON.stringify(s)]);
const page = await ctx.newPage();
page.setDefaultTimeout(10000);
const errores = [];
page.on('pageerror', (e) => errores.push(e.message));
page.on('response', (r) => { if (r.status() >= 400 && /\/api\/|\/rest\/|\/rpc\//.test(r.url())) errores.push(`${r.status()} ${r.request().method()} ${r.url().replace(/\?.*/, '')}`); });
await page.goto(`${BASE}/facilities`);
await page.getByRole('tab', { name: /^Instalaciones/ }).waitFor({ timeout: 30000 });
for (const g of pedidos) { console.log(`\n── ${g}`); await GRUPOS[g](page, s.access_token); }
await browser.close();
if (errores.length) console.log('\nErrores de red / página:\n  ' + [...new Set(errores)].join('\n  '));
fs.writeFileSync(path.join(SHOTS, `resultados-${pedidos.join('-')}.json`), JSON.stringify(resultados, null, 2));
