-- Preludio común de supabase/tests/ficha_jugador (se pega al inicio de cada caso:
-- el runner de qa:sql corre un archivo por caso, sin includes). Gemelo local SOLAMENTE.
-- Spec: docs/specs/ficha-tecnica-global.md §8 F1. Migración: 20261126162436.
--
-- Actores del seed del gemelo (Academia Andes = A, QA Club Llanos = B):
--   a01 owner A · a02 school_admin A · a03 coach A (school_staff 4663036e…) ·
--   a04 acudiente A (hijos c…001, c…0f1, c…0f2) · a05 acudiente B (hijo c…002) ·
--   a06 atleta A (profile) · a07 owner B
-- Fixture (todo dentro de la transacción, se revierte):
--   equipo A1 «Sub-13» (1076d0e9…) entrenado por a03 · equipo A2 «Sub-17» (a748cfd5…) sin a03
--   c…0f1 en A1 (13 años) · c…0f2 en A1 con 7 años · c…001 en A2 (11 años) · a06 en A1
--   flag ficha_tecnica_enabled encendido en A y B.
begin;
create schema t_ficha;
grant usage on schema t_ficha to public;

create function t_ficha.servidor() returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role service_role';
end $f$;

create function t_ficha.usuario(u uuid) returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', u::text, true);
  execute 'set local role authenticated';
end $f$;

create function t_ficha.anonimo() returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';
end $f$;

create function t_ficha.dueno() returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $f$;

-- Espera un error cuyo mensaje contenga frag.
create function t_ficha.falla(q text, frag text) returns void language plpgsql as $f$
begin
  begin
    execute q;
  exception when others then
    if position(lower(frag) in lower(sqlerrm)) = 0 then
      raise exception 'FALLO: esperaba «%», vino «%» en: %', frag, sqlerrm, q;
    end if;
    raise notice 'ok (%): %', frag, left(sqlerrm, 110);
    return;
  end;
  raise exception 'FALLO: esperaba el error «%» y pasó: %', frag, q;
end $f$;

create function t_ficha.eq(caso text, obtenido anyelement, esperado anyelement) returns void language plpgsql as $f$
begin
  if obtenido is distinct from esperado then
    raise exception 'FALLO %: obtenido %, esperado %', caso, obtenido, esperado;
  end if;
  raise notice 'ok %', caso;
end $f$;

-- Cuenta filas visibles de una tabla con el rol actual.
create function t_ficha.n(tabla text) returns bigint language plpgsql as $f$
declare r bigint;
begin
  execute format('select count(*) from public.%I', tabla) into r;
  return r;
end $f$;

-- Ids del fixture.
create function t_ficha.id(k text) returns uuid language sql immutable as $f$
  select case k
    when 'A'   then '00000000-0000-4000-b000-000000000001'
    when 'B'   then '00000000-0000-4000-b000-000000000002'
    when 'a01' then '00000000-0000-4000-a000-000000000001'
    when 'a02' then '00000000-0000-4000-a000-000000000002'
    when 'a03' then '00000000-0000-4000-a000-000000000003'
    when 'a04' then '00000000-0000-4000-a000-000000000004'
    when 'a05' then '00000000-0000-4000-a000-000000000005'
    when 'a06' then '00000000-0000-4000-a000-000000000006'
    when 'a07' then '00000000-0000-4000-a000-000000000007'
    when 'c001' then '00000000-0000-4000-c000-000000000001'
    when 'c002' then '00000000-0000-4000-c000-000000000002'
    when 'cf1' then '00000000-0000-4000-c000-0000000000f1'
    when 'cf2' then '00000000-0000-4000-c000-0000000000f2'
    when 'A1'  then '1076d0e9-6fae-4dd4-803d-d9c8cabf6394'
    when 'A2'  then 'a748cfd5-8066-432e-bfa8-23a4fcd25cb3'
  end::uuid
$f$;

