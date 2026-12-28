-- =============================================================================
-- 20261126162436_ficha_jugador_f1_modelo.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-11-26   Versión anterior: 20261126161937
-- Objetivo: PAR-1 «Ficha técnica global» F1 — modelo de datos, sin pantallas
--   (docs/specs/ficha-tecnica-global.md §4, §8 F1, respuestas del 2026-11-26).
--   1) Flag school_settings.ficha_tecnica_enabled (false para todas) y mes de
--      inicio de temporada (D8). NO se toca v_school_entitlements (ver NOTA 1).
--   2) Catálogo: posiciones, atributos 0–100 con peso, 4 estadísticas por
--      posición. Plantillas SportMaps (school_id NULL) de fútbol POR/DEF/MED/DEL,
--      natación (5 estilos) y genérico. Voleibol y baloncesto van COMENTADAS al
--      final: las revisa un entrenador de Dynasty/Monster antes de sembrarlas.
--      Override por club: el admin copia la plantilla (filas con su school_id).
--   3) Perfil deportivo del deportista por club (posición estructurada, lado
--      hábil, visibilidad para la familia y de la media).
--   4) Evaluación por periodo con puntajes (nombre y peso copiados), firmas que
--      congelan, y la media en tabla aparte (ver NOTA 2).
--   5) Baremos de pruebas físicas por edad y sexo: referencia publicada
--      (Ortega et al. 2023, FitBack) para salto largo, course navette y prensión.
--      Velocidad 30 m, CMJ, T-test y Yo-Yo quedan SIN baremo (no hay tabla
--      publicada por edad y sexo comparable): se muestran sin nivel.
--   6) Historial manual anterior a SportMaps.
--   7) match_lineup_players.saves (atajadas, D15) y performance_entries acepta
--      context_type 'prueba_fisica' y 'ficha'.
--   8) Métricas físicas de la ficha en sport_metric_definitions (fútbol).
--   9) Lema del club: RPC update_school_lema (ver NOTA 3).
--  10) Función de la media (§4.4) y RPCs SECURITY DEFINER transaccionales con
--      alcance validado ADENTRO y atado al school_id / team_id.
--
-- RLS: solo SELECT a authenticated; nadie escribe directo (sin policies de
--   escritura, sin GRANT de escritura). anon sin nada. Admin del club ve todo;
--   entrenador ve a los deportistas de sus equipos (inscripción activa o
--   children.team_id); familia (acudiente del niño, el adulto, el atleta
--   vinculado) ve el perfil y SOLO evaluaciones firmadas si visible_familia; la
--   media se oculta a la familia si el deportista tiene < 10 años, salvo que el
--   club la encienda (media_visible_familia = true).
--
-- NOTA 1 (MOD-37): 20261125190617 (sin aplicar) recrea v_school_entitlements.
--   Si esta migración también la recreara, el orden de aplicación rompería a una
--   de las dos. Por eso F1 NO toca la vista: el flag vive en school_settings y
--   se expone en la vista en F2, después de aplicar MOD-37. Nada de este archivo
--   lee teams.default_match_minutes (vallas invictas = F2, en el BFF). Esta
--   migración se aplica con o sin MOD-37.
-- NOTA 2 (media aparte): RLS filtra filas, no columnas. La regla «media oculta
--   a la familia en menores de 10» no cabe en la policy de la evaluación (la
--   familia sí ve los atributos), así que la media vive en
--   ficha_jugador_evaluacion_medias con su propia policy.
-- NOTA 3 (lema): update_school_branding cambió de firma hoy en otra sesión
--   (20261126154553). Agregarle p_lema obliga a DROP + CREATE de una función que
--   usa la pantalla de Identidad del club. Va en una RPC aparte con el mismo gate
--   (admin de ESA escuela), el mismo límite de 10 cambios/hora y la misma
--   bitácora branding_change_log.
-- NOTA 4 (performance_entries): la copia de puntajes al firmar (§4.3) NO se hace
--   en F1: la policy de lectura de performance_entries deja a la familia leer
--   todo lo de su hijo, lo que se saltaría visible_familia y la regla de < 10
--   años. Se decide en F7 (PAR-7) junto con esa policy. Las pruebas físicas sí
--   van a performance_entries (la familia las ve, §5.3).
--
-- RADIO: tablas nuevas vacías. Cambios sobre tablas vivas: ADD COLUMN nullable o
--   con default constante (solo metadatos) en school_settings y
--   match_lineup_players; el CHECK de performance_entries se reemplaza por uno
--   MÁS amplio (NOT VALID + VALIDATE, sin AccessExclusive durante el escaneo).
--   INSERT en sport_metric_definitions solo para fútbol, ON CONFLICT DO NOTHING.
-- ROLLBACK: DROP de las tablas/funciones ficha_jugador_*, update_school_lema;
--   DROP COLUMN school_settings.ficha_tecnica_enabled / ficha_temporada_mes_inicio,
--   match_lineup_players.saves; restaurar el CHECK de context_type de 4 valores
--   (solo si no hay filas 'prueba_fisica'/'ficha'); DELETE de las métricas
--   sembradas (metric_key de la sección 8).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '3s';

-- =============================================================================
-- 1. Flag y temporada
-- =============================================================================
ALTER TABLE public.school_settings
  ADD COLUMN IF NOT EXISTS ficha_tecnica_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ficha_temporada_mes_inicio smallint NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.school_settings'::regclass
                    AND conname = 'school_settings_ficha_temporada_mes_inicio_check') THEN
    ALTER TABLE public.school_settings
      ADD CONSTRAINT school_settings_ficha_temporada_mes_inicio_check
      CHECK (ficha_temporada_mes_inicio BETWEEN 1 AND 12) NOT VALID;
  END IF;
END $$;

COMMENT ON COLUMN public.school_settings.ficha_tecnica_enabled IS
  'PAR-1: ficha técnica global. Incluida en todos los planes; el flag es para el despliegue por pilotos (Carmel primero). Las RPCs ficha_jugador_* lo validan ADENTRO.';
COMMENT ON COLUMN public.school_settings.ficha_temporada_mes_inicio IS
  'PAR-1 D8: mes (1–12) en que empieza la temporada del club. 1 = año calendario.';

