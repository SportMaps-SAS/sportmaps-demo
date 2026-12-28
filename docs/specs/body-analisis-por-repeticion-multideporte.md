# Spec — Body: análisis por repetición, para todos los deportes que se puedan medir

> Fecha: 2026-12-09 · Estado: **PLAN para aprobación. Sin código, sin migraciones, sin consultas a la base.**
> Continúa `body-biblioteca-tecnicas-y-rendimiento.md` (track `BOD`) y `docs/analysis/BIOMECH_MODULE_ANALYSIS.md`.
> Lo marcado *(decisión)* necesita respuesta del usuario; lo marcado *(por verificar)* no se ha comprobado.

---

## 1. Qué se quiere y por qué

Hoy Body analiza **una captura entera como si fuera un solo movimiento**: promedia, toma máximos y mínimos de todos los
cuadros mezclados, y estima las repeticiones con `cuadros / (fps·2)` (`BiomechCaptureModal.tsx:377`). El resultado es
`good / acceptable / poor` para toda la captura.

Se quiere que Body mida **cada repetición o intento por separado**, la puntúe y le diga al deportista **qué corregir en
concreto**, como lo hace la captura de referencia (push press con puntuación 0–100 por repetición, fases, umbrales y un
consejo final).

Las cuatro mejoras:

| # | Mejora | Qué cambia |
|---|---|---|
| **M1** | Detección real de repeticiones e intentos | Reemplaza la estimación por una segmentación a partir de los puntos del cuerpo |
| **M2** | Métricas por repetición | Cada repetición tiene sus ángulos, tiempos y simetría; la captura trae además un resumen |
| **M3** | Puntuación 0–100 por repetición | Suma transparente de criterios fuera de rango; sin IA |
| **M4** | Consejos accionables | Texto concreto con el valor medido y el objetivo, atado a la ficha técnica |

## 2. Principios (no se negocian)

1. **Sin IA para medir ni puntuar.** Geometría sobre los 33 puntos de MediaPipe, en el dispositivo. Costo por análisis: cero.
   Es la misma línea que ya seguimos con Mapi y con el lector de comprobantes.
2. **Nada se inventa.** Si no se puede contar o medir con confianza, Body dice «no pude contar» o «no se vio la rodilla»,
   y no devuelve un número bonito.
3. **Orientativo, no clínico.** Una cámara da ±5–10° en ángulos y la profundidad no es real. No sirve para decisiones médicas
   (ya está en §10 del spec de Body).
4. **No se guarda video de menores** (`G-IMAGEN`, `BOD-6`). Se siguen guardando solo los puntos del cuerpo.
5. **Funciones puras y probadas**, en el estilo de `lib/biomech/volleyball.ts` (que ya tiene pruebas): reciben cuadros,
   devuelven resultados; sin React ni red. Así se prueban con secuencias de puntos sintéticas y reales.
6. **Una ficha técnica manda sobre los umbrales.** Las claves de las métricas son las mismas que usará
   `technique_sheet_criteria.metric_key` (D-5 del spec de Body). Hasta que exista la ficha, los umbrales salen de
   `exercise_analyzers.thresholds`, como hoy.

## 3. Qué deportes se pueden analizar: por tipo de movimiento, no por deporte

El catálogo tiene **88 deportes** (`frontend/src/lib/constants/sportsCatalog.ts`). Construir un analizador por deporte
no escala. Casi todos se reducen a pocas **familias de movimiento**, y cada familia comparte el mismo motor de repeticiones.

