-- =============================================================================
-- fix_llaves_viejas_rechazo_2026_11_28.sql — CORRECCIÓN ÚNICA (NO es migración)
-- NO APLICADO. Por defecto termina en ROLLBACK: cambiar a COMMIT solo después de
-- revisar la salida, y correrlo por una vía que deje rastro.
--
-- Qué arregla (séptima auditoría, N11): reject_payment_receipt (viva,
-- 20261008165728) soltaba el sha y ocr_reference al rechazar, pero dejaba
-- receipt_reference_norm. Con el libro (20261127130504 v6) esa referencia vieja
-- se volvía llave del PRÓXIMO archivo del cobro (bot / «Registrar pago»): plata
-- de más o una transferencia buena bloqueada con «comprobante_ya_acreditado».
-- v7 corrige la función; esto limpia los 2 cobros vivos que ya quedaron así.
--
-- Identificados en prod el 2026-11-28 con lectura (--read-only):
--   cobros abiertos SIN archivo con alguna llave (sha / ocr_reference / norm):
--   exactamente 2, los dos 'overdue', rechazo AUTOMATICO, solo norm (sin sha ni
--   ocr_reference), ninguna otra fila de su escuela con esa misma referencia.
--     06cd589d-173e-43e4-9812-5f168fd05739  (rechazado 2026-11-25 16:45:09.792221-05)
--     7e37912d-0c92-461d-af2f-ceb8ac951149  (rechazado 2026-11-26 11:06:30.877505-05)
--
-- Correr DESPUÉS de aplicar 20261127130504 v7 (así nadie vuelve a sembrarlo) y
-- antes de la primera corrida de docs/invariantes_libro_comprobantes.sql (INV16).
-- Si al correrlo el cobro ya cambió (tiene archivo, sha u ocr_reference, otro
-- estado o se rechazó de nuevo), el WHERE no lo toca y el bloque falla: revisar a
-- mano. No toca plata ni estado: solo receipt_reference_norm (el trigger del
-- libro no se dispara: su WHEN mira estado, plata y archivo).
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '900ms';

-- Antes
SELECT id, status, receipt_url IS NULL AS sin_archivo, receipt_image_sha256 IS NULL AS sin_sha,
       ocr_reference IS NULL AS sin_ocr_ref, receipt_reference_norm IS NOT NULL AS con_norm, receipt_rejected_at
  FROM public.payments
 WHERE id IN ('06cd589d-173e-43e4-9812-5f168fd05739', '7e37912d-0c92-461d-af2f-ceb8ac951149')
 ORDER BY id;

DO $fix$
DECLARE
    v_n int;
BEGIN
    UPDATE public.payments
       SET receipt_reference_norm = NULL
     WHERE ((id = '06cd589d-173e-43e4-9812-5f168fd05739'
             AND school_id = '6a816b7c-81f0-4ab1-82da-756f2cb2adb1'
             AND receipt_rejected_at = timestamptz '2026-11-25 16:45:09.792221-05')
         OR (id = '7e37912d-0c92-461d-af2f-ceb8ac951149'
             AND school_id = '759eee9d-05cb-4958-b84a-2560f77e3683'
             AND receipt_rejected_at = timestamptz '2026-11-26 11:06:30.877505-05'))
       AND receipt_url IS NULL
       AND status IN ('pending', 'overdue', 'partial')
       AND receipt_image_sha256 IS NULL
       AND ocr_reference IS NULL
       AND receipt_reference_norm IS NOT NULL
       AND receipt_rejection_code = 'AUTOMATICO';
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 2 THEN
        RAISE EXCEPTION 'fix_llaves_viejas: se esperaban 2 cobros y coinciden %; revisar a mano (nada cambió)', v_n;
    END IF;
END
$fix$;

-- Después: 0 cobros abiertos sin archivo con llaves (lo que mira INV16).
SELECT count(*) AS abiertos_sin_archivo_con_llaves
  FROM public.payments p
 WHERE p.receipt_url IS NULL
   AND p.status IN ('pending', 'overdue', 'partial', 'awaiting_approval')
   AND (p.receipt_image_sha256 IS NOT NULL OR p.ocr_reference IS NOT NULL OR p.receipt_reference_norm IS NOT NULL);

ROLLBACK;   -- ← cambiar a COMMIT solo tras revisar la salida
