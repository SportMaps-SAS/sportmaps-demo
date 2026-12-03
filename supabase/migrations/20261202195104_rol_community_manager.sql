-- =============================================================================
-- 20261202195104_rol_community_manager.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-02   Versión anterior: 20261202195101
-- Objetivo: rol Community Manager · M1. Rol de escuela que SOLO maneja
--   comunicación (WhatsApp por el BFF, ofertas del bot, destinos de anuncios,
--   anuncios a familias). Sin cobros, finanzas, deportistas ni permisos.
-- Spec: docs/specs/community-manager-y-metricas-meta.md §2 (aprobado 2026-12-02).
--
-- Qué hace (todo en UNA transacción, como el N1 del contador 20261003202416):
--   1. CHECK de school_members.role acepta 'community_manager'.
--   2. La CM NO es staff ni miembro genérico: staff_school_ids(),
--      user_staff_school_ids() y user_school_ids() la excluyen EN LA MISMA
--      TRANSACCIÓN en que el valor entra al CHECK. Sin esto heredaría escritura
--      operativa (decenas de policies, cobros incluidos) y lectura de
--      school_staff, session_bookings, attendance_sessions, etc.
--   3. es_staff_de_escuela, _live_is_staff_of, get_level_promotion_eligibility
--      (definición VIVA, solo cambia la lista): la CM no cuenta como staff.
--      Se dejan igual, a propósito: wa_identify_by_phone (su número sigue siendo
--      «número del equipo» para no identificarla como familia),
--      wa_audiencia_excluidos (no recibe campañas como si fuera familia) y
--      _notify_user_destinatario_permitido (se le pueden mandar avisos).
--   4. comms_school_ids(): escuelas donde el usuario maneja comunicación
--      (owner/admin/school_admin/super_admin/community_manager + owner por
--      schools.owner_id). Helper de POLICY → GRANT EXECUTE a authenticated.
--   5. create_invitation y accept_invitation_pro (definición VIVA): la lista
--      blanca de roles acepta 'community_manager'. Quién puede invitar no cambia
--      (admins de la escuela); la aceptación la trata como staff (no se pisa con
--      una invitación de familia).
--   6. Policies PERMISIVAS adicionales (se suman con OR a las de admin) con
--      comms_school_ids(): bot_ofertas, bot_oferta_sesiones, bot_oferta_bloqueos,
--      bot_ofertas_ajustes, whatsapp_anuncio_destino, whatsapp_anuncio_regla,
--      INSERT de announcements, SELECT de school_settings. Separadas por
--      comando, con WITH CHECK (I3), envueltas (InitPlan), TO authenticated.
--      Las tablas centrales de WhatsApp (conversaciones, mensajes, ajustes)
--      siguen solo-admin por RLS: la CM las usa por el BFF (service_role) con
--      el gate puedeComunicar.
--   7. whatsapp_settings.campanas_cm_requiere_aprobacion (D-CM3): si la escuela
--      lo prende, la CM arma campañas pero las envía un admin. Default false.
--   8. wa_campana_aprobar (la CM aprueba y envía si §7 está en false) y
--      wa_embudo_anuncios (la CM entra, sin montos: D-CM4), definición VIVA.
--
-- No toca: payments, finanzas, children, enrollments, athletes ni sus policies
--   (la CM no entra por ningún helper que las abra). Grants de los helpers de
--   staff: SIN CAMBIO (nunca revocar helpers de RLS al rol que los invoca).
-- Rollback: migración nueva que restaure el CHECK previo (falla si hay filas
--   'community_manager'), los cuerpos previos de las funciones de §2, §3 y §5
--   (están en 20261003202416 y en la base al 2026-12-02), DROP de las policies
--   *_cm_* y de comms_school_ids(), DROP COLUMN de §7.
-- =============================================================================

BEGIN;

-- ─── 1) rol ──────────────────────────────────────────────────────────────────
ALTER TABLE public.school_members DROP CONSTRAINT IF EXISTS school_members_role_check;
ALTER TABLE public.school_members ADD CONSTRAINT school_members_role_check CHECK (role IN
  ('owner','admin','school_admin','coach','staff','parent','athlete','viewer','reporter','super_admin','accountant','community_manager'));

-- ─── 2) la CM no es staff ni miembro genérico (cuerpos vivos, solo la lista) ─
CREATE OR REPLACE FUNCTION public.staff_school_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT COALESCE(ARRAY_AGG(school_id), ARRAY[]::uuid[])
  FROM public.school_members
  WHERE profile_id = auth.uid()
    AND status = 'active'
    AND role::text NOT IN ('parent', 'athlete', 'accountant', 'community_manager');
$function$;

CREATE OR REPLACE FUNCTION public.user_staff_school_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT COALESCE(ARRAY(
    SELECT sm.school_id
      FROM public.school_members sm
     WHERE sm.profile_id = auth.uid()
       AND sm.status = 'active'
       AND sm.role NOT IN ('parent', 'athlete', 'accountant', 'community_manager')
    UNION
    SELECT ss.school_id
      FROM public.school_staff ss
     WHERE ss.coach_auth_id = auth.uid()
       AND ss.status = 'active'
    UNION
    SELECT ss.school_id
      FROM public.school_staff ss
      JOIN auth.users au ON LOWER(au.email) = LOWER(ss.email)
     WHERE au.id = auth.uid()
       AND ss.coach_auth_id IS NULL
       AND ss.status = 'active'
    UNION
    SELECT s.id
      FROM public.schools s
     WHERE s.owner_id = auth.uid()
  ), '{}'::uuid[]);
$function$;

CREATE OR REPLACE FUNCTION public.user_school_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT COALESCE(ARRAY(
    -- Vía school_members (owners, admins, coaches, familias). La CM no: su
    -- alcance es comms_school_ids() (20261202195104).
    SELECT sm.school_id
      FROM public.school_members sm
     WHERE sm.profile_id = auth.uid()
       AND sm.status = 'active'
       AND sm.role <> 'community_manager'
    UNION
    -- Vía coach_auth_id (match directo UUID — path principal)
    SELECT ss.school_id
      FROM public.school_staff ss
     WHERE ss.coach_auth_id = auth.uid()
       AND ss.status = 'active'
    UNION
    -- Fallback email (coaches sin coach_auth_id aún — legacy)
    SELECT ss.school_id
      FROM public.school_staff ss
      JOIN auth.users au ON LOWER(au.email) = LOWER(ss.email)
     WHERE au.id = auth.uid()
       AND ss.coach_auth_id IS NULL
       AND ss.status = 'active'
  ), '{}'::uuid[]);
$function$;
-- Grants de las tres: SIN CAMBIO.