| Familia | Qué se mide por repetición o intento | Deportes del catálogo | Viabilidad con una cámara |
|---|---|---|---|
| **A. Repetición con carga** (sentadilla, press, remo, peso muerto, push press) | Profundidad, ángulos de rodilla, cadera, codo y torso; tiempo de bajada, pausa y subida; simetría; caída entre repeticiones; trayectoria aproximada de la barra con la muñeca | Halterofilia, CrossFit, Cross Training, Entrenamiento Funcional, y la preparación física de **cualquier** deporte | **Alta.** Es lo que ya medimos y lo de la captura |
| **B. Gesto con brazo** (saque, remate, tiro, golpe de raqueta, lanzamiento) | Extensión del brazo en el contacto, velocidad angular del brazo, tiempo de contacto, altura de la muñeca, rotación del tronco | Voleibol, Tenis, Pádel, Bádminton, Squash, Ráquetbol, Tenis de mesa, Pelota Vasca, Frontón, Béisbol/Sóftbol, Balonmano, Waterpolo, Tiro con Arco, Golf, Ultimate | **Alta** en vista lateral y 60 fps. Vóley ya está hecho |
| **C. Salto y aterrizaje** | Altura (por tiempo de vuelo), tiempo de contacto, valgo de rodilla y flexión al aterrizar, simetría | Voleibol, Baloncesto, Balonmano, Gimnasia, Trampolín, Saltos Acuáticos, Atletismo (saltos), Parkour, Cheerleading | **Alta** para salto vertical; media para saltos con giro |
| **D. Carrera y zancada** | Cadencia, tiempo de contacto, inclinación del tronco, simetría izquierda-derecha | Atletismo, Fútbol, Fútbol Sala, Rugby 7, Flag y Fútbol Americano, Hockey, Patinaje, Triatlón | **Media.** Cámara fija y lateral, tramo corto |
| **E. Patada** | Altura y velocidad de la patada, equilibrio de la pierna de apoyo, cadera | Fútbol (golpeo), Taekwondo, Karate, Muay Thai, Kickboxing | **Media** |
| **F. Postura y flexibilidad** (poses sostenidas) | Ángulos de la pose, extensión, tiempo sostenido, alineación | Gimnasia Rítmica y Artística, Danza, Baile, Breakdance, Natación Artística (en seco), Cheerleading, Patinaje | **Media.** Sirve la pose estática; la rutina completa no |
| **G. Combate** | Rotación, guardia, alcance | Boxeo, Judo, Lucha, MMA, Ju-Jitsu, Esgrima, Wushu | **Baja.** Dos cuerpos se tapan y MediaPipe se pierde. Fase tardía |
| **H. Cíclico en agua, bici o remo** | Frecuencia y ángulos | Natación, Remo, Ciclismo, Piragüismo, Triatlón | **Baja** salvo remo en ergómetro y ciclismo en rodillo. El agua tapa el cuerpo |
| **I. No aplica** | — | Esports, Ajedrez, Billar, Bolos, Automovilismo, Motociclismo, Vela, Hípica, Tiro Deportivo, Boccia, Goalball, Escalada, Surf | No se mide con pose de cuerpo entero. Fuera de alcance |

**Lectura honesta.** Con A, B y C se cubren la mayoría de los deportes de nuestras escuelas reales (fútbol entra
parcialmente por C, D y E; vóley, baloncesto y gimnasio por A, B y C). Combate, agua y deportes sin movimiento corporal
quedan fuera hasta que haya demanda y una prueba de que MediaPipe aguanta.

**Ojo con la demanda.** Según el paso 0 (BOD-0), hay 45 capturas en total, todas de una escuela, la última del
2026-08-05, y Body nunca se usó en Carmel ni en Besser. No hay evidencia de uso real. Por eso el plan arranca con la
familia que ya tiene piloto aprobado (vóley, `D-BOD-1`) y con la del gimnasio, que es la que pidió esta mejora, y **no**
abre las demás hasta que alguien las pida.

## 4. Diseño de las cuatro mejoras

### M1. Detección de repeticiones e intentos

Un motor común `segmentReps(frames, familia)` que devuelve una lista `{ inicio, fin, fases[] }`:

- **Señal guía por familia:** A usa la altura de cadera o de hombros (sentadilla) o de muñeca (press, push press); B usa
  la altura de la muñeca del brazo que golpea; C usa la altura de cadera.
