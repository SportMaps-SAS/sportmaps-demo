-- =============================================================================
-- 20261127130507_wa_identidades_del_telefono.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-11-27   Versión anterior: 20261127130504
-- Objetivo: que un teléfono no se resuelva a UNA sola identidad cuando la
-- familia tiene varias (caso Monster 11-18, María Paula / Sara Valentina).
-- Revisión adversarial 2026-11-27 (menores de _wa_identidades_por_telefono)
-- y tercera auditoría (paso 1 sin volver «ambiguo» un número identificado)
-- incorporadas. Cuarta auditoría (H4): el hijo por parent_phone_temp solo
-- cuenta si NO tiene acudiente con cuenta (c.parent_id IS NULL); medido en
-- prod el 11-27 antes de cambiarlo (ver informe de pagos seguros v4).
--
--   1. _wa_identidades_por_telefono(escuela, celular10): las identidades del
--      teléfono CON RELACIÓN A ESA ESCUELA — perfiles (miembro activo, hijo en
--      la escuela o con inscripción/cobros en ella, inscripción o cobros
--      propios, ficha ligada), hijos (de la escuela, o con school_id NULL pero
--      inscripción o cobros en ella, o con parent_phone_temp = ese teléfono) y
--      fichas sin cuenta con ese guardian_phone/phone — más las llaves para
--      buscar cobros y la bandera `varias_identidades`. Solo lectura.
--      · Un hijo con school_id NULL SIN rastro en la escuela ya no vuelve
--        «perfil» a su acudiente (daba varias_identidades falsos).
--      · Ligera: corre en cada mensaje entrante. Cada búsqueda por teléfono usa
--        su índice de expresión (idx_profiles_tel10, idx_children_tel10,
--        idx_unreg_athletes_tel_acudiente / _tel_atleta) con la MISMA expresión
--        y el mismo predicado parcial.
--      · Datos mínimos: id y nombre (para preguntarle a la familia por quién
--        paga); sin rol, sin acudiente, sin hijos de otras escuelas.
--
--   2. wa_identify_by_phone (última versión: 20261025205953, la viva el 11-27):
--      · paso 1 (acudiente): la regla de siempre decide primero (tercera
--        auditoría: un número hoy identificado NO cambia ni se vuelve
--        «ambiguo»). Solo si no encuentra a nadie se prueba un acudiente cuyo
--        hijo tiene school_id NULL con inscripción o cobros en ESTA escuela, y
--        solo si es uno. Las demás identidades van como información.
--      · TODAS las respuestas con celular válido llevan además
--        `varias_identidades` (bool) e `identidades` (jsonb). Aditivo: los
--        llamadores leen `estado` y `parent_id`, que no cambian.
--
--   `varias_identidades` = hay cobros de la familia bajo más de una llave: el
--   teléfono es de más de un perfil, o hay perfil + ficha sin cuenta, o más de
--   una ficha sin cuenta. Un comprobante NO debe aplicarse a «el único
--   pendiente» de un perfil sin preguntar.
--
-- NO APLICADA. Ensayo: scratchpad/pagos/ensayo_pagos_seguros_v3.sql (ROLLBACK).
-- =============================================================================
-- Recordatorios (CLAUDE.md): search_path fijo; GRANT/REVOKE explícitos.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public._wa_identidades_por_telefono(p_school_id uuid, p_tel text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
WITH perfiles AS (
    -- idx_profiles_tel10: misma expresión + phone IS NOT NULL.
    SELECT p.id, p.full_name
      FROM public.profiles p
     WHERE p_tel IS NOT NULL
       AND p.phone IS NOT NULL
       AND right(regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g'), 10) = p_tel
       AND (
             EXISTS (SELECT 1 FROM public.school_members sm
                      WHERE sm.profile_id = p.id AND sm.school_id = p_school_id AND sm.status = 'active')
          OR EXISTS (SELECT 1 FROM public.children c
                      WHERE c.parent_id = p.id AND c.is_active
                        AND (c.school_id = p_school_id
                             OR (c.school_id IS NULL AND (
                                   EXISTS (SELECT 1 FROM public.enrollments e
                                            WHERE e.child_id = c.id AND e.school_id = p_school_id)
                                OR EXISTS (SELECT 1 FROM public.payments pay
                                            WHERE pay.child_id = c.id AND pay.school_id = p_school_id)))))
          OR EXISTS (SELECT 1 FROM public.enrollments e
                      WHERE e.user_id = p.id AND e.school_id = p_school_id)
          OR EXISTS (SELECT 1 FROM public.payments pay
                      WHERE pay.school_id = p_school_id AND (pay.parent_id = p.id OR pay.user_id = p.id))
          OR EXISTS (SELECT 1 FROM public.unregistered_athletes ua
                      WHERE ua.linked_profile_id = p.id AND ua.school_id = p_school_id)
       )
),
hijos AS (
    -- De los perfiles: los de la escuela o los sin escuela con rastro en ella.
    SELECT c.id, c.full_name
      FROM public.children c
     WHERE c.is_active
       AND c.parent_id IN (SELECT id FROM perfiles)
       AND (c.school_id = p_school_id
            OR (c.school_id IS NULL AND (
                  EXISTS (SELECT 1 FROM public.enrollments e WHERE e.child_id = c.id AND e.school_id = p_school_id)
               OR EXISTS (SELECT 1 FROM public.payments pay WHERE pay.child_id = c.id AND pay.school_id = p_school_id))))
    UNION
    -- Con el teléfono del acudiente SIN CUENTA (idx_children_tel10). H4
    -- (cuarta auditoría, atacante): solo hijos SIN acudiente con cuenta
    -- (parent_id IS NULL). Un usuario cualquiera podía crear un hijo propio con
    -- el celular de otra familia en parent_phone_temp y colarse como «de la
    -- familia» (candidatos del mover, pendientes del bot). Los hijos con
    -- acudiente con cuenta entran por su perfil (rama de arriba).
    SELECT c.id, c.full_name
      FROM public.children c
     WHERE p_tel IS NOT NULL
       AND c.school_id = p_school_id
       AND c.parent_id IS NULL
       AND c.parent_phone_temp IS NOT NULL
       AND right(regexp_replace(coalesce(c.parent_phone_temp, ''), '[^0-9]', '', 'g'), 10) = p_tel
       AND c.is_active
),
fichas AS (
    -- Sin cuenta, por teléfono (idx_unreg_athletes_tel_acudiente / _tel_atleta).
    SELECT ua.id, ua.full_name, false AS ligada
      FROM public.unregistered_athletes ua
     WHERE p_tel IS NOT NULL AND ua.school_id = p_school_id AND ua.linked_profile_id IS NULL
       AND right(regexp_replace(coalesce(ua.guardian_phone, ''), '[^0-9]', '', 'g'), 10) = p_tel
       AND ua.is_active
    UNION
    SELECT ua.id, ua.full_name, false
      FROM public.unregistered_athletes ua
     WHERE p_tel IS NOT NULL AND ua.school_id = p_school_id AND ua.linked_profile_id IS NULL
       AND right(regexp_replace(coalesce(ua.phone, ''), '[^0-9]', '', 'g'), 10) = p_tel
       AND ua.is_active
    UNION
    -- Ligadas a uno de los perfiles (idx_unregistered_athletes_linked): misma persona,
    -- pero sus cobros viejos pueden estar bajo la ficha.
    SELECT ua.id, ua.full_name, true
      FROM public.unregistered_athletes ua
     WHERE ua.school_id = p_school_id
       AND ua.linked_profile_id IN (SELECT id FROM perfiles)
       AND ua.is_active
),
n AS (
    SELECT (SELECT count(*) FROM perfiles)                          AS cuentas,
           (SELECT count(DISTINCT id) FROM fichas WHERE NOT ligada) AS fichas_sueltas
)
SELECT jsonb_build_object(
    'cuentas',  n.cuentas,
    'perfiles', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'nombre', full_name) ORDER BY full_name, id) FROM perfiles), '[]'::jsonb),
    'hijos',    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'nombre', full_name) ORDER BY full_name, id) FROM hijos), '[]'::jsonb),
    'fichas',   COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'nombre', f.full_name) ORDER BY f.full_name, f.id)
                            FROM (SELECT DISTINCT id, full_name FROM fichas) f), '[]'::jsonb),
    'llaves', jsonb_build_object(
        'parent_ids',       COALESCE((SELECT jsonb_agg(id) FROM perfiles), '[]'::jsonb),
        'child_ids',        COALESCE((SELECT jsonb_agg(id) FROM hijos), '[]'::jsonb),
        'unregistered_ids', COALESCE((SELECT jsonb_agg(DISTINCT id) FROM fichas), '[]'::jsonb)),
    'varias_identidades', n.cuentas > 1
                          OR (n.cuentas >= 1 AND n.fichas_sueltas >= 1)
                          OR n.fichas_sueltas > 1
)
FROM n;
$$;

