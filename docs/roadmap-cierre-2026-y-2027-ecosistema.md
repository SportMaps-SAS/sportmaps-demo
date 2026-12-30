# Roadmap: cerrar 2026 y cerrar brechas en 2027 — ecosistema unido

> **Superado en el orden por [`roadmap-cierre-2026-y-2027-ecosistema-v2.md`](roadmap-cierre-2026-y-2027-ecosistema-v2.md)** (10 fases de una semana hasta el 14-mar-2027). Este documento se conserva como insumo: análisis de Controla, mapa de brechas y lo que respondió cada sesión (§10.1–10.3). Sus §7 y §10.4 ya no mandan.

Fecha: 2026-12-30 · Estado: **borrador para aprobar. Sin código ni migraciones.**
Fuentes leídas hoy: `docs/auditoria-roles/crecimiento-ecosistema.md` (otro agente, no se tocó), `docs/specs/comunidades-y-cursos*.md`, `docs/specs/cursos.md`, `docs/specs/ecosistema/`, `docs/ROADMAP.md` (cola 2026-10-27), `docs/competitor-battlecard-controla-club.md`, y la lectura en vivo de controla.club e impulso.controla.club (12-30).
No se consultó la base viva ni se ejecutó la app. Lo marcado **[VERIFICAR]** no está confirmado.

## 1. La idea en una frase

Hoy tenemos piezas sueltas (perfil público de entrenador, eventos y torneos públicos, pizarra con videos, escuelas con página pública). Falta **el hilo**: que alguien llegue a la landing, **busque un entrenador, escuela o cancha**, o **quiera mostrarse** (perfil + videos), y caiga en un lugar vivo con comunidad, cursos y eventos. Ese hilo hoy está cortado en tres puntos: `/explorar` apagado, comunidad/cursos solo en spec, y videos de creador sin proveedor con llaves.

## 2. Qué muestra Controla (y qué hacemos con eso)

**controla.club (home):** su hilo es «cobrar por WhatsApp con IA». Alrededor cuelgan Social Controla (foros y comunidad), empleos deportivos, directorio de centros, noticias, sitios de clubes, Cancha (reservas), conector MCP para ChatGPT/Claude, nómina, ClubPoints, ficha técnica. Cifras sin fuente: +15.000 clubes, +300K pagos, 16 países, +40% recaudo.

**impulso.controla.club:** una landing de una sola idea («Dale Impulso a tu club»: IA que detecta oportunidades de ingreso), con video de 2:26, simulador de ingresos y FAQ. Es lo mejor de su embudo por foco.

Fallas que vimos en ellos (no repetir):
- «Registra tu club» abre WhatsApp, no el registro. En Impulso no hay ningún CTA de contacto ni precio.
- Ocho módulos «Nuevo» en la home diluyen el mensaje; sin precios ni FAQ en la home.
- Cifras repetidas con significados distintos y sin fuente; mockups con datos ficticios sin etiquetar.
- Generador de imágenes con rostros de deportistas (menores) y ficha médica sin una palabra de consentimiento. **Aquí tenemos ventaja real** (menores bajo acudiente, consentimientos, RLS) y no la contamos.
- Impulso en USD para clubes colombianos.

Lo que sí vale tomar: una landing por promesa (como Impulso) con video corto y simulador; directorio público con SEO; comunidad como segundo producto visible. Nuestra ventaja a comunicar: plan gratis permanente, precios publicados, datos de menores protegidos, honestidad de cifras.

## 3. Mapa de brechas: lo que ellos tienen vs. lo que tenemos

