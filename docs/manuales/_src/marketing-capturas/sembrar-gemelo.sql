-- Datos FICTICIOS para las capturas del video de marketing (2026-11-25).
-- SOLO para el gemelo local (Docker), escuela demo «Club Campestre Demo» (is_demo).
-- Repetible: borra primero lo que sembró antes (marcas «demo-mkt»).
--
--   docker exec -i supabase_db_sportmaps-qa-twin psql -U postgres -v ON_ERROR_STOP=1 < sembrar-gemelo.sql
begin;
set local session_replication_role = replica;

create temp table k as select
  '25a123f0-6d57-48a4-9800-7b1531d61cd2'::uuid as s,
  (select id from public.profiles where email = 'gerencia@demo.sportmaps.co') as dueno,
  (select id from public.profiles where email = 'mherrera@demo.sportmaps.co') as mauricio,
  '7167931e-0798-43e8-a286-d4985b0965b6'::uuid as tomas;

-- ── Addons que piden las pantallas (huella y facturación) ────────────────────
insert into public.school_addons (school_id, addon_key, enabled, metadata)
select s, a, true, '{"qa":"demo-mkt"}' from k, unnest(array['access_control', 'invoicing']) a
on conflict (school_id, addon_key) do update set enabled = true;

-- ── Torniquete con huella: dispositivo, usuarios y entradas de HOY ───────────
delete from public.access_events where school_id = (select s from k) and raw_event->>'demo' = 'demo-mkt';
delete from public.access_device_users where school_id = (select s from k) and device_serial = 'DEMO-MKT-ZK1';
delete from public.turnstile_devices where school_id = (select s from k) and serial_number = 'DEMO-MKT-ZK1';
insert into public.turnstile_devices (school_id, serial_number, device_name, direction, location, is_active, last_seen_at, brand)
select s, 'DEMO-MKT-ZK1', 'Torniquete entrada principal', 'both', 'Portería sede principal', true, now(), 'ZKTeco' from k;
insert into public.access_device_users (school_id, device_serial, zk_pin, reader_name, has_fingerprint, synced_at)
select k.s, 'DEMO-MKT-ZK1', row_number() over (order by c.full_name)::int, c.full_name, true, now()
from k join public.children c on c.school_id = k.s;
-- Entradas y salidas de hoy entre 6:00 y la hora actual (Bogotá), con huella; dos negadas por mora.
insert into public.access_events (school_id, device_id, direction, access_granted, denial_reason, check_in_method, zk_user_id, child_id, occurred_at, raw_event)
select k.s, d.id,
       case when i % 3 = 0 then 'exit' else 'entry' end,
       i not in (7, 19), case when i in (7, 19) then 'payment_overdue' end,
       'fingerprint', i, c.id,
       (date_trunc('day', now() at time zone 'America/Bogota') + interval '6 hours'
         + (i * least(extract(epoch from (now() at time zone 'America/Bogota') - date_trunc('day', now() at time zone 'America/Bogota') - interval '6 hours') / 40, 1500) || ' seconds')::interval) at time zone 'America/Bogota',
       '{"demo":"demo-mkt"}'
from k
cross join generate_series(1, 38) i
join lateral (select id from public.children where school_id = k.s order by full_name offset (i % 25) limit 1) c on true
join public.turnstile_devices d on d.serial_number = 'DEMO-MKT-ZK1';

-- ── WhatsApp: canal conectado y conversaciones con el bot ────────────────────
delete from public.whatsapp_messages where integration_id in (select id from public.school_whatsapp_integrations where phone_number_id = 'demo-mkt-phone');
delete from public.whatsapp_conversations where integration_id in (select id from public.school_whatsapp_integrations where phone_number_id = 'demo-mkt-phone');
delete from public.school_whatsapp_integrations where phone_number_id = 'demo-mkt-phone';
insert into public.school_whatsapp_integrations (school_id, phone_number_id, waba_id, display_phone_number, status, connected_by, connected_at, proposito, nombre)
select s, 'demo-mkt-phone', 'demo-mkt-waba', '+57 300 555 0101', 'active', dueno, now() - interval '40 days', 'general', 'Club Campestre' from k;

