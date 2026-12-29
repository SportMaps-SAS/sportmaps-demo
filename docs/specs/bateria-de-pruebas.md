# Batería de pruebas técnicas y físicas (convocatorias y trimestres) — spec (F0)

**Estado:** aprobado 2026-12-03 (D1–D14 y R1–R8 con las recomendaciones) · F1 escrita y ensayada · **Fecha:** 2026-12-03 · **Primer cliente:** Monster's Volley Club (`eb3ebc77-…`)
**Fuente de verdad** de las fases F1–F6. Plan antes de código: ninguna migración se escribe antes de cerrar las decisiones de §11. Las dudas sobre los documentos de Monster **no frenan**: se resolvieron con referencias publicadas (§12) y Monster las revisa sobre la app.
**Insumos de Monster** (coordinador metodológico Jeffrey Moreno, 2026-11-30), fuera del repo porque son del cliente:
`Manual_Pruebas_Monsters_un_trimestre.pdf`, `Evaluacion_Monsters_un_trimestre.xlsx` (Excel VIGENTE) y `Baremo_Fisico_Monsters.docx`.
Si el docx y el Excel no coinciden, **manda el Excel**: su hoja Baremo ya trae el docx y cita las fuentes.

---

## 0. Por qué ahora, y qué pasa mientras se construye

Monster quiere que todos sus entrenadores anoten las pruebas desde la app y que al final salga un **informe individual por deportista**. Las pruebas arrancaron el **1-dic**, con las convocatorias de diciembre: Mayores del 1 al 11-dic, Suba el 4, 5, 6, 11, 12 y 13-dic, Norte el 5, 6 y 12-dic. Después siguen **cada trimestre**: el manual pide medir el progreso de cada jugador de un trimestre a otro.

**Mientras no esté la F2, los entrenadores anotan en el Excel de Jeffrey.** No se pierde nada, porque la F2 trae un **importador de ese mismo Excel** (§9). Con eso lo anotado entre el 1-dic y la salida a producción entra a la app sin volver a digitarlo. Hay que decírselo a Monster hoy, para que no frenen las pruebas esperando la app.

## 1. Qué es y para quién

Una **batería de pruebas** es el conjunto de pruebas que un club aplica igual a todos sus deportistas, con protocolo fijo, para medirlos y ver si progresan. Cada prueba tiene su fórmula, sus reglas por posición y su baremo por edad y sexo. Este módulo la vuelve configurable: la batería de Monster es la **primera**, pero el modelo sirve para cualquier club y deporte.

**Es para todos los entrenadores** (decisión del 2026-12-03): cualquier entrenador de un club que active la batería anota y cierra los resultados de sus grupos, no solo el metodólogo. Y es para **todos los clubes**: los que no tengan su propia batería parten de una plantilla SportMaps o la arman **subiendo sus documentos**, que la IA lee y convierte en una propuesta (§9b).

| Usuario | Qué hace |
|---|---|
| **Entrenador** | En cancha, desde el celular, anota los resultados de **sus grupos**: solo lo bueno, porque lo malo sale solo. Escribe una observación por prueba, ve el resultado calculado al instante y **cierra** los resultados de sus grupos (R6). |
| **Metodólogo** (nuevo, §5) | Ve y anota en **todos los grupos** de la escuela. Revisa, corrige y **cierra** cada resultado. En una convocatoria, además decide si el aspirante es admitido y en qué categoría. No es admin: no otorga permisos y no toca cobros. |
| **Admin del club** | Activa la batería, ajusta el baremo y los cortes, abre y cierra jornadas, y ve todo. |
| **Familia / deportista** | Ve el **informe de su hijo** (o el suyo, si es adulto) cuando el resultado está **cerrado**, y lo descarga en PDF. Así lo decidiste el 2026-11-30, al revés de Carmel. |
| **Aspirante de convocatoria** (sin cuenta) | No entra a la app. El metodólogo o un admin le envía el PDF desde Pruebas › Aspirantes («Enviar informe por WhatsApp», §8.4), o le llega con la invitación si lo admiten (§4.6). |
| **Community manager** | Nada. |

**Qué NO es:**
- No es la **ficha técnica global** (PAR-1, `docs/specs/ficha-tecnica-global.md`). Esa trae atributos 0–100 por posición, firmados por el entrenador, es decir, una opinión. La batería son **conteos medidos** con protocolo. Las dos se juntan en la ficha (§8.3), pero son tablas distintas.
- No es la **evaluación por etapas** de Carmel (MOD-37), que son rúbricas con escala. Tampoco es `school_metric_definitions` + `performance_entries`, que guardan un valor por métrica sin fórmula, sin posición y sin baremo por edad y sexo. Por eso hace falta un módulo propio (memoria `project-monster-bateria-pruebas-2026-11-30`).

## 2. Lo que ya existe y se reutiliza (verificado en el repo el 2026-12-03)

| Pieza | Dónde | Uso aquí |
|---|---|---|
| **Ficha técnica F1**: posiciones por deporte, perfil deportivo del deportista y override por club | `supabase/migrations/20261126162436_ficha_jugador_f1_modelo.sql` (commit `01e41501`). Tablas `ficha_jugador_posiciones` y `ficha_jugador_perfiles` (`position_key`), helpers `ficha_jugador_coach_ve`, `ficha_jugador_familia_ve` y `_ficha_jugador_alcance`, con pruebas F01–F12 | **La posición del deportista sale de aquí** (D3). Hoy la plantilla de voleibol está comentada, porque tenía que revisarla un entrenador de Dynasty o Monster: Jeffrey es ese revisor (§4.3). **No se sabe si la F1 está viva en la base**: hay que verificarlo antes de la F1 de este spec (§10). |
| Identidad del deportista | `children` (`date_of_birth`, `gender`), `profiles` para los adultos y `unregistered_athletes` (`full_name`, `date_of_birth`, `gender`, `phone`) | Edad, sexo y categoría. El eje de sujeto es polimórfico, `subject_type + subject_id`, igual que en `performance_entries` y en la ficha. |
| Grupos y entrenadores | `teams`, `enrollments`, `school_staff`, `coach_team_ids()` | Qué deportistas ve cada entrenador. |
| Convocatorias | `bot_ofertas` + `bot_oferta_sesiones`: fechas y sedes de la convocatoria guiada del bot (migraciones `20261125105009`, `20261125134852`). Los cobros «Convocatoria Sede …» salen de `school_tournament_items` (`20261201122203`) | Una **jornada** de convocatoria se ata a su oferta. Con eso se puede ver qué aspirante pagó (§4.6). |
| PDF en el servidor | `pdfkit` en el BFF: `athleteReportPdfV2.ts`, `reportPdfHelpers.ts` (`drawBrandHeader`, `fetchSchoolLogo`), `radarPdf.ts`, `constancias.ts` | Informe individual de 1 página y resumen del grupo (§8). |
| Marca del club | `schools.logo_url`, `branding_settings` (Monster: negro `#111111` y amarillo `#F0E000`, confirmado el 12-01) | Encabezado del informe. |
| Cola sin señal | `colaAsistencia.ts` (patrón de la asistencia) | Captura en cancha sin internet (§7.1). |

**Lo que no existe y crea este spec:** baterías configurables, pruebas con fórmula, reglas por posición, baremo con **rango MEDIO** por edad y sexo, categorías por temporada, jornadas (convocatoria o trimestre), resultados con cierre, aspirantes, el rol de metodólogo, la decisión de admisión, el importador del Excel y el informe.

## 3. La batería de Monster tal como está en su Excel (el oráculo de las pruebas)

Todo lo de esta sección sale del Excel vigente y del manual. Los números de ejemplo son **casos de prueba obligatorios** de la F1: el SQL tiene que dar lo mismo que el Excel.

### 3.1 Quién hace qué, según la posición

Posiciones de Monster: **Pasador, Auxiliar, Central, Opuesto y Líbero**. La lista desplegable del Excel trae solo esas cinco.