| Pieza | Controla | SportMaps hoy | Brecha |
|---|---|---|---|
| Foros / comunidad | Vivo, pública y privada por club | Solo spec (`comunidades-y-cursos.md`). No hay chat, ni reportes, ni bloqueo | **Grande** |
| Cursos / formación (LMS) | Declarado | Solo spec (`cursos.md`) | Grande |
| Directorio público | Vivo (`/directory`) | `/explorar` **apagado** (`SHOW_EXPLORE`); existen `search_schools` y `/api/explorar` | Medio: está construido, falta terminarlo y encenderlo |
| Perfil público de entrenador | Sí | `/entrenador/:userId` **vivo** | Pequeña: sin videos, sin reseñas, sin SEO |
| Mostrarse con videos | Sin evidencia | Pizarra con videos (cuerpo técnico, `consent_scope='staff'`), Bunny sin llaves | Grande para creadores |
| Eventos / torneos públicos | Eventos y comunicados | `/event/:slug`, torneo en vivo, TV, embed, seguir torneo | **Ventaja nuestra**; falta captura «crea tu escuela» al final |
| Empleos deportivos | Aparece en pie de página | Nada. Una investigación previa no logró confirmarlo | Decidir si se hace (ver §6) |
| Reservas de cancha | Producto aparte | `/reservar/:slug` vivo | Falta OG, QR de afiche, directorio |
| Gamificación | ClubPoints | SportPoints (spec/parcial) | Medio |
| WhatsApp + IA para cobrar | Vivo | Mapi + bot, con plata tras flag | Ya cubierto, no se comunica |
| Conector MCP | Vivo | Spec `mcp-sportmaps.md`; fases 1-3 en develop | Falta encender (legal, limpieza) |
| SEO / OG públicos | SSR | SPA sin SSR, sin `sitemap.xml`, OG solo producto/servicio/tienda | **Bloquea todo lo público** |
| i18n / multipaís | 16 países (declarado) | `lang="es"` fijo, COP fijo | Grande, va al final |

## 4. Principios (no negociables)

1. **Publicar solo lo que corre.** La landing ya tuvo un P0 de promesas falsas (`backlog/03-landing.md`). Cada tarjeta de «próximamente» lleva un guardián.
2. **Menores bajo su acudiente.** La comunidad abierta no recibe menores como autores ni como destinatarios de mensajes directos hasta que existan bloqueo, reportes y regla técnica adulto-menor.
3. **SportMaps no mueve plata de terceros** hasta cerrar lo legal (H1/H2 de `comunidades-y-cursos-casos-de-uso.md`). Cursos pagos de creadores independientes quedan detrás de flag.
4. **Una sola sesión aplica migraciones** y se regenera `types.ts` una vez por lote (Disk IO).
5. **Sin IA primero** en Mapi; sin copiar de Controla lo que ya descartamos (8 pestañas de reportes, 14 de configuración).

## 5. Lo que queda pendiente de 2026 (a cerrar o a traspasar a enero)

Estado tomado de los documentos; **[VERIFICAR]** contra la base y el código antes de comprometer fecha.

| # | Pendiente | Origen | Nota |
|---|---|---|---|
| P1 | Migración `20261229120353_cerrar_escritura_messages.sql` sin trackear | git status | **Prerrequisito de cualquier chat o comunidad**: hoy `messages` deja escribir a cualquiera. Revisar, aprobar y aplicar primero |
| P2 | Gates G0.1–G0.5 de seguridad (documentos, separación dev/stg/prod, webhook Wompi, autopay, inventario multi-tenant) | ROADMAP cola 10-27 | [VERIFICAR] cuáles se cerraron desde octubre |
| P3 | `/explorar` apagado | auditoría de roles | Terminar rediseño y encender por fases |
| P4 | OG solo producto/servicio/tienda | auditoría de roles | Extender a escuela, torneo, evento, entrenador, escenario, carnet |
| P5 | Sin `sitemap.xml` ni metadatos por página en SPA | auditoría de roles | Prerender o SSR de páginas públicas + sitemap desde el BFF |
| P6 | `referral_code` sin cablear; sin UTM/atribución | auditoría de roles | Cablear con prueba de no regresión |
| P7 | OAuth omite `facility_manager`; coach dice «en una escuela» | auditoría de roles | Unificar lista de roles en un solo origen |
| P8 | Coach y padre sin escuela caen a un dashboard vacío | auditoría de roles | Mínimo: «pedir unión por código» y «buscar escuela» |
| P9 | Landing: SobreNosotros («100K+», «500+»), Partners (comisiones inexistentes), mapa con 48 teléfonos, «14 días» y «primeros 50», robots.txt | `backlog/03-landing.md` | [VERIFICAR] qué sigue vivo hoy; es la deuda más peligrosa de cara al público |
| P10 | Spaces F0: plan de migraciones | `spaces-f0-plan-migraciones.md` (sin trackear) | Aprobar antes de escribir SQL |
| P11 | Bunny sin llaves reales; consentimiento de video solo `staff` | casos de uso H9 | Decidir consentimiento `public` para perfiles |
| P12 | Dorsales (BFF, importador, pantallas), firma electrónica a main, Carmel/ficha global | memoria | Operativos, siguen su propio frente |

