# Mediciones corporales, básculas y wearables — «el cuerpo» al lado de la rutina

**Estado:** borrador para aprobar, 2026-12-10. No hay código ni migración escritos.
**Origen:** idea del dueño, 2026-12-10: tener datos reales de peso y recuperación para controlar las rutinas, y que todo
(rutina, ejecución, cuerpo) funcione en conjunto.
**Relacionado:** `body-analisis-por-repeticion-multideporte.md` (cómo se mueve), `ficha-tecnica-global.md` (D9: estatura y
peso), `menores-siempre-bajo-acudiente.md`, `profesionales-salud-fisioterapia.md`, política de privacidad unificada.

## 1. Para qué

Hoy SportMaps sabe **qué se prescribió** (rutina) y, con Body, **cómo se movió** la persona. No sabe **qué le pasó al
cuerpo**. Con peso y recuperación el entrenador puede ver si lo que prescribió funciona, y no solo si se hizo.

```
rutina (qué) → ejecución con cámara (cómo) → cuerpo: peso y recuperación (qué efecto) → ajuste de la rutina
```

Principio de producto (decidido): **no es «integrar dispositivos»; es una sola tabla de mediciones corporales con varias
fuentes.** Primero la entrada manual y la foto de la báscula, que no dependen de hardware ni de tiendas; después
Health Connect / Apple Health sobre la misma tabla; las marcas una por una solo si hay demanda.

## 2. Lo que ya existe (verificado en la base el 2026-12-10)

| Pieza | Estado |
|---|---|
| `body_metrics` | **Existe.** `school_id`, `client_id`, `client_type` (solo `registered` en uso), `recorded_by`, `source` (`self` / `trainer`), `measured_at` **date** (sin hora), `weight_kg`, `height_cm`, `body_fat_pct`, `muscle_mass_kg`, `waist/hip/chest/arm/thigh/back_cm`, `notes`. **3 filas, 2 personas, 1 escuela** (abr–nov 2026): casi sin uso. |
| Quién la lee (RLS) | El propio deportista, su acudiente (`children.parent_id`) y el **entrenador personal** (`get_trainer_athlete_ids`). **No** hay política para el personal de una escuela (entrenador de equipo, dueño). Las políticas son `roles {public}` con `auth.uid()` sin envolver (deuda de las reglas del repo). |
| Quién la usa | `ChildProgressPage.tsx` (peso/talla del hijo, 8 puntos), `StatsPage`, `useSessionProgress`, `CompleteSessionModal`. |
| Ficha técnica global | D9: peso/estatura/envergadura van a `performance_entries` y, si no hay, se usa la última de `body_metrics`. **Dos fuentes para lo mismo** (ver `D-MED-1`). |
| App móvil | Capacitor 8 con Android e iOS en tiendas (cámara, push, biometría, escáner). Falta un plugin de salud (Health Connect / HealthKit). |
| Lectura por foto | Existe la cadena de lectura de comprobantes (plantillas → IA); sirve de patrón, no de código reutilizable tal cual. |

## 3. Principios (no se negocian)

1. **Es dato de salud.** En Colombia es **dato sensible** (Ley 1581 de 2012): consentimiento expreso, previo y revocable,
   con finalidad clara. Los menores pasan por su representante. Esta spec **no sustituye** la revisión del asesor legal
   ni la actualización de la política de privacidad: ambas son requisito de F0.
2. **Menores siempre bajo su acudiente.** Ver y compartir las mediciones de un menor lo decide el acudiente. Una cuenta
   propia de menor no activa el compartir con terceros.
3. **Tendencia, no número del día.** El peso varía por hora, hidratación y báscula. Se muestra la media móvil de 7 días
   y el cambio a 30 días; el dato crudo queda en el detalle. Sin eso la gente se frustra con ruido.
4. **Sin diagnóstico ni juicio.** No se muestra IMC como veredicto, no hay «estás pasado de peso», ni ranking, ni
   comparación entre personas. Es una herramienta de seguimiento del entrenador, no un médico.
5. **Cuidado con menores y trastornos de la conducta alimentaria.** A menores **no** se les muestran metas de bajar de
   peso ni mensajes de «bajaste» como logro. El entrenador sí ve la tendencia, con alerta de cambios bruscos hacia él y el
   acudiente (`D-MED-5`).
