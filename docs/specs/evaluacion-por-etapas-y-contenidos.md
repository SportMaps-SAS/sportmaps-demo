# Plan único — Evaluación por etapas y ficha informativa del deportista (Carmel)

> Origen: pedidos de Club Carmel del 2026-11-25, reunidos aquí en **un solo plan**.
> Estado: **APROBADO 2026-11-25** (D1–D16 con la recomendación). F1 en construcción. Roadmap: `MOD-37`.
> **Solo Carmel** (flag). El diseño no tiene nada de fútbol en el código: sirve para cualquier deporte el día que se quiera abrir.

## 0. Qué pidió Carmel (decisiones del usuario, 2026-11-25)

| # | Decisión |
|---|---|
| U1 | El **admin define las directrices**: crea ítems propios (técnicos, tácticos, físicos y actitudinales como actitud y disciplina), escoge la escala de cada uno, escribe qué significa cada nivel y arma un plan **distinto por categoría**. |
| U2 | Se califica **por etapa de contenido**. Ej.: la 2018-19 arranca con **«Conducción»** y se califica a los **dos meses**; después sigue el contenido táctico con su propio plazo. |
| U3 | **También al cierre de cada mesociclo** el entrenador califica a cada deportista. |
| U4 | La **asistencia es automática**, sacada de las listas. Las **excusas llevan motivo** (enfermedad, lesión…). |
| U5 | Se registran **lesiones** y **datos de partido** por deportista: partidos jugados, minutos, goles, asistencias y tarjetas. Los minutos se ven como **% sobre la duración del partido de su categoría** (45, 60 o 90). |
| U6 | Todo eso se reúne en una **ficha informativa del deportista**, con **foto**, que se ve **por periodo**: mensual, bimestral, semestral, por etapa o por mesociclo. **No es un informe**: no lleva mensaje para la familia, no se publica ni se envía. Se alimenta sola con lo que cargan los entrenadores. |
| U7 | La ve **solo la escuela** (admin y entrenador del equipo). Las familias no, hasta que Carmel tenga el consentimiento de los padres. |

## 1. Punto de partida (verificado en repo y base, 2026-11-25)

| Pieza | Hoy | Qué se hace |
|---|---|---|
| `school_metric_definitions` | Ya acepta ítems **propios** (nombre, descripción, escala `scale_1_5`/`scale_1_10`/`yes_no`/`number`/`text`). La pantalla (`SchoolMetricsSettings.tsx`) solo deja escoger del catálogo, máx. 12 | Biblioteca de ítems de la escuela |
| Catálogo por deporte | Fútbol: un solo ítem cualitativo («Actitud y esfuerzo») | Punto de partida para copiar, no límite |
| Mesociclo + rúbrica | Rúbrica de 6 indicadores fijos por **equipo** | No se toca (D8) |
| Asistencia | % = (P + T) ÷ registros. **131 «E» en Carmel, ninguna con motivo** | Motivo de excusa |
| Partidos | **6 partidos, 0 alineaciones** → minutos y goles en 0 | Formulario corto de partido |
| Lesiones | Solo la historia clínica del profesional de salud (`athlete_injuries`) | Registro propio del club |
| Informe mensual (`athlete_reports`) | 156 borradores de Carmel, ninguno publicado; solo se crea para quien tiene métricas | **No se usa para esto** (D9) |
| Foto | `children.avatar_url` (foto de perfil) | Foto por periodo en la ficha |

Las categorías de Carmel **son equipos** («Categoría 2018-19»), sin catálogo de categorías: todo se ata a `team_id`.

## 2. Las cuatro piezas

### 2.1 Directrices del admin y plan por categoría
- **Ítem**: nombre, tipo (`tecnico`, `tactico`, `fisico`, `actitudinal`, `otro`), escala y **guía por nivel** (Disciplina 3 = «cumple las normas con recordatorios»). Los botones del entrenador muestran las palabras de la guía, no solo números. Chip «No aplica».
- **Ítems fijos**: los actitudinales (actitud, disciplina) se califican en todas las etapas sin volver a escogerlos (D1).
- **Etapa**: bloque de contenido de una categoría con fechas y sus ítems. Ej.: «Conducción», 2018-19, dos meses. Se pueden solapar (D4).
- **Plan de la categoría**: la secuencia de etapas; se copia a otra categoría y se ajusta.

### 2.2 Calificación del entrenador
- **Al cerrar la etapa**: tarjeta «Calificar Conducción · 2018-19 · 0 de 19». Abre 7 días antes del fin y cierra 14 después (D3).
- **Al cerrar cada mesociclo**: tarjeta «Cierre del mesociclo de noviembre · 2018-19». Califica los fijos + los contenidos de la etapa en curso (D7). Se crea al abrir la tarjeta: ningún proceso corre en la base.
- Pantalla móvil, un deportista a la vez, con la asistencia del periodo arriba en solo lectura. Guarda borrador solo; «Enviar» por deportista o todos.