## 6. Decisiones que necesito de ti

1. **Empleos deportivos:** ¿lo hacemos? Es el único módulo de Controla que no tenemos ni en spec. Mi recomendación: **no en 2027-H1**; es un marketplace de dos lados y quien busca entrenador ya lo cubre el directorio. Reconsiderar en H2 si el directorio tiene tráfico.
2. **Orden: ¿directorio antes que comunidad?** Mi recomendación: sí. El directorio y los perfiles dan tráfico y SEO sin riesgo con menores; la comunidad necesita moderación y reglas que aún no existen.
3. **Video de creadores:** ¿consentimiento `public` y Bunny pago desde el primer trimestre, o primero solo enlaces a YouTube incrustado? Recomiendo YouTube incrustado primero (sin costo, sin llaves) y Bunny cuando haya demanda.
4. **Dueños tipo B (entrenador, fisio, tienda) cobrando cursos:** queda detrás de flag hasta abogado y contador. ¿De acuerdo?

## 7. Roadmap 2027

### Trimestre 1 (ene–mar): «Que nos encuentren»
Objetivo de salida: alguien busca «entrenador de natación en Bogotá» en Google o en nuestra landing y llega a un perfil público nuestro, con foto, videos incrustados y botón para contactar o reservar.

- **Enero · Cimientos:** P1 (cerrar `messages`), P2 (confirmar gates), P9 (landing honesta + guardián), P7, P8.
- **Febrero · Descubrimiento:** P3 `/explorar` encendido por fases (escuelas → entrenadores → escenarios); P4 OG; P5 prerender + sitemap; perfil de entrenador con videos incrustados y reseñas; página para «mostrarte» (portafolio de deportista 18+ y de entrenador).
- **Marzo · Embudo:** P6 referidos + UTM; captura «crea tu escuela» al final del torneo y de la reserva (loops 1 y 2 de la auditoría); carnet compartible con vista mínima.
- **Landing (en paralelo, solo lo ya vivo):** páginas `Entrenadores`, `Escuelas`, `Eventos` con enlace real al directorio; una landing por promesa al estilo Impulso (cobro por WhatsApp, torneos en vivo) con video corto, precio visible y FAQ.
- Medición: evento de lead, UTM hacia la app, conversión «sede creada».

### Trimestre 2 (abr–jun): «Que aprendan y se conecten» (nivel A: escuelas)
- Aprobar y aplicar Spaces F0 (P10) con `space_id` desde el inicio.
- **Cursos fase 1** para escuelas: módulos, lecciones, avance, cuestionarios corregidos en servidor, certificado. Video incrustado (decisión 3).
- **Comunidad básica privada por escuela:** publicaciones, comentarios, reacciones, moderación, reportes, bloqueo. Sin menores como autores.
- Talleres y eventos con cupo (reaprovecha eventos públicos).
- Landing: sección «Comunidad y cursos» **solo cuando esté viva**.

### Trimestre 3 (jul–sep): «Que se mueva solo»
- Chat en tiempo real (broadcast privado como `usePublicLive`; no copiar el polling de `StoreChat`).
- Comunidad pública por deporte y ciudad, con reputación y moderación.
- Marketplace de profesionales con consentimiento clínico; reseñas.
- Marcas v0 con analítica solo agregada y k-anonimato.
- Revisar empleos (decisión 1).

### Trimestre 4 (oct–dic): «Creadores y otros países»
- Creadores independientes cobrando (solo si abogado y contador cerraron H1/H2/H16).
- i18n inglés y portugués; país, moneda y zona por escuela; primer país nuevo con la matriz de datos y retención.
- App iOS y conector MCP encendido, según legal.

## 8. Cómo se une todo en la landing (mapa de recorridos)