| Prueba | Pasador | Auxiliar | Central | Opuesto | Líbero |
|---|---|---|---|---|---|
| Saque, recepción, defensa | Sí | Sí | Sí | Sí | Sí |
| Armado | **Sí** | — | — | — | — |
| Levantada | — | Sí | Sí | Sí | Sí |
| Ataque (zona desde la que ataca) | Zona 2 | Zona 4 | Zona 3 | Zona 2 | **No ataca** |
| Defensa (cono donde defiende) | Zona 1 | Zona 6 | Zona 5 | Zona 1 | Zona 5 |
| Físicas, medidas y saltos | Todos | Todos | Todos | Todos | Todos |

### 3.2 Pruebas técnicas (20 balones cada una; se anota solo lo bueno)

| Prueba | Qué se anota | Fórmula del «% bien» | Ejemplo para la prueba |
|---|---|---|---|
| **Saque con dirección** | Buenos en zona 1, 6, 5 y adelante (0–5 cada uno) | Σ buenos ÷ 20 | 4·3·2·5 = 14 → **70 %** |
| **Recepción** | Cuántas DP, P y E (la N sale sola) | (DP + 0,5·P + 0,5·E) ÷ 20 | DP 8, P 6, E 2 → (8 + 3 + 1) ÷ 20 = **60 %** |
| **Armado** (solo pasadores) | Buenos en zona 4 (de 7), 3 (de 6) y 2 (de 7) | Σ buenos ÷ 20 | 6·5·6 = 17 → **85 %** |
| **Levantada** (todos menos pasadores) | Dentro y cerca, desde la zona 5 (7), la 6 (6) y la 1 (7) | (Σ dentro + 0,5·Σ cerca) ÷ 20 | Dentro 3·2·4, cerca 2·2·1 → (9 + 2,5) ÷ 20 = **57,5 %** |
| **Ataque** (todos menos el líbero) | Remates que cayeron en la zona SÍ (0–20) | buenos ÷ 20 | 12 → **60 %** |
| **Defensa** | Positivas y exclamativas (la negativa sale sola) | (P + 0,5·E) ÷ 20 | P 10, E 4 → **60 %** |

**Validaciones de captura**, las mismas que avisa el Excel: ningún campo pasa su máximo; en levantada, dentro + cerca no pasa del total de su zona; y la suma de lo anotado no pasa de 20 (si «la negativa sale roja», se anotó de más). Una prueba sin ningún dato queda **vacía**, no en 0 %: el Excel usa `COUNT(...)=0 → ""`.

### 3.3 Pruebas físicas (1 minuto cada una) y su nivel

| Prueba | Unidad | Captura |
|---|---|---|
| Abdominales, flexiones, lumbares, sentadillas | repeticiones en 1 minuto | un número |
| Flexibilidad | cm; 0 = punta de los pies, se admiten negativos | **dos intentos**: cuenta el mejor (`MAX`) |

**Nivel**, según el baremo del club (§4.4): por debajo del mínimo del rango MEDIO es **BAJO**; dentro del rango, **con los extremos incluidos**, es **MEDIO**; por encima del máximo es **ALTO**. Si para esa edad y sexo no hay rango, sale **«Sin baremo»** y solo se mira el progreso. Si al deportista le falta la edad o el sexo, sale **«Falta edad/sexo»**.
Casos para la prueba, con el baremo del Excel: un niño de 12 años en abdominales (rango 29–39) con 28 queda BAJO, con 39 MEDIO y con 40 ALTO. Abdominales a los 5 años: Sin baremo. Lumbares a los 10 años: Sin baremo.

### 3.4 Medidas y saltos (cm, sin porcentaje: cada jugador contra sí mismo)

Se capturan la estatura, el alcance derecho y el izquierdo, el salto estático (un intento), el salto con carrera (dos) y el salto de bloqueo (dos).
Se calculan así:
- **Mejor alcance** = máx(derecho, izquierdo).
- **Alcance sobre la estatura** = mejor alcance − estatura.
- **Cm saltados** = altura que tocó (mejor intento) − mejor alcance, para cada salto.

Caso para la prueba, del manual: mide 162, alcanza 210 y en carrera toca 254. Da 48 cm de alcance sobre la estatura y 44 cm saltados.

### 3.5 Resultado del jugador (técnico y físico van SEPARADOS)

- **% técnico** = promedio de los «% bien» de las técnicas **que hizo**: saque, recepción, armado **o** levantada, ataque y defensa. Una prueba vacía no cuenta, como `AVERAGE` en el Excel.
- **% físico** = puntos de las pruebas físicas **con nivel** (ALTO 3, MEDIO 2, BAJO 1) ÷ (3 × número de pruebas con nivel). Las que salen «Sin baremo» no cuentan. Ejemplo: 1 alto, 3 medio y 1 bajo dan 10 de 15 = **67 %**. Ver D7: el manual dice «÷ 15» fijo y el Excel no.
- **Calificación**: ALTO desde el 75 %, MEDIO del 50 % al 74 % y BAJO por debajo del 50 %. Es la misma para el técnico y para el físico, y también se aplica a cada prueba técnica por separado. Los cortes los configura el club (en el Excel, `Baremo!C27:C28`).
- **Conclusión automática**: «Fortalezas» son las pruebas en ALTO y «Tiene que mejorar», las que están en BAJO, como en la hoja Ficha. Las medidas y los saltos no entran.
- **Colores**: verde es fortaleza, amarillo es bien o en progreso, rojo es tiene que mejorar. En esta batería ALTO, MEDIO y BAJO **sí son un semáforo**, así que usan los tokens del semáforo de la app, a diferencia de los niveles de la ficha global.

### 3.6 Categoría (Fedevoleibol, por año de nacimiento y temporada)

Temporada 2027, que decidiste el 30-nov:

| Categoría | U13 | U15 | U17 | U19 | U21 | Mayores |
|---|---|---|---|---|---|---|
| Nacidos en | 2015–2016 | 2013–2014 | 2011–2012 | 2009–2010 | 2007–2008 | 2006 o antes |

Quien nació en **2017 o después** queda como «**Menor de U13**», igual que en el Excel. Las tablas de 2026 y de 2028 también vienen en el Excel; la de 2029 está vacía. La **edad** son los años cumplidos a la **fecha de la prueba**, no a hoy.

### 3.7 Reglas del protocolo que la app muestra y no puede validar

- Calentamiento de 8 a 10 minutos.
- Platos cada metro.
- En ataque y defensa lanza **siempre el mismo entrenador**, en todos los trimestres.
- Antes de la primera evaluación se hace un ensayo que no se anota.
- Siempre el mismo montaje y el mismo orden de pruebas.
- Entre pruebas físicas se descansa de 3 a 5 minutos.

Cada prueba guarda su **instructivo** (texto y dibujo del montaje) para mostrarlo en cancha con un toque (§7.1).

## 4. Modelo de datos (descripción; el DDL va en la F1)

Reglas del repo para todo lo de abajo:
- Estados con `text + CHECK`, sin `CREATE TYPE`.
- FKs de negocio a `public.profiles(id)`.
- Sujeto polimórfico sin FK, validado dentro de la RPC.
- RLS activa en todas las tablas y solo SELECT a `authenticated`.
- **Escritura solo por RPC** `SECURITY DEFINER` con `SET search_path = pg_catalog, public, pg_temp`.
- `GRANT EXECUTE … TO authenticated` explícito y `REVOKE` explícito de `PUBLIC, anon`.
- Policies envueltas, `(SELECT auth.uid())` y `= ANY ((SELECT f())::uuid[])`, y `TO authenticated`.
- La migración se crea con `npm run migrations:new -- <slug>`. La aplica una sola sesión, `types.ts` se regenera una vez al final, y al cerrar cada fase se corre `npm run seguridad:invariantes`.

Prefijo de tablas: `bateria_*`.

### 4.1 Definición de la batería (configuración del club)

