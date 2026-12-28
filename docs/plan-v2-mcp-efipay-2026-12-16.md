# Plan V2: cimientos legales + MCP + Efipay partner + contenido (2026-12-16)

Estado: **borrador para revisión**. Nada de esto está aplicado a la base ni mergeado. Se trabaja solo en `develop`; no se mergea a `main` por iniciativa propia (CLAUDE.md). Migraciones: una sola sesión aplica DDL, `types.ts` se regenera una vez al final del lote, y no se escribe ninguna migración hasta que se apruebe el plan (CLAUDE.md, «plan antes de código en migraciones»).

Basado en: política v3.0 y términos v3.0 (`frontend/src/pages/PrivacyPage.tsx`, `TermsPage.tsx`), investigación del código (Mapi, BFF, pasarelas) y la documentación pública de Efipay.

---

## 0. Qué cambió en lo legal (insumo de todo lo demás)

| Cambio v3.0 | Consecuencia para el plan |
|---|---|
| SportMaps es **Encargado** de los datos que carga cada escuela (la escuela es Responsable); Anexo A = contrato de transmisión | Toda función que mueve datos de menores a un tercero (IA, MCP, pasarela) se diseña «como encargado»: solo por instrucción de la escuela y con el mínimo de datos |
| Se quitó lo que el código **no hace**: aceptación auditable con IP y versión, reaceptación al iniciar sesión, formulario PQRS, auditoría de accesos privilegiados | Son **deuda de producto** (Fase 0 abajo). Hasta construirlos, el texto no puede afirmarlos |
| §8.3 y términos §10: conectores MCP opcionales, solo admin, 1.ª fase solo lectura y agregados, sin fichas de menores | Define el alcance exacto del MCP v1 |
| §7 de términos: pasarelas (Wompi, Mercado Pago, Efipay «cuando se habilite»); SportMaps proveedor tecnológico, no entidad financiera | **Condiciona el modelo de dinero de Efipay** (sección 2): si SportMaps recibe y dispersa fondos, hay que reescribir esa cláusula y revisar régimen regulatorio |

### Fase 0: cimientos legales (bloquea publicar la v3.0 y el MCP)

| # | Tarea | Dueño | Nota |
|---|---|---|---|
| 0.1 | **Revisión de abogado** de ambos documentos (marcas «ANTES DE PUBLICAR» en los comentarios de cada archivo) | Usuario + abogado | NIT/domicilio, RNBD (SIC), tope de responsabilidad, retracto (Ley 1480), cláusula de riesgos, Ley 2300 |
| 0.2 | **Registro de aceptación**: tabla `legal_acceptances` (user_id, documento, versión, aceptado_en, ip, user_agent) + escribirla en el registro y en la reaceptación | Backend + DB | Migración nueva (`npm run migrations:new -- legal_acceptances`); RLS: el usuario solo lee la suya, escribe service_role; sin `user_school_ids()` en escritura (invariante I2). Hasta que exista, la política no afirma IP/versión |
| 0.3 | **Reaceptación**: al subir de versión, modal bloqueante en el siguiente login que registra en 0.2 | Frontend | Ligar a una constante de versión compartida (hoy `VERSION` vive duplicada en cada página) |
| 0.4 | **Canal PQRS**: formulario dentro de la app (o dejar solo correo/línea/escrito, que es lo que hoy afirma el texto) | Frontend + BFF | Si se construye, volver a afirmarlo en v3.x |
| 0.5 | **Contratos/DPA** con Supabase, Vercel, Render, Resend, Sentry, Firebase, Meta, Anthropic, Google, Groq, OpenAI | Usuario | El texto dice «bajo contrato»; verificar que existan o ajustar |
| 0.6 | **Google Gemini en modalidad de pago**: confirmar; si sí, agregar la garantía de no entrenamiento a la §8.2 | Usuario | Hoy se calla a propósito |
| 0.7 | **Regiones reales** de Supabase/Render para la §14 (notas dicen São Paulo / Oregón) | Usuario | Corregir el texto si difiere |
| 0.8 | **Unificar términos**: la landing tiene otra copia (742 líneas). Redirigir a la de la app con 307 en el `vercel.json` de la landing (no con React: ese sitio prerenderiza) | Landing | Ver nota `project_politica_privacidad_unificada` |
| 0.9 | **Aviso de cookies de la landing** (la política de la app declara que no rastrea; la landing puede usar analítica) | Landing | |
| 0.10 | **Texto de autorización de acudientes** que usan las escuelas al matricular (plantilla descargable) | Producto | Cierra el hueco que el Anexo A le delega a cada escuela |

