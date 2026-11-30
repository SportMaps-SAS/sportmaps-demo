-- Cobros EN REVISIÓN con abonos previos: el backfill v5 atribuiría esos abonos al comprobante NUEVO (aún sin aprobar)
SELECT left(p.id::text,8) AS cobro, p.status, p.amount, p.amount_paid, p.ocr_amount, p.receipt_amount_confirmed,
       (p.receipt_image_sha256 IS NOT NULL) AS tiene_sha, (p.ocr_reference IS NOT NULL) AS tiene_ref,
       p.payment_channel, p.updated_at::date AS actualizado,
       LEAST(COALESCE(p.amount_paid,0), COALESCE(NULLIF(GREATEST(COALESCE(p.ocr_amount,0),0),0), p.amount_paid)) AS backfill_al_comprobante_aprox
  FROM public.payments p
 WHERE p.status IN ('awaiting_approval','glosado') AND COALESCE(p.amount_paid,0) > 0
   AND p.school_id IS NOT NULL AND p.receipt_url IS NOT NULL
   AND NOT (COALESCE(p.payment_channel,'') IN ('saldo_a_favor','cash') OR p.provider_transaction_id IS NOT NULL OR p.wompi_transaction_id IS NOT NULL OR p.cash_session_id IS NOT NULL)
 ORDER BY p.updated_at DESC;
