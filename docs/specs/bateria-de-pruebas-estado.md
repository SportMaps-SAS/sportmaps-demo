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
