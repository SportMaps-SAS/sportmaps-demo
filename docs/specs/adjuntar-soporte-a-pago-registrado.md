# Adjuntar soporte a un pago ya registrado — contrato para aprobación

Estado: **borrador para aprobar. Sin código, sin migración, nada aplicado.** (2026-12-11)

## Problema

Un pago registrado como **transferencia sin comprobante** (p. ej. los dos de Manuela y Valeria Alfonso, Dreamers, 2026-11-05, hoy `paid`, `receipt_url` NULL) queda con «N/A» en la columna Soporte del Historial de Gestión de Pagos y no hay forma de adjuntar el archivo después. Hoy el único camino es anular y volver a registrar, que pierde el rastro del descuento y mueve plata real.

## Lo que se verificó (base viva, solo lectura, 2026-12-11)

No existe una RPC/endpoint que ligue un `receipt_url` NUEVO a un cobro ya pagado con las protecciones del libro. Revisadas:

| Función | Por qué no sirve |
|---|---|
| `mover_comprobante_a_cobros(p_origen, p_destinos, …)` | Mueve un comprobante que **ya está** en un cobro origen hacia otros; no sube archivos nuevos. |
| `aprobar_comprobante(_nucleo/_por)` | Es para comprobantes **en revisión** (`awaiting_approval`): cambia estado y acredita. El cobro ya está `paid`. |
| `reject_payment_receipt`, `wa_*` | Rechazo / cola de WhatsApp: otro flujo. |
| `corregir_metodo_pago` | Solo efectivo↔transferencia. Sirve de **modelo de gates y auditoría** (ver abajo), no hace el trabajo. |
| `UPDATE payments SET receipt_url = …` directo (sesión admin) | Disparan `fn_guard_payments_client` (bloquea con `PAYMENT_FIELD_LOCKED: receipt_url (ese comprobante ya se acreditó)` si el libro ya lo tiene) y `fn_payments_libro_comprobantes`, que ante un `receipt_url` nuevo en un cobro que ya acredita **intenta acreditar el comprobante en el libro** (`comprobante_ya_acreditado`, `comprobante_otra_familia`, o doble acreditación del valor). Efecto no verificado sin escribir → no se usa. |

Estado del libro para esos dos pagos: **0 filas** en `payment_receipt_ledger` (se registraron sin comprobante).
Columnas de `payments` que intervienen: `receipt_url`, `receipt_image_sha256`, `receipt_image_sha256_source`, `ocr_reference`, `receipt_reference_norm`, `ocr_amount`, `ocr_date`, `receipt_verdict*`, `receipt_storage_bucket`, `receipt_submitted_at`.

> No se leyó a fondo `docs/runbook-libro-comprobantes.md` ni el cuerpo completo de `fn_payments_libro_comprobantes` (≈19 KB). El punto 4 de «Preguntas abiertas» depende de eso.

## Contrato propuesto

### RPC `public.adjuntar_soporte_a_pago(p_payment_id uuid, p_receipt_url text, p_receipt_sha256 text, p_receipt_fields jsonb, p_nota text) RETURNS jsonb`

`SECURITY DEFINER`, `SET search_path = pg_catalog, public, pg_temp`, `GRANT EXECUTE … TO authenticated` (la pantalla la llama con la sesión de la admin), nada para `anon`.

**Gates (copiados del patrón de `corregir_metodo_pago`):**
1. `auth.uid()` no nulo.
2. Tomar el pago `FOR UPDATE`.
3. Alcance: `v_p.school_id = ANY (user_admin_school_ids()) OR is_super_admin()` (la escuela **del pago**, no «admin de alguna escuela»).
4. `school_is_operational(v_p.school_id)`.
5. `status = 'paid'`; `receipt_url IS NULL` (si ya tiene soporte → `ya_tiene_soporte`, no se reemplaza aquí).
6. Método efectivo/transferencia **sin huella de pasarela** (`provider_transaction_id`, `wompi_*` nulos). Si el pago está como **efectivo**, primero «Corregir método» (así se evita contradecir `corregir_metodo_pago`, que impide efectivo con comprobante).
7. `p_receipt_url` debe empezar por la carpeta de la escuela del pago en el bucket `payment-receipts` y sin `..` (misma regla de ruta que `fn_guard_payments_client`).
8. **No cambia** monto, `amount_paid`, fecha, método, estado, descuentos ni saldo a favor.

