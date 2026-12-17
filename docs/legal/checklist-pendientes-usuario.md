# Checklist de pendientes legales para ti (Fase 0, plan V2)

Fecha de armado: 2026-12-17. Origen: `docs/plan-v2-mcp-efipay-2026-12-16.md`, Fase 0. Son las tareas que **no pueden hacerse desde el código**: dependen de ti, del abogado o de cuentas de proveedor. Mientras no estén hechas, el texto v3.0 de la política y los términos no debería publicarse (criterio de salida de la Fase 0: 0.1 hecho, 0.2 y 0.3 en producción).

Lo que sí hizo el equipo de desarrollo: plan de 0.2 y 0.3 en `docs/specs/legal-acceptances-plan.md`, y la plantilla de 0.10 en `docs/legal/plantilla-autorizacion-acudientes.md`.

Nota: lo que digo de cada proveedor (que ofrece DPA, dónde está el trámite) es lo habitual, pero **cada uno cambia sus páginas**: confirma en el panel o con su soporte antes de dar nada por hecho.

---

## 0.1 Abogado

☐ Elegir abogado (idealmente con experiencia en habeas data Ley 1581 y comercio electrónico/SaaS).
☐ Fecha acordada de revisión: ____________
☐ Entregarle: `frontend/src/pages/PrivacyPage.tsx`, `frontend/src/pages/TermsPage.tsx` (incluye el Anexo A) y la plantilla `docs/legal/plantilla-autorizacion-acudientes.md`. Mejor exportados a PDF para que no tenga que leer código.
☐ Pedirle que resuelva las marcas «ANTES DE PUBLICAR» que están en los comentarios de cada archivo:
  ☐ NIT y domicilio (hoy «en trámite»).
  ☐ **RNBD** (Registro Nacional de Bases de Datos, SIC): si aplica a SportMaps y a las escuelas, y plazos.
  ☐ Tope de responsabilidad (Términos §16), con la cifra.
  ☐ Retracto (Ley 1480) frente a la suscripción mensual de las escuelas.
  ☐ Cláusula de riesgos deportivos (se acotó; que valide).
  ☐ Plazo de aviso de incidentes (Anexo A: hoy 72 h como regla).
  ☐ Ley 2300 (comunicaciones de cobro/«dejen de fastidiar») frente a recordatorios de mora y WhatsApp.
  ☐ Modelo de dinero de SportMaps Pay y de Efipay (Términos §7): si SportMaps llegara a recibir y dispersar fondos, cambia el régimen.
☐ Preguntas adicionales para el abogado (surgidas del plan de aceptación):
  ☐ Evidencia de aceptación: ¿basta la versión + fecha + IP, o conviene guardar hash del texto?
  ☐ Si un usuario se borra, ¿se conserva la prueba de aceptación y por cuánto tiempo (prescripción)? (Decisión D1/D2 del plan.)
  ☐ ¿Es válida la aceptación en el momento del primer inicio de sesión cuando el registro exige confirmar correo?
  ☐ ¿Se puede bloquear el uso de la plataforma hasta reaceptar, o basta un aviso?
  ☐ Autorización de menores: ¿firma de uno o de ambos acudientes? ¿electrónica o física?
☐ Publicar v3.0 solo con su visto bueno por escrito.

## 0.5 Contratos / DPA por proveedor

El texto dice «bajo contrato». Para cada proveedor: (1) ¿existe DPA o términos de tratamiento de datos aceptados por SportMaps?, (2) ¿dónde se guardan los datos?, (3) ¿hay cláusulas de transferencia internacional?, (4) ¿los datos se usan para entrenar? Guarda cada PDF firmado/aceptado en una carpeta privada (no en el repo).

| Proveedor | Para qué se usa | Qué pedir / verificar |
|---|---|---|
| **Supabase** | Base de datos, auth, storage | DPA (se acepta desde el panel de la organización o por soporte); región del proyecto (ver 0.7); lista de subprocesadores; cifrado en reposo; política de respaldos y retención |
| **Vercel** | Alojamiento del frontend | DPA (con cláusulas contractuales tipo si aplica); qué logs guarda y por cuánto (IP de visitantes); región de funciones |
| **Render** | BFF (API) | DPA; región del servicio (ver 0.7); logs y su retención; que el servicio con datos reales no sea el plan sin contrato |
| **Resend** | Correo transaccional | DPA; retención del contenido de los correos; si guarda cuerpo y destinatario y por cuánto |
| **Sentry** | Monitoreo de errores | DPA; **que no se envíen datos personales** en los eventos (revisar `bff/src/instrument.ts` y el scrubbing de datos); región (EU/US); retención |
| **Firebase (FCM)** | Notificaciones push | Términos de tratamiento de datos de Google/Firebase; qué datos viajan (token, texto de la notificación; evitar datos de menores en el texto) |
| **Meta (WhatsApp Business)** | Mensajería de las escuelas y el bot | Términos de tratamiento de datos de WhatsApp Business / Meta; rol de Meta (encargado vs responsable independiente para algunos datos); que cada escuela entienda que el canal es de Meta |
| **Anthropic** | IA (Claude) | Términos comerciales/DPA de la API; confirmar **no entrenamiento** con datos de la API y retención; región |
| **Google (Gemini)** | IA y lectura de comprobantes | Ver 0.6 |
| **Groq** | IA (inferencia) | DPA; retención de prompts; **que no entrene**; dónde se procesa (EE. UU.) |
| **OpenAI** | IA | DPA de la API; opción de **cero retención** si aplica; no entrenamiento por defecto en API (confirmar) |
| **Pasarelas** (Wompi, Mercado Pago, Efipay cuando se habilite) | Cobros | Son **responsables independientes** de los datos del pagador: sus políticas y país de procesamiento; para Efipay, también las preguntas del contrato (plan V2 §2.4) |