| Tabla | Para qué | Columnas clave |
|---|---|---|
| `bateria_definiciones` | Una batería de un club | `id`, `school_id`, `nombre` («Evaluación técnica y física»), `sport_key` (`voleibol`), `version smallint` (sube cuando cambia el protocolo), `estado CHECK IN ('borrador','activa','archivada')`, `corte_alto numeric DEFAULT 0.75`, `corte_bajo numeric DEFAULT 0.50`, `formula_fisico CHECK IN ('con_nivel','fija')` (D7), `visible_familia boolean DEFAULT true`, `created_by`/`updated_by → profiles`. Solo una `activa` por `(school_id, sport_key)`. |
| `bateria_pruebas` | Las pruebas de una batería | `id`, `bateria_id`, `clave` (`saque`, `recepcion`, `armado`, `levantada`, `ataque`, `defensa`, `abdominales`, `flexiones`, `lumbares`, `sentadillas`, `flexibilidad`, `estatura`, `alcance`, `salto_estatico`, `salto_carrera`, `salto_bloqueo`), `nombre`, `grupo CHECK IN ('tecnica','fisica','medida')`, `calculo CHECK IN (…)` (§4.2), `campos jsonb` (qué se captura: `[{clave, etiqueta, max, peso}]`), `total numeric` (20 balones; NULL en las físicas), `unidad` (`%`, `rep`, `cm`), `aplica_a text[]` (claves de posición; NULL = todos), `por_posicion jsonb` (texto por posición: «Ataca desde zona 4»), `instructivo text`, `montaje_url` (imagen), `orden`, `activo`. `UNIQUE (bateria_id, clave)`. |

**Override y plantillas:** como en la ficha global, SportMaps puede sembrar una batería plantilla con `school_id` NULL y el club la **copia** al activarla. Para Monster se siembra directamente su batería (F1), con los textos de su manual y **su permiso** (D10).

### 4.2 Tipos de cálculo (datos, no fórmulas libres)

Las fórmulas **no** se guardan como texto evaluable (nada de `eval`). Cada prueba elige uno de estos tipos y sus parámetros viven en `campos`:

| `calculo` | Resultado | Pruebas de Monster |
|---|---|---|
| `aciertos` | Σ campos ÷ `total` | Saque, armado, ataque |
| `calidad_ponderada` | Σ (campo × `peso`) ÷ `total`; lo no anotado vale 0 | Recepción (DP 1, P 0,5, E 0,5), defensa (P 1, E 0,5), levantada (6 campos: dentro 1 y cerca 0,5 por cada zona) |
| `repeticiones` | el número anotado; nivel por baremo | Abdominales, flexiones, lumbares, sentadillas |
| `mejor_intento` | máx de los intentos (admite negativos); nivel por baremo | Flexibilidad |
| `medida` | el número, o el máx si hay varios campos; con `campos.ref`, además guarda la diferencia contra esa otra prueba | Estatura; alcance (der/izq → mejor alcance, y alcance sobre la estatura = mejor alcance − estatura) |
| `diferencia` | mejor intento de esta prueba − valor de otra prueba (`campos.ref`) | Salto estático, con carrera y de bloqueo (− mejor alcance) |

Todos los cálculos viven en **una sola función SQL**, `bateria_calcular_resultado(resultado_id)`. Es interna, sin `EXECUTE` para `authenticated`, y la llaman las RPC de guardado y de cierre. El frontend previsualiza con `frontend/src/lib/bateria/calculo.ts`, la misma lógica en TS, y un test compara los dos con los casos de §3. Es el mismo patrón de la media de la ficha (`media.ts`). Agregar un tipo nuevo de cálculo exige migración y test: es a propósito.

### 4.3 Posiciones

La posición del deportista se toma de **`ficha_jugador_perfiles.position_key`**, de la ficha F1 (D3). Hay que sembrar la plantilla de voleibol, que hoy está comentada en la F1. Jeffrey cierra la revisión que tenía pendiente la pregunta 5 de la ficha.

| Clave SportMaps | Nombre en Monster (override del club) |
|---|---|
| `ARM` | Pasador |
| `PUN` | Auxiliar |
| `CEN` | Central |
| `OPU` | Opuesto |
| `LIB` | Líbero |

El resultado de cada jornada **congela** la posición con la que se evaluó (`posicion_key`), porque las pruebas cambian según la posición. Si el deportista no tiene posición, la captura la pide una vez con un chip. La RPC la guarda en el perfil de la ficha y, si `enrollments.position` está vacío, también lo llena, como ya hace la ficha.

### 4.4 Baremo (rango MEDIO por edad y sexo)

`bateria_baremos`: `id`, `bateria_id`, `prueba_clave`, `sexo CHECK IN ('M','F')`, `edad_min smallint`, `edad_max smallint`, `medio_min numeric`, `medio_max numeric` (`CHECK medio_min <= medio_max`), `fuente text NOT NULL`. Además, `UNIQUE (bateria_id, prueba_clave, sexo, edad_min)` y **sin solapes** por prueba y sexo (exclusión con `int4range`, o validación en la RPC de carga).
- Una celda vacía del Excel **no es fila**: sin fila, el nivel es «Sin baremo».
- La importación del Excel convierte cada «Edad desde» en un tramo `edad_min–edad_max` que llega hasta la fila siguiente − 1. La última fila (40+) va hasta 99.
- Se siembra con las 18 filas × 5 pruebas × 2 sexos de la hoja Baremo y su fuente, por prueba (PROESP-Br, FITNESSGRAM/CSEP, tabla del club, Haile et al. 2021, Colombia Médica 2025, Hoffmann et al. 2019).
- **¿Por qué no `ficha_jugador_baremos`?** Allí hay cuatro niveles con tres cortes estrictamente crecientes (Bajo, Medio, Bueno, Excelente), y aquí hay tres niveles con un rango MEDIO inclusivo. Forzar uno en el otro cambia el nivel en los bordes: con 39 en un rango 29–39, Monster dice MEDIO. Ver D5.

Función `bateria_nivel(bateria_id, prueba_clave, valor, edad, sexo)`: devuelve `'alto' | 'medio' | 'bajo' | 'sin_baremo' | 'falta_datos'`. Normaliza el sexo igual que `ficha_jugador_nivel_prueba` (`M/F/masculino/femenino/…`).

### 4.5 Categorías por temporada

`categorias_temporada`: `id`, `school_id`, `sport_key`, `temporada smallint`, `nombre` (`U13`…`Mayores`), `anio_desde smallint NULL`, `anio_hasta smallint NULL` (Mayores: solo `anio_hasta`), `orden`, `fuente`. Además, `UNIQUE (school_id, sport_key, temporada, nombre)` y sin años solapados en la misma temporada (el cruce del 2009 en 2026 lo rechaza la RPC de carga).
Si el año no cae en ninguna fila, se rotula «Menor de U13» (o «Fuera de categoría» si cae por encima).
Es una tabla **genérica**, no `bateria_*`, porque también la quieren MOD-3 (multicategoría) y la ficha. Se siembran las temporadas 2026, 2027 y 2028 de la Federación Colombiana de Voleibol. Los grupos de Monster son por sede y siguen igual: **la categoría se calcula por deportista**.

### 4.6 Jornadas, aspirantes y resultados