-- ─── 3) otras funciones que tratan como staff a todo el que no es familia ────
CREATE OR REPLACE FUNCTION public.es_staff_de_escuela(p_profile uuid, p_school uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT p_profile IS NOT NULL AND p_school IS NOT NULL
    AND (
      coalesce(auth.role(), '') = 'service_role'
      OR public.es_miembro_o_inscrito_de_escuela(p_school)
      OR public.is_platform_admin()
    )
    AND EXISTS (
      SELECT 1 FROM public.school_members sm
       WHERE sm.profile_id = p_profile AND sm.school_id = p_school
         AND sm.status = 'active' AND sm.role NOT IN ('parent', 'athlete', 'accountant', 'community_manager')
      UNION ALL
      SELECT 1 FROM public.school_staff ss
       WHERE ss.coach_auth_id = p_profile AND ss.school_id = p_school AND ss.status = 'active'
      UNION ALL
      SELECT 1 FROM public.school_staff ss
        JOIN auth.users au ON lower(au.email) = lower(ss.email)
       WHERE au.id = p_profile AND ss.school_id = p_school
         AND ss.coach_auth_id IS NULL AND ss.status = 'active'
      UNION ALL
      SELECT 1 FROM public.schools s WHERE s.id = p_school AND s.owner_id = p_profile
    );
$function$;

CREATE OR REPLACE FUNCTION public._live_is_staff_of(p_uid uuid, p_school uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT p_uid IS NOT NULL AND p_school IS NOT NULL AND (
       EXISTS (SELECT 1 FROM public.school_members sm
                WHERE sm.profile_id = p_uid AND sm.school_id = p_school AND sm.status = 'active'
                  AND sm.role NOT IN ('parent', 'athlete', 'accountant', 'community_manager'))
    OR EXISTS (SELECT 1 FROM public.school_staff ss
                WHERE ss.coach_auth_id = p_uid AND ss.school_id = p_school AND ss.status = 'active')
    OR EXISTS (SELECT 1 FROM public.schools s WHERE s.id = p_school AND s.owner_id = p_uid)
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_level_promotion_eligibility(p_school_id uuid, p_season integer, p_enrollment_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(enrollment_id uuid, subject_type text, subject_id uuid, athlete_name text, current_plan_id uuid, current_plan_name text, current_threshold numeric, best_result_id uuid, best_points numeric, best_level text, best_competition_date date, suggested_plan_id uuid, suggested_plan_name text, suggested_threshold numeric, suggested_min_level text, suggested_fee numeric, qualifying_result_id uuid, qualifying_points numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH enr AS (
    SELECT e.id,
           e.offering_plan_id,
           CASE
             WHEN e.child_id IS NOT NULL                THEN 'child'
             WHEN e.user_id IS NOT NULL                 THEN 'profile'
             WHEN e.unregistered_athlete_id IS NOT NULL THEN 'unregistered'
           END AS s_type,
           COALESCE(e.child_id, e.user_id, e.unregistered_athlete_id) AS s_id
      FROM public.enrollments e
     WHERE e.school_id = p_school_id
       AND e.status = 'active'
       AND e.offering_plan_id IS NOT NULL
       AND (p_enrollment_id IS NULL OR e.id = p_enrollment_id)
  ),
  res AS (
    -- Solo resultados con puntaje, de la temporada, cargados por STAFF de la
    -- escuela (lo que suba el propio atleta por la policy _or_self no cuenta).
    SELECT cr.id, cr.subject_type, cr.subject_id, cr.points,
           cr.competition_level, cr.competition_date
      FROM public.competition_results cr
     WHERE cr.school_id = p_school_id
       AND cr.subject_type IN ('child', 'profile', 'unregistered')
       AND cr.subject_id IS NOT NULL
       AND cr.points IS NOT NULL
       AND cr.competition_date >= make_date(p_season, 1, 1)
       AND cr.competition_date <  make_date(p_season + 1, 1, 1)
       AND (
             EXISTS (SELECT 1 FROM public.schools s
                      WHERE s.id = p_school_id AND s.owner_id = cr.recorded_by)
          OR EXISTS (SELECT 1 FROM public.school_members sm
                      WHERE sm.school_id = p_school_id
                        AND sm.profile_id = cr.recorded_by
                        AND sm.status = 'active'
                        AND sm.role NOT IN ('parent', 'athlete', 'accountant', 'community_manager'))
          OR EXISTS (SELECT 1 FROM public.school_staff ss
                      WHERE ss.school_id = p_school_id
                        AND ss.status = 'active'
                        AND (ss.coach_auth_id = cr.recorded_by
                             OR (ss.coach_auth_id IS NULL
                                 AND EXISTS (SELECT 1 FROM auth.users au
                                              WHERE au.id = cr.recorded_by
                                                AND lower(au.email) = lower(ss.email)))))
       )
  ),
  best AS (
    SELECT DISTINCT ON (enr.id)
           enr.id AS enrollment_id, r.id AS result_id, r.points,
           r.competition_level, r.competition_date
      FROM enr
      JOIN res r ON r.subject_type = enr.s_type AND r.subject_id = enr.s_id
     ORDER BY enr.id, r.points DESC,
              public.competition_level_rank(r.competition_level) DESC,
              r.competition_date DESC, r.id
  ),
  cand AS (
    SELECT enr.id AS enrollment_id,
           p.id   AS plan_id,
           p.name AS plan_name,
           p.promotion_threshold_points       AS thr,
           p.promotion_min_competition_level  AS min_level,
           p.price,
           q.result_id,
           q.points
      FROM enr
      JOIN public.offering_plans cur ON cur.id = enr.offering_plan_id
      JOIN public.offering_plans p
        ON p.school_id = p_school_id
       AND p.is_active
       AND p.promotion_threshold_points IS NOT NULL
       AND p.id <> enr.offering_plan_id
       AND (cur.promotion_threshold_points IS NULL
            OR p.promotion_threshold_points > cur.promotion_threshold_points)
      JOIN LATERAL (
        SELECT r.id AS result_id, r.points
          FROM res r
         WHERE r.subject_type = enr.s_type
           AND r.subject_id   = enr.s_id
           AND public.competition_level_rank(r.competition_level)
               >= public.competition_level_rank(p.promotion_min_competition_level)
         ORDER BY r.points DESC, r.competition_date DESC, r.id
         LIMIT 1
      ) q ON q.points >= p.promotion_threshold_points
  ),
  sugg AS (
    SELECT DISTINCT ON (c.enrollment_id) c.*
      FROM cand c
     ORDER BY c.enrollment_id, c.thr ASC, c.price ASC NULLS LAST, c.plan_id
  )
  SELECT enr.id,
         enr.s_type,
         enr.s_id,
         COALESCE(ch.full_name, pr.full_name, ua.full_name) AS athlete_name,
         cur.id, cur.name, cur.promotion_threshold_points,
         b.result_id, b.points, b.competition_level, b.competition_date,
         sg.plan_id, sg.plan_name, sg.thr, sg.min_level, sg.price,
         sg.result_id, sg.points
    FROM enr
    JOIN best b                       ON b.enrollment_id = enr.id
    JOIN public.offering_plans cur    ON cur.id = enr.offering_plan_id
    LEFT JOIN sugg sg                 ON sg.enrollment_id = enr.id
    LEFT JOIN public.children ch      ON enr.s_type = 'child'        AND ch.id = enr.s_id
    LEFT JOIN public.profiles pr      ON enr.s_type = 'profile'      AND pr.id = enr.s_id
    LEFT JOIN public.unregistered_athletes ua
                                      ON enr.s_type = 'unregistered' AND ua.id = enr.s_id
   ORDER BY (sg.plan_id IS NULL), athlete_name;
$function$;

-- ─── 4) alcance de comunicación ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.comms_school_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT COALESCE(ARRAY(
    SELECT sm.school_id
      FROM public.school_members sm
     WHERE sm.profile_id = auth.uid()
       AND sm.status = 'active'
       AND sm.role IN ('owner','admin','school_admin','super_admin','community_manager')
    UNION
    SELECT s.id
      FROM public.schools s
     WHERE s.owner_id = auth.uid()
  ), '{}'::uuid[]);
$function$;

-- Helper de POLICY: lo evalúa el rol que consulta (authenticated). Sin anon:
-- ninguna de las policies que lo usan alcanza a anon.
REVOKE ALL ON FUNCTION public.comms_school_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.comms_school_ids() TO authenticated, service_role;

-- ─── 5) invitaciones: la lista blanca acepta community_manager ──────────────
CREATE OR REPLACE FUNCTION public.create_invitation(p_email text DEFAULT NULL::text, p_role text DEFAULT 'parent'::text, p_child_name text DEFAULT NULL::text, p_team_id uuid DEFAULT NULL::uuid, p_monthly_fee numeric DEFAULT NULL::numeric, p_parent_phone text DEFAULT NULL::text, p_branch_id uuid DEFAULT NULL::uuid, p_offering_plan_id uuid DEFAULT NULL::uuid, p_unregistered_athlete_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    v_school_id  uuid;
    v_role       text := p_role;
    v_child_name text := p_child_name;
    v_ficha_name text;
BEGIN
    -- 20261014212620 — lista blanca de p_role. Antes cualquier admin de escuela
    -- podía invitar con 'admin' / 'super_admin' / 'owner' (accept_invitation_pro
    -- copiaba 'admin'/'super_admin' a profiles.role). school_admin otorga
    -- permisos: solo el dueño (o un admin de plataforma) lo invita.
    -- accept_invitation_pro repite el control porque invitations admite INSERT
    -- directo por RLS.
    IF p_role IS NULL OR p_role NOT IN ('parent', 'athlete', 'coach', 'reporter', 'accountant', 'school_admin', 'community_manager') THEN
        RAISE EXCEPTION 'No se puede invitar con el rol %.', COALESCE(p_role, '(vacío)')
            USING ERRCODE = '42501';
    END IF;

    -- Misma resolución que la función original, no una aproximación: si acá se
    -- resolviera distinto, el guard mediría una escuela y la función escribiría
    -- en otra.
    SELECT school_id INTO v_school_id
      FROM public.school_members
     WHERE profile_id = auth.uid()
       AND role IN ('owner', 'admin', 'super_admin', 'school_admin')
       AND status = 'active'
     LIMIT 1;

    IF v_school_id IS NULL THEN
        SELECT id INTO v_school_id
          FROM public.schools
         WHERE owner_id = auth.uid()
         LIMIT 1;
    END IF;

    IF p_role = 'school_admin' AND NOT public.is_super_admin() AND NOT (
           EXISTS (SELECT 1 FROM public.schools s
                    WHERE s.id = v_school_id AND s.owner_id = auth.uid())
        OR EXISTS (SELECT 1 FROM public.school_members m
                    WHERE m.school_id = v_school_id AND m.profile_id = auth.uid()
                      AND m.role = 'owner' AND m.status = 'active')
    ) THEN
        RAISE EXCEPTION 'Solo el dueño de la escuela puede invitar administradores.'
            USING ERRCODE = '42501';
    END IF;

    IF v_school_id IS NOT NULL AND NOT public.school_is_operational(v_school_id) THEN
        RAISE EXCEPTION 'Esta escuela tiene el periodo de prueba vencido: no puede enviar invitaciones nuevas.'
            USING ERRCODE = '42501';
    END IF;

    -- Ficha de ESTA escuela: el invitado de un menor es su acudiente.
    IF p_unregistered_athlete_id IS NOT NULL AND v_school_id IS NOT NULL THEN
        SELECT ua.full_name INTO v_ficha_name
          FROM public.unregistered_athletes ua
         WHERE ua.id = p_unregistered_athlete_id
           AND ua.school_id = v_school_id;

        IF v_ficha_name IS NOT NULL THEN
            IF v_role = 'athlete'
               AND public._invitacion_ficha_es_de_acudiente(p_unregistered_athlete_id, p_email) THEN
                v_role := 'parent';
            END IF;
            -- child_name es la clave con la que accept_invitation_pro nombra/busca
            -- al hijo y parte de la clave única de la pendiente (dos hermanas = dos
            -- invitaciones al mismo correo).
            IF v_role IN ('parent', 'athlete') AND NULLIF(TRIM(COALESCE(v_child_name, '')), '') IS NULL THEN
                v_child_name := v_ficha_name;
            END IF;
        END IF;
    END IF;

    -- Si no resolvió escuela, NO se decide acá: delega, para que el mensaje sea
    -- el de la función original.
    RETURN public.create_invitation__interno(
        p_email, v_role, v_child_name, p_team_id, p_monthly_fee,
        p_parent_phone, p_branch_id, p_offering_plan_id, p_unregistered_athlete_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.accept_invitation_pro(p_invite_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    v_invite             RECORD;
    v_user_email         text;
    v_child_id           uuid;
    v_role_id            uuid;
    v_staff_id           uuid;
    v_current_role       public.user_role;
    v_unregistered_id    uuid;
    v_migration_result   jsonb;
    v_enrollment_id      uuid;
    v_invite_offering_id uuid;
    v_role               text;
    v_child_name         text;
    v_ficha_id           uuid;
    v_ficha_name         text;
    v_ficha              public.unregistered_athletes%ROWTYPE;
    -- 20261014212620 (D3/D4)
    v_es_familia         boolean;
    v_needs_role         boolean;
    v_my_name            text;
    v_fijar_rol          boolean;
BEGIN
    SELECT LOWER(TRIM(email)) INTO v_user_email FROM auth.users WHERE id = auth.uid();
    SELECT role, COALESCE(needs_role_selection, false), full_name
      INTO v_current_role, v_needs_role, v_my_name
      FROM public.profiles WHERE id = auth.uid();

    -- 20261014212620 (D3): school / school_admin ya NO se rechazan aquí; solo
    -- se rechazan más abajo si la invitación es de STAFF. Una invitación de
    -- familia (admin que además juega o es acudiente) sí se puede aceptar.
    IF v_current_role IN ('admin', 'super_admin', 'organizer') THEN
        RAISE EXCEPTION 'Las cuentas administrativas con rol % no pueden unirse a otras escuelas.', v_current_role;
    END IF;

    SELECT * INTO v_invite
    FROM public.invitations
    WHERE id = p_invite_id
      AND (email IS NULL OR LOWER(TRIM(email)) = v_user_email)
      AND status = 'pending';

    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.invitations WHERE id = p_invite_id AND status = 'accepted') THEN
            RETURN true;
        END IF;
        RAISE EXCEPTION 'Invitación no válida o ya procesada.';
    END IF;

    v_role       := v_invite.role_to_assign;

    -- 20261014212620 — lista blanca del rol que una invitación puede otorgar.
    -- La tabla invitations admite INSERT directo por RLS (user_admin_school_ids)
    -- y create_invitation no filtraba p_role: sin esto, una invitación con
    -- role_to_assign 'admin' / 'super_admin' terminaba en profiles.role de
    -- PLATAFORMA. «Si un permiso permite otorgar permisos, no se delega»:
    -- school_admin solo lo otorga el dueño de la escuela.
    IF v_role IS NULL OR v_role NOT IN ('parent', 'athlete', 'coach', 'reporter', 'accountant', 'school_admin', 'community_manager') THEN
        RAISE EXCEPTION 'Esta invitación tiene un rol que no se puede otorgar (%).', v_role
            USING ERRCODE = '42501';
    END IF;
    IF v_role = 'school_admin' AND NOT (
           EXISTS (SELECT 1 FROM public.schools s
                    WHERE s.id = v_invite.school_id AND s.owner_id = v_invite.invited_by)
        OR EXISTS (SELECT 1 FROM public.school_members m
                    WHERE m.school_id = v_invite.school_id AND m.profile_id = v_invite.invited_by
                      AND m.role = 'owner' AND m.status = 'active')
    ) THEN
        RAISE EXCEPTION 'Solo el dueño de la escuela puede invitar administradores.'
            USING ERRCODE = '42501';
    END IF;
    v_child_name := NULLIF(TRIM(COALESCE(v_invite.child_name, '')), '');

    -- FIX 2026-10-05 (H-04) — invitación de "atleta" para la ficha de un MENOR:
    -- el que la acepta es su acudiente. Se acepta como 'parent' y la niña queda
    -- como hijo vinculado. Cubre las pendientes creadas antes del fix.
    IF v_role = 'athlete' THEN
        SELECT ua.id, ua.full_name INTO v_ficha_id, v_ficha_name
          FROM public.unregistered_athletes ua
         WHERE ua.invitation_id = p_invite_id
           AND ua.school_id = v_invite.school_id
           AND ua.linked_profile_id IS NULL
         LIMIT 1;
        IF v_ficha_id IS NOT NULL
           AND public._invitacion_ficha_es_de_acudiente(v_ficha_id, COALESCE(v_invite.email, v_user_email)) THEN
            v_role       := 'parent';
            v_child_name := COALESCE(v_child_name, v_ficha_name);
        END IF;
    END IF;

    -- Oferta detrás del plan invitado, usada para evitar 2 enrollments activos
    -- en la misma oferta con planes distintos.
    IF v_invite.offering_plan_id IS NOT NULL THEN
        SELECT offering_id INTO v_invite_offering_id
        FROM public.offering_plans
        WHERE id = v_invite.offering_plan_id;
    END IF;

    v_es_familia := v_role IN ('parent', 'athlete');

    -- 20261014212620 (D3): una cuenta de escuela sigue sin poder entrar como
    -- staff de OTRA escuela (regla previa), pero sí como familia.
    IF NOT v_es_familia AND v_current_role IN ('school', 'school_admin') THEN
        RAISE EXCEPTION 'Las cuentas administrativas con rol % no pueden unirse a otras escuelas.', v_current_role;
    END IF;

    -- 20261014212620 (D3): profiles.role es el contexto por defecto, no un
    -- permiso. Una invitación de STAFF lo fija como antes. Una de FAMILIA solo
    -- lo fija si está vacío / pendiente de elegir, o si el rol actual es de
    -- familia y no tiene datos que lo respalden (un perfil nuevo nace 'athlete'
    -- por defecto, sin inscripciones). Nunca baja un rol de staff, escuela o
    -- negocio: la familia se deduce de children y enrollments.
    v_fijar_rol := NOT v_es_familia
        OR v_current_role IS NULL
        OR v_needs_role
        OR (v_current_role = 'athlete'
            AND NOT EXISTS (SELECT 1 FROM public.enrollments e
                             WHERE e.user_id = auth.uid() AND e.status = 'active')
            AND NOT EXISTS (SELECT 1 FROM public.unregistered_athletes ua
                             WHERE ua.linked_profile_id = auth.uid()))
        OR (v_current_role = 'parent'
            AND NOT EXISTS (SELECT 1 FROM public.children ch
                             WHERE ch.parent_id = auth.uid()));

    IF v_fijar_rol THEN
        SELECT id INTO v_role_id FROM public.roles WHERE LOWER(name) = v_role LIMIT 1;
        UPDATE public.profiles
        SET role    = v_role::public.user_role,
            role_id = COALESCE(v_role_id, role_id)
        WHERE id = auth.uid();
    END IF;

    -- 20261014212620 (D3): una invitación de familia NUNCA modifica una fila de
    -- staff (owner/admin/school_admin/coach/reporter/accountant/staff/super_admin)
    -- salvo que esté 'inactive' (no otorga nada). Sobre una fila de familia
    -- activa conserva el rol que ya tenía (parent que acepta athlete sigue parent).
    INSERT INTO public.school_members (school_id, profile_id, role, status, branch_id, invited_by)
    VALUES (v_invite.school_id, auth.uid(), v_role, 'active', v_invite.branch_id, v_invite.invited_by)
    ON CONFLICT (school_id, profile_id) DO UPDATE
        SET status    = 'active',
            role      = CASE
                            WHEN v_es_familia
                             AND school_members.role IN ('parent', 'athlete')
                             AND school_members.status = 'active'
                            THEN school_members.role
                            ELSE EXCLUDED.role
                        END,
            branch_id = COALESCE(school_members.branch_id, EXCLUDED.branch_id)
        WHERE NOT (
                v_es_familia
            AND school_members.role IN ('owner', 'admin', 'school_admin', 'coach', 'reporter',
                                        'accountant', 'community_manager', 'staff', 'super_admin')
            AND school_members.status <> 'inactive'
        );

    -- ── Padres ────────────────────────────────────────────────────────────
    IF v_role = 'parent' THEN

        -- FIX 2026-10-05 (H-03) — la ficha se resuelve PRIMERO y con el correo
        -- del ACUDIENTE. Antes solo se miraba unregistered_athletes.email (el
        -- correo del atleta) y la invitación masiva —sin id de ficha— creaba un
        -- hijo nuevo mientras la ficha seguía viva y cobrando.
        v_unregistered_id := NULL;

        -- (1) La ficha que la escuela vinculó al invitar.
        SELECT id INTO v_unregistered_id
        FROM public.unregistered_athletes
        WHERE invitation_id = p_invite_id AND linked_profile_id IS NULL
        LIMIT 1;

        IF v_unregistered_id IS NULL AND v_child_name IS NOT NULL THEN
            -- (2) Correo del ACUDIENTE + nombre del niño (hermanos: mismo correo,
            --     el nombre los separa).
            SELECT id INTO v_unregistered_id
            FROM public.unregistered_athletes
            WHERE school_id = v_invite.school_id
              AND linked_profile_id IS NULL
              AND LOWER(TRIM(COALESCE(guardian_email, ''))) = v_user_email
              AND public.normalize_athlete_name(full_name) = public.normalize_athlete_name(v_child_name)
            ORDER BY is_active DESC, created_at ASC
            LIMIT 1;

            -- (3) Correo del ATLETA + nombre (el acudiente usó el correo del niño
            --     como propio — 25 de 87 menores en Monster).
            IF v_unregistered_id IS NULL THEN
                SELECT id INTO v_unregistered_id
                FROM public.unregistered_athletes
                WHERE school_id = v_invite.school_id
                  AND linked_profile_id IS NULL
                  AND LOWER(TRIM(COALESCE(email, ''))) = v_user_email
                  AND public.normalize_athlete_name(full_name) = public.normalize_athlete_name(v_child_name)
                ORDER BY is_active DESC, created_at ASC
                LIMIT 1;
            END IF;
        END IF;

        -- (4) Legado: solo por correo del atleta, y SOLO si no hay ambigüedad
        --     (con dos hermanas que comparten correo, adivinar cuál es peor que
        --     no vincular: se quedaba con la primera y la otra se duplicaba).
        IF v_unregistered_id IS NULL THEN
            SELECT (array_agg(id))[1] INTO v_unregistered_id
            FROM public.unregistered_athletes
            WHERE LOWER(TRIM(email)) = v_user_email
              AND school_id = v_invite.school_id
              AND linked_profile_id IS NULL
            HAVING count(*) = 1;
        END IF;

        IF v_unregistered_id IS NOT NULL THEN
            SELECT * INTO v_ficha FROM public.unregistered_athletes WHERE id = v_unregistered_id;
            v_child_name := COALESCE(v_child_name, v_ficha.full_name);
        END IF;

        IF v_child_name IS NOT NULL THEN

            SELECT id INTO v_child_id
            FROM public.children
            WHERE parent_id = auth.uid()
              AND LOWER(TRIM(full_name)) = LOWER(TRIM(v_child_name))
              AND (school_id IS NULL OR school_id = v_invite.school_id)
            ORDER BY CASE WHEN school_id = v_invite.school_id THEN 0 ELSE 1 END
            LIMIT 1;

            IF v_child_id IS NULL THEN
                SELECT id INTO v_child_id
                FROM public.children
                WHERE LOWER(TRIM(parent_email_temp)) = v_user_email
                  AND LOWER(TRIM(full_name)) = LOWER(TRIM(v_child_name))
                  AND (school_id IS NULL OR school_id = v_invite.school_id)
                ORDER BY CASE WHEN school_id = v_invite.school_id THEN 0 ELSE 1 END
                LIMIT 1;
            END IF;

            -- FIX 2026-09-09 — adopción por nombre NORMALIZADO entre los hijos del
            -- PROPIO acudiente (tildes: «Jacobo Sánchez» vs «Jacobo Sanchez»).
            IF v_child_id IS NULL THEN
                SELECT id INTO v_child_id
                FROM public.children
                WHERE (parent_id = auth.uid()
                       OR LOWER(TRIM(COALESCE(parent_email_temp, ''))) = v_user_email)
                  AND public.normalize_athlete_name(full_name)
                      = public.normalize_athlete_name(v_child_name)
                  AND (school_id IS NULL OR school_id = v_invite.school_id)
                ORDER BY CASE WHEN school_id = v_invite.school_id THEN 0 ELSE 1 END,
                         created_at ASC
                LIMIT 1;
            END IF;

            -- Adopción por nombre NORMALIZADO en toda la escuela, solo fichas
            -- LIBRES (parent_id IS NULL). Con otro acudiente no se toca: homónimo
            -- real o disputa, y adivinar ahí es peor que duplicar.
            IF v_child_id IS NULL THEN
                SELECT id INTO v_child_id
                FROM public.children
                WHERE school_id = v_invite.school_id
                  AND parent_id IS NULL
                  AND public.normalize_athlete_name(full_name)
                      = public.normalize_athlete_name(v_child_name)
                ORDER BY created_at ASC
                LIMIT 1;
            END IF;

            IF v_child_id IS NOT NULL THEN
                UPDATE public.children
                SET parent_id         = auth.uid(),
                    school_id         = v_invite.school_id,
                    branch_id         = COALESCE(branch_id, v_invite.branch_id),
                    parent_email_temp = COALESCE(parent_email_temp, v_user_email),
                    team_id           = COALESCE(team_id, v_invite.team_id)
                WHERE id = v_child_id;
            ELSE
                -- Bandera local a la transacción: este INSERT tiene la forma del
                -- alta manual del acudiente y fn_guard_alta_manual_hijo_duplicado
                -- lo mataría (ver FIX 2026-09-09).
                PERFORM set_config('sportmaps.alta_hijo_desde_rpc', 'on', true);

                -- FIX 2026-10-05 — el hijo nace con los datos de su ficha: es la
                -- MISMA persona, no un registro nuevo con solo el nombre.
                INSERT INTO public.children (
                    parent_id, full_name, school_id, branch_id,
                    parent_email_temp, team_id,
                    date_of_birth, doc_type, doc_number, gender, blood_type, eps_name,
                    parent_name_temp, parent_phone_temp
                )
                VALUES (
                    auth.uid(), v_child_name, v_invite.school_id,
                    COALESCE(v_invite.branch_id, v_ficha.branch_id), v_user_email, v_invite.team_id,
                    v_ficha.date_of_birth, v_ficha.doc_type, v_ficha.doc_number, v_ficha.gender,
                    v_ficha.blood_type, v_ficha.eps_name,
                    v_ficha.guardian_full_name, COALESCE(v_ficha.guardian_phone, v_invite.parent_phone)
                )
                RETURNING id INTO v_child_id;

                PERFORM set_config('sportmaps.alta_hijo_desde_rpc', 'off', true);
            END IF;

            -- FIX 2026-09-09 — la migración de la ficha va ANTES de reconciliar la
            -- inscripción (si no, 23505 uq_enrollment_child_plan y rollback total).
            IF v_unregistered_id IS NOT NULL AND v_child_id IS NOT NULL THEN
                SELECT public.migrate_unregistered_athlete_to_profile(
                    v_unregistered_id, NULL, v_child_id
                ) INTO v_migration_result;
            END IF;

            IF (v_invite.team_id IS NOT NULL OR v_invite.offering_plan_id IS NOT NULL) AND v_child_id IS NOT NULL THEN

                -- (a) ¿Ya hay una fila activa que cubra exactamente lo que trae la invitación?
                v_enrollment_id := NULL;
                SELECT id INTO v_enrollment_id
                FROM public.enrollments
                WHERE child_id = v_child_id
                  AND school_id = v_invite.school_id
                  AND status    = 'active'
                  AND (v_invite.team_id          IS NULL OR team_id          = v_invite.team_id)
                  AND (v_invite.offering_plan_id IS NULL OR offering_plan_id = v_invite.offering_plan_id)
                ORDER BY created_at
                LIMIT 1;

                IF v_enrollment_id IS NULL THEN
                    -- (b) ¿Hay una activa a la que solo le falta ese dato? Completarla.
                    SELECT id INTO v_enrollment_id
                    FROM public.enrollments
                    WHERE child_id = v_child_id
                      AND school_id = v_invite.school_id
                      AND status    = 'active'
                      AND (v_invite.team_id          IS NULL OR team_id          IS NULL)
                      AND (v_invite.offering_plan_id IS NULL OR offering_plan_id IS NULL)
                    ORDER BY created_at
                    LIMIT 1;

                    IF v_enrollment_id IS NOT NULL THEN
                        UPDATE public.enrollments
                        SET team_id          = COALESCE(team_id, v_invite.team_id),
                            offering_plan_id = COALESCE(offering_plan_id, v_invite.offering_plan_id)
                        WHERE id = v_enrollment_id;
                    ELSE
                        -- (c) ¿Ya tiene un enrollment activo en la MISMA oferta pero con otro plan?
                        v_enrollment_id := NULL;
                        IF v_invite_offering_id IS NOT NULL THEN
                            SELECT e.id INTO v_enrollment_id
                            FROM public.enrollments e
                            JOIN public.offering_plans op ON op.id = e.offering_plan_id
                            WHERE e.child_id = v_child_id
                              AND e.school_id = v_invite.school_id
                              AND e.status = 'active'
                              AND op.offering_id = v_invite_offering_id
                            ORDER BY e.created_at
                            LIMIT 1;
                        END IF;

                        IF v_enrollment_id IS NOT NULL THEN
                            UPDATE public.enrollments
                            SET offering_plan_id = v_invite.offering_plan_id,
                                team_id          = COALESCE(v_invite.team_id, team_id)
                            WHERE id = v_enrollment_id;
                        ELSE
                            -- (d) Sin nada que completar ni reemplazar: recién ahí se crea.
                            INSERT INTO public.enrollments (
                                school_id, team_id, child_id, status, start_date, offering_plan_id
                            )
                            VALUES (
                                v_invite.school_id, v_invite.team_id, v_child_id,
                                'active', CURRENT_DATE, v_invite.offering_plan_id
                            );
                        END IF;
                    END IF;
                END IF;
            END IF;
        END IF;
    END IF;

    -- ── Atletas adultos ───────────────────────────────────────────────────
    IF v_role = 'athlete' THEN

        SELECT id INTO v_unregistered_id
        FROM public.unregistered_athletes
        WHERE invitation_id = p_invite_id AND linked_profile_id IS NULL
        LIMIT 1;

        -- 20261014212620 (D4): por correo SOLO si además coincide el nombre
        -- (mismo criterio normalizado que la rama del acudiente). Un adulto que
        -- usa el mismo correo que la ficha de su hijo ya no la adopta como propia.
        IF v_unregistered_id IS NULL THEN
            SELECT id INTO v_unregistered_id
            FROM public.unregistered_athletes
            WHERE LOWER(TRIM(email)) = v_user_email
              AND school_id = v_invite.school_id
              AND linked_profile_id IS NULL
              AND public.normalize_athlete_name(full_name) IN (
                    public.normalize_athlete_name(NULLIF(TRIM(COALESCE(v_my_name, '')), '')),
                    public.normalize_athlete_name(v_child_name))
            ORDER BY is_active DESC, created_at ASC
            LIMIT 1;
        END IF;

        IF v_invite.team_id IS NOT NULL OR v_invite.offering_plan_id IS NOT NULL THEN

            v_enrollment_id := NULL;
            SELECT id INTO v_enrollment_id
            FROM public.enrollments
            WHERE (
                    user_id = auth.uid()
                    OR (v_unregistered_id IS NOT NULL AND unregistered_athlete_id = v_unregistered_id)
                  )
              AND school_id = v_invite.school_id
              AND status    = 'active'
              AND (v_invite.team_id          IS NULL OR team_id          = v_invite.team_id)
              AND (v_invite.offering_plan_id IS NULL OR offering_plan_id = v_invite.offering_plan_id)
            ORDER BY created_at
            LIMIT 1;

            IF v_enrollment_id IS NULL THEN
                SELECT id INTO v_enrollment_id
                FROM public.enrollments
                WHERE (
                        user_id = auth.uid()
                        OR (v_unregistered_id IS NOT NULL AND unregistered_athlete_id = v_unregistered_id)
                      )
                  AND school_id = v_invite.school_id
                  AND status    = 'active'
                  AND (v_invite.team_id          IS NULL OR team_id          IS NULL)
                  AND (v_invite.offering_plan_id IS NULL OR offering_plan_id IS NULL)
                ORDER BY created_at
                LIMIT 1;

                IF v_enrollment_id IS NOT NULL THEN
                    UPDATE public.enrollments
                    SET team_id          = COALESCE(team_id, v_invite.team_id),
                        offering_plan_id = COALESCE(offering_plan_id, v_invite.offering_plan_id)
                    WHERE id = v_enrollment_id;
                ELSE
                    v_enrollment_id := NULL;
                    IF v_invite_offering_id IS NOT NULL THEN
                        SELECT e.id INTO v_enrollment_id
                        FROM public.enrollments e
                        JOIN public.offering_plans op ON op.id = e.offering_plan_id
                        WHERE (
                                e.user_id = auth.uid()
                                OR (v_unregistered_id IS NOT NULL AND e.unregistered_athlete_id = v_unregistered_id)
                              )
                          AND e.school_id = v_invite.school_id
                          AND e.status = 'active'
                          AND op.offering_id = v_invite_offering_id
                        ORDER BY e.created_at
                        LIMIT 1;
                    END IF;

                    IF v_enrollment_id IS NOT NULL THEN
                        UPDATE public.enrollments
                        SET offering_plan_id = v_invite.offering_plan_id,
                            team_id          = COALESCE(v_invite.team_id, team_id)
                        WHERE id = v_enrollment_id;
                    ELSE
                        INSERT INTO public.enrollments (
                            school_id, team_id, user_id, status, start_date, offering_plan_id
                        )
                        VALUES (
                            v_invite.school_id, v_invite.team_id, auth.uid(),
                            'active', CURRENT_DATE, v_invite.offering_plan_id
                        );
                    END IF;
                END IF;
            END IF;
        END IF;

        IF v_unregistered_id IS NOT NULL THEN
            SELECT public.migrate_unregistered_athlete_to_profile(
                v_unregistered_id, auth.uid(), NULL
            ) INTO v_migration_result;
        END IF;
    END IF;

    -- ── Coaches ───────────────────────────────────────────────────────────
    IF v_role = 'coach' THEN
        INSERT INTO public.school_staff (
            school_id, full_name, email, branch_id, coach_auth_id, status
        )
        SELECT v_invite.school_id, COALESCE(p.full_name, v_user_email),
               v_user_email, v_invite.branch_id, auth.uid(), 'active'
        FROM public.profiles p WHERE p.id = auth.uid()
        ON CONFLICT (email, school_id) DO UPDATE
            SET coach_auth_id = auth.uid(),
                status        = 'active',
                branch_id     = COALESCE(school_staff.branch_id, EXCLUDED.branch_id)
        RETURNING id INTO v_staff_id;

        IF v_invite.team_id IS NOT NULL AND v_staff_id IS NOT NULL THEN
            INSERT INTO public.team_coaches (team_id, coach_id, school_id)
            VALUES (v_invite.team_id, v_staff_id, v_invite.school_id)
            ON CONFLICT (team_id, coach_id) DO NOTHING;
        END IF;
    END IF;

    -- Queda registrado con el rol con que realmente se aceptó.
    UPDATE public.invitations
       SET status         = 'accepted',
           role_to_assign = v_role,
           child_name     = COALESCE(child_name, v_child_name)
     WHERE id = p_invite_id;
    RETURN true;
END;
$function$;

-- ─── 6) policies de comunicación (permisivas, se suman a las de admin) ──────

DROP POLICY IF EXISTS bot_ofertas_cm_select ON public.bot_ofertas;
CREATE POLICY bot_ofertas_cm_select ON public.bot_ofertas
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS bot_ofertas_cm_insert ON public.bot_ofertas;
CREATE POLICY bot_ofertas_cm_insert ON public.bot_ofertas
  FOR INSERT TO authenticated
  WITH CHECK (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS bot_ofertas_cm_update ON public.bot_ofertas;
CREATE POLICY bot_ofertas_cm_update ON public.bot_ofertas
  FOR UPDATE TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]))
  WITH CHECK (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS bot_ofertas_cm_delete ON public.bot_ofertas;
CREATE POLICY bot_ofertas_cm_delete ON public.bot_ofertas
  FOR DELETE TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));

DROP POLICY IF EXISTS bot_oferta_sesiones_cm_select ON public.bot_oferta_sesiones;
CREATE POLICY bot_oferta_sesiones_cm_select ON public.bot_oferta_sesiones
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS bot_oferta_sesiones_cm_insert ON public.bot_oferta_sesiones;
CREATE POLICY bot_oferta_sesiones_cm_insert ON public.bot_oferta_sesiones
  FOR INSERT TO authenticated
  WITH CHECK (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS bot_oferta_sesiones_cm_update ON public.bot_oferta_sesiones;
CREATE POLICY bot_oferta_sesiones_cm_update ON public.bot_oferta_sesiones
  FOR UPDATE TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]))
  WITH CHECK (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS bot_oferta_sesiones_cm_delete ON public.bot_oferta_sesiones;
CREATE POLICY bot_oferta_sesiones_cm_delete ON public.bot_oferta_sesiones
  FOR DELETE TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));

