# Inventario de ambientes, servicios y variables — corte 2026-12-30

Insumo para separar las bases de datos (plan F2 de [plan-arquitectura-robusta-2026-10.md](plan-arquitectura-robusta-2026-10.md)) y para automatizar con IA sin riesgo sobre producción.

**Alcance y límites.** Salió de leer el repo: código, `render.yaml`, `vercel.json`, CI, Codemagic, edge functions, migraciones y scripts. Solo se leyeron **nombres** de variables, nunca valores. **No se vieron** los dashboards de Render, Vercel ni Codemagic: ahí vive el valor real y puede haber deriva respecto al repo (ya pasó: ver §3). Los nombres salen del código, así que alguno puede estar muerto.

## 1. Hallazgo central

`dev`, `stg` y `prod` comparten **una sola base Supabase** (`luebjarufsiadojhvxgi`). Los tres BFF de [render.yaml](../render.yaml) tienen el mismo `SUPABASE_URL`, y los `.env` locales de `frontend/` y `bff/` también apuntan a ella. Ver `docs/gotchas-tecnicos.md` ("Una sola Supabase para todo").

Un segundo proyecto, `kbgwjkbqsabnsajdmgxn`, aparece solo como "staging por default" en `frontend/e2e/helpers/auth.ts` y en `frontend/e2e/README.md`. **No se sabe si sigue vivo.**

## 2. Servicios y a qué base apuntan

| Servicio | Rama / dominio | Base |
|---|---|---|
| Vercel `sportmaps-dev` | develop · dev.sportmaps.co | prod (compartida) |
| Vercel `sportmaps-stg` | staging · stg.sportmaps.co | prod. El `vercel.json` raíz redirige casi todo a app.sportmaps.co, así que hoy no es un ambiente real |
| Vercel `sportmaps-prod` | main · app.sportmaps.co | prod |
| Vercel `sportmaps-demo` | demo | prod |
| Render `sportmaps-bff-dev` / `-stg` / `-prod` | develop / staging / main | la misma base los tres |
| Render `sportmaps-demo` (Python, Wompi) | — | legacy; el plan F1 propone evaluar borrarlo |
| `backend/` (FastAPI + MongoDB) | — | legacy, excluido de Vercel por `.vercelignore` |
| Codemagic iOS (`appstore_ios`) | manual | sus propias `VITE_*` |
| Capacitor / Android | — | toma `VITE_*` al construir |
| Puentes GymRM / Dreamers y ZKTeco | — | conectados a `bffdev`: dev hace de producción (plan F1) |

Los cuatro proyectos de Vercel comparten un repo y un `vercel.json`. `vercel-ignore-build.sh` filtra por `VERCEL_PROJECT_BRANCH`.

## 3. Variables del BFF (más de 250 nombres únicos)

Qué debe cambiar en un staging separado:

| Grupo | Variables clave | En staging |
|---|---|---|
| Base | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` | Del proyecto nuevo |
| URLs / CORS | `FRONTEND_URL`, `FAMILIAS_APP_URL`, `FAMILIAS_BFF_URL`, `PUBLIC_API_URL`, `BFF_PUBLIC_URL`, `CORS_ORIGIN`, `CORS_EXTRA_ORIGINS`, `CORS_PREVIEW_PATTERN`, `MCP_PUBLIC_URL`, `MP_NOTIFICATION_URL` | Propias |
| Pagos | `MP_ACCESS_TOKEN_DEFAULT`, `MP_PUBLIC_KEY_DEFAULT`, `MP_WEBHOOK_SECRET_DEFAULT`, `MP_ENV`, `WOMPI_*` (6), `EFIPAY_SANDBOX_*`, `PAGO_PUBLICO_PERMITE_SANDBOX`, `PAGO_PUBLICO_PERMITE_LLAVES_ENV`, `PAYMENT_TOKENS_ENC_KEY` | **Sandbox obligatorio** |
| Factura electrónica | `FACTUS_SANDBOX_*` (6), `FACTUS_ALLOWED_HOSTS`, `FACTUS_PAY_*` | Sandbox |
| WhatsApp / Meta | `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_TOKEN_ENC_KEY`, `META_APP_ID`, `META_APP_SECRET`, `META_LOGIN_CONFIG_ID`, `PLATFORM_WA_*`, ~20 listas `WA_*` por `school_id` | App y número de pruebas |
| IA / LLM | `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `DEEPL_API_KEY`, `*_MODEL`, `OCR_PROVIDER`, `BATERIA_IA_*`, `TACTICAL_AI_*` | Llaves aparte con tope de gasto |
| Mapi | `MAPI_AGENT_ENABLED`, `MAPI_PLATA_POR`, `MAPI_SIN_MODELO`, `MAPI_*_ACCIONES`, `MAPI_WA_*`, `MAPI_EVALS_*` | Apagadas por defecto |
| MCP | `MCP_ENABLED`, `MCP_VERIFIED_REDIRECT_URIS`, `MCP_*_RATE_LIMIT*` | Propias |
| Correo / push | `RESEND_*`, `SIMULATE_EMAILS`, `SUPPORT_ALERT_EMAIL`, `BOT_REPORT_EMAIL`, `VAPID_*`, `FIREBASE_SERVICE_ACCOUNT*` | `SIMULATE_EMAILS=true` |
| Secretos criptográficos | `FIRMA_SESSION_SECRET`, `FIRMA_DOC_KEY`, `AUTOPAY_PHONE_HMAC_KEY`, `*_CRON_SECRET`, `TOURNAMENT_*_SECRET`, `RESERVATIONS_TOKEN_SECRET`, `BRIDGE_API_KEY` | Distintos de prod |
| Crons y kill-switches | `CRONS_ENABLED` + ~40 `DISABLE_*` | `CRONS_ENABLED=false` |
| Observabilidad / móvil | `SENTRY_*`, `MOBILE_MIN/LATEST_VERSION_*`, `LOG_LEVEL` | Entorno propio |

