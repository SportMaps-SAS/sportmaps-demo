-- =============================================================================
-- 20261230114026_spaces_f0_tablas.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-30
-- Objetivo: Espacios F0 (2/3). Tablas, triggers de integridad, helpers de
-- alcance y RLS de SOLO LECTURA. Toda escritura va por RPC (migración 3/3).
-- Plan: docs/specs/spaces-f0-plan-migraciones.md
-- Reversa: migración nueva con DROP de las cinco tablas y los helpers.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ── Tablas ──────────────────────────────────────────────────────────────────
CREATE TABLE public.spaces (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_type       text NOT NULL CHECK (owner_type IN ('school','professional','platform')),
  school_id        uuid REFERENCES public.schools(id) ON DELETE RESTRICT,
  owner_profile_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  name             text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 80),
  slug             text NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) BETWEEN 3 AND 60),
  description      text CHECK (char_length(description) <= 2000),
  cover_url        text,
  status           text NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft','published','paused','archived','suspended')),
  visibility       text NOT NULL DEFAULT 'members' CHECK (visibility IN ('members','public')),
  suspended_reason text,
  suspended_by     uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  suspended_at     timestamptz,
  created_by       uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT spaces_owner_shape CHECK (
       (owner_type = 'school'       AND school_id IS NOT NULL AND owner_profile_id IS NULL)
    OR (owner_type = 'professional' AND school_id IS NULL     AND owner_profile_id IS NOT NULL)
    OR (owner_type = 'platform'     AND school_id IS NULL     AND owner_profile_id IS NULL))
);
CREATE UNIQUE INDEX spaces_slug_uidx   ON public.spaces (lower(slug));
CREATE INDEX        spaces_school_idx  ON public.spaces (school_id);
CREATE INDEX        spaces_owner_idx   ON public.spaces (owner_profile_id) WHERE owner_profile_id IS NOT NULL;

CREATE TABLE public.space_plans (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id    uuid NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  school_id   uuid,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  kind        text NOT NULL DEFAULT 'free' CHECK (kind IN ('free','one_time','access_period')),
  price       numeric(12,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  currency    text NOT NULL DEFAULT 'COP' CHECK (currency = 'COP'),
  access_days integer,
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT space_plans_free_price CHECK ((kind = 'free') = (price = 0)),
  CONSTRAINT space_plans_period     CHECK (
    (kind = 'access_period') = (access_days IS NOT NULL) AND (access_days IS NULL OR access_days > 0))
);
CREATE INDEX space_plans_space_idx ON public.space_plans (space_id);

CREATE TABLE public.space_members (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id          uuid NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  school_id         uuid,
  plan_id           uuid NOT NULL REFERENCES public.space_plans(id) ON DELETE RESTRICT,
  member_profile_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  member_child_id   uuid REFERENCES public.children(id) ON DELETE CASCADE,
  buyer_id          uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','expired','revoked')),
  starts_at         timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz,
  revoked_at        timestamptz,
  revoked_by        uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_reason    text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT space_members_one_subject CHECK (num_nonnulls(member_profile_id, member_child_id) = 1)
);
CREATE UNIQUE INDEX space_members_profile_uidx ON public.space_members (space_id, member_profile_id)
  WHERE member_profile_id IS NOT NULL;
CREATE UNIQUE INDEX space_members_child_uidx ON public.space_members (space_id, member_child_id)
  WHERE member_child_id IS NOT NULL;
CREATE INDEX space_members_member_idx ON public.space_members (member_profile_id) WHERE member_profile_id IS NOT NULL;
CREATE INDEX space_members_buyer_idx  ON public.space_members (buyer_id);

CREATE TABLE public.space_staff (
  space_id   uuid NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('instructor','moderator','community_manager')),
  added_by   uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, profile_id)
);
CREATE INDEX space_staff_profile_idx ON public.space_staff (profile_id);

