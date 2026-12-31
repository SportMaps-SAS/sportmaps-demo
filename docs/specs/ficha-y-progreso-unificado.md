# Ficha del deportista y progreso por periodo — plan unificado (todos los deportes)

**Fecha:** 2026-12-24 · **Estado (2026-12-28):** las 7 decisiones de §9 **aprobadas el 2026-12-24**. U0 y U1 hechas (verificado en la base viva el 12-24; MOD-37 F1 aplicada ese día). U2 escrita en `supabase/migrations/20261228114359_ficha_progreso_periodos_u2.sql`, ensayada en el gemelo (69 casos con `ROLLBACK`, suite `supabase/tests/ficha_jugador` 13/13 con el caso nuevo F13 y concurrencia 6/6), **pendiente de aplicar a producción**. **Plan antes de código:** cada migración se muestra antes de aplicarse.
**Reemplaza (en lo que se solapa):** `evaluacion-por-etapas-y-contenidos.md` (MOD-37 F2–F5), la parte de cadencias de `informes-multi-cadencia-2026-08-19.md`, y la parte de evaluación de `ficha-tecnica-global.md` (PAR-1), que pasa a ser el motor.
**No reemplaza:** el Informe Mensual a familias (`athlete_reports`), la rúbrica del mesociclo por equipo, ni lo que ya hizo MOD-37 F1 (excusas, lesiones, % de minutos).

---

## 1. Qué se quiere

Que **cualquier escuela, de cualquier deporte**, vea el **avance progresivo** de cada deportista evaluación tras evaluación (mes, trimestre, semestre, año, etapa de contenido, mesociclo), en **una ficha** con el estilo de la de Carmel: foto, marca del club, datos, atributos, asistencia, partidos, lesiones, observaciones y evolución. Hoy eso solo existe en papel para Carmel.

## 2. Por qué hay que unificar (estado verificado, 2026-12-24)

Hay tres diseños que modelan lo mismo (evaluar a un deportista en un periodo) con tablas distintas:

| Diseño | Tablas | Estado |
|---|---|---|
| MOD-37 (Carmel) | `evaluation_stages`, `athlete_stage_evaluations`, `athlete_sheet_periods`… | F1 construida (excusas, lesiones, duración). **F2–F5 no existen en código ni migraciones.** Solo Carmel (flag) |
| PAR-1 Ficha técnica global | `ficha_jugador_*` (posiciones, atributos 0–100 con peso, evaluaciones, firmas, baremos) | Migración de modelo F1 escrita (`20261126162436`), flag `ficha_tecnica_enabled` apagado. Plantillas de fútbol, natación y genérico; voleibol y baloncesto comentadas a la espera de un entrenador |
| Informes multi-cadencia | columnas `period_type` en `athlete_reports`, `report_schedules` | Solo spec |

Lo que sí corre para todas: métricas por deporte (`sport_metric_definitions`, `performance_entries`), pantalla «En qué mejoro», Informe Mensual y mesociclo (`training_mesocycles`, genérico por equipo). Lo que **no** existe para nadie: ciclo trimestral/semestral/anual de progreso del deportista. Los periodos semanal-a-anual de `coach-evaluation/periods.ts` evalúan al **entrenador**, no al deportista.

Como MOD-37 F2–F5 aún no tiene una sola tabla creada, unificar ahora es barato. Después sería repetir el error de `training_plans`/`training_sessions`.

> **Verificado en la base viva el 2026-12-24:** `20261126162436` (PAR-1 F1) estaba aplicada, con 0 evaluaciones y el flag `ficha_tecnica_enabled` apagado en todas las escuelas. `20261125190617` (MOD-37 F1) **no** estaba aplicada y se aplicó ese día (flag `stage_evaluations_enabled` solo en Carmel). Lo aplicado es inmutable: todo cambio va en migración nueva. Las plantillas de voleibol tienen **posiciones** sembradas (por la migración de la batería) pero **ningún atributo**: evaluar a un voleibolista da `plantilla_vacia` hasta que un entrenador defina los atributos (U6). No hay plantilla de baloncesto.

