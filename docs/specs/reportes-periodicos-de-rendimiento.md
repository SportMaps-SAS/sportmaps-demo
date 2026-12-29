# Reportes periódicos de rendimiento — mensual, trimestral, semestral y anual, por app y WhatsApp

**Fecha:** 2026-12-28 · **Estado:** spec, sin código, sin migraciones · **Pide:** el dueño del producto, 2026-12-28
**Une:** [`ficha-y-progreso-unificado.md`](ficha-y-progreso-unificado.md) (la fuente de datos) con
[`informes-multi-cadencia-2026-08-19.md`](informes-multi-cadencia-2026-08-19.md) (`MOD-19`/`MOD-20`, la entrega)
y `athlete-reports-module.md` (el informe mensual que ya corre).

> **Regla de origen: esto NO es un cuarto sistema.** Ya hay tres modelos de periodos que se tocan
> (el informe mensual `athlete_reports`, la spec multi-cadencia y los periodos de la ficha, U2).
> Repetir `training_plans`/`training_sessions` fue el error que `PER-0` documentó. Este plan **no crea
> tablas de contenido**: el reporte es un **corte de la ficha** para un periodo, y se entrega por la
> plomería que ya existe.

---

## 1. La idea en una frase

Cada periodo se **cierra** igual que un estado de cuenta de pagos: un tablero muestra qué falta por
completar, el entrenador lo completa, el club revisa y recién entonces **sale** a la familia por la app,
WhatsApp y correo, con «cómo hemos mejorado» contra el periodo anterior y contra el inicio.

| | Pagos (lo que ya existe) | Rendimiento (lo que se propone) |
|---|---|---|
| Qué se cierra | La cuenta del mes | El periodo: mes, trimestre, semestre, año |
| «¿Está completo?» | Cobros generados, abonos conciliados | Asistencia, pruebas, evaluación firmada, nota del entrenador |
| Quién completa | Tesorería | Entrenador (por deportista) y club (revisión) |
| Qué recibe la familia | Estado de cuenta + aviso | Informe de progreso + aviso |
| Canales | App, WhatsApp (plantillas `pago_*`), correo | App, WhatsApp (plantilla nueva), correo |

---

## 2. Qué existe hoy (verificado el 2026-12-28) y qué no

| Pieza | Estado |
|---|---|
| Ficha del deportista: periodos con trimestre, semestre y año; semestre/año **calculados** de lo firmado; bloque «Avance» (línea, radar, deltas) | ✅ U0–U3 hecho y encendido en las 383 escuelas |
| Informe mensual del atleta (`athlete_reports`): el entrenador escribe, la escuela publica, push + correo, ciclo diario, PDF V2 | ✅ corre en Besser (99 informes, 52 publicados, 12 vistos); Carmel: 156 en borrador, 0 acudientes vinculados |
| Envío por WhatsApp de un informe | ⚠️ solo la batería de pruebas (`informe_pruebas_listo`, plantilla creada en Meta, **sin confirmar APPROVED y sin prueba real**) |
| Consentimiento de WhatsApp | ⚠️ `profiles.whatsapp_consent_at` existe, pero se llena en el registro de dueños de academia; **hay que decidir qué vale para acudientes** (§10, D3) |
| `report_schedules`, `period_type`, informe grupal con contenido propio | ❌ solo spec (`MOD-19`/`MOD-20`, sin código) |
| Trimestre y año como cadencia de informe | ❌ la spec multi-cadencia cubre diario→semestral; trimestre y año no estaban |
| Editor del entrenador que **carga** las evaluaciones | ❌ U4 sin construir. **Hoy no hay evaluaciones en la base: sin U4 no hay nada que reportar.** |
| Tablero de «qué falta para cerrar el periodo» | ❌ no existe |
| PDF de la ficha | ❌ U5 sin construir |

