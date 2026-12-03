-- =============================================================================
-- 20261203154948_bateria_f1_modelo.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-03   Versión anterior: 20261202195609
-- Objetivo: Batería de pruebas técnicas y físicas · F1 (modelo, sin pantallas).
--   Spec: docs/specs/bateria-de-pruebas.md (aprobado 2026-12-03 «con tus
--   recomendaciones»: D1–D14 y R1–R8). Primer cliente: Monster (eb3ebc77-…).
--
--   1) Flag school_settings.bateria_enabled (false para todas; Monster = true)
--      y permiso school_staff.es_metodologo (D2: permiso, NO valor de role).
--      Helper de policy user_metodologo_school_ids(): solo da alcance en bateria_*.
--   2) categorias_temporada (genérica, D6): Fedevoleibol 2027 y 2028 para Monster
--      + «Minivoleibol» por debajo de U13 (R4). 2026 NO se siembra: su tabla pone
--      el 2009 en U17 y en U19.
--   3) bateria_definiciones / bateria_pruebas (tipos de cálculo como DATOS, §4.2;
--      nada evaluable) / bateria_baremos (rango MEDIO inclusivo, D5, R7).
--   4) bateria_jornadas / bateria_aspirantes (D4) / bateria_resultados /
--      bateria_mediciones. Un resultado por sujeto y jornada (D12); se guarda POR
--      PRUEBA para que dos entrenadores anoten pruebas distintas a la vez.
--   5) Cálculo en UN solo lugar: bateria_calcular_resultado() (interna). El
--      frontend previsualiza con lib/bateria/calculo.ts y un test los compara.
--   6) RPCs SECURITY DEFINER con alcance ADENTRO y atado al school_id.
--   7) Siembra: posiciones de voleibol (plantilla SportMaps + nombres de Monster),
--      la batería de Monster (16 pruebas, del Excel vigente
--      Evaluacion_Monsters_un_trimestre.xlsx), su baremo (164 filas; sentadillas
--      17–29 con Strassmann 2013, R2), las 3 jornadas de la convocatoria de
--      diciembre atadas a sus bot_ofertas, y Jeffrey Moreno como metodólogo.
--
-- DEPENDE de la ficha F1 (20261126162436): posiciones (ficha_jugador_posiciones),
--   perfil (ficha_jugador_perfiles) y sus helpers de alcance. Se aborta si falta.
--
-- RLS: solo SELECT a authenticated; nadie escribe directo. anon: nada.
--   Config, jornadas y aspirantes: staff de la escuela (user_staff_school_ids:
--   sin padres/atletas; la community manager queda fuera).
--   Resultados/mediciones: admin y metodólogo de la escuela; entrenador de los
--   deportistas de sus equipos (ficha_jugador_coach_ve); aspirantes: staff; la
--   familia SOLO resultados 'cerrado' de su hijo y solo si la batería es
--   visible_familia (ficha_jugador_familia_ve). bateria_aspirantes nunca a la
--   familia (teléfonos de terceros).
--   El metodólogo NO entra en ningún helper existente (user_staff_school_ids,
--   user_admin_school_ids…): no gana nada fuera de bateria_*.
--
-- RADIO: tablas nuevas vacías. Cambios en tablas vivas: dos ADD COLUMN con
--   DEFAULT constante (solo metadatos) en school_settings y school_staff;
--   INSERT de posiciones (ficha_jugador_posiciones, vacía de voleibol);
--   UPDATE de 1 fila de school_staff (Jeffrey) y 1 de school_settings (Monster).
-- ROLLBACK: DROP de las tablas bateria_* y categorias_temporada, de las funciones
--   bateria_* / _bateria_* / user_metodologo_school_ids; DROP COLUMN
--   school_settings.bateria_enabled y school_staff.es_metodologo; DELETE de
--   ficha_jugador_posiciones WHERE sport_key = 'voleibol'.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '3s';

-- =============================================================================
-- 0. Dependencia: ficha F1
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.ficha_jugador_perfiles') IS NULL
     OR to_regclass('public.ficha_jugador_posiciones') IS NULL
     OR to_regprocedure('public.ficha_jugador_coach_ve(uuid,text,uuid)') IS NULL
     OR to_regprocedure('public.ficha_jugador_familia_ve(uuid,text,uuid)') IS NULL
     OR to_regprocedure('public._ficha_jugador_sujeto_en_escuela(uuid,text,uuid)') IS NULL
     OR to_regprocedure('public._ficha_jugador_sujeto_en_equipo(uuid,text,uuid)') IS NULL
     OR to_regprocedure('public._ficha_jugador_nacimiento(text,uuid)') IS NULL
     OR to_regprocedure('public._ficha_jugador_posicion_existe(uuid,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Falta la ficha F1 (20261126162436): aplicarla antes que esta migración';
  END IF;
END $$;

-- =============================================================================
-- 1. Flag y permiso de metodólogo
-- =============================================================================
ALTER TABLE public.school_settings
  ADD COLUMN IF NOT EXISTS bateria_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.school_settings.bateria_enabled IS
  'Batería de pruebas (docs/specs/bateria-de-pruebas.md). Incluida en todos los planes (D11); el flag es para el despliegue por pilotos (Monster primero). Las RPCs bateria_* lo validan ADENTRO.';

ALTER TABLE public.school_staff
  ADD COLUMN IF NOT EXISTS es_metodologo boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.school_staff.es_metodologo IS
  'Batería D2: el metodólogo ve, anota, cierra y reabre resultados de TODOS los grupos de su escuela y decide aspirantes. Es un permiso sobre un miembro del staff (sigue siendo entrenador de sus grupos), no un rol. Solo da alcance en bateria_*. Lo prende un admin con bateria_set_metodologo.';

-- POLICY helper: escuelas donde el usuario es metodólogo activo.
CREATE OR REPLACE FUNCTION public.user_metodologo_school_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  -- Mismo emparejamiento que user_staff_school_ids(): por coach_auth_id, o por
  -- correo cuando el staff aún no tiene coach_auth_id.
  SELECT COALESCE(array_agg(DISTINCT s.school_id), '{}'::uuid[])
    FROM public.school_staff s
   WHERE s.es_metodologo
     AND s.status = 'active'
     AND (   s.coach_auth_id = auth.uid()
          OR (s.coach_auth_id IS NULL AND EXISTS (
                SELECT 1 FROM auth.users au
                 WHERE au.id = auth.uid() AND lower(au.email) = lower(s.email))));
$$;
REVOKE ALL ON FUNCTION public.user_metodologo_school_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_metodologo_school_ids() TO authenticated, service_role;

-- =============================================================================
-- 2. Categorías por temporada (genérica)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.categorias_temporada (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  sport_key   text        NOT NULL CHECK (sport_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  temporada   smallint    NOT NULL CHECK (temporada BETWEEN 2000 AND 2100),
  nombre      text        NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 40),
  anio_desde  smallint    CHECK (anio_desde IS NULL OR anio_desde BETWEEN 1900 AND 2100),
  anio_hasta  smallint    CHECK (anio_hasta IS NULL OR anio_hasta BETWEEN 1900 AND 2100),
  orden       smallint    NOT NULL DEFAULT 0,
  fuente      text        CHECK (fuente IS NULL OR char_length(fuente) <= 400),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT categorias_temporada_rango_check CHECK (anio_desde IS NOT NULL OR anio_hasta IS NOT NULL),
  CONSTRAINT categorias_temporada_orden_check CHECK (anio_desde IS NULL OR anio_hasta IS NULL OR anio_desde <= anio_hasta),
  UNIQUE (school_id, sport_key, temporada, nombre)
);
COMMENT ON TABLE public.categorias_temporada IS
  'Categorías por año de nacimiento y temporada (Fedevoleibol, etc.). anio_desde NULL = «o antes» (Mayores); anio_hasta NULL = «o después» (Minivoleibol). Sin años solapados en la misma temporada: lo valida bateria_cargar_categorias. La usan la batería, MOD-3 y la ficha.';

-- =============================================================================
-- 3. Definición de la batería
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.bateria_definiciones (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id          uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  nombre             text        NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 3 AND 120),
  sport_key          text        NOT NULL CHECK (sport_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  version            smallint    NOT NULL DEFAULT 1 CHECK (version >= 1),
  estado             text        NOT NULL DEFAULT 'borrador' CHECK (estado = ANY (ARRAY['borrador','activa','archivada'])),
  corte_alto         numeric     NOT NULL DEFAULT 0.75,
  corte_bajo         numeric     NOT NULL DEFAULT 0.50,
  formula_fisico     text        NOT NULL DEFAULT 'con_nivel' CHECK (formula_fisico = ANY (ARRAY['con_nivel','fija'])),
  visible_familia    boolean     NOT NULL DEFAULT true,
  ajustes_sportmaps  jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(ajustes_sportmaps) = 'array'),
  created_by         uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by         uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bateria_definiciones_cortes_check CHECK (corte_bajo > 0 AND corte_bajo < corte_alto AND corte_alto <= 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS bateria_definiciones_activa_uq
  ON public.bateria_definiciones (school_id, sport_key) WHERE estado = 'activa';
COMMENT ON COLUMN public.bateria_definiciones.ajustes_sportmaps IS
  'R1–R8 del spec: lo que SportMaps resolvió con referencias publicadas, para que el club lo revise ([{clave, texto, fuente}]).';

CREATE TABLE IF NOT EXISTS public.bateria_pruebas (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  bateria_id    uuid        NOT NULL REFERENCES public.bateria_definiciones(id) ON DELETE CASCADE,
  clave         text        NOT NULL CHECK (clave ~ '^[a-z][a-z0-9_]{1,40}$'),
  nombre        text        NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 80),
  grupo         text        NOT NULL CHECK (grupo = ANY (ARRAY['tecnica','fisica','medida'])),
  calculo       text        NOT NULL CHECK (calculo = ANY (ARRAY['aciertos','calidad_ponderada','repeticiones','mejor_intento','medida','diferencia'])),
  -- [{clave, etiqueta, max?, min?, peso?, grupo?}]
  campos        jsonb       NOT NULL CHECK (jsonb_typeof(campos) = 'array' AND jsonb_array_length(campos) BETWEEN 1 AND 12),
  -- {grupos: {g: max}} (dentro + cerca ≤ total de la zona) · {ref: clave} (medida/diferencia)
  reglas        jsonb       NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(reglas) = 'object'),
  total         numeric     CHECK (total IS NULL OR total > 0),
  unidad        text        NOT NULL CHECK (unidad = ANY (ARRAY['%','rep','cm','s','kg','m'])),
  aplica_a      text[],
  por_posicion  jsonb       NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(por_posicion) = 'object'),
  instructivo   text        CHECK (instructivo IS NULL OR char_length(instructivo) <= 4000),
  montaje_url   text        CHECK (montaje_url IS NULL OR char_length(montaje_url) <= 500),
  orden         smallint    NOT NULL DEFAULT 0,
  activo        boolean     NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bateria_id, clave),
  CONSTRAINT bateria_pruebas_total_por_calculo_check CHECK ((calculo = ANY (ARRAY['aciertos','calidad_ponderada'])) = (total IS NOT NULL)),
  CONSTRAINT bateria_pruebas_ref_check CHECK (calculo <> 'diferencia' OR reglas ? 'ref')
);
COMMENT ON TABLE public.bateria_pruebas IS
  'Spec §4.1–4.2. El cálculo es un TIPO con parámetros (campos/reglas), nunca una fórmula evaluable. aciertos/calidad_ponderada = Σ(campo × peso) ÷ total (peso 1 por defecto); repeticiones = el número; mejor_intento/medida = máx de los campos (medida con reglas.ref guarda además valor − ref en derivado); diferencia = máx de los campos − valor de reglas.ref (derivado = la marca). aplica_a = claves de posición (NULL = todos).';

CREATE TABLE IF NOT EXISTS public.bateria_baremos (
  id                      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  bateria_id              uuid        NOT NULL REFERENCES public.bateria_definiciones(id) ON DELETE CASCADE,
  prueba_clave            text        NOT NULL CHECK (prueba_clave ~ '^[a-z][a-z0-9_]{1,40}$'),
  sexo                    text        NOT NULL CHECK (sexo = ANY (ARRAY['M','F'])),
  edad_min                smallint    NOT NULL CHECK (edad_min BETWEEN 3 AND 99),
  edad_max                smallint    NOT NULL CHECK (edad_max BETWEEN 3 AND 99),
  medio_min               numeric     NOT NULL,
  medio_max               numeric     NOT NULL,
  fuente                  text        NOT NULL CHECK (char_length(btrim(fuente)) BETWEEN 3 AND 400),
  ajustado_por_sportmaps  boolean     NOT NULL DEFAULT false,
  nota                    text        CHECK (nota IS NULL OR char_length(nota) <= 400),
  created_at              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bateria_baremos_edades_check CHECK (edad_max >= edad_min),
  CONSTRAINT bateria_baremos_rango_check CHECK (medio_min <= medio_max),
  UNIQUE (bateria_id, prueba_clave, sexo, edad_min)
);
COMMENT ON TABLE public.bateria_baremos IS
  'Rango MEDIO por edad y sexo (D5): valor < medio_min = BAJO; medio_min ≤ valor ≤ medio_max = MEDIO (bordes incluidos, R7); > medio_max = ALTO. Sin fila = «Sin baremo» (solo progreso). Sin solapes de edad por prueba y sexo (lo valida bateria_cargar_baremo).';