Criterio de salida: 0.1 hecho, 0.2 y 0.3 en producción, y la política/términos publicados con la versión aprobada.

---

## 1. MCP de SportMaps

### 1.1 Qué ya existe (reutilizar, no duplicar)
- Mapi ya es un **agente con herramientas** (`bff/src/services/mapi-agente/`): dos tipos de herramienta, `consulta` y `accion` (con borrador y Confirmar); escuela tomada **de la sesión, nunca del modelo**; interruptor por escuela (`school_settings.mapi_agent_enabled`) y global (`MAPI_AGENT_ENABLED`); texto libre envuelto con `wrapUntrustedForLlm`.
- Lógica de datos ya resuelta en servicios: `armarInformeCartera`, RPC `finance_income_summary`, `equipos_y_horarios`, `list_school_plans`.
- **No existe** servidor MCP, ni servidor de autorización OAuth 2.1, ni auditoría de lecturas por escuela.
- Riesgo estructural: el BFF usa `service_role` (salta RLS); el aislamiento por escuela lo hace el código con `.eq('school_id', …)`. `finance_income_summary` solo valida permiso si `auth.uid()` no es nulo, así que con `service_role` el gate hay que ponerlo en código.

### 1.2 Decisiones de diseño (a aprobar)
1. **Identidad:** el MCP actúa como **service_role con gate en código** (mismo patrón que Mapi), no con el JWT de la persona (que sería el token completo entregado a un tercero). Cada herramienta resuelve el rol con `alcanceDesdeIdentidad`.
2. **Autorización:** servidor OAuth 2.1 propio (o el que ofrezca la infraestructura de auth, a evaluar) con PKCE, consentimiento **por escuela** y token acotado por audiencia y scope (`school:read`). La escuela queda **fijada en el consentimiento**, no la elige el cliente.
3. **Transporte:** MCP remoto (Streamable HTTP) como servicio del BFF, aislado del resto de rutas, con rate limit y kill switch **por conector**.
4. **Auditoría:** cada llamada a `security_audit_log` (`action = mcp:<tool>`, `school_id`, cliente OAuth y resumen de parámetros en `metadata`). Es lo que la política promete en §8.3.
5. **Minimización:** salida del conector sin teléfono, correo, documento ni salud; nombres de menores fuera en v1.

### 1.3 Catálogo de herramientas v1 (solo lectura, solo admin)

| Herramienta | Fuente | Menores | Riesgo | Decisión |
|---|---|---|---|---|
| `recaudo_mes`, `recaudo_por_concepto`, `recaudo_por_metodo` | RPC `finance_income_summary` | No (agregado) | Bajo | **v1** |
| `resumen_escuela` | `reports/school/summary` | No | Bajo | **v1** |
| `cartera_resumen` | `armarInformeCartera` sin la lista de familias | No | Bajo | **v1** |
| `listar_grupos` | `equipos_y_horarios` | No | Bajo | **v1** |
| `asistencia_por_grupo` (solo conteos) | `attendance_records` agregado | No | Bajo | **v1** |
| `listar_planes` | `list_school_plans` | No | Bajo | **v1** |
| `cartera_top_deudores` | `armarInformeCartera` | Parcial (nombre de familia) | Medio | **v1.1**, nombre del **acudiente** enmascarado, sin conteo de menores |
| `pagos_por_validar` | Mapi | Parcial (pagador) | Medio | v1.1 |
| `asistencia_de_sesion` (nombres) | Mapi | **Sí** | Alto | **No** hasta tener scope explícito y consentimiento |
| `estado_cuenta_deportista`, `buscar_deportista` | Mapi | **Sí** | Alto | **No** en v1 |
| Documentos, salud, teléfono, correo | `reports/school/documents`, `_clinical_*` | Sí, sensible | Crítico | **Nunca** |
| Todas las acciones (aprobar pago, cobros, dar de baja…) | Mapi | Sí | Crítico | **Fase 2**, solo con confirmación por tarjeta y `plata: true` |

### 1.4 Fases
| Fase | Contenido | Revisión |
|---|---|---|
| M0 | Spec del MCP en `docs/specs/mcp-sportmaps.md` (este §1 ampliado) + decisiones de identidad y OAuth aprobadas | Usuario |
| M1 | Servidor MCP + OAuth + consentimiento por escuela + 6 herramientas v1 + `security_audit_log` + kill switches + tests de **aislamiento entre escuelas** (una escuela nunca ve a otra) | Usuario + `npm run seguridad:invariantes` |
| M2 | v1.1 (deudores y pagos por validar enmascarados) + pantalla en Ajustes para activar, ver auditoría y revocar | Usuario |
| M3 | Acciones con confirmación (reutilizar `mapi_action_drafts`); canal `mcp` en `pago_operaciones` (ampliar CHECK) | Usuario + abogado |

