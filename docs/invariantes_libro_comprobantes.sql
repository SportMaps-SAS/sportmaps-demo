-- =============================================================================
-- INVARIANTES DE PLATA v8 — SOLO LECTURA contra la base real, con el LIBRO.
-- Para vigilar después de subir 20261127130504/130507/130509 (+155727).
--   npx supabase db query --linked --read-only -f invariantes_prod.sql -o json
-- Una fila por hallazgo (vacío = todo bien). `desde` = día del despliegue.
-- Columna `origen`: 'nuevo' si alguna fila del libro involucrada es posterior a
-- `desde` y no es del backfill; 'preexistente' si TODO viene del backfill.
-- Filas con invariante terminado en «r» (INV4r, INV5r, INV12r, INV16r, INV17r)
-- son LISTA DE REVISIÓN, no falla.
--
-- v8 (octava auditoría):
--   · INV18 fila que ACREDITÓ con un valor_comprobante mayor que la LECTURA
--     ACTUAL de su propio cobro (en COP), cuando el grupo tiene más de un
--     archivo o el mismo archivo tiene lecturas distintas en dos cobros vivos:
--     una lectura vieja que sobrevivió (D1), un valor de una aprobación anulada
--     (D2) o una lectura del navegador inflada (D3) heredada por una copia.
--     INV18r (revisión) si ese valor lo respalda la lectura de OTRO cobro vivo
--     con el MISMO archivo y huella propia (el OCR leyó distinto el mismo
--     archivo).
--   · INV15 compara con la lectura ACTUAL del cobro o, si el cobro ya no la
--     tiene (salió el comprobante: v_sale la borra), con el valor de su fila de
--     saldo a favor en el libro (sin falso positivo por la lectura borrada).
--
-- v7 (séptima auditoría, N12):
--   · «Valor» de un comprobante = SOLO filas que ACREDITARON (monto > 0, con
--     comprobante, motivo aprobacion/backfill/glosa_aceptada), con lo que la
--     escuela confirmó para ESE cobro (valor_confirmado). Las filas de evento
--     (rechazo/ratificada/retirado) guardan la lectura de un comprobante que NO
--     se aceptó: en v6 inflaban el valor y INV1 no veía A7-1/A7-2/A7-4.
--   · INV12 es FALLA si el neto pasa del MENOR valor aceptado del grupo (antes
--     del mayor); INV12r si solo hay valores distintos.
--   · INV14 fila que acreditó con un valor que solo tiene un comprobante
--     rechazado/retirado del grupo (por encima de toda lectura viva y del
--     backfill).
--   · INV15 saldo a favor + lo acreditado en su cobro > el valor del
--     comprobante DE ESE cobro (su lectura o lo que la escuela confirmó).
--   · INV16 cobro abierto SIN archivo con llaves viejas (sha / referencia):
--     restos de un rechazo que el libro tomaba como llaves del próximo archivo.
--     INV16r cobro en revisión sin lectura propia (sin sha ni ocr_reference)
--     cuya referencia ya acreditó con OTRO archivo (cubierto con una referencia
--     ajena).
--   · INV17r fusión de dos grupos que YA tenían plata acreditada los dos.
--   Compatible con el esquema v6 (valor_confirmado se lee con to_jsonb): sirve
--   de control negativo.
--
-- v6 (sexta auditoría, N9):
--   · GRUPO de comprobante calculado AQUÍ (componentes conexas de las llaves
--     sha / referencia / archivo de las filas del libro), sin leer
--     payment_receipt_grupo_llave: si el trigger que arma los grupos fallara,
--     esto lo ve igual.
--   · INV1 por GRUPO (antes por llave: un comprobante con hermano cubierto +
--     copia por otra ruta sumaba 450.000 con 300.000 y ninguna llave pasaba).
--   · INV12 (N5) mismo grupo con VALORES distintos en el libro y, contando el
--     «otro medio» que se registró con sus llaves, más plata que el MAYOR valor
--     (bajar el valor con una nota para volver a usar el comprobante).
--     INV12r: solo valores distintos (revisar la lectura).
--   · INV3 sin el falso positivo de las exoneraciones (canal 'exoneracion':
--     paid con amount_paid 0 a propósito).
--   · INV4 por GRUPO y con la familia de v6 (_libro_misma_familia; dos cuentas
--     que solo comparten el celular de perfil son «dudosas» → INV4r).
--   · INV5 separado: FALLA solo si la transición sin actor mueve PLATA (llega a
--     paid/partial o sale de paid/partial) o no tiene escuela; el resto sin
--     actor fuera de las excepciones es INV5r (revisar). Excepciones abajo.
--
-- INV5 — excepciones (procesos sin persona):
--   a. awaiting_approval → paid sin approved_by: auto_approve_payment (BFF).
--   b. glosado/awaiting_approval → pending/overdue/partial con nota «Glosa
--      RATIFICADA automáticamente»: ratify_expired_glosas (cron).
--   c. pending/overdue/partial/rejected/failed → awaiting_approval: estampado
--      del bot / wa_cubrir_cobros_con_comprobante (llega un comprobante).
--   d. pending → overdue: la mora (apply_late_fees).
--   e. pending/overdue → paid con canal 'saldo_a_favor': _saldo_a_favor_consumir.
--   f. → cancelled/failed por pasarela (provider_transaction_id o
--      wompi_transaction_id): webhook.
--   g. pending/overdue/awaiting_approval → cancelled SIN plata (amount_paid
--      nulo o 0) y sin aprobador: anulaciones del sistema (BFF con service_role:
--      inscripción cancelada, cobro duplicado, limpieza). 30 días antes de v6:
--      26 + 6 + 4 en prod, todas «Status updated via system». → INV5r si no
--      cumplen «sin plata».
--   h. cancelled → pending sin plata: reactivación del sistema (5 en 30 días).
--   i. pending/overdue/awaiting_approval → paid con huella de pasarela: webhook
--      (la huella solo la escriben el servidor y la administración, 130504 v6 N2).
--   reopen_glosa, resolve_glosa, el mover y la administración (auth.uid())
--   fijan el actor: NO son excepción. Medir otra vez 7 días después de
--   desplegar (runbook) y agregar aquí las excepciones reales que aparezcan.
-- Costo: un barrido del libro (~1,1 mil filas + ~10/día, recursión por grupo
-- pequeña) y de payments / logs filtrados por fecha (INV16: cobros abiertos sin
-- archivo; INV14: cobros con un archivo del libro); no lee el catálogo.
-- =============================================================================
WITH RECURSIVE param AS (
    SELECT timestamptz '2026-11-27 00:00:00-05' AS desde
),
l AS (
    SELECT x.*, x.created_at >= (SELECT desde FROM param) AND x.motivo <> 'backfill' AS es_nuevo,
           array_remove(ARRAY['sha:' || x.receipt_image_sha256, 'ref:' || x.referencia, 'url:' || x.receipt_url], NULL) AS ks,
           -- v7: la fila ACREDITÓ (da valor) y lo que la escuela confirmó para ese cobro.
           (x.monto > 0 AND NOT x.sin_comprobante AND x.motivo IN ('aprobacion', 'backfill', 'glosa_aceptada')) AS acredita,
           (to_jsonb(x) ->> 'valor_confirmado')::numeric AS v_conf
      FROM public.payment_receipt_ledger x
),
-- Grupos: componentes conexas de las llaves de las filas del libro (por escuela).
arista AS (
    SELECT DISTINCT l.school_id, a.k AS a, b.k AS b
      FROM l, unnest(l.ks) a(k), unnest(l.ks) b(k)
),
r(school_id, k, comp) AS (
    SELECT DISTINCT e.school_id, e.a, e.a FROM arista e
    UNION
    SELECT r.school_id, e.b, r.comp FROM r JOIN arista e ON e.school_id = r.school_id AND e.a = r.k
),
comp AS (
    SELECT r.school_id, r.k, min(r.comp) AS comp FROM r GROUP BY r.school_id, r.k
),
lg AS (
    SELECT l.*, (SELECT min(c.comp) FROM comp c WHERE c.school_id = l.school_id AND c.k = ANY (l.ks)) AS gcomp
      FROM l
),
-- (1) Por GRUPO: neto acreditado (con comprobante) ≤ su valor. v7: el valor
--     sale SOLO de filas que acreditaron (+ lo confirmado para ese cobro).
inv1_g AS (
    SELECT g.school_id, g.gcomp AS grupo, sum(g.monto) AS neto,
           max(GREATEST(g.valor_comprobante, g.v_conf)) FILTER (WHERE g.acredita) AS valor,
           bool_or(g.es_nuevo) AS es_nuevo, array_agg(DISTINCT g.payment_id) AS cobros
      FROM lg g
     WHERE NOT g.sin_comprobante AND g.gcomp IS NOT NULL
     GROUP BY g.school_id, g.gcomp
    HAVING max(g.valor_comprobante) FILTER (WHERE g.acredita) IS NOT NULL
       AND sum(g.monto) > max(GREATEST(g.valor_comprobante, g.v_conf)) FILTER (WHERE g.acredita) * 1.005 + 1
),
inv1 AS (
    SELECT CASE WHEN i.es_nuevo THEN 'INV1 comprobante acredita más que su valor (nuevo)'
                ELSE 'INV1p comprobante acredita más que su valor (preexistente)' END::text AS invariante,
           i.school_id, i.grupo AS llave,
           CASE WHEN i.es_nuevo THEN 'nuevo' ELSE 'preexistente' END AS origen,
           jsonb_build_object('neto', i.neto, 'valor', i.valor, 'cobros', to_jsonb(i.cobros)) AS detalle
      FROM inv1_g i
),
-- (12) N5/N12: valores distintos entre las filas que ACREDITARON del grupo;
--      v7: FALLA si el neto con comprobante pasa del MENOR de esos valores (una
--      fila tomó un valor que el comprobante no tenía, o se fusionaron dos).
inv12 AS (
    SELECT CASE WHEN COALESCE(sum(g.monto) FILTER (WHERE NOT g.sin_comprobante), 0)
                     > min(g.valor_comprobante) FILTER (WHERE g.acredita) * 1.005 + 1
                THEN 'INV12 mismo comprobante con valores distintos y más plata que el menor'
                ELSE 'INV12r mismo comprobante con valores distintos (revisar la lectura)' END::text,
           g.school_id, g.gcomp, CASE WHEN bool_or(g.es_nuevo) THEN 'nuevo' ELSE 'preexistente' END,
           jsonb_build_object('valores', to_jsonb(array_agg(DISTINCT g.valor_comprobante) FILTER (WHERE g.acredita)),
                              'neto', sum(g.monto) FILTER (WHERE NOT g.sin_comprobante),
                              'neto_con_otro_medio', sum(g.monto), 'cobros', to_jsonb(array_agg(DISTINCT g.payment_id)))
      FROM lg g
     WHERE g.gcomp IS NOT NULL
     GROUP BY g.school_id, g.gcomp
    HAVING min(g.valor_comprobante) FILTER (WHERE g.acredita) < max(g.valor_comprobante) FILTER (WHERE g.acredita) - 1
       AND bool_or(g.es_nuevo)
),
-- (2) Saldo a favor VIVO cuyo cobro origen ya no está pagado (C1 sin revertir).
inv2 AS (
    SELECT 'INV2 saldo a favor vivo con el origen deshecho'::text,
           a.school_id, a.payment_id::text, 'nuevo'::text,
           jsonb_build_object('saldo', a.amount, 'estado_origen', p.status, 'creado', a.created_at)
      FROM public.payment_adjustments a
      JOIN public.payments p ON p.id = a.payment_id
     WHERE a.kind = 'saldo_a_favor'
       AND p.status <> 'paid'
       AND COALESCE(a.reason_text, '') NOT LIKE 'Consumido antes de revertir%'
       AND NOT EXISTS (SELECT 1 FROM public.payment_adjustments r WHERE r.reverts_id = a.id)
),
-- (3) paid por debajo de lo debido sin confirmación explícita. v6: sin las
--     exoneraciones (canal 'exoneracion').
inv3 AS (
    SELECT 'INV3 paid con menos de lo debido'::text,
           p.school_id, p.id::text, 'nuevo'::text,
           jsonb_build_object('amount', p.amount, 'descuento', p.early_payment_discount_applied,
                              'amount_paid', p.amount_paid, 'canal', p.payment_channel, 'aprobado', p.approved_at)
      FROM public.payments p, param
     WHERE p.updated_at >= param.desde
       AND p.status = 'paid'
       AND COALESCE(p.payment_channel, '') NOT IN ('saldo_a_favor', 'exoneracion')
       AND COALESCE(p.amount_paid, 0) < p.amount - COALESCE(p.early_payment_discount_applied, 0) - 1
       AND COALESCE(p.notes, '') NOT LIKE '%lo confirmó la escuela%'
),
-- (4) Un comprobante (GRUPO) con plata viva en DOS familias, por llaves ACTUALES.
viva AS (
    SELECT g.school_id, g.gcomp AS grupo, g.payment_id, max(g.familia) AS familia, sum(g.monto) AS neto, bool_or(g.es_nuevo) AS es_nuevo,
           public._libro_llaves_cobro(g.payment_id, max(g.familia)) AS ll
      FROM lg g
     WHERE NOT g.sin_comprobante AND g.gcomp IS NOT NULL
     GROUP BY g.school_id, g.gcomp, g.payment_id
    HAVING sum(g.monto) > 1
),
pares AS (
    SELECT a.school_id, a.grupo, a.payment_id AS a_id, b.payment_id AS b_id, a.es_nuevo OR b.es_nuevo AS es_nuevo,
           (EXISTS (SELECT 1 FROM unnest(a.ll) x WHERE x LIKE 'p:%')
            AND EXISTS (SELECT 1 FROM unnest(b.ll) y WHERE y LIKE 'p:%')
            AND NOT public._libro_comparte_tel(a.ll, b.ll)) AS claras
      FROM viva a JOIN viva b ON b.school_id = a.school_id AND b.grupo = a.grupo AND b.payment_id > a.payment_id
     WHERE NOT public._libro_misma_familia(a.ll, b.ll)
),
inv4 AS (
    SELECT CASE WHEN bool_or(x.claras) THEN 'INV4 comprobante con plata viva en dos familias'
                ELSE 'INV4r comprobante en familias dudosas (revisar)' END::text,
           x.school_id, x.grupo, CASE WHEN bool_or(x.es_nuevo) THEN 'nuevo' ELSE 'preexistente' END,
           jsonb_build_object('pares', jsonb_agg(jsonb_build_array(x.a_id, x.b_id)))
      FROM pares x
     GROUP BY x.school_id, x.grupo
),
-- (5) Transiciones sin actor o sin escuela (excepciones arriba).
inv5_base AS (
    SELECT al.*, p.approved_by AS p_aprobador, p.payment_channel AS p_canal,
           p.provider_transaction_id AS p_prov, p.wompi_transaction_id AS p_wompi, p.amount_paid AS p_pagado
      FROM public.payment_audit_logs al
      JOIN public.payments p ON p.id = al.payment_id, param
     WHERE al.created_at >= param.desde
       AND (al.school_id IS NULL
            OR (al.changed_by IS NULL
                AND NOT (   (al.old_status = 'awaiting_approval' AND al.new_status = 'paid' AND p.approved_by IS NULL)                -- a
                         OR (al.old_status IN ('glosado', 'awaiting_approval') AND al.new_status IN ('pending', 'overdue', 'partial')
                             AND COALESCE(al.notes, '') LIKE '%Glosa RATIFICADA automáticamente%')                                     -- b
                         OR (al.new_status = 'awaiting_approval' AND al.old_status IN ('pending', 'overdue', 'partial', 'rejected', 'failed')) -- c
                         OR (al.old_status = 'pending' AND al.new_status = 'overdue')                                                   -- d
                         OR (al.new_status = 'paid' AND al.old_status IN ('pending', 'overdue')
                             AND COALESCE(p.payment_channel, '') = 'saldo_a_favor')                                                     -- e
                         OR (al.new_status IN ('cancelled', 'failed')
                             AND (p.provider_transaction_id IS NOT NULL OR p.wompi_transaction_id IS NOT NULL))                         -- f
                         OR (al.new_status = 'cancelled' AND al.old_status IN ('pending', 'overdue', 'awaiting_approval')
                             AND COALESCE(p.amount_paid, 0) = 0 AND p.approved_by IS NULL)                                              -- g
                         OR (al.old_status = 'cancelled' AND al.new_status = 'pending' AND COALESCE(p.amount_paid, 0) = 0)            -- h
                         OR (al.new_status = 'paid' AND al.old_status IN ('pending', 'overdue', 'awaiting_approval')
                             AND (p.provider_transaction_id IS NOT NULL OR p.wompi_transaction_id IS NOT NULL)))))                      -- i
),
inv5 AS (
    SELECT CASE WHEN b.school_id IS NULL
                  OR b.new_status IN ('paid', 'partial') OR b.old_status IN ('paid', 'partial')
                THEN 'INV5 transición de plata sin actor o sin escuela'
                ELSE 'INV5r transición sin actor (revisar; ¿excepción nueva?)' END::text,
           b.school_id, b.payment_id::text, 'nuevo'::text,
           jsonb_build_object('de', b.old_status, 'a', b.new_status, 'cuando', b.created_at, 'nota', left(b.notes, 160))
      FROM inv5_base b
),
-- (6) El libro tiene MÁS plata en un cobro que la que el cobro tiene (falta un reverso).
inv6 AS (
    SELECT 'INV6 libro con más plata que el cobro'::text,
           p.school_id, p.id::text, CASE WHEN bool_or(l.es_nuevo) THEN 'nuevo' ELSE 'preexistente' END,
           jsonb_build_object('libro', sum(l.monto), 'estado', p.status, 'amount_paid', p.amount_paid)
      FROM l JOIN public.payments p ON p.id = l.payment_id
     GROUP BY p.id, p.school_id, p.status, p.amount_paid, p.amount, p.early_payment_discount_applied
    HAVING sum(l.monto) > (CASE WHEN p.status IN ('cancelled', 'rejected', 'failed') THEN 0
                                WHEN p.status = 'paid' THEN GREATEST(COALESCE(p.amount_paid, p.amount - COALESCE(p.early_payment_discount_applied, 0)), 0)
                                ELSE GREATEST(COALESCE(p.amount_paid, 0), 0) END) + 1
),
-- (7) Aprobación de un comprobante EN REVISIÓN sin su fila en el libro en esa
--     MISMA transacción. v6: una huella de pasarela que llegó en la misma
--     sentencia excluye (webhook); una vieja ya no.
inv7 AS (
    SELECT 'INV7 aprobado con comprobante sin pasar por el libro'::text,
           p.school_id, p.id::text, 'nuevo'::text,
           jsonb_build_object('de', al.old_status, 'a', al.new_status, 'cuando', al.created_at,
                              'amount_paid', p.amount_paid, 'canal', p.payment_channel)
      FROM public.payment_audit_logs al
      JOIN public.payments p ON p.id = al.payment_id, param
     WHERE al.created_at >= param.desde
       AND al.old_status IN ('awaiting_approval', 'glosado') AND al.new_status IN ('paid', 'partial')
       AND COALESCE(p.payment_channel, '') NOT IN ('saldo_a_favor', 'cash')
       AND p.provider_transaction_id IS NULL AND p.wompi_transaction_id IS NULL AND p.cash_session_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.payment_receipt_ledger x
                        WHERE x.payment_id = p.id AND x.created_at = al.created_at
                          AND (x.monto > 0 OR x.motivo IN ('rechazo', 'ratificada', 'retirado')))
),
-- (8) R1/R2: pagado por una glosa ACEPTADA sin comprobante en la fila.
inv8 AS (
    SELECT 'INV8 pagado por glosa sin comprobante'::text,
           p.school_id, p.id::text, 'nuevo'::text,
           jsonb_build_object('estado', p.status, 'amount_paid', p.amount_paid, 'cuando', al.created_at)
      FROM public.payment_audit_logs al
      JOIN public.payments p ON p.id = al.payment_id, param
     WHERE al.created_at >= param.desde
       AND al.old_status = 'glosado' AND al.new_status IN ('paid', 'partial')
       AND p.receipt_url IS NULL
),
-- (9) A3: anulado/rechazado/fallido que VOLVIÓ a tener plata de su comprobante
--     sin fila del libro en esa transacción y con el libro por debajo.
inv9 AS (
    SELECT 'INV9 reactivado con plata de su comprobante sin pasar por el libro'::text,
           p.school_id, p.id::text, 'nuevo'::text,
           jsonb_build_object('de', al.old_status, 'a', al.new_status, 'cuando', al.created_at,
                              'plata', public._libro_acreditado_fila(p),
                              'libro', (SELECT COALESCE(sum(x.monto), 0) FROM public.payment_receipt_ledger x WHERE x.payment_id = p.id))
      FROM public.payment_audit_logs al
      JOIN public.payments p ON p.id = al.payment_id, param
     WHERE al.created_at >= param.desde
       AND al.old_status IN ('cancelled', 'rejected', 'failed')
       AND al.new_status IN ('paid', 'partial')
       AND p.status IN ('paid', 'partial')
       AND NOT public._libro_excluido(p)
       AND (p.receipt_url IS NOT NULL OR p.receipt_image_sha256 IS NOT NULL OR p.ocr_reference IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM public.payment_receipt_ledger x
                        WHERE x.payment_id = p.id AND x.created_at = al.created_at AND x.monto > 0)
       AND (SELECT COALESCE(sum(x.monto), 0) FROM public.payment_receipt_ledger x WHERE x.payment_id = p.id)
           < public._libro_acreditado_fila(p) - 1
),
-- (10) A4: filas del libro cuyo cobro ya no existe con plata viva (huérfanas).
inv10 AS (
    SELECT 'INV10 libro con plata de un cobro que ya no existe'::text,
           l.school_id, l.payment_id::text, CASE WHEN bool_or(l.es_nuevo) THEN 'nuevo' ELSE 'preexistente' END,
           jsonb_build_object('neto', sum(l.monto), 'familia', max(l.familia))
      FROM l
     WHERE NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.id = l.payment_id)
     GROUP BY l.school_id, l.payment_id
    HAVING abs(sum(l.monto)) > 1
),
-- (11) A2: el mover reversó en el origen más de lo que vale el comprobante.
inv11 AS (
    SELECT 'INV11 reverso por mover mayor que el comprobante'::text,
           g.school_id, g.payment_id::text, 'nuevo'::text,
           jsonb_build_object('reversado', -sum(g.monto), 'valor', max(g.valor_comprobante), 'grupo', g.gcomp)
      FROM lg g
     WHERE g.motivo = 'mover' AND NOT g.sin_comprobante
     GROUP BY g.school_id, g.payment_id, g.gcomp
    HAVING max(g.valor_comprobante) IS NOT NULL
       AND -sum(g.monto) > max(g.valor_comprobante) * 1.005 + 1
),
-- (13) N7: disponible de saldo a favor NEGATIVO por familia (borrado de un
--      origen o reversión sin el consumo explícito).
inv13 AS (
    SELECT 'INV13 saldo a favor disponible negativo'::text,
           a.school_id, d.dueno, 'nuevo'::text,
           jsonb_build_object('disponible', public._saldo_a_favor_disponible(a.school_id, d.dueno))
      FROM (SELECT DISTINCT x.school_id, x.payment_id FROM public.payment_adjustments x, param
             WHERE x.origin = 'saldo_a_favor' AND x.created_at >= param.desde) a
      JOIN public.payments p ON p.id = a.payment_id
     CROSS JOIN LATERAL (SELECT public._saldo_a_favor_dueno(p.child_id, p.unregistered_athlete_id, p.user_id, p.parent_id) AS dueno) d
     GROUP BY a.school_id, d.dueno
    HAVING public._saldo_a_favor_disponible(a.school_id, d.dueno) < -1
),
-- (14) N10: fila que ACREDITÓ con un valor que solo explica una fila de EVENTO
--      del grupo (lectura de un comprobante rechazado/retirado): por encima de
--      toda lectura viva del grupo y de los valores del backfill.
lect_g AS (
    SELECT g.school_id, g.gcomp,
           max(CASE WHEN COALESCE(NULLIF(upper(btrim(p.ocr_currency)), ''), 'COP') = 'COP' THEN p.ocr_amount END) AS lectura
      FROM (SELECT DISTINCT school_id, gcomp, receipt_url FROM lg WHERE receipt_url IS NOT NULL) g
      JOIN public.payments p ON p.school_id = g.school_id AND p.receipt_url = g.receipt_url
     WHERE p.status NOT IN ('rejected', 'cancelled', 'failed')
     GROUP BY g.school_id, g.gcomp
),
inv14 AS (
    SELECT 'INV14 acreditó con el valor de un comprobante rechazado/retirado'::text,
           a.school_id, a.payment_id::text, CASE WHEN a.es_nuevo THEN 'nuevo' ELSE 'preexistente' END,
           jsonb_build_object('valor', a.valor_comprobante, 'lectura_viva', lx.lectura, 'grupo', a.gcomp, 'fila', a.id)
      FROM lg a
      LEFT JOIN lect_g lx ON lx.school_id = a.school_id AND lx.gcomp = a.gcomp
     WHERE a.acredita AND a.motivo <> 'backfill'
       AND a.valor_comprobante > COALESCE(lx.lectura, 0) * 1.005 + 1
       AND a.valor_comprobante > COALESCE((SELECT max(b.valor_comprobante) FROM lg b
                                            WHERE b.school_id = a.school_id AND b.gcomp = a.gcomp AND b.motivo = 'backfill'), 0) * 1.005 + 1
       AND EXISTS (SELECT 1 FROM lg e
                    WHERE e.school_id = a.school_id AND e.gcomp = a.gcomp
                      AND e.motivo IN ('rechazo', 'ratificada', 'retirado')
                      AND e.valor_comprobante >= a.valor_comprobante * 0.995)
),
-- (15) N10: saldo a favor + lo acreditado en ese cobro > el valor del
--      comprobante DE ESE cobro (su lectura, su confirmado o lo confirmado en el libro).
inv15 AS (
    SELECT 'INV15 saldo a favor mayor que el comprobante de su cobro'::text,
           p.school_id, p.id::text, CASE WHEN bool_or(l.es_nuevo) THEN 'nuevo' ELSE 'preexistente' END,
           jsonb_build_object('saldo', sum(l.monto) FILTER (WHERE l.motivo = 'saldo_a_favor'),
                              'acreditado', sum(l.monto) FILTER (WHERE l.acredita),
                              'lectura', max(p.ocr_amount), 'confirmado', max(p.receipt_amount_confirmed),
                              'confirmado_libro', max(l.v_conf))
      FROM l JOIN public.payments p ON p.id = l.payment_id
     GROUP BY p.id, p.school_id
    HAVING COALESCE(sum(l.monto) FILTER (WHERE l.motivo = 'saldo_a_favor'), 0) > 1
       AND COALESCE(sum(l.monto) FILTER (WHERE l.motivo = 'saldo_a_favor'), 0) + COALESCE(sum(l.monto) FILTER (WHERE l.acredita), 0)
           > GREATEST(COALESCE(max(CASE WHEN COALESCE(NULLIF(upper(btrim(p.ocr_currency)), ''), 'COP') = 'COP' THEN p.ocr_amount END),
                               -- v8: sin lectura actual (el comprobante salió), el valor de la fila de saldo a favor
                               max(l.valor_comprobante) FILTER (WHERE l.motivo = 'saldo_a_favor'), 0),
                      COALESCE(max(p.receipt_amount_confirmed), 0), COALESCE(max(l.v_conf), 0)) * 1.005 + 1
),
-- (18) v8 (D1/D2/D3): fila que ACREDITÓ con un valor mayor que la lectura
--      ACTUAL de su propio cobro, si el grupo tiene más de un archivo o el mismo
--      archivo con lecturas distintas en dos cobros vivos.
arch_g AS (
    SELECT b.school_id, b.gcomp, count(DISTINCT b.receipt_url) AS archivos
      FROM lg b WHERE b.receipt_url IS NOT NULL GROUP BY b.school_id, b.gcomp
),
inv18 AS (
    SELECT CASE WHEN a.valor_comprobante <= COALESCE(x.soporte, 0) * 1.005 + 1
                THEN 'INV18r valor mayor que la lectura de su cobro, respaldado por otra lectura del mismo archivo (revisar)'
                ELSE 'INV18 acreditó con un valor mayor que la lectura de su cobro' END::text,
           a.school_id, a.payment_id::text, CASE WHEN a.es_nuevo THEN 'nuevo' ELSE 'preexistente' END,
           jsonb_build_object('valor', a.valor_comprobante, 'lectura', x.lectura, 'grupo', a.gcomp, 'fila', a.id,
                              'motivo', a.motivo, 'monto', a.monto, 'soporte', x.soporte)
      FROM lg a
      JOIN public.payments p ON p.id = a.payment_id
     CROSS JOIN LATERAL (SELECT CASE WHEN COALESCE(NULLIF(upper(btrim(p.ocr_currency)), ''), 'COP') = 'COP'
                                     THEN NULLIF(p.ocr_amount, 0) END AS lectura,
                                (SELECT max(o.ocr_amount) FROM public.payments o
                                  WHERE o.school_id = p.school_id AND o.id <> p.id AND o.receipt_url = p.receipt_url
                                    AND o.receipt_image_sha256 IS NOT NULL
                                    AND COALESCE(NULLIF(upper(btrim(o.ocr_currency)), ''), 'COP') = 'COP'
                                    AND o.status NOT IN ('rejected', 'cancelled', 'failed')) AS soporte) x
     WHERE a.acredita AND a.motivo <> 'backfill'
       AND x.lectura > 0
       AND a.valor_comprobante > x.lectura * 1.005 + 1
       AND (   COALESCE((SELECT ag.archivos FROM arch_g ag WHERE ag.school_id = a.school_id AND ag.gcomp = a.gcomp), 0) > 1
            OR EXISTS (SELECT 1 FROM public.payments o
                        WHERE o.school_id = p.school_id AND o.id <> p.id AND o.receipt_url = p.receipt_url
                          AND o.status NOT IN ('rejected', 'cancelled', 'failed')
                          AND o.ocr_amount IS DISTINCT FROM p.ocr_amount AND o.ocr_amount > 0))
),
-- (16) N11: cobro abierto SIN archivo con llaves de un comprobante (restos).
inv16 AS (
    SELECT 'INV16 cobro sin archivo con llaves viejas'::text,
           p.school_id, p.id::text, 'preexistente'::text,
           jsonb_build_object('estado', p.status, 'sha', p.receipt_image_sha256 IS NOT NULL,
                              'ocr_reference', p.ocr_reference, 'norm', p.receipt_reference_norm, 'actualizado', p.updated_at)
      FROM public.payments p
     WHERE p.receipt_url IS NULL
       AND p.status IN ('pending', 'overdue', 'partial', 'awaiting_approval')
       AND (p.receipt_image_sha256 IS NOT NULL OR p.ocr_reference IS NOT NULL OR p.receipt_reference_norm IS NOT NULL)
),
-- (16r) N11: en revisión, sin lectura propia, con una referencia que ya acreditó
--       con OTRO archivo (cubierto con una referencia ajena o resto viejo).
inv16r AS (
    SELECT 'INV16r cobro en revisión con la referencia de otro comprobante (revisar)'::text,
           p.school_id, p.id::text, 'nuevo'::text,
           jsonb_build_object('norm', p.receipt_reference_norm, 'archivo', p.receipt_url)
      FROM public.payments p
     WHERE p.status IN ('awaiting_approval', 'glosado')
       AND p.receipt_url IS NOT NULL AND p.receipt_image_sha256 IS NULL AND p.ocr_reference IS NULL
       AND public._libro_ref(NULL, p.receipt_reference_norm) IS NOT NULL
       AND EXISTS (SELECT 1 FROM lg r WHERE r.school_id = p.school_id AND r.acredita
                      AND r.referencia = public._libro_ref(NULL, p.receipt_reference_norm)
                      AND NOT EXISTS (SELECT 1 FROM lg u WHERE u.school_id = p.school_id AND u.gcomp = r.gcomp
                                         AND u.receipt_url = p.receipt_url))
),
-- (17r) N12: fusión de dos grupos que YA tenían plata acreditada los dos (por
--       cobros distintos del que fusionó): revisar que sea el mismo comprobante.
inv17r AS (
    SELECT 'INV17r fusión de dos comprobantes con plata acreditada (revisar)'::text,
           f.school_id, f.id::text, 'nuevo'::text,
           jsonb_build_object('grupo_destino', f.grupo_destino, 'grupo_absorbido', f.grupo_absorbido,
                              'llaves_absorbidas', to_jsonb(f.llaves), 'cobro', f.payment_id, 'cuando', f.created_at)
      FROM public.payment_receipt_grupo_fusion f, param
     WHERE f.created_at >= param.desde
       AND EXISTS (SELECT 1 FROM l x WHERE x.school_id = f.school_id AND x.acredita
                      AND (x.created_at < f.created_at OR x.payment_id IS DISTINCT FROM f.payment_id)
                      AND x.ks && f.llaves)
       AND EXISTS (SELECT 1 FROM l x
                     JOIN public.payment_receipt_grupo_llave m ON m.school_id = x.school_id AND m.grupo = f.grupo_destino
                    WHERE x.school_id = f.school_id AND x.acredita
                      AND (x.created_at < f.created_at OR x.payment_id IS DISTINCT FROM f.payment_id)
                      AND m.llave = ANY (x.ks) AND NOT (x.ks && f.llaves))
)
SELECT * FROM inv1
UNION ALL SELECT * FROM inv2
UNION ALL SELECT * FROM inv3
UNION ALL SELECT * FROM inv4
UNION ALL SELECT * FROM inv5
UNION ALL SELECT * FROM inv6
UNION ALL SELECT * FROM inv7
UNION ALL SELECT * FROM inv8
UNION ALL SELECT * FROM inv9
UNION ALL SELECT * FROM inv10
UNION ALL SELECT * FROM inv11
UNION ALL SELECT * FROM inv12
UNION ALL SELECT * FROM inv13
UNION ALL SELECT * FROM inv14
UNION ALL SELECT * FROM inv15
UNION ALL SELECT * FROM inv16
UNION ALL SELECT * FROM inv16r
UNION ALL SELECT * FROM inv17r
UNION ALL SELECT * FROM inv18
ORDER BY 1, 4, 2, 3;