Notas:
- Los secretos de cifrado (`WHATSAPP_TOKEN_ENC_KEY`, `PAYMENT_TOKENS_ENC_KEY`) deben ser distintos por ambiente. Con datos sintéticos no hay problema; si algún día se copian filas cifradas de prod, no se podrán descifrar.
- Varios crons corren solo con `NODE_ENV=production`. Staging usa `NODE_ENV=staging`, así que queda cubierto.
- **Deriva repo ↔ dashboard:** `bff/src/jobs/maintenance.job.ts` (≈ líneas 72-81) anota que el 2026-10-27 `sportmaps-bff-dev` no tenía `CRONS_ENABLED=false` en el dashboard aunque `render.yaml` lo declare.
- `bff/src/index.ts` aborta el arranque si `MP_ENV=sandbox` convive con una credencial `APP_USR-` de producción (`assertMpEnvCoherente`).

## 4. Variables del frontend (`VITE_*`, se hornean al construir)

`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_ANON_KEY`, `VITE_BFF_URL`, `VITE_API_URL`, `VITE_MP_PUBLIC_KEY_DEFAULT`, `VITE_WOMPI_PUBLIC_KEY`, `VITE_META_APP_ID`, `VITE_META_ES_CONFIG_ID`, `VITE_VAPID_PUBLIC_KEY`, `VITE_TURNSTILE_SITE_KEY`, `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT`, `VITE_APP_ENV`, `VITE_SALES_WHATSAPP`, `VITE_DEMO_SCHOOL_EMAIL`, `VITE_LANDING_URL`, y los flags `VITE_ESCUELA_V2`, `VITE_ACUDIENTE_V2`, `VITE_ENTRENADOR_V2`, `VITE_DEPORTISTA_V2`, `VITE_FINANZAS_V2`, `VITE_COBROS_Y_PAGOS`, `VITE_GLOSAS_HABILITADAS`, `VITE_BLOQUEO_MORA_SAAS`, `VITE_LOTE_VERDES_ACTIVO`, `VITE_OFFLINE_MODE`, `VITE_SHOW_EXPLORE`, `VITE_V2A_RETIRAR`, `VITE_ADDON_NUTRICION_VENTA`.

- Se hornean al construir: cambiar de base exige **reconstruir cada proyecto de Vercel** y el build de Codemagic.
- `.github/workflows/ci.yml` ya pide secretos `*_STAGING` (`VITE_SUPABASE_URL_STAGING`, `VITE_SUPABASE_PUBLISHABLE_KEY_STAGING`); probablemente apuntan hoy a la misma base.
- `frontend/vercel.json` manda los manifest PWA a `sportmaps-bff-dev.onrender.com`; el `vercel.json` raíz usa `bffdev.sportmaps.co`. Manda el raíz.

## 5. Lo que vive dentro de la base

- **Edge Functions (7):** `analyze-receipt`, `payment-reminders-cron`, `platform-admin-hook`, `run-recurring-charges`, `send-email`, `send-push-notification`, `wompi-sign`. Secretos en `Deno.env`: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, `BFF_PUBLIC_URL`, `RECURRING_CRON_SECRET`, `RESEND_API_KEY`, `VAPID_*`, `WOMPI_INTEGRITY_SECRET`. Hay que recrearlos por proyecto.
- **pg_cron:** 17 migraciones programan jobs. **pg_net:** 7 migraciones lo usan.
  - Las URLs **no están escritas** en las migraciones: salen de `app.supabase_url` (setting), `notification_settings.bff_dispatch_url`, `platform_config.autopay_runner.base_url`, y de secretos del Vault (`notif_dispatch_secret`, `autopay_cron_secret`).
  - En un proyecto nuevo esos valores nacen vacíos y los jobs quedan apagados: no llaman al BFF de prod. Hay que configurarlos a propósito.