| Tabla | Para qué | Columnas clave |
|---|---|---|
| `bateria_jornadas` | Una toma de pruebas: una convocatoria o un trimestre | `id`, `school_id`, `bateria_id`, `version` (la de la batería al abrir), `tipo CHECK IN ('convocatoria','trimestre','libre')`, `nombre` («Convocatoria diciembre 2026 · Suba», «T1 2027»), `temporada smallint` (para la categoría: 2027), `fecha_inicio`, `fecha_fin`, `bot_oferta_id NULL` (si es convocatoria), `branch_id NULL` (sede), `team_ids uuid[] NULL` (grupos incluidos; NULL = todos), `estado CHECK IN ('abierta','cerrada')`, `created_by`. |
| `bateria_aspirantes` | Quien viene a una convocatoria y **todavía no es del club** | `id`, `school_id`, `jornada_id`, `nombre`, `fecha_nacimiento`, `sexo CHECK IN ('M','F')`, `telefono` (del acudiente si es menor), `posicion_key NULL`, `payment_id NULL` (pagó la convocatoria), `conversacion_id NULL` (chat del bot), `decision CHECK IN ('pendiente','admitido','no_admitido','lista_espera') DEFAULT 'pendiente'`, `categoria_asignada NULL`, `team_sugerido_id NULL`, `decidido_por → profiles NULL`, `decidido_en`, `convertido_a jsonb NULL` (`{subject_type, subject_id}` cuando se vuelve deportista). |
| `bateria_resultados` | El resultado de **un** sujeto en **una** jornada | `id`, `jornada_id`, `school_id`, `subject_type CHECK IN ('child','profile','unregistered','aspirante')`, `subject_id`, `team_id NULL` (desde qué grupo se evaluó: define qué entrenador puede escribir), congelados al guardar: `posicion_key`, `sexo`, `edad`, `categoria`, `fecha_prueba`; calculados: `pct_tecnico`, `calif_tecnico`, `pct_fisico`, `calif_fisico`, `resumen jsonb` (fortalezas y a mejorar); `observacion_general text ≤ 1000`, `estado CHECK IN ('borrador','cerrado','anulado')`, `version int` (control optimista), `evaluado_por`, `cerrado_por → profiles`, `cerrado_en`. Índice único `(jornada_id, subject_type, subject_id) WHERE estado <> 'anulado'`. |
| `bateria_mediciones` | Lo anotado en cada prueba | `resultado_id` (FK, `ON DELETE CASCADE`), `prueba_clave`, `valores jsonb` (lo capturado, tal cual: `{"z1":4,"z6":3,"z5":2,"adelante":5}`), `valor numeric` (calculado: % o número), `nivel text NULL`, `no_aplica boolean` (por la posición), `observacion text ≤ 300`, `anotado_por → profiles`, `anotado_en`. `PK (resultado_id, prueba_clave)`. |

Reglas:
- **¿Por qué aspirantes en tabla propia y no en `unregistered_athletes`?** Esa tabla alimenta la vista `school_athletes`, que es la nómina del club. Meter 100 o más aspirantes de convocatoria ensucia la nómina, los conteos de cobros y los grupos. Ver D4.
- **Admitir convierte.** `bateria_admitir_aspirante` crea en una transacción el `unregistered_athletes` (o adopta uno que ya exista con el mismo documento o teléfono), le pasa el resultado (`subject_type/subject_id`) y deja la invitación al acudiente lista, por el flujo normal de invitaciones. Nunca crea una segunda identidad si ya existe (ver la memoria `project_duplicate_athlete_identities`).
- **Cerrar congela.** Un resultado cerrado no se edita: se **reabre** (metodólogo o admin, con motivo) y se vuelve a cerrar. La familia solo ve los `cerrado`.
- Que dos entrenadores anoten al mismo deportista **pruebas distintas** a la vez es lo normal: uno hace saque y otro físicas. Por eso se guarda **por prueba** (`bateria_mediciones`), con `FOR UPDATE` sobre el resultado solo para recalcular el resumen. Si dos tocan **la misma** prueba, gana la última y queda quién anotó.
- **Progreso:** el informe compara con el último resultado **cerrado** del mismo sujeto en una jornada anterior de la misma batería, aunque haya otra versión, siempre que la prueba exista en las dos. Se calcula al leer y no se guarda.

## 5. El metodólogo

Decisión del 30-nov: Jeffrey ve y cierra las evaluaciones de **todos** los grupos. **No es admin.**

Propuesta (D2): que **no** sea un valor nuevo de `school_members.role`, sino un **permiso sobre un miembro del staff**: `school_staff.es_metodologo boolean DEFAULT false`.
- **Por qué:** Jeffrey es metodólogo **y** entrenador de U15 femenino, U15 masculino y U17 masculino. Un rol nuevo en `school_members.role` lo obligaría a escoger uno de los dos.
- **El costo de un rol nuevo:** habría que decidir, función por función, si entra en `user_staff_school_ids()`, `staff_school_ids()`, `es_staff_de_escuela`, etc. Es el mismo trabajo y el mismo riesgo que costó el `community_manager` (migración `20261202195104`).
- **Lo que gana el permiso:** cero cambios a los helpers de alcance que usan decenas de policies.
- **En pantalla** se ve como un cargo: «Metodólogo», junto a «Entrenador». Lo prende solo un admin, desde la ficha del miembro del staff.

Helper nuevo `user_metodologo_school_ids()`:
- Devuelve las escuelas donde el usuario es staff activo con `es_metodologo = true`.
- Es `SECURITY DEFINER` con `search_path` fijo. Lo usan las policies de `bateria_*`, así que lleva `GRANT EXECUTE … TO authenticated`.
- **Solo da alcance en la batería.** No se agrega a ninguna policy de otras tablas, ni de cobros, ni de permisos. El metodólogo no invita, no da permisos y no ve montos.

## 6. RLS y RPCs

### 6.1 Quién lee (solo SELECT; nadie escribe directo)

| Tabla | Lee |
|---|---|
| `bateria_definiciones`, `bateria_pruebas`, `bateria_baremos`, `categorias_temporada` | Staff del club (`user_staff_school_ids()`); las plantillas (`school_id IS NULL`), `authenticated`. La familia **no** necesita leerlas: el informe le llega armado por el BFF. |
| `bateria_jornadas` | Admin (`user_admin_school_ids()`), metodólogo (`user_metodologo_school_ids()`), entrenador de un grupo incluido. |
| `bateria_aspirantes` | Admin, metodólogo y entrenadores de la escuela. **Nunca la familia ni `anon`**: hay teléfonos de terceros. |
| `bateria_resultados`, `bateria_mediciones` | Admin y metodólogo: todo lo de su escuela. Entrenador: los sujetos de **sus** grupos (helper `SECURITY DEFINER`, el mismo de la ficha: `ficha_jugador_coach_ve`). Familia: **solo `cerrado`** y solo si `visible_familia`, con `ficha_jugador_familia_ve`. Las mediciones heredan el filtro por el resultado (helper, sin self-recursion). |

- **Nunca `user_school_ids()` para escribir** (invariante I2).
- Antes de aplicar, listar **todas** las policies de cada tabla con `pg_policies`.
- `anon` no recibe nada.

### 6.2 RPCs (todas transaccionales, con alcance validado ADENTRO y atado al `school_id`)

| RPC | Quién | Qué hace |
|---|---|---|
| `bateria_guardar_definicion(p_school_id, p_payload)` | admin | Crea o actualiza la batería y sus pruebas en una transacción. Si ya hay resultados, sube `version` y no reescribe las pruebas viejas. |
| `bateria_cargar_baremo(p_bateria_id, p_filas jsonb)` | admin | Reemplaza el baremo completo en una transacción. Valida que no haya solapes y que `medio_min ≤ medio_max`. |
| `bateria_cargar_categorias(p_school_id, p_sport, p_temporada, p_filas)` | admin | Igual, para las categorías de una temporada. |
| `bateria_abrir_jornada(p_payload)` / `bateria_cerrar_jornada(p_id)` | admin o metodólogo | Abre o cierra la jornada. Cerrarla no cierra los resultados: solo impide crear nuevos. |
| `bateria_registrar_aspirante(p_jornada_id, p_datos)` | staff con alcance en la jornada | Alta rápida en cancha. Avisa si ya existe un aspirante o deportista con el mismo teléfono y nombre (posible duplicado). |
| `bateria_guardar_medicion(p_jornada_id, p_subject_type, p_subject_id, p_prueba_clave, p_valores, p_observacion, p_team_id)` | entrenador del grupo, metodólogo o admin | Crea el resultado si no existe (`INSERT … ON CONFLICT`). Valida los campos contra `bateria_pruebas.campos` (máximos, suma ≤ total, prueba aplicable a la posición) y guarda la medición. Recalcula **en la misma transacción** el valor, el nivel y el resumen con `bateria_calcular_resultado`. Si el resultado está cerrado, falla con `resultado_cerrado`. |
| `bateria_guardar_lote(p_jornada_id, p_prueba_clave, p_filas jsonb)` | igual | Una prueba para todo un grupo, en **una** transacción: si una fila falla, no se escribe ninguna (regla multi-fila). Es la que usa la pantalla de cancha cuando se sincroniza la cola sin señal. |
| `bateria_cerrar_resultado(p_resultado_id, p_version)` | entrenador del grupo (R6), metodólogo o admin |
| `bateria_reabrir_resultado(p_resultado_id, p_motivo)` | metodólogo o admin | `FOR UPDATE`; compara `version` (si no coincide, `version_conflict`) y congela. |
| `bateria_decidir_aspirante(p_aspirante_id, p_decision, p_categoria, p_team_id)` | metodólogo o admin | Registra la decisión. |
| `bateria_admitir_aspirante(p_aspirante_id)` | admin o metodólogo (D9) | §4.6: conversión idempotente y adopción de la identidad que ya exista. |
| `bateria_puede_ver(p_subject_type, p_subject_id, p_school_id)` | el BFF | Devuelve el nivel de acceso (`admin`, `metodologo`, `coach`, `familia`, `ninguno`) antes de leer con `service_role`. |

