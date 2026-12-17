# Pasarela Efipay — spec de integración

Estado: **BORRADOR para aprobar. Nada de esto está cableado.** Hermanos: `pasarela-bold-y-adaptador-de-proveedores.md` (diseño del adaptador) y `pasarela-bold-plan-de-migraciones.md`. Origen: `docs/plan-v2-mcp-efipay-2026-12-16.md` §2.
Fuente de la API: docs.efipay.co (leída 2026-12-17). Lo marcado **[VERIFICAR]** no está en la doc pública y se cierra en sandbox (E0).

Ya existe (puro y con pruebas, sin cablear): `bff/src/services/efipay.service.ts`, `bff/src/services/efipay.webhook.ts`, `bff/src/services/efipay.webhook.test.ts`.

## 1. Hechos de la API

| Tema | Dato |
|---|---|
| Base | `https://sag.efipay.co/api/v1`; un solo dominio, el **tipo de token** decide prueba/producción |
| Auth | `Authorization: Bearer <token>` |
| Crear cobro | `POST /payment/generate-payment`. Body: `payment{description 4-191, amount (pesos, hasta 2 decimales), currency_type COP, checkout_type redirect}`, `office` (id de sucursal, entero), `advanced_options.references` (1-3). Respuesta redirect: `{saved, payment_id, url}`. La `url` va firmada: no modificarla |
| Un cobro = un intento | Cada `payment_id` admite **una** transacción; si se rechaza, se crea otro `payment_id` |
| Idempotencia de creación | Header `X-Idempotency-Enabled: true` + `references`: reintentos en 24 h devuelven el mismo cobro |
| Sucursales | `GET /offices/get` → `[{id, name, main, active}]`; el `id` es el `office` |
| Consultar | Respuesta envuelta en `{data:{…}}`. `POST /payment/transaction-status/{payment_id}` (último intento), `/payment/all-transaction-status/{payment_id}`, `/payment/transaction/{transaction_id}` (404 si no es del comercio) |
| Reembolso | `POST /payment/refund-transaction` `{transaction_id, comment 1-255, amount?}`; solo tarjeta Visa/MC, < 1 año, sin contracargo, no tokenizada, antes de las 21:00 |
| Webhook | `POST` JSON, header `Signature` = HMAC-SHA256 hex minúscula (64) del **cuerpo crudo** con el **token de webhooks** (distinto del de API, uno por comercio, igual en prueba y producción, sin rotación). Sin timestamp. Timeout 3 s; 7 reintentos en ~17 h. `meta.event_id` estable entre reintentos |
| Eventos de pagos | `transaction.status_changed` (trae `transaction`, `checkout`, `meta`) y `transaction.expired` (trae `error`, `transaction`, `payment_gateway`, `meta`; `transaction_id` y `amount` nulos; el monto está en `payment_gateway.total`) |
| Estado | Decidir por `transaction.status_key`: `approved, rejected, failed, for_pay, cancelled, reversed, authorized`. `status` es solo texto de pantalla. Un aprobado puede llegar luego como `cancelled`/`reversed`. `Pendiente` NO es rechazo |
| Medio | `transaction.payment_method`: `credit, pse, debit, cash` |
| Referencias | `transaction.reference_1..3` (no hay array); también en `checkout.payment_gateway.advanced_option.references` |
| Reenvío manual | `GET /api/v1/events`, `POST /api/v1/events/{id}/resend` (historial 30 días): útil para reconciliar |

## 2. Modelo de dinero

Manda el plan §2.2: **opción A** (cada escuela su comercio Efipay, SportMaps como referido con reparto pactado fuera del flujo) más **C** (recargo `online_fee_pct`, parametrizado por pasarela). SportMaps no toca fondos (`payment_mode='direct'`). **B está fuera** sin concepto jurídico. Todo este spec asume A+C.

## 3. Mapeos

Estados (`status_key` → `payments.status`, que es TEXT; nunca castear a `pay_status`):

| status_key | interno | nota |
|---|---|---|
| approved | `paid` | solo tras re-consulta (§5) |
| rejected | `rejected` | incluye `transaction.expired` |
| failed | `failed` | |
| cancelled, reversed | `refunded` | puede llegar después de un `approved` |
| authorized, for_pay, desconocido | `pending` | un estado nuevo nunca marca fallo (distinto de MP, aquí `Pendiente` es normal) |

Medios → CHECK de `payments.payment_method` (`pse|card|transfer|cash|other`): `credit,debit→card`, `pse→pse`, `cash→cash`, resto→`other`. Implementado en `mapEfipayStatus` / `mapEfipayPaymentMethod`.

Correlación: `references[0] = SCH-<payment_id>` (id del `payments` local); `provider_reference` = `payment_id` de Efipay; `provider_transaction_id` = `transaction_id` cuando aparezca. Un `payment_id` local = un intento; tras rechazo se crea un cobro Efipay nuevo.

## 4. Fases (archivos exactos)

