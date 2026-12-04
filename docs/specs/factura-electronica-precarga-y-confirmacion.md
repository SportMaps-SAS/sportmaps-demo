# Factura electrónica: precarga de datos y confirmación del pagador

Estado: **construido en develop, sin commit ni despliegue** (2026-12-04). Migración
`20261204124558_factura_precarga_confirmacion.sql` **sin aplicar**. P4 aprobada (10 días →
precarga completa a su nombre, si no consumidor final con el flag de la escuela).
Pasos para dejarlo vivo: §5. Extiende
`factura-electronica-preferencia-y-datos-del-pagador.md` (tabla `payer_billing_profiles`,
flujo del bot, `/p/<token>#factura`, `MiFacturaElectronicaCard`: todo eso ya vive).

Pedido: «con los datos de Monster solo pedir los datos que hagan falta y empezar a enviar las
facturas que nos hagan falta; aún faltan los rangos pero todos los flujos deben funcionar».
Debe servir para **toda escuela**, no solo Monster.

## 1. Medición de Monster (2026-12-04)

- **Facturador:** Monster NO tiene fila en `electronic_invoice_providers` (solo Escuela Demo y
  Dynasty). Las credenciales de Factus las tiene el usuario; **falta el rango de numeración DIAN**.
  Entitlements OK: `has_accounting` y `has_invoicing` = true (el ítem del menú se oculta por
  diseño; la función vive en Contabilidad → pestaña «Facturación electrónica»).
- **Pagos `paid`:** 345 (1 sep, 111 oct, 221 nov, 6 dic, 6 sin fecha) ≈ $46,2 M. **Ninguno facturado.**
- **Fuentes externas:** `Datos Plataforma Sede Suba.xlsx` (14 hojas + entrenadores) y
  `Datos Plataforma Sede Norte.xlsx` (1 hoja), mismo formulario de Google: 194 filas, 154
  documentos de deportista únicos, 48 con cédula. Traen dirección, localidad, barrio, celular
  y correo del acudiente/deportista. El nombre y número del acudiente no vienen en celdas
  sino en la foto de su documento (ver actualización abajo).
- **Cruce pagador ↔ base ↔ Excel** (por documento del deportista, luego nombre, celular, correo):

  | Pagador | Pagadores | Cruzan Excel | Con nombre+doc | Falta solo doc |
  |---|---|---|---|---|
  | Acudiente con cuenta (`parent_id`) | 69 | 63 | 1 | 68 |
  | Adulto con cuenta (`user_id`) | 31 | 24 | 22 | 8 |
  | No registrado adulto | 10 | 10 | 10 | 0 |
  | No registrado menor | 45 | 29 | 0 | 20 (25 sin nombre de acudiente) |
  | Menor sin cuenta (`child_id`) | 4 | 1 | 0 | 4 |
  | Pago sin pagador (clínica, clase de prueba, vacacional) | 32 | — | 0 | — |

  **Actualización 2026-12-04 (tarde):** la cédula del acudiente SÍ está en los Excel, como
  **foto** enlazada a Drive (col. «Foto de documento de identidad del acudiente», dueña
  monstersvolleyclub@gmail.com). Se leyeron las 104 fotos de acudientes de menores: **99
  legibles con certeza** (la mayoría verificadas contra la tira del reverso), 2 dudosas y 3
  donde subieron la TI del menor en vez del documento del acudiente. Resultado local
  (scratchpad), no versionado.

  | Pagador | Pagadores | Listos (nombre + doc) | Faltan |
  |---|---|---|---|
  | Acudiente con cuenta | 69 | 58 | 11 |
  | Adulto con cuenta | 31 | 24 | 7 |
  | No registrado adulto | 10 | 10 | 0 |
  | No registrado menor | 45 | 22 | 23 (16 no están en los Excel) |
  | Menor sin cuenta | 4 | 1 | 3 |
  | Pago sin pagador (clínica / clase de prueba / vacacional) | 32 | 0 | 32 (no están en los Excel) |
  | **Total** | **191** | **115** | **76** |

  **232 de 345 pagos (≈ $28,7 M de $46,2 M) quedan listos para facturar a nombre propio.**
  Los números leídos de fotos entran como `por_confirmar`: la familia confirma o corrige.

## 2. Decisiones

| # | Decisión | Estado |
|---|---|---|
| P1 | Menores: la factura va a nombre del **acudiente**; se le pide nombre + cédula (lo demás va precargado). | Aprobada 2026-12-04 |
| P2 | Canales para pedir/confirmar: **campaña WhatsApp ya**, **bot tras el pago**, **app** (Mis pagos) y **correo del estado de cuenta**. Todos muestran lo precargado y piden solo lo que falta. | Aprobada 2026-12-04 |
| P3 | Precarga ≠ consentimiento: lo importado queda como `por_confirmar`. El pagador **confirma** o **corrige**. | Propuesta |
| P4 | **Plazo y caída** (el usuario quiere «factura a cada uno»): se pide durante un plazo por escuela (`config.plazo_confirmacion_dias`, propuesto 10). Al vencer: si la precarga está completa (nombre + doc) se emite **a su nombre** con lo importado; si no, a **consumidor final**. Así toda venta queda facturada y nadie queda colgado. | **Recomendada, por aprobar** |
| P5 | Rezago (oct–dic): se emite con `backfillInvoices` por rango, **solo cuando haya rango DIAN** y después del plazo de P4. Fecha de la factura = día de emisión (la DIAN no admite fecha pasada). | Por aprobar con el contador de Monster |
| P6 | Pagos sin pagador (32): se intenta casar por el nombre del concepto contra Excel y `signup_lead_id`; los que casan entran al flujo, el resto cae a P4. | Propuesta |
| P7 | Sin rango: el facturador queda `enabled=false`; todo lo demás (importar, pedir, confirmar, plazo, simulación de qué saldría) **funciona igual**. Al cargar el rango se prende y el cron + backfill emiten. | Propuesta |