**Flag:** `school_settings.bateria_enabled boolean DEFAULT false`, expuesto por `v_school_entitlements` → `useEntitlements().bateriaEnabled`. Se enciende primero para Monster. ¿Va incluido en todos los planes? Eso es D11.

## 7. Pantallas (V2, celular primero)

### 7.1 Cancha: anotar (entrenador y metodólogo)

Entrada: menú del entrenador → «Pruebas» (`coach/v2`), y una tarjeta en `BandaPendientes` mientras haya una jornada abierta: «Convocatoria Suba · 23 de 41 con saque».

1. **Elegir la jornada y la prueba**, no al deportista. En cancha se hace una prueba a todo el grupo, igual que en el Excel, que tiene una hoja por prueba.
2. **Lista del grupo**, una fila por deportista: foto o iniciales, nombre, posición (chip si falta) y los campos de la prueba como **contadores grandes con − y +** («Zona 1: 4/5»), pensados para un pulgar con el celular en una mano. Los campos que no aplican según la posición salen en gris con «No hace esta prueba».
3. **Resultado al instante** al lado: «70 % · MEDIO», o el nivel para las físicas, con la previsualización de `calculo.ts`.
4. **Observación** por fila, de un toque: «lesión», «repitió», «apoyó rodillas».
5. **Instructivo** con un toque en «¿Cómo es?»: el texto del manual y el dibujo del montaje.
6. **Sin señal:** guarda en una cola local con el patrón de `colaAsistencia.ts` y sincroniza con `bateria_guardar_lote` al volver la señal. El indicador dice «3 sin enviar».
7. **«+ Aspirante»** en las jornadas de convocatoria: nombre, fecha de nacimiento, sexo, teléfono y posición. Cinco campos y listo.

### 7.2 Revisión y cierre (metodólogo y admin)

Ruta «Pruebas → Jornada → Resumen». Es la tabla de la hoja Resumen del Excel: deportista, posición, categoría, el % de cada técnica, técnico, físico y saltos, con semáforo.
- Filtros: grupo, sede, categoría, «faltan pruebas» y «sin cerrar».
- Desde ahí se toca un deportista para ver y corregir su detalle, y se cierra uno por uno o con «Cerrar todos los completos».
- En las convocatorias hay una columna **Decisión**: admitido, no admitido o lista de espera, con categoría y grupo sugeridos. También hay un botón «Admitir los seleccionados», que deja las invitaciones listas para enviar.
- **Exportar Excel** del resumen, con las mismas columnas, para que Jeffrey siga trabajando en su hoja si quiere.

### 7.3 Informe del deportista en la app

Un solo componente, `BateriaInforme.tsx`, con el contenido de la hoja Ficha del Excel:
- Categoría, posición y edad.
- Técnico y físico, con su % y su calificación.
- Tabla de las técnicas (% bien, % mal y calificación).
- Físicas (resultado y nivel).
- Medidas y saltos.
- Conclusión (fortalezas y a mejorar).
- Observación del metodólogo.
- **Progreso frente a la jornada anterior**, con flechas por prueba. Es lo que el manual llama «lo más importante».

Dónde aparece:
- **Familia:** en la ficha del hijo (`parent/v2/hijos`), «Pruebas · T1 2027», con «Descargar PDF».
- **Deportista:** en «Progreso» (`AthleteProgressV2`).
- **Staff:** desde la revisión.
- **Estado vacío honesto:** «Todavía no hay resultados cerrados».

## 8. Informe en PDF

### 8.1 Individual (1 página, carta)

Lo genera el BFF con `pdfkit`, en `GET /api/v1/bateria/resultados/:id/pdf`. Contenido:
- Banda con los colores y el escudo de Monster.
- Nombre, categoría, posición, edad y fecha.
- Dos cajas grandes: **TÉCNICO 68 % · MEDIO** y **FÍSICO 73 % · MEDIO**.
- Las técnicas en barras horizontales con su semáforo.
- Las físicas con su nivel, o «Sin baremo · se mide su progreso».
- Medidas y saltos con la flecha frente a la jornada anterior.
- Fortalezas y aspectos a mejorar, la observación del metodólogo, y el nombre de quien cerró y la fecha. El Excel trae la línea «Firma entrenador»; aquí va el nombre impreso, como en la ficha (D13 de la ficha).
- Pie: «Generado con SportMaps».
- Nunca lleva documento, teléfono, salud ni pagos (**lista blanca** de campos, con su test).

### 8.2 Resumen del grupo o la jornada

Lo mismo que la tabla de §7.2, en un PDF horizontal para Jeffrey, con un tope de 60 deportistas por PDF. Se arma con **una** lectura por tabla, no una por deportista (nada de N+1). Va sin cron: se genera al pedirlo.

### 8.3 La batería en la ficha técnica global

Cuando la ficha F2 exista, su bloque «Pruebas físicas» lee el último resultado cerrado de la batería en lugar de `performance_entries`, y muestra el nivel de la batería. El trabajo de integración va en esa fase de la ficha, no aquí. Aquí solo se deja `bateria_puede_ver` y el armador `bateria.service.ts`, para que la ficha los reutilice.

### 8.4 Cómo le llega el informe a cada quien (2026-12-17)