DROP POLICY IF EXISTS bot_oferta_bloqueos_cm_select ON public.bot_oferta_bloqueos;
CREATE POLICY bot_oferta_bloqueos_cm_select ON public.bot_oferta_bloqueos
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS bot_oferta_bloqueos_cm_insert ON public.bot_oferta_bloqueos;
CREATE POLICY bot_oferta_bloqueos_cm_insert ON public.bot_oferta_bloqueos
  FOR INSERT TO authenticated
  WITH CHECK (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS bot_oferta_bloqueos_cm_update ON public.bot_oferta_bloqueos;
CREATE POLICY bot_oferta_bloqueos_cm_update ON public.bot_oferta_bloqueos
  FOR UPDATE TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]))
  WITH CHECK (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS bot_oferta_bloqueos_cm_delete ON public.bot_oferta_bloqueos;
CREATE POLICY bot_oferta_bloqueos_cm_delete ON public.bot_oferta_bloqueos
  FOR DELETE TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));

DROP POLICY IF EXISTS bot_ofertas_ajustes_cm_select ON public.bot_ofertas_ajustes;
CREATE POLICY bot_ofertas_ajustes_cm_select ON public.bot_ofertas_ajustes
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS bot_ofertas_ajustes_cm_insert ON public.bot_ofertas_ajustes;
CREATE POLICY bot_ofertas_ajustes_cm_insert ON public.bot_ofertas_ajustes
  FOR INSERT TO authenticated
  WITH CHECK (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS bot_ofertas_ajustes_cm_update ON public.bot_ofertas_ajustes;
CREATE POLICY bot_ofertas_ajustes_cm_update ON public.bot_ofertas_ajustes
  FOR UPDATE TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]))
  WITH CHECK (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));