| Quien llega | Busca | Lo llevamos a | Requiere |
|---|---|---|---|
| Familia | escuela cerca | `/explorar` → `/s/:slug` → unirse por código | P3, P4, P5 |
| Atleta o familia | entrenador | `/explorar` → `/entrenador/:id` → contactar o reservar | P3 + perfil con videos |
| Entrenador / deportista adulto | mostrarse | registro → perfil público con videos y portafolio | decisión 3 |
| Escuela | cobrar sin pelear | landing por promesa → registro, no WhatsApp | landing honesta |
| Organizador | torneo en vivo | `/torneo/:slug` → «crea tu escuela» | P4, P6 |
| Dueño de cancha | reservas | `/reservar/:slug` → registro | P4 |
| Cualquiera | aprender o conversar | Espacios (Q2) | Spaces F0 |

## 9. Riesgos

- **Sin SSR, nada público posiciona.** P5 es la dependencia de casi todo el Q1.
- **Comunidad antes de moderación = incidente con menores.** No se adelanta.
- **Disk IO:** comunidad, chat y directorio con búsqueda suman lecturas a la única base. Medir línea base antes de encender.
- **Promesas en la landing.** Un guardián en CI (P0 del backlog 03) antes de agregar páginas nuevas.
- Dependencia de la sesión que audita roles: este documento se reconcilia con `auditoria-roles/` cuando ese agente cierre; si hay choque, manda lo verificado en código.

---

## 10. Alineación con las demás sesiones (corte 2026-12-30)

Respondieron las 10 sesiones consultadas. **Stripe / pagos internacionales:** sin decisión ni documento, solo opciones en chat. Dato útil: para cobrar el SaaS fuera de Colombia sugiere evaluar un Merchant of Record (Paddle o Lemon Squeezy) antes que Stripe, que exige entidad en un país soportado (sin aprobar; tarifas y requisitos por verificar). Dependencias: concepto legal y contable (IVA, facturación, retención), entidad y cuenta receptora, revisión local por país e i18n. En 2026 no hay nada de Stripe; en 2027 se decide proveedor, legal e i18n antes de abrir países. Su decisión de Espacios (cada creador cobra con sus llaves) coincide con mi interpretación del principio 3. Contradicción por aclarar: la sesión de ficha dice que el módulo de firma «no está en main»; la de firma dice que sí (release `2ae2b69a`). Manda la de firma, que verificó prod; confirmar con `git branch -r --contains`. Lo de cada una es lo que ella dijo; no lo verifiqué contra la base.

### 10.1 Qué dice cada sesión

| Sesión | Entregado | Pendiente 2026 | Va a 2027 |
|---|---|---|---|
| **Roles y módulos** | Fase 1 de auditoría (10 roles, solo lectura) en `docs/auditoria-roles/00-prioridades.md`; fase 2 sin empezar | Bloques A (puertas), B (valor diario), C (limpieza), sin ejecutar | Ver §10.4 |
| **Firma electrónica** | Módulo completo en `main` (mig. `20261217132828`, `/school/firmas`, OTP, SHA-256). Plantillas Meta aprobadas | Prueba real de punta a punta (la hace Brayan) | 10 puntos «A VALIDAR» con abogado antes de vender como validez plena; sello de tiempo de tercero; buscador de deportista |
| **Mapi y entrenadores** | Auditoría MCP cerrada en `main` (`d30ae7c1`). Widget flotante de Mapi sin commitear | Commit del widget; deploy BFF prod en Render; borrar 19 clientes `AUDIT-*`; revisión legal antes de `MCP_ENABLED` | i18n de Mapi; exportar auditoría MCP |
| **iOS y Android** | AAB 1.1 vc5 firmado el 12-29 (develop `3fe1e927`, sin push) | Estado de Play Console e iOS sin confirmar. Cuenta Play personal exige 12 testers × 14 días. VITE_* de Codemagic apuntaban a bffdev. Decisión del usuario: **una sola versión final con todo** | Tiendas para todas las escuelas; iOS cuenta Individual |
| **Pasarelas / multipaís** | Borrador de specs (`expansion-multipais`, `expansion-mexico`, `expansion-peru`, glosario de idioma). El dueño aún no aprueba | Cerrar solo las specs F0 | Todo lo construido: país/moneda/zona en `schools`; Bold F3–F5 y Efipay; Mercado Pago multipaís; Stripe, dLocal Go, PayPal; CFDI México y SUNAT Perú; pt-BR/en |
| **Automatización con IA** | Sin documento; conclusiones solo en chat. Cierres sin commitear (MCP de Supabase en read_only, 7 scripts sin default a prod) | Separar staging de prod (2.º proyecto Supabase). Con eso, automatizaciones de solo lectura (resumen semanal, informes por plantilla, mora por reglas, borradores) | Mapi con plata y acciones por WhatsApp (medir costo y aprobación); mesociclos como borrador; todo lo que escribe a familias sin aprobación |
| **Monster (sedes)** | Dorsales: migración aplicada en prod, BFF y pantallas en develop `36270872`; cherry-pick a main listo, sin subir | Desplegar BFF de dorsales; cargar pools con el Excel actualizado de Iván; prueba en vivo; UI nunca vista en navegador | Bloquear dorsal libre, coaches sin cuenta, canchas duplicadas |
| **Ficha de deportistas** | U0–U3 y U4 en develop (ficha encendida en las 383 escuelas el 12-28, mig `20261228164826`; último commit `44fa2375`). U5 PDF con 40 pruebas verdes, sin commitear | Commitear U5; botón en el frontend; motivo de bajada al firmar (cambio de RPC); foto solo con autorización de imagen (aún no existe en la base); desplegar BFF y frontend; abiertas: quién descarga el PDF, quién ve el resumen por categoría, firma opcional del acudiente | Scouting compartido (requiere abogado); U6 voleibol/baloncesto y natación; firma integrada; envío periódico por app y WhatsApp |
| **Loop del roadmap** (`C:/tmp/wt-loop`) | R0 (cola aprobada 11-26) con evidencia en `docs/loop/verificaciones/`; DIN-19 cerrado (desmentido); G0.1 núcleo; SEG-31 F3b aplicada y `main` alineado con develop el 11-27 | Ver §10.2 | — |

