# Runbook — libro de comprobantes (pagos seguros)

Migraciones: `20261127130504` (libro, grupos, núcleo, guarda), `130507`, `130509` (mover, historial) y `155727`.
Este runbook dice cómo operar el libro sin tumbar la base y cómo vigilarlo.

## 1. Qué es un «comprobante» para la base

- Cada fila de `payment_receipt_ledger` que acredita plata lleva sus llaves: `sha:` (huella de la imagen), `ref:` (referencia normalizada) y `url:` (archivo).
- `payment_receipt_grupo_llave` junta las llaves en **grupos**. Dos llaves del mismo grupo son el mismo comprobante aunque nunca hayan aparecido juntas:
  - el hermano «cubierto» por el bot, que solo tiene el archivo;
  - la copia que llegó por WhatsApp con otro archivo, otro sha y la referencia escrita distinto.
- Si una llave nueva une dos grupos, se fusionan. `payment_receipt_grupo_fusion` registra cada fusión.
- Neto, valor, «otra familia», historial y candados se calculan por **grupo**.
- El valor de un comprobante para volver a usarlo (v7) sale **solo de las filas del libro que acreditaron** (aprobación, backfill, glosa aceptada). Si el grupo todavía no acreditó, es la mayor **lectura** del grupo. Bajar el confirmado con una nota no libera valor.
- v8: solo cuentan las acreditaciones **vigentes** (si se anuló, despagó, movió o borró el cobro que fijó el valor, el grupo vuelve a «sin valor» y toma la lectura nueva). Una lectura que **no es del servidor** (la de «Registrar pago» o la que la administración escribe desde el navegador, marcada `receipt_image_sha256_source = 'admin_lectura'`) no fija valor por encima de lo que se acredita con ella, salvo con nota de ≥ 5 caracteres (queda en la nota de la fila del libro); sin nota tampoco deja saldo a favor (el cobro queda en revisión).
- Lo que **no** da valor: la lectura de un comprobante **rechazado**, ratificado o retirado (fila de evento) y la confirmación de la escuela en **otro** cobro. Una confirmación por encima de la lectura cuenta solo para su cobro y queda en `valor_confirmado`.
- El saldo a favor sale del valor del comprobante de **ese** cobro (su lectura, o lo que la escuela confirmó con nota), no del grupo.
- Referencia normalizada (regla del libro, `_libro_ref`): se quita todo lo que no sea letra o dígito ASCII y se pasa a mayúsculas; menos de 6 caracteres no cuenta. `A71.REF/445-566` → `A71REF445566`.
- El libro es inmutable. La tabla de grupos no lo es: solo la escriben el trigger `trg_prl_grupo` y el backfill.

## 2. Candados (N8): cuántas filas por transacción

Cada acreditación toma advisory locks de transacción:

- uno por llave del comprobante (sha, referencia, archivo y el sha/referencia de los cobros con ese mismo archivo);
- uno por grupo.

Medido en el gemelo (ensayo v6, AUD6-6):

| Operación | Candados advisory retenidos hasta el COMMIT |
|---|---|
| Una aprobación por el núcleo (`aprobar_comprobante`) | **3** (llaves sha, referencia y archivo) **+ 1 por grupo** si el comprobante ya tiene grupo (reuso, copia, hermano cubierto): 3–5 |
| UPDATE masivo de N comprobantes en UNA sentencia | **≈ 3,0 por fila** (200 filas: 600 candados, 1,7 s en el gemelo); hasta ~5 por fila si los comprobantes ya tienen grupo |

La tabla de locks de prod es compartida por todo el clúster: `max_locks_per_transaction` 64 × `max_connections` 120 = **7.680** entradas.
Si una sola transacción la llena, **todas** las sesiones fallan con «out of shared memory», login incluido.

**Reglas**

1. **Nunca aprobar ni corregir más de 500 cobros con comprobante en una transacción.** Ni desde el SQL editor ni con un script. Partir en lotes de ≤ 500 con `COMMIT` entre lotes.
2. Las RPC de la app ya están acotadas por diseño. Todas por debajo de ~400 candados:
   - cada aprobación es su propia transacción (la hoja, «Aprobar verdes» y el bot llaman una RPC por cobro);
   - `register_manual_payments*`: máximo 50 cobros (familia: 12);
   - `mover_comprobante_a_cobros` y `wa_cubrir_cobros_con_comprobante`: máximo 8.