DROP POLICY IF EXISTS wa_anuncio_destino_cm_select ON public.whatsapp_anuncio_destino;
CREATE POLICY wa_anuncio_destino_cm_select ON public.whatsapp_anuncio_destino
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS wa_anuncio_destino_cm_insert ON public.whatsapp_anuncio_destino;
CREATE POLICY wa_anuncio_destino_cm_insert ON public.whatsapp_anuncio_destino
  FOR INSERT TO authenticated
  WITH CHECK (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS wa_anuncio_destino_cm_update ON public.whatsapp_anuncio_destino;
CREATE POLICY wa_anuncio_destino_cm_update ON public.whatsapp_anuncio_destino
  FOR UPDATE TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]))
  WITH CHECK (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS wa_anuncio_destino_cm_delete ON public.whatsapp_anuncio_destino;
CREATE POLICY wa_anuncio_destino_cm_delete ON public.whatsapp_anuncio_destino
  FOR DELETE TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));

-- whatsapp_anuncio_regla: las filas con school_id NULL son de la plataforma
-- (solo lectura); la CM lee y escribe las de su escuela.
DROP POLICY IF EXISTS wa_anuncio_regla_cm_select ON public.whatsapp_anuncio_regla;
CREATE POLICY wa_anuncio_regla_cm_select ON public.whatsapp_anuncio_regla
  FOR SELECT TO authenticated
  USING (school_id IS NULL OR school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS wa_anuncio_regla_cm_insert ON public.whatsapp_anuncio_regla;
CREATE POLICY wa_anuncio_regla_cm_insert ON public.whatsapp_anuncio_regla
  FOR INSERT TO authenticated
  WITH CHECK (school_id IS NOT NULL AND school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS wa_anuncio_regla_cm_update ON public.whatsapp_anuncio_regla;
CREATE POLICY wa_anuncio_regla_cm_update ON public.whatsapp_anuncio_regla
  FOR UPDATE TO authenticated
  USING (school_id IS NOT NULL AND school_id = ANY ((SELECT public.comms_school_ids())::uuid[]))
  WITH CHECK (school_id IS NOT NULL AND school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));
DROP POLICY IF EXISTS wa_anuncio_regla_cm_delete ON public.whatsapp_anuncio_regla;
CREATE POLICY wa_anuncio_regla_cm_delete ON public.whatsapp_anuncio_regla
  FOR DELETE TO authenticated
  USING (school_id IS NOT NULL AND school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));

