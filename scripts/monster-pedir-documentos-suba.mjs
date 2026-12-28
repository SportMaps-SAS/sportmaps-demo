// ============================================================================
// Pide a las familias ACTIVAS de Monster´s Volley Club (Sede Suba) los documentos
// que les faltan en la plataforma. Un correo por acudiente, con la lista por hijo.
//
// "Completo" (según el formulario de afiliación del club, que pedía UNA foto del
// documento «por ambas caras», por eso NO se exige el reverso):
//   todos:   foto del deportista, certificado de la EPS, documento del deportista,
//            firma del deportista, paz y salvo
//   menores: + documento del acudiente, firma del acudiente
//
// Quién entra: deportista activo, Sede Suba, con correo, SIN inscripciones canceladas
// mezcladas y SIN posible duplicado (mismo documento o mismo nombre en otro registro).
// Con cuenta de familia → sube desde la app. Sin cuenta → se usa su invitación
// pendiente (si no tiene, queda listado como «sin enlace» y NO se le envía).
//
// Uso:
//   node scripts/monster-pedir-documentos-suba.mjs                 (simulacro, no envía)
//   node scripts/monster-pedir-documentos-suba.mjs --confirmar     (envía)
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CONFIRMAR = process.argv.includes('--confirmar');
const FRONTEND_URL = 'https://app.sportmaps.co'; // fijo: NO usar env.FRONTEND_URL (suele ser localhost)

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
const SEDE = /suba/i;
const SLEEP_MS = 1500;