-- =============================================================================
-- 4. Jornadas, aspirantes, resultados y mediciones
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.bateria_jornadas (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  bateria_id     uuid        NOT NULL REFERENCES public.bateria_definiciones(id) ON DELETE RESTRICT,
  version        smallint    NOT NULL CHECK (version >= 1),
  tipo           text        NOT NULL CHECK (tipo = ANY (ARRAY['convocatoria','trimestre','libre'])),
  nombre         text        NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 3 AND 140),
  temporada      smallint    NOT NULL CHECK (temporada BETWEEN 2000 AND 2100),
  fecha_inicio   date        NOT NULL,
  fecha_fin      date,
  bot_oferta_id  uuid        REFERENCES public.bot_ofertas(id) ON DELETE SET NULL,
  branch_id      uuid        REFERENCES public.school_branches(id) ON DELETE SET NULL,
  team_ids       uuid[],
  estado         text        NOT NULL DEFAULT 'abierta' CHECK (estado = ANY (ARRAY['abierta','cerrada'])),
  created_by     uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bateria_jornadas_fechas_check CHECK (fecha_fin IS NULL OR fecha_fin >= fecha_inicio)
);
CREATE INDEX IF NOT EXISTS idx_bateria_jornadas_school ON public.bateria_jornadas (school_id, fecha_inicio DESC);

CREATE TABLE IF NOT EXISTS public.bateria_aspirantes (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  jornada_id          uuid        NOT NULL REFERENCES public.bateria_jornadas(id) ON DELETE CASCADE,
  nombre              text        NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 2 AND 140),
  fecha_nacimiento    date        CHECK (fecha_nacimiento IS NULL OR fecha_nacimiento BETWEEN DATE '1930-01-01' AND DATE '2100-01-01'),
  sexo                text        CHECK (sexo IS NULL OR sexo = ANY (ARRAY['M','F'])),
  telefono            text        CHECK (telefono IS NULL OR telefono ~ '^[0-9+ ]{7,20}$'),
  documento           text        CHECK (documento IS NULL OR char_length(documento) <= 30),
  posicion_key        text        CHECK (posicion_key IS NULL OR posicion_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  payment_id          uuid,
  conversacion_id     uuid,
  decision            text        NOT NULL DEFAULT 'pendiente' CHECK (decision = ANY (ARRAY['pendiente','admitido','no_admitido','lista_espera'])),
  categoria_asignada  text        CHECK (categoria_asignada IS NULL OR char_length(categoria_asignada) <= 40),
  team_sugerido_id    uuid        REFERENCES public.teams(id) ON DELETE SET NULL,
  decidido_por        uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  decidido_en         timestamptz,
  convertido_a        jsonb       CHECK (convertido_a IS NULL OR jsonb_typeof(convertido_a) = 'object'),
  created_by          uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bateria_aspirantes_jornada ON public.bateria_aspirantes (jornada_id);
CREATE INDEX IF NOT EXISTS idx_bateria_aspirantes_school_tel ON public.bateria_aspirantes (school_id, telefono);
COMMENT ON TABLE public.bateria_aspirantes IS
  'D4: quien llega a una convocatoria y aún no es del club. Fuera de school_athletes a propósito (no ensucia la nómina). Al admitir se convierte en unregistered_athletes (bateria_admitir_aspirante). Nunca la lee la familia ni anon.';

CREATE TABLE IF NOT EXISTS public.bateria_resultados (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  jornada_id           uuid        NOT NULL REFERENCES public.bateria_jornadas(id) ON DELETE CASCADE,
  school_id            uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  subject_type         text        NOT NULL CHECK (subject_type = ANY (ARRAY['child','profile','unregistered','aspirante'])),
  subject_id           uuid        NOT NULL,
  team_id              uuid        REFERENCES public.teams(id) ON DELETE SET NULL,
  posicion_key         text        CHECK (posicion_key IS NULL OR posicion_key ~ '^[a-z][a-z0-9_]{1,30}$'),
  sexo                 text        CHECK (sexo IS NULL OR sexo = ANY (ARRAY['M','F'])),
  fecha_nacimiento     date,
  edad                 smallint    CHECK (edad IS NULL OR edad BETWEEN 0 AND 120),
  categoria            text        CHECK (categoria IS NULL OR char_length(categoria) <= 40),
  fecha_prueba         date        NOT NULL,
  pct_tecnico          numeric,
  calif_tecnico        text        CHECK (calif_tecnico IS NULL OR calif_tecnico = ANY (ARRAY['alto','medio','bajo'])),
  pct_fisico           numeric,
  calif_fisico         text        CHECK (calif_fisico IS NULL OR calif_fisico = ANY (ARRAY['alto','medio','bajo'])),
  resumen              jsonb       NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(resumen) = 'object'),
  observacion_general  text        CHECK (observacion_general IS NULL OR char_length(observacion_general) <= 1000),
  estado               text        NOT NULL DEFAULT 'borrador' CHECK (estado = ANY (ARRAY['borrador','cerrado','anulado'])),
  version              integer     NOT NULL DEFAULT 1,
  historial            jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(historial) = 'array'),
  evaluado_por         uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  cerrado_por          uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  cerrado_en           timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS bateria_resultados_uq
  ON public.bateria_resultados (jornada_id, subject_type, subject_id) WHERE estado <> 'anulado';
CREATE INDEX IF NOT EXISTS idx_bateria_resultados_subject ON public.bateria_resultados (school_id, subject_type, subject_id);
COMMENT ON TABLE public.bateria_resultados IS
  'Un sujeto en una jornada (D12). posicion/sexo/edad/categoría congelados. pct_* en fracción 0–1 (como el Excel). Cerrar congela; reabrir (metodólogo/admin) con motivo en historial. La familia solo ve ''cerrado''.';

CREATE TABLE IF NOT EXISTS public.bateria_mediciones (
  resultado_id  uuid        NOT NULL REFERENCES public.bateria_resultados(id) ON DELETE CASCADE,
  prueba_clave  text        NOT NULL CHECK (prueba_clave ~ '^[a-z][a-z0-9_]{1,40}$'),
  valores       jsonb       NOT NULL CHECK (jsonb_typeof(valores) = 'object'),
  valor         numeric,
  derivado      numeric,
  nivel         text        CHECK (nivel IS NULL OR nivel = ANY (ARRAY['alto','medio','bajo','sin_baremo','falta_datos'])),
  observacion   text        CHECK (observacion IS NULL OR char_length(observacion) <= 300),
  fecha         date        NOT NULL,
  anotado_por   uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  anotado_en    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (resultado_id, prueba_clave)
);
COMMENT ON TABLE public.bateria_mediciones IS
  'Lo anotado por prueba, tal cual (valores) y lo calculado (valor: fracción 0–1 en técnicas, número en físicas/medidas; derivado: alcance sobre la estatura o la marca tocada; nivel). Solo lo escribe bateria_calcular_resultado / las RPCs.';

-- =============================================================================
-- 5. Helpers
-- =============================================================================