**E0 — Sandbox (herramientas listas, falta el token de prueba).** `bff/scripts/efipay-sandbox.ts` (`sucursales`, `cobro`, `estado`; lee `EFIPAY_SANDBOX_TOKEN`) y el webhook de pruebas `POST /api/v1/webhooks/efipay/sandbox` (`bff/src/routes/efipay.ts`; 404 sin `EFIPAY_SANDBOX_WEBHOOK_TOKEN`; no toca la base, solo verifica firma, re-consulta y loguea ids/estados). Comercio de pruebas: id 9073 (el `office` sale de `GET /offices/get`, no es el id de comercio). Con token de pruebas: un `generate-payment` real, pagar, capturar un `status_changed` y un `expired`. Cerrar **[VERIFICAR]**: forma exacta de la respuesta de `transaction-status` (¿`status_key` en raíz o dentro de `transaction`? el cliente tolera ambas), formato de `amount` en COP, `meta.event_id` presente, PSE disponible en sandbox, prefijo de tokens, lista de `office`.

**E0 — resultados en sandbox (2026-12-17, comercio 9073, sucursal `office=10127`).** Un cobro aprobado y uno fallido con tarjeta, por `redirect`. Cerrado: (1) `transaction-status` responde `{data:{…}}` plano, con `status_key` en `data`; (2) `amount` llega como número en pesos (`20000`); (3) sin intento: `status_key='pending'`, `transaction_id` y `amount` nulos; (4) con transacción la respuesta **no** trae `payment_gateway_id` (el cliente conserva el consultado); (5) Efipay rellena `reference_2` con la IP del pagador y `reference_3` con la descripción si no se envían: correlacionar **solo** por `reference_1`; (6) `production:false` y fechas en UTC; (7) un CVV distinto al de la tabla da `failed` («Tarjeta no registrada en el ambiente de pruebas»), no `rejected`. **Webhook real recibido** (túnel al receptor `bff/scripts/efipay-webhook-local.ts`): dos `transaction.status_changed` (`failed` y `approved`), header `Signature` verificado con el token de webhooks, `meta.event_id` presente (UUID, el mismo que muestra el panel en Documentación → Webhooks), `checkout.payment_gateway_id` = `payment_id`, re-consulta coincidente en estado y monto; el panel los marca «Entregado» con 200 al primer intento. El aviso llega segundos después del intento, vía `GuzzleHttp`. Pendiente: `transaction.expired`, reenvío desde el panel (dedup), PSE y prefijo de tokens. Ojo: la cuenta 9073 figura «en revisión» en el panel (funciones limitadas); debe salir de revisión antes de producción.

**E1 — Migración del enum (sola).** Ver §6. Crear: `supabase/migrations/<ts>_payment_provider_efipay.sql` + `supabase/migrations_ledger.json` (vía `npm run migrations:new -- payment_provider_efipay`). Tocar al final del lote: `frontend/src/integrations/supabase/types.ts` (edición mínima del enum).

**E2 — Servicio y política.**
- Ya hecho: `bff/src/services/efipay.service.ts` (crear cobro, consultar, reembolso, fetch inyectable).
- Crear `bff/src/services/pasarelas/efipay.ts` (política: calcula recargo, arma `references`, elige `office`, llama al servicio), siguiendo `pasarelas/wompi.ts` y `pasarelas/mercadopago.ts`.
- Crear `bff/src/routes/efipay.ts` (creación de cobro desde pagos de escuela) y registrarlo en `bff/src/index.ts` junto a `/api/v1/webhooks/*`.
- Tocar `bff/src/routes/payments.routes.ts` y `payment-providers.routes.ts` solo para despachar a la rama `efipay`.

**E3 — Webhook.** En `bff/src/routes/efipay.ts`: `POST /api/v1/webhooks/efipay/webhook` (registrar en `index.ts` después del `express.json` que ya guarda `req.rawBody`, línea ~337; no montar otro parser). Pasos: (1) localizar la escuela por `payment_gateway_id`/`references` para obtener su token de webhook descifrado; (2) `verifyEfipaySignature` con `req.rawBody` y header `Signature`: 401 si falla, sin loguear cuerpo ni llave; (3) `parseEfipayWebhook`; (4) `recordWebhookEvent({provider:'efipay', eventId: dedupKey})` (ampliar `WebhookProvider` en `webhook-events.service.ts`); si `!firstSeen` → 200 `already_processed`; (5) responder **2xx antes de 3 s** y procesar en segundo plano; (6) `markWebhookProcessed/Orphan/Failed`. `transaction.expired` va aparte (sin `transaction_id`, monto en `payment_gateway.total`). Ampliar `bff/src/services/webhook-reprocess.service.ts` para huérfanos de `efipay`.

**E4 — Resolver y alta.** Tocar `bff/src/services/payment-provider.resolver.ts` (tipo `PaymentProvider`, rama `efipay`, `loadProviderConfig`) y la RPC `upsert_school_provider` (migración nueva, DDL en una sola sesión). Mapeo de columnas: token API → `access_token_enc`; token de webhook → `events_secret_enc`; `office` → `public_key`. Cifrado AES-256-GCM como los demás; jamás en logs. Una escuela sin su propio token no cae a ninguno global (modo `direct`).