### 10.2 La sesión del roadmap de este año (el loop): su estado

No es una sesión viva: no aparece en la lista de sesiones. Su `docs/loop/estado.md` no avanza desde el **2026-11-27**. En su worktree solo hay `docs/ROADMAP.md` modificado y `docs/loop/` sin commitear. Hay que decidir si se reanuda o se retira.

- **Cerrado con evidencia:** DIN-19, G0.1 (núcleo), #13, #16, #22, #29, SEG-17, SEG-24, DIN-24 (solo el guard), Ciclo de mes F1, SEG-31 F3b aplicada el 11-27.
- **Cancelado por superado:** INF-13, UX-9..15, MOD-7, MOD-36, CAR-7, CONC-4, BLQ-1.
- **Abierto en su cola:** SEG-33 (construido, en auditoría, rama `origin/loop/SEG-33`), `LIMP-REC` (borrar código de cobros recurrentes legacy), G0.5 (inventario multi-tenant), G0.4 resto de autopay, G0.1 residual (límites del bucket `identity-documents`), SEG-32 (3 limitadores a `clientIp()`), MOD-17 (filtro por escuela en `generate_report_drafts_system()`), DIN-9 (credenciales de pasarela en Render y `TEST-` en dev), UX-14, 3 tests de BFF rotos (`wa-afiliado`, `tactical-ai-budget`, `recordatorio-cortesia`) y 25 preguntas cerradas de R0 (Q2, panel de Wompi, sigue sin confirmar).
- **Riesgo:** el cierre de DIN-19 y la tabla de cierres viven solo en un `ROADMAP.md` sin commitear en ese worktree.
- **Consecuencia para P2 de §5:** los gates G0 ya no están «todos abiertos». Siguen abiertos G0.2 (separación de ambientes, que la sesión de IA también marca como prerrequisito), G0.5 y los residuales de G0.1/G0.4. Esto es lo que dicen sus archivos del 11-27, no un chequeo de hoy.

### 10.3 Choques entre sesiones y cómo los resuelvo (a confirmar contigo)