-- Anuncios a familias: la CM publica a equipos de su escuela, firmando como
-- autora (coach_id = ella). Leer, editar y borrar los propios ya lo cubren
-- announcements_select_members / _update_own / _delete_own.
DROP POLICY IF EXISTS announcements_insert_cm ON public.announcements;
CREATE POLICY announcements_insert_cm ON public.announcements
  FOR INSERT TO authenticated
  WITH CHECK (
    coach_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.teams t
                 WHERE t.id = announcements.team_id
                   AND t.school_id = ANY ((SELECT public.comms_school_ids())::uuid[]))
  );

-- school_settings: la CM la lee como la lee cualquier familia (marca, nombre).
DROP POLICY IF EXISTS school_settings_select_cm ON public.school_settings;
CREATE POLICY school_settings_select_cm ON public.school_settings
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.comms_school_ids())::uuid[]));

-- ─── 7) D-CM3: la escuela puede exigir aprobación de admin a las campañas ────
ALTER TABLE public.whatsapp_settings
  ADD COLUMN IF NOT EXISTS campanas_cm_requiere_aprobacion boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.whatsapp_settings.campanas_cm_requiere_aprobacion IS
  'Si true, una community_manager arma campañas pero solo un admin las aprueba y envía (20261202195104).';

-- ─── 8) RPC de comunicación que solo dejaban pasar a la administración ───────
-- (definición VIVA; solo cambia el gate y, en el embudo, los montos)
-- wa_campana_aprobar: la CM aprueba y envía si la escuela no exige admin (§7).
CREATE OR REPLACE FUNCTION public.wa_campana_aprobar(p_campana_id uuid, p_por uuid, p_declaracion_version text, p_declaracion_texto text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    v_c     public.whatsapp_campanas%ROWTYPE;
    v_aj    public.whatsapp_campanas_ajustes%ROWTYPE;
    v_ver   text := NULLIF(btrim(COALESCE(p_declaracion_version, '')), '');
    v_txt   text := NULLIF(btrim(COALESCE(p_declaracion_texto, '')), '');
    v_ptxt  text;
    v_comp  jsonb;
    v_compradores text[] := '{}';
    v_email text;
    v_int   text[];
    v_br    uuid[];
    v_n     int;
    -- (2026-11-26) Filtro por anuncio: quien escribió por un anuncio (clic a WhatsApp) cuyo texto contiene alguna
    -- de `contiene` (o cualquiera si va vacío) y ninguna de `excluye`. Reemplaza a la audiencia clasificada.
    v_an     jsonb;
    v_an_si  text[] := '{}';
    v_an_no  text[] := '{}';
    v_cands  text[] := '{}';
    v_fuera  text[] := '{}';
    v_i      int;
BEGIN
    SELECT * INTO v_c FROM public.whatsapp_campanas WHERE id = p_campana_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'CAMPANA_NO_EXISTE' USING ERRCODE = 'P0002';
    END IF;
    IF v_c.estado <> 'borrador' THEN
        RAISE EXCEPTION 'CAMPANA_NO_ES_BORRADOR' USING ERRCODE = '55000';
    END IF;

    IF EXISTS (SELECT 1 FROM public.whatsapp_campanas_freno_global g WHERE g.pausada_at IS NOT NULL) THEN
        RAISE EXCEPTION 'CAMPANAS_EN_PAUSA_GLOBAL' USING ERRCODE = '55000';
    END IF;
    SELECT * INTO v_aj FROM public.whatsapp_campanas_ajustes WHERE school_id = v_c.school_id;
    IF NOT FOUND OR NOT v_aj.habilitadas OR v_aj.pausada_at IS NOT NULL THEN
        RAISE EXCEPTION 'CAMPANAS_DESHABILITADAS' USING ERRCODE = '55000';
    END IF;

    -- Quién aprueba: SOLO la administración de ESA escuela (sobre p_por: el caller es
    -- el service role). El administrador de plataforma ya no aprueba por la escuela.
    IF p_por IS NULL OR NOT (
           EXISTS (SELECT 1 FROM public.schools s WHERE s.id = v_c.school_id AND s.owner_id = p_por)
        OR EXISTS (SELECT 1 FROM public.school_members sm
                    WHERE sm.school_id = v_c.school_id AND sm.profile_id = p_por
                      AND sm.status = 'active' AND sm.role IN ('owner', 'admin', 'school_admin'))
        -- 20261202195104 (D-CM3): la community manager de ESA escuela aprueba y envía,
        -- salvo que la escuela exija que lo haga un administrador.
        OR (EXISTS (SELECT 1 FROM public.school_members sm
                     WHERE sm.school_id = v_c.school_id AND sm.profile_id = p_por
                       AND sm.status = 'active' AND sm.role = 'community_manager')
            AND NOT COALESCE((SELECT ws.campanas_cm_requiere_aprobacion
                                FROM public.whatsapp_settings ws
                               WHERE ws.integration_id = v_c.integration_id), false))) THEN
        RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
    END IF;

    -- La escuela aceptó la declaración al activar…
    IF NOT EXISTS (SELECT 1 FROM public.whatsapp_campanas_declaraciones d
                    WHERE d.school_id = v_c.school_id AND d.tipo = 'activacion') THEN
        RAISE EXCEPTION 'DECLARACION_DE_ACTIVACION_REQUERIDA' USING ERRCODE = '55000';
    END IF;
    -- …y acepta una por cada campaña, sea cual sea la base de consentimiento.
    IF v_ver IS NULL OR length(v_ver) > 40 OR v_txt IS NULL OR length(v_txt) NOT BETWEEN 20 AND 2000 THEN
        RAISE EXCEPTION 'DECLARACION_REQUERIDA' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.school_whatsapp_integrations i
                    WHERE i.id = v_c.integration_id AND i.school_id = v_c.school_id AND i.status = 'active') THEN
        RAISE EXCEPTION 'INTEGRACION_INACTIVA' USING ERRCODE = '55000';
    END IF;

    -- La plantilla tiene que estar APROBADA en Meta (espejo whatsapp_template_status, en la WABA
    -- actual de la integración): una plantilla en revisión o rechazada hace fallar cada envío, y
    -- los fallos cuentan para el freno. De ahí sale también el texto que queda en la declaración.
    SELECT t.components INTO v_comp
      FROM public.whatsapp_template_status t
      JOIN public.school_whatsapp_integrations i ON i.id = t.integration_id
     WHERE t.integration_id = v_c.integration_id AND t.name = v_c.plantilla AND t.language = v_c.idioma
       AND t.status = 'APPROVED' AND (i.waba_id IS NULL OR t.waba_id = i.waba_id);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'PLANTILLA_NO_APROBADA' USING ERRCODE = '55000';
    END IF;
    IF jsonb_typeof(v_comp) = 'array' THEN
        SELECT NULLIF(btrim(x->>'text'), '') INTO v_ptxt
          FROM jsonb_array_elements(v_comp) x
         WHERE upper(x->>'type') = 'BODY'
         LIMIT 1;
    END IF;
    v_ptxt := left(COALESCE(v_ptxt, v_c.plantilla), 4000);
    IF v_c.vence_at IS NOT NULL AND v_c.vence_at <= now() THEN
        RAISE EXCEPTION 'CAMPANA_VENCIDA' USING ERRCODE = '55000';
    END IF;

    v_int := ARRAY(SELECT jsonb_array_elements_text(
                       CASE WHEN jsonb_typeof(v_c.filtro->'intereses') = 'array' THEN v_c.filtro->'intereses'
                            ELSE '[]'::jsonb END));
    v_br  := ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(
                       CASE WHEN jsonb_typeof(v_c.filtro->'branch_ids') = 'array' THEN v_c.filtro->'branch_ids'
                            ELSE '[]'::jsonb END) x);
    v_an := CASE WHEN jsonb_typeof(v_c.filtro->'anuncio') = 'object' THEN v_c.filtro->'anuncio' END;
    IF v_an IS NOT NULL THEN
        v_an_si := ARRAY(SELECT lower(btrim(x)) FROM jsonb_array_elements_text(
                       CASE WHEN jsonb_typeof(v_an->'contiene') = 'array' THEN v_an->'contiene' ELSE '[]'::jsonb END) x
                     WHERE btrim(x) <> '');
        v_an_no := ARRAY(SELECT lower(btrim(x)) FROM jsonb_array_elements_text(
                       CASE WHEN jsonb_typeof(v_an->'excluye') = 'array' THEN v_an->'excluye' ELSE '[]'::jsonb END) x
                     WHERE btrim(x) <> '');
        -- El anuncio es el filtro: no se mezcla con intereses ni sedes de la audiencia clasificada.
        IF cardinality(v_int) > 0 OR cardinality(v_br) > 0 THEN
            RAISE EXCEPTION 'FILTRO_ANUNCIO_EXCLUSIVO' USING ERRCODE = '22023';
        END IF;
    END IF;
    -- Con la base «contacto previo» la campaña va a un interés concreto (o a quienes llegaron por un
    -- anuncio concreto), nunca a toda la lista.
    IF v_aj.base_consentimiento = 'contacto_previo_declarado' AND cardinality(v_int) = 0
       AND (v_an IS NULL OR cardinality(v_an_si) = 0) THEN
        RAISE EXCEPTION 'INTERES_REQUERIDO' USING ERRCODE = '22023';
    END IF;
    IF v_c.servicio_id IS NOT NULL THEN
        v_compradores := ARRAY(SELECT c.contact_wa_id FROM public.wa_compradores_de_servicio(v_c.school_id, v_c.servicio_id) c);
    END IF;

    IF v_an IS NOT NULL THEN
    v_cands := ARRAY(
        SELECT DISTINCT at.contact_wa_id
          FROM public.whatsapp_atribucion at
         WHERE at.integration_id = v_c.integration_id
           AND at.school_id = v_c.school_id
           AND at.contact_wa_id ~ '^[0-9]{6,20}$'
           -- Contacto previo: escribió por el anuncio dentro de la antigüedad máxima (en las dos bases).
           AND at.ultimo_at >= now() - make_interval(days => LEAST(v_aj.antiguedad_max_dias, 90))
           AND (cardinality(v_an_si) = 0 OR EXISTS (
                SELECT 1 FROM unnest(v_an_si) w
                 WHERE position(w IN lower(concat_ws(' ', at.primer_headline, at.primer_body, at.ultimo_headline))) > 0))
           AND NOT EXISTS (
                SELECT 1 FROM unnest(v_an_no) w
                 WHERE position(w IN lower(concat_ws(' ', at.primer_headline, at.primer_body, at.ultimo_headline))) > 0));
    -- Familias, staff e inscritos (los que la audiencia clasificada ya trae marcados), por lotes de 1000.
    v_i := 1;
    WHILE v_i <= cardinality(v_cands) LOOP
        v_fuera := v_fuera || ARRAY(SELECT e.contact_wa_id
                                      FROM public.wa_audiencia_excluidos(v_c.school_id, v_cands[v_i : v_i + 999]) e);
        v_i := v_i + 1000;
    END LOOP;

    INSERT INTO public.whatsapp_campana_envios (campana_id, integration_id, school_id, contact_wa_id)
    SELECT v_c.id, v_c.integration_id, v_c.school_id, w
      FROM unnest(v_cands) w
     WHERE w <> ALL (v_fuera)
       -- Excluido en la audiencia (baja, «no me interesa», marca manual…): sigue fuera.
       AND NOT EXISTS (SELECT 1 FROM public.whatsapp_audiencia a
                        WHERE a.integration_id = v_c.integration_id AND a.contact_wa_id = w AND a.excluido IS NOT NULL)
       AND (v_aj.base_consentimiento <> 'optin' OR public.wa_can_send_template(v_c.integration_id, w))
       AND public.wa_puede_recibir_promos(v_c.integration_id, w)
       AND (v_c.servicio_id IS NULL OR w <> ALL (v_compradores))
       AND NOT EXISTS (SELECT 1 FROM public.whatsapp_conversations wc
                        WHERE wc.integration_id = v_c.integration_id AND wc.contact_wa_id = w
                          AND wc.contact_kind IN ('personal', 'negocio', 'otro_club', 'plataforma', 'equipo',
                                                  'staff', 'familia', 'familia_sin_cuenta'))
    ON CONFLICT (campana_id, contact_wa_id) DO NOTHING;
    ELSE
    INSERT INTO public.whatsapp_campana_envios (campana_id, integration_id, school_id, contact_wa_id)
    SELECT v_c.id, a.integration_id, a.school_id, a.contact_wa_id
      FROM public.whatsapp_audiencia a
     WHERE a.integration_id = v_c.integration_id
       AND a.school_id = v_c.school_id
       AND a.excluido IS NULL
       AND (cardinality(v_int) = 0 OR a.intereses && v_int)
       AND (cardinality(v_br) = 0 OR a.branch_id = ANY (v_br))
       -- Contacto previo: solo quien escribió dentro de la antigüedad máxima.
       AND (v_aj.base_consentimiento <> 'contacto_previo_declarado'
            OR a.ultimo_entrante_at >= now() - make_interval(days => LEAST(v_aj.antiguedad_max_dias, 90)))
       -- Opt-in: solo con consentimiento vigente.
       AND (v_aj.base_consentimiento <> 'optin'
            OR public.wa_can_send_template(a.integration_id, a.contact_wa_id))
       -- Sin baja total, sin baja de promociones y sin bloqueo.
       AND public.wa_puede_recibir_promos(a.integration_id, a.contact_wa_id)
       -- Quien ya pagó o abonó el servicio que vende la campaña no la recibe.
       AND (v_c.servicio_id IS NULL OR a.contact_wa_id <> ALL (v_compradores))
       AND NOT EXISTS (SELECT 1 FROM public.whatsapp_conversations wc
                        WHERE wc.integration_id = a.integration_id AND wc.contact_wa_id = a.contact_wa_id
                          AND wc.contact_kind IN ('personal', 'negocio', 'otro_club', 'plataforma', 'equipo',
                                                  'staff', 'familia', 'familia_sin_cuenta'))
    ON CONFLICT (campana_id, contact_wa_id) DO NOTHING;
    END IF;
    GET DIAGNOSTICS v_n = ROW_COUNT;

    IF v_n = 0 THEN
        RETURN 0;   -- nadie cumple: sigue en borrador y no queda declaración
    END IF;

    UPDATE public.whatsapp_campanas
       SET estado = 'aprobada', destinatarios = v_n, aprobada_por = p_por, aprobada_at = now(),
           declaracion_version = v_ver, updated_at = now()
     WHERE id = v_c.id;

    SELECT COALESCE(NULLIF(btrim(pr.email), ''), p_por::text) INTO v_email FROM public.profiles pr WHERE pr.id = p_por;
    INSERT INTO public.whatsapp_campanas_declaraciones
        (school_id, campana_id, tipo, version, texto, aceptada_por, aceptada_por_email,
         plantilla, plantilla_texto, destinatarios)
    VALUES (v_c.school_id, v_c.id, 'campana', v_ver, v_txt, p_por, COALESCE(v_email, p_por::text),
            v_c.plantilla, v_ptxt, v_n);

    RETURN v_n;