6. **La foto no se guarda.** Igual que con Body (G-IMAGEN): se lee el número, se descarta la imagen.
7. **Quién ve qué lo controla el titular** (o su acudiente), por escuela, y se puede revocar en cualquier momento.
8. Todo lo nuevo sigue las reglas de base del repo: `text + CHECK`, `GRANT EXECUTE` explícito, policies `TO authenticated`
   con `(SELECT auth.uid())`, `search_path` fijo, RPC transaccional para multi-fila, y entra en el **borrado total de
   usuario** (`project_delete_user_gotchas`).

## 4. Modelo de datos

### 4.1 `body_metrics` crece, no se reemplaza (sin romper `ChildProgressPage`)

Cambios **aditivos** (nada se borra ni se renombra):

| Columna nueva | Para qué |
|---|---|
| `measured_ts timestamptz NULL` | Hora real. `measured_at` (date) se conserva; permite varias pesadas al día y calcular tendencia bien. |
| `source` ampliada (`text + CHECK`): `self`, `trainer`, `scale_photo`, `health_connect`, `apple_health`, `device_api`, `import` | De dónde vino cada dato. |
| `confidence numeric(3,2) NULL` | Solo para `scale_photo`: confianza de la lectura (0–1). |
| `condition text NULL CHECK (… IN ('ayunas','post_entreno','otro'))` | Contexto de la pesada; mejora la tendencia. |
| `voided_at timestamptz NULL`, `voided_by uuid NULL` | Anular sin borrar (error de digitación). |
| `external_id text NULL` + `UNIQUE (client_id, source, external_id) WHERE external_id IS NOT NULL` | Idempotencia al sincronizar Health Connect / HealthKit (no duplicar). |

Validación en la base (CHECK): `weight_kg` entre 10 y 300; `height_cm` entre 50 y 250; `body_fat_pct` entre 2 y 70.
Una pesada que difiere más de 5 kg de la anterior en menos de 24 h **no se rechaza**: se marca para confirmar en la
pantalla (casi siempre es un error de dedo).

### 4.2 Tablas nuevas

| Tabla | Para qué | Clave |
|---|---|---|
| `body_metric_consents` | Quién autoriza qué: `subject_type/subject_id` (el deportista o el hijo), `grantor_id` (el propio adulto o el acudiente), `school_id`, `scope text[] CHECK ⊆ {peso, composicion, recuperacion}`, `granted_at`, `revoked_at`, `policy_version` | `UNIQUE (subject_id, school_id) WHERE revoked_at IS NULL` |
| `body_device_links` (F4) | Fuentes conectadas (Health Connect / HealthKit / marca): `athlete_id`, `provider`, `scope`, `last_sync_at`, `status`. **Sin tokens en claro**: si una marca exige OAuth, el token va cifrado en el BFF, nunca en el cliente | `UNIQUE (athlete_id, provider)` |
| `body_goals` (F3) | Objetivo que fija el entrenador para un plan: métrica, valor o dirección, fecha, `visible_to_subject boolean` (siempre `false` para menores) | `plan_id` |

### 4.3 Quién ve qué (RLS)

| Quién | Ve | Condición |
|---|---|---|
| El deportista adulto | Lo suyo | Siempre |
| El acudiente | Lo de sus hijos | `children.parent_id`, siempre |
| Entrenador / staff de la escuela | Lo del deportista | **Solo con consentimiento vigente** de esa escuela (`body_metric_consents`) **y** `user_staff_school_ids()`. Nunca `user_school_ids()` (incluye padres y atletas) |
| Entrenador personal | Sus clientes | Igual que hoy, más el consentimiento |
| Dueño / admin de escuela | Resumen agregado de su escuela | Solo con consentimiento; sin ver pesos individuales salvo permiso expreso |
| Super admin | Nada por defecto | Solo con acceso de soporte registrado |

Se **reemplazan** las 7 políticas actuales (`roles {public}`, `auth.uid()` sin envolver) por equivalentes `TO authenticated`
con la condición de consentimiento, en la misma migración. Antes de aplicarla: medir el radio (hoy 3 filas, 1 escuela, así
que el riesgo es mínimo) y verificar simulando sesiones, como en `CLAUDE.md`.

