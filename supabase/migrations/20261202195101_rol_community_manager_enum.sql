-- =============================================================================
-- 20261202195101_rol_community_manager_enum.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-02
-- Objetivo: rol Community Manager · M0. Agrega 'community_manager' al enum
--   public.user_role para que entre por el flujo normal de invitaciones:
--   accept_invitation_pro hace `profiles.role = role_to_assign::user_role` y sin
--   el valor daría 22P02. Mismo precedente que 'accountant' (20261003202413).
-- Spec: docs/specs/community-manager-y-metricas-meta.md §2.2
-- Notas:
--   · Va SOLA: un valor nuevo de enum no se puede usar en la misma transacción
--     en que se crea. La migración siguiente (…195104) es la que lo usa.
--   · Re-ejecutable (IF NOT EXISTS).
--   · Rollback: un valor de enum no se quita. Queda inerte si se revierte M1.
-- =============================================================================

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'community_manager';
