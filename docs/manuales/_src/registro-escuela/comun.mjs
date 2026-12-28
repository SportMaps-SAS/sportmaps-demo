// Cuentas de prueba del manual del registro de escuelas (2026-11-23). SOLO gemelo local.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const sql = (q) => execFileSync('docker', ['exec', '-i', 'supabase_db_sportmaps-qa-twin', 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], { input: q, encoding: 'utf8' }).trim();

// Datos ficticios del manual (PAUTAS §5). La clave es la de las cuentas demo del motor
// de video (_video/lib.mjs inicia sesión con ella para todo correo completo).
export const CLAVE = 'Demo2026!';
export const DUENA = { correo: 'carolina.tigres@demo.sportmaps.co', nombre: 'Carolina Ortiz', whatsapp: '3104567890' };
export const ACADEMIA = { nombre: 'Academia Los Tigres', tipo: 'Club Deportivo', deporte: 'Fútbol' };
export const SEDE = { direccion: 'Calle 152 # 58-50, Suba', ciudad: 'Bogot' };
export const EQUIPO = 'Fútbol Sub-12';
export const PLAN = 'Mensualidad ilimitada';
export const ENTRENADOR = { nombre: 'Andrés Vélez', correo: 'andres.velez.tigres@demo.sportmaps.co' };
export const NEQUI = '3001234567';
export const GOOGLE = { correo: 'martin.halcones@demo.sportmaps.co', nombre: 'Martín Gómez', academia: 'Club Los Halcones', tipo: 'Gimnasio/Fitness', deporte: 'Natación' };

/** Borra (solo en el gemelo) una cuenta de prueba y lo que colgó de ella. */
export function borrarCuenta(correo) {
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

/** Cuenta como la deja el regreso de Google: sin rol (needs_role_selection), con clave para el gemelo. */
export function crearCuentaGoogle() {
  borrarCuenta(GOOGLE.correo);
  sql(`insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '${GOOGLE.correo}', crypt('${CLAVE}', gen_salt('bf')), now(),
      '{"provider":"google","providers":["google"]}', '{"full_name":"${GOOGLE.nombre}"}', now(), now(), '', '', '', '', '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at, last_sign_in_at)
    select gen_random_uuid(), id, id::text, 'email', jsonb_build_object('sub', id::text, 'email', email), now(), now(), now() from auth.users where email = '${GOOGLE.correo}';`);
}

/** Deja el gemelo listo para grabar: sin la dueña de prueba y con la cuenta «de Google» recién creada. */
export function reiniciar() {
  borrarCuenta(DUENA.correo);
  borrarCuenta(ENTRENADOR.correo);
  crearCuentaGoogle();
}