## 5. Fases

| Fase | Entrega | Depende de | Esfuerzo (est.) |
|---|---|---|---|
| **F0 — Cimientos y privacidad** | Decisiones `D-MED-1…6`; texto de consentimiento y actualización de la política de privacidad (revisión legal); migración 4.1 + 4.2 (solo `body_metric_consents`) + RLS 4.3; cambio de D9 en la ficha técnica; inclusión en el borrado total de usuario | Aprobación de esta spec | 1 sem |
| **F1 — Registro manual + tendencia** | Pantalla «Mi cuerpo» (deportista adulto y acudiente por hijo): registrar peso/estatura/medidas en 2 toques, gráfico con media móvil de 7 días y cambio a 30 días; el entrenador ve la tendencia de quien lo autorizó; consentimiento de un solo paso al activar | F0 | 1–2 sem |
| **F2 — Foto de la báscula** | Cámara (Capacitor) → lectura del número → el usuario **confirma con un toque** (nunca se guarda solo) → `source='scale_photo'` con `confidence`. La foto se descarta | F1 | 1 sem + prueba con 30 fotos reales |
| **F3 — Conjunto con la rutina** | Un plan puede pedir **control de peso** (pesaje al inicio/fin de ciclo o semanal) → recordatorio por push/WhatsApp a quien corresponde; en la vista del entrenador, cada plan junta **cumplimiento + tendencia + calidad de ejecución (Body)**; metas del entrenador (`body_goals`); alerta de cambio brusco | F1 y Body F2 | 2 sem |
| **F4 — Health Connect y Apple Health** | Plugin de Capacitor, permisos nativos de lectura (peso, % grasa, frecuencia cardíaca en reposo, sueño, pasos), sincronización idempotente (`external_id`) a `body_metrics` y a una tabla de recuperación. Requiere **versión nueva en tienda** (declaración de datos de salud en Play y revisión de HealthKit en Apple) | F1 y la política actualizada | 2–3 sem + revisión de tiendas |
| **F5 — APIs de marcas** | Garmin, Withings, Fitbit, uno por uno **solo si un cliente lo pide**: cada una exige contrato y revisión propios | F4 | Por marca |

**Recuperación (sueño, FC en reposo):** entra en F4 como segunda tabla (`body_recovery_daily`: día, FC en reposo, horas de
sueño, pasos, fuente). No se diseña en detalle hasta F4: depende de qué entregue cada plataforma.

## 6. La foto de la báscula (F2): cómo se hace sin gastar IA de más

Siguiendo la regla de Mapi (plantillas antes que modelo, modelo barato antes que caro, solo datos de la escuela):

1. Las básculas de baño usan pantalla de **7 segmentos**, que el OCR clásico lee mal. Se mide primero con **Tesseract + un
   recorte por contraste** sobre **30 fotos reales**.
2. Si no llega a ≥ 95 % de aciertos, se usa un modelo de visión **barato** (clase Haiku) con una instrucción de una sola
   cosa: «devuelve solo el número y la unidad».
3. Sea cual sea la vía: **siempre confirma la persona** antes de guardar y se descarta la imagen. Si la lectura no es
   confiable, el formulario manual queda abierto con el número sugerido.
4. Se registra cuánto cuesta por lectura. Si el costo mensual sube de lo previsto, se apaga con una variable de entorno,
   como el resto de las lecturas.

## 7. Cómo se conecta con lo que ya hay (el «conjunto»)

- **Body (cómo se mueve):** en la vista del entrenador, la tarjeta de un plan junta peso, cumplimiento de las sesiones y
  puntaje de ejecución por ejercicio. Una caída de calidad con aumento de carga y pérdida de peso brusca es una señal que
  hoy nadie ve junta.
- **Rutinas y planes:** un bloque puede marcar «pedir peso antes de empezar» (útil en ciclos de fuerza o definición).
- **Ficha técnica global:** deja de tener su propia captura de peso/estatura; lee la última de `body_metrics` (`D-MED-1`).
- **Wellness / fisioterapia:** si el profesional de salud tiene cita con el deportista, el consentimiento puede incluirlo
  como un destinatario más (misma tabla, otro `school_id` o contexto).