CREATE TABLE public.space_audit_log (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id   uuid NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  actor_id   uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action     text NOT NULL,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX space_audit_log_space_idx ON public.space_audit_log (space_id, created_at DESC);

-- ── Integridad ──────────────────────────────────────────────────────────────
-- school_id de los hijos se copia del padre; space_id y school_id no cambian.
CREATE FUNCTION public.space_child_integrity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.space_id IS DISTINCT FROM OLD.space_id OR NEW.school_id IS DISTINCT FROM OLD.school_id THEN
      RAISE EXCEPTION 'space_id y school_id no se pueden cambiar' USING ERRCODE = '23514';
    END IF;
  ELSE
    SELECT s.school_id INTO NEW.school_id FROM public.spaces s WHERE s.id = NEW.space_id;
  END IF;
  -- IF anidado: space_plans no tiene plan_id y PL/pgSQL evalúa la condición entera.
  IF TG_TABLE_NAME = 'space_members' THEN
    IF NOT EXISTS (SELECT 1 FROM public.space_plans p
                    WHERE p.id = NEW.plan_id AND p.space_id = NEW.space_id) THEN
      RAISE EXCEPTION 'el plan no es de este Espacio' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.space_owner_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.owner_type IS DISTINCT FROM OLD.owner_type OR NEW.school_id IS DISTINCT FROM OLD.school_id THEN
    RAISE EXCEPTION 'el dueño de un Espacio no se puede cambiar' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.space_child_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.space_owner_immutable() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER spaces_owner_immutable BEFORE UPDATE ON public.spaces
  FOR EACH ROW EXECUTE FUNCTION public.space_owner_immutable();
CREATE TRIGGER spaces_updated_at BEFORE UPDATE ON public.spaces
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER space_plans_integrity BEFORE INSERT OR UPDATE ON public.space_plans
  FOR EACH ROW EXECUTE FUNCTION public.space_child_integrity();
CREATE TRIGGER space_plans_updated_at BEFORE UPDATE ON public.space_plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER space_members_integrity BEFORE INSERT OR UPDATE ON public.space_members
  FOR EACH ROW EXECUTE FUNCTION public.space_child_integrity();
CREATE TRIGGER space_members_updated_at BEFORE UPDATE ON public.space_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ── Helpers de alcance ──────────────────────────────────────────────────────
-- Administrar (dar permisos, publicar, precios).
CREATE FUNCTION public.user_admin_space_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(ARRAY(
    SELECT s.id FROM public.spaces s
     WHERE s.school_id = ANY (public.user_admin_school_ids())
        OR s.owner_profile_id = auth.uid()
  ), '{}'::uuid[]);
$$;

-- Trabajar en el Espacio. user_staff_school_ids() EXCLUYE al community_manager,
-- por eso se suma aparte. Un space_staff solo cuenta mientras siga en la escuela.
CREATE FUNCTION public.user_staff_space_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(ARRAY(
    SELECT s.id FROM public.spaces s
     WHERE s.school_id = ANY (public.user_admin_school_ids())
        OR s.school_id = ANY (public.user_staff_school_ids())
        OR s.owner_profile_id = auth.uid()
    UNION
    SELECT s.id FROM public.spaces s
      JOIN public.school_members m ON m.school_id = s.school_id
     WHERE m.profile_id = auth.uid() AND m.status = 'active' AND m.role = 'community_manager'
    UNION
    SELECT s.id FROM public.space_staff st
      JOIN public.spaces s ON s.id = st.space_id
     WHERE st.profile_id = auth.uid()
       AND (s.school_id IS NULL OR EXISTS (
             SELECT 1 FROM public.school_members m
              WHERE m.school_id = s.school_id AND m.profile_id = auth.uid() AND m.status = 'active'))
  ), '{}'::uuid[]);
$$;

-- Espacios donde tengo membresía activa (propia o de mi hijo).
CREATE FUNCTION public.user_space_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(ARRAY(
    SELECT m.space_id FROM public.space_members m
     WHERE (m.member_profile_id = auth.uid() OR m.buyer_id = auth.uid())
       AND m.status = 'active'
       AND (m.expires_at IS NULL OR m.expires_at > now())
  ), '{}'::uuid[]);
$$;

-- Escuelas cuyos Espacios publicados puedo ver: soy miembro o mi hijo está allí.
CREATE FUNCTION public.user_space_audience_school_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(ARRAY(
    SELECT unnest(public.user_school_ids())
    UNION
    SELECT c.school_id FROM public.children c
     WHERE c.parent_id = auth.uid() AND c.school_id IS NOT NULL AND c.is_active IS NOT FALSE
  ), '{}'::uuid[]);
$$;

REVOKE ALL ON FUNCTION public.user_admin_space_ids()           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.user_staff_space_ids()           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.user_space_ids()                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.user_space_audience_school_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_admin_space_ids()           TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_staff_space_ids()           TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_space_ids()                 TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_space_audience_school_ids() TO authenticated;

-- ── RLS: solo lectura ───────────────────────────────────────────────────────
ALTER TABLE public.spaces          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.spaces          FORCE  ROW LEVEL SECURITY;
ALTER TABLE public.space_plans     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.space_plans     FORCE  ROW LEVEL SECURITY;
ALTER TABLE public.space_members   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.space_members   FORCE  ROW LEVEL SECURITY;
ALTER TABLE public.space_staff     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.space_staff     FORCE  ROW LEVEL SECURITY;
ALTER TABLE public.space_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.space_audit_log FORCE  ROW LEVEL SECURITY;

REVOKE ALL ON public.spaces, public.space_plans, public.space_members,
              public.space_staff, public.space_audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.spaces, public.space_plans, public.space_members,
                public.space_staff, public.space_audit_log TO authenticated;

CREATE POLICY spaces_select ON public.spaces FOR SELECT TO authenticated USING (
     id = ANY ((SELECT public.user_staff_space_ids())::uuid[])
  OR id = ANY ((SELECT public.user_space_ids())::uuid[])
  OR (status = 'published' AND school_id = ANY ((SELECT public.user_space_audience_school_ids())::uuid[]))
  OR (SELECT public.is_super_admin())
);

CREATE POLICY space_plans_select ON public.space_plans FOR SELECT TO authenticated USING (
     space_id = ANY ((SELECT public.user_staff_space_ids())::uuid[])
  OR (status = 'active' AND EXISTS (SELECT 1 FROM public.spaces s WHERE s.id = space_plans.space_id))
  OR (SELECT public.is_super_admin())
);

CREATE POLICY space_members_select ON public.space_members FOR SELECT TO authenticated USING (
     member_profile_id = (SELECT auth.uid())
  OR buyer_id = (SELECT auth.uid())
  OR space_id = ANY ((SELECT public.user_staff_space_ids())::uuid[])
  OR (SELECT public.is_super_admin())
);

CREATE POLICY space_staff_select ON public.space_staff FOR SELECT TO authenticated USING (
     space_id = ANY ((SELECT public.user_staff_space_ids())::uuid[])
  OR (SELECT public.is_super_admin())
);

CREATE POLICY space_audit_log_select ON public.space_audit_log FOR SELECT TO authenticated USING (
     space_id = ANY ((SELECT public.user_staff_space_ids())::uuid[])
  OR (SELECT public.is_super_admin())
);

COMMIT;