## 3. Idea central: un solo motor

**Un periodo, una evaluación, una ficha.**

1. **Periodo** = ventana de fechas de un equipo con un tipo: `mes`, `bimestre`, `trimestre`, `semestre`, `anio`, `etapa` (contenido, ej. «Conducción»), `mesociclo`, `libre`.
2. **Evaluación** = nota de un deportista por atributo en un periodo, firmada por el cuerpo técnico (el motor de PAR-1: `ficha_jugador_evaluaciones` + puntajes + firmas, con media ponderada congelada al firmar).
3. **Ficha** = vista del deportista que, dado un periodo, junta evaluaciones, asistencia, partidos, lesiones y observaciones, y muestra **cómo cambió frente al periodo anterior y frente al inicio de la temporada**.

Todo lo de Carmel (etapas, cierre de mesociclo, ítems propios, guía por nivel) queda como **configuración** de este motor, no como código aparte. Todo lo de PAR-1 (plantilla por deporte y posición, 0–100, media, firma, PDF, enlace) se conserva.

## 4. Cadencias: qué se califica y qué se calcula

Calificar a 19 deportistas cada mes no es sostenible. Por eso:

| Periodo | ¿Se califica? | Cómo |
|---|---|---|
| **Etapa / mesociclo / trimestre** (el «cierre» que el club escoja) | **Sí** | Formulario del entrenador (sliders 0–100). Es el ciclo de calificación. Por defecto: trimestral (da T1–T4). Carmel: por etapa y por mesociclo |
| **Mes / bimestre** | No es obligatorio | Vista viva automática: asistencia, partidos, minutos, lesiones, pruebas físicas del mes. Se puede calificar si el club lo pide (misma pantalla, menos atributos) |
| **Semestre / año** | **No, se calcula** | Resumen de las evaluaciones firmadas que caen dentro: media por atributo, primera vs última, mejor y peor atributo. Cero formularios nuevos |
| **Libre** | No | Rango de fechas cualquiera, solo lectura |

La cadencia de calificación la configura el admin **por equipo o categoría** (copiable de una a otra). Los «pendientes» («Calificar Sub-13 · 0 de 19») se calculan al abrir la pantalla, **sin cron** (regla de Disk IO). Se reutiliza la aritmética de fechas de `coach-evaluation/periods.ts` (inicio y fin de semana, mes, trimestre, semestre, año).

## 5. Modelo de datos (qué cambia; el DDL se escribe en F2 y se muestra antes de aplicar)

Reglas del repo: `text + CHECK`, RLS activa, escritura **solo por RPC** `SECURITY DEFINER` con `search_path` fijo y `GRANT EXECUTE … TO authenticated`, sujeto `subject_type + subject_id` como `performance_entries`, helpers de policy envueltos en `(SELECT …)`, y alcance validado **dentro** de cada RPC (admin de esa escuela o entrenador de ese equipo).

**Se extiende, no se duplica:**

| Cambio | Detalle |
|---|---|
| `ficha_jugador_evaluaciones.periodo_tipo` | Hoy `trimestre/semestre/anual/libre`. Se amplía con `mes`, `bimestre`, `etapa`, `mesociclo` |
| `ficha_jugador_evaluaciones.periodo_id` (nullable) | Enlaza al periodo definido por el club (etapa con nombre, mesociclo) |
| `ficha_jugador_atributos` | Nuevas columnas: `tipo` (`tecnico`, `tactico`, `fisico`, `actitudinal`, `otro`), `fijo_en_todas boolean` (actitud y disciplina), `guia_por_nivel jsonb` (qué significa cada banda) |
| Atributos propios del club | El admin agrega atributos a **cualquier** deporte (hoy tope de 8 por posición; se mantiene y se valida en la RPC). Reemplaza «ítems propios» de MOD-37 sin tabla aparte |
| `athlete_stage_evaluations` y compañía | **No se crean.** MOD-37 F2–F5 se cancela a favor de lo de arriba |

