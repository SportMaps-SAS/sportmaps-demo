-- =============================================================================
-- 20261202195609_meta_conexion_y_metricas.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-02   Versión anterior: 20261202195104
-- Objetivo: métricas de Meta en SportMaps (Fases B y C del spec): conexión por
--   escuela (cuenta publicitaria + Instagram, la Página de Facebook después) y
--   tablas diarias que llena el job del BFF.
-- Spec: docs/specs/community-manager-y-metricas-meta.md §3 (aprobado 2026-12-02).
--
-- Qué hace:
--   1. meta_conexion: una fila por escuela. Guarda el token CIFRADO por el BFF
--      (AES-256-GCM, mismo esquema que school_whatsapp_integrations). Nadie la
--      lee por PostgREST: RLS activado SIN policies y sin grants a anon ni
--      authenticated. Solo el BFF (service_role), detrás de puedeComunicar
--      (lectura) y administraEstaEscuela (conectar/desconectar, D-CM6).
--   2. meta_ads_diario: por día y por campaña / conjunto / anuncio: gasto,
--      alcance, impresiones, frecuencia, clics, conversaciones de mensajería.
--   3. meta_organico_diario: por día, canal (instagram | facebook) y métrica.
--   4. meta_publicaciones: publicaciones con sus métricas (top del periodo).
--   Las tres de métricas: lectura para comms_school_ids() (envuelto), escritura
--   solo service_role (upsert en lote, una vez al día: regla de Disk IO).
--   Estados con text + CHECK (no CREATE TYPE).
-- Depende de: comms_school_ids() (20261202195104).
-- Rollback: DROP TABLE de las cuatro (no hay datos de otro origen).
-- =============================================================================

BEGIN;

-- ─── 1) conexión ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.meta_conexion (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id          uuid NOT NULL UNIQUE REFERENCES public.schools(id) ON DELETE CASCADE,
  conectado_por      uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  meta_user_id       text,
  ad_account_id      text,
  ad_account_nombre  text,
  moneda             text,
  page_id            text,
  page_nombre        text,
  ig_user_id         text,
  ig_usuario         text,
  token_encrypted    text,
  token_vence_en     timestamptz,
  scopes             text[] NOT NULL DEFAULT '{}',
  estado             text NOT NULL DEFAULT 'pendiente'
                     CHECK (estado IN ('pendiente','conectada','vencida','revocada','error','desconectada')),
  ultimo_sync        timestamptz,
  ultimo_error       text CHECK (ultimo_error IS NULL OR length(ultimo_error) <= 1000),
  sync_manual_en     timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.meta_conexion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.meta_conexion FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.meta_conexion TO service_role;
COMMENT ON TABLE public.meta_conexion IS
  'Conexión de la escuela con Meta (Marketing API + Instagram). Token cifrado por el BFF. Solo service_role (20261202195609).';

-- ─── 2) anuncios por día ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.meta_ads_diario (
  school_id        uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  fecha            date NOT NULL,
  nivel            text NOT NULL CHECK (nivel IN ('campaign','adset','ad')),
  objeto_id        text NOT NULL,
  objeto_nombre    text,
  campaign_id      text,
  campaign_nombre  text,
  adset_id         text,
  adset_nombre     text,
  gasto            numeric(14,2) NOT NULL DEFAULT 0,
  moneda           text,
  alcance          bigint NOT NULL DEFAULT 0,
  impresiones      bigint NOT NULL DEFAULT 0,
  frecuencia       numeric(10,4),
  clics            bigint NOT NULL DEFAULT 0,
  conversaciones   bigint NOT NULL DEFAULT 0,
  actualizado_en   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, fecha, nivel, objeto_id)
);
CREATE INDEX IF NOT EXISTS meta_ads_diario_campana_idx
  ON public.meta_ads_diario (school_id, campaign_id, fecha);

-- ─── 3) orgánico por día ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.meta_organico_diario (
  school_id       uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  fecha           date NOT NULL,
  canal           text NOT NULL CHECK (canal IN ('instagram','facebook')),
  metrica         text NOT NULL CHECK (length(metrica) <= 60),
  valor           numeric NOT NULL DEFAULT 0,
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, fecha, canal, metrica)
);

-- ─── 4) publicaciones ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.meta_publicaciones (
  school_id       uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  canal           text NOT NULL CHECK (canal IN ('instagram','facebook')),
  media_id        text NOT NULL,
  tipo            text,
  permalink       text,
  miniatura_url   text,
  texto           text CHECK (texto IS NULL OR length(texto) <= 500),
  publicado_en    timestamptz,
  alcance         bigint NOT NULL DEFAULT 0,
  vistas          bigint NOT NULL DEFAULT 0,
  interacciones   bigint NOT NULL DEFAULT 0,
  me_gusta        bigint NOT NULL DEFAULT 0,
  comentarios     bigint NOT NULL DEFAULT 0,
  guardados       bigint NOT NULL DEFAULT 0,
  compartidos     bigint NOT NULL DEFAULT 0,
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, canal, media_id)
);
CREATE INDEX IF NOT EXISTS meta_publicaciones_fecha_idx
  ON public.meta_publicaciones (school_id, publicado_en DESC);

-- ─── RLS de las tablas de métricas: leer comunicación, escribir solo el BFF ─
ALTER TABLE public.meta_ads_diario      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meta_organico_diario ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meta_publicaciones   ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.meta_ads_diario, public.meta_organico_diario, public.meta_publicaciones
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.meta_ads_diario, public.meta_organico_diario, public.meta_publicaciones
  TO authenticated;
GRANT ALL ON TABLE public.meta_ads_diario, public.meta_organico_diario, public.meta_publicaciones
  TO service_role;

DROP POLICY IF EXISTS meta_ads_diario_select_comms ON public.meta_ads_diario;
CREATE POLICY meta_ads_diario_select_comms ON public.meta_ads_diario
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));

DROP POLICY IF EXISTS meta_organico_diario_select_comms ON public.meta_organico_diario;
CREATE POLICY meta_organico_diario_select_comms ON public.meta_organico_diario
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));

DROP POLICY IF EXISTS meta_publicaciones_select_comms ON public.meta_publicaciones;
CREATE POLICY meta_publicaciones_select_comms ON public.meta_publicaciones
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));

COMMIT;