3. No toman candados: los eventos (rechazo, ratificada, retirado), los reversos (anular, despagar, borrar), el «otro medio», la mora (`apply_late_fees`) y `open_month` (no acreditan plata de un comprobante). El cron `ratify_expired_glosas` solo escribe eventos.
4. El backfill de la migración arma los grupos en **una** sentencia, sin un candado por fila.
5. Si aparece «out of shared memory» o «could not obtain lock», cancelar la transacción grande (`pg_cancel_backend`). Los advisory locks se sueltan con el ROLLBACK.

## 3. Antes de aplicar

1. Correr `docs/libro_comprobantes_precheck_backfill.sql` (solo lectura, `npx supabase db query --linked --read-only -f …`) **justo antes**. El 2026-11-27 dio 0 filas.
   - Lista los cobros en `awaiting_approval`/`glosado` con abonos previos.
   - El backfill v6 los registra **sin huella**, así que el comprobante en revisión queda libre para su aprobación.
   - Anotar cuántos hay.
2. Una sola sesión aplica (CLAUDE.md, Disk IO). Orden de aplicación: 130504 → 130507 → 130509.
   - `155727` ya está viva y no se toca.
   - Su trigger `trg_zz_guard_payments_insert_staff` sigue igual.
   - Las huellas de pasarela (N2) las cierra `fn_guard_payments_client` en 130504.
3. `npm run seguridad:invariantes` después de aplicar.

4. v7: después de aplicar, correr **una vez** `supabase/fix_llaves_viejas_rechazo_2026_11_28.sql` (2 cobros vivos con la referencia de un comprobante rechazado; termina en ROLLBACK: cambiar a COMMIT tras revisar).

## 4. Vigilancia después de aplicar

```bash
npx supabase db query --linked --read-only -f docs/invariantes_libro_comprobantes.sql -o json
```

El archivo es `docs/invariantes_libro_comprobantes.sql` (v8). Antes de correrlo, poner en `desde` el día del despliegue.

- Vacío = bien.
- Las filas `INV4r`, `INV5r`, `INV12r`, `INV16r`, `INV17r` e `INV18r` son listas de revisión, no fallas. `INV17r` = dos comprobantes con plata acreditada que se fusionaron: confirmar que eran el mismo.
- **7 días después de desplegar:** volver a medir `INV5r` y agregar como excepción documentada cada proceso del sistema que transicione sin actor y sin mover plata. Las anulaciones de servicio («Status updated via system», pending/overdue/awaiting → cancelled sin plata) ya están como excepción g/h.
- `INV1` (por grupo), `INV12` (valores distintos con plata por encima del **menor**), `INV14` (valor de un comprobante rechazado), `INV15` (saldo a favor mayor que el comprobante de su cobro) = alguien saltó el libro, o hay un hueco nuevo. Escalar.
- `INV18` (una fila acreditó con un valor mayor que la lectura de su propio cobro, sin otra lectura del mismo archivo que lo respalde) = una lectura vieja, una aprobación anulada o una lectura del navegador fijó el valor. Escalar.
- `INV16` (cobro sin archivo con llaves viejas) tiene que dar 0 después de la corrección única.

## 5. Casos de la escuela que cambian con v6

- **Dos cuentas con el mismo celular de perfil** (por ejemplo, la mamá con cuenta de acudiente y cuenta de atleta) **no son la misma familia**:
  - la administración puede acreditar el mismo comprobante a las dos: el cobro queda en revisión con nota y Mapi lo dice (`revision_familia`);
  - el bot y la auto-aprobación no lo hacen.
- **Un cobro con una huella de pasarela vieja** y un comprobante en revisión: al aprobarlo, el comprobante entra al libro y la huella se limpia (queda en la nota del cobro).
- **Borrar un cobro cuyo saldo a favor ya se gastó:** el consumo queda explícito y el cobro que lo usó pasa a revisión. El disponible no queda negativo.