- **Limpieza:** suavizado con media móvil, descarte de cuadros con visibilidad baja y relleno de huecos cortos.
- **Segmentación:** picos y valles con histéresis, amplitud mínima y duración mínima, para ignorar temblor y
  reacomodos antes de empezar.
- **Fases:** se derivan de la velocidad de la misma señal (descenso, fondo o bloqueo, subida, pausa arriba).
- **Honestidad:** devuelve también una confianza. Si es baja (señal plana, cuerpo cortado, menos de 2 ciclos
  limpios), la captura queda «sin conteo confiable» y no se inventan repeticiones.
- **Intento (familias B y C):** un evento, no un ciclo. El intento es del despegue al aterrizaje o de la preparación al
  contacto. Lo de `volleyball.ts` ya hace parte de esto.

**Criterio de aceptación:** conteo exacto en al menos **95 %** de un conjunto de **30 videos** contados a mano por un
entrenador (10 por tipo de ejercicio en la primera entrega), y ningún conteo «confiado» que esté mal por más de una
repetición.

### M2. Métricas por repetición

- Cada repetición guarda su propio conjunto de métricas con **las mismas claves** que ya existen (`knee_valgus_angle`,
  `squat_depth`, `elbow_rom`…), más las nuevas: `descent_s`, `ascent_s`, `pause_top_s`, `peak_speed_rel`,
  `speed_drop_pct` (frente a la repetición 1), `torso_lean_deg`.
- La captura conserva un **resumen** (media, peor repetición, tendencia) para no romper `BiomechResultCard` ni
  `ClientProgressTab`.
- **Datos:** `biomech_analyses.metrics` es `jsonb` (verificado en la base el 2026-12-09), así que las repeticiones
  entran como `metrics.reps[]` **sin migración**.
- Los tiempos usan el reloj del video, no el de pared (ya hay un comentario de eso en el modal por la subida a 0,5×).

### M3. Puntuación 0–100 por repetición

```
puntaje = 100 − Σ peso(criterio) × severidad(valor frente a su rango)
```

- Cada criterio tiene un rango objetivo (`min`, `max`), un **peso** y dos zonas: «cerca» (penaliza poco) y «fuera»
  (penaliza mucho). Es la misma lógica de `computeFlags` en `athlete/biomech.ts`, pero continua y por repetición.
- Se muestra **el desglose**, no solo el número: qué criterios sumaron y cuáles restaron, como el listado «Rep 3 checks» de
  la captura. Un número sin explicación no se acepta.
- Los pesos y rangos salen de `exercise_analyzers.thresholds` ahora y de la ficha técnica validada después (`BOD-1`).
- **Calibración:** un entrenador califica a ojo 20–30 repeticiones y se compara con el puntaje. Si la correlación es
  mala, se ajustan los pesos antes de mostrarlo a nadie.
- El nivel `good / acceptable / poor` de la captura se **deriva** del puntaje (sin quitar lo que existe).

### M4. Consejos accionables

- Plantillas por criterio y dirección, con el valor medido y el objetivo: «Bajaste en 0,8 s; apunta a 1,5–2,0 s».
  Sin IA. Cada plantilla la revisa el entrenador validador (`D-BOD-2`).
- Se muestra **un consejo principal** (el criterio que más restó) y el resto en el detalle. Más de uno por repetición
  satura.
- Cada consejo se ata al **error y al correctivo** de la ficha (`technique_sheet_errors` y `technique_sheet_correctives`),
  así que el texto no se inventa ni queda desconectado de la rutina (`BOD-5`).
- Mapi puede decir el consejo en voz alta más adelante; no es parte de esta entrega.

## 5. Fases