**Tablas nuevas (solo dos):**

| Tabla | Para qué |
|---|---|
| `ficha_jugador_periodos` | Calendario de periodos de un equipo: `school_id`, `team_id`, `tipo`, `nombre`, `inicio`, `fin`, `mesociclo_id` (nullable), ventana de calificación (abre 7 días antes del fin, cierra 14 después, editable), `estado`. Solapables (técnico y táctico a la vez) |
| `ficha_jugador_periodo_extra` | Lo que se guarda por deportista y periodo y no es una nota: `photo_path` (bucket privado, solo con autorización de imagen marcada), `observaciones_club`. `UNIQUE (subject, periodo)` |

**La escala se unifica a 0–100 en pasos de 5** (D3 de PAR-1) y se muestra con **palabras por banda** («Inicial · En proceso · Logrado · Destacado»), que es lo que Carmel llamaba «guía por nivel». Los ítems 1–5 de MOD-37 equivalen a bandas de 20 puntos. «No aplica» se conserva como `no_evaluado`.

**Conexiones con lo que ya existe (sin doble captura):**
- Al firmar, los puntajes se copian a `performance_entries` con `context_type='ficha'`: una sola serie de evolución para la ficha, «En qué mejoro» y el talento (PAR-7).
- Mesociclo: al **cerrar** un mesociclo se crea (idempotente, al abrir la tarjeta) un periodo `mesociclo` con `mesociclo_id`. La rúbrica por equipo no se toca: evalúa al equipo; la ficha evalúa al deportista.
- Asistencia, excusas con motivo, lesiones del club y % de minutos vienen de MOD-37 F1 tal cual. Días «E · lesión» no bajan el % (D12 de MOD-37, pendiente de implementar en F4 de aquel plan; aquí cae en U3).
- Partidos y estadísticas por deporte: servicio compartido de PAR-1 §4.5 (fútbol listo; voleibol, baloncesto y natación en U6).

## 6. La ficha: qué muestra y cómo se ve el avance

Un solo componente, con modos **admin / entrenador / familia / deportista** y selector de periodo (mes, bimestre, trimestre, semestre, año, etapa, mesociclo, libre).

**Bloques** (el admin escoge cuáles y en qué orden, una vez para el club):
1. Encabezado con marca del club, foto del periodo (o de perfil), nombre, número, categoría, posición y **media**.
2. Datos del deportista (mano o pie hábil, edad, estatura, peso; según el deporte).
3. **Atributos del periodo**, con la palabra de la banda.
4. **Avance (lo nuevo):**
   - línea de la media por periodo, con marcas de mesociclo y etapa;
   - cambio por atributo: «+10 vs el trimestre anterior», «+25 desde el inicio de la temporada»;
   - radar con dos periodos superpuestos;
   - «Lo que más mejoró» y «En qué se va a trabajar».
5. Asistencia con calendario y motivos de excusa.
6. Partidos y estadísticas de temporada según el deporte.
7. Pruebas físicas con nivel (baremos por edad y sexo, donde hay referencia publicada; sin referencia no se inventa nivel).
8. Lesiones del periodo (solo staff del club; nunca en familia ni enlace).
9. Fortalezas, a mejorar, objetivos, observaciones del entrenador y del club, firmas.

**Dos capas, para no mezclar lo interno con lo que ve la familia:**
- **Vista viva:** se arma al abrir, con lo cargado hasta hoy; lo que falta dice «Sin datos todavía». No se congela ni se envía. Es la de Carmel.
- **Evaluación firmada:** congelada, visible a la familia solo si el club lo permite. Es la de PAR-1, y de ella salen el PDF de 2 páginas y el enlace compartido.

