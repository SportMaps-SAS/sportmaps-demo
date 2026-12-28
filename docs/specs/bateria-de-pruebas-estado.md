# Batería de pruebas: estado de la construcción

Documento vivo para retomar el trabajo si la sesión se corta. Spec: `docs/specs/bateria-de-pruebas.md`.
Última actualización: 2026-12-04.

## Dónde está todo

- **Worktree:** `C:/tmp/wt-bateria`, rama `bateria-f1` (sale de `origin/develop` 0c59ef2e). **No está subida a develop.** Se sube junto con la F2, para agrupar despliegues de Vercel.
- **Worktrees de los agentes de la F2–F4:** `C:/tmp/wt-bat-<pieza>`, ramas `bat-<pieza>`, todas desde `bateria-f1`. Se integran en `bateria-f1`.
- **Ensayo SQL** en el gemelo local: `scratchpad/bat/run.sh` de la sesión 74877040, con `pre.sql`, la migración y `tests.sql`, que se revierte. Si el scratchpad se perdió, el armazón se rehace con `tests.sql` como guía: 195 casos.

## Hecho

| Qué | Estado |
|---|---|
| Spec aprobado (D1–D14, R1–R8 con referencias publicadas) | ✅ `docs/specs/bateria-de-pruebas.md` |
| F1 · migración `20261203154948_bateria_f1_modelo.sql` | ✅ commit `51b3135b` · ensayada 195/195 · **APLICADA** 2026-12-03 |
| Ficha técnica F1 `20261126162436` (dependencia) | ✅ **APLICADA** 2026-12-03 (antes no estaba en la base) |
| `types.ts` regenerado una vez | ✅ commit `13af8d7e` (pasó `tsc` en el hook) |
| Verificación viva | ✅ 8 tablas con RLS, solo SELECT a authenticated, `anon` sin grants. Monster: 16 pruebas, 164 baremos, 14 categorías, 3 jornadas de convocatoria, Jeffrey metodólogo, flag encendido |
| `invariantes_seguridad()` | ✅ 0 CRÍTICAS. Los I7 sobre `bateria_*`/`ficha_jugador_*` son falsos positivos: validan con `_bateria_alcance`/`_ficha_jugador_alcance`, y la heurística busca `auth.uid()` en el cuerpo |

## En curso: F2–F4 con agentes

| Pieza | Worktree / rama | Archivos (dueño único) | Estado |
|---|---|---|---|
| Contrato compartido | `bateria-f1` (hilo principal) | `frontend/src/lib/bateria/types.ts`, `api.ts`, `calculo.ts`, `useBateriaHabilitada.ts` | ✅ escrito (sin commit) |
| Núcleo: cálculo (= SQL) y cola sin señal | `wt-bat-nucleo` | `lib/bateria/calculo.ts`, `colaBateria.ts` + tests | — |
| Pantalla de cancha (F2) | `wt-bat-cancha` | `components/bateria/cancha/*` | — |
| Importador del Excel (F2) | `wt-bat-import` | `lib/bateria/importarExcel.ts`, `components/bateria/importar/*` | — |
| Revisión, cierre, aspirantes, informe de la familia (F3) | `wt-bat-revision` | `components/bateria/revision/*`, `components/bateria/informe/*` | — |
| PDF individual y de grupo (F4) | `wt-bat-pdf` | `bff/src/routes/bateria*.ts`, `bff/src/services/bateria*.ts`, `bff/src/utils/bateriaPdf*.ts` | — |
| Rutas, menú e integración | hilo principal | `App.tsx` (rutas `/pruebas`, `/pruebas/:jornadaId/:pruebaClave`, `/resumen`, `/importar`), `AppSidebar.tsx` (grupo «Rendimiento › Pruebas»), `CoachMorePage.tsx` + `coachMasModel.ts` («Más › Pruebas técnicas y físicas») | ✅ escrito (sin commit); falta compilar con las piezas de los agentes |

## Pendiente (lo que falta después de esta sesión, en orden)

