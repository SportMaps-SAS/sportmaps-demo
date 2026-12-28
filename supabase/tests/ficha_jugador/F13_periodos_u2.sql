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
-- F13 · U2 (migración 20261228114359): periodos, calendario, atributos comunes y
-- fijos, evaluaciones colgadas de un periodo y observaciones del club.
-- Plan: docs/specs/ficha-y-progreso-unificado.md §5.
do $$
declare p1 uuid; p2 uuid; pt1 uuid; pa2 uuid; pm uuid; m uuid; v uuid; r jsonb;
begin
  -- Backfill de tipos de las plantillas SportMaps.
  perform t_ficha.dueno();
  perform t_ficha.eq('backfill: ninguna plantilla SportMaps queda en «otro»',
    (select count(*) from public.ficha_jugador_atributos where school_id is null and tipo = 'otro'), 0::bigint);
  perform t_ficha.eq('backfill: genérico actitud_disciplina = actitudinal',
    (select tipo from public.ficha_jugador_atributos where school_id is null and sport_key = 'generico' and attr_key = 'actitud_disciplina'), 'actitudinal');

  -- Periodos: solo el admin los crea.
  perform t_ficha.usuario(t_ficha.id('a02'));
  r := public.ficha_jugador_guardar_periodo(jsonb_build_object('school_id', t_ficha.id('A'), 'team_id', t_ficha.id('A1'),
         'tipo', 'etapa', 'nombre', 'Conducción', 'inicio', '2027-02-01', 'fin', '2027-03-31', 'attr_keys', jsonb_build_array('reflejos')));
  p1 := (r->>'id')::uuid;
  perform t_ficha.eq('ventana por defecto: abre fin-7, cierra fin+14',
    ((r->>'ventana_abre')::date, (r->>'ventana_cierra')::date), ('2027-03-24'::date, '2027-04-14'::date));
  r := public.ficha_jugador_guardar_periodo(jsonb_build_object('school_id', t_ficha.id('A'), 'team_id', t_ficha.id('A1'),
         'tipo', 'etapa', 'nombre', 'Táctico', 'inicio', '2027-02-01', 'fin', '2027-03-31', 'attr_keys', jsonb_build_array('ubicacion')));
  p2 := (r->>'id')::uuid;
  perform t_ficha.falla($q$select public.ficha_jugador_guardar_periodo('{"school_id":"00000000-0000-4000-b000-000000000001","team_id":"1076d0e9-6fae-4dd4-803d-d9c8cabf6394","tipo":"etapa","nombre":"Conducción","inicio":"2027-02-01","fin":"2027-03-31"}')$q$, 'periodo_duplicado');
  perform t_ficha.falla($q$select public.ficha_jugador_guardar_periodo('{"school_id":"00000000-0000-4000-b000-000000000001","team_id":"1076d0e9-6fae-4dd4-803d-d9c8cabf6394","tipo":"mesociclo","nombre":"M","inicio":"2027-02-01","fin":"2027-03-31"}')$q$, 'periodo_mesociclo_se_crea_desde_el_mesociclo');
  perform t_ficha.falla($q$select public.ficha_jugador_guardar_periodo('{"school_id":"00000000-0000-4000-b000-000000000001","team_id":"1076d0e9-6fae-4dd4-803d-d9c8cabf6394","tipo":"etapa","nombre":"Y","inicio":"2027-02-01","fin":"2027-03-31","attr_keys":["no_existe"]}')$q$, 'atributo_desconocido');
  perform t_ficha.falla($q$select public.ficha_jugador_guardar_periodo('{"school_id":"00000000-0000-4000-b000-000000000001","team_id":"1076d0e9-6fae-4dd4-803d-d9c8cabf6394","tipo":"etapa","nombre":"Z","inicio":"2027-03-31","fin":"2027-02-01"}')$q$, 'periodos_fechas_check');
  perform t_ficha.usuario(t_ficha.id('a03'));
  perform t_ficha.falla($q$select public.ficha_jugador_guardar_periodo('{"school_id":"00000000-0000-4000-b000-000000000001","team_id":"1076d0e9-6fae-4dd4-803d-d9c8cabf6394","tipo":"etapa","nombre":"X","inicio":"2027-02-01","fin":"2027-03-31"}')$q$, 'solo_admin');
  perform t_ficha.usuario(t_ficha.id('a07')); -- dueño de OTRA escuela: la ficha de A está habilitada, pero él no es admin de A
  perform t_ficha.falla($q$select public.ficha_jugador_guardar_periodo('{"school_id":"00000000-0000-4000-b000-000000000001","team_id":"1076d0e9-6fae-4dd4-803d-d9c8cabf6394","tipo":"etapa","nombre":"X","inicio":"2027-02-01","fin":"2027-03-31"}')$q$, 'solo_admin');

  -- Calendario por cadencia: idempotente y solo admin.
  perform t_ficha.usuario(t_ficha.id('a02'));
  perform t_ficha.eq('trimestral 2027 crea 4', public.ficha_jugador_generar_calendario(t_ficha.id('A1'), 'trimestral', 2027), 4);
  perform t_ficha.eq('trimestral 2027 otra vez crea 0', public.ficha_jugador_generar_calendario(t_ficha.id('A1'), 'trimestral', 2027), 0);
  perform t_ficha.eq('T1 empieza el 1-ene y T4 termina el 31-dic',
    (select (min(inicio), max(fin)) from public.ficha_jugador_periodos where team_id = t_ficha.id('A1') and tipo = 'trimestre'),
    ('2027-01-01'::date, '2027-12-31'::date));
  perform t_ficha.eq('mensual 2027 crea 12', public.ficha_jugador_generar_calendario(t_ficha.id('A1'), 'mensual', 2027), 12);
  perform t_ficha.falla($q$select public.ficha_jugador_generar_calendario('1076d0e9-6fae-4dd4-803d-d9c8cabf6394', 'diaria', 2027)$q$, 'cadencia_invalida');
  pt1 := (select id from public.ficha_jugador_periodos where team_id = t_ficha.id('A1') and tipo = 'trimestre' order by inicio limit 1);
  perform t_ficha.eq('copiar a otro equipo: 2 etapas + 4 trimestres + 12 meses', public.ficha_jugador_copiar_calendario(t_ficha.id('A1'), t_ficha.id('A2'), 2027), 18);
  perform t_ficha.eq('copiar otra vez copia 0', public.ficha_jugador_copiar_calendario(t_ficha.id('A1'), t_ficha.id('A2'), 2027), 0);
  pa2 := (select id from public.ficha_jugador_periodos where team_id = t_ficha.id('A2') and tipo = 'trimestre' order by inicio limit 1);
  perform t_ficha.falla($q$select public.ficha_jugador_copiar_calendario('1076d0e9-6fae-4dd4-803d-d9c8cabf6394', '1076d0e9-6fae-4dd4-803d-d9c8cabf6394', 2027)$q$, 'equipos_invalidos');
  perform t_ficha.usuario(t_ficha.id('a03'));
  perform t_ficha.falla($q$select public.ficha_jugador_generar_calendario('1076d0e9-6fae-4dd4-803d-d9c8cabf6394', 'anual', 2027)$q$, 'solo_admin');

  -- Periodo del mesociclo: lo asegura el entrenador, una sola vez.
  perform t_ficha.dueno();
  insert into public.training_mesocycles (school_id, team_id, starts_on, ends_on, created_by)
  values (t_ficha.id('A'), t_ficha.id('A1'), '2027-05-03', '2027-05-30', t_ficha.id('a02')) returning id into m;
  perform t_ficha.usuario(t_ficha.id('a03'));
  pm := public.ficha_jugador_asegurar_periodo_mesociclo(m);
  perform t_ficha.eq('asegurar mesociclo es idempotente', public.ficha_jugador_asegurar_periodo_mesociclo(m), pm);
  perform t_ficha.eq('un solo periodo por mesociclo', (select count(*) from public.ficha_jugador_periodos where mesociclo_id = m), 1::bigint);
  perform t_ficha.usuario(t_ficha.id('a05'));
  perform t_ficha.falla(format($q$select public.ficha_jugador_asegurar_periodo_mesociclo('%s')$q$, m), 'sin_permiso');

  -- Evaluaciones colgadas de una etapa.
  perform t_ficha.usuario(t_ficha.id('a03'));
  r := public.ficha_jugador_guardar_evaluacion(jsonb_build_object('school_id', t_ficha.id('A'), 'team_id', t_ficha.id('A1'),
         'subject_type', 'child', 'subject_id', t_ficha.id('cf1'), 'periodo_id', p1, 'sport_key', 'futbol', 'position_key', 'arquero',
         'puntajes', jsonb_build_array(jsonb_build_object('attr_key', 'reflejos', 'puntaje', 70))));
  v := (r->>'id')::uuid;
  perform t_ficha.eq('la etapa guarda solo sus atributos', (select count(*) from public.ficha_jugador_evaluacion_puntajes where evaluacion_id = v), 1::bigint);
  perform t_ficha.eq('el puntaje copia el tipo del atributo', (select tipo from public.ficha_jugador_evaluacion_puntajes where evaluacion_id = v), 'tecnico');
  perform t_ficha.eq('la evaluación toma tipo, fechas y temporada del periodo',
    (select (periodo_tipo, periodo_inicio, periodo_fin, temporada) from public.ficha_jugador_evaluaciones where id = v),
    ('etapa'::text, '2027-02-01'::date, '2027-03-31'::date, 2027::smallint));
  perform t_ficha.falla(format($q$select public.ficha_jugador_guardar_evaluacion('{"school_id":"00000000-0000-4000-b000-000000000001","team_id":"1076d0e9-6fae-4dd4-803d-d9c8cabf6394","subject_type":"child","subject_id":"00000000-0000-4000-c000-0000000000f1","periodo_id":"%s","sport_key":"futbol","position_key":"arquero","puntajes":[{"attr_key":"reflejos","puntaje":70}]}')$q$, p2), 'atributo_desconocido');
  perform t_ficha.eq('el rechazo no deja evaluación a medias', (select count(*) from public.ficha_jugador_evaluaciones where periodo_id = p2), 0::bigint);
  r := public.ficha_jugador_guardar_evaluacion(jsonb_build_object('school_id', t_ficha.id('A'), 'team_id', t_ficha.id('A1'),
         'subject_type', 'child', 'subject_id', t_ficha.id('cf1'), 'periodo_id', p2, 'sport_key', 'futbol', 'position_key', 'arquero',
         'puntajes', jsonb_build_array(jsonb_build_object('attr_key', 'ubicacion', 'puntaje', 55))));
  perform t_ficha.eq('segunda etapa con el mismo inicio sí se evalúa', (select count(*) from public.ficha_jugador_evaluaciones where subject_id = t_ficha.id('cf1') and periodo_tipo = 'etapa'), 2::bigint);
  perform t_ficha.falla(format($q$select public.ficha_jugador_guardar_evaluacion('{"school_id":"00000000-0000-4000-b000-000000000001","team_id":"1076d0e9-6fae-4dd4-803d-d9c8cabf6394","subject_type":"child","subject_id":"00000000-0000-4000-c000-0000000000f1","periodo_id":"%s","sport_key":"futbol","position_key":"arquero"}')$q$, p1), 'version_conflict');
  perform t_ficha.falla(format($q$select public.ficha_jugador_guardar_evaluacion('{"school_id":"00000000-0000-4000-b000-000000000001","team_id":"a748cfd5-8066-432e-bfa8-23a4fcd25cb3","subject_type":"child","subject_id":"00000000-0000-4000-c000-000000000001","periodo_id":"%s","sport_key":"futbol","position_key":"arquero"}')$q$, p1), 'periodo_de_otro_equipo');
  perform t_ficha.falla(format($q$select public.ficha_jugador_guardar_evaluacion('{"school_id":"00000000-0000-4000-b000-000000000001","team_id":"a748cfd5-8066-432e-bfa8-23a4fcd25cb3","subject_type":"child","subject_id":"00000000-0000-4000-c000-000000000001","periodo_id":"%s","sport_key":"futbol","position_key":"arquero"}')$q$, pa2), 'sin_permiso');
  -- Compatibilidad: sin periodo_id, plantilla completa de la posición.
  r := public.ficha_jugador_guardar_evaluacion(t_ficha.payload('A1', 'child', t_ficha.id('cf2'), '2026-10-01'));
  perform t_ficha.eq('sin periodo_id guarda los 6 atributos', (select count(*) from public.ficha_jugador_evaluacion_puntajes where evaluacion_id = (r->>'id')::uuid), 6::bigint);

  -- Atributo común fijo: entra en toda evaluación nueva del deporte.
  perform t_ficha.usuario(t_ficha.id('a02'));
  perform t_ficha.eq('admin define un atributo común fijo con guía',
    public.ficha_jugador_ajustar_plantilla(t_ficha.id('A'), 'futbol', 'comun',
      '[{"attr_key":"disciplina","nombre":"Disciplina","tipo":"actitudinal","fijo_en_todas":true,"guia_por_nivel":{"inicial":"Necesita recordatorios constantes","logrado":"Cumple las normas"}}]'::jsonb), 1);
  perform t_ficha.falla($q$select public.ficha_jugador_ajustar_plantilla('00000000-0000-4000-b000-000000000001','futbol','comun','[{"attr_key":"x2","nombre":"X","guia_por_nivel":{"genial":"sí"}}]'::jsonb)$q$, 'atributos_guia_check');
  perform t_ficha.falla(format($q$select public.ficha_jugador_ajustar_plantilla('00000000-0000-4000-b000-000000000001','futbol','comun','[{"attr_key":"x1","nombre":"X","guia_por_nivel":{"inicial":"%s"}}]'::jsonb)$q$, repeat('a', 141)), 'guia_invalida');
  perform t_ficha.eq('ajustar una posición normal con fijo_en_todas guarda 1 atributo',
    public.ficha_jugador_ajustar_plantilla(t_ficha.id('A'), 'futbol', 'defensa', '[{"attr_key":"marca","nombre":"Marca","fijo_en_todas":true}]'::jsonb), 1);
  perform t_ficha.eq('…y el fijo quedó en false (solo vale en comun)',
    (select fijo_en_todas from public.ficha_jugador_atributos where school_id = t_ficha.id('A') and position_key = 'defensa' and attr_key = 'marca'), false);
  perform t_ficha.falla($q$select public.ficha_jugador_ajustar_plantilla('00000000-0000-4000-b000-000000000001','futbol','defensa',
    '[{"attr_key":"a1","nombre":"A1"},{"attr_key":"a2","nombre":"A2"},{"attr_key":"a3","nombre":"A3"},{"attr_key":"a4","nombre":"A4"},{"attr_key":"a5","nombre":"A5"},{"attr_key":"a6","nombre":"A6"},{"attr_key":"a7","nombre":"A7"},{"attr_key":"a8","nombre":"A8"}]'::jsonb)$q$, 'entre_1_y_8_atributos_activos');
  perform t_ficha.usuario(t_ficha.id('a03'));
  perform t_ficha.falla($q$select public.ficha_jugador_ajustar_plantilla('00000000-0000-4000-b000-000000000001','futbol','comun','[]'::jsonb)$q$, 'solo_admin');
  perform t_ficha.usuario(t_ficha.id('a03'));
  r := public.ficha_jugador_guardar_evaluacion(jsonb_build_object('school_id', t_ficha.id('A'), 'team_id', t_ficha.id('A1'),
         'subject_type', 'child', 'subject_id', t_ficha.id('cf1'), 'periodo_id', pt1, 'sport_key', 'futbol', 'position_key', 'arquero',
         'puntajes', jsonb_build_array(jsonb_build_object('attr_key', 'disciplina', 'puntaje', 80))));
  perform t_ficha.eq('trimestre sin attr_keys = 6 de la posición + 1 fijo', (select count(*) from public.ficha_jugador_evaluacion_puntajes where evaluacion_id = (r->>'id')::uuid), 7::bigint);

  -- Cierre y bloqueos del periodo.
  perform t_ficha.usuario(t_ficha.id('a02'));
  perform t_ficha.falla(format($q$select public.ficha_jugador_guardar_periodo('{"id":"%s","fin":"2027-04-15"}')$q$, p1), 'periodo_con_evaluaciones');
  perform t_ficha.eq('se puede cerrar un periodo con evaluaciones', public.ficha_jugador_guardar_periodo(jsonb_build_object('id', p1, 'estado', 'cerrado'))->>'estado', 'cerrado');
  perform t_ficha.usuario(t_ficha.id('a03'));
  perform t_ficha.falla(format($q$select public.ficha_jugador_guardar_evaluacion('{"id":"%s","version":1,"fortalezas":"x"}')$q$, v), 'periodo_cerrado');
  perform t_ficha.falla(format($q$select public.ficha_jugador_guardar_evaluacion('{"school_id":"00000000-0000-4000-b000-000000000001","team_id":"1076d0e9-6fae-4dd4-803d-d9c8cabf6394","subject_type":"child","subject_id":"00000000-0000-4000-c000-0000000000f2","periodo_id":"%s","sport_key":"futbol","position_key":"arquero"}')$q$, p1), 'periodo_cerrado');
  perform t_ficha.usuario(t_ficha.id('a02'));
  perform t_ficha.falla(format($q$select public.ficha_jugador_borrar_periodo('%s')$q$, p1), 'periodo_con_evaluaciones');
  perform public.ficha_jugador_borrar_periodo((select id from public.ficha_jugador_periodos where team_id = t_ficha.id('A2') and tipo = 'mes' limit 1));

  -- Observaciones del club: escribe el admin; ve la escuela.
  perform t_ficha.eq('admin guarda observaciones del club',
    public.ficha_jugador_guardar_periodo_extra(p2, 'child', t_ficha.id('cf1'), 'Mejoró la conducción')->>'observaciones_club', 'Mejoró la conducción');
  perform public.ficha_jugador_guardar_periodo_extra(p2, 'child', t_ficha.id('cf1'), 'Segunda versión');
  perform t_ficha.eq('una sola fila por periodo y deportista', (select count(*) from public.ficha_jugador_periodo_extra where periodo_id = p2), 1::bigint);
  perform t_ficha.falla(format($q$select public.ficha_jugador_guardar_periodo_extra('%s','child','00000000-0000-4000-c000-000000000001','x')$q$, p2), 'deportista_no_pertenece_al_equipo');
  perform t_ficha.usuario(t_ficha.id('a03'));
  perform t_ficha.falla(format($q$select public.ficha_jugador_guardar_periodo_extra('%s','child','00000000-0000-4000-c000-0000000000f1','x')$q$, p2), 'solo_admin');
  perform t_ficha.eq('el entrenador lee las observaciones de su equipo', t_ficha.n('ficha_jugador_periodo_extra'), 1::bigint);

  -- RLS de lectura y privilegios.
  perform t_ficha.eq('el entrenador solo lee periodos de su equipo',
    (select count(*) from public.ficha_jugador_periodos where team_id <> t_ficha.id('A1')), 0::bigint);
  perform t_ficha.usuario(t_ficha.id('a05'));
  perform t_ficha.eq('un acudiente ajeno lee 0 periodos', t_ficha.n('ficha_jugador_periodos'), 0::bigint);
  perform t_ficha.eq('un acudiente ajeno lee 0 observaciones', t_ficha.n('ficha_jugador_periodo_extra'), 0::bigint);
  perform t_ficha.usuario(t_ficha.id('a07'));
  perform t_ficha.eq('el dueño de otra escuela lee 0 de esta', (select count(*) from public.ficha_jugador_periodos where school_id = t_ficha.id('A')), 0::bigint);
  perform t_ficha.usuario(t_ficha.id('a02'));
  perform t_ficha.falla($q$insert into public.ficha_jugador_periodos(school_id,team_id,tipo,nombre,inicio,fin,ventana_abre,ventana_cierra) values ('00000000-0000-4000-b000-000000000001','1076d0e9-6fae-4dd4-803d-d9c8cabf6394','libre','H','2027-01-01','2027-01-02','2027-01-01','2027-01-02')$q$, 'permission denied');
  perform t_ficha.anonimo();
  perform t_ficha.falla($q$select count(*) from public.ficha_jugador_periodos$q$, 'permission denied');
  perform t_ficha.falla($q$select count(*) from public.ficha_jugador_periodo_extra$q$, 'permission denied');
  perform t_ficha.falla($q$select public.ficha_jugador_guardar_periodo('{}')$q$, 'permission denied');
  perform t_ficha.usuario(t_ficha.id('a02'));
  perform t_ficha.falla($q$select public._ficha_jugador_plantilla_periodo('00000000-0000-4000-b000-000000000001','futbol','arquero',null)$q$, 'permission denied');
end $$;
rollback;