**Anti-duplicado y misma familia (el punto que no se puede improvisar):**
- `p_receipt_sha256` lo calcula el BFF con el mismo método que ya usa para comprobantes (no el cliente).
- Antes de escribir: `_libro_url_acreditada(school, url)` y `_libro_neto_k` / `_libro_neto_otras_familias_k` con las llaves `sha`/`ref`/`url` → si ya acreditó otro cobro: `RAISE 'soporte_ya_vinculado' USING ERRCODE = '23505'` (la pantalla ya traduce 23505 como «Este soporte ya está vinculado a otro pago de la escuela. Revísalo en Validación de Cobros…»); si acreditó **otra familia**: `comprobante_otra_familia`.
- Hermanas con un solo comprobante: el mismo archivo puede ligarse a los cobros de la misma familia hasta cubrir el valor del archivo (misma regla que `mover_comprobante_a_cobros`: `_libro_misma_familia`, tope = valor − neto acreditado).

**Libro:** el archivo debe quedar anotado en `payment_receipt_ledger` como respaldo del monto **ya pagado** (para que ese mismo archivo no pueda pagar otro cobro). Se hace por la vía interna del libro con `sportmaps.libro_motivo = 'soporte_adjuntado_despues'` y la autorización `payment_receipt_ledger_autorizacion`, sin crear acreditación adicional (monto = `amount_paid` del cobro, no más). *Detalle exacto: ver «Preguntas abiertas» 1.*

**Auditoría:** `INSERT INTO payment_audit_logs (payment_id, school_id, old_status, new_status, changed_by, notes)` con `old_status = new_status = 'paid'` y `notes = 'Soporte adjuntado después del pago: <archivo>. <p_nota>'`, igual que `corregir_metodo_pago`. Además anotar en `notes` del pago la línea `[Soporte adjunto después · <fecha> · por <quién>]`.

**Retorno:** `{ ok: true, payment_id, receipt_url, ledger: <filas insertadas> }`.

### BFF (opcional, recomendado)
`POST /payments/:id/attach-receipt`: sube/valida el archivo (lectura OCR y veredicto como `validateReceipt`, `dateMode='any'`, rojo informativo), calcula `sha256`, llama la RPC con la sesión del usuario. Si se prefiere cero BFF nuevo, el frontend sube a Storage con `FileUpload` (como `RegisterCashPaymentModal`) y llama la RPC con un `sha256` calculado en el cliente — **menos recomendable** (el cliente podría mentir sobre el hash).

### Frontend
- Botón «Adjuntar soporte» en la fila del Historial (`PaymentsAutomationPage.tsx`, columna Soporte) cuando `status='paid'`, método transferencia, sin `receipt_url`, y el usuario es owner/admin/school_admin.
- Nuevo `components/payment/AdjuntarSoporteDialog.tsx`: `FileUpload` (`bucket="payment-receipts"`, `validateReceipt`, `dateMode="any"`, `blockOnRedVerdict={false}`, `expectedAmount = amount_paid`), avisos del veredicto, nota opcional, botón «Adjuntar». Errores: 23505 → mensaje de soporte repetido; `comprobante_otra_familia`; `sin_permiso`; `ya_tiene_soporte`. Al cerrar con éxito refresca el historial.
- Pruebas vitest: botón solo en pagos elegibles y para roles admin; efectivo muestra «cambia el método primero»; 23505 y otra-familia se explican; éxito refresca; no se llama la RPC sin archivo.
- Pruebas de base (con `ROLLBACK`, gemelo local, nunca prod): éxito; reintento idempotente; mismo archivo en otro cobro de otra familia → 23505/otra_familia; mismo archivo en hermana de la misma familia; no-admin → `sin_permiso`; no cambia `amount`, `amount_paid`, `payment_date`; deja fila de auditoría.

## Preguntas abiertas (para quien apruebe)

1. **Cómo anota el libro un soporte posterior.** El trigger `fn_payments_libro_comprobantes` acredita al ver un `receipt_url` nuevo en un cobro que ya acredita. Hay que decidir si la RPC (a) pasa por el trigger con el GUC/autorización existentes y verifica que no doble-acredite, o (b) escribe directo una fila de libro con `monto = amount_paid` y deshabilita el trigger solo en esa sentencia. Necesita leer `fn_payments_libro_comprobantes` completo y probarlo en el gemelo.
2. ¿Se permite **reemplazar** un soporte existente? Propuesto: no (solo adjuntar donde no hay).
3. ¿Mes cerrado (`monthly_closes`) bloquea? No cambia plata, así que propuesto: no bloquea, pero queda auditado.
4. Pagos en **efectivo**: propuesto exigir «Corregir método» primero.
5. Aprobación de la migración (RPC nueva) y de aplicarla con una sola sesión de migraciones (regla del repo: una sola sesión aplica DDL; `types.ts` se regenera una vez al final).

## Primer uso esperado
Los dos pagos de Dreamers (Manuela Alfonso Fonseca $116.375 y Valeria Alfonso $110.250, transferencia, 2026-11-05) para adjuntarles el mismo comprobante de $226.625 (misma familia, un solo archivo).