1. Integrar las ramas de los agentes en `bateria-f1`, correr `tsc`, vitest y el build, y subir a develop con un solo push.
2. QA real en el celular con un entrenador de Monster: cancha sin señal, cerrar y ver como familia. Exige un dispositivo; queda como lista de chequeo.
3. Migración F2b `20261204114102_invariantes_i7_gates_bateria_ficha.sql` (**escrita y ensayada en el gemelo: 0 falsos positivos de bateria/ficha; SIN aplicar, pide OK**). Se construyó sobre la definición VIVA de `invariantes_seguridad()`, que difería del repo en un escape.
4. Mensaje a Monster «así quedó y por qué» (R1–R8), cuando puedan verlo en la app.
5. F5 (configurable por otros clubes) y F6 (IA: configurar desde documentos, leer planillas y fotos, análisis por grupo, cupo compartido con la pizarra).
6. Ficha técnica F2: leer el último resultado cerrado de la batería en el bloque de pruebas físicas (§8.3 del spec).

## Borrador del mensaje para Monster (NO enviado; lo manda el usuario cuando lo vean en la app)

> Hola, Jeffrey. Ya está la batería de pruebas en SportMaps, con tu manual y tu Excel. Los entrenadores anotan desde el celular (también sin señal) y la familia ve el informe cuando el resultado queda cerrado. Lo que ya anotaron en el Excel se sube con un botón, sin volver a digitarlo.
>
> En tus documentos había algunas cosas que no cuadraban. Para no frenar, las resolvimos así; si alguna no te sirve, se cambia en los ajustes de la batería:
> 1. **% físico:** se divide entre las pruebas que tienen baremo, como hace tu Excel (el manual decía ÷ 15). Así un niño no pierde puntos por una prueba que a su edad no tiene referencia.
> 2. **Sentadillas desde los 17 años:** el rango MEDIO quedó en 41–57 (hombres) y 39–55 (mujeres), de Strassmann et al. 2013. El 37–41 de la tabla no empalmaba con el de 14–16 años.
> 3. **Flexiones:** el nivel se muestra como «orientativo», porque la referencia (FITNESSGRAM) marca el ritmo y ustedes hacen 1 minuto libre.
> 4. **Nacidos en 2017 o después:** quedan en la categoría «Minivoleibol». Si la llaman distinto (Semillero, Iniciación), se cambia.
> 5. **Posición de los aspirantes:** se toma de lo que la familia respondió al bot y el entrenador la corrige en cancha.
> 6. **Cierre:** cada entrenador cierra los resultados de sus grupos; tú los puedes reabrir.
>
> Ojo: hoy ningún deportista tiene el sexo cargado en la app. La lista de la cancha lo pide la primera vez; sin eso no sale el nivel físico.

## Corte de sesión 2026-12-04 (para retomar)

**Integrado en `C:/tmp/wt-bateria` (rama `bateria-f1`), SIN commit:** lo de los 5 agentes copiado desde `C:/tmp/wt-bat-{nucleo,cancha,import,revision,pdf}`:
- `frontend/src/lib/bateria/`: `types.ts`, `api.ts`, `calculo.ts` (+test), `colaBateria.ts` (+test, la REAL del núcleo: la cancha tenía un stub), `importarExcel.ts` (+test), `useBateriaHabilitada.ts`.
- `frontend/src/components/bateria/{cancha,importar,revision,informe}/`.
- `bff/src/routes/bateria.routes.ts` (+test), `bff/src/services/bateria-informe.service.ts`, `bff/src/utils/bateriaPdf.ts` (+test), montaje en `bff/src/index.ts` (`/api/v1/bateria`).
- Rutas en `App.tsx`; menú en `AppSidebar.tsx` y `CoachMorePage.tsx`/`coachMasModel.ts`.
- Migración F2b `20261204114102_invariantes_i7_gates_bateria_ficha.sql` + ledger (SIN aplicar).

**Verificación:** vitest frontend batería 162/162 ✅ · eslint 0 errores ✅ · vitest BFF batería 29/29 ✅ · **tsc del frontend FALLÓ (exit 2), errores sin leer** ❌ · tsc del BFF sin terminar.

**Siguiente, en orden:**
1. `Set-Location C:\tmp\wt-bateria\frontend; npx tsc --noEmit -p tsconfig.app.json` (tarda >10 min: correrlo en background) y corregir.
2. Aviso de eslint en `api.ts` (`_d` sin usar en listarPosiciones).
3. `tsc` del BFF (`cd bff; npx tsc --noEmit`). `bff/node_modules` ya es junction.
4. Montar `BateriaInforme` (props `subjectType, subjectId, schoolId, modo`) en la ficha del hijo (`components/parent/v2/hijos`) y en `AthleteProgressV2.tsx`: el agente de revisión no alcanzó a reportar el punto exacto.
5. Commit (el hook tarda 10–17 min) y UN solo push de `bateria-f1` a develop.
6. Aplicar F2b con OK del usuario (`npx supabase db query --remote --yes -f` + insert en schema_migrations) y correr invariantes con `--yes`.
7. QA en celular (`docs/specs/bateria-de-pruebas-qa-celular.md`), con OK para usar sesiones reales.
8. Mandar a Monster el mensaje de arriba, cuando lo vean en la app.