1. **Mi principio 3 vs. la auditoría de roles** (cobrar inscripción a torneos, citas de bienestar y reservas en línea). Propuesta: no hay choque si cada cobro usa **las llaves de quien cobra** (organizador, profesional, escenario) y el dinero nunca pasa por SportMaps. Lo prohibido sigue siendo liquidar a terceros. Va detrás de flag y con plan aprobado, por ser cobros.
2. **`/entrenador/:userId`:** la ruta existe (`App.tsx:503`) y también `TrainerPublicProfile.tsx`, pero nadie lo verificó en vivo. Para el coach de escuela, la auditoría pide una vitrina que hoy no existe. Corrijo mi §3: perfil de entrenador personal = construido, sin verificar; vitrina de coach = por construir.
3. **Staging separado de prod:** lo pide la sesión de IA como prerrequisito de todo, lo pide el loop (G0.2) y la regla de Disk IO lo agrava. Sube a **primera tarea de enero**, antes del directorio.
4. **Versión móvil única:** el directorio, los perfiles y la comunidad llegan a las tiendas en ese lote. El calendario del primer trimestre debe dejar que develop se estabilice antes de armar el AAB/IPA.
5. **Valor diario vs. adquisición:** la auditoría de roles tiene razón en que mi roadmap casi no cubría el bloque B (Hoy de escuela, aprobación masiva de comprobantes, mensajes del acudiente, RSVP). Los integro abajo.

### 10.4 Roadmap 2027 reconciliado (reemplaza el orden de §7)

**Enero — Cimientos y cierre de 2026**
1. `messages`: revisar y aplicar `20261229120353` (requisito de B3 y de toda comunidad).
2. Commitear lo suelto: widget de Mapi, cierres de la sesión de IA, ROADMAP del loop, specs de comunidades/cursos/multipaís, informes de roles. Hoy hay trabajo valioso solo en árboles sin commit.
3. Staging separado de prod (G0.2) y gemelo de esquema, con pasarelas en sandbox.
4. Cerrar la cola del loop: SEG-33, SEG-32, MOD-17, G0.5, residual de G0.1, `LIMP-REC`, 3 tests rotos.
5. Landing honesta (P9 de §5) + guardián de promesas.
6. Firma: prueba real y abogado. Monster: desplegar BFF de dorsales. Móvil: confirmar Play y TestFlight.

**Febrero–marzo — Que nos encuentren (A) y valor diario (B)**
- A: A1 registro/OAuth/referidos, A3 ficha propia del deportista, A4 `/explorar` + OG + sitemap/prerender, A5 coach sin escuela, A8 perfil público de escuela con clase de prueba. Perfil de entrenador con videos incrustados.
- B: B1 «Hoy» de escuela, B2 aprobación masiva de comprobantes con «Deshacer» (nunca con `parent_id` nulo; la familia ve «recibido»), B3 mensajes del acudiente (tras cerrar RLS), B5 RSVP de entrenos, B6 recordatorio de cita, B8 deportistas en riesgo.
- C (limpieza, sin migraciones): C1–C5 en cualquier hueco; C6 (monolitos) aparte de los cambios de cobros.
- Móvil: congelar develop y sacar la **versión única** a mediados de marzo.

**Abril–junio — Aprender y conectar (nivel A)**
Spaces F0, cursos fase 1, comunidad privada por escuela, talleres. Cobros en línea de torneos y citas con llaves propias (A7), tras plan aprobado. Invitar al otro acudiente (A6) con spec de RLS. Multipaís F0: país/moneda/zona en `schools` y catálogo de pasarelas como datos.

**Julio–septiembre — Escalar**
Chat en tiempo real; comunidad pública; marketplace de profesionales; Bold F3–F5, Efipay, Mercado Pago México y Perú; automatizaciones de IA de solo lectura en producción; Marcas v0.

**Octubre–diciembre — Otros países y creadores**
Stripe, dLocal Go, PayPal, CFDI y SUNAT; i18n (inglés y portugués); creadores cobrando (si cierra lo legal); Mapi con plata (si los números lo respaldan); sello de tiempo en firmas.

### 10.5 Decisiones nuevas que necesito de ti
1. ¿Reanudamos el loop del roadmap como ejecutor de enero, o lo retiramos y pasamos su cola a este documento?
2. ¿Apruebas la interpretación del principio 3 (cobros con llaves propias de quien cobra, detrás de flag)?
3. ¿La versión móvil única sale a mediados de marzo, o antes y solo con lo que ya está en develop?
4. ¿Autorizas que cada sesión commitee hoy lo suyo suelto (sin `git add -A`), como se lista en §10.4 punto 2?