- **Familia y deportista con cuenta:** al pasar un resultado a `cerrado`, un disparador (`trg_bateria_avisar_cierre`, migración `20261217154018`) les deja **una** notificación (campana + push) con enlace a `/children` o `/stats`. Una sola vez por resultado (`aviso_familia_en`): reabrir y volver a cerrar no repite. Sin aviso si la batería no es `visible_familia` o si la ficha de ese deportista está apagada para la familia.
- **Aspirante sin cuenta:** `POST /api/v1/bateria/aspirantes/:id/whatsapp` (admin o metodólogo; solo resultados cerrados y batería visible para la familia). El PDF se sube a Meta y viaja como archivo, nunca como enlace público. Vías, en orden: **ventana** (escribió al canal en las últimas 24 h → documento), **plantilla** (`informe_pruebas_listo`, UTILITY con encabezado DOCUMENTO, aprobada en la WABA de la escuela y con consentimiento vigente) y **manual** (nada de lo anterior: no se envía; la pantalla deja el PDF y el chat `wa.me` para mandarlo desde el WhatsApp de la persona del club, y «Ya lo envié» deja constancia).
- **El aspirante lo pide (2026-12-29):** si escribe **«informe»** al WhatsApp de la escuela, el bot le responde con su PDF en el mismo turno (`bateria-informe-por-pedido.service`). Su mensaje abre la ventana de 24 h, así que no hace falta plantilla ni consentimiento: la escuela solo anuncia la palabra. Se reconoce por el **número que escribe** (celular del aspirante o el de su inscripción por el bot, en esa escuela); mismas reglas de contenido (cerrado + batería visible). Hasta 3 informes por pedido (hermanos) y 6 al día por número. Con el resultado en borrador responde «todavía no está listo». Sale aunque la escuela haya escrito hace poco en el chat (no aplica el silencio ni el modo discreto); **no** sale con el bot apagado, la conversación tomada o el bot en modo asistido. Queda en `bateria_envios` con `via='ventana'`, `enviado_por` nulo y `detalle='pedido por WhatsApp'`.
- **Asistencia en el informe (2026-12-29, pedido del usuario):** el PDF individual trae una línea «Asistencia a la jornada: Asistió / No asistió» cuando el personal la marcó (`bateria_asistencias`; sin marca no sale la línea). La tabla sigue sin lectura para la familia por RLS: el dato llega solo dentro del PDF del resultado cerrado, que arma el BFF. Para un admitido vale la asistencia que se marcó cuando era aspirante.
- **Asistencia por día a las jornadas (2026-12-29, migración `20261229122337`):** una convocatoria son varias sesiones. `bateria_sesiones` guarda los días en que hubo jornada y `bateria_asistencias_dia` la marca de cada persona por día; las dos se escriben solo por la RPC `bateria_guardar_asistencia_dias` (cualquier personal de la escuela con alcance de captura; **no depende del grupo** que tenga habilitado el entrenador ni de que la jornada siga abierta; «reemplazar lo cargado» solo admin o metodólogo). El PDF trae «Asistencia a las jornadas: X de Y (Z %)» con una pastilla por día; sesión sin marca = no asistió; sin sesiones cargadas cae a la línea simple de arriba. La línea «Presentó pruebas el…» se quitó: salía de `bateria_mediciones.fecha`, que es el día en que se digitó, no el de la jornada.
- **«No aplicaba» (2026-12-29, migración `20261229175313`):** `bateria_asistencias_dia.no_aplica` marca que una sesión no era para esa persona (Monster: el 11-dic llovió y solo hubo jornada para U9-11). No cuenta ni como asistencia ni como falta: el informe la saca del «X de Y». Va por persona y día, no por categoría, porque los grupos de los entrenadores no coinciden con las categorías registradas. En la planilla es una celda «N/A». Además, quien no tiene **ninguna** marca en la jornada (no estaba en la planilla) no lleva línea de asistencia por día: no se le inventan faltas.
- **Subir la planilla (Excel):** Pruebas › jornada › Asistencia › «Subir planilla (Excel)» (`SubirAsistenciaExcel`, `lib/bateria/importarAsistencia`). Lee las hojas con una columna NOMBRE y columnas por día (número 1–31 o fecha), empareja por nombre contra los evaluados de la jornada (exacta, parecida, dos posibles, sin coincidencia) y pide revisar lo dudoso antes de guardar. Quien no está en la jornada no se carga.
- **Porcentaje parcial:** si TÉCNICO o FÍSICO salen de una parte de las pruebas, la caja lo dice («Con 1 de 5 pruebas»). La fórmula `con_nivel` promedia solo lo medido: una sola prueba en ALTO da 100 %.
- **Registro:** `bateria_envios` (vía, estado, id de Meta; **sin teléfono**). La escribe solo el BFF; la leen el admin y el metodólogo. Un segundo envío exige `reenviar: true`.

## 9. Importar el Excel de Jeffrey

Es la pieza que hace que las convocatorias que ya pasaron no se pierdan, y que se pueda seguir con el Excel si la app no llega a tiempo a una jornada.

- **Entrada:** el archivo `Evaluacion_Monsters_un_trimestre.xlsx` lleno, con su estructura fija: la misma fila por jugador en todas las hojas, Deportistas `B6:G35`, una hoja por prueba con las columnas de §3.
- **El admin o el metodólogo** lo suben en «Pruebas → Jornada → Importar Excel». El BFF lee **solo las celdas de captura** (las crema), no las calculadas, y recalcula todo con la función SQL. Si su cálculo no da lo mismo que el Excel, se nota en la prueba de cruce.
- **Emparejar a cada jugador:** se busca por nombre normalizado (sin tildes ni mayúsculas) + fecha de nacimiento, entre los deportistas de la escuela y los aspirantes de la jornada. La pantalla muestra la propuesta: «Laura P. → Laura Pérez (U15 fem) ✓», «Sin coincidencia → crear aspirante» o «Dos posibles → elegir». **Nada se escribe hasta confirmar.**
- Se escribe con `bateria_guardar_lote` por prueba, en una sola transacción por importación. Si algo falla, no queda nada a medias.
- Se acepta la versión del Excel con la temporada en `H3`. Una plantilla distinta, como `Evaluacion_Tecnica_Fisica_Monsters.xlsx`, la versión vieja, se rechaza con un mensaje claro.
- El archivo no se guarda: se procesa y se descarta, porque trae datos de menores.

## 9b. Subir archivos y analizarlos con IA (el plus, como en la pizarra)

Pedido del 2026-12-03: que **los clubes suban sus archivos** y que nosotros los leamos y analicemos con IA, igual que la pizarra analiza jugadas. Sirve para tres cosas distintas. Las tres siguen la regla de la casa: **primero sin IA**, y la IA solo propone. Nada entra a la base sin que una persona lo confirme.

### 9b.1 Configurar una batería desde los documentos del club

**Quién:** el admin o el metodólogo de cualquier club, en «Pruebas → Nueva batería → Desde mis documentos».
**Qué sube:** su manual (PDF o Word), su planilla (Excel), su baremo, o una foto de la hoja en papel. Hasta 5 archivos y 20 MB.
**Qué pasa:**
1. **Sin IA primero.** Si el archivo es una plantilla conocida (el Excel de Monster, el formato exportado por SportMaps), se lee con el parser determinístico de §9. No se gasta nada.
2. **Si no se reconoce**, la IA lee los documentos y devuelve una **propuesta estructurada**, validada contra un esquema (como `tacticalAiShapes`):
   - pruebas, con su tipo de cálculo de §4.2;
   - campos, máximos y total;
   - qué posiciones hacen cada prueba;
   - baremo por edad y sexo, con la fuente que cite el documento;
   - categorías y cortes de calificación;
   - **las dudas e inconsistencias que encontró**, como las de §12. Es lo mismo que hicimos a mano con Monster: queda como producto.
3. **Pantalla de revisión:** la propuesta se ve como la batería terminada, con cada valor marcado «leído del documento», «propuesto por la IA» o «dudoso». La persona corrige y confirma, y se guarda con `bateria_guardar_definicion` + `bateria_cargar_baremo`.
4. Si la IA propone un tipo de cálculo que no existe en §4.2, no se inventa. Queda como «Prueba sin cálculo automático: se anota el número», y se reporta internamente para decidir si se agrega el tipo.

### 9b.2 Leer resultados desde planillas o fotos

Para los clubes que siguen anotando en papel o en su propio Excel. Se sube la planilla o la foto de la hoja de cancha, y la IA extrae una tabla de deportista × prueba × valores. Después sigue **el mismo flujo del importador** (§9): emparejar a cada jugador, revisar y confirmar antes de escribir. Los valores que la IA leyó con baja confianza (letra dudosa en la foto) salen resaltados.

### 9b.3 Análisis con IA de los resultados

**Quién:** los entrenadores, cada uno de sus grupos; el metodólogo y el admin, de toda la escuela. En el informe del deportista y en el resumen de la jornada hay un botón **«Analizar con IA»**.
**Qué devuelve:**
- **Por grupo:** fortalezas y debilidades comunes («el 70 % del grupo está en BAJO en recepción»), quién progresó más y quién retrocedió frente al trimestre anterior, comparación con las referencias del baremo, y **propuestas de trabajo** para el siguiente trimestre. Si hay ejercicios en la biblioteca de la escuela o en la pizarra que trabajen eso, los enlaza.
- **Por deportista:** un borrador del párrafo de «Observación» del informe, que el entrenador edita antes de cerrar. Nunca se publica solo.

**Reglas de la IA**, las mismas de la pizarra (`bff/src/routes/school/tactical-ai.ts`):
- **A la IA nunca le llegan nombres, documentos ni teléfonos.** Le llegan edad, sexo, posición, categoría y valores, con ids temporales que el BFF traduce de vuelta (como `anonymizePlay`).
- La respuesta se valida contra un esquema antes de mostrarla.
- **Cupo por entrenador medido en costo real**, con techo por escuela: la misma tabla y el mismo servicio de la pizarra (migración `20261014155445`, `tactical-ai.service.ts`). Si se agota, «Quiero más» abre el WhatsApp comercial.
- **Modelo:** Haiku para leer planillas y redactar observaciones; Sonnet solo para el análisis de grupo y para configurar una batería desde documentos largos. Se mide el costo real en la F6 antes de fijarlo.
- **Caché por contenido:** el mismo grupo con los mismos resultados no se analiza dos veces.
- Rate limit por usuario.

