// Piezas compartidas por los tres videos de Constancias (escuela, padres, deportistas), 2026-12-01.
// Todo contra el GEMELO: Club Campestre Demo (is_demo).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql as sqlCrudo } from '../_video/lib.mjs';

export const sql = (q) => sqlCrudo(q).trim();

export const here = path.dirname(fileURLToPath(import.meta.url));
export const ESCUELA = '25a123f0-6d57-48a4-9800-7b1531d61cd2';
export const DUENO = 'gerencia@demo.sportmaps.co';
export const ACUDIENTE = 'mherrera@demo.sportmaps.co';   // papá de Sofía y Tomás Herrera (7 cobros vencidos)
export const DEPORTISTA = 'vcruz@demo.sportmaps.co';     // Valentina Cruz, deportista adulta (cobros vencidos)
const SB = 'http://127.0.0.1:54321';
const BFF = process.env.BFF_URL || 'http://127.0.0.1:3103';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

/** La escuela sin plantillas ni constancias. */
export function reiniciar() {
  sql(`delete from public.athlete_certificates where school_id = '${ESCUELA}';
       delete from public.school_certificate_templates where school_id = '${ESCUELA}';`);
}

/** Las tres plantillas sugeridas (copia de lo que crea «Crear las plantillas sugeridas»). */
export function sembrarPlantillas() {
  const tpls = JSON.parse(fs.readFileSync(path.join(here, 'plantillas-sugeridas.json'), 'utf8'));
  const q = (v) => (v == null ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
  sql(tpls.map((t) => `insert into public.school_certificate_templates (school_id, kind, name, title, body_template, signature_name, signature_title, footer_text, is_default, active)
    values ('${ESCUELA}', ${q(t.kind)}, ${q(t.name)}, ${q(t.title)}, ${q(t.body_template)}, ${q(t.signature_name)}, ${q(t.signature_title)}, ${q(t.footer_text)}, ${t.is_default}, ${t.active});`).join('\n'));
}

async function sesion(correo) {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: correo, password: 'Demo2026!' }) });
  if (!r.ok) throw new Error(`login ${correo}: ${r.status}`);
  return (await r.json()).access_token;
}
async function rpc(token, fn, args) {
  const r = await fetch(`${SB}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${fn}: ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}

/** La familia (o el deportista) pide por la misma RPC que la app. Devuelve el id de la solicitud. */
export async function pedir(correo, { nombre, kind }) {
  const tok = await sesion(correo);
  const tpl = sql(`select id from public.school_certificate_templates where school_id = '${ESCUELA}' and kind = '${kind}' and active limit 1`);
  const ch = sql(`select id from public.children where school_id = '${ESCUELA}' and full_name = '${nombre}' limit 1`);
  const pr = ch ? '' : sql(`select id from public.profiles where full_name = '${nombre}' limit 1`);
  await rpc(tok, 'request_athlete_certificate', { p_school_id: ESCUELA, p_template_id: tpl, p_child_id: ch || null, p_profile_id: ch ? null : pr });
  return sql(`select id from public.athlete_certificates where school_id = '${ESCUELA}' and status = 'pending_review' order by created_at desc limit 1`);
}

/** La escuela aprueba: misma RPC y mismo endpoint del BFF que el botón «Emitir». */
export async function emitir(id) {
  const tok = await sesion(DUENO);
  await rpc(tok, 'issue_athlete_certificate', { p_certificate_id: id });
  const r = await fetch(`${BFF}/api/v1/certificates/${id}/generate-pdf`, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ actualizar_datos: false }) });
  if (!r.ok) throw new Error(`generate-pdf: ${r.status} ${await r.text()}`);
}
