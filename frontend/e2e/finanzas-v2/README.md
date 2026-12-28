# Finanzas V2: pruebas de QA (paquete G)

Spec de referencia: `docs/specs/finanzas-v2-front.md` §3 (flag), §5.1 (paquete G) y §6 (plan de QA).
Estos specs son de **este repo** (SportMaps) y usan el único `frontend/playwright.config.ts`; no tienen nada que ver con el repo RCM.

## Qué hay

| Capa | Archivo | Qué prueba |
|---|---|---|
| vitest | `src/test/finanzasV2.palabras.test.ts` | Términos prohibidos (§2.6) en texto visible, `?? 0`, `toISOString().slice(0,10)` y `size="sm"` en `components/finanzas/v2/**` y `lib/finanzas/**` |
| vitest | `src/test/finanzasV2.sinCerosFalsos.test.tsx` | Con la red caída ninguna pestaña V2 muestra un monto ni «$0»; sí «No se pudo cargar… Reintentar» |
| vitest | `src/test/finanzasV2.flag.test.tsx` | `VITE_FINANZAS_V2` true/false: menú (3 roles) y `RutaDinero` |
| Playwright | `e2e/finanzas-v2/dinero-hub.spec.ts` | Hub, pestañas, URL, menú, teclado, vocabulario, contador solo lectura |
| Playwright | `dinero-movimientos.spec.ts` | Filtros en URL, vacío, CSV, red caída, registrar y anular gasto QA- |
| Playwright | `dinero-por-pagar-nomina.spec.ts` | Por pagar y Nómina, red caída, inactivar empleado con Deshacer |
| Playwright | `dinero-resumen-reportes.spec.ts` | 4 tarjetas enlazadas, frase, red caída + Reintentar, Reportes, Presupuesto |
| Playwright | `facturacion-asistente.spec.ts` | Estado, asistente de 5 pasos sin guardar, mensajes sin código crudo |
| Playwright | `rutas-viejas-y-reversa.spec.ts` | `/accounting*` redirige (V2) o se conserva (reversa) |
| Playwright | `movil-390.spec.ts` | 390 px: tarjetas, sin scroll horizontal, objetivos >= 44 px, hoja inferior |

## Cómo correrlos

Vitest (no necesita red ni demo), desde `frontend/`:

```bash
npx vitest run src/test/finanzasV2
```

Playwright contra el demo, desde `frontend/` (PowerShell: `$env:VAR = '...'`; bash: `export VAR=...`):

```bash
# credenciales SIEMPRE por variables de entorno del shell, nunca en archivos
export DEMO_EMAIL="<dueño de Club Campestre Demo>"
export DEMO_PASSWORD="<su clave>"
export PLAYWRIGHT_BASE_URL="https://dev.sportmaps.co"      # es el valor por defecto
npx playwright test e2e/finanzas-v2
```

Variables opcionales:

| Variable | Para qué |
|---|---|
| `PLAYWRIGHT_FINANZAS_WRITE=1` | Habilita los 3 specs que **escriben** (gasto QA-, empleado QA-). Sin ella son de solo lectura y esos casos salen `skipped` con motivo |
| `FINANZAS_V2_ESPERADO=true\|false` | Declara qué build del demo esperas. Sin ella `rutas-viejas-y-reversa` detecta el modo y prueba solo esa rama; con ella, una discrepancia **falla** en vez de saltarse |
| `DEMO_ACCOUNTANT_EMAIL` / `DEMO_ACCOUNTANT_PASSWORD` | Cuenta `accountant` del demo (spec §6.2 caso 7: hay que **verificar que exista**). Sin ella ese caso sale `skipped` con motivo |

Nota: `playwright.config.ts` tiene `webServer` (`npm run dev`, puerto 3001) y lo levanta si no está arriba; contra el demo es innecesario pero inofensivo. No corras estos specs apuntando a producción: el preludio lanza error si `PLAYWRIGHT_BASE_URL` es `app.sportmaps.co` o `www.sportmaps.co`.

## Antes de correr: qué hay que activar en el demo

El demo (tenant Club Campestre Demo) tiene hoy los add-ons **`accounting` e `invoicing` apagados**. Un **super_admin** debe activarlos para esa escuela:

- `accounting`: lo necesitan todos los specs de `dinero-*`, `movil-390` y `rutas-viejas-y-reversa` (menos los dos últimos casos de ese archivo).
- `invoicing`: lo necesita `facturacion-asistente`.