| Fase | Entrega | Familias | Piloto | Esfuerzo (estimado) | Depende de |
|---|---|---|---|---|---|
| **F0** | ✅ **HECHA.** `BOD-0` está aplicada (migración `20261124100705`, commit `97b588f6`): 8 tablas versionadas y hallazgos 1, 2, 3 y 5 cerrados. Verificado en la base el 2026-12-09: `anon` sin privilegios, `ban_coach_insert` con alcance, policies `TO authenticated`. Queda el hallazgo 4 (`D-BOD-4`) | — | Interno | — | — |
| **F1** | 🟡 **En curso (2026-12-09):** motor conectado a sentadilla hack, press inclinado y remo, con métricas por repetición en `metrics.reps[]` (sin migración); **falta** push press y peso muerto (necesitan migración de catálogo: plan aparte). Motor común (M1) + métricas por repetición (M2) con **gimnasio**: sentadilla hack, press inclinado, remo, y los nuevos **push press** y **peso muerto** | A | Un entrenador de gimnasio | 1–2 sem | F0 |
| **F2** | 🟡 **Código hecho (2026-12-10), sin publicar:** `bff/src/services/biomech-score.ts` (banderas generalizadas a todos los ejercicios, puntaje 0–100 por repetición y de la serie, consejo principal; el número solo lo ve el entrenador, el deportista ve desglose y consejo). **Falta** calibrar con 20–30 repeticiones calificadas por un entrenador antes de mostrarlo a clientes. Puntuación (M3) + consejos (M4) para la familia A, con desglose en pantalla | A | Mismo | 1 sem | F1 |
| **F3** | Lo mismo para **vóley** (saque y remate por intento) y **salto vertical** | B, C | Carmel (`D-BOD-1`) | 1–2 sem | F2 y ficha `BOD-1` |
| **F4** | **Velocidad y trayectoria de la barra** aproximadas con la muñeca, con escala por la altura del deportista | A | Mismo | por estimar, opcional | F2. Ver §6 |
| **F5** | Nuevas familias por demanda: carrera, patada, postura. Una por vez | D, E, F | Quien lo pida | por estimar | Demanda real |

F0 ya está cerrada. El hallazgo 4 (aislamiento indirecto por escuela) queda resuelto como decisión `D-BOD-4`
(2026-12-09): **el historial se queda en la escuela donde se creó**; si el atleta cambia de escuela, solo lo ve la nueva
escuela con un permiso explícito (`biomech_access_grants`), que ya existe. Es lo más seguro para menores y no requiere
migración nueva: lo que hay que verificar en F1 es que ninguna política lea capturas de otra escuela sin ese permiso.

## 6. Velocidad de la barra: fuera de las cuatro, con una advertencia

La captura de referencia muestra m/s y trayectoria de la barra. Nosotros no seguimos la barra, solo el cuerpo.
La muñeca es un sustituto razonable en press y push press, y mucho peor en sentadilla o peso muerto. Para pasar de píxeles
a metros hace falta una **escala** (la altura del deportista o la longitud de un segmento). Con una cámara y ±5–10 %, los m/s
serían **orientativos**: sirven para comparar repeticiones del mismo set (caída de velocidad), no para fijar cargas por
velocidad como con un encoder. Queda como F4 y se presenta como tendencia, no como medida.

## 7. Pruebas

- **Pruebas unitarias** con secuencias de puntos sintéticas (sinusoides con ruido, pausas, cuerpo cortado, huecos) y con
  secuencias reales exportadas de capturas (`keypoints` ya guardados). No requieren cámara.
- **No regresión:** las pruebas existentes de `volleyball.test.ts` siguen pasando; los tres analizadores actuales producen
  el mismo resumen que hoy.
- **Conjunto de referencia:** los 30 videos contados por un entrenador son el criterio de aceptación de M1, y los 20–30 de
  puntuación a ojo, el de M3. Se guardan solo los puntos del cuerpo, no el video.
- **Dispositivo:** probar en un celular de gama media; si la captura baja de 15 fps efectivos, Body lo avisa (ya lo hace
  el analizador de vóley con `MIN_RECOMMENDED_FPS`).

## 8. Decisiones abiertas