-- Sexo normalizado a 'M' / 'F' (o NULL).
CREATE OR REPLACE FUNCTION public._bateria_norm_sexo(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE
           WHEN lower(btrim(coalesce(p, ''))) = ANY (ARRAY['m','male','masculino','hombre','h','niño','nino','varon','varón']) THEN 'M'
           WHEN lower(btrim(coalesce(p, ''))) = ANY (ARRAY['f','female','femenino','mujer','niña','nina']) THEN 'F'
         END;
$$;
REVOKE ALL ON FUNCTION public._bateria_norm_sexo(text) FROM PUBLIC, anon, authenticated;

-- Nombre normalizado para buscar duplicados (sin tildes, minúsculas, espacios simples).
CREATE OR REPLACE FUNCTION public._bateria_norm_nombre(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT regexp_replace(lower(translate(btrim(coalesce(p, '')), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun')), '\s+', ' ', 'g');
$$;
REVOKE ALL ON FUNCTION public._bateria_norm_nombre(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._bateria_sexo(p_st text, p_sid uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT public._bateria_norm_sexo(CASE p_st
           WHEN 'child'        THEN (SELECT c.gender FROM public.children c WHERE c.id = p_sid)
           WHEN 'unregistered' THEN (SELECT u.gender FROM public.unregistered_athletes u WHERE u.id = p_sid)
           WHEN 'profile'      THEN (SELECT p.gender::text FROM public.profiles p WHERE p.id = p_sid)
           WHEN 'aspirante'    THEN (SELECT a.sexo FROM public.bateria_aspirantes a WHERE a.id = p_sid)
         END);
$$;
REVOKE ALL ON FUNCTION public._bateria_sexo(text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._bateria_nacimiento(p_st text, p_sid uuid)
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN p_st = 'aspirante'
              THEN (SELECT a.fecha_nacimiento FROM public.bateria_aspirantes a WHERE a.id = p_sid)
              ELSE public._ficha_jugador_nacimiento(p_st, p_sid) END;
$$;
REVOKE ALL ON FUNCTION public._bateria_nacimiento(text, uuid) FROM PUBLIC, anon, authenticated;

-- Posición vigente: perfil de la ficha (o la del aspirante).
CREATE OR REPLACE FUNCTION public._bateria_posicion(p_school uuid, p_st text, p_sid uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN p_st = 'aspirante'
              THEN (SELECT a.posicion_key FROM public.bateria_aspirantes a WHERE a.id = p_sid)
              ELSE (SELECT pf.position_key FROM public.ficha_jugador_perfiles pf
                     WHERE pf.school_id = p_school AND pf.subject_type = p_st AND pf.subject_id = p_sid) END;
$$;
REVOKE ALL ON FUNCTION public._bateria_posicion(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

-- Categoría de un año de nacimiento en una temporada. NULL si no hay tabla o no cae.
CREATE OR REPLACE FUNCTION public.bateria_categoria(p_school uuid, p_sport text, p_temporada integer, p_anio integer)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT ct.nombre FROM public.categorias_temporada ct
   WHERE ct.school_id = p_school AND ct.sport_key = p_sport AND ct.temporada = p_temporada
     AND p_anio IS NOT NULL
     AND (ct.anio_desde IS NULL OR p_anio >= ct.anio_desde)
     AND (ct.anio_hasta IS NULL OR p_anio <= ct.anio_hasta)
   ORDER BY ct.orden
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.bateria_categoria(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bateria_categoria(uuid, text, integer, integer) TO service_role;

-- Nivel de una prueba física contra el baremo (spec §3.3).
CREATE OR REPLACE FUNCTION public.bateria_nivel(p_bateria_id uuid, p_prueba text, p_valor numeric, p_edad integer, p_sexo text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH sx AS (SELECT public._bateria_norm_sexo(p_sexo) AS s),
  b AS (
    SELECT bm.medio_min, bm.medio_max FROM public.bateria_baremos bm, sx
     WHERE bm.bateria_id = p_bateria_id AND bm.prueba_clave = p_prueba
       AND bm.sexo = sx.s AND p_edad BETWEEN bm.edad_min AND bm.edad_max
     LIMIT 1)
  SELECT CASE
           WHEN p_valor IS NULL THEN NULL
           WHEN p_edad IS NULL OR (SELECT s FROM sx) IS NULL THEN 'falta_datos'
           WHEN NOT EXISTS (SELECT 1 FROM b) THEN 'sin_baremo'
           WHEN p_valor < (SELECT medio_min FROM b) THEN 'bajo'
           WHEN p_valor > (SELECT medio_max FROM b) THEN 'alto'
           ELSE 'medio'
         END;
$$;
REVOKE ALL ON FUNCTION public.bateria_nivel(uuid, text, numeric, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bateria_nivel(uuid, text, numeric, integer, text) TO service_role;

-- Calificación por cortes (técnicas, % técnico y % físico).
CREATE OR REPLACE FUNCTION public._bateria_calif(p_valor numeric, p_alto numeric, p_bajo numeric)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN p_valor IS NULL THEN NULL
              WHEN p_valor >= p_alto THEN 'alto'
              WHEN p_valor <  p_bajo THEN 'bajo'
              ELSE 'medio' END;
$$;
REVOKE ALL ON FUNCTION public._bateria_calif(numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;

-- POLICY helper: la familia ve un resultado cerrado de su hijo si la batería es visible.
CREATE OR REPLACE FUNCTION public.bateria_familia_ve(p_jornada_id uuid, p_school uuid, p_st text, p_sid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p_st <> 'aspirante'
     AND EXISTS (SELECT 1 FROM public.bateria_jornadas j
                   JOIN public.bateria_definiciones d ON d.id = j.bateria_id
                  WHERE j.id = p_jornada_id AND d.visible_familia)
     AND public.ficha_jugador_familia_ve(p_school, p_st, p_sid);
$$;
REVOKE ALL ON FUNCTION public.bateria_familia_ve(uuid, uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_familia_ve(uuid, uuid, text, uuid) TO authenticated, service_role;

-- POLICY helper de bateria_mediciones: la misma regla del resultado, sin que la
-- policy de resultados se lea a sí misma.
CREATE OR REPLACE FUNCTION public.bateria_resultado_visible(p_resultado_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bateria_resultados r
     WHERE r.id = p_resultado_id
       AND (   r.school_id = ANY (public.user_admin_school_ids())
            OR r.school_id = ANY (public.user_metodologo_school_ids())
            OR (r.subject_type = 'aspirante' AND r.school_id = ANY (public.user_staff_school_ids()))
            OR (r.subject_type <> 'aspirante' AND public.ficha_jugador_coach_ve(r.school_id, r.subject_type, r.subject_id))
            OR (r.estado = 'cerrado' AND public.bateria_familia_ve(r.jornada_id, r.school_id, r.subject_type, r.subject_id))));
$$;
REVOKE ALL ON FUNCTION public.bateria_resultado_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_resultado_visible(uuid) TO authenticated, service_role;

-- Alcance de ESCRITURA. Valida adentro: sesión, flag, que el sujeto sea de ESA
-- escuela y que el caller sea admin / metodólogo de ESA escuela o entrenador del
-- deportista. p_nivel: 'captura' (anotar, cerrar: R6), 'gestion' (jornadas,
-- ajustes, reabrir, decidir aspirantes: admin o metodólogo), 'admin'.
-- Devuelve 'admin' | 'metodologo' | 'coach'. Interno.
CREATE OR REPLACE FUNCTION public._bateria_alcance(
  p_school uuid, p_team uuid, p_st text, p_sid uuid, p_nivel text DEFAULT 'captura')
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
  IF NOT COALESCE((SELECT ss.bateria_enabled FROM public.school_settings ss WHERE ss.school_id = p_school), false) THEN
    RAISE EXCEPTION 'bateria_no_habilitada' USING ERRCODE = '42501';
  END IF;
  IF p_team IS NOT NULL THEN
    SELECT t.school_id INTO v_team_school FROM public.teams t WHERE t.id = p_team;
    IF v_team_school IS DISTINCT FROM p_school THEN
      RAISE EXCEPTION 'equipo_de_otra_escuela' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF p_sid IS NOT NULL THEN
    IF p_st IS NULL OR p_st <> ALL (ARRAY['profile','child','unregistered','aspirante']) THEN
      RAISE EXCEPTION 'subject_type_invalido' USING ERRCODE = '22023';
    END IF;
    IF p_st = 'aspirante' THEN
      IF NOT EXISTS (SELECT 1 FROM public.bateria_aspirantes a WHERE a.id = p_sid AND a.school_id = p_school) THEN
        RAISE EXCEPTION 'aspirante_de_otra_escuela' USING ERRCODE = '42501';
      END IF;
    ELSIF NOT public._ficha_jugador_sujeto_en_escuela(p_school, p_st, p_sid) THEN
      RAISE EXCEPTION 'deportista_de_otra_escuela' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_school = ANY (public.user_admin_school_ids()) THEN
    RETURN 'admin';
  END IF;
  IF p_nivel = 'admin' THEN
    RAISE EXCEPTION 'solo_admin' USING ERRCODE = '42501';
  END IF;
  IF p_school = ANY (public.user_metodologo_school_ids()) THEN
    RETURN 'metodologo';
  END IF;
  IF p_nivel = 'gestion' THEN
    RAISE EXCEPTION 'solo_metodologo_o_admin' USING ERRCODE = '42501';
  END IF;

  -- Entrenador.
  IF p_sid IS NULL THEN
    IF p_school = ANY (public.user_staff_school_ids()) AND p_team IS NULL THEN
      RETURN 'coach';
    END IF;
  ELSIF p_st = 'aspirante' THEN
    IF p_school = ANY (public.user_staff_school_ids()) THEN
      RETURN 'coach';
    END IF;
  ELSIF p_team IS NOT NULL THEN
    IF p_team = ANY (public.coach_team_ids()) AND public._ficha_jugador_sujeto_en_equipo(p_team, p_st, p_sid) THEN
      RETURN 'coach';
    END IF;
  ELSIF public.ficha_jugador_coach_ve(p_school, p_st, p_sid) THEN
    RETURN 'coach';
  END IF;
  RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION public._bateria_alcance(uuid, uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;

-- Valida lo capturado contra la definición de la prueba. Interno.
CREATE OR REPLACE FUNCTION public._bateria_validar_valores(p_prueba public.bateria_pruebas, p_valores jsonb)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_k     text;
  v_v     jsonb;
  v_c     jsonb;
  v_n     numeric;
  v_suma  numeric := 0;
  v_g     text;
  v_gmax  numeric;
BEGIN
  IF p_valores IS NULL OR jsonb_typeof(p_valores) <> 'object' THEN
    RAISE EXCEPTION 'valores_invalidos: %', p_prueba.clave USING ERRCODE = '22023';
  END IF;
  FOR v_k, v_v IN SELECT * FROM jsonb_each(p_valores) LOOP
    SELECT c INTO v_c FROM jsonb_array_elements(p_prueba.campos) c WHERE c->>'clave' = v_k;
    IF v_c IS NULL THEN
      RAISE EXCEPTION 'campo_desconocido: %.%', p_prueba.clave, v_k USING ERRCODE = '22023';
    END IF;
    CONTINUE WHEN jsonb_typeof(v_v) = 'null';
    IF jsonb_typeof(v_v) <> 'number' THEN
      RAISE EXCEPTION 'valor_invalido: %.%', p_prueba.clave, v_k USING ERRCODE = '22023';
    END IF;
    v_n := v_v::text::numeric;
    IF v_n < COALESCE((v_c->>'min')::numeric, 0) OR (v_c ? 'max' AND v_n > (v_c->>'max')::numeric) THEN
      RAISE EXCEPTION 'valor_fuera_de_rango: %.% = %', p_prueba.clave, v_k, v_n USING ERRCODE = '22023';
    END IF;
    v_suma := v_suma + v_n;
  END LOOP;

  -- Por grupo (levantada: dentro + cerca ≤ balones de esa zona).
  IF p_prueba.reglas ? 'grupos' THEN
    FOR v_g, v_gmax IN SELECT key, value::text::numeric FROM jsonb_each(p_prueba.reglas->'grupos') LOOP
      IF (SELECT COALESCE(sum((p_valores->>(c->>'clave'))::numeric), 0)
            FROM jsonb_array_elements(p_prueba.campos) c
           WHERE c->>'grupo' = v_g AND jsonb_typeof(p_valores->(c->>'clave')) = 'number') > v_gmax THEN
        RAISE EXCEPTION 'suma_de_zona_excede: %.%', p_prueba.clave, v_g USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;
  IF p_prueba.total IS NOT NULL AND v_suma > p_prueba.total THEN
    RAISE EXCEPTION 'suma_excede_total: % (% > %)', p_prueba.clave, v_suma, p_prueba.total USING ERRCODE = '22023';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._bateria_validar_valores(public.bateria_pruebas, jsonb) FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 6. Cálculo — UN solo lugar (spec §3 y §4.2). Interna.
--   Recalcula valor/derivado/nivel de cada medición y el resumen del resultado.
--   El caller ya tiene el resultado bloqueado (FOR UPDATE).
-- =============================================================================
CREATE OR REPLACE FUNCTION public.bateria_calcular_resultado(p_resultado_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r          public.bateria_resultados;
  d          public.bateria_definiciones;
  p          public.bateria_pruebas;
  m          public.bateria_mediciones;
  v_vals     jsonb := '{}'::jsonb;      -- clave → valor (para las referencias)
  v_nums     numeric[];
  v_valor    numeric;
  v_der      numeric;
  v_nivel    text;
  v_ref      numeric;
  v_tec      numeric;
  v_ntec     integer;
  v_pts      integer := 0;
  v_nniv     integer := 0;
  v_nfis     integer := 0;
  v_pfis     numeric;
  v_fort     jsonb := '[]'::jsonb;
  v_mej      jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO r FROM public.bateria_resultados WHERE id = p_resultado_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'resultado_no_existe' USING ERRCODE = '22023';
  END IF;
  SELECT d2.* INTO d FROM public.bateria_definiciones d2
    JOIN public.bateria_jornadas j ON j.bateria_id = d2.id WHERE j.id = r.jornada_id;

  FOR p IN SELECT * FROM public.bateria_pruebas
            WHERE bateria_id = d.id AND activo
            ORDER BY (calculo = 'diferencia'), orden, clave LOOP
    -- Pruebas físicas que le tocan (para la fórmula «fija»).
    IF p.grupo = 'fisica' AND (p.aplica_a IS NULL OR r.posicion_key = ANY (p.aplica_a)) THEN
      v_nfis := v_nfis + 1;
    END IF;

    SELECT * INTO m FROM public.bateria_mediciones WHERE resultado_id = r.id AND prueba_clave = p.clave;
    CONTINUE WHEN NOT FOUND;

    SELECT array_agg((m.valores->>(c->>'clave'))::numeric ORDER BY ord)
      INTO v_nums
      FROM jsonb_array_elements(p.campos) WITH ORDINALITY AS t(c, ord)
     WHERE jsonb_typeof(m.valores->(c->>'clave')) = 'number';

    v_valor := NULL; v_der := NULL; v_nivel := NULL;
    IF v_nums IS NOT NULL AND array_length(v_nums, 1) > 0 THEN
      CASE p.calculo
        WHEN 'aciertos', 'calidad_ponderada' THEN
          SELECT sum((m.valores->>(c->>'clave'))::numeric * COALESCE((c->>'peso')::numeric, 1)) / p.total
            INTO v_valor
            FROM jsonb_array_elements(p.campos) c
           WHERE jsonb_typeof(m.valores->(c->>'clave')) = 'number';
        WHEN 'repeticiones' THEN
          v_valor := v_nums[1];
        WHEN 'mejor_intento', 'medida' THEN
          SELECT max(x) INTO v_valor FROM unnest(v_nums) x;
          IF p.calculo = 'medida' AND p.reglas ? 'ref' THEN
            v_ref := (v_vals->>(p.reglas->>'ref'))::numeric;
            v_der := CASE WHEN v_ref IS NOT NULL THEN v_valor - v_ref END;
          END IF;
        WHEN 'diferencia' THEN
          SELECT max(x) INTO v_der FROM unnest(v_nums) x;
          v_ref := (v_vals->>(p.reglas->>'ref'))::numeric;
          v_valor := CASE WHEN v_ref IS NOT NULL THEN v_der - v_ref END;
      END CASE;
    END IF;

    IF v_valor IS NOT NULL THEN
      v_vals := v_vals || jsonb_build_object(p.clave, v_valor);
      IF p.grupo = 'fisica' THEN
        v_nivel := public.bateria_nivel(d.id, p.clave, v_valor, r.edad, r.sexo);
      ELSIF p.grupo = 'tecnica' THEN
        v_nivel := public._bateria_calif(v_valor, d.corte_alto, d.corte_bajo);
      END IF;
    END IF;

    UPDATE public.bateria_mediciones
       SET valor = v_valor, derivado = v_der, nivel = v_nivel
     WHERE resultado_id = r.id AND prueba_clave = p.clave
       AND (valor IS DISTINCT FROM v_valor OR derivado IS DISTINCT FROM v_der OR nivel IS DISTINCT FROM v_nivel);

    IF p.grupo = 'fisica' AND v_nivel = ANY (ARRAY['alto','medio','bajo']) THEN
      v_nniv := v_nniv + 1;
      v_pts  := v_pts + CASE v_nivel WHEN 'alto' THEN 3 WHEN 'medio' THEN 2 ELSE 1 END;
    END IF;
    IF p.grupo IN ('tecnica','fisica') AND v_nivel = 'alto' THEN
      v_fort := v_fort || to_jsonb(p.nombre);
    ELSIF p.grupo IN ('tecnica','fisica') AND v_nivel = 'bajo' THEN
      v_mej := v_mej || to_jsonb(p.nombre);
    END IF;
  END LOOP;

  -- % técnico = promedio de las técnicas con dato (AVERAGE del Excel).
  SELECT avg(me.valor), count(me.valor) INTO v_tec, v_ntec
    FROM public.bateria_mediciones me
    JOIN public.bateria_pruebas pr ON pr.bateria_id = d.id AND pr.clave = me.prueba_clave AND pr.activo
   WHERE me.resultado_id = r.id AND pr.grupo = 'tecnica' AND me.valor IS NOT NULL;

  -- % físico (R1): con_nivel = puntos ÷ (3 × pruebas con nivel); fija = ÷ (3 × pruebas que le tocan).
  v_pfis := CASE
              WHEN v_nniv = 0 THEN NULL
              WHEN d.formula_fisico = 'fija' AND v_nfis > 0 THEN v_pts::numeric / (3 * v_nfis)
              ELSE v_pts::numeric / (3 * v_nniv)
            END;

  UPDATE public.bateria_resultados
     SET pct_tecnico   = v_tec,
         calif_tecnico = public._bateria_calif(v_tec, d.corte_alto, d.corte_bajo),
         pct_fisico    = v_pfis,
         calif_fisico  = public._bateria_calif(v_pfis, d.corte_alto, d.corte_bajo),
         resumen       = jsonb_build_object('fortalezas', v_fort, 'a_mejorar', v_mej, 'tecnicas_con_dato', v_ntec,
                                            'fisicas_con_nivel', v_nniv),
         version       = version + 1,
         updated_at    = now()
   WHERE id = r.id
  RETURNING * INTO r;

  RETURN jsonb_build_object(
    'resultado_id', r.id, 'version', r.version, 'estado', r.estado,
    'pct_tecnico', r.pct_tecnico, 'calif_tecnico', r.calif_tecnico,
    'pct_fisico', r.pct_fisico, 'calif_fisico', r.calif_fisico,
    'resumen', r.resumen, 'edad', r.edad, 'sexo', r.sexo, 'categoria', r.categoria,
    'posicion_key', r.posicion_key);
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_calcular_resultado(uuid) FROM PUBLIC, anon, authenticated;

-- Crea (o toma) el resultado del sujeto en la jornada y lo deja BLOQUEADO.
-- Congela posición, sexo, nacimiento, edad y categoría al crearlo. Interno.
CREATE OR REPLACE FUNCTION public._bateria_resultado_para(
  p_jornada public.bateria_jornadas, p_st text, p_sid uuid, p_team uuid)
RETURNS public.bateria_resultados
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r       public.bateria_resultados;
  v_hoy   date := (now() AT TIME ZONE 'America/Bogota')::date;
  v_nac   date := public._bateria_nacimiento(p_st, p_sid);
  v_sport text := (SELECT d.sport_key FROM public.bateria_definiciones d WHERE d.id = p_jornada.bateria_id);
BEGIN
  INSERT INTO public.bateria_resultados
    (jornada_id, school_id, subject_type, subject_id, team_id, posicion_key, sexo,
     fecha_nacimiento, edad, categoria, fecha_prueba, evaluado_por)
  VALUES
    (p_jornada.id, p_jornada.school_id, p_st, p_sid, p_team,
     public._bateria_posicion(p_jornada.school_id, p_st, p_sid),
     public._bateria_sexo(p_st, p_sid),
     v_nac,
     CASE WHEN v_nac IS NOT NULL THEN date_part('year', age(v_hoy, v_nac))::smallint END,
     public.bateria_categoria(p_jornada.school_id, v_sport, p_jornada.temporada, date_part('year', v_nac)::int),
     v_hoy, auth.uid())
  ON CONFLICT (jornada_id, subject_type, subject_id) WHERE estado <> 'anulado' DO NOTHING;

  SELECT * INTO r FROM public.bateria_resultados
   WHERE jornada_id = p_jornada.id AND subject_type = p_st AND subject_id = p_sid AND estado <> 'anulado'
   FOR UPDATE;
  IF r.team_id IS NULL AND p_team IS NOT NULL THEN
    UPDATE public.bateria_resultados SET team_id = p_team WHERE id = r.id RETURNING * INTO r;
  END IF;
  RETURN r;
END;
$$;
REVOKE ALL ON FUNCTION public._bateria_resultado_para(public.bateria_jornadas, text, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Guarda UNA prueba de UN sujeto (sin recalcular). Interno: lo usan la RPC
-- unitaria y la de lote. Devuelve el id del resultado.
CREATE OR REPLACE FUNCTION public._bateria_guardar_una(
  p_jornada_id uuid, p_st text, p_sid uuid, p_prueba text, p_valores jsonb, p_obs text, p_team uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  j   public.bateria_jornadas;
  p   public.bateria_pruebas;
  r   public.bateria_resultados;
  v_hay boolean;
BEGIN
  SELECT * INTO j FROM public.bateria_jornadas WHERE id = p_jornada_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'jornada_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(j.school_id, p_team, p_st, p_sid, 'captura');
  IF j.estado <> 'abierta' THEN
    RAISE EXCEPTION 'jornada_cerrada' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO p FROM public.bateria_pruebas WHERE bateria_id = j.bateria_id AND clave = p_prueba AND activo;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'prueba_desconocida: %', coalesce(p_prueba, '?') USING ERRCODE = '22023';
  END IF;
  IF p_obs IS NOT NULL AND char_length(p_obs) > 300 THEN
    RAISE EXCEPTION 'observacion_muy_larga' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_validar_valores(p, COALESCE(p_valores, '{}'::jsonb));

  r := public._bateria_resultado_para(j, p_st, p_sid, p_team);
  IF r.estado = 'cerrado' THEN
    RAISE EXCEPTION 'resultado_cerrado' USING ERRCODE = '22023';
  END IF;
  IF p.aplica_a IS NOT NULL THEN
    IF r.posicion_key IS NULL THEN
      RAISE EXCEPTION 'falta_posicion: %', p.clave USING ERRCODE = '22023';
    ELSIF NOT (r.posicion_key = ANY (p.aplica_a)) THEN
      RAISE EXCEPTION 'prueba_no_aplica: % (%)', p.clave, r.posicion_key USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT EXISTS (SELECT 1 FROM jsonb_each(COALESCE(p_valores, '{}'::jsonb)) e WHERE jsonb_typeof(e.value) = 'number')
    INTO v_hay;
  IF NOT v_hay AND p_obs IS NULL THEN
    -- Todo vacío = borrar lo anotado de esa prueba.
    DELETE FROM public.bateria_mediciones WHERE resultado_id = r.id AND prueba_clave = p.clave;
  ELSE
    INSERT INTO public.bateria_mediciones (resultado_id, prueba_clave, valores, observacion, fecha, anotado_por, anotado_en)
    VALUES (r.id, p.clave, COALESCE(p_valores, '{}'::jsonb), nullif(btrim(p_obs), ''),
            (now() AT TIME ZONE 'America/Bogota')::date, auth.uid(), now())
    ON CONFLICT (resultado_id, prueba_clave) DO UPDATE
      SET valores = EXCLUDED.valores, observacion = EXCLUDED.observacion, fecha = EXCLUDED.fecha,
          anotado_por = EXCLUDED.anotado_por, anotado_en = EXCLUDED.anotado_en;
  END IF;
  RETURN r.id;
END;
$$;
REVOKE ALL ON FUNCTION public._bateria_guardar_una(uuid, text, uuid, text, jsonb, text, uuid) FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 7. RPCs
-- =============================================================================

-- 7.1 Anotar una prueba de un deportista (o aspirante).
CREATE OR REPLACE FUNCTION public.bateria_guardar_medicion(
  p_jornada_id uuid, p_subject_type text, p_subject_id uuid, p_prueba_clave text,
  p_valores jsonb, p_observacion text DEFAULT NULL, p_team_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_rid uuid;
  v_res jsonb;
  v_med jsonb;
BEGIN
  v_rid := public._bateria_guardar_una(p_jornada_id, p_subject_type, p_subject_id, p_prueba_clave,
                                       p_valores, p_observacion, p_team_id);
  -- Dos sentencias: la lectura de la medición tiene que ver lo que el cálculo escribió.
  v_res := public.bateria_calcular_resultado(v_rid);
  SELECT to_jsonb(m) - 'resultado_id' INTO v_med
    FROM public.bateria_mediciones m
   WHERE m.resultado_id = v_rid AND m.prueba_clave = p_prueba_clave;
  RETURN v_res || jsonb_build_object('medicion', v_med);
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_guardar_medicion(uuid, text, uuid, text, jsonb, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_guardar_medicion(uuid, text, uuid, text, jsonb, text, uuid) TO authenticated;

-- 7.2 Una prueba para todo un grupo, en UNA transacción (una fila mala = nada).
CREATE OR REPLACE FUNCTION public.bateria_guardar_lote(p_jornada_id uuid, p_prueba_clave text, p_filas jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_f    jsonb;
  v_rid  uuid;
  v_ids  uuid[] := '{}';
  v_n    integer := 0;
BEGIN
  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' OR jsonb_array_length(p_filas) = 0 THEN
    RAISE EXCEPTION 'filas_requeridas' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_filas) > 120 THEN
    RAISE EXCEPTION 'maximo_120_filas' USING ERRCODE = '22023';
  END IF;
  FOR v_f IN SELECT * FROM jsonb_array_elements(p_filas) LOOP
    v_rid := public._bateria_guardar_una(
               p_jornada_id, v_f->>'subject_type', nullif(v_f->>'subject_id', '')::uuid, p_prueba_clave,
               v_f->'valores', v_f->>'observacion', nullif(v_f->>'team_id', '')::uuid);
    IF NOT v_rid = ANY (v_ids) THEN
      v_ids := v_ids || v_rid;
    END IF;
    v_n := v_n + 1;
  END LOOP;
  FOREACH v_rid IN ARRAY v_ids LOOP
    PERFORM public.bateria_calcular_resultado(v_rid);
  END LOOP;
  RETURN jsonb_build_object('guardadas', v_n, 'resultados', to_jsonb(v_ids));
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_guardar_lote(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_guardar_lote(uuid, text, jsonb) TO authenticated;

-- 7.3 Completar sexo / posición desde la cancha (Monster: 0 de 146 con sexo).
-- Escribe de vuelta SOLO donde falta: children.gender / unregistered_athletes.gender
-- ('male'/'female'), el perfil de la ficha y enrollments.position vacío.
CREATE OR REPLACE FUNCTION public.bateria_completar_datos(
  p_jornada_id uuid, p_subject_type text, p_subject_id uuid, p_datos jsonb, p_team_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  j       public.bateria_jornadas;
  r       public.bateria_resultados;
  v_sport text;
  v_sexo  text;
  v_pos   text;
  v_nombre_pos text;
BEGIN
  SELECT * INTO j FROM public.bateria_jornadas WHERE id = p_jornada_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'jornada_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(j.school_id, p_team_id, p_subject_type, p_subject_id, 'captura');
  IF p_datos IS NULL OR jsonb_typeof(p_datos) <> 'object' THEN
    RAISE EXCEPTION 'datos_invalidos' USING ERRCODE = '22023';
  END IF;
  v_sport := (SELECT d.sport_key FROM public.bateria_definiciones d WHERE d.id = j.bateria_id);

  IF p_datos ? 'sexo' THEN
    v_sexo := public._bateria_norm_sexo(p_datos->>'sexo');
    IF v_sexo IS NULL THEN
      RAISE EXCEPTION 'sexo_invalido' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_datos ? 'posicion_key' THEN
    v_pos := p_datos->>'posicion_key';
    IF NOT public._ficha_jugador_posicion_existe(j.school_id, v_sport, v_pos) THEN
      RAISE EXCEPTION 'posicion_desconocida: %', coalesce(v_pos, '?') USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Escritura de vuelta (solo lo que falta).
  IF v_sexo IS NOT NULL THEN
    CASE p_subject_type
      WHEN 'child' THEN
        UPDATE public.children SET gender = CASE v_sexo WHEN 'M' THEN 'male' ELSE 'female' END
         WHERE id = p_subject_id AND public._bateria_norm_sexo(gender) IS NULL;
      WHEN 'unregistered' THEN
        UPDATE public.unregistered_athletes SET gender = CASE v_sexo WHEN 'M' THEN 'male' ELSE 'female' END
         WHERE id = p_subject_id AND public._bateria_norm_sexo(gender) IS NULL;
      WHEN 'aspirante' THEN
        UPDATE public.bateria_aspirantes SET sexo = v_sexo, updated_at = now() WHERE id = p_subject_id;
      ELSE NULL;  -- adulto con cuenta: su perfil lo maneja él; se congela solo en el resultado.
    END CASE;
  END IF;
  IF v_pos IS NOT NULL THEN
    IF p_subject_type = 'aspirante' THEN
      UPDATE public.bateria_aspirantes SET posicion_key = v_pos, updated_at = now() WHERE id = p_subject_id;
    ELSE
      INSERT INTO public.ficha_jugador_perfiles (school_id, subject_type, subject_id, sport_key, position_key, updated_by)
      VALUES (j.school_id, p_subject_type, p_subject_id, v_sport, v_pos, auth.uid())
      ON CONFLICT (school_id, subject_type, subject_id) DO UPDATE
        SET position_key = EXCLUDED.position_key, sport_key = EXCLUDED.sport_key,
            updated_by = EXCLUDED.updated_by, updated_at = now();
      SELECT COALESCE(
               (SELECT p.nombre FROM public.ficha_jugador_posiciones p
                 WHERE p.school_id = j.school_id AND p.sport_key = v_sport AND p.position_key = v_pos),
               (SELECT p.nombre FROM public.ficha_jugador_posiciones p
                 WHERE p.school_id IS NULL AND p.sport_key = v_sport AND p.position_key = v_pos))
        INTO v_nombre_pos;
      UPDATE public.enrollments e SET position = v_nombre_pos
       WHERE e.school_id = j.school_id AND nullif(btrim(e.position), '') IS NULL
         AND (e.status IS NULL OR e.status = ANY (ARRAY['active','paused']))
         AND CASE p_subject_type
               WHEN 'child'        THEN e.child_id = p_subject_id
               WHEN 'profile'      THEN e.user_id = p_subject_id AND e.child_id IS NULL AND e.unregistered_athlete_id IS NULL
               WHEN 'unregistered' THEN e.unregistered_athlete_id = p_subject_id
               ELSE false END;
    END IF;
  END IF;

  -- El resultado de esta jornada toma los datos (si está en borrador).
  r := public._bateria_resultado_para(j, p_subject_type, p_subject_id, p_team_id);
  IF r.estado = 'cerrado' THEN
    RAISE EXCEPTION 'resultado_cerrado' USING ERRCODE = '22023';
  END IF;
  UPDATE public.bateria_resultados
     SET sexo = COALESCE(v_sexo, sexo),
         posicion_key = COALESCE(v_pos, posicion_key)
   WHERE id = r.id;
  -- Si cambió la posición, las pruebas que ya no le tocan se borran (no aplican).
  IF v_pos IS NOT NULL THEN
    DELETE FROM public.bateria_mediciones me
     USING public.bateria_pruebas pr
     WHERE me.resultado_id = r.id AND pr.bateria_id = j.bateria_id AND pr.clave = me.prueba_clave
       AND pr.aplica_a IS NOT NULL AND NOT (v_pos = ANY (pr.aplica_a));
  END IF;
  RETURN public.bateria_calcular_resultado(r.id);
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_completar_datos(uuid, text, uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_completar_datos(uuid, text, uuid, jsonb, uuid) TO authenticated;

-- 7.4 Observación general del resultado (borrador).
CREATE OR REPLACE FUNCTION public.bateria_guardar_observacion(p_resultado_id uuid, p_texto text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r public.bateria_resultados;
BEGIN
  SELECT * INTO r FROM public.bateria_resultados WHERE id = p_resultado_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'resultado_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(r.school_id, r.team_id, r.subject_type, r.subject_id, 'captura');
  IF r.estado <> 'borrador' THEN
    RAISE EXCEPTION 'resultado_cerrado' USING ERRCODE = '22023';
  END IF;
  IF p_texto IS NOT NULL AND char_length(p_texto) > 1000 THEN
    RAISE EXCEPTION 'observacion_muy_larga' USING ERRCODE = '22023';
  END IF;
  UPDATE public.bateria_resultados
     SET observacion_general = nullif(btrim(p_texto), ''), version = version + 1, updated_at = now()
   WHERE id = r.id;
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_guardar_observacion(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_guardar_observacion(uuid, text) TO authenticated;

-- 7.5 Cerrar (entrenador del grupo, metodólogo o admin: R6) y reabrir (metodólogo o admin).
CREATE OR REPLACE FUNCTION public.bateria_cerrar_resultado(p_resultado_id uuid, p_version integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r public.bateria_resultados;
BEGIN
  SELECT * INTO r FROM public.bateria_resultados WHERE id = p_resultado_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'resultado_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(r.school_id, r.team_id, r.subject_type, r.subject_id, 'captura');
  IF r.estado = 'cerrado' THEN
    RETURN jsonb_build_object('resultado_id', r.id, 'estado', r.estado, 'version', r.version);  -- idempotente
  END IF;
  IF r.estado <> 'borrador' THEN
    RAISE EXCEPTION 'resultado_anulado' USING ERRCODE = '22023';
  END IF;
  IF p_version IS DISTINCT FROM r.version THEN
    RAISE EXCEPTION 'version_conflict' USING ERRCODE = '40001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bateria_mediciones m WHERE m.resultado_id = r.id AND m.valor IS NOT NULL) THEN
    RAISE EXCEPTION 'sin_mediciones' USING ERRCODE = '22023';
  END IF;
  UPDATE public.bateria_resultados
     SET estado = 'cerrado', cerrado_por = auth.uid(), cerrado_en = now(), version = version + 1, updated_at = now(),
         historial = historial || jsonb_build_object('accion', 'cerrar', 'por', auth.uid(), 'en', now())
   WHERE id = r.id
  RETURNING * INTO r;
  RETURN jsonb_build_object('resultado_id', r.id, 'estado', r.estado, 'version', r.version);
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_cerrar_resultado(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_cerrar_resultado(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.bateria_reabrir_resultado(p_resultado_id uuid, p_motivo text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r public.bateria_resultados;
BEGIN
  SELECT * INTO r FROM public.bateria_resultados WHERE id = p_resultado_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'resultado_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(r.school_id, NULL, NULL, NULL, 'gestion');
  IF char_length(btrim(coalesce(p_motivo, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'motivo_requerido' USING ERRCODE = '22023';
  END IF;
  IF r.estado <> 'cerrado' THEN
    RAISE EXCEPTION 'resultado_no_cerrado' USING ERRCODE = '22023';
  END IF;
  UPDATE public.bateria_resultados
     SET estado = 'borrador', cerrado_por = NULL, cerrado_en = NULL, version = version + 1, updated_at = now(),
         historial = historial || jsonb_build_object('accion', 'reabrir', 'por', auth.uid(), 'en', now(), 'motivo', btrim(p_motivo))
   WHERE id = r.id
  RETURNING * INTO r;
  RETURN jsonb_build_object('resultado_id', r.id, 'estado', r.estado, 'version', r.version);
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_reabrir_resultado(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_reabrir_resultado(uuid, text) TO authenticated;

-- 7.6 Jornadas (metodólogo o admin).
CREATE OR REPLACE FUNCTION public.bateria_abrir_jornada(p_payload jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_school uuid := nullif(p_payload->>'school_id', '')::uuid;
  d        public.bateria_definiciones;
  v_teams  uuid[];
  v_id     uuid;
BEGIN
  PERFORM public._bateria_alcance(v_school, NULL, NULL, NULL, 'gestion');
  SELECT * INTO d FROM public.bateria_definiciones
   WHERE id = nullif(p_payload->>'bateria_id', '')::uuid AND school_id = v_school AND estado = 'activa';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'bateria_no_activa' USING ERRCODE = '22023';
  END IF;
  IF p_payload ? 'team_ids' AND jsonb_typeof(p_payload->'team_ids') = 'array' THEN
    SELECT array_agg(x::uuid) INTO v_teams FROM jsonb_array_elements_text(p_payload->'team_ids') x;
    IF EXISTS (SELECT 1 FROM unnest(v_teams) t
                WHERE NOT EXISTS (SELECT 1 FROM public.teams tt WHERE tt.id = t AND tt.school_id = v_school)) THEN
      RAISE EXCEPTION 'equipo_de_otra_escuela' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF nullif(p_payload->>'bot_oferta_id', '') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.bot_ofertas o WHERE o.id = (p_payload->>'bot_oferta_id')::uuid AND o.school_id = v_school) THEN
    RAISE EXCEPTION 'oferta_de_otra_escuela' USING ERRCODE = '42501';
  END IF;
  IF nullif(p_payload->>'branch_id', '') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.school_branches b WHERE b.id = (p_payload->>'branch_id')::uuid AND b.school_id = v_school) THEN
    RAISE EXCEPTION 'sede_de_otra_escuela' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.bateria_jornadas
    (school_id, bateria_id, version, tipo, nombre, temporada, fecha_inicio, fecha_fin,
     bot_oferta_id, branch_id, team_ids, created_by)
  VALUES
    (v_school, d.id, d.version, p_payload->>'tipo', btrim(p_payload->>'nombre'),
     (p_payload->>'temporada')::smallint, (p_payload->>'fecha_inicio')::date, nullif(p_payload->>'fecha_fin', '')::date,
     nullif(p_payload->>'bot_oferta_id', '')::uuid, nullif(p_payload->>'branch_id', '')::uuid, v_teams, auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_abrir_jornada(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_abrir_jornada(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.bateria_cerrar_jornada(p_jornada_id uuid, p_cerrar boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_school uuid := (SELECT j.school_id FROM public.bateria_jornadas j WHERE j.id = p_jornada_id);
BEGIN
  IF v_school IS NULL THEN
    RAISE EXCEPTION 'jornada_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(v_school, NULL, NULL, NULL, 'gestion');
  UPDATE public.bateria_jornadas
     SET estado = CASE WHEN p_cerrar THEN 'cerrada' ELSE 'abierta' END, updated_at = now()
   WHERE id = p_jornada_id;
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_cerrar_jornada(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_cerrar_jornada(uuid, boolean) TO authenticated;

-- 7.7 Aspirantes.
CREATE OR REPLACE FUNCTION public.bateria_registrar_aspirante(p_jornada_id uuid, p_datos jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  j       public.bateria_jornadas;
  v_sport text;
  v_tel   text := nullif(regexp_replace(coalesce(p_datos->>'telefono', ''), '[^0-9+]', '', 'g'), '');
  v_nom   text := btrim(coalesce(p_datos->>'nombre', ''));
  v_nac   date := nullif(p_datos->>'fecha_nacimiento', '')::date;
  v_sexo  text;
  v_pos   text := nullif(p_datos->>'posicion_key', '');
  v_id    uuid;
  v_dups  jsonb;
BEGIN
  SELECT * INTO j FROM public.bateria_jornadas WHERE id = p_jornada_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'jornada_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(j.school_id, NULL, NULL, NULL, 'captura');
  IF j.estado <> 'abierta' THEN
    RAISE EXCEPTION 'jornada_cerrada' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_nom) < 2 THEN
    RAISE EXCEPTION 'nombre_requerido' USING ERRCODE = '22023';
  END IF;
  IF p_datos ? 'sexo' AND nullif(p_datos->>'sexo', '') IS NOT NULL THEN
    v_sexo := public._bateria_norm_sexo(p_datos->>'sexo');
    IF v_sexo IS NULL THEN
      RAISE EXCEPTION 'sexo_invalido' USING ERRCODE = '22023';
    END IF;
  END IF;
  v_sport := (SELECT d.sport_key FROM public.bateria_definiciones d WHERE d.id = j.bateria_id);
  IF v_pos IS NOT NULL AND NOT public._ficha_jugador_posicion_existe(j.school_id, v_sport, v_pos) THEN
    RAISE EXCEPTION 'posicion_desconocida: %', v_pos USING ERRCODE = '22023';
  END IF;

  -- Posibles duplicados (no bloquean: se avisan).
  SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) INTO v_dups FROM (
    SELECT jsonb_build_object('tipo', 'aspirante', 'id', a.id, 'nombre', a.nombre) AS x
      FROM public.bateria_aspirantes a
     WHERE a.school_id = j.school_id
       AND ((v_tel IS NOT NULL AND a.telefono = v_tel)
            OR (public._bateria_norm_nombre((a.nombre)) = public._bateria_norm_nombre((v_nom)) AND a.fecha_nacimiento IS NOT DISTINCT FROM v_nac))
    UNION ALL
    SELECT jsonb_build_object('tipo', 'unregistered', 'id', u.id, 'nombre', u.full_name)
      FROM public.unregistered_athletes u
     WHERE u.school_id = j.school_id AND u.is_active
       AND ((v_tel IS NOT NULL AND regexp_replace(coalesce(u.phone, ''), '[^0-9+]', '', 'g') = v_tel)
            OR (public._bateria_norm_nombre((u.full_name)) = public._bateria_norm_nombre((v_nom)) AND u.date_of_birth IS NOT DISTINCT FROM v_nac))
    LIMIT 5) s;

  INSERT INTO public.bateria_aspirantes
    (school_id, jornada_id, nombre, fecha_nacimiento, sexo, telefono, documento, posicion_key, payment_id, created_by)
  VALUES
    (j.school_id, j.id, v_nom, v_nac, v_sexo, v_tel, nullif(btrim(p_datos->>'documento'), ''), v_pos,
     nullif(p_datos->>'payment_id', '')::uuid, auth.uid())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'posibles_duplicados', v_dups);
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_registrar_aspirante(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_registrar_aspirante(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.bateria_decidir_aspirante(
  p_aspirante_id uuid, p_decision text, p_categoria text DEFAULT NULL, p_team_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  a public.bateria_aspirantes;
BEGIN
  SELECT * INTO a FROM public.bateria_aspirantes WHERE id = p_aspirante_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'aspirante_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(a.school_id, p_team_id, NULL, NULL, 'gestion');
  IF p_decision IS NULL OR p_decision <> ALL (ARRAY['pendiente','admitido','no_admitido','lista_espera']) THEN
    RAISE EXCEPTION 'decision_invalida' USING ERRCODE = '22023';
  END IF;
  IF a.convertido_a IS NOT NULL AND p_decision <> 'admitido' THEN
    RAISE EXCEPTION 'aspirante_ya_admitido' USING ERRCODE = '22023';
  END IF;
  UPDATE public.bateria_aspirantes
     SET decision = p_decision, categoria_asignada = nullif(btrim(p_categoria), ''), team_sugerido_id = p_team_id,
         decidido_por = auth.uid(), decidido_en = now(), updated_at = now()
   WHERE id = a.id;
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_decidir_aspirante(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_decidir_aspirante(uuid, text, text, uuid) TO authenticated;

-- Admitir: crea (o adopta) el deportista sin cuenta y le pasa los resultados.
-- Idempotente. La invitación a la familia y la inscripción (con su cobro) van
-- por los flujos de siempre (F3): aquí NO se crea ningún cobro.
CREATE OR REPLACE FUNCTION public.bateria_admitir_aspirante(p_aspirante_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  a       public.bateria_aspirantes;
  v_uid   uuid;
  v_nuevo boolean := false;
  v_branch uuid;
BEGIN
  SELECT * INTO a FROM public.bateria_aspirantes WHERE id = p_aspirante_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'aspirante_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(a.school_id, NULL, NULL, NULL, 'gestion');
  IF a.convertido_a IS NOT NULL THEN
    RETURN a.convertido_a || jsonb_build_object('ya_estaba', true);
  END IF;
  IF a.decision <> 'admitido' THEN
    RAISE EXCEPTION 'aspirante_no_admitido' USING ERRCODE = '22023';
  END IF;

  -- Adoptar si ya existe (documento, o teléfono + nombre): nunca dos identidades.
  SELECT u.id INTO v_uid FROM public.unregistered_athletes u
   WHERE u.school_id = a.school_id AND u.is_active
     AND (   (a.documento IS NOT NULL AND u.doc_number = a.documento)
          OR (a.telefono IS NOT NULL
              AND regexp_replace(coalesce(u.phone, ''), '[^0-9+]', '', 'g') = a.telefono
              AND public._bateria_norm_nombre((u.full_name)) = public._bateria_norm_nombre((a.nombre))))
   ORDER BY u.created_at
   LIMIT 1;

  IF v_uid IS NULL THEN
    v_branch := (SELECT j.branch_id FROM public.bateria_jornadas j WHERE j.id = a.jornada_id);
    INSERT INTO public.unregistered_athletes
      (school_id, full_name, date_of_birth, gender, phone, doc_number, branch_id)
    VALUES
      (a.school_id, a.nombre, a.fecha_nacimiento,
       CASE a.sexo WHEN 'M' THEN 'male' WHEN 'F' THEN 'female' END,
       a.telefono, a.documento, v_branch)
    RETURNING id INTO v_uid;
    v_nuevo := true;
  END IF;

  -- Los resultados pasan al deportista (si ya tenía uno en esa jornada, se queda el suyo).
  UPDATE public.bateria_resultados r
     SET subject_type = 'unregistered', subject_id = v_uid, version = version + 1, updated_at = now(),
         historial = historial || jsonb_build_object('accion', 'admitido', 'por', auth.uid(), 'en', now(), 'aspirante', a.id)
   WHERE r.subject_type = 'aspirante' AND r.subject_id = a.id
     AND NOT EXISTS (SELECT 1 FROM public.bateria_resultados x
                      WHERE x.jornada_id = r.jornada_id AND x.subject_type = 'unregistered'
                        AND x.subject_id = v_uid AND x.estado <> 'anulado');

  IF a.posicion_key IS NOT NULL THEN
    INSERT INTO public.ficha_jugador_perfiles (school_id, subject_type, subject_id, sport_key, position_key, updated_by)
    SELECT a.school_id, 'unregistered', v_uid, d.sport_key, a.posicion_key, auth.uid()
      FROM public.bateria_jornadas j JOIN public.bateria_definiciones d ON d.id = j.bateria_id
     WHERE j.id = a.jornada_id
    ON CONFLICT (school_id, subject_type, subject_id) DO NOTHING;
  END IF;

  UPDATE public.bateria_aspirantes
     SET convertido_a = jsonb_build_object('subject_type', 'unregistered', 'subject_id', v_uid, 'nuevo', v_nuevo),
         updated_at = now()
   WHERE id = a.id;
  RETURN jsonb_build_object('subject_type', 'unregistered', 'subject_id', v_uid, 'nuevo', v_nuevo);
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_admitir_aspirante(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_admitir_aspirante(uuid) TO authenticated;

-- 7.8 Metodólogo: lo prende o apaga SOLO un admin de ESA escuela.
CREATE OR REPLACE FUNCTION public.bateria_set_metodologo(p_staff_id uuid, p_valor boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_school uuid := (SELECT s.school_id FROM public.school_staff s WHERE s.id = p_staff_id);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  IF v_school IS NULL THEN
    RAISE EXCEPTION 'staff_no_existe' USING ERRCODE = '22023';
  END IF;
  IF NOT (v_school = ANY (public.user_admin_school_ids())) THEN
    RAISE EXCEPTION 'solo_admin' USING ERRCODE = '42501';
  END IF;
  UPDATE public.school_staff SET es_metodologo = COALESCE(p_valor, false), updated_at = now() WHERE id = p_staff_id;
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_set_metodologo(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_set_metodologo(uuid, boolean) TO authenticated;

-- 7.9 Ajustes de la batería (cortes, fórmula del físico, visibilidad). No
-- recalcula los resultados cerrados (quedan como se cerraron).
CREATE OR REPLACE FUNCTION public.bateria_guardar_ajustes(p_bateria_id uuid, p_datos jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  d public.bateria_definiciones;
BEGIN
  SELECT * INTO d FROM public.bateria_definiciones WHERE id = p_bateria_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'bateria_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(d.school_id, NULL, NULL, NULL, 'gestion');
  UPDATE public.bateria_definiciones
     SET corte_alto      = COALESCE((p_datos->>'corte_alto')::numeric, corte_alto),
         corte_bajo      = COALESCE((p_datos->>'corte_bajo')::numeric, corte_bajo),
         formula_fisico  = COALESCE(p_datos->>'formula_fisico', formula_fisico),
         visible_familia = COALESCE((p_datos->>'visible_familia')::boolean, visible_familia),
         updated_by      = auth.uid(),
         updated_at      = now()
   WHERE id = d.id;
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_guardar_ajustes(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_guardar_ajustes(uuid, jsonb) TO authenticated;

-- 7.10 Baremo y categorías (reemplazo completo, en una transacción). Admin.
CREATE OR REPLACE FUNCTION public.bateria_cargar_baremo(p_bateria_id uuid, p_filas jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  d   public.bateria_definiciones;
  v_n integer;
BEGIN
  SELECT * INTO d FROM public.bateria_definiciones WHERE id = p_bateria_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'bateria_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(d.school_id, NULL, NULL, NULL, 'admin');
  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' OR jsonb_array_length(p_filas) > 2000 THEN
    RAISE EXCEPTION 'filas_invalidas' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_filas) f
              WHERE public._bateria_norm_sexo(f->>'sexo') IS NULL
                 OR NOT EXISTS (SELECT 1 FROM public.bateria_pruebas p
                                 WHERE p.bateria_id = d.id AND p.clave = f->>'prueba_clave')) THEN
    RAISE EXCEPTION 'baremo_prueba_o_sexo_invalido' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1
               FROM jsonb_array_elements(p_filas) WITH ORDINALITY a(f, i)
               JOIN jsonb_array_elements(p_filas) WITH ORDINALITY b(f, i)
                 ON a.i < b.i
                AND a.f->>'prueba_clave' = b.f->>'prueba_clave'
                AND public._bateria_norm_sexo(a.f->>'sexo') = public._bateria_norm_sexo(b.f->>'sexo')
                AND (a.f->>'edad_min')::int <= (b.f->>'edad_max')::int
                AND (b.f->>'edad_min')::int <= (a.f->>'edad_max')::int) THEN
    RAISE EXCEPTION 'baremo_edades_solapadas' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.bateria_baremos WHERE bateria_id = d.id;
  INSERT INTO public.bateria_baremos
    (bateria_id, prueba_clave, sexo, edad_min, edad_max, medio_min, medio_max, fuente, ajustado_por_sportmaps, nota)
  SELECT d.id, f->>'prueba_clave', public._bateria_norm_sexo(f->>'sexo'),
         (f->>'edad_min')::smallint, (f->>'edad_max')::smallint,
         (f->>'medio_min')::numeric, (f->>'medio_max')::numeric,
         f->>'fuente', COALESCE((f->>'ajustado_por_sportmaps')::boolean, false), nullif(f->>'nota', '')
    FROM jsonb_array_elements(p_filas) f;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_cargar_baremo(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_cargar_baremo(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.bateria_cargar_categorias(p_school_id uuid, p_sport text, p_temporada integer, p_filas jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_n integer;
BEGIN
  PERFORM public._bateria_alcance(p_school_id, NULL, NULL, NULL, 'admin');
  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' OR jsonb_array_length(p_filas) > 30 THEN
    RAISE EXCEPTION 'filas_invalidas' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
       SELECT 1 FROM jsonb_array_elements(p_filas) WITH ORDINALITY a(f, i)
       JOIN jsonb_array_elements(p_filas) WITH ORDINALITY b(f, i) ON a.i < b.i
      WHERE COALESCE((a.f->>'anio_desde')::int, -1) <= COALESCE((b.f->>'anio_hasta')::int, 9999)
        AND COALESCE((b.f->>'anio_desde')::int, -1) <= COALESCE((a.f->>'anio_hasta')::int, 9999)) THEN
    RAISE EXCEPTION 'categorias_solapadas' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.categorias_temporada
   WHERE school_id = p_school_id AND sport_key = p_sport AND temporada = p_temporada;
  INSERT INTO public.categorias_temporada (school_id, sport_key, temporada, nombre, anio_desde, anio_hasta, orden, fuente)
  SELECT p_school_id, p_sport, p_temporada, btrim(f->>'nombre'),
         nullif(f->>'anio_desde', '')::smallint, nullif(f->>'anio_hasta', '')::smallint, i::smallint, nullif(f->>'fuente', '')
    FROM jsonb_array_elements(p_filas) WITH ORDINALITY t(f, i);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_cargar_categorias(uuid, text, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_cargar_categorias(uuid, text, integer, jsonb) TO authenticated;

-- 7.11 Nivel de acceso (lo usa el BFF antes de leer con service_role).
CREATE OR REPLACE FUNCTION public.bateria_puede_ver(p_subject_type text, p_subject_id uuid, p_school_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE
           WHEN auth.uid() IS NULL THEN 'ninguno'
           WHEN p_school_id = ANY (public.user_admin_school_ids()) THEN 'admin'
           WHEN p_school_id = ANY (public.user_metodologo_school_ids()) THEN 'metodologo'
           WHEN p_subject_type = 'aspirante' AND p_school_id = ANY (public.user_staff_school_ids()) THEN 'coach'
           WHEN p_subject_type <> 'aspirante' AND public.ficha_jugador_coach_ve(p_school_id, p_subject_type, p_subject_id) THEN 'coach'
           WHEN p_subject_type <> 'aspirante' AND public.ficha_jugador_familia_ve(p_school_id, p_subject_type, p_subject_id) THEN 'familia'
           ELSE 'ninguno'
         END;
$$;
REVOKE ALL ON FUNCTION public.bateria_puede_ver(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_puede_ver(text, uuid, uuid) TO authenticated, service_role;

-- =============================================================================
-- 8. RLS — solo SELECT; nadie escribe directo
-- =============================================================================
ALTER TABLE public.categorias_temporada  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bateria_definiciones  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bateria_pruebas       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bateria_baremos       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bateria_jornadas      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bateria_aspirantes    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bateria_resultados    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bateria_mediciones    ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS categorias_temporada_select ON public.categorias_temporada;
CREATE POLICY categorias_temporada_select ON public.categorias_temporada
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

DROP POLICY IF EXISTS bateria_definiciones_select ON public.bateria_definiciones;
CREATE POLICY bateria_definiciones_select ON public.bateria_definiciones
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

DROP POLICY IF EXISTS bateria_pruebas_select ON public.bateria_pruebas;
CREATE POLICY bateria_pruebas_select ON public.bateria_pruebas
  FOR SELECT TO authenticated
  USING (bateria_id IN (SELECT d.id FROM public.bateria_definiciones d
                         WHERE d.school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[])));

DROP POLICY IF EXISTS bateria_baremos_select ON public.bateria_baremos;
CREATE POLICY bateria_baremos_select ON public.bateria_baremos
  FOR SELECT TO authenticated
  USING (bateria_id IN (SELECT d.id FROM public.bateria_definiciones d
                         WHERE d.school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[])));

DROP POLICY IF EXISTS bateria_jornadas_select ON public.bateria_jornadas;
CREATE POLICY bateria_jornadas_select ON public.bateria_jornadas
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

DROP POLICY IF EXISTS bateria_aspirantes_select ON public.bateria_aspirantes;
CREATE POLICY bateria_aspirantes_select ON public.bateria_aspirantes
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

DROP POLICY IF EXISTS bateria_resultados_select ON public.bateria_resultados;
CREATE POLICY bateria_resultados_select ON public.bateria_resultados
  FOR SELECT TO authenticated
  USING (
       school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])
    OR school_id = ANY ((SELECT public.user_metodologo_school_ids())::uuid[])
    OR (subject_type = 'aspirante' AND school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]))
    OR (subject_type <> 'aspirante' AND public.ficha_jugador_coach_ve(school_id, subject_type, subject_id))
    OR (estado = 'cerrado' AND public.bateria_familia_ve(jornada_id, school_id, subject_type, subject_id))
  );

DROP POLICY IF EXISTS bateria_mediciones_select ON public.bateria_mediciones;
CREATE POLICY bateria_mediciones_select ON public.bateria_mediciones
  FOR SELECT TO authenticated
  USING (public.bateria_resultado_visible(resultado_id));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'categorias_temporada','bateria_definiciones','bateria_pruebas','bateria_baremos',
    'bateria_jornadas','bateria_aspirantes','bateria_resultados','bateria_mediciones']
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- =============================================================================
-- 9. Siembra
-- =============================================================================

-- 9.1 Posiciones de voleibol: plantilla SportMaps (los atributos 0–100 de la
-- ficha siguen SIN sembrar) y nombres de Monster (spec §4.3).
INSERT INTO public.ficha_jugador_posiciones (school_id, sport_key, position_key, sigla, nombre, zona_key, zona_texto, lineup_code, orden)
VALUES
  (NULL, 'voleibol', 'armador',  'ARM', 'Armador', NULL, 'Zona 2–3', NULL, 1),
  (NULL, 'voleibol', 'punta',    'PUN', 'Punta',   NULL, 'Zona 4',   NULL, 2),
  (NULL, 'voleibol', 'central',  'CEN', 'Central', NULL, 'Zona 3',   NULL, 3),
  (NULL, 'voleibol', 'opuesto',  'OPU', 'Opuesto', NULL, 'Zona 2',   NULL, 4),
  (NULL, 'voleibol', 'libero',   'LIB', 'Líbero',  NULL, 'Zaguero',  NULL, 5)
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  v_school   CONSTANT uuid := 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
  v_jeffrey  CONSTANT uuid := 'a505a8ce-3770-44a0-8961-2478580717bc';
  v_bat      uuid;
  v_n        integer;
  v_todos    CONSTANT text[] := ARRAY['armador','punta','central','opuesto','libero'];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.schools WHERE id = v_school) THEN
    RAISE NOTICE 'Monster no existe en esta base: se omite su siembra';
    RETURN;
  END IF;

  -- Nombres de Monster (override del club).
  INSERT INTO public.ficha_jugador_posiciones (school_id, sport_key, position_key, sigla, nombre, zona_key, zona_texto, lineup_code, orden)
  VALUES
    (v_school, 'voleibol', 'armador', 'PAS', 'Pasador',  NULL, 'Zona 2–3', NULL, 1),
    (v_school, 'voleibol', 'punta',   'AUX', 'Auxiliar', NULL, 'Zona 4',   NULL, 2),
    (v_school, 'voleibol', 'central', 'CEN', 'Central',  NULL, 'Zona 3',   NULL, 3),
    (v_school, 'voleibol', 'opuesto', 'OPU', 'Opuesto',  NULL, 'Zona 2',   NULL, 4),
    (v_school, 'voleibol', 'libero',  'LIB', 'Líbero',   NULL, 'Zaguero',  NULL, 5)
  ON CONFLICT DO NOTHING;

  -- Re-ejecutable: si ya hay batería activa de voleibol, no se duplica nada.
  IF EXISTS (SELECT 1 FROM public.bateria_definiciones WHERE school_id = v_school AND sport_key = 'voleibol') THEN
    RAISE NOTICE 'Monster ya tiene batería: se omite';
    RETURN;
  END IF;

  INSERT INTO public.bateria_definiciones
    (school_id, nombre, sport_key, version, estado, corte_alto, corte_bajo, formula_fisico, visible_familia, ajustes_sportmaps)
  VALUES
    (v_school, 'Evaluación técnica y física', 'voleibol', 1, 'activa', 0.75, 0.50, 'con_nivel', true,
     jsonb_build_array(
       jsonb_build_object('clave','R1','texto','% físico = puntos ÷ (3 × pruebas con nivel), como el Excel; el manual decía ÷ 15.','fuente','Excel vigente, hoja Físicas'),
       jsonb_build_object('clave','R2','texto','Sentadillas de 17 a 29 años: MEDIO H 41–57, M 39–55 (el club tenía 37–41, que no empalmaba con 14–16).','fuente','Strassmann et al., 2013, Int J Public Health 58(6):949–953'),
       jsonb_build_object('clave','R3','texto','Flexiones: nivel orientativo; la referencia marca ritmo y aquí es 1 minuto libre.','fuente','FITNESSGRAM (Cooper Institute)'),
       jsonb_build_object('clave','R4','texto','Nacidos después de U13: categoría «Minivoleibol».','fuente','FIVB, minivoleibol'),
       jsonb_build_object('clave','R6','texto','Cada entrenador cierra los resultados de sus grupos; el metodólogo reabre.','fuente','SportMaps 2026-12-03')))
  RETURNING id INTO v_bat;

  INSERT INTO public.bateria_pruebas
    (bateria_id, clave, nombre, grupo, calculo, campos, reglas, total, unidad, aplica_a, por_posicion, instructivo, orden)
  VALUES
    (v_bat, 'saque', 'Saque con dirección', 'tecnica', 'aciertos',
     '[{"clave":"z1","etiqueta":"Zona 1","max":5},{"clave":"z6","etiqueta":"Zona 6","max":5},{"clave":"z5","etiqueta":"Zona 5","max":5},{"clave":"adelante","etiqueta":"Adelante 2-3-4","max":5}]',
     '{}', 20, '%', NULL, '{}',
     'Cancha de enfrente: atrás en zonas 1 (derecha), 6 (centro) y 5 (izquierda); toda la parte de adelante es una zona. Saca 5 a zona 1, 5 a zona 6, 5 a zona 5 y 5 adelante. Anote solo los buenos de cada zona (0 a 5).', 1),
    (v_bat, 'recepcion', 'Recepción', 'tecnica', 'calidad_ponderada',
     '[{"clave":"dp","etiqueta":"Doble positiva (DP)","max":20,"peso":1},{"clave":"p","etiqueta":"Positiva (P)","max":20,"peso":0.5},{"clave":"e","etiqueta":"Exclamativa (E)","max":20,"peso":0.5}]',
     '{}', 20, '%', NULL, '{}',
     'Le sacan 20 balones. DP: cuadro de 4 m × 1,5 m pegado a la red en el centro. P: 7 m × 2,5 m alrededor. E: el resto de los primeros 3 m y de 3 a 5 m. N (negativa) sale sola. DP = 1 · P = 0,5 · E = 0,5.', 2),
    (v_bat, 'armado', 'Armado', 'tecnica', 'aciertos',
     '[{"clave":"z4","etiqueta":"Zona 4","max":7},{"clave":"z3","etiqueta":"Zona 3","max":6},{"clave":"z2","etiqueta":"Zona 2","max":7}]',
     '{}', 20, '%', ARRAY['armador'], '{}',
     'Solo pasadores. Blancos de 1,5 m × 1,5 m en zonas 4, 3 y 2, a 1 m de la red. Arma 7 a zona 4, 6 a zona 3 y 7 a zona 2. Anote los que caen en el blanco.', 3),
    (v_bat, 'levantada', 'Levantada', 'tecnica', 'calidad_ponderada',
     '[{"clave":"dentro_z5","etiqueta":"Desde zona 5 · dentro","max":7,"peso":1,"grupo":"z5"},{"clave":"cerca_z5","etiqueta":"Desde zona 5 · cerca","max":7,"peso":0.5,"grupo":"z5"},{"clave":"dentro_z6","etiqueta":"Desde zona 6 · dentro","max":6,"peso":1,"grupo":"z6"},{"clave":"cerca_z6","etiqueta":"Desde zona 6 · cerca","max":6,"peso":0.5,"grupo":"z6"},{"clave":"dentro_z1","etiqueta":"Desde zona 1 · dentro","max":7,"peso":1,"grupo":"z1"},{"clave":"cerca_z1","etiqueta":"Desde zona 1 · cerca","max":7,"peso":0.5,"grupo":"z1"}]',
     '{"grupos":{"z5":7,"z6":6,"z1":7}}', 20, '%', ARRAY['punta','central','opuesto','libero'], '{}',
     'Todos menos pasadores. El jugador se lanza el balón y levanta a zona 4 o 2 (cuadro de 1 m desde 0,5 a 2 m de la red). 7 desde zona 5, 6 desde zona 6 y 7 desde zona 1. Dentro = 1 · Cerca = 0,5 · Lejos = 0.', 4),
    (v_bat, 'ataque', 'Ataque', 'tecnica', 'aciertos',
     '[{"clave":"si","etiqueta":"Remates en la zona SÍ","max":20}]',
     '{}', 20, '%', ARRAY['armador','punta','central','opuesto'],
     '{"armador":"Ataca desde zona 2","punta":"Ataca desde zona 4","central":"Ataca desde zona 3","opuesto":"Ataca desde zona 2"}',
     '20 balones desde la zona de su posición. Desde 4 o 2: SÍ en la paralela (franja de 1,5 m) y bajo la diagonal larga; NO en el centro. Desde 3: SÍ a los lados; el centro en V es NO. Anote cuántos cayeron en el SÍ.', 5),
    (v_bat, 'defensa', 'Defensa', 'tecnica', 'calidad_ponderada',
     '[{"clave":"positiva","etiqueta":"Positiva","max":20,"peso":1},{"clave":"exclamativa","etiqueta":"Exclamativa","max":20,"peso":0.5}]',
     '{}', 20, '%', NULL,
     '{"armador":"Defiende en zona 1","punta":"Defiende en zona 6","central":"Defiende en zona 5","opuesto":"Defiende en zona 1","libero":"Defiende en zona 5"}',
     'Dos entrenadores en cajón (zonas 4 y 2) atacan 10 balones cada uno, siempre los mismos. Positiva (1): semicírculo de ~4,5 m pegado a la red. Exclamativa (0,5): el arco hasta ~6,5 m. La negativa sale sola.', 6),
    (v_bat, 'abdominales', 'Abdominales (1 min)', 'fisica', 'repeticiones',
     '[{"clave":"valor","etiqueta":"Repeticiones","max":150}]', '{}', NULL, 'rep', NULL, '{}',
     'Boca arriba, rodillas dobladas, pies sujetos, brazos al frente. Sube hasta que las manos pasen las rodillas. Cuente las buenas en 1 minuto.', 7),
    (v_bat, 'flexiones', 'Flexiones de brazos (1 min)', 'fisica', 'repeticiones',
     '[{"clave":"valor","etiqueta":"Repeticiones","max":150}]', '{}', NULL, 'rep', NULL, '{}',
     'Cuerpo recto como una tabla; baja hasta el codo en ángulo recto. Cuente las buenas en 1 minuto. Si apoya rodillas, anótelo en la observación.', 8),
    (v_bat, 'lumbares', 'Lumbares (1 min)', 'fisica', 'repeticiones',
     '[{"clave":"valor","etiqueta":"Repeticiones","max":150}]', '{}', NULL, 'rep', NULL, '{}',
     'Boca abajo en banco con el borde en la cadera, piernas sujetas, manos detrás de la cabeza. Sube hasta quedar recto y baja a ~45°. Si no queda recto, no cuenta.', 9),
    (v_bat, 'sentadillas', 'Sentadillas (1 min)', 'fisica', 'repeticiones',
     '[{"clave":"valor","etiqueta":"Repeticiones","max":150}]', '{}', NULL, 'rep', NULL, '{}',
     'Silla sin brazos contra la pared (rodilla en ángulo recto al sentarse), manos en la cintura. Se sienta tocando la silla y se para estirando todo el cuerpo.', 10),
    (v_bat, 'flexibilidad', 'Flexibilidad', 'fisica', 'mejor_intento',
     '[{"clave":"intento_1","etiqueta":"Intento 1 (cm)","min":-50,"max":60},{"clave":"intento_2","etiqueta":"Intento 2 (cm)","min":-50,"max":60}]',
     '{}', NULL, 'cm', NULL, '{}',
     'Sentado, piernas estiradas, plantas contra el cajón. La punta de los pies es 0: antes es negativo (−5), después positivo (+8). Sin rebotes, rodillas estiradas, sostiene 2 segundos. Cuenta el mejor de dos.', 11),
    (v_bat, 'estatura', 'Estatura', 'medida', 'medida',
     '[{"clave":"valor","etiqueta":"Estatura (cm)","min":60,"max":230}]', '{}', NULL, 'cm', NULL, '{}',
     'Descalzo, espalda y talones contra la pared, mirada al frente. Marque en lo más alto de la cabeza.', 12),
    (v_bat, 'alcance', 'Alcance', 'medida', 'medida',
     '[{"clave":"derecha","etiqueta":"Alcance derecha (cm)","min":80,"max":330},{"clave":"izquierda","etiqueta":"Alcance izquierda (cm)","min":80,"max":330}]',
     '{"ref":"estatura"}', NULL, 'cm', NULL, '{}',
     'De lado a la pared, pies planos. Estira el brazo lo más alto que pueda y se marca la punta de los dedos; luego el otro brazo. Cuenta el mejor. Alcance sobre la estatura = mejor alcance − estatura.', 13),
    (v_bat, 'salto_estatico', 'Salto estático', 'medida', 'diferencia',
     '[{"clave":"altura","etiqueta":"Altura que tocó (cm)","min":80,"max":420}]',
     '{"ref":"alcance"}', NULL, 'cm', NULL, '{}',
     'De lado a la pared, sin dar pasos, tiza en los dedos. Dobla las rodillas, salta y toca lo más alto con una mano. Cm saltados = altura − mejor alcance.', 14),
    (v_bat, 'salto_carrera', 'Salto con carrera', 'medida', 'diferencia',
     '[{"clave":"intento_1","etiqueta":"Intento 1 (cm)","min":80,"max":420},{"clave":"intento_2","etiqueta":"Intento 2 (cm)","min":80,"max":420}]',
     '{"ref":"alcance"}', NULL, 'cm', NULL, '{}',
     'Carrera de ataque (3 o 4 pasos), salta y toca lo más alto con la mano de ataque. Dos intentos: cuenta el mejor.', 15),
    (v_bat, 'salto_bloqueo', 'Salto de bloqueo', 'medida', 'diferencia',
     '[{"clave":"intento_1","etiqueta":"Intento 1 (cm)","min":80,"max":420},{"clave":"intento_2","etiqueta":"Intento 2 (cm)","min":80,"max":420}]',
     '{"ref":"alcance"}', NULL, 'cm', NULL, '{}',
     'De frente a la pared o a la red, sin carrera. Salta con las dos manos arriba como si bloqueara y toca con las dos. Dos intentos.', 16);

  -- Baremo: hoja Baremo del Excel vigente (filas 6–23), con R2 en sentadillas 17–29.
  INSERT INTO public.bateria_baremos
    (bateria_id, prueba_clave, sexo, edad_min, edad_max, medio_min, medio_max, fuente, ajustado_por_sportmaps, nota)
  SELECT v_bat, v.p, v.s, v.emin, v.emax, v.lo, v.hi, v.f, v.aj, v.nota
    FROM (VALUES
    ('flexiones','M',5,5,3,8,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',5,5,3,8,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('sentadillas','M',5,5,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('sentadillas','F',5,5,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('abdominales','M',6,6,18,27,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',6,6,17,26,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',6,6,3,8,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',6,6,3,8,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('sentadillas','M',6,6,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('sentadillas','F',6,6,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('flexibilidad','M',6,6,-8,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',6,6,-2,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',7,7,20,30,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',7,7,19,29,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',7,7,4,10,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',7,7,4,10,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('sentadillas','M',7,7,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('sentadillas','F',7,7,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('flexibilidad','M',7,7,-8,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',7,7,-2,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',8,8,23,33,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',8,8,20,31,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',8,8,5,13,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',8,8,5,13,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('sentadillas','M',8,8,41,77,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('sentadillas','F',8,8,38,77,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('flexibilidad','M',8,8,-9,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',8,8,-2,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',9,9,25,35,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',9,9,21,32,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',9,9,6,15,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',9,9,6,15,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('sentadillas','M',9,9,41,77,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('sentadillas','F',9,9,38,77,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('flexibilidad','M',9,9,-9,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',9,9,-2,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',10,10,26,36,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',10,10,22,33,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',10,10,7,20,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',10,10,7,15,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('sentadillas','M',10,10,41,77,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('sentadillas','F',10,10,38,77,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('flexibilidad','M',10,10,-10,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',10,10,-2,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',11,11,27,38,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',11,11,23,33,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',11,11,8,20,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',11,11,7,15,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',11,11,34,56,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',11,11,34,56,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',11,11,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('sentadillas','F',11,11,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('flexibilidad','M',11,11,-10,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',11,11,-2,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',12,12,29,39,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',12,12,23,34,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',12,12,10,20,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',12,12,7,15,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',12,12,34,56,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',12,12,34,56,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',12,12,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('sentadillas','F',12,12,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('flexibilidad','M',12,12,-10,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',12,12,-2,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',13,13,30,41,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',13,13,24,35,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',13,13,12,25,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',13,13,7,15,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',13,13,34,56,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',13,13,34,56,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',13,13,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('sentadillas','F',13,13,55,65,'Rango 55–65 del club (sit-to-stand 1 min, población general)',false,NULL),
    ('flexibilidad','M',13,13,-10,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',13,13,-2,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',14,14,32,43,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',14,14,24,35,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',14,14,14,30,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',14,14,7,15,'FITNESSGRAM, push-up 90° con ritmo (zona saludable). Orientativo: Monster hace 1 minuto libre',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',14,14,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',14,14,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',14,14,38,72,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('sentadillas','F',14,14,35,76,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('flexibilidad','M',14,14,-10,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',14,14,-3,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',15,15,34,46,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',15,15,24,35,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',15,15,18,28,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',15,15,12,24,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',15,15,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',15,15,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',15,15,38,72,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('sentadillas','F',15,15,35,76,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('flexibilidad','M',15,15,-10,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',15,15,-3,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',16,16,35,47,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',16,16,23,35,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',16,16,18,28,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',16,16,12,24,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',16,16,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',16,16,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',16,16,38,72,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('sentadillas','F',16,16,35,76,'Haile et al., 2021, rango de referencia 95 %',false,NULL),
    ('flexibilidad','M',16,16,-10,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',16,16,-3,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',17,17,36,48,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('abdominales','F',17,17,23,35,'PROESP-Br 2021, abdominales en 1 minuto (Fraco=BAJO; Razoável y Bom=MEDIO; Muito bom y Excelência=ALTO)',false,NULL),
    ('flexiones','M',17,17,18,28,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',17,17,12,24,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',17,17,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',17,17,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',17,17,41,57,'Strassmann et al., 2013, Int J Public Health 58(6):949–953, P25–P75 de 20–24 años (n = 6.926)',true,'R2: reemplaza el rango del club (37–41), que no empalmaba con el de 14–16 años'),
    ('sentadillas','F',17,17,39,55,'Strassmann et al., 2013, Int J Public Health 58(6):949–953, P25–P75 de 20–24 años (n = 6.926)',true,'R2: reemplaza el rango del club (37–41), que no empalmaba con el de 14–16 años'),
    ('flexibilidad','M',17,17,-10,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',17,17,-3,11,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',18,19,35,46,'Cooper Institute, sit-ups en 1 minuto',false,NULL),
    ('abdominales','F',18,19,28,42,'Cooper Institute, sit-ups en 1 minuto',false,NULL),
    ('flexiones','M',18,19,18,28,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',18,19,12,24,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',18,19,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',18,19,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',18,19,41,57,'Strassmann et al., 2013, Int J Public Health 58(6):949–953, P25–P75 de 20–24 años (n = 6.926)',true,'R2: reemplaza el rango del club (37–41), que no empalmaba con el de 14–16 años'),
    ('sentadillas','F',18,19,39,55,'Strassmann et al., 2013, Int J Public Health 58(6):949–953, P25–P75 de 20–24 años (n = 6.926)',true,'R2: reemplaza el rango del club (37–41), que no empalmaba con el de 14–16 años'),
    ('flexibilidad','M',18,19,-10,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',18,19,-3,12,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',20,21,35,46,'Cooper Institute, sit-ups en 1 minuto',false,NULL),
    ('abdominales','F',20,21,28,42,'Cooper Institute, sit-ups en 1 minuto',false,NULL),
    ('flexiones','M',20,21,17,28,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',20,21,10,20,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',20,21,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',20,21,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',20,21,41,57,'Strassmann et al., 2013, Int J Public Health 58(6):949–953, P25–P75 de 20–24 años (n = 6.926)',true,'R2: reemplaza el rango del club (37–41), que no empalmaba con el de 14–16 años'),
    ('sentadillas','F',20,21,39,55,'Strassmann et al., 2013, Int J Public Health 58(6):949–953, P25–P75 de 20–24 años (n = 6.926)',true,'R2: reemplaza el rango del club (37–41), que no empalmaba con el de 14–16 años'),
    ('flexibilidad','M',20,21,-10,7,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',20,21,-3,12,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',22,29,35,46,'Cooper Institute, sit-ups en 1 minuto',false,NULL),
    ('abdominales','F',22,29,28,42,'Cooper Institute, sit-ups en 1 minuto',false,NULL),
    ('flexiones','M',22,29,17,28,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',22,29,10,20,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',22,29,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',22,29,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',22,29,41,57,'Strassmann et al., 2013, Int J Public Health 58(6):949–953, P25–P75 de 20–24 años (n = 6.926)',true,'R2: reemplaza el rango del club (37–41), que no empalmaba con el de 14–16 años'),
    ('sentadillas','F',22,29,39,55,'Strassmann et al., 2013, Int J Public Health 58(6):949–953, P25–P75 de 20–24 años (n = 6.926)',true,'R2: reemplaza el rango del club (37–41), que no empalmaba con el de 14–16 años'),
    ('flexibilidad','M',22,29,-11,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',22,29,-3,12,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',30,39,31,42,'Cooper Institute, sit-ups en 1 minuto',false,NULL),
    ('abdominales','F',30,39,21,33,'Cooper Institute, sit-ups en 1 minuto',false,NULL),
    ('flexiones','M',30,39,12,21,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',30,39,8,19,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',30,39,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',30,39,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',30,39,40,45,'Tabla del club (Colombia Médica, 2025)',false,NULL),
    ('sentadillas','F',30,39,40,43,'Tabla del club (Colombia Médica, 2025)',false,NULL),
    ('flexibilidad','M',30,39,-11,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',30,39,-3,12,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('abdominales','M',40,99,26,37,'Cooper Institute, sit-ups en 1 minuto',false,NULL),
    ('abdominales','F',40,99,16,28,'Cooper Institute, sit-ups en 1 minuto',false,NULL),
    ('flexiones','M',40,99,10,16,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('flexiones','F',40,99,5,14,'CSEP, flexiones continuas. Orientativo: protocolo distinto al de 1 minuto',false,'R3: nivel orientativo (protocolo distinto)'),
    ('lumbares','M',40,99,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('lumbares','F',40,99,40,66,'Tabla del club (extensión de tronco en banco, 1 min); U13 estimado −15 %',false,NULL),
    ('sentadillas','M',40,99,39,41,'Tabla del club (Colombia Médica, 2025)',false,NULL),
    ('sentadillas','F',40,99,35,39,'Tabla del club (Colombia Médica, 2025)',false,NULL),
    ('flexibilidad','M',40,99,-11,6,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL),
    ('flexibilidad','F',40,99,-3,12,'Hoffmann et al., 2019 (Health Reports), P20–P80 = MEDIO, pasado a 0 = punta de los pies',false,NULL)
    ) AS v(p, s, emin, emax, lo, hi, f, aj, nota);

  -- Categorías Fedevoleibol 2027 y 2028 + Minivoleibol (R4).
  INSERT INTO public.categorias_temporada (school_id, sport_key, temporada, nombre, anio_desde, anio_hasta, orden, fuente)
  SELECT v_school, 'voleibol', c.t, c.n, c.d, c.h, c.o, c.f
    FROM (VALUES
      (2027, 'Minivoleibol', 2017, NULL::int, 1, 'FIVB minivoleibol (R4)'),
      (2027, 'U13',          2015, 2016,      2, 'Fedevoleibol, temporada 2027'),
      (2027, 'U15',          2013, 2014,      3, 'Fedevoleibol, temporada 2027'),
      (2027, 'U17',          2011, 2012,      4, 'Fedevoleibol, temporada 2027'),
      (2027, 'U19',          2009, 2010,      5, 'Fedevoleibol, temporada 2027'),
      (2027, 'U21',          2007, 2008,      6, 'Fedevoleibol, temporada 2027'),
      (2027, 'Mayores',      NULL, 2006,      7, 'Fedevoleibol, temporada 2027'),
      (2028, 'Minivoleibol', 2018, NULL,      1, 'FIVB minivoleibol (R4)'),
      (2028, 'U13',          2016, 2017,      2, 'Fedevoleibol, temporada 2028'),
      (2028, 'U15',          2014, 2015,      3, 'Fedevoleibol, temporada 2028'),
      (2028, 'U17',          2012, 2013,      4, 'Fedevoleibol, temporada 2028'),
      (2028, 'U19',          2010, 2011,      5, 'Fedevoleibol, temporada 2028'),
      (2028, 'U21',          2008, 2009,      6, 'Fedevoleibol, temporada 2028'),
      (2028, 'Mayores',      NULL, 2007,      7, 'Fedevoleibol, temporada 2028')
    ) AS c(t, n, d, h, o, f);

  -- Jornadas de la convocatoria de diciembre (temporada 2027), atadas a su oferta si existe.
  INSERT INTO public.bateria_jornadas (school_id, bateria_id, version, tipo, nombre, temporada, fecha_inicio, fecha_fin, bot_oferta_id)
  SELECT v_school, v_bat, 1, 'convocatoria', x.n, 2027, DATE '2026-12-01', DATE '2026-12-13',
         (SELECT o.id FROM public.bot_ofertas o WHERE o.id = x.o AND o.school_id = v_school)
    FROM (VALUES
      ('Convocatoria diciembre 2026 · Suba',    '79b4a42b-83d3-4159-b464-7e1d8d5122d9'::uuid),
      ('Convocatoria diciembre 2026 · Norte',   'a43b031a-0e5d-46c5-968c-01def881a16e'::uuid),
      ('Convocatoria diciembre 2026 · Mayores', '3de7f143-8dd2-42e9-a406-250740faec60'::uuid)
    ) AS x(n, o);

  -- Jeffrey Moreno, metodólogo (decisión del 2026-11-30).
  UPDATE public.school_staff SET es_metodologo = true WHERE id = v_jeffrey AND school_id = v_school;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RAISE NOTICE 'Jeffrey (school_staff %) no está en esta base: sin metodólogo', v_jeffrey;
  END IF;

  -- Piloto encendido.
  UPDATE public.school_settings SET bateria_enabled = true WHERE school_id = v_school;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RAISE NOTICE 'Monster sin fila en school_settings: flag sin encender';
  END IF;

  -- Verificación.
  IF (SELECT count(*) FROM public.bateria_pruebas WHERE bateria_id = v_bat) <> 16 THEN
    RAISE EXCEPTION 'Siembra: se esperaban 16 pruebas';
  END IF;
  IF (SELECT count(*) FROM public.bateria_baremos WHERE bateria_id = v_bat) <> 164 THEN
    RAISE EXCEPTION 'Siembra: se esperaban 164 filas de baremo';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bateria_baremos a JOIN public.bateria_baremos b
               ON a.bateria_id = b.bateria_id AND a.prueba_clave = b.prueba_clave AND a.sexo = b.sexo AND a.id < b.id
              AND a.edad_min <= b.edad_max AND b.edad_min <= a.edad_max
              WHERE a.bateria_id = v_bat) THEN
    RAISE EXCEPTION 'Siembra: baremo con edades solapadas';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