Hallazgos del informe mensual actual que este plan **no puede ignorar** (de `project_athlete_reports`):
- El cron solo mira el **mes en curso**: pasado el mes, los borradores quedan huérfanos y solo salen a mano.
- Un informe grupal publicado **no se regenera** (409): queda congelado al día de envío.
- Los 32 individuales de Besser quedaron en borrador porque ningún entrenador escribió la nota del equipo.
- 7 atletas con identidad duplicada tienen dos informes y la data partida.
- `MOD-17`: el cron recorre **todas** las escuelas y manda correo real. Es el tapón que va primero.

---

## 3. El reporte es un corte de la ficha

La ficha ya guarda periodos (`ficha_jugador_periodos`: `tipo`, `inicio`, `fin`, `califica`). Un reporte
no recalcula nada: **toma la ficha de ese periodo** y la presenta.

| Cadencia | Cómo se llena | Contenido mínimo garantizado | Lo califica |
|---|---|---|---|
| **Mensual** | Automático + nota | Asistencia del mes, pruebas del mes, nota del entrenador, cambio de asistencia vs mes anterior | Nadie: es un corte ligero, no una evaluación |
| **Trimestral** | El entrenador evalúa y firma | Todo lo anterior + atributos con banda, media, **Avance vs trimestre anterior y vs inicio** | Entrenador (firma) |
| **Semestral** | **Calculado** | Promedio por atributo de las evaluaciones firmadas del semestre, comparación inicio/fin, temporada y pruebas acumuladas | Nadie: se calcula |
| **Anual** | **Calculado** | Los trimestres del año en una línea, lo que más mejoró en el año, pruebas inicio/fin, historial | Nadie: se calcula |
| Etapa / mesociclo | Como el trimestre | Igual al trimestral, con el nombre de la etapa | Entrenador |

Regla de oro: **un reporte con cero datos nunca sale vacío.** Si no hay evaluación firmada, el trimestral
no se genera; si no hay nada que decir, no se envía (la ficha ya se oculta sola en ese caso).

**El «cómo hemos mejorado»** es el bloque «Avance» de la ficha, sin código nuevo: línea de la media por
periodo, radar de dos periodos, deltas por atributo, «lo que más mejoró» y «en qué se va a trabajar».
Para el anual se agrega una frase calculada («subió 11 puntos desde marzo»).

---

## 4. Tablero de cierre del periodo

Pantalla del club y del entrenador, por equipo y por deportista. Es el equivalente al estado de cuenta
de pagos. Cada deportista tiene cuatro casillas:

| Casilla | Se considera completa cuando |
|---|---|
| Asistencia | Hay listas registradas en al menos el 80 % de las sesiones programadas del periodo (umbral configurable) |
| Pruebas | Tiene al menos una prueba en el periodo, o el club marcó «no aplica» este periodo |
| Evaluación | Hay evaluación **firmada** (solo trimestre, etapa, mesociclo). En mensual, semestral y anual no aplica |
| Nota del entrenador | Hay nota escrita |

Semáforo por deportista (completo / faltan datos / sin empezar), **% de completitud por equipo**, y
acciones: «recordar al entrenador» (notificación), «ver qué falta», «cerrar periodo» (genera los reportes
en borrador para revisión).

Esto absorbe la «tarjeta de pendientes» ya prevista en U4. Se construye con lo que la ficha ya sabe
calcular (asistencia, pruebas, evaluaciones), sin tablas nuevas de contenido.

**Cierre del periodo = acto explícito del club**, no automático. Evita el «informe automático vacío» que
el spec multi-cadencia ya señalaba y la lección de Besser (borradores huérfanos).

---

## 5. Entrega: app, WhatsApp y correo

Cascada por familia, respetando consentimiento y ventana de Meta:

1. **App (siempre):** notificación in-app + push por el outbox existente (`category='athlete_report'`).
   El contenido completo vive en la app.