Definición de hecho de M1: un administrador conecta ChatGPT o Claude, ve solo **su** escuela, no obtiene ningún dato de menor identificable, cada llamada queda auditada, revocar corta el acceso en segundos y el kill switch global apaga todo.

### 1.5 Riesgos
- Inyección de instrucciones por texto libre (conceptos, motivos): reutilizar `wrapUntrustedForLlm` y no devolver texto libre en v1 cuando se pueda.
- Fuga entre escuelas por olvidar el `.eq('school_id')`: tests automáticos por herramienta (matriz escuela A × escuela B).
- Costos y abuso: rate limit por conector; registrar consumo.
- El asistente del administrador es un tercero fuera de nuestro control (documentado en política §8.3 y términos §10).

---

## 2. Efipay como partner

### 2.1 Lo que se sabe (fuente: docs.efipay.co y repo)
- Efipay: API REST con token Bearer, un solo dominio para pruebas y producción (el **tipo de token** decide el ambiente). Dos modalidades: `redirect` (sin PCI) y `api` (con PCI). Webhooks con firma **HMAC-SHA256 del cuerpo crudo**, **sin timestamp** y con **un solo token de webhook por comercio, sin rotación**. Timeout del receptor de 3 s y hasta 7 reintentos.
- Reembolsos por API solo para tarjeta (Visa/Mastercard) y con restricciones.
- **La documentación pública NO ofrece partner, split ni comisión automática por transacción.** Las dispersiones a terceros se piden desde el panel y la API de transferencias es solo lectura.
- El repo **ya tiene el diseño hermano** de una pasarela nueva: `docs/specs/pasarela-bold-y-adaptador-de-proveedores.md` y `pasarela-bold-plan-de-migraciones.md`. Bold está solo como valor del enum; Efipay es la primera pasarela que se implementaría con ese diseño.
- Hoy la comisión de SportMaps Pay (`online_fee_pct`, `fee_payer`) es un **recargo que se suma** y el dinero va 100 % a la cuenta de la escuela (`payment_mode = 'direct'`, `sportmaps_receives = 0`). **SportMaps no toca el dinero.**

### 2.2 La decisión que manda todo: modelo de dinero

| Opción | Cómo se cobra el margen de SportMaps | Riesgo | Cambios |
|---|---|---|---|
| **A. Cada escuela su comercio Efipay; SportMaps como referido con reparto de ingresos pactado con Efipay** | Efipay liquida el reparto a SportMaps por contrato (fuera del flujo de pagos) | **Bajo**: SportMaps no capta ni dispersa fondos; coherente con los términos v3.0 §7 | Casi nada de dinero en el código; solo conciliar |
| **B. SportMaps como comercio de registro/agregador y dispersa a las escuelas** | Margen retenido en la dispersión | **Alto**: captador/dispersor de fondos, régimen financiero y tributario (IVA, retenciones, 4x1000), SARLAFT; contradice «no es entidad financiera» | Tablas de liquidación, nuevo `payment_mode`, contabilidad, KYC, reescribir términos |
| **C. Recargo propio al pagador (como hoy)** | `online_fee_pct` sumado al cobro | Medio-bajo si se informa antes del pago | Ya existe; parametrizar el % **por pasarela** |

**Recomendación:** empezar con **A**, y usar **C** donde aplique. No avanzar a **B** sin concepto jurídico y financiero escrito. Los puntos que decide el contrato con Efipay están al final de esta sección.