Si falta, los specs **fallan** (no se saltan) con el mensaje «El add-on … está APAGADO en la escuela demo … Un super_admin debe activarlo». Además, con Finanzas V2 activa el dueño debe tener permiso de finanzas (`finances:view`) y datos de un mes con movimientos para que Resumen/Reportes tengan qué mostrar (si no, mostrarán el vacío concreto, que también se prueba).

## Reglas duras (están en el código de los specs)

1. **No se emiten facturas reales.** `facturacion-asistente` aborta en el navegador cualquier POST/PUT/PATCH/DELETE de emisión, anulación o nota crédito.
2. **No se guardan credenciales de un facturador.** Se bloquea toda escritura a `/providers`; el asistente se recorre solo hasta el Paso 3 con texto inventado y nunca se llega al último paso.
3. **No se toca ninguna escuela de cliente.** Solo el demo; hay una sola Supabase para todos los ambientes, por eso nada se escribe sin `PLAYWRIGHT_FINANZAS_WRITE=1`.
4. **No se paga nómina ni facturas de proveedor** (mueven dinero y crean gastos). Los specs no lo hacen.
5. **Todo dato creado lleva el prefijo `QA-` y es anulable o inactivable, nunca borrable:**
   - Los **gastos se anulan, no se borran** (la V2 no ofrece borrar; anular pide motivo y queda auditado). El spec crea `QA-gasto-<timestamp>` y lo anula en el mismo test; si el test falla a mitad, un bloque `finally` lo anula y, si eso también falla, deja la anotación `LIMPIEZA-PENDIENTE` con el nombre para anularlo a mano.
   - Los **empleados QA- quedan inactivos** (no hay borrado): después de correr con WRITE habrá que ignorarlos en el demo.

## Qué se activa cuando aterriza cada paquete

Estado a la última corrida (2026-12-04): existen A, C, D, E, F1 y el hub (B: `DineroPage`, `RutaDinero`, flag y menú). Los `skip` por existencia de archivo ya se activaron solos; la tabla describe cuándo se activa cada uno si se corre en un árbol anterior.

**Vitest**

| Prueba | Estado | Se activa cuando |
|---|---|---|
| `palabras` (todo) | activa | ya corre sobre lo que existe y seguirá cubriendo lo nuevo |
| `sinCerosFalsos` · 6 pestañas + página de facturación | activa por archivo | se activa sola al existir `components/finanzas/v2/*/*Tab.tsx` y `pages/FacturacionElectronicaV2Page.tsx` (usa `describe.skipIf` por existencia del archivo) |
| `flag` · reversa con `false` | activa | ya (no depende del hub) |
| `flag` · «V2 encendida» (menú: Dinero, Facturación) | `skip` | paquete B: `export const FINANZAS_V2` en `lib/feature-flags.ts` **y** `'/dinero'` en `config/navigation.ts` |
| `flag` · `RutaDinero` (5 redirecciones + 5 con flag en false) | `skip` | paquete B: existe `components/finanzas/v2/RutaDinero.tsx` exportando `RutaDinero({ children })` |

**Playwright**: nada se corrió todavía contra el demo (pendiente: activar `accounting`/`invoicing` en el demo). Todos los de `dinero-*`, `movil-390` y `rutas-viejas-y-reversa` necesitan paquete B más el demo con `accounting`; `facturacion-asistente` necesita F1 más `invoicing`. Los selectores son por rol/etiqueta/texto del vocabulario de `lib/finanzas/palabras.ts` y del spec (§2.8, §6.2), no por clases; los campos de formularios (`descripción/concepto`, `monto/valor`, `nombre`, `salario`, claves del facturador) son supuestos razonables: **ajustar tras aterrizar C/D/F1 si cambian los rótulos**.

## Supuestos del contrato (por si algo falla por la prueba y no por el código)

- Las pestañas se montan **sin props**: `<MovimientosTab />`, etc. Si alguna exige props, completar `PROPS` en `finanzasV2.sinCerosFalsos.test.tsx`.
- `RutaDinero` recibe `children` (mismo patrón de `RutaRetirada`).
- Las pestañas del hub son `role="tab"` (o enlaces) y la activa lleva `aria-selected="true"`.
- El texto de error es el de `MoneyState`: «No se pudo cargar …» + botón «Reintentar».
- Una tarjeta del Resumen es un `<a href>` con `tab=` en la URL (§2.2).

## Revisión manual pendiente (no automatizable, §6.3)

Pasada de 15 minutos con el dueño de una escuela real **solo lectura y con su permiso**, y verificación en iOS y Android físicos (safe-area, teclado numérico en montos, hoja inferior con teclado abierto). El «delta de bugs» (§3.2) también es una revisión de `git log` de las 6 páginas actuales, no una prueba.