-- Payload de una evaluación de arquero con n puntajes (todos = v).
create function t_ficha.payload(p_team text, p_st text, p_sid uuid, p_ini date, p_v int default 70, p_n int default 6)
returns jsonb language sql as $f$
  select jsonb_build_object(
    'school_id', t_ficha.id('A'), 'team_id', t_ficha.id(p_team),
    'subject_type', p_st, 'subject_id', p_sid,
    'periodo_tipo', 'trimestre', 'periodo_inicio', p_ini, 'periodo_fin', p_ini + 89,
    'sport_key', 'futbol', 'position_key', 'arquero',
    'fortalezas', 'Buen blocaje', 'a_mejorar', 'Juego con pies', 'objetivos', 'Salidas',
    'puntajes', (select coalesce(jsonb_agg(jsonb_build_object('attr_key', k, 'puntaje', p_v)), '[]'::jsonb)
                   from (select unnest(array['reflejos','juego_aereo','mano_a_mano','juego_con_pies','saque_distribucion','ubicacion']) k
                         limit p_n) s))
$f$;

grant execute on all functions in schema t_ficha to public;

-- Fixture (como dueño).
update public.school_settings set ficha_tecnica_enabled = true
 where school_id in (t_ficha.id('A'), t_ficha.id('B'));