### 9b.4 Dónde quedan los archivos

**Bucket privado `bateria-documentos`**, por escuela, con RLS de lectura para el staff de esa escuela y para nadie más. Así se pueden volver a analizar si cambia el modelo o si hace falta revisar algo con el club. Se guardan:
- **Manuales y baremos:** mientras la batería esté activa.
- **Planillas y fotos con resultados:** **90 días**, y después se borran. Traen datos de menores, y los resultados ya quedaron en la base.

Esto reemplaza la regla de §9 («no se guarda»), solo para lo que se sube por esta vía. D13 queda abierta.

## 10. Fases (full-stack de corrido en `develop`; revisión entre fases)

**Antes de la F1, y solo como consultas puntuales a `pg_proc`, `pg_policies` e `information_schema`, filtradas por nombre:**
1. ¿Está viva la ficha F1? Mirar si existen `ficha_jugador_perfiles` y `ficha_jugador_coach_ve`. Si no está viva, se aplica primero en el mismo turno de DDL. Ya trae sus pruebas F01–F12.
2. ¿Cuántos grupos y deportistas activos tiene Monster, cuántos tienen fecha de nacimiento y sexo, y cuántos `school_staff` hay?
3. ¿Qué `school_staff.id` es Jeffrey?

**Respuestas (consulta de solo lectura, 2026-12-03):**
1. La ficha F1 **no** está en la base (ni la MOD-37). Se aplica primero, en el mismo turno de DDL. En la base están las condiciones que necesita: el CHECK de `performance_entries` hoy tiene `manual/competition/evaluation/session` y los valores vivos son `competition/manual/session`, así que ampliarlo no rompe nada; `profiles.gender` existe; `sport_metric_definitions` tiene su UNIQUE.
2. Monster tiene 22 grupos, 205 inscripciones activas, 87 niños (81 con fecha de nacimiento) y 59 deportistas sin cuenta (35 con fecha). **Ninguno tiene el sexo cargado, y ninguna inscripción tiene posición.** Por eso la F1 trae `bateria_completar_datos`: la lista de cancha pide sexo y posición en la misma fila y los escribe de vuelta solo donde faltan (`children.gender`, `unregistered_athletes.gender`, el perfil de la ficha y `enrollments.position`).
3. Jeffrey es `school_staff` `a505a8ce-…`, activo, con `coach_auth_id`.

La respuesta a la pregunta 2 dice cuántos informes saldrían con «Falta edad/sexo». Si son muchos, la captura de la F2 pide esos datos en la misma lista.

| Fase | Qué | Criterio de salida | Pruebas |
|---|---|---|---|
| **F0** | Este spec, con lo resuelto en §12 | Decisiones de §11 cerradas | — |
| **F1 · Modelo** | Una migración: flag, `es_metodologo` + helper, `categorias_temporada`, `bateria_*` (definición, pruebas, baremos, jornadas, aspirantes, resultados, mediciones), RLS, la función de cálculo, la de nivel y las RPCs de §6.2. Siembra: batería de Monster (16 pruebas con su instructivo), baremo, temporadas 2026–2028, plantilla de voleibol de la ficha con el override de Monster, y `es_metodologo` de Jeffrey | La aplica una sola sesión; `seguridad:invariantes` sin críticas; `pg_policies` listado; `types.ts` regenerado una vez | **Cálculo:** todos los ejemplos de §3 dan exacto (saque 70 %, recepción 60 %, levantada 57,5 %, físico 67 %, saltos 48/44, bordes del baremo 28/39/40, Sin baremo, Falta edad/sexo, Menor de U13). **RLS con sesiones simuladas** en una transacción abortada: un entrenador del grupo A no lee ni escribe a uno del B; el metodólogo lee y escribe en todos los grupos de **su** escuela y en ninguna otra; el metodólogo **no** gana nada en cobros ni en `school_members`; la familia solo lee resultados cerrados de su hijo, y nunca `bateria_aspirantes`; `anon` ve 0 filas; con el flag apagado, error. **Concurrencia:** dos entrenadores guardan pruebas distintas del mismo deportista a la vez y quedan las dos; un lote con una fila mala no escribe nada; cerrar con una `version` vieja da `version_conflict`; guardar sobre un cerrado da `resultado_cerrado`; dos `admitir` del mismo aspirante dejan una identidad. |
| **F2 · Cancha + importador** | Pantalla de §7.1 con cola sin señal, alta de aspirante, instructivo; importador de §9; abrir jornada (admin o metodólogo) | Un entrenador anota saque a 20 deportistas en menos de 5 minutos desde el celular. El Excel real de una convocatoria importa con 0 diferencias frente a sus columnas calculadas | Unitarias de `calculo.ts` = SQL. Importador: emparejamiento, duplicados, archivo de la versión vieja rechazado, nada escrito hasta confirmar. Playwright: entrenador sin señal → reconecta → queda guardado una sola vez |
| **F3 · Revisión, cierre y familia** | Resumen de §7.2, cierre y reapertura, decisión y admisión de aspirantes, exportar Excel, `BateriaInforme.tsx` para la familia y el deportista con el progreso | Jeffrey cierra una jornada completa. Una familia de Monster ve el informe de su hijo y no el de otro | Playwright: metodólogo cierra → familia ve; familia de otro deportista no ve; la admisión crea la invitación sin duplicar la identidad |
| **F4 · PDF** | Individual (§8.1) y resumen (§8.2) | Jeffrey aprueba el PDF de muestra frente a su hoja Ficha | Snapshot visual con datos de ejemplo (fixture, nunca datos reales), contraste de la marca negro y amarillo, acentos y ñ, lista blanca de campos |
| **F5 · Configurable para otros clubes** | Pantalla del admin para armar una batería: pruebas, tipo de cálculo, campos y posiciones; cargar el baremo pegándolo desde el Excel; plantillas SportMaps (voleibol de Monster, adaptada sin sus textos; y una genérica de físicas para cualquier deporte) | Un segundo club arma su batería sin migración | Las de la F1 para las RPCs de configuración |
| **F6 · IA (el plus)** | §9b: bucket privado, configurar desde documentos, leer planillas y fotos, «Analizar con IA» por grupo y por deportista, cupo por entrenador compartido con la pizarra | Con los documentos de Monster, la IA propone su batería y encuentra al menos las dudas R1–R3 de §12. Un análisis de grupo cuesta lo medido y no expone nombres | Esquema de salida (respuestas inválidas → error claro); payload a la IA **sin nombres, documentos ni teléfonos** (test); cupo agotado → 402; caché; foto de planilla con letra dudosa → resaltada y nada escrito sin confirmar; bucket: otra escuela y la familia no leen (403) |

**Orden de despliegue de cada fase:** migración → BFF → frontend, detrás de `bateria_enabled`. **Piloto:** Monster, primero en la sede Suba (es la que tiene más convocatorias y más fechas).

**Calendario:** las convocatorias terminan el 13-dic y el primer trimestre de 2027 arranca con las clases, en febrero. Por eso lo que importa para diciembre es la **F1 + el importador**: que lo anotado en el Excel quede en la app y salgan los informes, con la F3 o la F4 para entregarlos. La pantalla de cancha (F2) llega con holgura para el T1 2027. Si se aprueba el spec esta semana, las F1–F2 caben antes del 13-dic, pero sin promesa: depende de la revisión entre fases.

## 11. Decisiones (con recomendación)