### 2.3 Plan técnico (siguiendo el diseño Bold)
| Fase | Qué | Notas |
|---|---|---|
| E0 | **Sandbox y preguntas abiertas**: probar un `generate-payment` real y capturar un webhook real | Confirmar `meta.event_id` en `status_changed`, formato del monto en COP, prefijo de tokens, PSE en sandbox |
| E1 | **Migración** `ADD VALUE IF NOT EXISTS 'efipay'` al enum `payment_provider`, **sola** en su transacción | `npm run migrations:new -- payment_provider_efipay`; ledger; una sola sesión; `types.ts` al final |
| E2 | `services/efipay.service.ts` (crear cobro, consultar transacción, reembolso), `pasarelas/efipay.ts` (política), `routes/efipay.ts` | `references[0] = SCH-…`; `amount` en pesos enteros (no centavos); un `payment_id` = un intento |
| E3 | **Webhook** `POST /api/v1/webhooks/efipay/webhook`: verificar HMAC sobre el **cuerpo crudo** (`timingSafeEqual`), responder 2xx rápido y procesar en segundo plano, **re-consultar** la transacción antes de marcar pagado (no hay anti-replay en la firma), dedup en `webhook_events` (`event_id` o `${transaction_id}:${status_key}`) | Manejar `transaction.expired` aparte (`transaction_id` nulo) |
| E4 | **Resolver y alta**: rama Efipay en `payment-provider.resolver.ts` y en `upsert_school_provider`; mapeo token → `access_token_enc`, token de webhook → `events_secret_enc`, sucursal → `public_key` | Llaves cifradas AES-256-GCM, jamás en logs |
| E5 | **Mapeo de estados y medios**: Aprobada → `paid`; Rechazada → `rejected`; Fallida → `failed`; Anulada/Reversada → `refunded`; resto → `pending`. `payment_method` dentro del CHECK (`pse|card|transfer|cash|other`) | `payments.status` es TEXT: nunca castear a `pay_status` |
| E6 | **UI**: selector de pasarela en `PaymentProvidersAdmin`, textos que dicen «Wompi» fijo (`payment-accounts.ts`, mensajes del bot), recargo **por pasarela** | |
| E7 | **Pruebas**: caracterización existente de Wompi/MP **no cambia**; nuevas para firma, idempotencia, montos, doble pago, expirado; piloto con **una** escuela | Medir antes de abrir a todas |
| E8 | Reembolsos con aviso «no reversable por API» para PSE/Nequi; autopay/tokenización **fuera de la primera entrega** | |

Fuera de alcance de la primera entrega: tienda, reservas, torneos y suscripciones de SportMaps (tienen lógica propia fija a Wompi/MP); `school_subscriptions_addons.payment_provider` es TEXT con CHECK y usa `'mp'`, no `'mercadopago'`.

### 2.4 Preguntas para el contrato de partner con Efipay (que decide A/B/C)
1. ¿Existe programa partner/marketplace con **split nativo** o solo dispersión manual? ¿Hay API no pública?
2. Tarifa por medio (tarjeta, PSE, Nequi, efectivo), quién la absorbe y **cómo se calcula y paga el margen de SportMaps** (sobre bruto o neto, tope, 4x1000, costo de dispersión).
3. Comercio de registro: ¿cada escuela con su propio KYC o sub-cuentas de SportMaps? ¿Quién hace el alta y cómo recibimos las llaves (API de alta de comercio)?
4. Dispersión: frecuencia, mínimos, conciliación por transacción para poblar `payment_splits`, contracargos posteriores a la dispersión.
5. IVA sobre la comisión de SportMaps y sobre la de Efipay, quién factura a quién y retenciones.
6. Webhook: `meta.event_id`, rotación de token, firma con timestamp, IPs de origen, SLA y límites de uso.
7. Reembolsos de PSE/Nequi/efectivo y contracargos; parciales.
8. Autopay/tokenización para débito automático (hoy solo Wompi).
9. Exclusividad, SLA, volumen mínimo, indemnización por fondos retenidos.

### 2.5 Impacto legal al activarlo
- Política §7 (lista de pasarelas) y §14 (transferencias): Efipay entra como **responsable independiente** de los datos del pagador; confirmar su política y país de procesamiento.
- Términos §7: revisar si el modelo B (o cualquier retención de fondos) cambia el texto «no es entidad financiera».
- Contrato de partner: cláusulas de protección de datos y de confidencialidad de comisiones.

---

## 3. «Más agentes»: reparto de trabajo

Cada agente trabaja en su carril y **nadie aplica migraciones en paralelo** (una sola sesión).

| Agente | Carril | Entrega | Gate humano |
|---|---|---|---|
| Legal | Mantiene política/términos, registra cambios de proveedor, revisa cada feature nueva contra el Anexo A | Cambios de texto + checklist por feature | Abogado |
| Backend-MCP | Servidor MCP, OAuth, auditoría | M1, M2 | Usuario revisa M0 y M1 |
| Backend-Pagos | Efipay E2–E6 | PR en `develop`, tests de caracterización | Usuario revisa antes de piloto |
| Seguridad | `npm run seguridad:invariantes`, matriz de aislamiento entre escuelas, revisión de RLS línea por línea | Informe por fase | Bloquea el merge si hay críticos |
| QA | Plan de pruebas por fase; pruebas reales (no solo unitarias) | Reporte con evidencia | Usuario |
| Datos | Conciliación de pagos Efipay vs `payments`/`payment_splits` | Reporte diario en piloto | Usuario |
| Contenido | Blogs y landing (sección 4) | Lotes de 5 posts | Usuario aprueba el lote |
| Vigilancia de competencia | Revisión mensual del blog y los precios de Controla y de Clupik | Tabla comparativa | Usuario |