create temp table conv (orden int, nombre text, wa text, parent uuid, mensajes jsonb);
insert into conv select 1, 'Mauricio Herrera', '573104440011', (select mauricio from k), '[
  ["in",  "Hola, buenas tardes. ¿Cuánto debo de la mensualidad de Tomás?", 23],
  ["out", "¡Hola Mauricio! 👋 Tomás tiene pendiente la mensualidad de noviembre de Fútbol Sub-15: $180.000, con plazo hasta el 10 de diciembre. ¿Te paso los datos para pagar?", 22],
  ["in",  "Sí, por favor", 20],
  ["out", "Puedes pagar por Nequi al 300 123 4567 o por Bre-B con la llave @clubcampestre. Cuando pagues, mándame la foto del comprobante por aquí y yo lo registro. ✅", 19],
  ["in",  "Listo, ya pagué. Te mando el comprobante 📎", 8],
  ["out", "¡Recibido! Leí tu comprobante: $180.000 por Nequi, hoy a las 4:12 p. m. Ya quedó registrado y la escuela lo confirma pronto. ¡Gracias! 🙌", 7]
]'::jsonb;
insert into conv select 2, 'Laura Gómez', '573159871234', null, '[
  ["in",  "¿A qué hora es el entrenamiento de Valentina mañana?", 55],
  ["out", "¡Hola Laura! Mañana miércoles Valentina tiene Natación Infantil de 4:00 a 5:00 p. m. en la piscina de la sede principal. Recuerda gorro y gafas. 🏊‍♀️", 54]
]'::jsonb;
insert into conv select 3, 'Andrés Rojas', '573012223344', null, '[
  ["in",  "Buenas, quiero inscribir a mi hijo de 9 años en fútbol", 140],
  ["out", "¡Qué bien, Andrés! ⚽ Para 9 años tenemos Fútbol Sub-10, lunes y miércoles de 3:30 a 5:00 p. m. ¿Quieres agendar una clase de prueba gratis esta semana?", 139],
  ["in",  "Sí, el jueves", 130],
  ["out", "Listo: clase de prueba el jueves a las 3:30 p. m. en la cancha 1. Te llega la confirmación por aquí. ¡Lo esperamos!", 129]
]'::jsonb;
insert into conv select 4, 'Paola Martínez', '573205556677', null, '[
  ["in",  "¿Ya les llegó mi pago de octubre?", 300],
  ["out", "Sí, Paola ✅ El pago de octubre de Samuel ($150.000) quedó confirmado el 3 de noviembre. Estás al día.", 299]
]'::jsonb;

insert into public.whatsapp_conversations (integration_id, school_id, contact_wa_id, contact_name, parent_id, identified, status, last_message_at, last_inbound_at, unread_count, contact_kind)
select i.id, i.school_id, c.wa, c.nombre, c.parent, c.parent is not null, 'open',
       now() - ((select min((m->>2)::int) from jsonb_array_elements(c.mensajes) m) || ' minutes')::interval,
       now() - ((select min((m->>2)::int) from jsonb_array_elements(c.mensajes) m where m->>0 = 'in') || ' minutes')::interval,
       case when c.orden = 3 then 1 else 0 end, 'familia'
from conv c cross join public.school_whatsapp_integrations i where i.phone_number_id = 'demo-mkt-phone';

insert into public.whatsapp_messages (conversation_id, integration_id, wa_message_id, direction, from_wa_id, to_wa_id, type, text_body, status, ai_generated, wa_timestamp, created_at)
select wc.id, wc.integration_id, 'demo-mkt-' || wc.contact_wa_id || '-' || m.n,
       case when m.v->>0 = 'in' then 'inbound' else 'outbound' end,
       case when m.v->>0 = 'in' then wc.contact_wa_id else '573005550101' end,
       case when m.v->>0 = 'in' then '573005550101' else wc.contact_wa_id end,
       'text', m.v->>1, case when m.v->>0 = 'in' then 'received' else 'read' end, m.v->>0 = 'out',
       now() - ((m.v->>2)::int || ' minutes')::interval, now() - ((m.v->>2)::int || ' minutes')::interval
from public.whatsapp_conversations wc
join conv c on c.wa = wc.contact_wa_id
cross join lateral jsonb_array_elements(c.mensajes) with ordinality m(v, n)
where wc.integration_id = (select id from public.school_whatsapp_integrations where phone_number_id = 'demo-mkt-phone');