-- Solo la llaman funciones SECURITY DEFINER (expone nombres por teléfono).
REVOKE ALL ON FUNCTION public._wa_identidades_por_telefono(uuid, text) FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- wa_identify_by_phone: copia de la viva (20261025205953) con los dos cambios.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.wa_identify_by_phone(p_integration_id uuid, p_contact_wa_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_school_id   uuid;
    v_tel         text;
    v_ids         uuid[];
    v_parent_id   uuid;
    v_es_familia  boolean;
    v_conv_parent uuid;
    v_conv_ident  boolean;
    v_ident       public.whatsapp_identifications%ROWTYPE;
    v_identidades jsonb;
    v_extra       jsonb;
    v_ids2        uuid[];
BEGIN
    SELECT school_id INTO v_school_id
    FROM public.school_whatsapp_integrations
    WHERE id = p_integration_id;

    IF v_school_id IS NULL THEN
        RETURN jsonb_build_object('estado', 'desconocido', 'motivo', 'integracion_inexistente');
    END IF;

    v_tel := public.wa_celular_remitente_co(p_contact_wa_id);

    IF v_tel IS NULL THEN
        RETURN jsonb_build_object('estado', 'desconocido', 'motivo', 'no_es_celular');
    END IF;

    -- (20261127130507) Las identidades del teléfono en esta escuela, en cada respuesta.
    v_identidades := public._wa_identidades_por_telefono(v_school_id, v_tel);
    v_extra := jsonb_build_object(
        'varias_identidades', COALESCE((v_identidades ->> 'varias_identidades')::boolean, false),
        'identidades', v_identidades);

    -- Paso 1, acudiente: un hijo activo de la escuela (igual que la viva).
    SELECT array_agg(DISTINCT p.id) INTO v_ids
    FROM public.profiles p
    WHERE p.phone IS NOT NULL
      AND right(regexp_replace(coalesce(p.phone,''), '[^0-9]', '', 'g'), 10) = v_tel
      AND EXISTS (
            SELECT 1 FROM public.children c
            WHERE c.parent_id = p.id
              AND c.school_id = v_school_id
              AND c.is_active
      );

    -- Atleta adulto (bug 5 del informe 2026-10-13): solo si ningún acudiente
    -- tiene el número, para no volver 'ambiguo' el número de una familia que
    -- comparte celular con su hijo mayor de edad.
    IF coalesce(array_length(v_ids, 1), 0) = 0 THEN
        SELECT array_agg(DISTINCT p.id) INTO v_ids
        FROM public.profiles p
        WHERE p.phone IS NOT NULL
          AND right(regexp_replace(coalesce(p.phone,''), '[^0-9]', '', 'g'), 10) = v_tel
          AND (
                EXISTS (SELECT 1 FROM public.school_members sm
                         WHERE sm.profile_id = p.id AND sm.school_id = v_school_id
                           AND sm.role = 'athlete' AND sm.status = 'active')
             OR EXISTS (SELECT 1 FROM public.enrollments e
                         WHERE e.user_id = p.id AND e.child_id IS NULL AND e.school_id = v_school_id
                           AND e.status IN ('active', 'pending'))
             OR EXISTS (SELECT 1 FROM public.unregistered_athletes ua
                         WHERE ua.linked_profile_id = p.id AND ua.school_id = v_school_id AND ua.is_active)
          );
    END IF;

    -- (20261127130507) Solo si la regla de siempre no encontró a NADIE: un
    -- acudiente cuyo hijo tiene school_id NULL pero inscripción o cobros en esta
    -- escuela, y solo si es UNO. Así ningún número que hoy queda identificado
    -- (o identificado como atleta) cambia de decisión ni se vuelve 'ambiguo';
    -- las demás identidades van en `identidades` como información.
    IF coalesce(array_length(v_ids, 1), 0) = 0 THEN
        SELECT array_agg(DISTINCT p.id) INTO v_ids2
        FROM public.profiles p
        WHERE p.phone IS NOT NULL
          AND right(regexp_replace(coalesce(p.phone,''), '[^0-9]', '', 'g'), 10) = v_tel
          AND EXISTS (
                SELECT 1 FROM public.children c
                WHERE c.parent_id = p.id AND c.is_active AND c.school_id IS NULL
                  AND (EXISTS (SELECT 1 FROM public.enrollments e
                                WHERE e.child_id = c.id AND e.school_id = v_school_id)
                       OR EXISTS (SELECT 1 FROM public.payments pay
                                   WHERE pay.child_id = c.id AND pay.school_id = v_school_id))
          );
        IF coalesce(array_length(v_ids2, 1), 0) = 1 THEN
            v_ids := v_ids2;
        END IF;
    END IF;

    -- Número del equipo en el perfil de otra persona.
    IF coalesce(array_length(v_ids, 1), 0) = 1 AND EXISTS (
        SELECT 1
        FROM public.school_members sm
        JOIN public.profiles s ON s.id = sm.profile_id
        WHERE sm.school_id = v_school_id
          AND sm.status = 'active'
          AND sm.role NOT IN ('parent', 'athlete')
          AND sm.profile_id <> v_ids[1]
          AND right(regexp_replace(coalesce(s.phone,''), '[^0-9]', '', 'g'), 10) = v_tel
    ) THEN
        UPDATE public.whatsapp_conversations wc
           SET parent_id = NULL, identified = false, updated_at = now()
         WHERE wc.integration_id = p_integration_id
           AND wc.contact_wa_id = p_contact_wa_id
           AND wc.identified
           AND NOT EXISTS (
                SELECT 1
                FROM public.whatsapp_identifications i
                JOIN public.profiles pv ON pv.id = wc.parent_id
                WHERE i.integration_id = p_integration_id
                  AND i.contact_wa_id = p_contact_wa_id
                  AND i.verified_at IS NOT NULL
                  AND i.email IS NOT NULL
                  AND lower(pv.email) = lower(i.email)
           );
        RETURN jsonb_build_object('estado', 'ambiguo', 'motivo', 'numero_de_personal') || v_extra;
    END IF;

    IF coalesce(array_length(v_ids, 1), 0) > 1 THEN
        UPDATE public.whatsapp_conversations wc
           SET parent_id = NULL, identified = false, updated_at = now()
         WHERE wc.integration_id = p_integration_id
           AND wc.contact_wa_id = p_contact_wa_id
           AND wc.identified
           AND NOT EXISTS (
                SELECT 1
                FROM public.whatsapp_identifications i
                JOIN public.profiles pv ON pv.id = wc.parent_id
                WHERE i.integration_id = p_integration_id
                  AND i.contact_wa_id = p_contact_wa_id
                  AND i.verified_at IS NOT NULL
                  AND i.email IS NOT NULL
                  AND lower(pv.email) = lower(i.email)
           );
        RETURN jsonb_build_object('estado', 'ambiguo', 'motivo', 'varias_cuentas_mismo_numero') || v_extra;
    END IF;

    IF coalesce(array_length(v_ids, 1), 0) = 1 THEN
        v_parent_id := v_ids[1];

        SELECT * INTO v_ident
        FROM public.whatsapp_identifications
        WHERE integration_id = p_integration_id AND contact_wa_id = p_contact_wa_id
        FOR UPDATE;

        IF FOUND AND v_ident.revinculacion_de IS NOT NULL AND v_ident.verified_at IS NULL THEN
            IF v_parent_id = v_ident.revinculacion_de THEN
                UPDATE public.whatsapp_identifications
                   SET revinculacion_de = NULL, otp_hash = NULL, otp_expires_at = NULL,
                       attempts = 0, updated_at = now()
                 WHERE id = v_ident.id;
            ELSE
                IF v_ident.parent_id IS DISTINCT FROM v_parent_id THEN
                    UPDATE public.whatsapp_identifications
                       SET parent_id = v_parent_id, email = NULL, otp_hash = NULL,
                           otp_expires_at = NULL, attempts = 0, updated_at = now()
                     WHERE id = v_ident.id;
                END IF;
                RETURN jsonb_build_object('estado', 'revinculacion_pendiente') || v_extra;
            END IF;
        END IF;

        SELECT parent_id, identified INTO v_conv_parent, v_conv_ident
        FROM public.whatsapp_conversations
        WHERE integration_id = p_integration_id AND contact_wa_id = p_contact_wa_id
        FOR UPDATE;

        IF coalesce(v_conv_ident, false) AND v_conv_parent IS NOT NULL AND v_conv_parent <> v_parent_id THEN
            UPDATE public.whatsapp_conversations
               SET parent_id = NULL, identified = false, updated_at = now()
             WHERE integration_id = p_integration_id AND contact_wa_id = p_contact_wa_id;

            INSERT INTO public.whatsapp_identifications (
                integration_id, contact_wa_id, parent_id, email,
                otp_hash, otp_expires_at, attempts, verified_at,
                revinculacion_de, revinculacion_solicitada_at, updated_at
            ) VALUES (
                p_integration_id, p_contact_wa_id, v_parent_id, NULL,
                NULL, NULL, 0, NULL,
                v_conv_parent, now(), now()
            )
            ON CONFLICT (integration_id, contact_wa_id) DO UPDATE SET
                parent_id = EXCLUDED.parent_id, email = NULL,
                otp_hash = NULL, otp_expires_at = NULL, attempts = 0, verified_at = NULL,
                revinculacion_de = EXCLUDED.revinculacion_de,
                revinculacion_solicitada_at = now(), updated_at = now();

            RETURN jsonb_build_object('estado', 'revinculacion_pendiente') || v_extra;
        END IF;

        UPDATE public.whatsapp_conversations
           SET parent_id = v_parent_id, identified = true, updated_at = now()
         WHERE integration_id = p_integration_id AND contact_wa_id = p_contact_wa_id;

        INSERT INTO public.whatsapp_identifications (
            integration_id, contact_wa_id, parent_id, email,
            otp_hash, otp_expires_at, attempts, verified_at, updated_at
        ) VALUES (
            p_integration_id, p_contact_wa_id, v_parent_id, NULL,
            NULL, NULL, 0, now(), now()
        )
        ON CONFLICT (integration_id, contact_wa_id) DO UPDATE SET
            parent_id = EXCLUDED.parent_id, verified_at = now(), updated_at = now();

        RETURN jsonb_build_object('estado', 'identificado', 'parent_id', v_parent_id) || v_extra;
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.children c
        WHERE c.school_id = v_school_id
          AND c.is_active
          AND right(regexp_replace(coalesce(c.parent_phone_temp,''), '[^0-9]', '', 'g'), 10) = v_tel
    ) INTO v_es_familia;

    IF NOT v_es_familia THEN
        v_es_familia := public.wa_es_familia_sin_registrar(v_school_id, p_contact_wa_id);
    END IF;

    IF v_es_familia THEN
        RETURN jsonb_build_object('estado', 'debe_registrarse') || v_extra;
    END IF;

    RETURN jsonb_build_object('estado', 'desconocido', 'motivo', 'sin_coincidencia') || v_extra;
END;
$function$;

-- Igual que la viva: solo service_role (el BFF).
REVOKE ALL ON FUNCTION public.wa_identify_by_phone(uuid, text) FROM PUBLIC, anon, authenticated;

COMMIT;