## 3. Cambios por capa

### 3.1 Base (una migración nueva, `npm run migrations:new -- factura-precarga-confirmacion`)
- `payer_billing_profiles`:
  - `preference` admite `por_confirmar` (precargado, aún no confirmado). CHECK de completitud
    NO aplica a `por_confirmar` (puede faltar el doc).
  - `source` admite `importacion`.
  - columnas `phone_number`, `neighborhood` (opcionales), `confirmed_at timestamptz`,
    `import_batch_id uuid`, `deadline_at timestamptz` (vence el plazo de P4).
- Tabla `billing_import_batches` (escuela, archivo, filas, casadas, sin casar, creado_por):
  auditoría de cada importación. RLS: SELECT `user_admin_school_ids()`; escritura solo RPC.
- RPC `factura_pagador_importar(p_school_id, p_filas jsonb)` SECURITY DEFINER: valida
  `p_school_id` contra `user_admin_school_ids()`, casa cada fila con su pagador (mismo orden
  que la medición) y hace upsert **sin pisar** filas `quiere`/`no_quiere`. Devuelve el
  reporte (casadas, sin casar, conflictos). `GRANT EXECUTE … TO authenticated`.
- `factura_pagador_confirmar(...)` / extensión de `factura_pagador_guardar_mio` y
  `_por_token`: pasar `por_confirmar → quiere` con los campos que falten.
- Todo con `SET search_path`, policies envueltas, `REVOKE` explícito; `seguridad:invariantes`.

### 3.2 BFF
- `factura-pagador.service.ts`: resolver cliente con `por_confirmar` **solo** al vencer el plazo
  (P4); antes, el pago espera.
- `POST /api/v1/schools/:id/factura/importar` (admin): recibe el Excel (formulario de Google
  de Monster y genérico por columnas mapeables), **dry-run** primero, luego aplica.
- Bot (`whatsapp-factura.service.ts`): nuevo arranque «confirmar»: muestra lo precargado
  enmascarado + botones **Confirmar / Corregir**; si falta algo, pide solo eso.
  Conectar `ofertaTrasPago()` en `whatsapp-queue.job.ts → aplicarComprobante` (pendiente §5.4).
- Campaña: plantilla Meta nueva `factura_confirmar_datos` (utility) + job por lotes (sin N+1)
  a pagadores `por_confirmar`/`sin_respuesta` de escuelas con facturador.
- Job diario «vence plazo» (P4): marca y deja que el cron/backfill emitan.
- Simulación sin rango (P7): `GET …/factura/previsualizar` → por pago: a quién saldría, con qué
  datos, o qué falta.

### 3.3 Frontend
- Contabilidad → Facturación electrónica: botón **Importar datos de facturación** (subir Excel,
  ver reporte dry-run, aplicar) y tablero: completos / por confirmar / falta doc / consumidor
  final al vencer, con «Reenviar pedido».
- `FacturaElectronicaPreferencia`: modo confirmación (datos precargados + Confirmar / Corregir,
  campos faltantes resaltados). Lo usan Mis pagos y `/p/<token>#factura`.
- Correo del estado de cuenta: texto «Confirma tus datos de factura» cuando hay `por_confirmar`.

### 3.4 Monster (operación, después del código)
1. Crear su facturador `factus_v2` con las credenciales (por variables/BFF, nunca en el repo),
   `enabled=false`, sin rango.
2. Importar Suba + Norte (dry-run → revisar conflictos → aplicar).
3. Lanzar la campaña; el bot y la app ya piden lo que falta.
4. Llegado el rango: cargarlo, emitir 1 factura de prueba, prender `enabled`, backfill oct–dic
   tras el plazo.

## 5. Puesta en marcha (orden)

1. Aplicar la migración (CLI `db query --remote -f`, con registro en `schema_migrations`).
2. Desplegar BFF (Render, manual) y frontend. Sin la migración el BFF degrada solo.
3. Registrar la plantilla `factura_confirmar_datos` (UTILITY) en la WABA de cada escuela:
   `npx tsx scripts/wa-registrar-plantilla.ts factura_confirmar_datos <school_id>`. El job de
   avisos no manda nada hasta que Meta la apruebe.
4. Precargar: pantalla Contabilidad → Facturación electrónica → «Importar datos», o
   `npx tsx scripts/factura-precargar-json.ts <school_id> <filas.json> [--aplicar]`.
   Monster (simulación 2026-12-04): 194 filas, 120 casadas, 151 pagadores, 97 completos.
5. Facturador: credenciales + **rango** + «Facturar cobros desde» + consumidor final, activo.
   Con eso el cron emite lo nuevo cada 15 min y el rezago (desde la fecha) una vez por hora,
   respetando el plazo de confirmación de cada pagador.

## 4. QA
- Unit: casado de filas (doc, nombre, celular, correo), no pisar `quiere`/`no_quiere`,
  resolución de cliente antes/después del plazo.
- Concurrencia: dos confirmaciones simultáneas (app + bot) del mismo pagador.
- RLS: admin de otra escuela no ve ni importa; coach no ve; `anon` nada.
- E2E: importar → bot confirma → app corrige → previsualización muestra a quién sale.