Para el abogado: lista final de subencargados (Política §8 y §14, Anexo A.5) debe coincidir con los contratos que **realmente existan**. Si falta alguno, o se firma o se quita del texto.

## 0.6 Google Gemini

☐ Confirmar si la API de Gemini que usa SportMaps está en la **modalidad de pago** (proyecto con facturación activa), no en el nivel gratuito. En el nivel gratuito Google puede usar los datos para mejorar sus productos.
  - Cómo verificar: consola de Google AI Studio / Google Cloud → el proyecto de la API key → facturación habilitada; y los «Términos de servicio adicionales de la API de Gemini» aplicables a la cuenta.
  - Nota interna: hay una nota previa de que Gemini estaba **sin crédito (error 402)**; confirma qué cuenta/clave está en producción.
☐ Si es de pago: pedir que se agregue la garantía de **no entrenamiento** a la Política §8.2 (hoy se calla a propósito).
☐ Si NO es de pago: o se activa la facturación, o se deja de enviar datos personales a Gemini, o se dice la verdad en la política.
☐ Confirmar si en Gemini se procesan imágenes de comprobantes (datos de personas y a veces de menores) y qué opción de retención hay.

## 0.7 Regiones reales

Las notas dicen Supabase en São Paulo y Render en Oregón; el texto de la §14 de la Política y el Anexo A.6 dependen de eso.

☐ Supabase: panel → Project Settings → Infrastructure (región). Anotar: ____________
☐ Render: dashboard de cada servicio (BFF de producción, y el de staging suspendido) → región. Anotar: ____________
☐ Vercel: región de funciones y del CDN (si hay funciones con datos). Anotar: ____________
☐ Resend, Sentry, Meta, Anthropic, Groq, OpenAI, Google: región de procesamiento declarada. Anotar los que apliquen: ____________
☐ Si algo difiere, **corregir el texto** de la §14 y del Anexo A.6 (dime y lo ajusto).
☐ Importante: la base es **una sola** para dev, stg y prod; la región aplica a todo.

## 0.4 PQRS: opciones y decisión

Hoy la Política afirma solo canales de **correo, línea y escrito** (se quitó el «formulario PQRS dentro de la Plataforma» porque no existe). Elige una:

| Opción | Qué es | Esfuerzo | Riesgo / nota |
|---|---|---|---|
| **A. Quedarse con correo/línea/escrito (estado actual)** | `privacidad@sportmaps.co`, teléfono y dirección; con un responsable que responda y un registro propio (hoja de cálculo o bandeja) | Ninguno de código | Cumple si realmente se responde en plazo y se lleva constancia. Necesita un responsable nombrado y un buzón vigilado |
| **B. Formulario en la app + BFF + tabla** | Pantalla en Ajustes/pie con tipo (consulta, reclamo, queja, supresión), radicado automático, correo de acuse, estado y fecha límite; tabla `pqrs_requests` con RLS propia | Medio: migración + endpoint + pantalla + panel interno + correo | Da trazabilidad y plazos automáticos; aumenta superficie (datos personales en la tabla, antispam/captcha). Si se construye, **volver a afirmarlo en la Política v3.x** |
| **C. Herramienta externa (mesa de ayuda)** | Formulario y bandeja en un servicio de terceros (con DPA) enlazado desde la app | Bajo-medio | Suma un proveedor más a la lista de la §8/§14 y a los DPA de 0.5 |

Plazos legales a tener presentes (Ley 1581 de 2012, art. 14; confirmar con el abogado): **consultas** 10 días hábiles (prorrogables 5) y **reclamos** 15 días hábiles (prorrogables 8). Para las escuelas (Responsables), SportMaps solo traslada y asiste (Anexo A.4).

☐ Decisión (A / B / C): ____________
☐ Responsable interno de atender el buzón/formulario: ____________
☐ Si es B o C: crear la tarea de desarrollo y la actualización del texto.

---

## Resumen de dueños

| # | Tarea | Dueño |
|---|---|---|
| 0.1 | Abogado | Tú + abogado |
| 0.2, 0.3 | Registro y reaceptación | Desarrollo (plan listo, falta aprobar D1–D4) |
| 0.4 | PQRS | Tú decides A/B/C |
| 0.5 | DPAs | Tú (cuentas de proveedor) |
| 0.6 | Gemini de pago | Tú |
| 0.7 | Regiones | Tú (me avisas y corrijo el texto) |
| 0.10 | Plantilla de acudientes | Entregada como **borrador**; falta el abogado |
