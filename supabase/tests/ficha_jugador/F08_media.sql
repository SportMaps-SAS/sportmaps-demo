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
-- F08 · la media (§4.4): pesos 0, incompleta por cantidad y por peso, redondeo.
-- Los mismos casos están en bff/src/services/ficha-jugador.media.test.ts.
do $$
declare v uuid; m jsonb;
begin
  perform t_ficha.usuario(t_ficha.id('a02'));
  v := (public.ficha_jugador_guardar_evaluacion(t_ficha.payload('A1', 'child', t_ficha.id('cf1'), '2026-10-01', 70, 0))->>'id')::uuid;
  perform t_ficha.dueno();

  -- A: todos 70 salvo reflejos 75 → (75*1.5 + 70*4 + 70*1.5)/7 = 497.5/7 = 71.07 → 71
  update public.ficha_jugador_evaluacion_puntajes set puntaje = 70, no_evaluado = false where evaluacion_id = v;
  update public.ficha_jugador_evaluacion_puntajes set puntaje = 75 where evaluacion_id = v and attr_key = 'reflejos';
  m := public.ficha_jugador_calcular_media(v);
  perform t_ficha.eq('media A', (m->>'media')::int, 71);
  -- .5: cuatro de peso 1 con 70,70,71,71 (el resto peso 0) → 70.5 → 71.
  update public.ficha_jugador_evaluacion_puntajes set peso = 0 where evaluacion_id = v;
  update public.ficha_jugador_evaluacion_puntajes set peso = 1, puntaje = 70 where evaluacion_id = v and attr_key in ('juego_aereo','mano_a_mano');
  update public.ficha_jugador_evaluacion_puntajes set peso = 1, puntaje = 71 where evaluacion_id = v and attr_key in ('juego_con_pies','saque_distribucion');
  m := public.ficha_jugador_calcular_media(v);
  perform t_ficha.eq('redondeo .5 hacia arriba', (m->>'media')::int, 71);
  perform t_ficha.eq('peso 0 no cuenta', (m->>'con_peso')::int, 4);
  -- Incompleta por cantidad: 3 con peso > 0.
  update public.ficha_jugador_evaluacion_puntajes set peso = 0 where evaluacion_id = v and attr_key = 'saque_distribucion';
  m := public.ficha_jugador_calcular_media(v);
  perform t_ficha.eq('incompleta (<4)', m->>'media', null::text);
  perform t_ficha.eq('incompleta flag', (m->>'completa')::boolean, false);
  -- Incompleta por peso: 4 evaluados de peso 1 + 2 no evaluados de peso 3 (4 de 10 < 2/3).
  update public.ficha_jugador_evaluacion_puntajes set peso = 1, puntaje = 80 where evaluacion_id = v and attr_key in ('juego_aereo','mano_a_mano','juego_con_pies','saque_distribucion');
  update public.ficha_jugador_evaluacion_puntajes set peso = 3, puntaje = null, no_evaluado = true where evaluacion_id = v and attr_key in ('reflejos','ubicacion');
  m := public.ficha_jugador_calcular_media(v);
  perform t_ficha.eq('incompleta por peso', (m->>'completa')::boolean, false);
  -- Justo 2/3: 4 de peso 1 evaluados, 1 no evaluado de peso 2 (4 de 6).
  update public.ficha_jugador_evaluacion_puntajes set peso = 0 where evaluacion_id = v and attr_key = 'ubicacion';
  update public.ficha_jugador_evaluacion_puntajes set peso = 2 where evaluacion_id = v and attr_key = 'reflejos';
  m := public.ficha_jugador_calcular_media(v);
  perform t_ficha.eq('exactamente 2/3 cuenta', (m->>'media')::int, 80);

  -- Firmar vacía no; firmar incompleta sí (media NULL, «Evaluación incompleta»).
  perform t_ficha.usuario(t_ficha.id('a02'));
  perform t_ficha.falla(format($q$select public.ficha_jugador_firmar('%s', 1)$q$,
    (public.ficha_jugador_guardar_evaluacion(t_ficha.payload('A1', 'child', t_ficha.id('cf2'), '2026-10-01', 70, 0))->>'id')), 'evaluacion_vacia');
  perform t_ficha.eq('firma incompleta guarda media NULL',
    (public.ficha_jugador_firmar((public.ficha_jugador_guardar_evaluacion(t_ficha.payload('A1', 'child', t_ficha.id('cf1'), '2026-07-01', 70, 2))->>'id')::uuid, 1))->>'media', null::text);
end $$;
rollback;
