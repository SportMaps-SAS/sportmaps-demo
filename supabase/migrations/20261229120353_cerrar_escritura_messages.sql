-- =============================================================================
-- 20261229120353_cerrar_escritura_messages.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-29   Versión anterior: 20261228164826
-- Objetivo: cerrar la escritura en public.messages. Cualquier autenticado podía
-- escribir a cualquier destinatario y el destinatario podía reescribir el
-- contenido y el remitente. La tabla no tiene filas ni pantalla que escriba.
-- La lectura (messages_select_own) se conserva.
-- Plan: docs/specs/plan-respaldos-y-cierre-messages.md
--
-- Reversa (en una migración nueva):
--   CREATE POLICY "messages_insert_own" ON public.messages FOR INSERT TO authenticated
--     WITH CHECK (sender_id = (SELECT auth.uid())
--                 AND NOT public.is_coach_parent_messaging_blocked((SELECT auth.uid()), recipient_id));
--   CREATE POLICY "messages_update_recipient" ON public.messages FOR UPDATE TO authenticated
--     USING (recipient_id = (SELECT auth.uid()));
--   CREATE POLICY "messages_delete_sender" ON public.messages FOR DELETE TO authenticated
--     USING (sender_id = (SELECT auth.uid()));
--   GRANT INSERT, UPDATE, DELETE ON public.messages TO authenticated;
-- =============================================================================

BEGIN;

DROP POLICY IF EXISTS "messages_insert_own"       ON public.messages;
DROP POLICY IF EXISTS "messages_update_recipient" ON public.messages;
DROP POLICY IF EXISTS "messages_delete_sender"    ON public.messages;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.messages FROM PUBLIC, anon, authenticated;

COMMIT;