- **D1. Módulo propio y genérico.** Tablas `bateria_*`, no `school_metric_definitions` ni la ficha. La batería de Monster es la primera configuración. **Recomendación: sí**, por lo explicado en §1.
- **D2. Metodólogo como permiso (`school_staff.es_metodologo`), no como valor de `school_members.role`.** En pantalla se ve como un cargo. **Recomendación: permiso** (§5). Así Jeffrey sigue siendo entrenador de sus grupos y no se toca ningún helper de alcance.
- **D3. Posición desde la ficha F1** (`ficha_jugador_perfiles`), con la plantilla de voleibol sembrada y los nombres de Monster como override. La posición queda congelada en cada resultado. **Recomendación: sí.** Exige que la ficha F1 esté viva (§10).
- **D4. Aspirantes en tabla propia**, que se convierten a deportista al admitirlos. **Recomendación: sí**, para no ensuciar la nómina.
- **D5. Baremo propio, de tres niveles con rango MEDIO inclusivo**, y no `ficha_jugador_baremos`. **Recomendación: sí**: respeta la regla de Jeffrey en los bordes. La ficha muestra el nivel de la batería cuando lo hay (§8.3).
- **D6. Categoría por temporada, configurable por club** (`categorias_temporada`), con «Menor de U13» por debajo. **Recomendación: sí**; ya decidiste usar la temporada 2027.
- **D7. % físico: el del Excel** (÷ pruebas con nivel), no el del manual (÷ 15). Resuelto en §12 (R1); queda configurable por batería (`formula_fisico`).
- **D8. La familia ve solo los resultados cerrados**, con las palabras ALTO, MEDIO y BAJO y el semáforo, también en las categorías infantiles. **Recomendación: sí, como decidiste.** Lo que se puede afinar es que en los menores de 10 se muestre el progreso arriba y la calificación debajo, sin ocultarla.
- **D9. Quién admite a un aspirante.** Decide el metodólogo; la invitación la puede enviar el metodólogo o el admin. Admitir no otorga permisos (crea un deportista y una invitación de familia), así que no choca con la regla «lo que otorga permisos no se delega». **Recomendación: metodólogo o admin.**
- **D10. Textos y dibujos del manual dentro de la app.** Son de Monster, se usan solo en su batería y no se vuelven plantilla SportMaps sin su permiso. **Recomendación: sí**; se les pide el permiso en el mensaje de «así quedó» de §12.
- **D11. Plan.** **Recomendación: incluido en todos los planes**, como la ficha. Es parte del mismo bloque deportivo de paridad.
- **D13. Guardar los archivos subidos** en un bucket privado (manuales mientras la batería esté activa; planillas y fotos con resultados, 90 días). **Recomendación: sí**, para poder volver a analizarlos (§9b.4). La alternativa es procesar y descartar, como el importador de §9, a costa de no poder volver a leerlos.
- **D14. IA con cupo compartido con la pizarra** (por entrenador, costo real, techo por escuela), sin precio fijo todavía. **Recomendación: sí**: es la decisión del 2026-10-14 para la IA del entrenador.
- **D12. Un resultado por sujeto y jornada**, aunque haga las pruebas en días distintos (convocatoria del 4 y del 11-dic). **Recomendación: sí**: la fecha va por medición, y la edad se calcula con la primera.

## 12. Lo que resolvimos con referencias publicadas (Monster lo revisa después)

Decisión del 2026-12-03: no frenamos la construcción esperando respuestas. Cada punto dudoso de los documentos de Monster se resuelve con una **referencia publicada** o con lo que hace el Excel. Todo queda **configurable por club**: Monster lo revisa sobre la app funcionando y cambia lo que no le sirva, sin migración. En la pantalla de la batería, cada ajuste lleva la marca «Ajustado por SportMaps · fuente», para que Jeffrey vea qué se cambió y por qué.

| # | Punto dudoso | Qué hacemos | Referencia |
|---|---|---|---|
| R1 | % físico: el manual divide entre 15 y el Excel solo entre las pruebas con baremo | **El del Excel** (÷ pruebas con nivel). Con el ÷ 15, un niño de 10 años queda castigado por pruebas que a su edad no tienen baremo (lumbares). `formula_fisico = 'con_nivel'`, cambiable por batería | Excel vigente, hoja Físicas, columna S |
| R2 | Sentadillas desde los 17 años: el rango MEDIO cae a 37–41, cuando de 14 a 16 es 38–72 (H) y 35–76 (M). Un juvenil de 17 con 45 reps sale ALTO y con 42 también, mientras uno de 16 con 45 sale MEDIO | Para **17 a 29 años** se usa el rango intercuartil (P25–P75) de la referencia poblacional más citada de la prueba de 1 minuto: **H 41–57, M 39–55**. Desde los 30 años se mantiene la tabla del club hasta cargar la tabla completa del artículo (F1) | Strassmann et al., 2013, *Int J Public Health* 58(6):949–953, n = 6.926, edad 20–24: mediana H 50 (P25–P75 41–57), M 47 (39–55) |
| R3 | Flexiones de 5 a 14 años: los rangos del Excel son la **zona saludable de FITNESSGRAM** (ej.: 13 años, H 12–25 y M 7–15), pero FITNESSGRAM marca el ritmo (1 cada 3 s) y Monster hace 1 minuto libre | Se muestra el **nivel con la etiqueta «orientativo»** y cuenta en el % físico. Al ritmo libre se hacen más repeticiones, así que el nivel tiende a subir: el informe privilegia el **progreso** del jugador, que no depende del protocolo de la referencia | FITNESSGRAM Healthy Fitness Zone, push-up 90° (Cooper Institute) |
| R4 | Nacidos en 2017 o después: el Excel dice «Menor de U13» | Categoría **«Minivoleibol»** para los menores de U13, el nombre que usa la FIVB para la iniciación (10–12 años y menos). El club la puede renombrar («Semillero», «Iniciación») | Manual de minivoleibol de la FIVB; Fedevoleibol para U13 en adelante |
| R5 | Posición de los aspirantes | Se **precarga con lo que la familia respondió al bot** en la convocatoria guiada (ya pregunta la posición), y el entrenador la corrige en cancha con un toque. Si no hay respuesta, el entrenador la elige antes de la primera prueba que depende de la posición | Conversación guiada de `bot_ofertas` (v2, 2026-11-25) |
| R6 | ¿Quién cierra los resultados? | **Todos los entrenadores** cierran los de **sus grupos**, el metodólogo cierra y **reabre** los de toda la escuela, y el admin igual. Así no se forma un cuello de botella en una sola persona | Pedido del usuario (2026-12-03): «debe ser para todos los entrenadores» |
| R7 | Bordes del baremo: ¿el valor igual al máximo es MEDIO o ALTO? | **MEDIO** (extremos incluidos), como la fórmula del Excel (`>` máx = ALTO) | Excel vigente |
| R8 | Cortes de la calificación: 75 % y 50 % | Se mantienen y se pueden cambiar por batería | Excel vigente (`Baremo!C27:C28`) |

**Lo que va en el mensaje a Monster** no son preguntas, sino una lista de «así quedó y por qué; si algo no les sirve, se cambia en Ajustes de la batería». Lo arma la F3, cuando ya puedan verlo en la app.

## 13. Riesgos

| Riesgo | Mitigación |
|---|---|
| **Los entrenadores no anotan en la app en cancha:** frío, una mano, poca señal | Captura por prueba y no por deportista, contadores grandes, cola sin señal, y el **importador** como respaldo permanente: el Excel sigue siendo una entrada válida. |
| **El cálculo de la app no coincide con el Excel**, y Monster deja de confiar | Los ejemplos de §3 son pruebas de la F1; el importador compara contra las columnas calculadas del Excel real y muestra las diferencias. |
| **Falta la fecha de nacimiento o el sexo** de muchos deportistas | Verificación previa (§10.2); la captura los pide en la misma lista; «Falta edad/sexo» es visible, nunca un 0. |
| **Duplicar identidades al admitir aspirantes** | Adopción por documento o teléfono, RPC idempotente y prueba de concurrencia. |
| **Teléfonos de aspirantes (terceros, menores) a la vista** | `bateria_aspirantes` solo la lee el staff; nunca la familia ni `anon`; no sale en el PDF. |
| **Ficha F1 sin aplicar** | Se aplica primero, en el mismo turno de DDL, con sus pruebas F01–F12. |
| **Disk IO** (una sola base para todos los ambientes) | Sin cron, sin vistas materializadas; lecturas al abrir con `.in()` en tandas; PDF de grupo con una lectura por tabla. |
| **El metodólogo gana alcance de más** | Su helper solo aparece en policies `bateria_*`; hay una prueba RLS que afirma que no gana nada fuera de esas tablas. |
| **El protocolo cambia a mitad de temporada** | `version` en la batería y en la jornada; el progreso solo compara pruebas que existen en las dos. |