**Reglas de privacidad que se mantienen:** sin ranking contra compañeros ante la familia; menores de 10 años ven palabras y no la media (el club puede encenderla); foto solo con autorización de imagen del club; lesiones y datos de salud fuera de PDF y enlace; menores siempre bajo su acudiente.

## 7. Todos los deportes

- **Plantilla por deporte y posición** (PAR-1 §4.1): fútbol ×4 posiciones, natación ×5 estilos y genérico listas en el modelo; **voleibol ×5 y baloncesto ×5 esperan la revisión de un entrenador** (Dynasty para voleibol). Sin esa revisión no se siembran.
- **Deporte sin plantilla** (artes marciales, patinaje, etc.): usa **genérico** (técnica, lectura de juego, condición física, coordinación, actitud y disciplina, trabajo en equipo) y el admin agrega atributos propios. Ningún deporte queda sin ficha.
- Cada deporte define cuatro estadísticas de temporada y su fuente; agregar un deporte es agregar una entrada al registro (`lib/ficha/estadisticas.ts`, mismo patrón que `lib/cards/reversos.ts`).
- Las 122 métricas de `sport_metric_definitions` siguen alimentando «En qué mejoro» y las pruebas físicas; no se reemplazan.

## 8. Fases (full-stack, una rama `develop`, revisión entre fases; migración → BFF → frontend, siempre tras flag)

| Fase | Qué | Criterio de salida |
|---|---|---|
| **U0** ✅ | Este plan aprobado y §9 decidido. Verificar en la base viva qué migraciones están aplicadas | Decisiones cerradas (2026-12-24) |
| **U1** ✅ | (Hecha 2026-12-24: `20261126162436` ya estaba aplicada; `20261125190617` se aplicó ese día.) Aplicar la base: `20261125190617` (MOD-37 F1) y `20261126162436` (PAR-1 F1), por **una sola sesión**, con ensayo y `ROLLBACK` en el gemelo | `seguridad:invariantes` sin críticas; `pg_policies` listado por tabla; `types.ts` regenerado una vez |
| **U2** | Migración de extensión: periodos, `periodo_id`, tipos de periodo, atributos con `tipo` y guía, tabla `periodo_extra`, RPCs `guardar_periodo`, `copiar_calendario`, `asegurar_periodo_mesociclo` | RLS con sesiones simuladas; flag apagado → error; concurrencia (doble guardado, doble firma) |
| **U3** | Servicio armador de la ficha (`GET /fichas/:subject?from&to`) + ficha viva con selector de periodo + bloque «Avance» (línea, deltas, radar de dos periodos) + roll-up semestral y anual calculado | La ficha de un deportista de Carmel y la de uno de otro deporte muestran datos reales; asistencia de la ficha = «Día por día» del mismo rango |
| **U4** | Editor del entrenador por periodo (sliders, «copiar del periodo anterior», guardado automático, firma por deportista o «todos los completos»), tarjeta de pendientes, panel del admin para plantilla, atributos propios y calendario por categoría | Un entrenador califica y firma 19 deportistas en menos de 15 min |
| **U5** | PDF de 2 páginas con marca del club y PDF por categoría; foto por periodo con gate de autorización de imagen; «datos de ejemplo» por deporte | PDF de ejemplo por deporte coincide con la referencia de Carmel |
| **U6** | Otros deportes: voleibol y baloncesto (tras revisión del entrenador), natación desde `competition_results`, captura de estadísticas en «Evaluar» | Ficha de voleibol de Dynasty con sus 4 estadísticas |
| **U7** | Compartir: enlace con consentimiento de la familia y visibilidad para familias; integración con Informe Mensual (que pueda citar la última evaluación firmada) | Familia comparte, el tercero abre sin sesión, la familia revoca |