-- =============================================================================
-- 2. Catálogo
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.ficha_jugador_posiciones (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     uuid        REFERENCES public.schools(id) ON DELETE CASCADE,
  sport_key     text        NOT NULL CHECK (sport_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  position_key  text        NOT NULL CHECK (position_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  sigla         text        NOT NULL CHECK (char_length(sigla) BETWEEN 1 AND 4),
  nombre        text        NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 60),
  zona_key      text        CHECK (zona_key IS NULL OR char_length(zona_key) <= 40),
  zona_texto    text        CHECK (zona_texto IS NULL OR char_length(zona_texto) <= 80),
  lineup_code   text        CHECK (lineup_code IS NULL OR lineup_code = ANY (ARRAY['arquero','defensa','medio','delantero'])),
  orden         smallint    NOT NULL DEFAULT 0,
  activo        boolean     NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ficha_jugador_posiciones_uq
  ON public.ficha_jugador_posiciones (COALESCE(school_id, '00000000-0000-0000-0000-000000000000'::uuid), sport_key, position_key);
COMMENT ON TABLE public.ficha_jugador_posiciones IS
  'PAR-1 §4.1: posiciones por deporte. school_id NULL = plantilla SportMaps; con school_id = la del club.';

CREATE TABLE IF NOT EXISTS public.ficha_jugador_atributos (
  id            uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     uuid         REFERENCES public.schools(id) ON DELETE CASCADE,
  sport_key     text         NOT NULL CHECK (sport_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  position_key  text         NOT NULL CHECK (position_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  attr_key      text         NOT NULL CHECK (attr_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  nombre        text         NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 40),
  descripcion   text         CHECK (descripcion IS NULL OR char_length(descripcion) <= 200),
  peso          numeric(4,2) NOT NULL DEFAULT 1 CHECK (peso >= 0 AND peso <= 10),
  orden         smallint     NOT NULL DEFAULT 0,
  activo        boolean      NOT NULL DEFAULT true,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ficha_jugador_atributos_uq
  ON public.ficha_jugador_atributos (COALESCE(school_id, '00000000-0000-0000-0000-000000000000'::uuid), sport_key, position_key, attr_key);
COMMENT ON TABLE public.ficha_jugador_atributos IS
  'PAR-1 §4.1: atributos 0–100 por posición con peso (0 = no cuenta en la media). Máx. 8 activos por posición (lo valida la RPC). Si el club tiene filas propias para (deporte, posición), se usan SOLO esas.';

CREATE TABLE IF NOT EXISTS public.ficha_jugador_estadisticas_def (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  sport_key     text        NOT NULL CHECK (sport_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  position_key  text        NOT NULL CHECK (position_key = '*' OR position_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  stat_key      text        NOT NULL CHECK (stat_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  nombre        text        NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 40),
  fuente        text        NOT NULL CHECK (fuente = ANY (ARRAY['futbol_alineacion','futbol_eventos','futbol_vallas','partido_stats','competencias','asistencia','generico'])),
  orden         smallint    NOT NULL CHECK (orden BETWEEN 1 AND 4),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sport_key, position_key, stat_key),
  UNIQUE (sport_key, position_key, orden)
);
COMMENT ON TABLE public.ficha_jugador_estadisticas_def IS
  'PAR-1 §4.1/§4.5: las 4 estadísticas de temporada por deporte y posición (''*'' = todas). Solo plantilla SportMaps; se LEEN de partidos/asistencia, no se capturan aquí.';

-- =============================================================================
-- 3. Perfil deportivo
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.ficha_jugador_perfiles (
  id                       uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id                uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  subject_type             text        NOT NULL CHECK (subject_type = ANY (ARRAY['profile','child','unregistered'])),
  subject_id               uuid        NOT NULL,
  sport_key                text        NOT NULL CHECK (sport_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  position_key             text        CHECK (position_key IS NULL OR position_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  position_key_2           text        CHECK (position_key_2 IS NULL OR position_key_2 ~ '^[a-z][a-z0-9_]{1,30}$'),
  lado_habil               text        CHECK (lado_habil IS NULL OR lado_habil = ANY (ARRAY['derecho','izquierdo','ambos'])),
  visible_familia          boolean     NOT NULL DEFAULT true,
  media_visible_familia    boolean,
  consentimiento_compartir jsonb       CHECK (consentimiento_compartir IS NULL OR jsonb_typeof(consentimiento_compartir) = 'object'),
  updated_by               uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, subject_type, subject_id)
);
CREATE INDEX IF NOT EXISTS idx_ficha_jugador_perfiles_subject ON public.ficha_jugador_perfiles (subject_type, subject_id);
COMMENT ON COLUMN public.ficha_jugador_perfiles.media_visible_familia IS
  'NULL = regla por defecto (oculta a la familia si el deportista tiene < 10 años). true/false = decisión del club.';
COMMENT ON COLUMN public.ficha_jugador_perfiles.consentimiento_compartir IS
  'F5: { por: profile_id, en: timestamptz } escrito SOLO por la familia. F1 no lo escribe.';

-- =============================================================================
-- 4. Evaluaciones, puntajes, medias y firmas
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.ficha_jugador_evaluaciones (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  team_id           uuid        REFERENCES public.teams(id) ON DELETE SET NULL,
  subject_type      text        NOT NULL CHECK (subject_type = ANY (ARRAY['profile','child','unregistered'])),
  subject_id        uuid        NOT NULL,
  periodo_tipo      text        NOT NULL CHECK (periodo_tipo = ANY (ARRAY['trimestre','semestre','anual','libre'])),
  periodo_inicio    date        NOT NULL,
  periodo_fin       date        NOT NULL,
  temporada         smallint    NOT NULL CHECK (temporada BETWEEN 2000 AND 2100),
  sport_key         text        NOT NULL CHECK (sport_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  position_key      text        NOT NULL CHECK (position_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  status            text        NOT NULL DEFAULT 'borrador' CHECK (status = ANY (ARRAY['borrador','firmada','anulada'])),
  fortalezas        text        CHECK (fortalezas IS NULL OR char_length(fortalezas) <= 600),
  a_mejorar         text        CHECK (a_mejorar  IS NULL OR char_length(a_mejorar)  <= 600),
  objetivos         text        CHECK (objetivos  IS NULL OR char_length(objetivos)  <= 600),
  version           integer     NOT NULL DEFAULT 1 CHECK (version >= 1),
  firmada_en        timestamptz,
  anulada_en        timestamptz,
  anulada_por       uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  motivo_anulacion  text        CHECK (motivo_anulacion IS NULL OR char_length(motivo_anulacion) <= 300),
  created_by        uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by        uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ficha_jugador_evaluaciones_periodo_check CHECK (periodo_fin >= periodo_inicio AND periodo_fin - periodo_inicio <= 366),
  CONSTRAINT ficha_jugador_evaluaciones_firmada_check CHECK (status = 'borrador' OR firmada_en IS NOT NULL OR status = 'anulada'),
  CONSTRAINT ficha_jugador_evaluaciones_anulada_check CHECK (status <> 'anulada' OR (anulada_en IS NOT NULL AND motivo_anulacion IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ficha_jugador_evaluaciones_periodo_uq
  ON public.ficha_jugador_evaluaciones (school_id, subject_type, subject_id, periodo_tipo, periodo_inicio)
  WHERE status <> 'anulada';
CREATE INDEX IF NOT EXISTS idx_ficha_jugador_evaluaciones_subject ON public.ficha_jugador_evaluaciones (subject_type, subject_id, periodo_inicio DESC);
CREATE INDEX IF NOT EXISTS idx_ficha_jugador_evaluaciones_team    ON public.ficha_jugador_evaluaciones (team_id, periodo_inicio DESC);
COMMENT ON TABLE public.ficha_jugador_evaluaciones IS
  'PAR-1 §4.3: evaluación del cuerpo técnico por periodo. Firmar congela (no se edita: se anula y se hace otra). Control optimista por version. Escritura solo por RPC.';

CREATE TABLE IF NOT EXISTS public.ficha_jugador_evaluacion_puntajes (
  evaluacion_id uuid         NOT NULL REFERENCES public.ficha_jugador_evaluaciones(id) ON DELETE CASCADE,
  attr_key      text         NOT NULL,
  nombre        text         NOT NULL,
  peso          numeric(4,2) NOT NULL CHECK (peso >= 0 AND peso <= 10),
  orden         smallint     NOT NULL DEFAULT 0,
  puntaje       smallint     CHECK (puntaje IS NULL OR puntaje BETWEEN 0 AND 100),
  no_evaluado   boolean      NOT NULL DEFAULT false,
  CONSTRAINT ficha_jugador_evaluacion_puntajes_forma_check CHECK ((puntaje IS NULL) = no_evaluado),
  PRIMARY KEY (evaluacion_id, attr_key)
);
COMMENT ON TABLE public.ficha_jugador_evaluacion_puntajes IS
  'PAR-1 §4.3: nota 0–100 por atributo. nombre y peso COPIADOS de la plantilla vigente al guardar: cambiar la plantilla no reescribe evaluaciones viejas.';

CREATE TABLE IF NOT EXISTS public.ficha_jugador_evaluacion_medias (
  evaluacion_id uuid        PRIMARY KEY REFERENCES public.ficha_jugador_evaluaciones(id) ON DELETE CASCADE,
  media         smallint    CHECK (media IS NULL OR media BETWEEN 0 AND 100),
  completa      boolean     NOT NULL,
  detalle       jsonb       NOT NULL,
  calculada_en  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ficha_jugador_evaluacion_medias_forma_check CHECK ((media IS NULL) = (NOT completa))
);
COMMENT ON TABLE public.ficha_jugador_evaluacion_medias IS
  'PAR-1 §4.4: media congelada al firmar (pesos usados en detalle). Tabla aparte porque a la familia se le oculta en menores de 10 (RLS filtra filas, no columnas).';

CREATE TABLE IF NOT EXISTS public.ficha_jugador_evaluacion_firmas (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  evaluacion_id  uuid        NOT NULL REFERENCES public.ficha_jugador_evaluaciones(id) ON DELETE CASCADE,
  firmante       uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  staff_id       uuid        REFERENCES public.school_staff(id) ON DELETE SET NULL,
  nombre_impreso text        NOT NULL CHECK (char_length(btrim(nombre_impreso)) BETWEEN 1 AND 120),
  cargo          text        NOT NULL DEFAULT 'Entrenador' CHECK (char_length(btrim(cargo)) BETWEEN 1 AND 60),
  firmado_en     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (evaluacion_id, firmante)
);
COMMENT ON TABLE public.ficha_jugador_evaluacion_firmas IS
  'PAR-1 §4.3/D13: quién firma (registro + nombre impreso; sin firma manuscrita en v1). La primera firma pasa la evaluación a firmada; los demás cosignan.';

-- =============================================================================
-- 5. Baremos de pruebas físicas
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.ficha_jugador_baremos (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid        REFERENCES public.schools(id) ON DELETE CASCADE,
  metric_key       text        NOT NULL CHECK (metric_key ~ '^[a-z][a-z0-9_]{1,60}$'),
  sexo             text        NOT NULL CHECK (sexo = ANY (ARRAY['M','F','todos'])),
  edad_min         smallint    NOT NULL CHECK (edad_min BETWEEN 3 AND 99),
  edad_max         smallint    NOT NULL CHECK (edad_max BETWEEN 3 AND 99),
  corte_medio      numeric     NOT NULL,
  corte_bueno      numeric     NOT NULL,
  corte_excelente  numeric     NOT NULL,
  fuente           text        NOT NULL CHECK (char_length(btrim(fuente)) BETWEEN 3 AND 400),
  nota             text        CHECK (nota IS NULL OR char_length(nota) <= 400),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ficha_jugador_baremos_edades_check CHECK (edad_max >= edad_min),
  -- La dirección la dan los cortes: crecientes = más es mejor; decrecientes = menos es mejor.
  CONSTRAINT ficha_jugador_baremos_cortes_check CHECK (
       (corte_medio < corte_bueno AND corte_bueno < corte_excelente)
    OR (corte_medio > corte_bueno AND corte_bueno > corte_excelente))
);
CREATE UNIQUE INDEX IF NOT EXISTS ficha_jugador_baremos_uq
  ON public.ficha_jugador_baremos (COALESCE(school_id, '00000000-0000-0000-0000-000000000000'::uuid), metric_key, sexo, edad_min);
COMMENT ON TABLE public.ficha_jugador_baremos IS
  'PAR-1 §4.6: cortes Bajo < medio ≤ Medio < bueno ≤ Bueno < excelente ≤ Excelente (al revés si los cortes decrecen: menos es mejor). school_id NULL = referencia publicada (con fuente); el club puede tener los suyos. Sin baremo para la edad/sexo: sin nivel, nunca se inventa. NO usa sport_metric_thresholds (sin edad/sexo y su color es el semáforo).';

-- =============================================================================
-- 6. Historial manual (anterior a SportMaps)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.ficha_jugador_historial_manual (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  subject_type   text        NOT NULL CHECK (subject_type = ANY (ARRAY['profile','child','unregistered'])),
  subject_id     uuid        NOT NULL,
  anio           smallint    NOT NULL CHECK (anio BETWEEN 1950 AND 2100),
  club_nombre    text        NOT NULL CHECK (char_length(btrim(club_nombre)) BETWEEN 1 AND 120),
  categoria      text        CHECK (categoria IS NULL OR char_length(categoria) <= 60),
  rol            text        CHECK (rol IS NULL OR char_length(rol) <= 40),
  partidos       smallint    CHECK (partidos IS NULL OR partidos BETWEEN 0 AND 500),
  nota           text        CHECK (nota IS NULL OR char_length(nota) <= 200),
  registrado_por uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ficha_jugador_historial_subject ON public.ficha_jugador_historial_manual (school_id, subject_type, subject_id, anio DESC);
COMMENT ON TABLE public.ficha_jugador_historial_manual IS
  'PAR-1 §4.7: historial declarado por el club (antes de SportMaps). La ficha lo marca «declarado por el club».';

-- =============================================================================
-- 7. Tablas vivas: atajadas y context_type
-- =============================================================================
ALTER TABLE public.match_lineup_players ADD COLUMN IF NOT EXISTS saves smallint;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.match_lineup_players'::regclass
                    AND conname = 'match_lineup_players_saves_check') THEN
    ALTER TABLE public.match_lineup_players
      ADD CONSTRAINT match_lineup_players_saves_check CHECK (saves IS NULL OR saves >= 0) NOT VALID;
  END IF;
END $$;
COMMENT ON COLUMN public.match_lineup_players.saves IS
  'PAR-1 D15: atajadas del arquero en el partido (paso «Evaluar»). NULL = no capturado. Las policies de la tabla no cambian.';

ALTER TABLE public.performance_entries DROP CONSTRAINT IF EXISTS performance_entries_context_type_check;
ALTER TABLE public.performance_entries
  ADD CONSTRAINT performance_entries_context_type_check
  CHECK (context_type = ANY (ARRAY['manual','competition','evaluation','session','prueba_fisica','ficha'])) NOT VALID;

-- =============================================================================
-- 8. Métricas físicas de la ficha (fútbol). Las pruebas se guardan en
--    performance_entries con context_type = 'prueba_fisica'.
-- =============================================================================
INSERT INTO public.sport_metric_definitions
  (sport_category_id, metric_key, display_name, data_type, unit, category, is_active,
   min_value, max_value, higher_is_better, aggregation, required)
SELECT sc.id, m.metric_key, m.display_name, 'numeric', m.unit, 'physical', true,
       m.min_value, m.max_value, m.higher_is_better, 'latest', false
  FROM public.sports_categories sc
 CROSS JOIN (VALUES
   ('velocidad_30m',         'Velocidad 30 m',            's',      3,    15,  false),
   ('salto_vertical_cmj',    'Salto vertical (CMJ)',      'cm',     5,   100,  true),
   ('agilidad_t_test',       'Agilidad (T-test)',         's',      7,    25,  false),
   ('yoyo_ir1',              'Yo-Yo IR1',                 'm',      0,  4000,  true),
   ('salto_largo_cm',        'Salto largo sin impulso',   'cm',    30,   350,  true),
   ('course_navette_etapas', 'Course navette 20 m',       'etapas', 0,    21,  true),
   ('fuerza_prension_kg',    'Fuerza de prensión manual', 'kg',     1,   100,  true),
   ('estatura_cm',           'Estatura',                  'cm',    60,   230,  true),
   ('peso_kg',               'Peso',                      'kg',    10,   200,  true),
   ('envergadura_cm',        'Envergadura',               'cm',    60,   250,  true)
 ) AS m(metric_key, display_name, unit, min_value, max_value, higher_is_better)
 WHERE sc.slug = 'futbol'
ON CONFLICT (sport_category_id, metric_key) DO NOTHING;

-- =============================================================================
-- 9. Helpers de alcance
-- =============================================================================

-- ¿El deportista pertenece a la escuela? (inscripción en cualquier estado, ficha
-- del niño, deportista sin cuenta o miembro). Interno.
CREATE OR REPLACE FUNCTION public._ficha_jugador_sujeto_en_escuela(p_school uuid, p_st text, p_sid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
           SELECT 1 FROM public.enrollments e
            WHERE e.school_id = p_school
              AND CASE p_st
                    WHEN 'child'        THEN e.child_id = p_sid
                    WHEN 'profile'      THEN e.user_id = p_sid AND e.child_id IS NULL AND e.unregistered_athlete_id IS NULL
                    WHEN 'unregistered' THEN e.unregistered_athlete_id = p_sid
                    ELSE false END)
      OR (p_st = 'child'        AND EXISTS (SELECT 1 FROM public.children c WHERE c.id = p_sid AND c.school_id = p_school))
      OR (p_st = 'unregistered' AND EXISTS (SELECT 1 FROM public.unregistered_athletes u WHERE u.id = p_sid AND u.school_id = p_school))
      OR (p_st = 'profile'      AND EXISTS (SELECT 1 FROM public.school_members m
                                             WHERE m.profile_id = p_sid AND m.school_id = p_school AND m.role = 'athlete'));
$$;
REVOKE ALL ON FUNCTION public._ficha_jugador_sujeto_en_escuela(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

-- ¿El deportista está HOY en ese equipo? Interno.
CREATE OR REPLACE FUNCTION public._ficha_jugador_sujeto_en_equipo(p_team uuid, p_st text, p_sid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
           SELECT 1 FROM public.enrollments e
            WHERE (e.team_id = p_team OR e.scheduling_team_id = p_team)
              AND (e.status IS NULL OR e.status = ANY (ARRAY['active','paused']))
              AND CASE p_st
                    WHEN 'child'        THEN e.child_id = p_sid
                    WHEN 'profile'      THEN e.user_id = p_sid AND e.child_id IS NULL AND e.unregistered_athlete_id IS NULL
                    WHEN 'unregistered' THEN e.unregistered_athlete_id = p_sid
                    ELSE false END)
      OR (p_st = 'child' AND EXISTS (SELECT 1 FROM public.children c WHERE c.id = p_sid AND c.team_id = p_team));
$$;
REVOKE ALL ON FUNCTION public._ficha_jugador_sujeto_en_equipo(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

-- Fecha de nacimiento del sujeto. Interno.
CREATE OR REPLACE FUNCTION public._ficha_jugador_nacimiento(p_st text, p_sid uuid)
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE p_st
           WHEN 'child'        THEN (SELECT c.date_of_birth FROM public.children c WHERE c.id = p_sid)
           WHEN 'profile'      THEN (SELECT p.date_of_birth FROM public.profiles p WHERE p.id = p_sid)
           WHEN 'unregistered' THEN (SELECT u.date_of_birth FROM public.unregistered_athletes u WHERE u.id = p_sid)
         END;
$$;
REVOKE ALL ON FUNCTION public._ficha_jugador_nacimiento(text, uuid) FROM PUBLIC, anon, authenticated;

-- POLICY helper: ¿el caller entrena a este deportista en esa escuela? (equipo
-- suyo con inscripción activa/pausada, o children.team_id).
CREATE OR REPLACE FUNCTION public.ficha_jugador_coach_ve(p_school uuid, p_st text, p_sid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH ct AS (SELECT public.coach_team_ids() AS ids)
  SELECT EXISTS (
           SELECT 1 FROM public.enrollments e, ct
            WHERE e.school_id = p_school
              AND (e.team_id = ANY (ct.ids) OR e.scheduling_team_id = ANY (ct.ids))
              AND (e.status IS NULL OR e.status = ANY (ARRAY['active','paused']))
              AND CASE p_st
                    WHEN 'child'        THEN e.child_id = p_sid
                    WHEN 'profile'      THEN e.user_id = p_sid AND e.child_id IS NULL AND e.unregistered_athlete_id IS NULL
                    WHEN 'unregistered' THEN e.unregistered_athlete_id = p_sid
                    ELSE false END)
      OR (p_st = 'child' AND EXISTS (
           SELECT 1 FROM public.children c, ct
            WHERE c.id = p_sid AND c.school_id = p_school AND c.team_id = ANY (ct.ids)));
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_coach_ve(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_coach_ve(uuid, text, uuid) TO authenticated, service_role;

-- POLICY helper: ¿el caller es la familia del deportista? (acudiente del niño,
-- el adulto mismo, o el atleta vinculado a su ficha sin cuenta).
CREATE OR REPLACE FUNCTION public.ficha_jugador_es_familia(p_st text, p_sid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE p_st
           WHEN 'child'        THEN EXISTS (SELECT 1 FROM public.children c WHERE c.id = p_sid AND c.parent_id = auth.uid())
           WHEN 'profile'      THEN p_sid = auth.uid()
           WHEN 'unregistered' THEN p_sid = ANY (public.my_linked_unregistered_ids())
           ELSE false
         END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_es_familia(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_es_familia(text, uuid) TO authenticated, service_role;

-- POLICY helper: familia Y el club no apagó la ficha para la familia.
CREATE OR REPLACE FUNCTION public.ficha_jugador_familia_ve(p_school uuid, p_st text, p_sid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT public.ficha_jugador_es_familia(p_st, p_sid)
     AND COALESCE((SELECT pf.visible_familia FROM public.ficha_jugador_perfiles pf
                    WHERE pf.school_id = p_school AND pf.subject_type = p_st AND pf.subject_id = p_sid), true);
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_familia_ve(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_familia_ve(uuid, text, uuid) TO authenticated, service_role;

-- ¿La familia puede ver la MEDIA? (D7 + respuesta 3: oculta en < 10 años salvo
-- que el club la encienda). Sin fecha de nacimiento: un niño o un deportista sin
-- cuenta no la ve (conservador); un adulto con cuenta sí. Usado por helpers de
-- policy; también lo llama el BFF.
CREATE OR REPLACE FUNCTION public.ficha_jugador_familia_ve_media(p_school uuid, p_st text, p_sid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH pf AS (
    SELECT pf.media_visible_familia AS forzada
      FROM public.ficha_jugador_perfiles pf
     WHERE pf.school_id = p_school AND pf.subject_type = p_st AND pf.subject_id = p_sid),
  nac AS (SELECT public._ficha_jugador_nacimiento(p_st, p_sid) AS d)
  SELECT public.ficha_jugador_familia_ve(p_school, p_st, p_sid)
     AND CASE
           WHEN (SELECT forzada FROM pf) IS NOT NULL THEN (SELECT forzada FROM pf)
           WHEN (SELECT d FROM nac) IS NULL THEN p_st = 'profile'
           ELSE date_part('year', age(current_date, (SELECT d FROM nac))) >= 10
         END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_familia_ve_media(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_familia_ve_media(uuid, text, uuid) TO authenticated, service_role;

-- POLICY helper de las tablas hijas (puntajes, firmas, medias): repite la regla
-- de la evaluación sin que la policy lea su propia tabla. p_media = true aplica
-- además la regla de < 10 años a la familia.
CREATE OR REPLACE FUNCTION public.ficha_jugador_evaluacion_visible(p_evaluacion_id uuid, p_media boolean DEFAULT false)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.ficha_jugador_evaluaciones e
     WHERE e.id = p_evaluacion_id
       AND (   e.school_id = ANY (public.user_admin_school_ids())
            OR public.ficha_jugador_coach_ve(e.school_id, e.subject_type, e.subject_id)
            OR (e.status = 'firmada'
                AND CASE WHEN p_media
                         THEN public.ficha_jugador_familia_ve_media(e.school_id, e.subject_type, e.subject_id)
                         ELSE public.ficha_jugador_familia_ve(e.school_id, e.subject_type, e.subject_id) END)));
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_evaluacion_visible(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_evaluacion_visible(uuid, boolean) TO authenticated, service_role;

-- Alcance de ESCRITURA. Valida adentro: sesión, flag del club, y que el caller
-- sea admin de ESA escuela o entrenador de ESE equipo (o, sin equipo, de un
-- equipo del deportista). Si hay deportista, que pertenezca a la escuela (y al
-- equipo, si se da). Devuelve 'admin' o 'coach'. Interno.
CREATE OR REPLACE FUNCTION public._ficha_jugador_alcance(
  p_school uuid, p_team uuid, p_st text, p_sid uuid, p_admin_only boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_team_school uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_school IS NULL THEN
    RAISE EXCEPTION 'school_id_required' USING ERRCODE = '22023';
  END IF;
  IF NOT COALESCE((SELECT ss.ficha_tecnica_enabled FROM public.school_settings ss WHERE ss.school_id = p_school), false) THEN
    RAISE EXCEPTION 'ficha_no_habilitada' USING ERRCODE = '42501';
  END IF;
  IF p_team IS NOT NULL THEN
    SELECT t.school_id INTO v_team_school FROM public.teams t WHERE t.id = p_team;
    IF v_team_school IS DISTINCT FROM p_school THEN
      RAISE EXCEPTION 'equipo_de_otra_escuela' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF p_sid IS NOT NULL THEN
    IF p_st IS NULL OR p_st <> ALL (ARRAY['profile','child','unregistered']) THEN
      RAISE EXCEPTION 'subject_type_invalido' USING ERRCODE = '22023';
    END IF;
    IF NOT public._ficha_jugador_sujeto_en_escuela(p_school, p_st, p_sid) THEN
      RAISE EXCEPTION 'deportista_de_otra_escuela' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_school = ANY (public.user_admin_school_ids()) THEN
    RETURN 'admin';
  END IF;
  IF p_admin_only THEN
    RAISE EXCEPTION 'solo_admin' USING ERRCODE = '42501';
  END IF;

  IF p_team IS NOT NULL THEN
    IF p_team = ANY (public.coach_team_ids())
       AND (p_sid IS NULL OR public._ficha_jugador_sujeto_en_equipo(p_team, p_st, p_sid)) THEN
      RETURN 'coach';
    END IF;
  ELSIF p_sid IS NOT NULL AND public.ficha_jugador_coach_ve(p_school, p_st, p_sid) THEN
    RETURN 'coach';
  END IF;
  RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION public._ficha_jugador_alcance(uuid, uuid, text, uuid, boolean) FROM PUBLIC, anon, authenticated;

-- Plantilla vigente de (escuela, deporte, posición): las filas del club si el
-- club ajustó esa posición (aunque estén todas apagadas), si no la de SportMaps.
CREATE OR REPLACE FUNCTION public._ficha_jugador_plantilla(p_school uuid, p_sport text, p_pos text)
RETURNS SETOF public.ficha_jugador_atributos
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT a.* FROM public.ficha_jugador_atributos a
   WHERE a.sport_key = p_sport AND a.position_key = p_pos AND a.activo
     AND CASE WHEN EXISTS (SELECT 1 FROM public.ficha_jugador_atributos x
                            WHERE x.school_id = p_school AND x.sport_key = p_sport AND x.position_key = p_pos)
              THEN a.school_id = p_school
              ELSE a.school_id IS NULL END
   ORDER BY a.orden, a.attr_key;
$$;
REVOKE ALL ON FUNCTION public._ficha_jugador_plantilla(uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._ficha_jugador_posicion_existe(p_school uuid, p_sport text, p_pos text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.ficha_jugador_posiciones p
                  WHERE p.sport_key = p_sport AND p.position_key = p_pos AND p.activo
                    AND (p.school_id IS NULL OR p.school_id = p_school));
$$;
REVOKE ALL ON FUNCTION public._ficha_jugador_posicion_existe(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 10. La media (§4.4) — un solo lugar. Interna: sin EXECUTE para authenticated.
--   media = round( Σ(puntaje·peso) ÷ Σ(peso) ) sobre atributos con puntaje y
--   peso > 0. Se muestra solo con ≥ 4 atributos con puntaje (y peso > 0) y
--   ≥ 2/3 del peso total cubierto. round() de numeric redondea .5 hacia arriba
--   (valores positivos), igual que Math.round en lib/ficha/media.ts.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.ficha_jugador_calcular_media(p_evaluacion_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH p AS (
    SELECT attr_key, peso, puntaje, orden
      FROM public.ficha_jugador_evaluacion_puntajes
     WHERE evaluacion_id = p_evaluacion_id),
  agg AS (
    SELECT count(*) FILTER (WHERE puntaje IS NOT NULL AND peso > 0)                     AS n,
           count(*) FILTER (WHERE puntaje IS NOT NULL)                                   AS evaluados,
           COALESCE(sum(peso) FILTER (WHERE peso > 0), 0)                                AS total,
           COALESCE(sum(peso) FILTER (WHERE peso > 0 AND puntaje IS NOT NULL), 0)        AS cubierto,
           sum(puntaje * peso) FILTER (WHERE peso > 0 AND puntaje IS NOT NULL)           AS suma
      FROM p),
  r AS (
    SELECT agg.*, (n >= 4 AND cubierto > 0 AND cubierto * 3 >= total * 2) AS completa FROM agg)
  SELECT jsonb_build_object(
           'media',         CASE WHEN r.completa THEN round(r.suma / r.cubierto)::int END,
           'completa',      r.completa,
           'evaluados',     r.evaluados,
           'con_peso',      r.n,
           'peso_total',    r.total,
           'peso_cubierto', r.cubierto,
           'detalle',       COALESCE((SELECT jsonb_agg(jsonb_build_object('attr_key', attr_key, 'peso', peso, 'puntaje', puntaje)
                                                ORDER BY orden, attr_key) FROM p), '[]'::jsonb))
    FROM r;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_calcular_media(uuid) FROM PUBLIC, anon, authenticated;

-- Nivel de una prueba contra el baremo (club primero, luego referencia).
-- Devuelve 'bajo' | 'medio' | 'bueno' | 'excelente' o NULL (sin referencia).
-- SECURITY INVOKER: lee baremos con la RLS de quien llama.
CREATE OR REPLACE FUNCTION public.ficha_jugador_nivel_prueba(
  p_school_id uuid, p_metric_key text, p_valor numeric, p_edad integer, p_sexo text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH sx AS (
    SELECT CASE
             WHEN lower(btrim(coalesce(p_sexo, ''))) = ANY (ARRAY['m','male','masculino','hombre','niño','nino','h']) THEN 'M'
             WHEN lower(btrim(coalesce(p_sexo, ''))) = ANY (ARRAY['f','female','femenino','mujer','niña','nina']) THEN 'F'
           END AS s),
  b AS (
    SELECT bm.* FROM public.ficha_jugador_baremos bm, sx
     WHERE bm.metric_key = p_metric_key
       AND p_edad BETWEEN bm.edad_min AND bm.edad_max
       AND (bm.sexo = 'todos' OR bm.sexo = sx.s)
       AND (bm.school_id IS NULL OR bm.school_id = p_school_id)
     ORDER BY (bm.school_id IS NULL), (bm.sexo = 'todos')
     LIMIT 1)
  SELECT CASE
           WHEN p_valor IS NULL OR p_edad IS NULL THEN NULL
           WHEN b.corte_excelente > b.corte_medio THEN
             CASE WHEN p_valor >= b.corte_excelente THEN 'excelente'
                  WHEN p_valor >= b.corte_bueno     THEN 'bueno'
                  WHEN p_valor >= b.corte_medio     THEN 'medio'
                  ELSE 'bajo' END
           ELSE
             CASE WHEN p_valor <= b.corte_excelente THEN 'excelente'
                  WHEN p_valor <= b.corte_bueno     THEN 'bueno'
                  WHEN p_valor <= b.corte_medio     THEN 'medio'
                  ELSE 'bajo' END
         END
    FROM b;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_nivel_prueba(uuid, text, numeric, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_nivel_prueba(uuid, text, numeric, integer, text) TO authenticated, service_role;

-- =============================================================================
-- 11. RLS — solo SELECT, nadie escribe directo
-- =============================================================================
ALTER TABLE public.ficha_jugador_posiciones          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ficha_jugador_atributos           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ficha_jugador_estadisticas_def    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ficha_jugador_baremos             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ficha_jugador_perfiles            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ficha_jugador_evaluaciones        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ficha_jugador_evaluacion_puntajes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ficha_jugador_evaluacion_medias   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ficha_jugador_evaluacion_firmas   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ficha_jugador_historial_manual    ENABLE ROW LEVEL SECURITY;

-- Catálogo: plantilla SportMaps para cualquier sesión; filas del club para su staff.
DROP POLICY IF EXISTS ficha_jugador_posiciones_select ON public.ficha_jugador_posiciones;
CREATE POLICY ficha_jugador_posiciones_select ON public.ficha_jugador_posiciones
  FOR SELECT TO authenticated
  USING (school_id IS NULL OR school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

DROP POLICY IF EXISTS ficha_jugador_atributos_select ON public.ficha_jugador_atributos;
CREATE POLICY ficha_jugador_atributos_select ON public.ficha_jugador_atributos
  FOR SELECT TO authenticated
  USING (school_id IS NULL OR school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

DROP POLICY IF EXISTS ficha_jugador_estadisticas_def_select ON public.ficha_jugador_estadisticas_def;
CREATE POLICY ficha_jugador_estadisticas_def_select ON public.ficha_jugador_estadisticas_def
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS ficha_jugador_baremos_select ON public.ficha_jugador_baremos;
CREATE POLICY ficha_jugador_baremos_select ON public.ficha_jugador_baremos
  FOR SELECT TO authenticated
  USING (school_id IS NULL OR school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

-- Perfil e historial: admin del club, entrenador del deportista, familia.
DROP POLICY IF EXISTS ficha_jugador_perfiles_select ON public.ficha_jugador_perfiles;
CREATE POLICY ficha_jugador_perfiles_select ON public.ficha_jugador_perfiles
  FOR SELECT TO authenticated
  USING (
       school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])
    OR public.ficha_jugador_coach_ve(school_id, subject_type, subject_id)
    OR public.ficha_jugador_familia_ve(school_id, subject_type, subject_id)
  );

DROP POLICY IF EXISTS ficha_jugador_historial_manual_select ON public.ficha_jugador_historial_manual;
CREATE POLICY ficha_jugador_historial_manual_select ON public.ficha_jugador_historial_manual
  FOR SELECT TO authenticated
  USING (
       school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])
    OR public.ficha_jugador_coach_ve(school_id, subject_type, subject_id)
    OR public.ficha_jugador_familia_ve(school_id, subject_type, subject_id)
  );

-- Evaluación: staff con alcance ve borradores; la familia solo firmadas.
DROP POLICY IF EXISTS ficha_jugador_evaluaciones_select ON public.ficha_jugador_evaluaciones;
CREATE POLICY ficha_jugador_evaluaciones_select ON public.ficha_jugador_evaluaciones
  FOR SELECT TO authenticated
  USING (
       school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])
    OR public.ficha_jugador_coach_ve(school_id, subject_type, subject_id)
    OR (status = 'firmada' AND public.ficha_jugador_familia_ve(school_id, subject_type, subject_id))
  );

DROP POLICY IF EXISTS ficha_jugador_evaluacion_puntajes_select ON public.ficha_jugador_evaluacion_puntajes;
CREATE POLICY ficha_jugador_evaluacion_puntajes_select ON public.ficha_jugador_evaluacion_puntajes
  FOR SELECT TO authenticated
  USING (public.ficha_jugador_evaluacion_visible(evaluacion_id, false));

DROP POLICY IF EXISTS ficha_jugador_evaluacion_firmas_select ON public.ficha_jugador_evaluacion_firmas;
CREATE POLICY ficha_jugador_evaluacion_firmas_select ON public.ficha_jugador_evaluacion_firmas
  FOR SELECT TO authenticated
  USING (public.ficha_jugador_evaluacion_visible(evaluacion_id, false));

DROP POLICY IF EXISTS ficha_jugador_evaluacion_medias_select ON public.ficha_jugador_evaluacion_medias;
CREATE POLICY ficha_jugador_evaluacion_medias_select ON public.ficha_jugador_evaluacion_medias
  FOR SELECT TO authenticated
  USING (public.ficha_jugador_evaluacion_visible(evaluacion_id, true));

-- Grants: authenticated solo lee; anon nada; service_role todo (BFF).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ficha_jugador_posiciones','ficha_jugador_atributos','ficha_jugador_estadisticas_def',
    'ficha_jugador_baremos','ficha_jugador_perfiles','ficha_jugador_evaluaciones',
    'ficha_jugador_evaluacion_puntajes','ficha_jugador_evaluacion_medias',
    'ficha_jugador_evaluacion_firmas','ficha_jugador_historial_manual']
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- =============================================================================
-- 12. RPCs de escritura (todas transaccionales: una llamada = una transacción)
-- =============================================================================

-- 12.1 Perfil deportivo. Admin o entrenador del deportista. visible_familia y
-- media_visible_familia solo el admin («lo maneja el club»).
CREATE OR REPLACE FUNCTION public.ficha_jugador_guardar_perfil(
  p_subject_type text, p_subject_id uuid, p_school_id uuid, p_datos jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_rol   text;
  v_prev  public.ficha_jugador_perfiles%ROWTYPE;
  v_sport text;
  v_pos   text;
  v_pos2  text;
  v_lado  text;
  v_vis   boolean;
  v_media boolean;
  v_row   public.ficha_jugador_perfiles%ROWTYPE;
  v_nombre_pos text;
BEGIN
  v_rol := public._ficha_jugador_alcance(p_school_id, NULL, p_subject_type, p_subject_id, false);
  IF p_datos IS NULL OR jsonb_typeof(p_datos) <> 'object' THEN
    RAISE EXCEPTION 'datos_invalidos' USING ERRCODE = '22023';
  END IF;
  IF v_rol <> 'admin' AND (p_datos ? 'visible_familia' OR p_datos ? 'media_visible_familia') THEN
    RAISE EXCEPTION 'solo_admin' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_prev FROM public.ficha_jugador_perfiles
   WHERE school_id = p_school_id AND subject_type = p_subject_type AND subject_id = p_subject_id
   FOR UPDATE;

  v_sport := CASE WHEN p_datos ? 'sport_key'      THEN nullif(btrim(p_datos->>'sport_key'), '')      ELSE v_prev.sport_key END;
  v_pos   := CASE WHEN p_datos ? 'position_key'   THEN nullif(btrim(p_datos->>'position_key'), '')   ELSE v_prev.position_key END;
  v_pos2  := CASE WHEN p_datos ? 'position_key_2' THEN nullif(btrim(p_datos->>'position_key_2'), '') ELSE v_prev.position_key_2 END;
  v_lado  := CASE WHEN p_datos ? 'lado_habil'     THEN nullif(btrim(p_datos->>'lado_habil'), '')     ELSE v_prev.lado_habil END;
  v_vis   := CASE WHEN p_datos ? 'visible_familia' THEN COALESCE((p_datos->>'visible_familia')::boolean, true)
                  ELSE COALESCE(v_prev.visible_familia, true) END;
  v_media := CASE WHEN p_datos ? 'media_visible_familia' THEN (p_datos->>'media_visible_familia')::boolean
                  ELSE v_prev.media_visible_familia END;

  IF v_sport IS NULL THEN
    RAISE EXCEPTION 'sport_key_requerido' USING ERRCODE = '22023';
  END IF;
  IF v_pos IS NOT NULL AND NOT public._ficha_jugador_posicion_existe(p_school_id, v_sport, v_pos) THEN
    RAISE EXCEPTION 'posicion_desconocida: %', v_pos USING ERRCODE = '22023';
  END IF;
  IF v_pos2 IS NOT NULL AND NOT public._ficha_jugador_posicion_existe(p_school_id, v_sport, v_pos2) THEN
    RAISE EXCEPTION 'posicion_desconocida: %', v_pos2 USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.ficha_jugador_perfiles AS f
    (school_id, subject_type, subject_id, sport_key, position_key, position_key_2, lado_habil,
     visible_familia, media_visible_familia, updated_by, updated_at)
  VALUES (p_school_id, p_subject_type, p_subject_id, v_sport, v_pos, v_pos2, v_lado,
          v_vis, v_media, v_uid, now())
  ON CONFLICT (school_id, subject_type, subject_id) DO UPDATE
    SET sport_key = EXCLUDED.sport_key, position_key = EXCLUDED.position_key,
        position_key_2 = EXCLUDED.position_key_2, lado_habil = EXCLUDED.lado_habil,
        visible_familia = EXCLUDED.visible_familia, media_visible_familia = EXCLUDED.media_visible_familia,
        updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING * INTO v_row;

  -- §4.2: si la inscripción no tiene posición en texto, se rellena con la elegida
  -- (una sola captura). enrollments.position la creó el carnet F1
  -- (20261126095105); si esa columna no existe, no se hace nada.
  IF v_pos IS NOT NULL AND EXISTS (
       SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = 'public.enrollments'::regclass AND attname = 'position' AND NOT attisdropped) THEN
    SELECT p.nombre INTO v_nombre_pos FROM public.ficha_jugador_posiciones p
     WHERE p.sport_key = v_sport AND p.position_key = v_pos AND (p.school_id IS NULL OR p.school_id = p_school_id)
     ORDER BY (p.school_id IS NULL) LIMIT 1;
    EXECUTE format(
      'UPDATE public.enrollments SET position = $1
        WHERE school_id = $2 AND (position IS NULL OR btrim(position) = %L)
          AND (status IS NULL OR status = ANY (ARRAY[%L,%L]))
          AND CASE $3 WHEN %L THEN child_id = $4
                      WHEN %L THEN user_id = $4 AND child_id IS NULL AND unregistered_athlete_id IS NULL
                      WHEN %L THEN unregistered_athlete_id = $4 ELSE false END',
      '', 'active', 'paused', 'child', 'profile', 'unregistered')
    USING v_nombre_pos, p_school_id, p_subject_type, p_subject_id;
  END IF;

  RETURN to_jsonb(v_row) - 'consentimiento_compartir';
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_guardar_perfil(text, uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_guardar_perfil(text, uuid, uuid, jsonb) TO authenticated;

-- 12.2 Evaluación (borrador). Cabecera + TODOS los puntajes en una transacción.
-- p_payload: { id?, version?, school_id, team_id, subject_type, subject_id,
--   periodo_tipo, periodo_inicio, periodo_fin, temporada?, sport_key?, position_key?,
--   fortalezas?, a_mejorar?, objetivos?, puntajes: [{attr_key, puntaje|null}] }
-- Crear: sin id. Si ya existe una evaluación viva del mismo periodo (la creó
-- otro o la misma pantalla dos veces), NO se pisa: error version_conflict con el
-- id existente en DETAIL para que el cliente recargue.
-- Editar: id + version; FOR UPDATE; version distinta → version_conflict.
CREATE OR REPLACE FUNCTION public.ficha_jugador_guardar_evaluacion(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_id       uuid;
  v_version  integer;
  v_ev       public.ficha_jugador_evaluaciones%ROWTYPE;
  v_school   uuid;
  v_team     uuid;
  v_st       text;
  v_sid      uuid;
  v_tipo     text;
  v_ini      date;
  v_fin      date;
  v_temp     integer;
  v_sport    text;
  v_pos      text;
  v_punt     jsonb;
  v_n_plant  integer;
  v_malo     text;
  v_existe   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'payload_invalido' USING ERRCODE = '22023';
  END IF;
  v_punt := COALESCE(p_payload->'puntajes', '[]'::jsonb);
  IF jsonb_typeof(v_punt) <> 'array' THEN
    RAISE EXCEPTION 'puntajes_invalidos' USING ERRCODE = '22023';
  END IF;
  v_id      := nullif(p_payload->>'id', '')::uuid;
  v_version := nullif(p_payload->>'version', '')::integer;

  IF v_id IS NOT NULL THEN
    SELECT * INTO v_ev FROM public.ficha_jugador_evaluaciones WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'evaluacion_no_encontrada' USING ERRCODE = 'P0002';
    END IF;
    PERFORM public._ficha_jugador_alcance(v_ev.school_id, v_ev.team_id, v_ev.subject_type, v_ev.subject_id, false);
    IF v_ev.status <> 'borrador' THEN
      RAISE EXCEPTION 'evaluacion_no_editable' USING ERRCODE = 'P0001',
        DETAIL = json_build_object('status', v_ev.status)::text;
    END IF;
    IF v_version IS DISTINCT FROM v_ev.version THEN
      RAISE EXCEPTION 'version_conflict' USING ERRCODE = 'P0001',
        DETAIL = json_build_object('id', v_ev.id, 'version', v_ev.version)::text;
    END IF;
    v_sport := v_ev.sport_key;
    v_pos   := v_ev.position_key;
  ELSE
    v_school := nullif(p_payload->>'school_id', '')::uuid;
    v_team   := nullif(p_payload->>'team_id', '')::uuid;
    v_st     := p_payload->>'subject_type';
    v_sid    := nullif(p_payload->>'subject_id', '')::uuid;
    v_tipo   := p_payload->>'periodo_tipo';
    v_ini    := nullif(p_payload->>'periodo_inicio', '')::date;
    v_fin    := nullif(p_payload->>'periodo_fin', '')::date;
    IF v_team IS NULL OR v_sid IS NULL OR v_ini IS NULL OR v_fin IS NULL OR v_tipo IS NULL THEN
      RAISE EXCEPTION 'faltan_datos: team_id, subject_id, periodo_tipo, periodo_inicio y periodo_fin son obligatorios' USING ERRCODE = '22023';
    END IF;
    PERFORM public._ficha_jugador_alcance(v_school, v_team, v_st, v_sid, false);
    v_temp := COALESCE(nullif(p_payload->>'temporada', '')::integer, extract(year FROM v_ini)::integer);

    SELECT pf.sport_key, pf.position_key INTO v_sport, v_pos
      FROM public.ficha_jugador_perfiles pf
     WHERE pf.school_id = v_school AND pf.subject_type = v_st AND pf.subject_id = v_sid;
    v_sport := COALESCE(nullif(p_payload->>'sport_key', ''), v_sport);
    v_pos   := COALESCE(nullif(p_payload->>'position_key', ''), v_pos);
    IF v_sport IS NULL OR v_pos IS NULL THEN
      RAISE EXCEPTION 'posicion_requerida' USING ERRCODE = '22023';
    END IF;
    IF NOT public._ficha_jugador_posicion_existe(v_school, v_sport, v_pos) THEN
      RAISE EXCEPTION 'posicion_desconocida: %', v_pos USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.ficha_jugador_evaluaciones
      (school_id, team_id, subject_type, subject_id, periodo_tipo, periodo_inicio, periodo_fin,
       temporada, sport_key, position_key, created_by, updated_by)
    VALUES (v_school, v_team, v_st, v_sid, v_tipo, v_ini, v_fin, v_temp, v_sport, v_pos, v_uid, v_uid)
    ON CONFLICT (school_id, subject_type, subject_id, periodo_tipo, periodo_inicio) WHERE status <> 'anulada'
    DO NOTHING
    RETURNING * INTO v_ev;

    IF NOT FOUND THEN
      SELECT e.id INTO v_existe FROM public.ficha_jugador_evaluaciones e
       WHERE e.school_id = v_school AND e.subject_type = v_st AND e.subject_id = v_sid
         AND e.periodo_tipo = v_tipo AND e.periodo_inicio = v_ini AND e.status <> 'anulada';
      RAISE EXCEPTION 'version_conflict' USING ERRCODE = 'P0001',
        DETAIL = json_build_object('id', v_existe, 'motivo', 'periodo_ya_existe')::text;
    END IF;
    v_id := v_ev.id;
  END IF;

  -- Validación de puntajes contra la plantilla vigente.
  SELECT count(*) INTO v_n_plant FROM public._ficha_jugador_plantilla(v_ev.school_id, v_sport, v_pos);
  IF v_n_plant = 0 THEN
    RAISE EXCEPTION 'plantilla_vacia' USING ERRCODE = '22023';
  END IF;
  IF v_n_plant > 8 THEN
    RAISE EXCEPTION 'plantilla_con_mas_de_8' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(v_punt) > 8 THEN
    RAISE EXCEPTION 'maximo_8_atributos' USING ERRCODE = '22023';
  END IF;

  SELECT x->>'attr_key' INTO v_malo
    FROM jsonb_array_elements(v_punt) x
   WHERE jsonb_typeof(x) <> 'object'
      OR NOT EXISTS (SELECT 1 FROM public._ficha_jugador_plantilla(v_ev.school_id, v_sport, v_pos) a
                      WHERE a.attr_key = x->>'attr_key')
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'atributo_desconocido: %', coalesce(v_malo, '?') USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) <> count(DISTINCT x->>'attr_key') FROM jsonb_array_elements(v_punt) x) THEN
    RAISE EXCEPTION 'atributo_repetido' USING ERRCODE = '22023';
  END IF;
  SELECT x->>'attr_key' INTO v_malo
    FROM jsonb_array_elements(v_punt) x
   WHERE x->'puntaje' IS NOT NULL AND jsonb_typeof(x->'puntaje') <> 'null'
     AND (jsonb_typeof(x->'puntaje') <> 'number'
          OR (x->>'puntaje')::numeric <> trunc((x->>'puntaje')::numeric)
          OR (x->>'puntaje')::numeric NOT BETWEEN 0 AND 100)
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'puntaje_fuera_de_rango: %', v_malo USING ERRCODE = '22023';
  END IF;

  -- Textos (los CHECK de la tabla también lo afirman).
  IF char_length(coalesce(p_payload->>'fortalezas', '')) > 600
     OR char_length(coalesce(p_payload->>'a_mejorar', '')) > 600
     OR char_length(coalesce(p_payload->>'objetivos', '')) > 600 THEN
    RAISE EXCEPTION 'texto_demasiado_largo' USING ERRCODE = '22023';
  END IF;

  UPDATE public.ficha_jugador_evaluaciones
     SET fortalezas = CASE WHEN p_payload ? 'fortalezas' THEN nullif(btrim(p_payload->>'fortalezas'), '') ELSE fortalezas END,
         a_mejorar  = CASE WHEN p_payload ? 'a_mejorar'  THEN nullif(btrim(p_payload->>'a_mejorar'), '')  ELSE a_mejorar END,
         objetivos  = CASE WHEN p_payload ? 'objetivos'  THEN nullif(btrim(p_payload->>'objetivos'), '')  ELSE objetivos END,
         version    = CASE WHEN v_version IS NULL THEN version ELSE version + 1 END,
         updated_by = v_uid,
         updated_at = now()
   WHERE id = v_id
  RETURNING * INTO v_ev;

  -- Todos los atributos de la plantilla quedan copiados (nombre y peso); los que
  -- no llegaron o llegaron sin número quedan «no evaluado». Una edición SIN la
  -- clave «puntajes» (solo textos) no toca los puntajes guardados.
  IF v_version IS NULL OR p_payload ? 'puntajes' THEN
    DELETE FROM public.ficha_jugador_evaluacion_puntajes WHERE evaluacion_id = v_id;
    INSERT INTO public.ficha_jugador_evaluacion_puntajes (evaluacion_id, attr_key, nombre, peso, orden, puntaje, no_evaluado)
    SELECT v_id, a.attr_key, a.nombre, a.peso, a.orden, s.puntaje, s.puntaje IS NULL
      FROM public._ficha_jugador_plantilla(v_ev.school_id, v_sport, v_pos) a
      LEFT JOIN LATERAL (
        SELECT CASE WHEN jsonb_typeof(x->'puntaje') = 'number' THEN (x->>'puntaje')::smallint END AS puntaje
          FROM jsonb_array_elements(v_punt) x
         WHERE x->>'attr_key' = a.attr_key
         LIMIT 1) s ON true;
  END IF;

  RETURN jsonb_build_object('id', v_ev.id, 'version', v_ev.version, 'status', v_ev.status,
                            'sport_key', v_ev.sport_key, 'position_key', v_ev.position_key);
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_guardar_evaluacion(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_guardar_evaluacion(jsonb) TO authenticated;

-- 12.3 Firmar. La primera firma congela (status, media) y exige la versión que
-- vio el firmante; las siguientes cosignan sin tocar notas. Doble firma de la
-- misma persona = una fila.
CREATE OR REPLACE FUNCTION public.ficha_jugador_firmar(
  p_evaluacion_id uuid, p_version integer, p_cargo text DEFAULT NULL, p_nombre_impreso text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_ev     public.ficha_jugador_evaluaciones%ROWTYPE;
  v_media  jsonb;
  v_staff  uuid;
  v_nombre text;
  v_cargo  text := COALESCE(nullif(btrim(p_cargo), ''), 'Entrenador');
  v_nueva  integer;
  v_primera boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_ev FROM public.ficha_jugador_evaluaciones WHERE id = p_evaluacion_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'evaluacion_no_encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._ficha_jugador_alcance(v_ev.school_id, v_ev.team_id, v_ev.subject_type, v_ev.subject_id, false);
  IF v_ev.status = 'anulada' THEN
    RAISE EXCEPTION 'evaluacion_anulada' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(v_cargo) > 60 OR char_length(coalesce(p_nombre_impreso, '')) > 120 THEN
    RAISE EXCEPTION 'texto_demasiado_largo' USING ERRCODE = '22023';
  END IF;

  IF v_ev.status = 'borrador' THEN
    IF p_version IS DISTINCT FROM v_ev.version THEN
      RAISE EXCEPTION 'version_conflict' USING ERRCODE = 'P0001',
        DETAIL = json_build_object('id', v_ev.id, 'version', v_ev.version)::text;
    END IF;
    v_media := public.ficha_jugador_calcular_media(v_ev.id);
    IF COALESCE((v_media->>'evaluados')::int, 0) = 0 THEN
      RAISE EXCEPTION 'evaluacion_vacia' USING ERRCODE = '22023';
    END IF;
    UPDATE public.ficha_jugador_evaluaciones
       SET status = 'firmada', firmada_en = now(), version = version + 1,
           updated_by = v_uid, updated_at = now()
     WHERE id = v_ev.id
    RETURNING * INTO v_ev;
    INSERT INTO public.ficha_jugador_evaluacion_medias (evaluacion_id, media, completa, detalle)
    VALUES (v_ev.id, (v_media->>'media')::smallint, (v_media->>'completa')::boolean, v_media);
    v_primera := true;
  END IF;

  SELECT ss.id INTO v_staff FROM public.school_staff ss
   WHERE ss.school_id = v_ev.school_id AND ss.status = 'active'
     AND (ss.coach_auth_id = v_uid
          OR (ss.coach_auth_id IS NULL AND lower(ss.email) = lower((SELECT u.email FROM auth.users u WHERE u.id = v_uid))))
   ORDER BY (ss.coach_auth_id = v_uid) DESC NULLS LAST
   LIMIT 1;
  v_nombre := COALESCE(nullif(btrim(p_nombre_impreso), ''),
                       (SELECT nullif(btrim(ss.full_name), '') FROM public.school_staff ss WHERE ss.id = v_staff),
                       (SELECT nullif(btrim(p.full_name), '') FROM public.profiles p WHERE p.id = v_uid),
                       'Cuerpo técnico');

  INSERT INTO public.ficha_jugador_evaluacion_firmas (evaluacion_id, firmante, staff_id, nombre_impreso, cargo)
  VALUES (v_ev.id, v_uid, v_staff, v_nombre, v_cargo)
  ON CONFLICT (evaluacion_id, firmante) DO NOTHING;
  GET DIAGNOSTICS v_nueva = ROW_COUNT;

  RETURN jsonb_build_object(
    'id', v_ev.id, 'status', v_ev.status, 'version', v_ev.version,
    'primera_firma', v_primera, 'firma_nueva', v_nueva = 1,
    'media', (SELECT m.media FROM public.ficha_jugador_evaluacion_medias m WHERE m.evaluacion_id = v_ev.id));
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_firmar(uuid, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_firmar(uuid, integer, text, text) TO authenticated;

-- 12.4 Anular (solo admin de ESA escuela, con motivo). Libera el periodo para
-- una evaluación nueva.
CREATE OR REPLACE FUNCTION public.ficha_jugador_anular(p_evaluacion_id uuid, p_motivo text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_ev public.ficha_jugador_evaluaciones%ROWTYPE;
  v_motivo text := nullif(btrim(p_motivo), '');
BEGIN
  SELECT * INTO v_ev FROM public.ficha_jugador_evaluaciones WHERE id = p_evaluacion_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'evaluacion_no_encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._ficha_jugador_alcance(v_ev.school_id, NULL, NULL, NULL, true);
  IF v_motivo IS NULL OR char_length(v_motivo) < 5 OR char_length(v_motivo) > 300 THEN
    RAISE EXCEPTION 'motivo_requerido (5 a 300 caracteres)' USING ERRCODE = '22023';
  END IF;
  IF v_ev.status = 'anulada' THEN
    RETURN jsonb_build_object('id', v_ev.id, 'status', 'anulada', 'version', v_ev.version);
  END IF;
  UPDATE public.ficha_jugador_evaluaciones
     SET status = 'anulada', anulada_en = now(), anulada_por = auth.uid(), motivo_anulacion = v_motivo,
         version = version + 1, updated_by = auth.uid(), updated_at = now()
   WHERE id = v_ev.id
  RETURNING * INTO v_ev;
  RETURN jsonb_build_object('id', v_ev.id, 'status', v_ev.status, 'version', v_ev.version);
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_anular(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_anular(uuid, text) TO authenticated;

-- 12.5 Pruebas físicas: lote de un equipo en UNA transacción. Si una fila falla
-- (alcance, métrica, rango), no se escribe nada. Reemplaza la medición del mismo
-- día, deportista y métrica (re-guardar no duplica).
-- p_filas: [{ subject_type, subject_id, metric_key, valor }]  (máx. 300)
CREATE OR REPLACE FUNCTION public.ficha_jugador_guardar_pruebas(p_school_id uuid, p_fecha date, p_filas jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_f    jsonb;
  v_st   text;
  v_sid  uuid;
  v_key  text;
  v_val  numeric;
  v_min  numeric;
  v_max  numeric;
  v_n    integer := 0;
  v_en   timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_fecha IS NULL OR p_fecha > current_date + 1 OR p_fecha < current_date - 3650 THEN
    RAISE EXCEPTION 'fecha_invalida' USING ERRCODE = '22023';
  END IF;
  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' OR jsonb_array_length(p_filas) = 0 THEN
    RAISE EXCEPTION 'filas_requeridas' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_filas) > 300 THEN
    RAISE EXCEPTION 'maximo_300_filas' USING ERRCODE = '22023';
  END IF;
  v_en := (p_fecha + time '12:00') AT TIME ZONE 'America/Bogota';

  FOR v_f IN SELECT * FROM jsonb_array_elements(p_filas) LOOP
    v_st  := v_f->>'subject_type';
    v_sid := nullif(v_f->>'subject_id', '')::uuid;
    v_key := v_f->>'metric_key';
    IF jsonb_typeof(v_f->'valor') <> 'number' THEN
      RAISE EXCEPTION 'valor_invalido: %', v_key USING ERRCODE = '22023';
    END IF;
    v_val := (v_f->>'valor')::numeric;
    IF v_sid IS NULL THEN
      RAISE EXCEPTION 'subject_id_requerido' USING ERRCODE = '22023';
    END IF;
    -- Alcance POR FILA: admin de la escuela o entrenador de ese deportista.
    PERFORM public._ficha_jugador_alcance(p_school_id, NULL, v_st, v_sid, false);

    -- Solo las pruebas de la ficha (sección 8), con su rango de la definición.
    IF v_key IS NULL OR v_key <> ALL (ARRAY['velocidad_30m','salto_vertical_cmj','agilidad_t_test','yoyo_ir1',
                                            'salto_largo_cm','course_navette_etapas','fuerza_prension_kg',
                                            'estatura_cm','peso_kg','envergadura_cm']) THEN
      RAISE EXCEPTION 'prueba_desconocida: %', coalesce(v_key, '?') USING ERRCODE = '22023';
    END IF;
    SELECT min(d.min_value), max(d.max_value) INTO v_min, v_max
      FROM public.sport_metric_definitions d
     WHERE d.metric_key = v_key AND d.category = 'physical' AND d.is_active;
    IF (v_min IS NOT NULL AND v_val < v_min) OR (v_max IS NOT NULL AND v_val > v_max) THEN
      RAISE EXCEPTION 'valor_fuera_de_rango: % = %', v_key, v_val USING ERRCODE = '22023';
    END IF;

    DELETE FROM public.performance_entries pe
     WHERE pe.school_id = p_school_id AND pe.subject_type = v_st AND pe.subject_id = v_sid
       AND pe.metric_key = v_key AND pe.context_type = 'prueba_fisica'
       AND (pe.recorded_at AT TIME ZONE 'America/Bogota')::date = p_fecha;
    INSERT INTO public.performance_entries
      (school_id, subject_type, subject_id, metric_key, value, context_type, recorded_by, recorded_at)
    VALUES (p_school_id, v_st, v_sid, v_key, v_val, 'prueba_fisica', v_uid, v_en);
    v_n := v_n + 1;
  END LOOP;

  RETURN jsonb_build_object('guardadas', v_n, 'fecha', p_fecha);
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_guardar_pruebas(uuid, date, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_guardar_pruebas(uuid, date, jsonb) TO authenticated;

-- 12.6 Historial manual.
CREATE OR REPLACE FUNCTION public.ficha_jugador_guardar_historial(
  p_school_id uuid, p_subject_type text, p_subject_id uuid, p_datos jsonb, p_id uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_id   uuid;
  v_prev public.ficha_jugador_historial_manual%ROWTYPE;
BEGIN
  IF p_id IS NOT NULL THEN
    SELECT * INTO v_prev FROM public.ficha_jugador_historial_manual WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR v_prev.school_id IS DISTINCT FROM p_school_id
       OR v_prev.subject_type IS DISTINCT FROM p_subject_type OR v_prev.subject_id IS DISTINCT FROM p_subject_id THEN
      RAISE EXCEPTION 'historial_no_encontrado' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  PERFORM public._ficha_jugador_alcance(p_school_id, NULL, p_subject_type, p_subject_id, false);
  IF p_datos IS NULL OR jsonb_typeof(p_datos) <> 'object' THEN
    RAISE EXCEPTION 'datos_invalidos' USING ERRCODE = '22023';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.ficha_jugador_historial_manual
      (school_id, subject_type, subject_id, anio, club_nombre, categoria, rol, partidos, nota, registrado_por)
    VALUES (p_school_id, p_subject_type, p_subject_id,
            (p_datos->>'anio')::smallint, btrim(p_datos->>'club_nombre'),
            nullif(btrim(p_datos->>'categoria'), ''), nullif(btrim(p_datos->>'rol'), ''),
            nullif(p_datos->>'partidos', '')::smallint, nullif(btrim(p_datos->>'nota'), ''), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.ficha_jugador_historial_manual
       SET anio = (p_datos->>'anio')::smallint, club_nombre = btrim(p_datos->>'club_nombre'),
           categoria = nullif(btrim(p_datos->>'categoria'), ''), rol = nullif(btrim(p_datos->>'rol'), ''),
           partidos = nullif(p_datos->>'partidos', '')::smallint, nota = nullif(btrim(p_datos->>'nota'), ''),
           registrado_por = auth.uid(), updated_at = now()
     WHERE id = p_id
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_guardar_historial(uuid, text, uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_guardar_historial(uuid, text, uuid, jsonb, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.ficha_jugador_borrar_historial(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_prev public.ficha_jugador_historial_manual%ROWTYPE;
BEGIN
  SELECT * INTO v_prev FROM public.ficha_jugador_historial_manual WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'historial_no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._ficha_jugador_alcance(v_prev.school_id, NULL, v_prev.subject_type, v_prev.subject_id, false);
  DELETE FROM public.ficha_jugador_historial_manual WHERE id = p_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_borrar_historial(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_borrar_historial(uuid) TO authenticated;

-- 12.7 Ajustar plantilla del club (solo admin de ESA escuela). Reemplaza en una
-- transacción las filas del club para (deporte, posición). p_atributos NULL o
-- [] = volver a la plantilla de SportMaps.
-- p_atributos: [{ attr_key, nombre, descripcion?, peso, activo?, orden? }]
CREATE OR REPLACE FUNCTION public.ficha_jugador_ajustar_plantilla(
  p_school_id uuid, p_sport_key text, p_position_key text, p_atributos jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_n integer;
BEGIN
  PERFORM public._ficha_jugador_alcance(p_school_id, NULL, NULL, NULL, true);
  IF NOT public._ficha_jugador_posicion_existe(p_school_id, p_sport_key, p_position_key) THEN
    RAISE EXCEPTION 'posicion_desconocida: %', p_position_key USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.ficha_jugador_atributos
   WHERE school_id = p_school_id AND sport_key = p_sport_key AND position_key = p_position_key;

  IF p_atributos IS NULL OR jsonb_typeof(p_atributos) = 'null'
     OR (jsonb_typeof(p_atributos) = 'array' AND jsonb_array_length(p_atributos) = 0) THEN
    RETURN 0;
  END IF;
  IF jsonb_typeof(p_atributos) <> 'array' OR jsonb_array_length(p_atributos) > 16 THEN
    RAISE EXCEPTION 'atributos_invalidos' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.ficha_jugador_atributos
    (school_id, sport_key, position_key, attr_key, nombre, descripcion, peso, orden, activo)
  SELECT p_school_id, p_sport_key, p_position_key,
         x->>'attr_key', btrim(x->>'nombre'), nullif(btrim(x->>'descripcion'), ''),
         COALESCE((x->>'peso')::numeric, 1),
         COALESCE((x->>'orden')::smallint, (o - 1)::smallint),
         COALESCE((x->>'activo')::boolean, true)
    FROM jsonb_array_elements(p_atributos) WITH ORDINALITY AS t(x, o);

  SELECT count(*) INTO v_n FROM public.ficha_jugador_atributos
   WHERE school_id = p_school_id AND sport_key = p_sport_key AND position_key = p_position_key AND activo;
  IF v_n = 0 OR v_n > 8 THEN
    RAISE EXCEPTION 'entre_1_y_8_atributos_activos (hay %)', v_n USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ficha_jugador_atributos
                  WHERE school_id = p_school_id AND sport_key = p_sport_key AND position_key = p_position_key
                    AND activo AND peso > 0) THEN
    RAISE EXCEPTION 'al_menos_un_atributo_con_peso' USING ERRCODE = '22023';
  END IF;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_ajustar_plantilla(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_ajustar_plantilla(uuid, text, text, jsonb) TO authenticated;

-- 12.8 ¿Qué nivel de lectura tiene el caller? La usa el BFF con la sesión del
-- usuario ANTES de leer con service_role (§6.1). 'admin' | 'coach' | 'familia' |
-- 'ninguno'. No exige el flag (la familia ve su ficha aunque el club la apague
-- para escribir); el BFF decide si muestra algo con el flag apagado.
CREATE OR REPLACE FUNCTION public.ficha_jugador_puede_ver(p_subject_type text, p_subject_id uuid, p_school_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_school_id IS NULL OR p_subject_id IS NULL
     OR p_subject_type IS NULL OR p_subject_type <> ALL (ARRAY['profile','child','unregistered'])
     OR NOT public._ficha_jugador_sujeto_en_escuela(p_school_id, p_subject_type, p_subject_id) THEN
    RETURN 'ninguno';
  END IF;
  IF p_school_id = ANY (public.user_admin_school_ids()) THEN
    RETURN 'admin';
  END IF;
  IF public.ficha_jugador_coach_ve(p_school_id, p_subject_type, p_subject_id) THEN
    RETURN 'coach';
  END IF;
  IF public.ficha_jugador_familia_ve(p_school_id, p_subject_type, p_subject_id) THEN
    RETURN 'familia';
  END IF;
  RETURN 'ninguno';
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_puede_ver(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_puede_ver(text, uuid, uuid) TO authenticated;

-- 12.9 Lema del club (≤ 80) en schools.branding_settings.lema. Mismo gate,
-- límite y bitácora que update_school_branding (NOTA 3). Vacío = se quita.
CREATE OR REPLACE FUNCTION public.update_school_lema(p_school_id uuid, p_lema text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_lema   text := nullif(btrim(regexp_replace(coalesce(p_lema, ''), '\s+', ' ', 'g')), '');
  v_before jsonb;
  v_new    jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth_required');
  END IF;
  IF p_school_id IS NULL OR NOT (p_school_id = ANY (public.user_admin_school_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF char_length(coalesce(v_lema, '')) > 80 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'lema_demasiado_largo');
  END IF;
  IF (SELECT count(*) FROM public.branding_change_log
       WHERE school_id = p_school_id AND changed_at >= now() - interval '1 hour') >= 10 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited',
      'message', 'Demasiados cambios recientes. Intenta de nuevo en 1 hora.');
  END IF;

  SELECT branding_settings INTO v_before FROM public.schools WHERE id = p_school_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'school_not_found');
  END IF;
  v_new := CASE WHEN v_lema IS NULL THEN COALESCE(v_before, '{}'::jsonb) - 'lema'
                ELSE COALESCE(v_before, '{}'::jsonb) || jsonb_build_object('lema', v_lema) END;

  PERFORM set_config('app.branding_via_rpc', 'true', true);
  UPDATE public.schools SET branding_settings = v_new, updated_at = now() WHERE id = p_school_id;
  PERFORM set_config('app.branding_via_rpc', '', true);

  INSERT INTO public.branding_change_log (school_id, changed_by, before_state, after_state, change_source)
  VALUES (p_school_id, v_uid,
          jsonb_build_object('branding_settings', v_before),
          jsonb_build_object('branding_settings', v_new), 'rpc_update');

  RETURN jsonb_build_object('ok', true, 'school_id', p_school_id, 'lema', v_lema);
END;
$$;
REVOKE ALL ON FUNCTION public.update_school_lema(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_school_lema(uuid, text) TO authenticated;

-- =============================================================================
-- 13. Plantillas SportMaps (school_id NULL)
-- =============================================================================
INSERT INTO public.ficha_jugador_posiciones (school_id, sport_key, position_key, sigla, nombre, zona_key, zona_texto, lineup_code, orden)
VALUES
  (NULL, 'futbol',   'arquero',   'POR', 'Arquero',       'arquero',   'Área chica y salida', 'arquero',   1),
  (NULL, 'futbol',   'defensa',   'DEF', 'Defensa',       'defensa',   'Línea defensiva',     'defensa',   2),
  (NULL, 'futbol',   'medio',     'MED', 'Mediocampista', 'medio',     'Mitad de cancha',     'medio',     3),
  (NULL, 'futbol',   'delantero', 'DEL', 'Delantero',     'delantero', 'Área rival',          'delantero', 4),
  (NULL, 'natacion', 'libre',     'LIB', 'Libre',         NULL,        'Especialidad',        NULL,        1),
  (NULL, 'natacion', 'espalda',   'ESP', 'Espalda',       NULL,        'Especialidad',        NULL,        2),
  (NULL, 'natacion', 'pecho',     'PEC', 'Pecho',         NULL,        'Especialidad',        NULL,        3),
  (NULL, 'natacion', 'mariposa',  'MAR', 'Mariposa',      NULL,        'Especialidad',        NULL,        4),
  (NULL, 'natacion', 'combinado', 'COM', 'Combinado',     NULL,        'Especialidad',        NULL,        5),
  (NULL, 'generico', 'general',   'GEN', 'General',       NULL,        NULL,                  NULL,        1)
ON CONFLICT DO NOTHING;

INSERT INTO public.ficha_jugador_atributos (school_id, sport_key, position_key, attr_key, nombre, descripcion, peso, orden)
VALUES
  -- Fútbol · POR
  (NULL,'futbol','arquero','reflejos',          'Reflejos',             'Reacción ante remates cercanos y desvíos.',                 1.5, 1),
  (NULL,'futbol','arquero','juego_aereo',       'Juego aéreo',          'Salidas a centros y balones colgados.',                     1,   2),
  (NULL,'futbol','arquero','mano_a_mano',       'Mano a mano',          'Achique y decisión frente al delantero solo.',              1,   3),
  (NULL,'futbol','arquero','juego_con_pies',    'Juego con pies',       'Control y pase con el pie bajo presión.',                   1,   4),
  (NULL,'futbol','arquero','saque_distribucion','Saque y distribución', 'Precisión y elección del saque de mano y de pie.',          1,   5),
  (NULL,'futbol','arquero','ubicacion',         'Ubicación',            'Posición en el arco y lectura de la jugada.',               1.5, 6),
  -- Fútbol · DEF
  (NULL,'futbol','defensa','marca',             'Marca',                'Marcaje al rival directo, cuerpo y distancia.',             1.5, 1),
  (NULL,'futbol','defensa','anticipacion',      'Anticipación',         'Llega antes que el rival al balón.',                        1,   2),
  (NULL,'futbol','defensa','juego_aereo',       'Juego aéreo',          'Despeje y duelo de cabeza.',                                1,   3),
  (NULL,'futbol','defensa','salida_con_balon',  'Salida con balón',     'Primer pase y conducción desde atrás.',                     1,   4),
  (NULL,'futbol','defensa','velocidad_recuperacion','Velocidad de recuperación','Vuelve rápido a su zona tras perder la marca.',   1,   5),
  (NULL,'futbol','defensa','lectura_juego',     'Lectura de juego',     'Coberturas, línea y achique colectivo.',                    1.5, 6),
  -- Fútbol · MED
  (NULL,'futbol','medio','pase',                'Pase',                 'Precisión y peso del pase corto y largo.',                  1.5, 1),
  (NULL,'futbol','medio','vision_juego',        'Visión de juego',      'Ve la jugada antes de recibir; elige bien.',                1.5, 2),
  (NULL,'futbol','medio','control_conduccion',  'Control y conducción', 'Primer control orientado y avance con balón.',               1,   3),
  (NULL,'futbol','medio','recuperacion',        'Recuperación',         'Presión y quite en la mitad de cancha.',                    1,   4),
  (NULL,'futbol','medio','llegada_area',        'Llegada al área',      'Se suma al ataque y llega a zona de remate.',               1,   5),
  (NULL,'futbol','medio','resistencia',         'Resistencia',          'Sostiene el ritmo todo el partido.',                        1,   6),
  -- Fútbol · DEL
  (NULL,'futbol','delantero','definicion',      'Definición',           'Convierte las opciones que tiene.',                         2,   1),
  (NULL,'futbol','delantero','desmarque',       'Desmarque',            'Se libera de la marca y ofrece línea de pase.',             1,   2),
  (NULL,'futbol','delantero','regate',          'Regate',               'Supera al rival en el uno contra uno.',                     1,   3),
  (NULL,'futbol','delantero','cabeceo',         'Cabeceo',              'Remate y peinada de cabeza.',                               1,   4),
  (NULL,'futbol','delantero','velocidad',       'Velocidad',            'Aceleración y velocidad con y sin balón.',                  1,   5),
  (NULL,'futbol','delantero','juego_espaldas',  'Juego de espaldas',    'Aguanta, protege y descarga de espaldas al arco.',          1,   6),
  -- Genérico · GEN
  (NULL,'generico','general','tecnica',         'Técnica',              'Ejecución de los gestos propios del deporte.',              1,   1),
  (NULL,'generico','general','tactica',         'Lectura de juego / táctica','Entiende y aplica lo que pide la situación.',          1,   2),
  (NULL,'generico','general','condicion_fisica','Condición física',     'Resistencia, fuerza y velocidad para su edad.',             1,   3),
  (NULL,'generico','general','coordinacion',    'Coordinación',         'Control del cuerpo, equilibrio y ritmo.',                   1,   4),
  (NULL,'generico','general','actitud_disciplina','Actitud y disciplina','Puntualidad, escucha y esfuerzo.',                         1,   5),
  (NULL,'generico','general','trabajo_equipo',  'Trabajo en equipo',    'Coopera, comunica y apoya a sus compañeros.',               1,   6)
ON CONFLICT DO NOTHING;

-- Natación: mismos 6 atributos para los 5 estilos (técnica 1,5).
INSERT INTO public.ficha_jugador_atributos (school_id, sport_key, position_key, attr_key, nombre, descripcion, peso, orden)
SELECT NULL, 'natacion', e.estilo, a.attr_key, a.nombre, a.descripcion, a.peso, a.orden
  FROM (VALUES ('libre'),('espalda'),('pecho'),('mariposa'),('combinado')) AS e(estilo)
 CROSS JOIN (VALUES
   ('tecnica_nado',        'Técnica de nado',      'Brazada, patada, respiración y alineación.', 1.5, 1),
   ('salida',              'Salida',               'Reacción, entrada al agua y fase subacuática.', 1, 2),
   ('virajes',             'Virajes',              'Llegada a la pared, giro e impulso.',          1, 3),
   ('ritmo_carrera',       'Ritmo de carrera',     'Reparte el esfuerzo según la prueba.',         1, 4),
   ('resistencia_aerobica','Resistencia aeróbica', 'Sostiene el ritmo en series largas.',          1, 5),
   ('potencia',            'Potencia',             'Fuerza aplicada en tracción y patada.',        1, 6)
 ) AS a(attr_key, nombre, descripcion, peso, orden)
ON CONFLICT DO NOTHING;

INSERT INTO public.ficha_jugador_estadisticas_def (sport_key, position_key, stat_key, nombre, fuente, orden)
VALUES
  ('futbol','arquero','partidos',        'Partidos',                  'futbol_alineacion', 1),
  ('futbol','arquero','minutos',         'Minutos',                   'futbol_alineacion', 2),
  ('futbol','arquero','vallas_invictas', 'Vallas invictas',           'futbol_vallas',     3),
  ('futbol','arquero','atajadas',        'Atajadas',                  'futbol_alineacion', 4),
  ('futbol','defensa','partidos',        'Partidos',                  'futbol_alineacion', 1),
  ('futbol','defensa','minutos',         'Minutos',                   'futbol_alineacion', 2),
  ('futbol','defensa','goles',           'Goles',                     'futbol_eventos',    3),
  ('futbol','defensa','vallas_invictas', 'Vallas invictas (titular)', 'futbol_vallas',     4),
  ('futbol','medio','partidos',          'Partidos',                  'futbol_alineacion', 1),
  ('futbol','medio','minutos',           'Minutos',                   'futbol_alineacion', 2),
  ('futbol','medio','asistencias',       'Asistencias',               'futbol_eventos',    3),
  ('futbol','medio','goles',             'Goles',                     'futbol_eventos',    4),
  ('futbol','delantero','partidos',      'Partidos',                  'futbol_alineacion', 1),
  ('futbol','delantero','goles',         'Goles',                     'futbol_eventos',    2),
  ('futbol','delantero','asistencias',   'Asistencias',               'futbol_eventos',    3),
  ('futbol','delantero','minutos',       'Minutos',                   'futbol_alineacion', 4),
  ('natacion','*','competencias',        'Competencias',              'competencias',      1),
  ('natacion','*','pruebas_nadadas',     'Pruebas nadadas',           'competencias',      2),
  ('natacion','*','mejores_marcas',      'Mejores marcas del año',    'competencias',      3),
  ('natacion','*','podios',              'Podios',                    'competencias',      4),
  ('generico','*','asistencia_pct',      'Asistencia %',              'asistencia',        1),
  ('generico','*','sesiones',            'Sesiones',                  'asistencia',        2),
  ('generico','*','evaluaciones',        'Evaluaciones',              'generico',          3),
  ('generico','*','antiguedad',          'Antigüedad',                'generico',          4)
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 14. Baremos de referencia (school_id NULL)
--   Fuente: Ortega FB, Leskošek B, Blagus R, et al. European fitness landscape
--   for children and adolescents: updated reference values, fitness maps and
--   country rankings based on nearly 8 million test results from 34 countries
--   gathered by the FitBack network. Br J Sports Med. 2023;57(5):299–310.
--   doi:10.1136/bjsports-2022-106176 (acceso abierto, PMC9985767), tablas 1–3.
--   Cortes: medio = P20, bueno = P50, excelente = P80 de la edad (banda X.0–X.9)
--   y el sexo. Población europea: ORIENTATIVO para Colombia.
--   VERIFICAR ANTES DE USO COMERCIAL: los valores se transcribieron de las tablas
--   publicadas; contrastarlos con el PDF del artículo antes de venderlo como
--   referencia y antes de quitar esta nota.
-- =============================================================================
INSERT INTO public.ficha_jugador_baremos
  (school_id, metric_key, sexo, edad_min, edad_max, corte_medio, corte_bueno, corte_excelente, fuente, nota)
SELECT NULL, v.metric_key, v.sexo, v.edad, v.edad, v.p20, v.p50, v.p80,
       'Ortega FB et al. Br J Sports Med 2023;57:299–310 (FitBack), doi:10.1136/bjsports-2022-106176, ' || v.tabla,
       'Orientativo (población europea). Cortes P20/P50/P80. Verificar antes de uso comercial.'
  FROM (VALUES
    -- Salto largo sin impulso (cm) — tabla 3
    ('salto_largo_cm','F', 6,  80.2,  96.8, 113.0,'tabla 3'),('salto_largo_cm','M', 6,  87.4, 104.6, 121.1,'tabla 3'),
    ('salto_largo_cm','F', 7,  88.3, 105.5, 122.5,'tabla 3'),('salto_largo_cm','M', 7,  96.9, 114.7, 131.9,'tabla 3'),
    ('salto_largo_cm','F', 8,  96.7, 114.3, 131.9,'tabla 3'),('salto_largo_cm','M', 8, 106.1, 124.6, 142.5,'tabla 3'),
    ('salto_largo_cm','F', 9, 104.8, 122.7, 140.9,'tabla 3'),('salto_largo_cm','M', 9, 114.4, 133.4, 152.0,'tabla 3'),
    ('salto_largo_cm','F',10, 112.2, 130.8, 149.7,'tabla 3'),('salto_largo_cm','M',10, 121.5, 141.1, 160.4,'tabla 3'),
    ('salto_largo_cm','F',11, 120.1, 139.9, 159.9,'tabla 3'),('salto_largo_cm','M',11, 129.0, 149.5, 169.7,'tabla 3'),
    ('salto_largo_cm','F',12, 126.9, 147.8, 169.1,'tabla 3'),('salto_largo_cm','M',12, 138.1, 159.8, 181.1,'tabla 3'),
    ('salto_largo_cm','F',13, 131.9, 153.7, 175.8,'tabla 3'),('salto_largo_cm','M',13, 150.0, 173.3, 196.0,'tabla 3'),
    ('salto_largo_cm','F',14, 134.4, 156.8, 179.4,'tabla 3'),('salto_largo_cm','M',14, 162.1, 186.9, 210.7,'tabla 3'),
    ('salto_largo_cm','F',15, 134.8, 157.2, 179.7,'tabla 3'),('salto_largo_cm','M',15, 171.5, 197.0, 221.4,'tabla 3'),
    ('salto_largo_cm','F',16, 134.2, 156.5, 178.6,'tabla 3'),('salto_largo_cm','M',16, 177.7, 203.4, 227.8,'tabla 3'),
    ('salto_largo_cm','F',17, 134.7, 156.8, 178.6,'tabla 3'),('salto_largo_cm','M',17, 182.2, 207.8, 231.8,'tabla 3'),
    ('salto_largo_cm','F',18, 136.2, 158.1, 179.6,'tabla 3'),('salto_largo_cm','M',18, 185.8, 210.9, 234.4,'tabla 3'),
    -- Course navette 20 m (etapas completadas, decimal) — tabla 1
    ('course_navette_etapas','F', 6, 1.1, 1.8, 2.8,'tabla 1'),('course_navette_etapas','M', 6, 1.2, 2.0, 3.4,'tabla 1'),
    ('course_navette_etapas','F', 7, 1.3, 2.1, 3.2,'tabla 1'),('course_navette_etapas','M', 7, 1.4, 2.5, 4.0,'tabla 1'),
    ('course_navette_etapas','F', 8, 1.5, 2.4, 3.7,'tabla 1'),('course_navette_etapas','M', 8, 1.7, 3.0, 4.8,'tabla 1'),
    ('course_navette_etapas','F', 9, 1.7, 2.9, 4.4,'tabla 1'),('course_navette_etapas','M', 9, 2.0, 3.6, 5.7,'tabla 1'),
    ('course_navette_etapas','F',10, 2.0, 3.3, 4.9,'tabla 1'),('course_navette_etapas','M',10, 2.4, 4.2, 6.4,'tabla 1'),
    ('course_navette_etapas','F',11, 2.2, 3.6, 5.3,'tabla 1'),('course_navette_etapas','M',11, 2.7, 4.6, 6.8,'tabla 1'),
    ('course_navette_etapas','F',12, 2.4, 3.8, 5.6,'tabla 1'),('course_navette_etapas','M',12, 3.1, 5.0, 7.3,'tabla 1'),
    ('course_navette_etapas','F',13, 2.5, 3.9, 5.6,'tabla 1'),('course_navette_etapas','M',13, 3.5, 5.5, 7.8,'tabla 1'),
    ('course_navette_etapas','F',14, 2.5, 3.9, 5.6,'tabla 1'),('course_navette_etapas','M',14, 3.9, 6.1, 8.4,'tabla 1'),
    ('course_navette_etapas','F',15, 2.5, 3.9, 5.6,'tabla 1'),('course_navette_etapas','M',15, 4.3, 6.5, 8.8,'tabla 1'),
    ('course_navette_etapas','F',16, 2.5, 3.9, 5.6,'tabla 1'),('course_navette_etapas','M',16, 4.4, 6.7, 8.9,'tabla 1'),
    ('course_navette_etapas','F',17, 2.5, 3.8, 5.5,'tabla 1'),('course_navette_etapas','M',17, 4.5, 6.6, 8.8,'tabla 1'),
    ('course_navette_etapas','F',18, 2.4, 3.8, 5.4,'tabla 1'),('course_navette_etapas','M',18, 4.4, 6.5, 8.6,'tabla 1'),
    -- Fuerza de prensión manual (kg) — tabla 2
    ('fuerza_prension_kg','F', 6,  7.2,  8.8, 10.7,'tabla 2'),('fuerza_prension_kg','M', 6,  8.0,  9.8, 11.7,'tabla 2'),
    ('fuerza_prension_kg','F', 7,  8.4, 10.4, 12.6,'tabla 2'),('fuerza_prension_kg','M', 7,  9.4, 11.5, 13.9,'tabla 2'),
    ('fuerza_prension_kg','F', 8,  9.8, 12.2, 14.9,'tabla 2'),('fuerza_prension_kg','M', 8, 10.9, 13.5, 16.4,'tabla 2'),
    ('fuerza_prension_kg','F', 9, 11.3, 14.1, 17.3,'tabla 2'),('fuerza_prension_kg','M', 9, 12.4, 15.4, 18.8,'tabla 2'),
    ('fuerza_prension_kg','F',10, 13.0, 16.3, 20.0,'tabla 2'),('fuerza_prension_kg','M',10, 13.9, 17.4, 21.3,'tabla 2'),
    ('fuerza_prension_kg','F',11, 15.3, 19.1, 23.2,'tabla 2'),('fuerza_prension_kg','M',11, 15.9, 20.0, 24.4,'tabla 2'),
    ('fuerza_prension_kg','F',12, 17.8, 21.9, 26.4,'tabla 2'),('fuerza_prension_kg','M',12, 18.5, 23.3, 28.5,'tabla 2'),
    ('fuerza_prension_kg','F',13, 20.0, 24.5, 29.2,'tabla 2'),('fuerza_prension_kg','M',13, 22.2, 28.0, 34.3,'tabla 2'),
    ('fuerza_prension_kg','F',14, 21.8, 26.4, 31.2,'tabla 2'),('fuerza_prension_kg','M',14, 26.7, 33.5, 40.8,'tabla 2'),
    ('fuerza_prension_kg','F',15, 22.8, 27.4, 32.3,'tabla 2'),('fuerza_prension_kg','M',15, 30.9, 38.3, 46.3,'tabla 2'),
    ('fuerza_prension_kg','F',16, 23.4, 28.0, 32.9,'tabla 2'),('fuerza_prension_kg','M',16, 34.1, 41.9, 50.1,'tabla 2'),
    ('fuerza_prension_kg','F',17, 23.9, 28.6, 33.4,'tabla 2'),('fuerza_prension_kg','M',17, 36.7, 44.6, 52.9,'tabla 2'),
    ('fuerza_prension_kg','F',18, 24.6, 29.2, 34.1,'tabla 2'),('fuerza_prension_kg','M',18, 39.0, 46.9, 55.2,'tabla 2')
  ) AS v(metric_key, sexo, edad, p20, p50, p80, tabla)
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 15. Voleibol y baloncesto — NO SE SIEMBRAN (respuesta 5 del 2026-11-26): las
--   revisa un entrenador de Dynasty o Monster antes. Propuesta del spec §4.1,
--   lista para una migración nueva cuando se apruebe:
--
-- Voleibol (zonas 1–6). Posiciones: ARM Armador, OPU Opuesto, CEN Central,
--   PUN Punta, LIB Líbero. Atributos (los mismos 6): saque, recepcion, ataque,
--   bloqueo, defensa, colocacion. Pesos: ARM colocacion 2; OPU y PUN ataque 2;
--   CEN bloqueo 2; LIB ataque 0, bloqueo 0, saque 0, recepcion 2, defensa 2.
--   Estadísticas (partido_stats): partidos, sets_jugados, puntos, aces
--   (LIB: partidos, sets_jugados, recepciones_positivas, defensas).
--
-- Baloncesto. Posiciones: BAS Base, ESC Escolta, ALE Alero, ALP Ala-pívot,
--   PIV Pívot. Atributos: manejo_balon, pase_vision, tiro_exterior,
--   finalizacion_aro, rebote, defensa. Pesos: BAS manejo y pase 2; ESC
--   tiro_exterior 2; PIV rebote y finalizacion 2.
--   Estadísticas (partido_stats): partidos, minutos, puntos, rebotes
--   (BAS: asistencias en vez de rebotes).
-- =============================================================================

-- Validación de los CHECK agregados NOT VALID (escaneo sin AccessExclusive).
ALTER TABLE public.school_settings      VALIDATE CONSTRAINT school_settings_ficha_temporada_mes_inicio_check;
ALTER TABLE public.match_lineup_players VALIDATE CONSTRAINT match_lineup_players_saves_check;
ALTER TABLE public.performance_entries  VALIDATE CONSTRAINT performance_entries_context_type_check;

NOTIFY pgrst, 'reload schema';

COMMIT;