insert into public.team_coaches (team_id, coach_id, school_id)
values (t_ficha.id('A1'), '4663036e-394b-4f2a-85a5-d8651c901803', t_ficha.id('A'));
update public.children set date_of_birth = current_date - interval '7 years 2 months' where id = t_ficha.id('cf2');
update public.children set date_of_birth = current_date - interval '13 years' where id = t_ficha.id('cf1');
update public.children set date_of_birth = current_date - interval '11 years 3 months' where id = t_ficha.id('c001');
insert into public.enrollments (school_id, child_id, team_id, status, start_date)
values (t_ficha.id('A'), t_ficha.id('c001'), t_ficha.id('A2'), 'active', current_date - 30);
insert into public.enrollments (school_id, user_id, team_id, status, start_date)
values (t_ficha.id('A'), t_ficha.id('a06'), t_ficha.id('A1'), 'active', current_date - 30);
-- ===================== fin del preludio =====================
-- F04 · acudiente: ve SOLO evaluaciones firmadas de SUS hijos; la media se le
-- oculta si el niño tiene < 10 años (salvo que el club la encienda);
-- visible_familia = false le oculta todo; no escribe aunque esté en
-- user_school_ids().
do $$
declare v_f1 uuid; v_f2 uuid; v_borr uuid;
begin
  perform t_ficha.usuario(t_ficha.id('a02'));
  perform public.ficha_jugador_guardar_perfil('child', t_ficha.id('cf1'), t_ficha.id('A'), '{"sport_key":"futbol","position_key":"arquero"}');
  v_f1 := (public.ficha_jugador_guardar_evaluacion(t_ficha.payload('A1', 'child', t_ficha.id('cf1'), '2026-07-01', 70))->>'id')::uuid;
  perform public.ficha_jugador_firmar(v_f1, 1);
  v_borr := (public.ficha_jugador_guardar_evaluacion(t_ficha.payload('A1', 'child', t_ficha.id('cf1'), '2026-10-01', 90))->>'id')::uuid;
  v_f2 := (public.ficha_jugador_guardar_evaluacion(t_ficha.payload('A1', 'child', t_ficha.id('cf2'), '2026-10-01', 60))->>'id')::uuid;
  perform public.ficha_jugador_firmar(v_f2, 1);
  perform public.ficha_jugador_guardar_historial(t_ficha.id('A'), 'child', t_ficha.id('cf1'), '{"anio":2024,"club_nombre":"Club Anterior","partidos":12}');

  perform t_ficha.usuario(t_ficha.id('a04'));
  perform t_ficha.eq('acudiente: 2 firmadas, sin el borrador', t_ficha.n('ficha_jugador_evaluaciones'), 2::bigint);
  perform t_ficha.eq('acudiente: borrador invisible', (select count(*) from public.ficha_jugador_evaluaciones where id = v_borr), 0::bigint);
  perform t_ficha.eq('acudiente: puntajes solo de las firmadas', t_ficha.n('ficha_jugador_evaluacion_puntajes'), 12::bigint);
  perform t_ficha.eq('acudiente: firmas', t_ficha.n('ficha_jugador_evaluacion_firmas'), 2::bigint);
  perform t_ficha.eq('acudiente: media del de 13 sí', (select count(*) from public.ficha_jugador_evaluacion_medias where evaluacion_id = v_f1), 1::bigint);
  perform t_ficha.eq('acudiente: media del de 7 NO', (select count(*) from public.ficha_jugador_evaluacion_medias where evaluacion_id = v_f2), 0::bigint);
  perform t_ficha.eq('acudiente: perfil e historial', t_ficha.n('ficha_jugador_perfiles') + t_ficha.n('ficha_jugador_historial_manual'), 2::bigint);
  perform t_ficha.eq('puede_ver familia', public.ficha_jugador_puede_ver('child', t_ficha.id('cf1'), t_ficha.id('A')), 'familia');
  perform t_ficha.falla($q$select public.ficha_jugador_guardar_evaluacion(t_ficha.payload('A1', 'child', t_ficha.id('cf1'), '2026-01-01'))$q$, 'sin_permiso');
  perform t_ficha.falla(format($q$select public.ficha_jugador_firmar('%s', 1)$q$, v_borr), 'sin_permiso');
  perform t_ficha.falla($q$select public.ficha_jugador_guardar_perfil('child', t_ficha.id('cf1'), t_ficha.id('A'), '{"sport_key":"futbol"}')$q$, 'sin_permiso');
  perform t_ficha.falla($q$select public.ficha_jugador_guardar_historial(t_ficha.id('A'), 'child', t_ficha.id('cf1'), '{"anio":2023,"club_nombre":"X"}')$q$, 'sin_permiso');
  perform t_ficha.falla($q$select public.ficha_jugador_guardar_pruebas(t_ficha.id('A'), current_date, '[{"subject_type":"child","subject_id":"00000000-0000-4000-c000-0000000000f1","metric_key":"peso_kg","valor":40}]')$q$, 'sin_permiso');

  -- El club enciende la media del de 7 → la ve.
  perform t_ficha.usuario(t_ficha.id('a02'));
  perform public.ficha_jugador_guardar_perfil('child', t_ficha.id('cf2'), t_ficha.id('A'), '{"sport_key":"futbol","media_visible_familia":true}');
  perform t_ficha.usuario(t_ficha.id('a04'));
  perform t_ficha.eq('media encendida por el club', (select count(*) from public.ficha_jugador_evaluacion_medias where evaluacion_id = v_f2), 1::bigint);

  -- El club apaga la ficha de cf1 para la familia → no ve nada de cf1.
  perform t_ficha.usuario(t_ficha.id('a02'));
  perform public.ficha_jugador_guardar_perfil('child', t_ficha.id('cf1'), t_ficha.id('A'), '{"visible_familia":false}');
  perform t_ficha.usuario(t_ficha.id('a04'));
  perform t_ficha.eq('visible_familia=false: evaluaciones', (select count(*) from public.ficha_jugador_evaluaciones where subject_id = t_ficha.id('cf1')), 0::bigint);
  perform t_ficha.eq('visible_familia=false: puntajes', (select count(*) from public.ficha_jugador_evaluacion_puntajes where evaluacion_id = v_f1), 0::bigint);
  perform t_ficha.eq('visible_familia=false: media', (select count(*) from public.ficha_jugador_evaluacion_medias where evaluacion_id = v_f1), 0::bigint);
  perform t_ficha.eq('visible_familia=false: historial', t_ficha.n('ficha_jugador_historial_manual'), 0::bigint);
  perform t_ficha.eq('puede_ver con la ficha apagada', public.ficha_jugador_puede_ver('child', t_ficha.id('cf1'), t_ficha.id('A')), 'ninguno');
end $$;
rollback;