2. **WhatsApp:** solo si hay **consentimiento vigente** y plantilla **APROBADA** en la WABA de la escuela
   (`informe_progreso_listo`, con encabezado de documento = PDF de U5, mismo mecanismo que
   `informe_pruebas_listo`). Si la persona escribió al canal en las últimas 24 h puede ir sin plantilla.
   Sin consentimiento o sin plantilla: **envío manual asistido** (el club descarga el PDF y lo manda).
3. **Correo (respaldo):** resumen corto + botón «Ver informe». No viaja el dato completo del menor.
4. **Sin cuenta (`unregistered`):** el reporte existe y queda descargable; no se promete «le llega a
   todos». Misma salvedad que `MOD-18`.

Reglas de envío:
- Nunca sale antes de la **firma** (trimestre) ni del **cierre** (mensual).
- Menores de 10 años: palabras, no el número de la media (regla de la ficha, no se rompe en el reporte).
- Sin ranking entre niños. El grupal habla del equipo con promedios, no de otros menores con nombre.
- Un reporte por familia por periodo; WhatsApp no se reintenta más de una vez.
- Horario de envío razonable (propuesta: 8:00–19:00 hora local) y baja inmediata si responden «no».
- Estados por canal visibles al club: generado → enviado → entregado → leído → fallido (como `bateria_envios`).

---

## 6. Modelo de datos (propuesta; no se aplica nada sin plan aprobado)

Se **extiende**, no se reemplaza:

- `athlete_reports` (existente): ampliar el `CHECK` de `period_type` con `'quarter'` y `'year'` (la spec
  multi-cadencia ya lo extiende con `daily…semester,custom`), y agregar `ficha_periodo_id uuid NULL`
  (referencia lógica a `ficha_jugador_periodos`, sin FK polimórfica). `text + CHECK`, no enum.
- `report_schedules` (de `MOD-19`): nace **apagada** (`enabled=false`), `school_id` explícito, la
  identidad del staff por `school_staff.id`.
- `informe_envios` (nueva, patrón de `bateria_envios`): `report_id`, `canal`, `estado`, `error`,
  `enviado_en`. **Solo la escribe el BFF** con `service_role`; ninguna policy de escritura a
  `authenticated`. El `SELECT` de la escuela va por staff (`user_staff_school_ids()`), no por padres.
- Cierre de periodo: columna `cerrado_en`/`cerrado_por` en el periodo de la ficha, o tabla mínima
  `ficha_periodo_cierres`. **A decidir en el plan de migraciones.**

Reglas del repo que aplican: `SET search_path` en toda función; `GRANT EXECUTE` explícito y sin `anon`;
RPC que recibe un `school_id` valida el alcance **adentro**; creación multi-fila (generar N reportes de
un equipo) = **una RPC transaccional**, no N inserts desde el cliente; `(SELECT auth.uid())` envuelto.
Ensayo en el gemelo con `ROLLBACK`, `seguridad:invariantes` y **una sola sesión** aplica migraciones.

---

## 7. Fases

| Fase | Qué | Depende de | Encaje |
|---|---|---|---|
| **RP0** | ⛔ El tapón: `MOD-17` (el cron deja de recorrer todas las escuelas) | — | ya en el roadmap |
| **RP1** | **U4: editor del entrenador** (sliders por atributo, copiar del periodo anterior, firma) y notificación al firmar | U0–U3 ✅ | roadmap `MOD-37` / plan unificado |
| **RP2** | Tablero de cierre del periodo: casillas, semáforo, %, «recordar al entrenador» | RP1 | nuevo (`MOD-21` propuesto) |
| **RP3** | Generar el reporte desde la ficha: mensual, trimestral, semestral y anual; vista previa; **PDF (U5)**; `report_schedules` | RP1, U5 | `MOD-19` ampliado con trimestre y año |
| **RP4** | Entrega: app + correo + estados por canal. **Primera semana solo staff**, luego familias | RP3 | `MOD-19` (R3) |
| **RP5** | WhatsApp: plantilla `informe_progreso_listo` en Meta por escuela, consentimiento, envío manual asistido de respaldo | RP4, decisión D3 | nuevo |
| **RP6** | Informe grupal con contenido propio y cadencias cortas | RP3 | `MOD-20` |