## Retomado 2026-12-04 (tarde)

- `tsc` del frontend arreglado (grupo «Rendimiento» tipado como `NavGroup`; cast de Buffer en el test del importador) → **0 errores**. `tsc` del BFF → 0 errores.
- Informe montado: `HijosV2.tsx` (pestaña «Progreso», `subjectType="child"`) y `AthleteProgressV2.tsx` («En qué mejoro», `subjectType="profile"`), con `ocultarSiVacio` para que no aparezca en escuelas sin batería.
- Tests: batería + pantallas tocadas **378/378** (con las variables mock `VITE_SUPABASE_URL`/`VITE_SUPABASE_PUBLISHABLE_KEY`); BFF 29/29.
- **Pendiente nuevo (F2c, DDL, pide OK):** la RLS de `bateria_pruebas` y `bateria_jornadas` solo deja leer al staff. La familia ve el informe con un catálogo de respaldo (la plantilla de Monster o un nombre inferido de la clave), y **no ve el progreso entre jornadas**, porque no puede saber qué jornada es de qué batería. Hace falta una policy de SELECT para la familia sobre las pruebas y jornadas de las baterías donde su hijo tiene un resultado cerrado (helper `SECURITY DEFINER`, sin recursión).

## 2026-12-04 noche: push, F2b y F5/F6 en curso

- **SUBIDO a develop** `9457be98` (F1 + types + F2–F4 + merge de origin/develop). El ledger une `20261203154948` (aplicada el 12-03, antes que `20261204092944` de develop) y `20261204114102`.
- **F2b APLICADA** el 2026-12-04 y registrada. Invariantes: 0 CRÍTICAS, 3 ALTAS y 1 MEDIA (todas anteriores; 0 de batería y ficha).
- **BFF en Render: NO se despliega solo.** El PDF (`/api/v1/bateria/...`) no estará vivo hasta un despliegue manual del BFF.
- **Migración F2c + F5 + F6** (borrador en `scratchpad/bat/f5f6_cuerpo.sql`, copia en `docs/specs/_borradores/migracion_f5_f6_contrato.sql` de los worktrees F5/F6):
  - política para que la familia lea la definición y las jornadas de su batería (solo con un resultado cerrado);
  - `bateria_guardar_definicion` y `bateria_habilitar`;
  - bucket privado `bateria-documentos`, `bateria_documentos` y `bateria_ia_cache`.
  - Casos escritos en `scratchpad/bat/tests_f5f6.sql`.
  - **Falta:** ensayarla en el gemelo (Docker Desktop cayó con error 500; reiniciando), crearla con `migrations:new` y aplicarla.
- **Agentes F5/F6** (worktrees `C:/tmp/wt-bat-{f5ui,f6bff,f6ui}`, ramas `bat-*` desde `b55cc5c2`):
  - F5: UI de configuración (`/pruebas/configuracion`), plantillas y pegar el baremo desde Excel.
  - F6 BFF: `/api/v1/bateria/ia/*`, con el cupo de la pizarra y sin nombres a la IA.
  - F6 UI: configurar desde documentos, leer planillas y fotos, «Analizar con IA», y progreso de la familia (F2c).
  - Integrarlos como se integró F2–F4 y conectar sus rutas en `App.tsx`.
- **Migración `20261204133341_bateria_f2c_f5_f6` APLICADA** el 2026-12-04 y registrada.
  - Se ensayó en producción dentro de una transacción que siempre aborta (Docker del gemelo caído con error 500): 34/34 casos.
  - El ensayo encontró y corrigió un bug: `aplica_a: null` rompía `jsonb_array_elements_text` (helper `_bateria_jarr`).
  - Verificada viva. Invariantes: 0 CRÍTICAS, 0 de batería.
  - `types.ts` regenerado una vez (sin commit todavía).
  - El armador del ensayo en producción está en `scratchpad/bat/armar_ensayo_prod.py` (con `seed_prod.sql` y `tests_f5f6.sql`).

## Corte 2026-12-04 (noche, 2)