---

## 4. Contenido: blogs de deportes, entrenamiento y rendimiento

### 4.1 Entregado (en el working tree de la landing, sin commit)
15 artículos nuevos, registrados en `frontend/src/lib/blog-posts.ts`, con `related`, `about` y `faqs`, y CTA suave a SportMaps. **Revisar el contenido antes de publicar** (son borradores de agentes: no están validados por un entrenador ni por un profesional de la salud).

| Lote | Archivo | Temas |
|---|---|---|
| Fútbol | `blog/futbol-entrenamiento.ts` | planificación semanal de sesiones, rondos y juegos reducidos, preparación física por edades, gestión de cargas, evaluar y comunicar a familias |
| Rendimiento | `blog/rendimiento-deportivo.ts` | periodización simple, carga/recuperación/sueño/hidratación/calor/altura, calentamiento y prevención de lesiones, pruebas físicas sencillas, psicología del deportista joven |
| Multideporte | `blog/entrenamiento-multideporte.ts` | voleibol y baloncesto formativos, gimnasia y cheer (progresiones y seguridad), sesión de 60 minutos para grupos mixtos, cómo comunicar el progreso a los padres |

Observaciones: quedaron algo bajo la longitud pedida (~800–950 palabras por post en vez de 900–1.300); todos van en la categoría «Guías» salvo uno en «Para familias».

### 4.2 Reglas para los siguientes lotes
- Nada de estadísticas, estudios, cifras de clientes ni citas **inventadas**; solo principios de consenso con lenguaje prudente.
- Nada de consejo médico, suplementos ni dietas; para menores, formación y disfrute, sin cargas máximas.
- Sin competidores, sin nombres reales y sin fotos de menores.
- Cada artículo enlaza a una función real (asistencia, planificador, evaluaciones, cobros) y a 2–3 artículos hermanos.

### 4.3 Calendario propuesto (lotes de 5, uno por semana, con revisión humana antes de cada publicación)
1. **Fútbol**: ampliar a 10 (porteros, juego sin balón, transiciones, torneos formativos, scouting interno).
2. **Voleibol y baloncesto**: cada uno a 5 (la plataforma tiene módulo de voleibol y pizarra táctica).
3. **Otros deportes**: natación, patinaje, taekwondo, tenis, atletismo, béisbol.
4. **Rendimiento**: fuerza para jóvenes (peso corporal y técnica), movilidad, nutrición **a nivel educativo y remitiendo a profesionales**.
5. **Negocio de la academia**: cobros y mora, retención, comunicación con familias, y un artículo claro sobre **datos de menores** (que respalda la ventaja legal frente a la competencia).
6. **Actualidad deportiva** de la región, con fuente verificable.

### 4.4 Medición
Visitas orgánicas por artículo, clics a «Crear cuenta», y consultas por WhatsApp. Si un artículo no mueve nada en 8 semanas, se actualiza o se fusiona.

---

## 5. Cronograma y dependencias

```
Semana 1   Fase 0 (0.1 abogado, 0.5–0.7 confirmaciones)  ‖  M0 spec MCP  ‖  E0 sandbox Efipay  ‖  revisión del lote 1 de blogs
Semana 2   0.2 + 0.3 (registro y reaceptación)  ‖  publicar política/términos v3.0  ‖  decisión A/B/C con Efipay
Semana 3–4 M1 (MCP v1)  ‖  E1–E5 (Efipay)  ‖  blogs lote 2
Semana 5   Seguridad + QA de M1 y E (aislamiento, caracterización)  ‖  piloto Efipay con UNA escuela
Semana 6   M2 + E6–E8  ‖  lanzamiento V2  ‖  blogs lote 3
```

Dependencias duras: no se publica el MCP sin 0.1–0.3; no se abre Efipay a más de una escuela sin el piloto y sin decidir A/B/C por escrito.

## 6. Decisiones que necesito de ti
1. ¿Modelo A (referido), B (agregador) o C (recargo) para Efipay? Recomiendo A + C.
2. ¿MCP con identidad service_role + gate en código (recomendado) o con el JWT de la persona?
3. ¿Quién es el abogado y en qué fecha revisa los documentos?
4. ¿Google Gemini está en la modalidad de pago? ¿Dónde están realmente Supabase y Render?
5. ¿Qué escuela sería el piloto de Efipay y cuál la del MCP (propuesta: una con administrador técnico y pocos menores expuestos)?
6. ¿Apruebas el calendario de blogs y que cada lote pase por tu revisión antes de publicarse?