| # | Decisión | Bloquea |
|---|---|---|
| **B1** | ✅ **Resuelta 2026-12-09 (recomendación aprobada por el usuario): gimnasio primero (F1) y vóley en F3.** El motor es común | F1 |
| **B2** | ✅ **Resuelta 2026-12-09: no hace falta un validador externo para arrancar.** Los umbrales salen de `exercise_analyzers.thresholds` (ya existen y son editables por ejercicio), con valores conservadores de la técnica estándar; la puntuación muestra su fórmula y cada consejo lleva la etiqueta «orientativo, no reemplaza a tu entrenador». El entrenador del piloto de gimnasio ajusta umbrales desde el mismo panel durante F1/F2; no bloquea la construcción | F2 |
| **B3** | ✅ **Resuelta 2026-12-09 (recomendación aprobada por el usuario): el puntaje a menores lo ve primero el entrenador;** el deportista ve el desglose y el consejo, sin ranking ni comparación con otros | F2 |
| **B4** | ✅ **Resuelta 2026-12-09 (recomendación aprobada por el usuario): la velocidad de barra se acepta solo como tendencia orientativa** para comparar repeticiones del mismo set, no como m/s exactos (F4, opcional) | F4 |
| **B5** | ✅ **Resuelta 2026-12-09: entra en el addon `biomech` existente, sin precio nuevo.** Es mejorar lo que ya se vende; nada se cobra aparte (`D-BOD-7`) | F2 |

## 9. Qué no se hace sin aprobación explícita

- Aplicar migraciones o tocar la base.
- Guardar video de menores.
- Anunciar el puntaje como medición exacta.
- Subir nada a `main`.

## 10. F1-bis — Ejercicios que se pueden grabar sin máquina (plan de catálogo, 2026-12-09)

El motor de repeticiones ya soporta (código en `frontend/src/lib/biomech/gymSet.ts`, probado) estos ejercicios además
de hack squat, press inclinado y remo. **No se pueden elegir en la app hasta aplicar la migración de catálogo**, porque
`biomech_captures.analyzer_code` tiene FK a `exercise_analyzers.code`.

| Código | Ejercicio | Cámara | Cuenta por | Métricas por repetición |
|---|---|---|---|---|
| `squat` | Sentadilla libre / con barra | Frente | cadera baja | profundidad, valgo de rodilla, simetría de cadera |
| `pushup` | Flexión de pecho | Lado | hombros bajan | codo mínimo, rango de codo, desviación de la línea del cuerpo, simetría |
| `lunge` | Zancada | Lado | cadera baja | rodilla mínima, inclinación del torso |
| `pullup` | Dominada | Frente o lado | cadera sube | rango de codo, balanceo del cuerpo |
| `deadlift` | Peso muerto | Lado | cadera sube | ángulo mínimo del torso, ángulo de cadera en el cierre |
| `push_press` | Push press | Lado | muñeca sube | rodilla mínima (el dip), codo en el cierre, inclinación del torso |

Migración propuesta (una sola, **solo datos, sin DDL**: no recarga el esquema de PostgREST):
1. `INSERT … ON CONFLICT (code) DO NOTHING` de las 6 filas en `exercise_analyzers` (nombre, descripción, landmarks
   clave, lista de métricas y `thresholds` conservadores, editables luego por el entrenador).
2. `INSERT` de los patrones de nombre en `exercise_analyzer_mappings` (p. ej. «flexión», «push up», «zancada», «lunge»,
   «dominada», «pull up», «peso muerto», «deadlift», «push press») para que la rutina detecte sola el analizador.
3. Sin tablas ni funciones nuevas: no hay `GRANT` ni RLS que cambiar.

Después de aplicarla: ampliar la lista del selector del entrenador (`RoutineFormModal.tsx`), los tipos de
`SessionExecution.tsx` y el `computeFlags` del BFF para las métricas nuevas (banderas y puntaje van en F2).
Plantas del plan de seguridad de datos: ninguna cambia (siguen siendo solo coordenadas, sin video).