### 2.3 Lo que se registra en el día a día
1. **Excusa con motivo**: al marcar «E», un toque opcional: enfermedad, lesión, cita médica, colegio, viaje, familiar u otro (D14).
2. **Lesiones del club**: desde cuándo, regreso esperado, regreso real, zona del cuerpo, contexto (entreno, partido, fuera) y nota corta. Sin diagnóstico ni fotos: es dato de salud de menores. Mientras dure, la lista lo muestra «Lesionado» y marca «E · lesión» de un toque; esos días **no bajan** el % de asistencia (D12).
3. **Partido**: formulario corto después de cada partido: quién jugó, minutos («completo», «medio tiempo» o el número), goles, asistencias y tarjetas (D13).
4. **Duración por categoría**: el admin pone una vez la duración del partido de cada categoría (45, 60 o 90) y cada partido nuevo la trae precargada.
   - **% por partido** = minutos jugados ÷ duración. «45 de 60 = 75 %».
   - **% del periodo** = Σ minutos jugados ÷ Σ duración de **todos** los partidos del equipo (el que no jugó suma 0). «540 de 720 = 75 %».
   - Además: convocado en N de M partidos. «Titular en N» solo es confiable con el partido en vivo (la convocatoria normal guarda a todos como titulares): la pantalla no lo muestra hasta que Carmel use el partido en vivo.
   - El entrenador nunca escribe el %: lo calcula la base. Los 6 partidos viejos toman la duración de su categoría (D15).

### 2.4 Ficha informativa del deportista
Una página del deportista, **no un informe**: sin «Informe mensual», sin mensaje a la familia, sin publicar ni enviar. Es la hoja de vida deportiva del periodo, armada sola con lo que cargan los entrenadores.

- **Se genera en cualquier momento** (solo Carmel): no espera a que cierre el mes, la etapa ni el mesociclo, ni a que haya calificaciones. El admin o el entrenador la abre el día que quiera y ve lo que hay cargado hasta ese día; lo que falta sale como «Sin datos todavía».
- **Selector de periodo**: mensual, bimestral, semestral, una etapa, un mesociclo o un rango de fechas cualquiera (incluido un periodo en curso).
- **Contenido** (el admin escoge qué bloques se muestran y en qué orden, una vez para el club):
  - encabezado con la marca del club, **foto**, nombre, categoría y periodo;
  - asistencia: %, calendario P/T/A/E y excusas por motivo;
  - calificaciones de las etapas y cierres de mesociclo del periodo, por tipo de ítem, con la palabra de la guía;
  - evolución de una etapa a otra;
  - partidos: jugados de N, minutos y % de minutos, goles, asistencias, tarjetas;
  - lesiones del periodo: fechas y días fuera;
  - observaciones del entrenador (las que escribió en las calificaciones) y **observaciones del club** (texto corto que puede escribir el admin).
- **Foto**: al ver la ficha de un periodo, el admin puede **subir la foto de ese periodo**; si no sube ninguna, se usa la foto de perfil. Sirve para ver el cambio del deportista en el tiempo (D16).
- **Dónde se ve**: en la ficha del deportista (admin y entrenador del equipo) y en una vista por categoría que recorre a todos.
- **Descargar** (opcional): la misma ficha en PDF con la marca del club, para imprimir o archivar (D11). Para el PDF se reutiliza el diseño hecho el 2026-11-12, quitándole lo que era de informe (saludo, mensaje a la familia, «borrador pendiente de aprobación»).
- **No se congela**: es una vista de los datos vivos. Si un entrenador corrige una calificación, la ficha cambia. Lo único que se guarda por periodo es la foto y las observaciones del club.

## 3. Modelo de datos

Reglas del repo: `text + CHECK`, RLS activo, **escritura solo por RPC** `SECURITY DEFINER` con `SET search_path = pg_catalog, public, pg_temp`, `GRANT EXECUTE … TO authenticated`, `REVOKE` explícito de `anon`, helpers envueltos en `(SELECT …)`. Migraciones con `npm run migrations:new -- <slug>`, aplicadas por una sola sesión y `types.ts` regenerado una vez al final.

**Cambios a lo existente**
- `school_metric_definitions`: `applies_to` suma `'stage'`; columnas `item_kind`, `level_guide jsonb`, `always_in_stages boolean`.
- `attendance_records.excuse_reason text NULL` con CHECK (`enfermedad`,`cita_medica`,`viaje`,`lesion`,`colegio`,`familiar`,`otro`).
- `teams.default_match_minutes smallint NULL CHECK (BETWEEN 10 AND 120)`. Por partido ya existe `match_results.live_periods_count × live_period_minutes`.
- `school_settings.stage_evaluations_enabled boolean DEFAULT false` (Carmel = true), expuesto en `v_school_entitlements` / `useEntitlements`.