El orden duro es: **cargar (RP1) → cerrar (RP2) → reportar (RP3) → enviar (RP4, RP5).** Todo lo que se
construya antes de RP1 se verá vacío.

---

## 8. El plus competitivo

La ficha sola es una foto; los reportes la vuelven una historia que se repite cada mes y cada trimestre:
la familia ve **cuánto mejoró su hijo** sin que el club arme nada a mano, el entrenador trabaja contra un
tablero y no contra la memoria, y la dirección ve de un vistazo qué equipos están al día. El mismo
dato alimenta además la ficha compartible y el scouting (`ficha-viva-y-scouting.pdf`, U7).

---

## 9. Riesgos

1. **Datos vacíos:** sin U4 todo sale vacío. Mitigación: orden de fases y regla «no se envía sin datos».
2. **Fatiga de la familia:** mensual + trimestral + semestral + anual son muchos avisos. Mitigación: el
   semestral y el anual **reemplazan** al trimestral de su cierre en el aviso (un solo mensaje), y
   frecuencia máxima configurable.
3. **WhatsApp:** plantillas pendientes de aprobación y consentimiento incierto. Mitigación: la app y el
   correo van primero; WhatsApp entra por fases y con envío manual asistido de respaldo.
4. **Duplicar el informe mensual:** mitigado por §3 (corte de la ficha, no tablas nuevas) y porque el
   mensual de Besser **no cambia** hasta que ellos validen el nuevo.
5. **Identidades duplicadas** (`unregistered` + `child`): el reporte parte de la ficha, que ya resuelve el
   sujeto; igual conviene cerrar `DIN-13`/`DIN-16` antes de abrir a familias.
6. **Privacidad de menores:** todo el contenido sigue las reglas de la ficha; el reporte no muestra
   nada que la ficha no muestre a esa misma persona.

---

## 10. Decisiones que no puedo tomar solo

| # | Decisión | Recomendación |
|---|---|---|
| D1 | ¿El mensual es una evaluación o solo un corte ligero automático? | Corte ligero: asistencia, pruebas y nota. La evaluación es trimestral |
| D2 | ¿Qué cadencias activa cada escuela? ¿Todas o solo las que elija? | Todas apagadas por defecto; el admin activa las que quiera |
| D3 | ¿Qué consentimiento de WhatsApp vale para un acudiente? Hoy `whatsapp_consent_at` se marca en el registro de dueños | Casilla propia del acudiente al aceptar la invitación, con fecha; sin ella, solo app y correo |
| D4 | ¿Auto-publicar o revisión del club antes de enviar? | Revisión del club al inicio; auto solo cuando la escuela ya confía |
| D5 | ¿Un solo mensaje cuando coinciden trimestral y semestral, o dos? | Uno solo, con el semestral como encabezado |
| D6 | ¿Qué pasa con los 156 borradores de Carmel y los 32 de Besser? | No tocarlos; el nuevo flujo arranca desde el siguiente periodo |
| D7 | ¿Se cobra algo por reportes por WhatsApp (costo Meta por conversación)? | Incluido en el plan; revisar el costo con el volumen de Monster/Dynasty antes de abrir |
| D8 | Umbral de «asistencia completa» (propuesta 80 %) | Configurable por escuela |

---

## 11. Qué falta verificar antes de construir

- Que el `period_type` actual de `athlete_reports` admite la ampliación sin romper `generate_report_drafts`.
- Estado real de `informe_pruebas_listo` en Meta (APPROVED o no) y costo por conversación.
- Si el consentimiento de WhatsApp de acudientes existe ya en alguna tabla distinta de `profiles`.
- Cuántos acudientes tienen número de WhatsApp válido en Monster, Dynasty y Besser.
- Prueba contra la base viva con una ficha real (hasta hoy todo se probó con datos simulados).
