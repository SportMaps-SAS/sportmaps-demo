-- =============================================================================
-- 20261127155727_seguridad_storage_bucket_y_cobro_paid_coach.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-11-27   Versión anterior: 20261127130509
-- Objetivo: dos fallas YA VIVAS en prod que encontró la cuarta auditoría de
-- pagos seguros (atacante interno, P1 y P2). INDEPENDIENTE de
-- 20261127130504/130507/130509: se puede aplicar sola, antes o después de
-- ellas, sin cambiar nada de lo que hacen (no toca fn_guard_payments_client ni
-- ninguna función de plata; agrega un trigger propio y reemplaza UNA policy).
--
--   P1. La policy de storage «School can view school payment receipts via DB
--       18eicde_0» NO filtraba bucket_id. Como la administración puede escribir
--       cualquier receipt_url en un cobro de su escuela (la guarda la exime),
--       un admin de la escuela A leía un objeto de OTRO bucket (cédulas en
--       identity-documents, documentos clínicos…) de otra escuela solo con
--       poner su ruta en receipt_url. Ahora: bucket_id = 'payment-receipts'.
--       Revisadas las 62 policies de storage.objects (gemelo y prod, 11-27):
--       es la ÚNICA sin filtro de bucket en USING ni en WITH CHECK.
--
--   P2. Un coach (staff que no administra) insertaba cobros YA PAGADOS:
--       «Payments: insert staff» incluye coaches y fn_guard_payments_client
--       sale por el atajo de staff ANTES de validar el estado. Ahora, quien es
--       staff pero no administración de la escuela solo crea cobros abiertos
--       (pending / overdue / awaiting_approval), sin amount_paid ni
--       aprobación. El UPDATE ya estaba cerrado para coaches por RLS
--       («Payments: update admin»). La administración, el platform admin y el
--       servidor (service_role, crons) no cambian.
--
-- NO APLICADA. Ensayo: scratchpad/pagos-v4/ensayo_pagos_seguros_v4.sql (P1/P2,
-- ROLLBACK). Riesgo de aplicarla sola: bajo (DROP/CREATE de una policy de
-- storage y un trigger BEFORE INSERT nuevo en payments).
-- =============================================================================
-- Recordatorios (CLAUDE.md): search_path fijo; GRANT/REVOKE explícitos.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '900ms';

-- ─────────────────────────────────────────────────────────────────────────────
-- P1. Lectura de comprobantes por la escuela: solo el bucket de comprobantes
-- ─────────────────────────────────────────────────────────────────────────────
-- Misma condición que la viva + bucket_id. is_school_admin / is_super_admin ya
-- tienen EXECUTE para authenticated (las usa la viva).
DROP POLICY IF EXISTS "School can view school payment receipts via DB 18eicde_0" ON storage.objects;
CREATE POLICY "School can view school payment receipts via DB 18eicde_0" ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'payment-receipts'
        AND EXISTS (SELECT 1
                      FROM public.payments p
                     WHERE p.receipt_url = objects.name
                       -- rls-lint: ok (is_school_admin depende de p.school_id: no hay initplan posible)
                       AND (public.is_school_admin(p.school_id) OR (SELECT public.is_super_admin())))
    );

-- ─────────────────────────────────────────────────────────────────────────────
-- P2. Staff que no administra: solo cobros abiertos y sin plata
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_guard_payments_insert_staff_no_admin()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    -- Solo clientes del navegador con sesión. Servidor, crons y migraciones no.
    IF current_user <> 'authenticated' OR NEW.school_id IS NULL THEN
        RETURN NEW;
    END IF;
    -- La administración de la escuela y el platform admin siguen igual.
    IF NEW.school_id = ANY (public.user_admin_school_ids()) OR COALESCE(public.is_platform_admin(), false) THEN
        RETURN NEW;
    END IF;
    -- Staff sin administración (coach, recepción…): el atajo de staff de
    -- fn_guard_payments_client lo dejaba pasar todo.
    IF NEW.school_id = ANY (public.user_staff_school_ids()) THEN
        IF NEW.status NOT IN ('pending', 'overdue', 'awaiting_approval')
           OR COALESCE(NEW.amount_paid, 0) <> 0
           OR NEW.approved_at IS NOT NULL
           OR NEW.approved_by IS NOT NULL THEN
            RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: status (solo la administración registra pagos)'
                USING ERRCODE = '42501',
                      HINT = 'Crea el cobro pendiente; el pago lo registra un owner o administrador.';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- Función de trigger: corre con el rol del cliente; los helpers que usa
-- (user_admin_school_ids, is_platform_admin, user_staff_school_ids) ya tienen
-- EXECUTE para authenticated.
REVOKE ALL ON FUNCTION public.fn_guard_payments_insert_staff_no_admin() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_zz_guard_payments_insert_staff ON public.payments;
CREATE TRIGGER trg_zz_guard_payments_insert_staff
    BEFORE INSERT ON public.payments
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_payments_insert_staff_no_admin();

COMMIT;