- **Storage:** 20 migraciones crean buckets. Usados por código: `payment-receipts`, `identity-documents`, `clinical-files`, `avatars`, `equipment-photos`, `accounting-receipts`, `school-assets`.
- **Auth:** Google OAuth, redirect URLs y plantillas se configuran en el dashboard de cada proyecto, no en el repo.
- Migraciones en el repo: 1043. Hay ~82 sin registro en `schema_migrations` y esquema sin versionar, por eso **la línea base de staging sale de un dump y no de reproducir las migraciones**.

## 6. Dónde está la base de prod escrita a mano

| Lugar | Estado |
|---|---|
| `.mcp.json` y `.codex/config.toml` (MCP de Supabase con `database`) | **Cerrado 2026-12-30:** `read_only=true`. Ya no permite DDL ni `apply_migration` por MCP; las migraciones van por el CLI |
| `bff/src/scripts/apply-rls.ts`, `scripts/apply-rls-fix.mjs`, `frontend/scripts/{create-demo-users,fix-demo-profiles,fix-missing-staff,setup-demo-data,check-parents-athletes}.mjs` | **Cerrado 2026-12-30:** sin default a prod; exigen `SUPABASE_URL` |
| `frontend/e2e/qa-discovery/periodizacion-mesociclo-microciclo.spec.ts:25` | Pendiente: cae a la URL de prod si falta `PLAYWRIGHT_SUPABASE_URL` (los e2e pasan por `guard-no-prod.ts`) |
| `supabase/.temp/project-ref`, `frontend/supabase/.temp/*` | Pendiente: el CLI sigue enlazado a prod; se cambia al existir staging |
| `supabase/functions/send-email/index.ts`, `bff/src/jobs/bienvenida-escuelas.job.ts`, `bff/src/data/help-articles.ts`, `bff/scripts/campana-bf-escuelas.ts` | Pendiente: logos e imágenes servidos desde el storage de prod. No rompe, pero hay que migrar los assets |

Los cierres del 2026-12-30 están en el commit `3de2ab69` (ya en `origin/develop`).

## 7. Lo que ya existe a favor

- Guardas anti-producción: `bff/test/guard-no-prod.ts` y `frontend/e2e/helpers/guard-no-prod.ts` abortan si detectan el ref de prod o una llave `pub_prod_`.
- Gemelo local en Docker (`supabase/qa-twin`, `npm run qa:twin:*`, `npm run qa:dump-schema`). Ver [qa-gemelo-local.md](qa-gemelo-local.md).
- Plan F2 con la separación descrita; se redactó cuando eran planes Free y hoy la cuenta es Pro.

## 8. Pendiente de verificar

- Valores reales en los dashboards de Render, Vercel y Codemagic.
- Si el proyecto `kbgw…` sigue existiendo.
- A qué BFF apunta cada webhook externo (Meta, Wompi, Mercado Pago, Resend inbound).
- Mapa de dominios y DNS: `bffdev`, `bffprod`, `dev.`, `stg.`.
- ~~Dump de esquema fresco como línea base~~ **Hecho el 2026-12-31** (`npm run qa:dump-schema`, 367 s, en `supabase/qa-twin/dump/`, ignorado por git): 473 tablas, 32 vistas, 1398 funciones, 1008 policies, 346 triggers, 20 buckets, 62 policies de storage; 0 sentencias `INSERT`/`COPY`. Frente al dump del 2026-12-12: +26 tablas, +66 funciones, +13 policies, +9 triggers y el bucket `school-documents`. El primer intento falló con `EAUTHQUERY` en el CLI 2.78.1; se resolvió actualizando a 3.8.0 (Scoop). Falta cargarlo en el proyecto de staging, que aún no existe.

## 9. Orden sugerido

1. Dump de esquema de prod en hora valle (línea base).
2. Crear el proyecto Supabase de staging y cargar el dump.
3. Datos sintéticos; nunca copiar filas reales (hay menores).
4. Un juego de variables por ambiente (§3 y §4), pasarelas en sandbox.
5. Cambiar de a uno: primero dev, luego stg; prod no se toca.
6. Flujo de promoción dev → stg → prod con `migrations:check` en CI y `types.ts` regenerado una vez al final del lote.