END;
$function$;

-- wa_embudo_anuncios: la CM entra (comms_school_ids) pero recibe monto NULL y
-- pagos_por_motivo sin la clave 'monto' (D-CM4), aunque llame la RPC directo.
CREATE OR REPLACE FUNCTION public.wa_embudo_anuncios(p_school_id uuid, p_desde date, p_hasta date, p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(es_total boolean, source_id text, source_type text, headline text, body text, source_url text, media_url text, conversaciones integer, de_historial integer, contestaron integer, separaron_o_agendaron integer, pagaron integer, monto numeric, pagos_por_motivo jsonb, asistieron integer, matriculados integer, volvieron integer, primera_conversacion timestamp with time zone, ultima_conversacion timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
    v_uid   uuid := auth.uid();
    v_desde timestamptz;
    v_hasta timestamptz;
    -- 20261202195104 (D-CM4): la community manager ve conteos, no recaudo.
    v_montos boolean;
BEGIN
    IF p_school_id IS NULL OR p_desde IS NULL OR p_hasta IS NULL
       OR p_hasta < p_desde OR (p_hasta - p_desde) > 400 THEN
        RAISE EXCEPTION 'RANGO_INVALIDO' USING ERRCODE = '22023';
    END IF;

    IF v_uid IS NULL OR NOT COALESCE(
           p_school_id = ANY (public.comms_school_ids())
        OR EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.profile_id = v_uid AND pa.is_active),
        false) THEN
        RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
    END IF;

    v_montos := p_school_id = ANY (public.user_admin_school_ids())
             OR EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.profile_id = v_uid AND pa.is_active);

    IF p_branch_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.school_branches b WHERE b.id = p_branch_id AND b.school_id = p_school_id
    ) THEN
        RAISE EXCEPTION 'SEDE_INVALIDA' USING ERRCODE = '22023';
    END IF;

    v_desde := p_desde::timestamp AT TIME ZONE 'America/Bogota';
    v_hasta := (p_hasta + 1)::timestamp AT TIME ZONE 'America/Bogota';

    RETURN QUERY
    WITH conv AS (
        SELECT a.conversation_id, a.primer_source_id AS sid, a.primer_at, a.primer_historial,
               a.integration_id, a.contact_wa_id
          FROM public.whatsapp_atribucion a
         WHERE a.school_id = p_school_id
           AND a.primer_at >= v_desde AND a.primer_at < v_hasta
    ),
    lds AS (
        SELECT c.conversation_id, l.id AS lead_id, l.branch_id,
               (l.trial_slot_id IS NOT NULL OR l.cupo_separado_slot_id IS NOT NULL) AS separo,
               CASE WHEN l.source_detail->>'asistencia' = 'asistio' THEN true
                    WHEN l.source_detail->>'asistencia' = 'no_vino' THEN false
                    ELSE COALESCE(l.source_detail->>'etapa' = 'asistio', false)
                         OR COALESCE(l.source_detail ? 'asistio_at', false)
               END AS asistio,
               (l.status = 'converted' OR l.converted_enrollment_id IS NOT NULL) AS matriculado
          FROM conv c
          JOIN public.school_signup_leads l
            ON l.school_id = p_school_id
           AND l.source_detail->>'conversation_id' = c.conversation_id::text
    ),
    cola AS (
        SELECT c.conversation_id, q.id AS queue_id, q.result_type, q.result_ref_id
          FROM conv c
          JOIN public.whatsapp_inbound_queue q
            ON q.school_id = p_school_id
           AND q.integration_id = c.integration_id
           AND q.wa_phone_number = c.contact_wa_id
           AND q.created_at >= c.primer_at
    ),
    pag_ids AS (
        SELECT l.conversation_id, p.id AS payment_id
          FROM lds l
          JOIN public.payments p ON p.signup_lead_id = l.lead_id AND p.school_id = p_school_id
        UNION
        SELECT q.conversation_id, w.payment_id
          FROM cola q
          JOIN public.wa_cobros_desde_comprobante w ON w.queue_id = q.queue_id AND w.school_id = p_school_id
        UNION
        SELECT q.conversation_id, p.id
          FROM cola q
          JOIN public.payments p
            ON p.id = q.result_ref_id
           AND p.school_id = p_school_id
           AND p.payment_category IS DISTINCT FROM 'mensualidad'
         WHERE q.result_type IN ('payment_receipt', 'payment_link')
    ),
    pag AS (
        SELECT x.conversation_id, p.id AS payment_id, p.status, p.branch_id,
               COALESCE(NULLIF(btrim(p.payment_category), ''), 'otro') AS motivo,
               s.id AS servicio_id, s.name AS servicio,
               CASE p.status
                    WHEN 'paid'    THEN COALESCE(NULLIF(p.amount_paid, 0), p.amount, 0)
                    WHEN 'partial' THEN COALESCE(p.amount_paid, 0)
                    ELSE 0
               END AS cobrado
          FROM pag_ids x
          JOIN public.payments p ON p.id = x.payment_id
          LEFT JOIN public.wa_cobros_desde_comprobante w ON w.payment_id = p.id AND w.fuente = 'tournament_item'
          LEFT JOIN public.school_tournament_items s ON s.id = w.fuente_id
         WHERE p.status IN ('pending', 'overdue', 'awaiting_approval', 'partial', 'paid')
    ),
    lds_conv AS (
        SELECT l.conversation_id,
               bool_or(l.separo) AS separo, bool_or(l.asistio) AS asistio, bool_or(l.matriculado) AS matriculado,
               bool_or(l.branch_id = p_branch_id) AS en_sede
          FROM lds l
         GROUP BY l.conversation_id
    ),
    pag_conv AS (
        SELECT g.conversation_id,
               bool_or(g.status IN ('awaiting_approval', 'partial', 'paid')) AS mando,
               bool_or(g.status IN ('partial', 'paid')) AS pago,
               bool_or(g.branch_id = p_branch_id) AS en_sede
          FROM pag g
         GROUP BY g.conversation_id
    ),
    por_conv AS (
        SELECT c.conversation_id, c.sid, c.primer_at, c.primer_historial,
               (lc.conversation_id IS NOT NULL)                              AS contesto,
               (COALESCE(lc.separo, false) OR COALESCE(pc.mando, false))     AS separo,
               COALESCE(pc.pago, false)                                      AS pago,
               COALESCE(lc.asistio, false)                                   AS asistio,
               COALESCE(lc.matriculado, false)                               AS matriculado
          FROM conv c
          LEFT JOIN lds_conv lc ON lc.conversation_id = c.conversation_id
          LEFT JOIN pag_conv pc ON pc.conversation_id = c.conversation_id
         WHERE p_branch_id IS NULL
            OR COALESCE(lc.en_sede, false)
            OR COALESCE(pc.en_sede, false)
    ),
    aprobados AS (
        SELECT pc.sid, g.conversation_id, g.payment_id, g.motivo, g.servicio_id, g.servicio, g.cobrado
          FROM pag g
          JOIN por_conv pc ON pc.conversation_id = g.conversation_id
         WHERE g.status IN ('partial', 'paid')
    ),
    -- Un cobro ligado a dos conversaciones suma una sola vez (por anuncio y en el total).
    aprobados_sid AS (
        SELECT DISTINCT ON (ap.sid, ap.payment_id) ap.*
          FROM aprobados ap
         ORDER BY ap.sid, ap.payment_id
    ),
    aprobados_tot AS (
        SELECT DISTINCT ON (ap.payment_id) ap.*
          FROM aprobados ap
         ORDER BY ap.payment_id, ap.sid
    ),
    por_anuncio AS (
        SELECT pc.sid,
               count(*)::int                                   AS conversaciones,
               count(*) FILTER (WHERE pc.primer_historial)::int AS de_historial,
               count(*) FILTER (WHERE pc.contesto)::int         AS contestaron,
               count(*) FILTER (WHERE pc.separo)::int           AS separaron,
               count(*) FILTER (WHERE pc.pago)::int             AS pagaron,
               count(*) FILTER (WHERE pc.asistio)::int          AS asistieron,
               count(*) FILTER (WHERE pc.matriculado)::int      AS matriculados,
               min(pc.primer_at)                               AS primera,
               max(pc.primer_at)                               AS ultima
          FROM por_conv pc
         GROUP BY pc.sid
    ),
    monto_sid AS (
        SELECT ap.sid, sum(ap.cobrado) AS monto FROM aprobados_sid ap GROUP BY ap.sid
    ),
    motivo_sid AS (
        SELECT m.sid,
               jsonb_agg(jsonb_build_object(
                   'motivo', m.motivo, 'servicio_id', m.servicio_id, 'servicio', m.servicio,
                   'conversaciones', m.conversaciones, 'pagos', m.pagos, 'monto', m.monto)
                   ORDER BY m.monto DESC, m.motivo) AS detalle
          FROM (
              SELECT ap.sid, ap.motivo, ap.servicio_id, ap.servicio,
                     count(DISTINCT ap.conversation_id)::int AS conversaciones,
                     count(*)::int                           AS pagos,
                     sum(ap.cobrado)                         AS monto
                FROM aprobados_sid ap
               GROUP BY ap.sid, ap.motivo, ap.servicio_id, ap.servicio
          ) m
         GROUP BY m.sid
    ),
    motivo_tot AS (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
                   'motivo', m.motivo, 'servicio_id', m.servicio_id, 'servicio', m.servicio,
                   'conversaciones', m.conversaciones, 'pagos', m.pagos, 'monto', m.monto)
                   ORDER BY m.monto DESC, m.motivo), '[]'::jsonb) AS detalle
          FROM (
              SELECT ap.motivo, ap.servicio_id, ap.servicio,
                     count(DISTINCT ap.conversation_id)::int AS conversaciones,
                     count(*)::int                           AS pagos,
                     sum(ap.cobrado)                         AS monto
                FROM aprobados_tot ap
               GROUP BY ap.motivo, ap.servicio_id, ap.servicio
          ) m
    ),
    meta AS (
        SELECT DISTINCT ON (a.primer_source_id)
               a.primer_source_id AS sid, a.primer_source_type AS source_type, a.primer_headline AS headline,
               a.primer_body AS body, a.primer_source_url AS source_url, a.primer_media_url AS media_url
          FROM public.whatsapp_atribucion a
          JOIN por_conv pc ON pc.conversation_id = a.conversation_id
         ORDER BY a.primer_source_id, a.primer_at DESC
    ),
    vol AS (
        SELECT a.ultimo_source_id AS sid,
               count(*)::int AS n,
               (array_agg(a.ultimo_source_type ORDER BY a.ultimo_at DESC))[1] AS source_type,
               (array_agg(a.ultimo_headline    ORDER BY a.ultimo_at DESC))[1] AS headline,
               (array_agg(a.ultimo_source_url  ORDER BY a.ultimo_at DESC))[1] AS source_url
          FROM public.whatsapp_atribucion a
         WHERE a.school_id = p_school_id
           AND a.ultimo_at >= v_desde AND a.ultimo_at < v_hasta
           AND a.ultimo_source_id <> a.primer_source_id
           AND (p_branch_id IS NULL OR EXISTS (
                SELECT 1 FROM public.school_signup_leads l
                 WHERE l.school_id = p_school_id
                   AND l.branch_id = p_branch_id
                   AND l.source_detail->>'conversation_id' = a.conversation_id::text))
         GROUP BY a.ultimo_source_id
    ),
    ids AS (
        SELECT pa.sid FROM por_anuncio pa
        UNION
        SELECT v.sid FROM vol v
    )
    SELECT false                                         AS es_total,
           i.sid                                         AS source_id,
           COALESCE(me.source_type, v.source_type)       AS source_type,
           COALESCE(me.headline, v.headline)             AS headline,
           me.body                                       AS body,
           COALESCE(me.source_url, v.source_url)         AS source_url,
           me.media_url                                  AS media_url,
           COALESCE(pa.conversaciones, 0)                AS conversaciones,
           COALESCE(pa.de_historial, 0)                  AS de_historial,
           COALESCE(pa.contestaron, 0)                   AS contestaron,
           COALESCE(pa.separaron, 0)                     AS separaron_o_agendaron,
           COALESCE(pa.pagaron, 0)                       AS pagaron,
           CASE WHEN v_montos THEN COALESCE(ms.monto, 0) END::numeric AS monto,
           CASE WHEN v_montos THEN COALESCE(mo.detalle, '[]'::jsonb) ELSE (SELECT COALESCE(jsonb_agg(e - 'monto'), '[]'::jsonb) FROM jsonb_array_elements(COALESCE(mo.detalle, '[]'::jsonb)) e) END AS pagos_por_motivo,
           COALESCE(pa.asistieron, 0)                    AS asistieron,
           COALESCE(pa.matriculados, 0)                  AS matriculados,
           COALESCE(v.n, 0)                              AS volvieron,
           pa.primera                                    AS primera_conversacion,
           pa.ultima                                     AS ultima_conversacion
      FROM ids i
      LEFT JOIN por_anuncio pa ON pa.sid = i.sid
      LEFT JOIN meta        me ON me.sid = i.sid
      LEFT JOIN vol         v  ON v.sid  = i.sid
      LEFT JOIN monto_sid   ms ON ms.sid = i.sid
      LEFT JOIN motivo_sid  mo ON mo.sid = i.sid
    UNION ALL
    SELECT true, NULL, NULL, NULL, NULL, NULL, NULL,
           (SELECT count(*)::int FROM por_conv),
           (SELECT count(*) FILTER (WHERE pc.primer_historial)::int FROM por_conv pc),
           (SELECT count(*) FILTER (WHERE pc.contesto)::int FROM por_conv pc),
           (SELECT count(*) FILTER (WHERE pc.separo)::int FROM por_conv pc),
           (SELECT count(*) FILTER (WHERE pc.pago)::int FROM por_conv pc),
           CASE WHEN v_montos THEN (SELECT COALESCE(sum(ap.cobrado), 0)::numeric FROM aprobados_tot ap) END,
           (SELECT CASE WHEN v_montos THEN mt.detalle ELSE (SELECT COALESCE(jsonb_agg(e - 'monto'), '[]'::jsonb) FROM jsonb_array_elements(COALESCE(mt.detalle, '[]'::jsonb)) e) END FROM motivo_tot mt),
           (SELECT count(*) FILTER (WHERE pc.asistio)::int FROM por_conv pc),
           (SELECT count(*) FILTER (WHERE pc.matriculado)::int FROM por_conv pc),
           (SELECT COALESCE(sum(v.n), 0)::int FROM vol v),
           (SELECT min(pc.primer_at) FROM por_conv pc),
           (SELECT max(pc.primer_at) FROM por_conv pc)
    ORDER BY 1, 8 DESC, 17 DESC, 2;
END;
$function$;

COMMIT;