**Tablas nuevas**
| Tabla | Para qué | Claves |
|---|---|---|
| `evaluation_stages` | Etapa o cierre de mesociclo de una categoría | `team_id`, `kind` (`etapa`/`mesociclo`), `mesocycle_id` null, `name`, fechas, ventana de calificación, `status` |
| `evaluation_stage_items` | Ítems de contenido de la etapa | `(stage_id, metric_id)` |
| `athlete_stage_evaluations` | Calificación de un deportista en una etapa | `UNIQUE (stage_id, subject_type, subject_id)`, `status` (`borrador`/`enviada`), observación, asistencia congelada al enviar |
| `athlete_stage_evaluation_scores` | Nota por ítem | `score` o `text_value` o `not_applicable`, con CHECK de una sola forma |
| `athlete_injury_log` | Lesiones del club | deportista, equipo, fechas, zona, contexto, nota, `recorded_by` |
| `athlete_sheet_periods` | Lo que se guarda por ficha y periodo: foto y observaciones del club | `UNIQUE (subject_type, subject_id, period_kind, starts_on, ends_on)`, `photo_path`, `club_notes` |
| `school_sheet_layout` | Qué bloques muestra la ficha del club y en qué orden | `school_id` pk, `blocks jsonb` |

Los partidos se escriben en las tablas que **ya** lee el informe (`match_lineups`, `match_lineup_players`, `football_match_events`), con una RPC transaccional que guarda alineación y eventos juntos.

**Foto**: bucket **privado** `athlete-sheet-photos`, ruta `<school_id>/<subject_id>/<periodo>.jpg`, comprimida en el cliente (máx. ~300 KB), servida con URL firmada de corta duración. La subida y la lectura las valida el BFF: admin de la escuela o entrenador del equipo. Policies de `storage.objects` solo para `authenticated` con el mismo alcance; `anon` nada.

**RLS (solo SELECT)**: directrices y etapas → staff de la escuela (`user_staff_school_ids()`, nunca `user_school_ids()`, que incluye a padres y atletas). Calificaciones, lesiones, fichas y fotos → admin de la escuela (`user_admin_school_ids()`) o entrenador del equipo (`coach_team_ids()`). Tras cada migración: `npm run seguridad:invariantes` y listar **todas** las policies de cada tabla tocada.

**RPCs**: `save_school_evaluation_item`, `save_evaluation_stage` (etapa + ítems en una transacción), `copy_evaluation_plan`, `ensure_mesocycle_evaluation` (idempotente), `get_stage_roster` (una sola consulta, sin N+1), `save_athlete_stage_evaluation` (ficha + notas en una transacción; al enviar copia los números a `performance_entries`, D5), `close_evaluation_stage`, `save_injury`, `save_match_sheet`, `save_sheet_period` (foto y observaciones). Cada una valida **adentro** el flag y que quien llama sea admin de **esa** escuela o entrenador de **ese** equipo.

**Lectura de la ficha**: un endpoint del BFF `GET /school/athletes/:subject/sheet?from=&to=` que arma todos los bloques con lecturas acotadas por deportista y rango (`.in()` en tandas, nada por minuto). Es solo al abrir la pantalla.

## 4. Decisiones (aprobadas 2026-11-25 con la recomendación)

- **D1. Actitud y disciplina** en todas las etapas sin escogerlas: **sí**, y la etapa puede quitar alguna.
- **D2. ¿El entrenador propone ítems?** **No**: las directrices son del admin.
- **D3. Ventana de calificación**: **abre 7 días antes del fin, cierra 14 después**, editable por etapa.
- **D4. Etapas solapadas** (técnico y táctico a la vez): **permitidas**.
- **D5. Notas a la evolución del deportista** (`performance_entries`): **sí**, solo las numéricas.
- **D6. Nota global de la etapa**: **no**; nota por ítem y promedio por tipo.
- **D7. Ítems del cierre de mesociclo**: **los fijos + los de la etapa en curso**.
- **D8. Rúbrica del mesociclo actual**: **se mantiene** (evalúa al equipo).
- **D9. ¿Usar el informe mensual (`athlete_reports`)?** **No**: la ficha es una vista aparte, sin envío. El informe mensual tiene un proceso automático que publica y envía a familias; la ficha no puede llegar a una familia por diseño.
- **D10. ¿El entrenador ve la ficha?** **Sí, la de sus deportistas**; las observaciones del club y la foto las pone el admin.
- **D11. Descarga en PDF**: **sí, opcional**; por categoría, un solo PDF con un deportista por página.
- **D12. Días lesionado**: **no bajan** el % de asistencia; se muestran aparte.
- **D13. Partidos**: **formulario corto primero**; el partido en vivo se conecta cuando lo prendan.
- **D14. Motivo de excusa**: **opcional**.
- **D15. Partidos viejos sin duración**: toman la de su categoría.
- **D16. Foto de menores**: **antes de habilitar la subida, el admin marca en Ajustes que el club tiene la autorización de imagen de las familias** (una casilla con fecha y quién la marcó). Sin esa marca, la ficha usa la foto de perfil y no deja subir. Es el mismo cuidado que el roadmap ya exige para video de menores (`G-IMAGEN`).

