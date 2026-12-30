-- =============================================================================
-- 20261230113929_spaces_f0_entitlements.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-30
-- Objetivo: Espacios F0 (1/3). Addon 'spaces', módulo 'comunidad_espacios' y
-- columna has_spaces en v_school_entitlements. No enciende nada a nadie.
-- Los CHECK y la vista parten de la definición VIVA en producción (2026-12-30).
-- Plan: docs/specs/spaces-f0-plan-migraciones.md
-- Reversa: migración nueva que re-emita los CHECK y la vista sin 'spaces'.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.school_addons DROP CONSTRAINT school_addons_addon_key_check;
ALTER TABLE public.school_addons ADD CONSTRAINT school_addons_addon_key_check
  CHECK (addon_key = ANY (ARRAY[
    'tournaments',
    'access_control',
    'biomech',
    'nutrition',
    'whitelabel',
    'pwa_branding',
    'whatsapp',
    'wompi',
    'mp',
    'store',
    'accounting',
    'invoicing',
    'reservations',
    'spaces'
  ]::text[]));

ALTER TABLE public.school_module_overrides DROP CONSTRAINT school_module_overrides_module_key_check;
ALTER TABLE public.school_module_overrides ADD CONSTRAINT school_module_overrides_module_key_check
  CHECK (module_key = ANY (ARRAY[
    'gestion_deportiva_equipos_planes',
    'gestion_deportiva_calendario',
    'gestion_deportiva_entrenamiento_metricas',
    'gestion_deportiva_entrenamiento_rutinas',
    'gestion_deportiva_informe_mensual',
    'gestion_deportiva_disponibilidad_coach',
    'deportistas_matriculas_por_revisar',
    'finanzas_pagos',
    'finanzas_recepcion',
    'finanzas_contabilidad',
    'finanzas_facturacion_electronica',
    'reportes_finanzas',
    'reportes_reportes',
    'reportes_panel',
    'documentos_carnets',
    'documentos_constancias',
    'documentos_qr_inscripcion',
    'documentos_recordatorios',
    'documentos_plantillas_mensajes',
    'comunicacion_whatsapp',
    'sedes_sedes',
    'sedes_instalaciones',
    'sedes_control_acceso',
    'cuenta_perfil_publico',
    'comunidad_espacios'
  ]::text[]));

-- has_spaces va AL FINAL: CREATE OR REPLACE VIEW solo admite columnas nuevas ahí.
CREATE OR REPLACE VIEW public.v_school_entitlements
  WITH (security_invoker = true) AS
 SELECT s.id AS school_id,
    s.school_type,
    COALESCE(sub.plan_code, 'starter'::text) AS plan_code,
    COALESCE(sub.tier, 'free'::text) AS tier,
    COALESCE(sub.status, 'trialing'::text) AS subscription_status,
    COALESCE(sub.trial_ends_at, s.created_at + '1 mon'::interval) AS trial_ends_at,
    sub.current_period_start,
    sub.current_period_end,
    sub.billing_cycle,
    s.school_type IS NULL OR (s.school_type = ANY (ARRAY['academy'::text, 'hybrid'::text, 'club'::text, 'escuela'::text, 'gimnasio'::text, 'personal_trainer'::text])) AS has_academy,
    s.school_type = 'venue'::text OR (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'reservations'::text AND a.enabled)) AS has_reservations,
    s.school_type = 'venue'::text OR (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'reservations'::text AND a.enabled)) AS has_wallet,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'tournaments'::text AND a.enabled)) AS has_tournaments,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'access_control'::text AND a.enabled)) AS has_access_control,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'biomech'::text AND a.enabled)) AS has_biomech,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'nutrition'::text AND a.enabled)) AS has_nutrition,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'whitelabel'::text AND a.enabled)) AS has_whitelabel,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'whatsapp'::text AND a.enabled)) AS has_whatsapp,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'wompi'::text AND a.enabled)) AS has_wompi,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'mp'::text AND a.enabled)) AS has_mp,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'store'::text AND a.enabled)) AS has_store,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'accounting'::text AND a.enabled)) AS has_accounting,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'invoicing'::text AND a.enabled)) AS has_invoicing,
    s.created_at AS school_created_at,
    s.account_type,
    sub.school_id IS NOT NULL AS has_subscription_row,
    sub.trial_months,
    COALESCE(sub.blocking_exempt, false) AS blocking_exempt,
    sub.blocking_exempt_reason,
    school_is_operational(s.id) AS is_operational,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND (a.addon_key = ANY (ARRAY['pwa_branding'::text, 'whitelabel'::text])) AND a.enabled)) AS has_pwa_branding,
    COALESCE(sset.billing_enabled, true) AS has_billing,
    ( SELECT jsonb_object_agg(m.module_key, m.enabled) AS jsonb_object_agg
           FROM school_module_overrides m
          WHERE m.school_id = s.id) AS module_overrides,
    COALESCE(sset.coach_can_create_athletes, false) AS coach_can_create_athletes,
    COALESCE(sset.coach_can_create_teams, false) AS coach_can_create_teams,
    COALESCE(sset.parent_email_optional, false) AS parent_email_optional,
    COALESCE(sset.coach_hide_financial_info, false) AS coach_hide_financial_info,
    COALESCE(sset.coach_can_edit_categories, false) AS coach_can_edit_categories,
    COALESCE(sset.military_discount_enabled, false) AS military_discount_enabled,
    COALESCE(sset.allow_secondary_team_enrollment, false) AS allow_secondary_team_enrollment,
    COALESCE(sset.coach_attendance_retro_days, 7) AS coach_attendance_retro_days,
    COALESCE(sset.rubric_allow_na, false) AS rubric_allow_na,
    COALESCE(sset.live_match_enabled, false) AS live_match_enabled,
    COALESCE(sset.stage_evaluations_enabled, false) AS stage_evaluations_enabled,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'spaces'::text AND a.enabled)) AS has_spaces
   FROM schools s
     LEFT JOIN school_subscriptions sub ON sub.school_id = s.id
     LEFT JOIN school_settings sset ON sset.school_id = s.id;

COMMIT;