- **Mapi (más adelante, sin IA general):** «¿cómo va mi peso?» responde con la tendencia ya calculada; no interpreta ni
  aconseja.

## 8. Riesgos y qué se hace al respecto

| Riesgo | Mitigación |
|---|---|
| Datos de salud de menores | Solo bajo el acudiente, consentimiento expreso y revocable, sin metas de bajar peso visibles al menor (`D-MED-5`) |
| Que se perciba como vigilancia | El deportista decide por escuela qué comparte y lo puede retirar; el dueño solo ve agregados |
| Errores de digitación o de báscula | Validación en la base, marca de «confirmar», tendencia en vez de número del día, anular sin borrar |
| Tiendas | F0–F3 no necesitan versión nueva de la app (web/Capacitor ya publicado, la cámara ya está). Solo F4 pasa por revisión |
| Filtración | Policies `TO authenticated` con consentimiento; `anon` sin ningún privilegio; invariantes de seguridad corridos antes de cerrar F0 |
| Costo de IA en la foto | Plantillas primero, modelo barato después, interruptor de apagado, medición de costo por lectura |
| Borrado | El borrado total de usuario debe incluir `body_metrics`, `body_metric_consents`, `body_device_links` y `body_recovery_daily` |

## 9. Decisiones (se toman las recomendaciones salvo que digas lo contrario)

| # | Decisión | Recomendación |
|---|---|---|
| **D-MED-1** | ¿Dónde vive el peso/estatura: `body_metrics` o `performance_entries` (D9 de la ficha técnica)? | **`body_metrics` es la única fuente.** La ficha técnica lo lee de ahí; `performance_entries` queda para pruebas físicas (velocidad, salto, agilidad). Se corrige D9 |
| **D-MED-2** | ¿El entrenador ve las mediciones por defecto? | **No: solo con consentimiento vigente por escuela**, que se pide al activar «Mi cuerpo» o al aceptar un plan con control de peso |
| **D-MED-3** | ¿Dónde se guarda lo sensible de un menor? | Bajo el acudiente: el consentimiento lo da él, el menor no comparte por su cuenta |
| **D-MED-4** | Vía de lectura de la báscula | Tesseract primero; si no llega a 95 % en 30 fotos reales, modelo de visión barato; siempre con confirmación |
| **D-MED-5** | Metas y alertas con menores | Nada de metas de bajar peso visibles al menor; alerta de cambio brusco (> 3 % en 7 días) **al entrenador y al acudiente**, no al menor |
| **D-MED-6** | ¿Entra en el addon `biomech`? | **Sí, mientras sea el seguimiento básico (F1–F3).** F4 (dispositivos) se decide aparte cuando exista la sincronización |

## 10. Criterios de aceptación

- **F0:** ninguna persona ve mediciones ajenas sin consentimiento (probado simulando sesiones de cada rol); `anon` sin
  privilegios; `npm run seguridad:invariantes` sin críticos; el borrado total deja cero filas; la política de privacidad
  actualizada y aprobada.
- **F1:** registrar una pesada tarda ≤ 2 toques; la tendencia de 7 días coincide con un cálculo manual en 5 casos de
  prueba; `ChildProgressPage` sigue mostrando lo de siempre.
- **F2:** ≥ 95 % de las lecturas correctas en 30 fotos reales, o se queda en el modelo barato con confirmación; la imagen
  nunca llega al almacenamiento.
- **F3:** el entrenador ve, por plan, cumplimiento + tendencia + puntaje de ejecución en una sola tarjeta; la alerta de
  cambio brusco llega al entrenador y al acudiente, no al menor.
- **F4:** sincronizar dos veces no duplica (idempotencia por `external_id`); revocar en el teléfono detiene la lectura.

## 11. Qué no se hace sin aprobación explícita

- Aplicar la migración de F0 (se muestra el SQL y el radio antes, y solo una sesión aplica migraciones).
- Pedir permisos de salud en la app nativa (F4) o publicar una versión de tienda con ellos.
- Guardar fotos de básculas o de personas.
- Mostrar el peso o la composición de alguien a terceros fuera del consentimiento.
- Metas de peso o mensajes de «bajaste» a menores.
- Conectar APIs de marcas sin contrato.