**Integrado en `C:/tmp/wt-bateria` SIN commit** (encima de `9457be98`, que ya está en develop):
- F6 frontend (copiado de `wt-bat-f6ui`): `lib/bateria/ia.ts` (+test), `components/bateria/ia/*`, informe F2c (`BateriaInforme.tsx`, `informeModel.ts` +test).
- Conexión hecha por el hilo principal: botón «Léela con IA» en `ImportarExcelPage` (la prueba de cruce se oculta con lectura de IA), `AnalizarJornadaConIA` en `RevisionJornadaPage`, `BorradorObservacionIA` en `DetalleResultado`, ruta `/pruebas/configuracion/desde-documentos` en `App.tsx`; mocks en los tests de importar.
- F6 BFF (copiado de `wt-bat-f6bff`): `routes/bateria-ia.routes.ts` (+test), `services/bateria-ia*.ts` (+tests, fixtures), montaje en `index.ts` (`/api/v1/bateria/ia`, antes de `/api/v1/bateria`).
- Migración `20261204133341_bateria_f2c_f5_f6.sql` + ledger (YA APLICADA) y `types.ts` regenerado.
- Tests: BFF batería 65/65; importar + revisión 19/19.

**Pendiente, en orden:**
1. El agente F6 UI (retomado) ajusta `ia.ts` y los componentes de IA al contrato REAL del BFF. Hay 4 diferencias: `/analizar` usa objetos y ids d1…; `/analizar-deportista` devuelve `borrador.observacion`; `/configurar` trae `categorias` como objeto y marcas `pruebas.<clave>…`; `/leer-planilla` trae `campos_dudosos`. Después hay que volver a copiar `ia.ts`, `ia.test.ts` y `components/bateria/ia/*`.
2. Integrar el agente F5 (`wt-bat-f5ui`: `lib/bateria/configuracion.ts`, `plantillas.ts`, `components/bateria/configuracion/*`) y montar la ruta `/pruebas/configuracion` (solo admin).
3. vitest de la batería y de las pantallas tocadas, eslint, `tsc` del frontend (correrlo en segundo plano) y del BFF. Commit y push a develop.
4. Desplegar el BFF en Render a mano (no tiene autodespliegue): sin eso no funcionan ni el PDF ni la IA. Revisar que `ANTHROPIC_API_KEY` esté puesta en Render.
5. Probar la IA real (falta: esquemas `anyOf`, bloques `document`, costo real) y hacer QA en celular (`bateria-de-pruebas-qa-celular.md`).
6. Menores del BFF de IA:
   - el cupo se etiqueta con el `sport_key` de la batería, porque el CHECK de `tactical_ai_runs.sport` no admite `bateria`;
   - el uso del modelo se registra como `pizarra_ia`, porque el CHECK de `llm_usage.feature` no admite otra cosa;
   - para saber si el usuario es staff se usa `bateria_puede_ver('aspirante', null, school)`: funciona, pero conviene una RPC propia;
   - falta enlazar ejercicios de la biblioteca en las propuestas del análisis.
7. Mandarle a Monster el mensaje «así quedó» (el borrador está arriba).

## 2026-12-04 (noche, 3): F5 y F6 integradas

- **F5b APLICADA** (`20261204140713`): `bateria_guardar_definicion` conserva el estado si no viene (antes una edición desactivaba la batería activa), y encender o apagar una prueba sube la versión. Ensayada en producción con transacción que aborta: 10/10.
- Integrado en `wt-bateria`:
  - F5 (`lib/bateria/configuracion.ts`, `plantillas.ts`, `components/bateria/configuracion/*`, ruta `/pruebas/configuracion`, menú «Rendimiento › Configurar pruebas» para el admin);
  - F6 frontend, con el cliente ajustado al contrato real del BFF y los nombres de deportistas y pruebas en el análisis;
  - F6 BFF.
- Verificación: frontend 457/457 (batería + pantallas tocadas), eslint 0 errores, BFF 65/65, `tsc` del BFF 0.

**Pendiente después del push:**
1. Desplegar el BFF en Render a mano (PDF + IA) y revisar `ANTHROPIC_API_KEY`.
2. Probar la IA con el modelo real.
3. QA en celular.
4. Mandar el mensaje a Monster.
5. Menores de la IA:
   - el CHECK de `tactical_ai_runs.sport` y `llm_usage.feature` no admite `bateria`;
   - conviene una RPC propia para saber si el usuario es staff;
   - falta enlazar ejercicios de la biblioteca en las propuestas.