async function rest(q, init = {}) {
  const res = await fetch(`${BASE}/rest/v1/${q}`, { headers: HEADERS, ...init });
  const text = await res.text();
  if (!res.ok) throw new Error(`${q.slice(0, 80)} -> ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
async function todo(q) { // pagina de a 1000
  const out = [];
  for (let off = 0; ; off += 1000) {
    const page = await rest(q, { headers: { ...HEADERS, Range: `${off}-${off + 999}` } });
    out.push(...page);
    if (page.length < 1000) return out;
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const esMenor = (dob) => { if (!dob) return true; const d = new Date(dob); const h = new Date(); let a = h.getFullYear() - d.getFullYear(); if (h < new Date(h.getFullYear(), d.getMonth(), d.getDate())) a--; return a < 18; };

const REQ_TODOS = [['athlete_photo', 'Foto del deportista (con la camiseta del club; si es nuevo, camiseta negra)'], ['eps_certificate', 'Certificado de la EPS'], ['athlete_id_front', 'Documento de identidad del deportista (por ambas caras)'], ['athlete_signature', 'Firma del deportista'], ['good_standing_certificate', 'Paz y salvo del club anterior (o carta firmada de que no ha estado en ningún club)']];
const REQ_MENOR = [['guardian_id_front', 'Documento de identidad del acudiente (por ambas caras)'], ['guardian_signature', 'Firma del acudiente']];

async function main() {
  console.log(`Modo: ${CONFIRMAR ? 'CONFIRMAR (ENVÍA correos)' : 'SIMULACRO (no envía nada)'} · origen de enlaces: ${FRONTEND_URL}\n`);
  const [school] = await rest(`schools?id=eq.${SCHOOL_ID}&select=name`);
  const branches = Object.fromEntries((await rest(`school_branches?school_id=eq.${SCHOOL_ID}&select=id,name`)).map((b) => [b.id, b.name]));

  const children = await todo(`children?school_id=eq.${SCHOOL_ID}&select=id,full_name,doc_number,date_of_birth,is_active,branch_id,parent_id,parent_email_temp`);
  const unreg = await todo(`unregistered_athletes?school_id=eq.${SCHOOL_ID}&select=id,full_name,doc_number,date_of_birth,is_active,branch_id,guardian_email,email,invitation_id,linked_profile_id`);
  const docs = await todo(`athlete_documents?school_id=eq.${SCHOOL_ID}&select=child_id,unregistered_athlete_id,document_type`);
  const enr = await todo(`enrollments?school_id=eq.${SCHOOL_ID}&select=child_id,unregistered_athlete_id,status`);
  const parentIds = [...new Set(children.map((c) => c.parent_id).filter(Boolean))];
  const emails = {};
  for (let i = 0; i < parentIds.length; i += 100) {
    for (const p of await rest(`profiles?id=in.(${parentIds.slice(i, i + 100).join(',')})&select=id,email`)) emails[p.id] = p.email;
  }
  const invIds = [...new Set(unreg.map((u) => u.invitation_id).filter(Boolean))];
  const invs = {};
  for (let i = 0; i < invIds.length; i += 100) {
    for (const v of await rest(`invitations?id=in.(${invIds.slice(i, i + 100).join(',')})&select=id,email,status,expires_at,role_to_assign`)) invs[v.id] = v;
  }

  const tiposDe = {}; for (const d of docs) { const k = d.child_id || d.unregistered_athlete_id; (tiposDe[k] ||= new Set()).add(d.document_type); }
  const estadosDe = {}; for (const e of enr) { const k = e.child_id || e.unregistered_athlete_id; (estadosDe[k] ||= new Set()).add(e.status); }

  const personas = [
    ...children.map((c) => ({ ...c, fuente: 'con_cuenta', correo: emails[c.parent_id] || c.parent_email_temp || null })),
    ...unreg.map((u) => ({ ...u, fuente: 'sin_cuenta', correo: u.guardian_email || u.email || null })),
  ];
  // Un mismo deportista puede existir en dos registros (importado + cuenta): los documentos
  // viven en uno solo. Se unen por documento o por nombre antes de decidir qué falta.
  const grupo = {};
  const clave = (p) => (p.doc_number ? `d:${p.doc_number}` : `n:${norm(p.full_name)}`);
  for (const p of personas) { const set = (grupo[clave(p)] ||= new Set()); for (const x of tiposDe[p.id] || []) set.add(x); if (p.doc_number) { const s2 = (grupo[`n:${norm(p.full_name)}`] ||= new Set()); for (const x of tiposDe[p.id] || []) s2.add(x); } }
  const tiposUnidos = (p) => new Set([...(tiposDe[p.id] || []), ...(grupo[clave(p)] || []), ...(grupo[`n:${norm(p.full_name)}`] || [])]);
  const activosPorClave = {};
  for (const p of personas) if (p.is_active) { activosPorClave[clave(p)] = (activosPorClave[clave(p)] || 0) + 1; }

  const excluidos = { inactivo: 0, otra_sede: 0, completo: 0, sin_correo: 0, duplicado: 0, inscripcion_dudosa: 0, sin_inscripcion_vigente: 0, sin_enlace: 0 };
  const lista = [];
  for (const p of personas) {
    if (!p.is_active) { excluidos.inactivo++; continue; }
    if (!SEDE.test(branches[p.branch_id] || '')) { excluidos.otra_sede++; continue; }
    const t = tiposUnidos(p);
    const menor = esMenor(p.date_of_birth);
    const faltan = [...REQ_TODOS, ...(menor ? REQ_MENOR : [])].filter(([k]) => !t.has(k)).map(([, l]) => l);
    if (!faltan.length) { excluidos.completo++; continue; }
    if (!p.correo) { excluidos.sin_correo++; continue; }
    if (activosPorClave[clave(p)] > 1) { excluidos.duplicado++; console.log(`  (posible duplicado activo, NO se envía) ${p.full_name}`); continue; }
    const est = estadosDe[p.id] || new Set();
    if (est.has('cancelled') || est.has('canceled')) { excluidos.inscripcion_dudosa++; continue; }
    if (!est.has('active')) { excluidos.sin_inscripcion_vigente++; continue; }
    let enlace = FRONTEND_URL;
    if (p.fuente === 'sin_cuenta') {
      const v = invs[p.invitation_id];
      if (!v || v.status !== 'pending' || (v.expires_at && new Date(v.expires_at) < new Date()) || p.linked_profile_id) { excluidos.sin_enlace++; console.log(`  (sin enlace, NO se envía) ${p.full_name} <${p.correo}> · ${!v ? 'sin invitación' : p.linked_profile_id ? 'ya vinculado' : v.status}`); continue; }
      enlace = `${FRONTEND_URL}/register?email=${encodeURIComponent(v.email || p.correo)}&role=${v.role_to_assign}&invite=${v.id}`;
    }
    lista.push({ ...p, menor, faltan, enlace });
  }

  // Mismo niño creado dos veces bajo el mismo acudiente (nombre corto ⊂ nombre largo): se lista una sola vez.
  const toks = (p) => new Set(norm(p.full_name).split(' ').filter(Boolean));
  const dupDe = (a, b) => a !== b && a.correo.trim().toLowerCase() === b.correo.trim().toLowerCase() && toks(a).size < toks(b).size && [...toks(a)].every((t) => toks(b).has(t));
  for (let i = lista.length - 1; i >= 0; i--) if (lista.some((o) => dupDe(lista[i], o))) { console.log(`  (mismo niño en dos registros; se lista una vez) quito «${lista[i].full_name}»`); lista.splice(i, 1); }

  const porCorreo = new Map();
  for (const p of lista) { const k = p.correo.trim().toLowerCase(); (porCorreo.get(k) || porCorreo.set(k, []).get(k)).push(p); }

  console.log(`Escuela: ${school.name} · Sede Suba`);
  console.log('Excluidos:', JSON.stringify(excluidos));
  console.log(`Deportistas a avisar: ${lista.length} · correos (acudientes) distintos: ${porCorreo.size}\n`);

  const batch = [];
  for (const [correo, hijos] of porCorreo) {
    const conCuenta = hijos.some((h) => h.fuente === 'con_cuenta');
    const enlace = (hijos.find((h) => h.fuente === 'sin_cuenta') || hijos[0]).enlace;
    const bloques = hijos.map((h) => `<p style="margin:16px 0 4px"><strong>${esc(h.full_name)}</strong> — falta:</p><ul style="margin:0 0 8px 20px;padding:0">${h.faltan.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`).join('');
    const paso = conCuenta
      ? `Ingresa a <a href="${enlace}">${FRONTEND_URL.replace('https://', '')}</a> con tu cuenta, entra a <strong>Mis hijos</strong>, abre a tu hijo(a), pestaña <strong>Ficha y salud</strong>, sección <strong>Documentos</strong> y sube cada archivo desde su fila.`
      : `Crea tu cuenta con este enlace y sube los documentos: <a href="${enlace}">${esc(enlace)}</a>`;
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#222;max-width:560px">
<p>Hola,</p>
<p>Te escribimos de parte de <strong>${esc(school.name)}</strong> (Sede Suba). Para la afiliación es <strong>requisito</strong> tener cargados en la plataforma los documentos de tu(s) deportista(s). Revisamos y esto es lo que falta:</p>
${bloques}
<p style="margin-top:20px">${paso}</p>
<p>Fotos en JPG o PNG; certificados en PDF o foto (máximo 10 MB por archivo). Las firmas deben verse completas y legibles.</p>
<p>Si ya los entregaste por otro medio o algo de esta lista no te corresponde, respóndenos a este correo y lo revisamos.</p>
<p>Gracias,<br>${esc(school.name)}</p></div>`;
    const subject = `${school.name}: documentos pendientes de tu deportista (obligatorios)`;
    console.log(`- ${correo} · ${hijos.map((h) => `${h.full_name} [${h.fuente}, falta ${h.faltan.length}]`).join(' | ')}`);
    batch.push({ to: correo, subject, html, hijos });
  }

  if (!CONFIRMAR) { console.log('\nSIMULACRO: no se envió nada. Para enviar: --confirmar'); return; }

  const batchId = randomUUID();
  let ok = 0, mal = 0;
  for (let i = 0; i < batch.length; i += 50) {
    const slice = batch.slice(i, i + 50);
    const res = await fetch(`${BASE}/functions/v1/send-email`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ batch: slice.map(({ to, subject, html }) => ({ to, subject, html })) }),
    });
    const text = await res.text();
    if (res.ok) { ok += slice.length; console.log(`Lote ${i / 50 + 1}: ${slice.length} enviados`); }
    else { mal += slice.length; console.error(`Lote ${i / 50 + 1} FALLÓ (${res.status}): ${text.slice(0, 200)}`); if (res.status !== 429 && res.status < 500) break; }
    await sleep(SLEEP_MS);
  }
  try {
    await rest('email_sends', { method: 'POST', body: JSON.stringify(batch.map((b) => ({ school_id: SCHOOL_ID, to_email: b.to, email_type: 'documents_request', provider: 'resend', status: 'sent', attempts: 1, batch_id: batchId }))) });
  } catch (e) { console.error('No se pudo escribir email_sends (los correos ya salieron):', e.message.slice(0, 160)); }
  console.log(`\nTotal: ${ok} enviados · ${mal} fallidos`);
}
main().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