-- ── Facturación electrónica: facturador y facturas aceptadas por la DIAN ─────
delete from public.electronic_invoices where owner_id = (select s from k) and reference_code like 'DEMO-MKT-%';
delete from public.electronic_invoice_providers where owner_id = (select s from k) and config->>'qa' = 'demo-mkt';
insert into public.electronic_invoice_providers (owner_type, owner_id, provider, credentials, config, sandbox, enabled, is_default)
select 'school', s, 'factus', '{}', '{"qa":"demo-mkt","prefix":"SETP","numbering_range_id":1}', true, true, true from k;
insert into public.electronic_invoices (owner_type, owner_id, provider, payment_id, document_type, prefix, number, reference_code, cufe, status,
       taxable_amount, tax_amount, total, currency, customer_snapshot, validated_at, created_at)
select 'school', k.s, 'factus', p.id, 'invoice', 'SETP', (990000100 + p.r)::text, 'DEMO-MKT-' || p.r,
       md5('demo-mkt-' || p.r) || md5('cufe-' || p.r), 'accepted',
       p.amount, 0, p.amount, 'COP',
       jsonb_build_object('names', coalesce(pr.full_name, 'Acudiente'), 'email', pr.email, 'identification', (10200000 + p.r * 731)::text, 'identification_document', 'CC'),
       now() - (p.r * 9 || ' hours')::interval, now() - (p.r * 9 || ' hours')::interval
from k
join lateral (select p.*, row_number() over (order by p.payment_date desc nulls last, p.id) r
              from public.payments p where p.school_id = k.s and p.status = 'paid' limit 14) p on true
left join public.children ch on ch.id = p.child_id
left join public.profiles pr on pr.id = ch.parent_id;

-- ── Comprobante leído por IA en un pago por aprobar (Tomás, julio) ───────────
update public.payments set ocr_amount = 280000, ocr_bank = 'Nequi', ocr_reference = 'M4827193', ocr_date = current_date,
       ocr_time = '16:12', ocr_destination = '3001234567', ocr_destination_name = 'Club Campestre Demo', ocr_currency = 'COP',
       ocr_provider = 'gemini', receipt_verdict = 'verde', receipt_verdict_at = now(), receipt_submitted_at = now() - interval '7 minutes'
where id = 'a0d58e64-2ea9-4d67-aa22-ef93798d6b6f';

-- ── Pagos de este mes, para que «Ingresos del mes» del panel no salga en $0 ──
update public.payments p set payment_date = (date_trunc('month', now() at time zone 'America/Bogota')::date + ((x.r * 7) % greatest(extract(day from now() at time zone 'America/Bogota')::int, 1))::int)
from (select id, row_number() over (order by id) r from public.payments where school_id = (select s from k) and status = 'paid' order by id limit 45) x
where p.id = x.id;

-- ── Fútbol Sub-12 con 11 jugadores, para la pizarra completa (4-3-3) y el 3D ─
-- El equipo trae 4; se suman 7 ficticios con ids fijos (prefijo 0000de30).
delete from public.enrollments where child_id::text like '0000de30-%';
delete from public.children where id::text like '0000de30-%';
insert into public.children (id, parent_id, full_name, date_of_birth, school_id, branch_id, team_id, is_active, medical_info)
select ('0000de30-0000-4000-8000-00000000000' || n)::uuid, c.parent_id, nombre, date '2014-01-01' + n * 37, c.school_id, c.branch_id, c.team_id, true, '{"qa":"demo-mkt"}'
from (select * from public.children ch where ch.school_id = (select s from k) and ch.team_id = (select id from public.teams where school_id = (select s from k) and name = 'Fútbol — Sub-12') limit 1) c
cross join (values (1, 'Juan Pablo Ríos'), (2, 'Santiago Mejía'), (3, 'Emiliano Castro'), (4, 'Matías Ospina'),
                   (5, 'Samuel Vargas'), (6, 'Jerónimo Díaz'), (7, 'Martín Arango')) v(n, nombre);
insert into public.enrollments (school_id, child_id, team_id, start_date, status, monthly_fee)
select school_id, id, team_id, current_date - 30, 'active', 180000 from public.children where id::text like '0000de30-%';

commit;
select 'sembrado', (select count(*) from public.access_events where raw_event->>'demo' = 'demo-mkt') eventos,
       (select count(*) from public.whatsapp_messages where wa_message_id like 'demo-mkt-%') mensajes,
       (select count(*) from public.electronic_invoices where reference_code like 'DEMO-MKT-%') facturas;