**E5 — Aplicar mapeos.** Usar `mapEfipayStatus`/`mapEfipayPaymentMethod` en el handler; estado terminal `paid` no retrocede salvo a `refunded`.

**E6 — UI.** `frontend` `PaymentProvidersAdmin` (selector con Efipay y campos token API, token webhook, sucursal); textos fijos «Wompi» en `payment-accounts.ts` y mensajes del bot; recargo por pasarela. La URL del webhook **no** se registra en el panel de Efipay: va en cada cobro (`advanced_options.result_urls.webhook`), así que la escuela no configura nada.

**E7 — Pruebas y piloto.** §7. Piloto con **una** escuela; las pruebas de caracterización de Wompi/MP no cambian.

**E8 — Reembolsos.** Botón solo para tarjeta; PSE/Nequi/efectivo: aviso «no reversible por API». Autopay/tokenización y tienda/reservas/torneos fuera de la primera entrega.

## 5. Seguridad, idempotencia y re-consulta

- **HMAC sobre el Buffer crudo**, `timingSafeEqual` con ambos buffers de 32 bytes, formato hex estricto, nunca lanza.
- **No hay anti-replay** (firma sin timestamp, token único sin rotación): cualquier webhook que llegue a `paid` debe **re-consultar** `consultarEstadoCobro(payment_id)` y exigir `internalStatus==='paid'` **y** monto igual al de `payments` (tolerancia 0) antes de marcar pagado. Si la re-consulta falla: `markWebhookFailed` (reintenta el cron), no se marca.
- Dedup: `webhook_events (provider='efipay', event_id=meta.event_id)`; respaldo `${transaction_id}:${status_key}`; en `expired` `pg-<payment_gateway_id>:rejected`.
- Doble pago: un `payment_id` admite una transacción; igual, el `UPDATE` de `payments` debe ser condicional (`status <> 'paid'`) y el dedup de `payment_splits` por `provider_reference` se mantiene.
- Un token de webhook filtrado permite forjar eventos, pero la re-consulta con el token de API lo neutraliza; por eso la re-consulta es obligatoria, no opcional.
- Llaves: cifradas en BD, jamás en logs ni mensajes de error (el cliente redacta el token).

## 6. Migración del enum (SOLO PROPUESTA, no existe el archivo)

Mismo patrón que Bold (`20261119145807`): sola en su transacción (gate G-ENUM), sin referenciar el valor en el mismo lote, sin reversa.

```sql
-- <ts>_payment_provider_efipay.sql
ALTER TYPE public.payment_provider ADD VALUE IF NOT EXISTS 'efipay';
```

Reglas: `npm run migrations:new -- payment_provider_efipay`; commitear el `.sql` con el ledger; una sola sesión la aplica (`supabase db query --remote -f … --yes`); `types.ts` a mano al final. `webhook_events.provider` y `school_subscriptions_addons.payment_provider` son TEXT: no requieren cambio de enum. La RPC `upsert_school_provider` (E4) va en migración posterior, con `SET search_path`, `GRANT EXECUTE` explícito y gate de alcance adentro. No hace falta tabla nueva: `payment_links.provider_link_id/checkout_url` (Bold) sirven para `payment_id`/`url`.

## 7. Plan de pruebas

Hecho (17 tests, `efipay.webhook.test.ts`): firma válida/mayúsculas/arreglo/cuerpo re-serializado/llave errónea/malformada sin lanzar; mapeo de estados y medios; parseo de `status_changed`, `expired`, sin `event_id`, basura; cliente con fetch inyectado (cuerpo, header de idempotencia, validaciones, el token nunca aparece en errores, reembolso).
Por hacer: handler del webhook (firma inválida 401, duplicado, huérfano, monto distinto, re-consulta fallida, `approved` seguido de `reversed`, `expired`); resolver; reproceso de huérfanos; caracterización de que Wompi/MP no cambian; piloto con una escuela en sandbox y luego producción con monto mínimo.

## 8. Preguntas para el contrato (decide A/B/C)

Las del plan §2.4 (programa partner/split, tarifa y margen, KYC y alta de comercios por API, dispersión y conciliación, IVA, webhook, reembolsos PSE/Nequi/efectivo y contracargos, autopay, exclusividad/SLA), más las que salieron de la doc:
1. ¿Habrá rotación del token de webhooks o firma con timestamp? Hoy no hay forma de invalidar un token filtrado.
2. ¿Hay IPs de origen fijas del webhook para allowlist?
3. ¿Cómo se obtiene el `office` y se crean sucursales por escuela (API o panel)?
4. ¿Límite de uso (rate limit) de `transaction-status` para re-consulta por cada webhook?
5. ¿Los montos con decimales en COP están permitidos en producción o se redondea a pesos?
6. Confirmar que `meta.event_id` viene siempre en pagos y que `expired` se emite una sola vez.
7. Vigencia del cobro (`expired`): ¿configurable por `advanced_options`?