## 5. Fases (full-stack de corrido, una sola rama `develop`)

| Fase | Qué | Depende de |
|---|---|---|
| **F1** | Día a día: motivo de excusa, lesiones, formulario de partido, duración por categoría y % de minutos | — (arranca ya; es lo que hace que los partidos dejen de salir en 0) |
| **F2** | Directrices y plan por categoría (admin) | — |
| **F3** | Calificación del entrenador: etapa y cierre de mesociclo | F2 |
| **F4** | Ficha informativa: periodos, bloques, foto, observaciones, vista por categoría | F1 (y F3 para mostrar calificaciones) |
| **F5** | Descarga en PDF de la ficha | F4 |

### 5.1 Estado de F1 (2026-11-25)
Construido en `develop`, **sin commitear ni desplegar**:
- Migración `20261125190617_carmel_f1_excusas_lesiones_duracion.sql` (**sin aplicar**): flag `stage_evaluations_enabled` (Carmel = true) en la vista de permisos, `attendance_records.excuse_reason`, `teams.default_match_minutes`, `athlete_injury_log` + RLS de solo lectura, RPCs `save_injury`, `delete_injury`, `set_team_match_minutes`. Ensayada en el gemelo local con ROLLBACK: 17/17 casos de permisos (dueño, extraño, flag apagado, anon, helper privado, validaciones).
- BFF: la lista guarda el motivo de la «E» (≤ 9 UPDATE por sesión), devuelve los lesionados del día y `season-stats` calcula el % de minutos con `from`/`to` opcionales.
- Frontend: chips de motivo bajo cada «Excusa», «Lesionado» en la lista y en Equipos › Deportistas, lesiones en la ficha del deportista, duración por categoría en Ajustes › Métricas de evaluación, atajos «Completo / Medio tiempo / No jugó» con % en el paso Evaluar del partido y % de minutos en las estadísticas de temporada.
- El formulario de partido **no** se duplicó: ya existía (Programar → Convocar → Resultado → Evaluar); Carmel no lo usaba (6 partidos, solo marcador).
- **Orden de despliegue:** migración → BFF → frontend. Si el BFF sale antes, las dos lecturas de columnas nuevas (`excuse_reason`, `default_match_minutes`) caen a la consulta de siempre ante 42703 y nada se rompe; el flag tampoco existe hasta la migración, así que nadie ve lo nuevo.
- Pendiente para F4: que los días con «E · lesión» no bajen el % en «Día por día» (D12); hoy la excusa sigue contando en el denominador como siempre.

## 6. Pruebas mínimas

- Sesiones simuladas: el entrenador de 2018-19 no lee ni escribe nada de 2020-21; admin de otra escuela → error; flag apagado → error; `anon` → 0 filas, incluida la foto en storage.
- Asistencia de la ficha = pestaña «Día por día» para el mismo rango; los días de lesión no bajan el %.
- % de minutos: partido completo, medio tiempo, no convocado (suma 0 al denominador), duración de 45, 60 y 90.
- Escalas: 1–5 con guía, 1–10, sí/no, texto, «No aplica»; nota fuera de rango rechazada.
- Concurrencia: dos envíos de la misma calificación → una fila.
- Playwright: el admin crea «Disciplina», arma «Conducción» en 2018-19; el entrenador registra un partido y califica; la ficha bimestral muestra todo con la foto.

## 7. Lo que necesitamos de Carmel

1. Plan por categoría: etapas, fechas y contenidos (empezando por 2018-19 → Conducción).
2. Sus ítems actitudinales y qué significa cada nivel.
3. Duración del partido de cada categoría (45, 60 o 90).
4. Confirmación de que tienen la autorización de imagen de las familias para las fotos (D16).
5. Para la marca en el PDF: logo en PNG transparente y confirmar el azul. Además hay que aplicar la migración `20261112132803_carmel_marca_propia.sql`, que espera tu OK.
