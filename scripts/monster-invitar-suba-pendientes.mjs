// ============================================================================
// Invitaciones puntuales de Monster´s Volley Club (Sede Suba) para 6 fichas activas
// sin cuenta que NO pudieron recibir el correo de documentos (2026-12-14):
//   · 3 con invitación vencida el 2026-12-05 (creada el 11-05, dura 30 días)
//   · 3 sin invitación (fichas de equipos U13/U15/U17 sin fecha de nacimiento ni acudiente
//     cargado: el script masivo las habría invitado como 'athlete'; son menores → 'parent')
// Se excluye a Tomás Camilo Castilla: su correo parece el propio del menor, y un menor
// no debe tener cuenta propia (va bajo su acudiente).
//
// Crea una invitación NUEVA (rol 'parent'), la liga a la ficha (invitation_id, para que
// accept_invitation_pro adopte la ficha y no cree un hijo duplicado) y envía el correo
// estándar parent_invitation. Mismo insert que monster-invitar-fichas-sin-cuenta.mjs.
//
// Uso:
//   node scripts/monster-invitar-suba-pendientes.mjs               (simulacro)
//   node scripts/monster-invitar-suba-pendientes.mjs --confirmar
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIRMAR = process.argv.includes('--confirmar');
const env = Object.fromEntries(
  fs.readFileSync(path.join(ROOT, 'bff/.env'), 'utf8')
    .split(/\r?\n/).filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]),
);
const BASE = (env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
if (!BASE || !KEY) throw new Error('Faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY en bff/.env');
const HEADERS = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const SCHOOL_ID = 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
const ORIGIN = 'https://app.sportmaps.co';

const NOMBRES = ['Marco Felipe Medina Romero', 'Isabella franco gomez', 'MARIA JOSE HOLGUIN MARTINEZ', 'Caeli Zamudio', 'Angie Gabriela Rincón Salazar', 'Juan José Martínez Patoa'];

async function rest(q, init = {}) {
  const res = await fetch(`${BASE}/rest/v1/${q}`, { headers: HEADERS, ...init });
  const text = await res.text();
  if (!res.ok) throw new Error(`${q.slice(0, 80)} -> ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const correoOk = (s) => { const t = String(s ?? '').trim().toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? t : null; };

async function main() {
  console.log(`Modo: ${CONFIRMAR ? 'CONFIRMAR (crea invitaciones y ENVÍA correos)' : 'SIMULACRO (no escribe nada)'} · origen: ${ORIGIN}\n`);
  const [school] = await rest(`schools?id=eq.${SCHOOL_ID}&select=id,name,owner_id`);
  const op = await fetch(`${BASE}/rest/v1/rpc/school_is_operational`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ p_school_id: SCHOOL_ID }) }).then((r) => r.json());
  if (op !== true) throw new Error(`school_is_operational() = ${op}: escuela bloqueada`);

  const lista = encodeURIComponent(`(${NOMBRES.map((n) => `"${n}"`).join(',')})`);
  const fichas = await rest(`unregistered_athletes?school_id=eq.${SCHOOL_ID}&is_active=eq.true&linked_profile_id=is.null&full_name=in.${lista}&select=id,full_name,email,guardian_email,guardian_phone,phone,branch_id,invitation_id`);
  console.log(`Fichas encontradas: ${fichas.length} de ${NOMBRES.length}`);
  const plan = [];
  for (const f of fichas) {
    const email = correoOk(f.guardian_email) || correoOk(f.email);
    if (!email) { console.log(`  (sin correo válido, se omite) ${f.full_name}`); continue; }
    plan.push({ f, email });
    console.log(`- [parent] ${f.full_name} <${email}>${f.invitation_id ? ' · reemplaza invitación vencida' : ' · sin invitación previa'}`);
  }
  if (!CONFIRMAR) { console.log('\nSIMULACRO: no se creó ni envió nada. Para ejecutar: --confirmar'); return; }

  const creadas = [];
  for (const { f, email } of plan) {
    try {
      const [inv] = await rest('invitations', {
        method: 'POST', headers: { ...HEADERS, Prefer: 'return=representation' },
        body: JSON.stringify({ email, school_id: SCHOOL_ID, role_to_assign: 'parent', invited_by: school.owner_id, child_name: f.full_name, branch_id: f.branch_id || null, parent_phone: f.guardian_phone || null, status: 'pending' }),
      });
      await rest(`unregistered_athletes?id=eq.${f.id}&linked_profile_id=is.null`, { method: 'PATCH', headers: HEADERS, body: JSON.stringify({ invitation_id: inv.id }) });
      creadas.push({ id: inv.id, email, childName: f.full_name });
    } catch (e) { console.error(`  ERROR con ${f.full_name}: ${e.message}`); }
  }
  console.log(`\nInvitaciones creadas: ${creadas.length}`);
  if (!creadas.length) return;
  const batch = creadas.map((i) => ({ type: 'parent_invitation', to: i.email, data: { schoolName: school.name, childName: i.childName, registrationUrl: `${ORIGIN}/register?email=${encodeURIComponent(i.email)}&role=parent&invite=${i.id}` } }));
  const res = await fetch(`${BASE}/functions/v1/send-email`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ batch }) });
  const text = await res.text();
  if (res.ok) {
    console.log(`Correos enviados: ${creadas.length}`);
    try { await rest('email_sends', { method: 'POST', body: JSON.stringify(creadas.map((i) => ({ school_id: SCHOOL_ID, invitation_id: i.id, to_email: i.email, email_type: 'parent_invitation', provider: 'resend', status: 'sent', attempts: 1 }))) }); } catch (e) { console.error('email_sends:', e.message.slice(0, 120)); }
  } else console.error(`Envío FALLÓ (${res.status}): ${text.slice(0, 200)}`);
}
main().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