**Piloto:** Carmel en U1–U5 (ya pidió el ejemplo y tiene marca); una escuela de voleibol en U6.

## 9. Decisiones que necesito de ti (con recomendación)

1. **Cancelar MOD-37 F2–F5** y construir sobre `ficha_jugador_*`. *Recomendación: sí* (no hay tablas creadas; evita dos motores).
2. **Escala única 0–100 en pasos de 5 con palabras por banda.** *Recomendación: sí.* Carmel pierde el 1–5 literal, pero ve la misma guía en palabras.
3. **Cadencia por defecto: trimestral; mes y bimestre automáticos; semestre y año calculados.** *Recomendación: sí.*
4. **¿Quién ve qué?** Carmel hoy es solo escuela. *Recomendación:* vista viva siempre interna; la evaluación firmada es visible a la familia solo si el club lo enciende (por club, apagado por defecto).
5. **Orden de los deportes** después de fútbol y genérico. *Recomendación:* voleibol primero (Dynasty), pero solo cuando un entrenador revise los atributos.
6. **¿El Informe Mensual cita la ficha?** *Recomendación:* sí, en U7, solo leyendo la última evaluación firmada; no se fusionan.
7. **Nombre en pantalla:** «Ficha del deportista» o «Ficha técnica». *Recomendación:* «Ficha del deportista» (evita el choque con la ficha técnica de gestos de Body).

## 10. Qué necesitamos de las escuelas

- **Carmel:** su plan por categoría (etapas, fechas y contenidos; empezando por 2018-19 → Conducción), ítems actitudinales y qué significa cada nivel, duración del partido por categoría, confirmación de autorización de imagen, logo en PNG y el azul. (La migración de marca propia `20261112132803` ya está aplicada en producción.)
- **Dynasty (voleibol):** que un entrenador **defina** los atributos 0–100 de cada posición (armador, punta, central, opuesto, líbero) y sus pesos: hoy las posiciones existen pero no hay ningún atributo sembrado. Propuesta de partida en `ficha-tecnica-global.md` §4.1 (Saque, Recepción, Ataque, Bloqueo, Defensa, Colocación).
- **Cualquier otra escuela:** qué cadencia de calificación quieren y si las familias ven la evaluación.

## 11. Riesgos

| Riesgo | Mitigación |
|---|---|
| Nadie califica (el módulo fracasa por adopción, no por técnica) | «Copiar del periodo anterior», guardado automático, firma en lote, pendientes visibles, y la ficha útil aunque no haya notas (asistencia, partidos, pruebas) |
| Disk IO (una sola base para dev, stg y prod) | Ficha armada solo al abrir, lecturas con `.in()` en tandas, sin cron, sin vistas materializadas, tope de 40 por PDF de categoría |
| Dos sesiones aplicando migraciones | Una sola sesión aplica; `types.ts` se regenera una vez al final |
| Identidades de atleta duplicadas parten los datos | La ficha usa el mismo eje `subject_type + subject_id` y no lo arregla; se documenta en el piloto |
| Presión sobre menores | Palabras en vez de números a menores de 10 años; sin ranking; foto solo con autorización |
| Plantillas de deporte inventadas por nosotros | No se siembran voleibol ni baloncesto sin revisión de un entrenador |

## 12. Pruebas mínimas

RLS con sesiones simuladas (entrenador del equipo A no lee ni escribe al B; admin de otra escuela → error; familia solo lo suyo y solo firmado; `anon` 0 filas; flag apagado → error). Concurrencia (doble guardado con la misma versión, doble firma, lote que falla a mitad). Media y roll-ups (pesos 0, evaluación incompleta, periodo sin datos, semestre con una sola evaluación). Igualdad de números entre la ficha, «Día por día» y `season-stats`. Lista blanca de campos para PDF y enlace. Playwright: el admin arma el calendario → el entrenador califica y firma → la ficha de dos periodos muestra el avance → la familia ve solo lo firmado.
