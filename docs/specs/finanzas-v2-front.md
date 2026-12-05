# Finanzas V2 (front) — Dinero: Contabilidad, Facturación electrónica y Cobros del dueño

**Estado:** propuesta para aprobar, 2026-12-04. **Sin código.** Es el contrato de la segunda ola; se reparte a agentes en paralelo (§5).
**Fuentes leídas:** `modulos-v2-definicion.md` (§0 reglas, §1 menú, §2.1, §2.6, §6 Deshacer/Palabras), `entrenador-deportista-v2.md` (flags, `*Classic`, quién toca qué), `contabilidad-v2.md` (§3.8, §5, §7, §9), `docs/design-tokens.md`, el patrón construido (`lib/acudienteTabs.ts`, `components/v2/RutasSegunRol.tsx`, `lib/v2/retiradas.ts`, `components/coach/v2/useAccionConDeshacer.ts`, `App.tsx:117,127`) y las páginas de dinero **tal como están hoy en el árbol** (hay 5 agentes editando: los números de línea pueden correrse unas líneas; verifícalos con `Grep` antes de tocar).
**Qué NO hice:** no cambié ningún archivo existente, no corrí Playwright, no medí uso real de pantallas en la base. Lo que no pude verificar está marcado **[no verificado]**.

---

## 0. Lo que hay que saber antes de leer el resto

1. **El esqueleto de menú de la escuela (§1 de `modulos-v2-definicion`) NO está en el código.** `navigation.ts` sigue con el menú V1 para `school` (L548) y `school_admin` (L798); la barra inferior de `school` es Inicio · Alumnos · Pagos · Chat · Config (`MobileBottomNav.tsx:53-70`). Solo acudiente, entrenador y deportista tienen V2. **Por eso el hub «Dinero» no puede depender del menú V2 de escuela**: se entrega como ruta propia `/dinero` y se enchufa hoy al menú V1 (reemplazando 5 entradas por 1); cuando llegue el menú V2 de escuela, «Dinero» queda dentro de Cobros como la pestaña «Contabilidad» de §2.6 sin tocar el hub.
2. **El libro mayor de `contabilidad-v2` (F1–F5) no existe.** En `supabase/migrations` solo hay `accounting_phase0..4` (libro de caja, comprobantes, proveedores, nómina, presupuestos) y las RPC `finance_ledger_page`/totales que ya usa `AccountingPage`. No hay `journal_*`, plan de cuentas ni conciliación. **La V2 del front se construye sobre lo que ya existe, sin migración** (ver §4). «Caja y bancos» (tarjeta 4 de contab §7) y la conciliación quedan para cuando exista F1.
3. **Hoy no hay ni un `useSearchParams` en ninguna de las 6 páginas ni en `components/accounting|finances`** (grep, 0 coincidencias). Todo estado de pestaña, mes y filtro vive en `useState` y se pierde al recargar o compartir el enlace.

---

## 1. Diagnóstico: lo que hoy no es V2

### 1.1 Navegación y arquitectura de información

| # | Hallazgo | Evidencia (archivo:línea) |
|---|---|---|
| N1 | **Contabilidad ocupa 5 entradas de menú** (Contabilidad, Proveedores, Nómina, Estado de resultados, Presupuesto) más «Facturación electrónica» más «Finanzas» (`/finances`) en otro grupo. §2.6: «Contabilidad ×5 entradas (pasan a pestañas)». | `navigation.ts:575-601` (school), `:825-851` (school_admin, copia idéntica), `:937-946` (accountant, 6 entradas) |
| N2 | **Dos copias del mismo grupo «Finanzas»** (`school` y `school_admin`); un cambio hay que hacerlo dos veces o divergen. | `navigation.ts:569-610` vs `:819-860` |
| N3 | **Facturación electrónica está enterrada**: si la escuela tiene el addon `accounting`, la entrada standalone se oculta (`hideIfAddon: 'accounting'`) y la función vive como **segunda pestaña dentro del Libro de caja**; sin URL propia. El dueño que busca «facturar» entra a «Contabilidad › pestaña 2». | `navigation.ts:595-601`; `AccountingPage.tsx:512-516,719-736` |
| N4 | Rutas planas sin jerarquía: `/finances` (cartera), `/accounting`, `/accounting/suppliers|payroll|reports|budget`, `/facturacion-electronica`, `/payments-automation`. Cinco `ModuleGate` idénticos copiados por ruta. | `App.tsx:861-915` |
| N5 | Otros enlaces duros a las rutas viejas: accesos rápidos, panel de inicio y el sidebar (`RUTAS_DE_COBRO`). Hay que mantenerlas vivas (redirección), no borrarlas. | `quickActionsCatalog.ts:42-43`, `useDashboardConfig.ts:461-463`, `AppSidebar.tsx:183`, `ParentCheckoutPage.tsx:573` (`/finances` en una notificación) |
| N6 | El rol `accountant` (solo lectura) tiene su propio grupo de 6 entradas y las rutas de contabilidad, pero **no** `/finances` ni facturación. | `navigation.ts:935-955`; `routePermissions.ts:127-131` |

### 1.2 Estados de carga/error/vacío

| # | Hallazgo | Evidencia |
|---|---|---|
| E1 | **6 bloques de error casi idénticos** (título + «Ocurrió un error… esto **no** significa que no haya …» + botón Reintentar), uno por página, cada uno con su h1 repetido. | `AccountingPage.tsx:414-431`, `AccountingBudgetPage.tsx:142-155`, `AccountingReportsPage.tsx:157-168`, `AccountingSuppliersPage.tsx:135-150`, `PayrollPage.tsx:213-226`, `FinancesPage.tsx:127-148` |
| E2 | El error **reemplaza la página entera** (return temprano): si falla solo la consulta de la tienda, el dueño pierde también el libro. Con tarjetas independientes cada una falla sola. | `AccountingPage.tsx:414` (`ledgerQuery.isError \|\| totalsQuery.isError \|\| storeQuery.isError`) |
| E3 | Hay un **segundo error parcial** distinto (comprobantes) con otro patrón (`Alert` en línea + botón link). | `AccountingPage.tsx:599-610`; también `AccountingReportsPage.tsx:228`, `AccountingSuppliersPage.tsx:213`, `PayrollPage.tsx:253` |
| E4 | Cargando = spinner suelto (`Loader2`), no esqueleto; vacío redactado a mano en cada tabla. | `AccountingPage.tsx:613-615` |
| E5 | Montos sin la misma función de formato: la tarjeta de ingresos de Finanzas arma `$${…toLocaleString()}` a mano en vez de `formatCurrency`. | `components/finances/FinancialSummaryCards.tsx:43` |
| E6 | Lo bueno que se conserva: las páginas **ya** evitan el «$0 falso» (`totals ? formatCurrency(...) : '—'`, `AccountingPage.tsx:555`). El `?? 0` de `:378-387` va después del guard de error. El riesgo es de regresión, no actual: `<MoneyState>` lo vuelve imposible por construcción (contab §7: «prohibido `?? 0` en montos que vienen de la red»). |

### 1.3 Filtros, tablas y móvil

| # | Hallazgo | Evidencia |
|---|---|---|
| F1 | **Cero filtros en la URL.** Mes, filtro Ingresos/Egresos, año de presupuesto, pestaña activa, página de facturas: todo `useState`. | `AccountingPage.tsx:131-133,512`; `FinancesPage.tsx:188` (`defaultValue="cartera"`); `PayrollPage.tsx:262`; `InvoicingTab.tsx:315` (`tab`), `page` |
| F2 | **Tablas sin versión móvil:** 12 apariciones de `<Table>` solo en las 6 páginas, más 7 en `InvoicingTab` y 14 en `MissingBillingDataPanel`, más las de `components/finances/*` (OverdueAccounts, PaymentAging, PaymentHistoryGrid, TransactionsCard, MonthCloseTab). Ninguna cambia a tarjetas bajo `md`. | conteo de `<Table`/`TableHead` por archivo (grep) |
| F3 | **Objetivos táctiles < 44 px.** `Button` por defecto es `h-10` (40), `sm` es `h-9` (36); los botones de fila son `size="sm"` o `h-7` (28). Las fichas ya usan `h-touch` (2.75 rem = 44) en la V2 (`docs/design-tokens.md:34`). | `button.tsx:23-29`; `AccountingPage.tsx:683` (`h-7 px-2` «Anular»); `PayrollPage.tsx:399,452-453` (`Ver`/`Editar`/`Inactivar` en `sm`); `AccountingSuppliersPage.tsx:278` |
| F4 | **Cero safe-area** en las páginas y componentes de dinero (grep `safe-area\|env(safe` = 0). Los diálogos de formulario son `Dialog` centrado, no hoja inferior (`ui/drawer.tsx` y `ui/sheet.tsx` existen). | grep sobre `pages/Accounting*`, `PayrollPage`, `FinancesPage`, `components/accounting|finances` |
| F5 | **Periodo inconsistente:** mes (`type="month"`), año con campo de texto propio (`useYearInput`), rango de fechas y paginación numérica en facturas. Ninguna admite trimestre ni rango. | `AccountingPage.tsx:626`; `AccountingBudgetPage.tsx:30`; `InvoicingTab.tsx` (rango por defecto `mesEnCurso`) |

### 1.4 Acciones y reversibilidad

| # | Hallazgo | Evidencia |
|---|---|---|
| A1 | **No hay Deshacer en dinero** (§6 de la definición: «✖ no existe en pagos»). El único `Deshacer` del módulo es una **frase** sobre notas crédito. | `InvoicingTab.tsx:1165` (texto, no acción) |
| A2 | Casi todo lo de escritura es **irreversible por diseño** y debe seguir pidiendo confirmación (regla 04: «confirmar solo al borrar o anular dinero»): anular gasto (RPC con motivo), anular factura de proveedor (`void_supplier_bill`, motivo ≥ 10), pagar factura, **pagar nómina** (`post_payroll_run`), emitir factura/nota crédito. | `AccountingPage.tsx:683`; `AccountingSuppliersPage.tsx:661-690`; `PayrollPage.tsx:176,198`; `InvoicingTab.tsx:1351` |
| A3 | Lo **sí reversible** hoy se confirma igual de pesado o no tiene salida: inactivar empleado (diálogo de confirmación), guardar presupuesto (sobrescribe sin historial) — ver §2.7. | `PayrollPage.tsx:453,488-511`; `AccountingBudgetPage.tsx` |

### 1.5 Facturación electrónica (lenguaje y arranque)

| # | Hallazgo | Evidencia |
|---|---|---|
| FE1 | Los estados **ya** están en español en `InvoicingTab` («Validada por la DIAN», «Emitida · esperando DIAN», «En cola (nuestra)», «Rechazada», «Borrador», «Anulada»), pero (a) «En cola (nuestra)» y «Emitida · esperando DIAN» siguen sonando a sistema; (b) el **fallback muestra el código crudo** (`label: status`) para cualquier estado nuevo; (c) los hints son párrafos técnicos («consumió número», «Factus V2 valida asíncrono»). | `InvoicingTab.tsx:~117-163` (`STATUS_STYLES`, `statusMeta`) |
| FE2 | **No hay asistente de activación.** «Activar» = un `Dialog` único con Client ID, Client Secret, usuario, contraseña, rango de numeración, rango de nota crédito, municipio, IVA excluido, «facturar desde», consumidor final y sandbox, todo junto, para un dueño que no sabe qué es un «rango de numeración». | `InvoicingTab.tsx:1546-1700` (`ProviderConfigDialog`) |
| FE3 | `InvoicingTab` pesa ~1.800 líneas (lista, backfill, datos faltantes, anulación, configuración) en un solo componente y se está editando ahora mismo: **no se reescribe en esta ola**, se envuelve (§2.8). |
| FE4 | No existe en el BFF un endpoint de «probar conexión» del facturador (rutas de `invoicing.routes.ts`: providers CRUD, emit, backfill, credit-note, invoices, by-payment, precarga). **[Verificado por lista de rutas; no leí el cuerpo de cada una.]** El asistente tendrá que usar el modo pruebas (sandbox) como prueba, o pedir un endpoint nuevo (§4). |

---

## 2. Propuesta

### 2.1 Forma: hub «Dinero» + Facturación electrónica aparte

**Decisión:** una sola entrada de menú **«Dinero»** (`/dinero`) con 6 pestañas — **Resumen · Movimientos · Por pagar · Nómina · Presupuesto · Reportes** — y **«Facturación electrónica» como entrada aparte** (`/facturacion-electronica`, ruta que ya existe).

Por qué así y no otra cosa:
- **Coincide con §2.6** («Contabilidad ×5 entradas pasan a pestañas, Facturación electrónica como entrada aparte») y con contab §7 (`Dinero → Pendientes (Por pagar · Nómina) · Movimientos · Contabilidad (…)`). Las 6 pestañas son exactamente las 5 páginas de hoy más el Resumen que hoy no existe.
- **Facturación aparte** porque es una tarea con su propio ciclo (activar → emitir → corregir), la hace otra persona a veces (el contador), tiene su propio addon (`invoicing`) y su propio `moduleKey` (`finanzas_facturacion_electronica`). Dentro de «Dinero» sería la pestaña 7 enterrada otra vez (hallazgo N3).
- **«Por cobrar» / cartera (`/finances`) NO entra al hub en esta ola.** Pertenece a Cobros (§2.6: Vencidos · Cierre de mes · Historial) y ya tiene dueño en el trabajo de «Cobros y pagos»; meterlo duplicaría 6 componentes de `components/finances/*` que 5 agentes están corrigiendo. El Resumen lo **enlaza** (tarjeta «Por cobrar vencido» → `/finances`). Se reevalúa cuando exista el menú V2 de escuela.
- Seis pestañas en un celular de 390 px: tira horizontal desplazable con la clase `h-tabs` (44 px, ya definida en tokens), la pestaña activa se centra. Es el mismo patrón de `SegmentedTabs` del deportista V2 **[no leí su código; verificar si se reutiliza o se hace uno propio en el paquete B]**.

**Pestañas y su origen (sin perder funciones):**

| Pestaña | `?tab=` | Hoy vive en | Qué trae | `moduleKey` | Lectura / escritura |
|---|---|---|---|---|---|
| Resumen (nueva) | `resumen` (default) | no existe | 4 tarjetas + «qué necesita atención» | `finanzas_contabilidad` | lectura |
| Movimientos | `movimientos` | `AccountingPage` (libro de caja) | Ingresos y gastos del mes, filtro, registrar gasto, exportar CSV, comprobantes | `finanzas_contabilidad` | escribe: `canManage` |
| Por pagar | `por-pagar` | `AccountingSuppliersPage` | Facturas de proveedores con vencimiento, proveedores, pagar, anular | idem | escribe: `canManage` |
| Nómina | `nomina` | `PayrollPage` | Liquidaciones y empleados | idem | escribe: `canManage` |
| Presupuesto | `presupuesto` | `AccountingBudgetPage` | Presupuesto del año vs ejecutado | idem | escribe: `canManage` |
| Reportes | `reportes` | `AccountingReportsPage` | Estado de resultados por concepto y categoría, exportar | idem | lectura |

El contador (`accountant`) ve las 6 pestañas con los botones de escritura **ocultos, no deshabilitados** (contab §7, ERP-1) — mismo criterio que hoy con `useCanManageFinances` (`hooks/useCanManageFinances.ts`: pregunta a la base `can_manage_finances`; mientras carga o si falla devuelve `false`).

### 2.2 Resumen: dashboard de 4 tarjetas, cada una enlaza a su detalle

Contab §7 pide: Ingresos del mes, Egresos del mes, Resultado, **Caja y bancos**. «Caja y bancos» necesita el libro mayor (F1, no existe). **Decisión:** en esta ola la cuarta tarjeta es **«Por pagar esta semana»**; «Caja y bancos» entra con F1.

| Tarjeta | Número | Enlaza a | Fuente existente (sin migración) |
|---|---|---|---|
| Ingresos del mes | total + «cobros de la escuela / tienda» | `?tab=movimientos&tipo=ingreso&mes=AAAA-MM` | mismas RPC de totales y `fetchStoreIncome` que `AccountingPage` |
| Gastos del mes | total | `?tab=movimientos&tipo=gasto&mes=…` | idem |
| Resultado del año | ingresos − gastos, verde/rojo, con barras por mes | `?tab=reportes` (el año se elige en pantalla, no va en la URL) | derivado de los dos anteriores |
| Por pagar esta semana | suma + cuántas vencen | `?tab=por-pagar&filtro=semana` | facturas de proveedor no pagadas con `due_date` ≤ hoy+7 (lo que ya calcula `AccountingSuppliersPage.tsx:122`) |

Debajo, una **frase** («Esta semana tienes 3 cosas por revisar», regla 02) y hasta 4 filas de atención, cada una a su pestaña: facturas vencidas por pagar · nómina del mes sin pagar · gastos sin comprobante (hoy ya se calcula `attachmentsQuery`) · **facturas rechazadas por la DIAN** (enlaza a `/facturacion-electronica?estado=rechazada`). Si una fila no se puede calcular → su propio `MoneyState` en error, las demás siguen.

### 2.3 `<MoneyState>`: el componente único de estado

Reemplaza los 6 bloques de error (E1), el spinner (E4), el vacío redactado a mano y el `?? 0`.

```ts
// components/finanzas/v2/MoneyState.tsx  (contrato; paquete A)
type MoneyStateProps<T> = {
  query: Pick<UseQueryResult<T>, 'status' | 'data' | 'error' | 'refetch' | 'isFetching'>;
  /** ¿«vacío» para este dato? Por defecto: null/undefined/[] */
  isEmpty?: (data: T) => boolean;
  /** Frase de vacío concreta: «Aún no hay movimientos en diciembre». Obligatoria. */
  vacio: ReactNode;
  /** Qué se está cargando, para el error: «No se pudo cargar los movimientos» */
  que: string;
  /** Esqueleto con la forma del contenido (por defecto una barra) */
  esqueleto?: ReactNode;
  /** Solo se llama con datos reales (status==='success' y no vacío) */
  children: (data: T) => ReactNode;
};
```

Reglas (probadas con vitest, §6):
1. `pending` → esqueleto (`Skeleton`, existe en `ui/skeleton.tsx`), nunca `0`.
2. `error` → **«No se pudo cargar {que}. Esto no significa que no haya datos. [Reintentar]»** — `Reintentar` llama `query.refetch()`; con ≥ 44 px (`h-touch`). Conserva el texto de los 6 bloques actuales (es lo que ya aprobó el equipo).
3. `success` y vacío → `vacio` (la frase concreta + la acción si aplica).
4. `success` con datos → `children(data)`. **`children` no se invoca nunca sin `data`**, así que un monto no puede salir de un `?? 0`.
5. `isFetching` con datos previos → conserva los datos y muestra una barra fina de «actualizando» (no parpadea).
6. Un helper `<MoneyStates queries={[a,b]}>` para tarjetas que dependen de dos consultas: error si cualquiera falla, mensaje con cuál.

Lint: regla ESLint **local y opcional** `no-restricted-syntax` sobre `?? 0` dentro de `components/finanzas/v2/**` (contab §7 la pedía «en F5»). **[No verifiqué la configuración actual de eslint; la regla se valida en el paquete G.]**

### 2.4 Filtros en la URL (`searchParams`)

Hook único `useFiltrosUrl` (paquete A):

```ts
const { valores, set, limpiar } = useFiltrosUrl({
  tab:  { tipo: 'enum', valores: DINERO_TABS, def: 'resumen' },
  mes:  { tipo: 'mes', def: () => todayColombia().slice(0, 7) },   // zona Bogotá, no UTC
  tipo: { tipo: 'enum', valores: ['todos','ingreso','gasto'], def: 'todos' },
});
```

- Valores **por defecto no se escriben** en la URL (URL limpia); un valor inválido cae al default sin romper.
- `set` usa `replace: true` para filtros y `push` solo para cambio de pestaña (el «atrás» del celular vuelve a la pestaña anterior).
- Periodo unificado (`lib/finanzas/periodo.ts`): `mes=AAAA-MM`, `trim=AAAA-Qn`, `anio=AAAA`, `desde/hasta` → una función `rangoDe(periodo)` devuelve `{desde, hasta}` en fecha local de Bogotá (reutiliza `todayColombia`/`dayToLocalDate` de `lib/dateUtils`, el bug UTC que ya costó caro: ver comentario de `AccountingPage.tsx:~652`).
- Móvil: los filtros se abren en **hoja inferior** (`ui/drawer.tsx`); en escritorio, barra en línea. Un contador «2 filtros» sobre el botón.
- Enlaces compartibles: una tarjeta del Resumen es un `<Link>` a la URL con sus filtros (§2.2); el botón atrás funciona.

### 2.5 Tablas → tarjetas bajo `md`; táctil y safe-area

- Componente `TablaOTarjetas<T>` (paquete A): recibe `columnas` (para `md+`) y `tarjeta(row)` (para móvil). Bajo `md` renderiza una lista de tarjetas con la fila entera tocable (≥ 44 px, `min-h-touch`); desde `md`, la `Table` de siempre. Una sola fuente de datos, dos presentaciones; sin duplicar consultas.
- Toda acción de fila en móvil va en la tarjeta como botón con `h-touch`, o en una hoja de acciones al tocar la tarjeta. Prohibido `size="sm"`/`h-7` en `components/finanzas/v2/**`.
- Formularios (registrar gasto, factura de proveedor, empleado, pagar, anular): **hoja inferior** (`Drawer`) bajo `md`, `Dialog` desde `md`. Mismo contenido (`RegistrarGastoForm` se comparte, solo cambia el contenedor).
- Safe-area: la barra de acciones fija inferior de cada hoja usa `pb-nav-safe` / `env(safe-area-inset-bottom)` (token ya definido en `docs/design-tokens.md`). El FAB «Registrar gasto» de Movimientos respeta `--bottom-nav-h` como `AcuPagosV2.fab` **[test existente: `AcuPagosV2.fab.test.tsx`, patrón a copiar]**.
- 390 px primero (regla 08): se dibuja a 390; escritorio = misma pantalla con más aire (`max-w-page`).

### 2.6 Vocabulario único («una palabra por cosa»)

`V2Palabras` **solo existe en el lienzo** (el repo no tiene el archivo; `inscripcionesTextos.ts` lo cita). Se crea `lib/finanzas/palabras.ts` con esta tabla y un test que busca términos prohibidos en `components/finanzas/v2/**`:

| Usar | No usar | Nota |
|---|---|---|
| **Movimientos** | Libro de caja, Libro mayor, Ledger | pestaña y título |
| **Ingreso / Gasto** | Egreso, Salida, Débito | «Egresos» desaparece de la UI |
| **Resultado** | Flujo neto, Utilidad, Estado de resultados (título de pestaña: «Reportes»; el reporte se llama «Resultado del año» (vista anual con el detalle mes a mes)) | |
| **Por pagar** | CxP, Cuentas por pagar, Proveedores y cuentas por pagar | pestaña |
| **Por cobrar** | CxC, Cartera (en texto al dueño) | solo enlace a `/finances` |
| **Anular** | Cancelar, Eliminar, Borrar | los gastos y facturas **no se borran** |
| **Factura electrónica** | FE, e-invoice, comprobante electrónico | |
| **Corrección de factura (nota crédito)** | solo «nota crédito» sin explicación | primera mención con paréntesis |
| **Pagar / Pagado** | Cancelar la deuda, Saldar, Abonar (salvo pago parcial, que dice «Abonar») | |
| Tuteo colombiano | voseo, «vos», «che» | |

### 2.7 Deshacer 8 s — qué sí y qué no

Mecanismo: `ColaDeshacer` y `DESHACER_MS = 8000` ya existen y están exportados en `components/coach/v2/useAccionConDeshacer.ts` (la escritura se **programa** y corre a los 8 s; Deshacer cancela sin escribir; se ejecuta ya si el usuario sale de la pantalla, cierra o recarga). **No se copia**: el paquete A crea un envoltorio `useDeshacerDinero` que importa esa clase. **[No leí el hook React de ese archivo, solo la clase; verificar el nombre exportado antes de importarlo.]**

| Acción | ¿Deshacer 8 s? | Por qué |
|---|---|---|
| **Anular un gasto** | **NO** | Es una acción de dinero que ya escribe en la base con motivo y queda auditada; el aviso a 8 s no puede «des-anular». Va con **confirmación + motivo** (regla 04: «confirmar solo al borrar o anular dinero»). Si se quisiera revertir, sería **registrar el gasto de nuevo**, y eso lo dice el mensaje de éxito: «Gasto anulado. Para recuperarlo, regístralo otra vez». |
| Anular factura de proveedor, pagar factura de proveedor, **pagar nómina**, emitir factura, nota crédito | **NO** | Mueven dinero o consumen un número de la DIAN. Confirmación explícita con el monto en el botón («Pagar $1.250.000»). |
| **Inactivar empleado** | **SÍ** | No borra: cambia un estado. Hoy lleva diálogo de confirmación (`PayrollPage.tsx:488-511`); en V2 se programa y avisa con Deshacer. **[Verificar que existe «Reactivar» o que `employees.active` se puede volver a `true` sin trámite — no lo verifiqué.]** |
| **Guardar presupuesto** | **SÍ** | Sobrescribe los montos del año; con Deshacer se restaura el valor previo (la V2 guarda la versión anterior en memoria durante 8 s). |
| **Registrar un gasto nuevo** | **SÍ (opcional)** | Es crear, no destruir: programada a 8 s con «Gasto registrado · Deshacer». **Riesgo:** el gasto sube comprobante y crea la fila en dos pasos (`AccountingPage.tsx:459-500`); con Deshacer, **todo** (fila + comprobante) se programa junto o no se programa nada. Si el equipo no quiere ese riesgo, queda sin Deshacer y con «Anular» (confirmado). **Decisión abierta D-3.** |
| Cambiar filtros, pestaña, mes | n/a | no escriben |

### 2.8 Facturación electrónica: mensajes humanos y asistente de activación

**Un solo mapa de estado → frase** en `lib/finanzas/estadosFactura.ts` (paquete F), con fallback que **nunca muestra el código crudo** («Estado en revisión» + el código en el `title`):

| Código | Frase (corta) | Qué le dice al dueño | Tono |
|---|---|---|---|
| `accepted` | **Factura validada por la DIAN** | Ya es un documento legal. | verde |
| `sent` | **Factura enviada a la DIAN** | Falta la validación, suele tardar unos minutos. Todavía no se puede corregir. | azul |
| `queued` | **Factura por enviar** | Aún no salió; puedes reintentar sin costo. | neutro punteado |
| `rejected` | **La DIAN rechazó la factura** | Corrige el dato que se indica y vuelve a emitirla. | rojo (único rojo) |
| `draft` | **Borrador** | Está lista pero no se ha enviado. | gris |
| `void` | **Factura anulada** | Se corrigió con una nota crédito; el número ya quedó usado. | gris |
| otro | **Estado en revisión** | Escríbenos si no cambia. | gris |

`InvoicingTab.tsx` pasaría a importar este mapa en lugar de su `STATUS_STYLES` (cambio **F2**, §5, después de que terminen los agentes de bugs; es la única edición a un archivo existente de esta parte). Lo mismo para el motivo de rechazo: `invoiceReasons.ts` (56 líneas, ya existe) se reutiliza tal cual.

**Asistente «Activar facturación electrónica»** (`AsistenteActivarFactura`, pantalla propia a ancho de celular, un paso por pantalla, barra «Paso 2 de 5», se puede volver, **nada se guarda hasta el último paso**):

| Paso | Pregunta en lenguaje del dueño | Campo(s) reales | Viene marcado |
|---|---|---|---|
| 1. Tu facturador | «¿Con qué empresa facturas?» | `provider` (hoy `factus`) | el único soportado; si hay uno, no se pregunta, se muestra |
| 2. Tus claves | «Pega las claves que te dio tu facturador» | `clientId`, `clientSecret`, `username`, `password` (write-only, cifradas) | — |
| 3. Tu numeración | «¿Con qué consecutivo facturas?» | `numbering_range_id` (facturas) y `credit_note_numbering_range_id` (correcciones) | el segundo se explica: «Sin esto no podrás corregir una factura mal emitida» (es el hallazgo real de producción en `InvoicingTab.tsx` ~1560) |
| 4. Tu empresa | «¿Desde cuándo y a quién?» | `default_municipality_id`, `tax_excluded`, `consumidor_final`, `facturar_desde` | consumidor final = el valor por defecto actual; IVA excluido = `!== false` |
| 5. Pruébalo | «Hagamos una factura de prueba» | `sandbox: true` | **empieza en modo pruebas**; «Pasar a producción» es una acción aparte, con confirmación |

Al final: una tarjeta «Facturación electrónica: **lista** / **en pruebas** / **falta X**» (`EstadoFacturacionCard`) que reemplaza hoy el bloque «Facturador electrónico» de `InvoicingTab.tsx:~577`. El asistente **llama a los mismos endpoints** (`invoicingApi` POST `/providers/:ownerType/:ownerId`), sin lógica nueva de guardado. El `ProviderConfigDialog` actual **no se toca** (queda como «Editar a mano» para casos avanzados).

El resto de la pantalla (facturas emitidas, backfill, datos faltantes, anular con nota crédito) **sigue siendo `<InvoicingTab>` sin cambios** debajo del asistente/tarjeta. Esta ola no reescribe 1.800 líneas.

### 2.9 Lo que NO se cambia en esta ola (y por qué)

- La lógica de dinero (RPC, cálculo de nómina, `useYearInput`, CSV): se **reutiliza** desde `lib/accounting/*`, no se reescribe.
- `/finances` y `components/finances/*`: dueño = trabajo de Cobros; solo se enlazan.
- `Mes cerrado`, plan de cuentas, conciliación, XLSX/Siigo/Alegra: requieren F1+ (§4).

---

## 3. El interruptor: `VITE_FINANZAS_V2`

### 3.1 Definición

En `frontend/src/lib/feature-flags.ts` (archivo de la sesión principal, §5):

```ts
// Finanzas V2 (docs/specs/finanzas-v2-front.md): hub «Dinero» con pestañas y
// facturación electrónica con asistente. Reversa: VITE_FINANZAS_V2=false en Vercel
// y vuelven las páginas actuales, intactas.
export const FINANZAS_V2 = import.meta.env.VITE_FINANZAS_V2 !== 'false';
```

Default **activado** como los otros tres. **No se enciende nada antes de tiempo:** mientras los paquetes A, C–F crean archivos nuevos que nadie importa, el comportamiento no cambia; la línea del flag y el cableado (paquete B) se mergean **al final**. Así no hace falta un flag «apagado por defecto» temporal.

### 3.2 ¿Copias `*Classic` o ramas por flag? **Decisión: ni una ni otra — páginas nuevas, las actuales no se tocan.**

| Opción | Diff | Riesgo | Veredicto |
|---|---|---|---|
| `*Classic` (como `MyPaymentsPageClassic`) | Copiar ~3.700 líneas (6 páginas) | Alto **ahora**: 5 agentes corrigen bugs en esos archivos; una copia congela un estado y los arreglos posteriores a la copia se pierden en la V2 o hay que hacerlos dos veces. Además renombra archivos y rompe `git blame` | Rechazada |
| Ramas `if (FINANZAS_V2)` dentro de cada página | Toca 6 archivos y el diff se mezcla con los bugs en curso | Alto: conflictos de merge permanentes, páginas de 900 líneas con dos UIs | Rechazada |
| **Páginas V2 nuevas + selección en `App.tsx`** | 2 archivos compartidos (`App.tsx`, `navigation.ts`) + `routePermissions.ts` (3 líneas) + `feature-flags.ts` (1 línea); **las 6 páginas actuales quedan byte a byte iguales** | Mínimo: con el flag en `false`, el árbol de rutas y el menú vuelven a ser exactamente los de hoy | **Elegida** |

Esto difiere del patrón de acudiente (que usó `*Classic`) **a propósito**: ahí la página V2 reemplazó a la vieja *en el mismo archivo* y la copia preservaba la anterior. Aquí la V2 es un archivo nuevo, así que **la copia ya existe: es la página actual**. El costo: las correcciones de bugs de hoy en las 6 páginas viven solo en el modo clásico hasta que la V2 las reimplemente; por eso el paquete G incluye un **«delta de bugs»** (revisar `git log` de esas 6 páginas durante la ola y confirmar que cada corrección tiene su equivalente V2 o su prueba).

### 3.3 Integración con `App.tsx`, `navigation.ts`, `routePermissions.ts`, `RutasSegunRol`

**`App.tsx` (hoy `:861-915`):**
- Nueva ruta `dinero` → `<DineroPage>` (lazy), con `ProtectedRoute` de los mismos roles que `/accounting` (`school, admin, school_admin, super_admin, accountant`). **Sin `ModuleGate` a nivel ruta**: cada pestaña se protege dentro del hub con su `moduleKey` (el hub oculta pestañas apagadas y, si todas lo están, avisa — mismo criterio que `/carnets-constancias`, «Sin ModuleGate: la pantalla junta tres módulos», `App.tsx:~923`).
- Las 5 rutas `/accounting*` se envuelven en `<RutaDinero>` (nuevo, mismo patrón que `components/v2/RutaRetirada.tsx`): con `FINANZAS_V2` activo hace `<Navigate replace>` a `/dinero?tab=<pestaña>` **conservando la query**; con el flag en `false` renderiza `children` (la página de siempre). Tabla: `/accounting`→`movimientos`, `/accounting/suppliers`→`por-pagar`, `/accounting/payroll`→`nomina`, `/accounting/reports`→`reportes`, `/accounting/budget`→`presupuesto`.
- `/finances`, `/payments-automation`: **sin cambios**.
- `/facturacion-electronica`: con el flag activo el `element` pasa a `<FacturacionElectronicaV2Page>`; con `false`, `InvoicingStandalonePage`. Se elige con el patrón de `App.tsx:117,127` (`lazy(() => FINANZAS_V2 ? import(nueva) : import(actual))`).
- Esto **no usa** el mecanismo de `lib/v2/retiradas.ts` (otro flag, `VITE_V2A_RETIRAR`) para no acoplar dos reversas.

**`navigation.ts`** — se edita el mismo bloque en **tres** lugares (`school` `:575-601`, `school_admin` `:825-851`, `accountant` `:937-946`), con la misma forma que usan acudiente/entrenador (`FINANZAS_V2 ? [...nuevo] : [...actual]`):
- «Contabilidad» (submenú de 5) → **una** entrada `{ title: 'Dinero', href: '/dinero', icon: Wallet, addon: 'accounting', moduleKey: 'finanzas_contabilidad' }`.
- «Facturación electrónica» queda como entrada propia **siempre** (se quita `hideIfAddon: 'accounting'`; conserva `addon: 'invoicing'`, `moduleKey` y su pantalla con candado/«Ver planes y activar» cuando falta el addon, hoy en `AccountingPage.tsx:719-735`). Con esto desaparece el truco de `isAddonVisible` para este caso (`navigation.ts:~1011-1015`); **no se borra la función**, otros ítems pueden usarla.
- `accountant`: «Dinero» + «Cambios de plan» (las otras 5 entradas desaparecen).
- `quickActionsCatalog.ts:42` y `useDashboardConfig.ts:461-463`: **no se editan**; sus rutas viejas redirigen.

**`routePermissions.ts`** (`:126-133`): agregar `'/dinero'` con `allowedRoles: ['school','admin','school_admin','super_admin','accountant']` y `requiredPermission: 'finances:view'` (idéntico a `/accounting`). Las 5 rutas viejas se **dejan** (siguen siendo la reversa y los enlaces antiguos pasan por ellas antes de redirigir).

**`RutasSegunRol.tsx` / `lib/acudienteTabs.ts`:** **no se tocan**. Estos archivos resuelven pantallas por **rol** (acudiente/entrenador/deportista) y el dinero del dueño es del rol `school`/`admin`, que hoy no tiene `pestanasDeRol`. Cuando exista el menú V2 de escuela (`PESTANAS_ESCUELA`), «Dinero» entra en «Cobros» ahí; es trabajo de esa ola, no de esta.

**«Los 208 casos de menú»:** no encontré en el repo ningún test ni archivo que diga «208» (grep sobre `src` y `e2e`). Lo que sí corrí el 2026-12-04 (solo lectura) fue `vitest run` sobre los 8 archivos que consumen `getNavigationByRole` o la barra (`retiradas.test.tsx`, `coachMasClasico.test.ts`, `buyerStoreVisibility.test.ts`, `schoolStoreSettings.test.ts`, `storeCoupons.test.ts`, `MobileBottomNav.test.tsx` y `src/config`): **8 archivos, 129 pasaron, 1 omitido, 0 fallaron** (130 casos). **[No sé si los «208» son otra suite — p. ej. los `qa-discovery` de Playwright, `e2e/qa-discovery/owner.spec.ts` toca estas rutas —; preguntar a quién los nombró.]** Para no romperlos: (1) con `FINANZAS_V2=false` el menú es idéntico al de hoy (se prueba por snapshot, §6); (2) las rutas viejas no se eliminan; (3) los destinos nuevos tienen test de menú propio y los de `retiradas` siguen verdes porque `/dinero` no es una ruta retirada.

---

## 4. ¿Qué requiere migración y qué no?

**Regla de la ola:** **todo lo de abajo marcado SIN MIGRACIÓN se construye ya.** Lo marcado CON MIGRACIÓN **no entra** en la segunda ola; va a su fase de `contabilidad-v2` con plan aprobado antes de escribir SQL (CLAUDE.md del repo; una sola sesión aplica migraciones; no usar `list_tables`/`get_advisors` como sondeo — Disk IO).

| Mejora V2 | ¿Migración? | Notas |
|---|---|---|
| Hub `/dinero`, pestañas, `?tab=` | **SIN** | solo front |
| `<MoneyState>`, `useFiltrosUrl`, `TablaOTarjetas`, hojas inferiores, táctil, safe-area | **SIN** | solo front |
| Vocabulario único | **SIN** | |
| Resumen con 4 tarjetas | **SIN** | usa las RPC/consultas que ya usan Movimientos, Por pagar y Reportes. **Ojo Disk IO:** las 4 tarjetas deben compartir `queryKey` con sus pestañas (`lib/finanzas/queryKeys.ts`) y usar `staleTime`; una consulta por tarjeta, nunca una por fila |
| Filtros en URL, periodo mes/trimestre/año/rango | **SIN** | el rango de fechas se pasa a las RPC/consultas existentes; **[no verifiqué que `finance_ledger_page` acepte rango arbitrario además de un mes — leer su firma antes de ofrecer trimestre en Movimientos; si solo acepta mes, trimestre/año quedan solo en Reportes]** |
| Deshacer en inactivar empleado y guardar presupuesto | **SIN** | la escritura se retrasa; no hay reversa en la base |
| Deshacer al registrar gasto | **SIN** (decisión D-3) | |
| Anular gasto **con** Deshacer | **imposible sin migración y aun así no se hace** | requeriría estado «anulación pendiente» en el servidor; contra la regla de dinero |
| Mensajes de estado de factura, asistente de activación | **SIN** | reutiliza `invoicingApi` |
| «Probar conexión» real del facturador en el paso 5 | **SIN migración, SÍ cambio de BFF** | no existe el endpoint (FE4); alternativa sin BFF: emitir en sandbox |
| Reabrir / «Reactivar» empleado (si no existe) | **[no verificado]** | si `employees` ya tiene `active` editable por RLS, SIN; si falta una RPC, CON |
| Tarjeta «Caja y bancos», plan de cuentas, mayor, conciliación, **mes cerrado** (banda «Septiembre cerrado»), libro diario, export XLSX/Siigo/Alegra | **CON** (F1–F5 de contab) | fuera de esta ola |
| Multi-dueño (`useAccountingOwner`: vendor/organizer) | **SIN** a nivel de UI, pero las páginas actuales fijan `owner_type='school'` y la RLS existe desde `20260706000001_accounting_multi_owner.sql` | **fuera de esta ola**: entra el menú de vendor/organizer; hoy el hub es solo escuela/contador |
| Keyset en Movimientos (50 por página) | **SIN** | ya lo usa `AccountingPage` (`LedgerCursor`, `finance_ledger_page`); se conserva |

---

## 5. Paquetes de trabajo (segunda ola)

### 5.0 Reglas comunes a todos los paquetes
- Cada agente **crea** archivos solo en la lista de **su** paquete; **ninguno edita** archivos existentes salvo los explícitos de B y F2.
- Carpeta base nueva: `frontend/src/components/finanzas/v2/` (UI) y `frontend/src/lib/finanzas/` (lógica pura). Tests junto al código (`*.test.ts[x]`), como en `coach/v2` y `athlete/v2`.
- Se importa solo con alias `@/…`. No se importa desde las páginas actuales (`pages/Accounting*`): lo que haga falta se **vuelve a escribir** o se importa de `lib/accounting/*` (que ya es lógica pura: `csv`, `income`, `year`).
- Español de Colombia, tuteo, vocabulario de §2.6; tokens `h-touch`, `pb-nav-safe`, claro y oscuro.
- Sin migraciones. Sin `git add/commit/stash` en el árbol compartido hasta que el usuario lo autorice; un solo agente integra.
- Cada paquete entrega con `npx tsc --noEmit -p frontend` y `npx vitest run <sus tests>` verdes.

### 5.1 Los paquetes (sin solapes de archivos)

**A — Componentes base y hooks** *(sin dependencias; todos lo esperan)*
```
frontend/src/components/finanzas/v2/MoneyState.tsx
frontend/src/components/finanzas/v2/MoneyState.test.tsx
frontend/src/components/finanzas/v2/MoneyCard.tsx            (tarjeta KPI enlazable, usa MoneyState)
frontend/src/components/finanzas/v2/TablaOTarjetas.tsx
frontend/src/components/finanzas/v2/TablaOTarjetas.test.tsx
frontend/src/components/finanzas/v2/HojaFiltros.tsx          (Drawer en móvil, barra en md+)
frontend/src/components/finanzas/v2/HojaAccion.tsx           (Drawer móvil / Dialog md+ para formularios)
frontend/src/components/finanzas/v2/SelectorPeriodo.tsx
frontend/src/components/finanzas/v2/useDeshacerDinero.ts     (envoltorio de ColaDeshacer)
frontend/src/components/finanzas/v2/useDeshacerDinero.test.ts
frontend/src/lib/finanzas/useFiltrosUrl.ts
frontend/src/lib/finanzas/useFiltrosUrl.test.tsx
frontend/src/lib/finanzas/periodo.ts
frontend/src/lib/finanzas/periodo.test.ts
frontend/src/lib/finanzas/palabras.ts
frontend/src/lib/finanzas/palabras.test.ts
frontend/src/lib/finanzas/queryKeys.ts                       (claves compartidas: ledger, totals, bills, payroll, budgets…)
```

**B — Hub, navegación y flag** *(contrato de A como tipos; se **mergea al final**; es el único paquete que edita archivos compartidos)*
```
CREA  frontend/src/pages/DineroPage.tsx                       (default export, lazy)
CREA  frontend/src/components/finanzas/v2/DineroTabs.tsx
CREA  frontend/src/components/finanzas/v2/RutaDinero.tsx
CREA  frontend/src/lib/finanzas/dineroTabs.ts                 (definición: key, label, moduleKey, ruta vieja)
CREA  frontend/src/lib/finanzas/dineroTabs.test.ts
CREA  frontend/src/config/navigation.dinero.test.ts           (menú V2 y menú con flag en false)
EDITA frontend/src/lib/feature-flags.ts                       (+ FINANZAS_V2)
EDITA frontend/src/App.tsx                                    (ruta /dinero, RutaDinero x5, /facturacion-electronica por flag)
EDITA frontend/src/config/navigation.ts                       (3 bloques: school, school_admin, accountant)
EDITA frontend/src/config/routePermissions.ts                 (+ '/dinero')
```
Los 4 archivos EDITA son «compartidos»: B los toca **después** de que los agentes de bugs terminen y con el árbol limpio (verificar `git status` de esos 4 antes).

**C — Movimientos**
```
frontend/src/components/finanzas/v2/movimientos/MovimientosTab.tsx
frontend/src/components/finanzas/v2/movimientos/MovimientoTarjeta.tsx
frontend/src/components/finanzas/v2/movimientos/RegistrarGastoSheet.tsx
frontend/src/components/finanzas/v2/movimientos/AnularGastoDialog.tsx
frontend/src/components/finanzas/v2/movimientos/useMovimientos.ts
frontend/src/components/finanzas/v2/movimientos/movimientosModel.ts
frontend/src/components/finanzas/v2/movimientos/movimientosModel.test.ts
frontend/src/components/finanzas/v2/movimientos/Movimientos.test.tsx
```
Conserva: mes, filtro tipo, «incluir sin fecha», exportar CSV, comprobantes (clip), carga keyset, «sin fecha», comprobante que falla tras crear gasto (aviso aparte, ver `AccountingPage.tsx:473-486`).

**D — Por pagar y Nómina**
```
frontend/src/components/finanzas/v2/porpagar/PorPagarTab.tsx
frontend/src/components/finanzas/v2/porpagar/FacturaProveedorTarjeta.tsx
frontend/src/components/finanzas/v2/porpagar/ProveedorSheet.tsx
frontend/src/components/finanzas/v2/porpagar/FacturaProveedorSheet.tsx
frontend/src/components/finanzas/v2/porpagar/PagarFacturaSheet.tsx
frontend/src/components/finanzas/v2/porpagar/AnularFacturaDialog.tsx
frontend/src/components/finanzas/v2/porpagar/usePorPagar.ts
frontend/src/components/finanzas/v2/porpagar/porPagarModel.ts
frontend/src/components/finanzas/v2/porpagar/porPagarModel.test.ts
frontend/src/components/finanzas/v2/nomina/NominaTab.tsx
frontend/src/components/finanzas/v2/nomina/LiquidacionTarjeta.tsx
frontend/src/components/finanzas/v2/nomina/EmpleadoSheet.tsx
frontend/src/components/finanzas/v2/nomina/PagarNominaSheet.tsx
frontend/src/components/finanzas/v2/nomina/useNomina.ts
frontend/src/components/finanzas/v2/nomina/nominaModel.ts
frontend/src/components/finanzas/v2/nomina/nominaModel.test.ts
```
Nómina: el cálculo (`run_payroll`) y el pago (`post_payroll_run`) siguen siendo RPC; **no se tocan casos dorados**. Inactivar empleado con Deshacer (§2.7). La colilla (`printPayslip`) se conserva.

**E — Resumen, Presupuesto y Reportes**
```
frontend/src/components/finanzas/v2/resumen/ResumenTab.tsx
frontend/src/components/finanzas/v2/resumen/useResumenDinero.ts
frontend/src/components/finanzas/v2/resumen/FrasesAtencion.ts     (genera la frase y las filas de atención)
frontend/src/components/finanzas/v2/resumen/FrasesAtencion.test.ts
frontend/src/components/finanzas/v2/resumen/Resumen.test.tsx
frontend/src/components/finanzas/v2/presupuesto/PresupuestoTab.tsx
frontend/src/components/finanzas/v2/presupuesto/usePresupuesto.ts
frontend/src/components/finanzas/v2/presupuesto/presupuestoModel.ts
frontend/src/components/finanzas/v2/presupuesto/presupuestoModel.test.ts
frontend/src/components/finanzas/v2/reportes/ReportesTab.tsx
frontend/src/components/finanzas/v2/reportes/useReportes.ts
frontend/src/components/finanzas/v2/reportes/reportesModel.ts
frontend/src/components/finanzas/v2/reportes/reportesModel.test.ts
```
Resumen no depende de C/D: hace sus propias consultas livianas con las `queryKeys` de A. Presupuesto conserva «ejecutado en error → error visible, nunca $0» (`AccountingBudgetPage.tsx:97`, contab §5.5).

**F — Facturación electrónica: asistente y estado** *(F1 nuevo; F2 edita existentes)*
```
F1 (crea):
frontend/src/pages/FacturacionElectronicaV2Page.tsx
frontend/src/components/finanzas/v2/facturacion/AsistenteActivarFactura.tsx
frontend/src/components/finanzas/v2/facturacion/PasoFacturador.tsx
frontend/src/components/finanzas/v2/facturacion/PasoClaves.tsx
frontend/src/components/finanzas/v2/facturacion/PasoNumeracion.tsx
frontend/src/components/finanzas/v2/facturacion/PasoEmpresa.tsx
frontend/src/components/finanzas/v2/facturacion/PasoPrueba.tsx
frontend/src/components/finanzas/v2/facturacion/EstadoFacturacionCard.tsx
frontend/src/components/finanzas/v2/facturacion/useFacturadorEstado.ts
frontend/src/lib/finanzas/asistenteFactura.ts                 (pasos, validación pura, mapeo a body de providers)
frontend/src/lib/finanzas/asistenteFactura.test.ts
frontend/src/lib/finanzas/estadosFactura.ts
frontend/src/lib/finanzas/estadosFactura.test.ts
frontend/src/components/finanzas/v2/facturacion/Asistente.test.tsx

F2 (EDITA, solo cuando los agentes de bugs terminen y B esté por mergear):
frontend/src/components/accounting/InvoicingTab.tsx           (STATUS_STYLES/statusMeta → estadosFactura.ts; filas a tarjetas bajo md)
frontend/src/components/accounting/MissingBillingDataPanel.tsx (tarjetas bajo md)
```
F2 es opcional y se puede dejar para una ola 2.5; F1 entrega valor sin él.

**G — Pruebas y QA** *(depende de A–F para ejecutar; se escribe en paralelo contra los contratos)*
```
frontend/e2e/finanzas-v2/dinero-hub.spec.ts
frontend/e2e/finanzas-v2/dinero-movimientos.spec.ts
frontend/e2e/finanzas-v2/dinero-por-pagar-nomina.spec.ts
frontend/e2e/finanzas-v2/dinero-resumen-reportes.spec.ts
frontend/e2e/finanzas-v2/facturacion-asistente.spec.ts
frontend/e2e/finanzas-v2/rutas-viejas-y-reversa.spec.ts
frontend/e2e/finanzas-v2/movil-390.spec.ts
frontend/e2e/finanzas-v2/README.md                           (cómo correrlo contra el demo, cuentas y datos)
frontend/src/test/finanzasV2.flag.test.tsx                   (flag true/false: rutas y menú)
frontend/src/test/finanzasV2.sinCerosFalsos.test.tsx          (ninguna pantalla V2 muestra $0 con la red caída)
frontend/src/test/finanzasV2.palabras.test.ts                 (búsqueda de términos prohibidos en components/finanzas/v2/**)
```
(Los specs de Playwright usan el único `playwright.config.ts` de `frontend/`; son de este repo, **no** del repo RCM del CLAUDE.md global.)

### 5.2 Orden y dependencias

```
A ─────────┬──> C ──┐
           ├──> D ──┤
           ├──> E ──┼──> B (cableado y flag) ──> F2 (opcional) ──> G (ejecución)
           └──> F1 ─┘
G (escribir specs contra los contratos) corre en paralelo con C–F1
```

| Fase | Paquetes | En paralelo | Condición para pasar |
|---|---|---|---|
| 1 | **A** | solo A (≈ 1 día) | contratos de §2.3, §2.4, §2.5, §2.7 compilando con tests |
| 2 | **C, D, E, F1, G(escribir)** | 5 agentes a la vez | cada uno con `tsc` + `vitest` verdes de lo suyo; pestañas exportadas como componentes (`MovimientosTab`, `PorPagarTab`, `NominaTab`, `PresupuestoTab`, `ReportesTab`, `ResumenTab`, `FacturacionElectronicaV2Page`) |
| 3 | **B** | un agente | árbol limpio en los 4 archivos compartidos; flag `FINANZAS_V2` default activo |
| 4 | **F2** (opcional) | un agente | idem |
| 5 | **G(ejecutar)** + revisión del «delta de bugs» (§3.2) | — | §6 |

Un paquete no importa archivos de otro paquete salvo **A** (y `B` importa las pestañas ya exportadas de C–F1). Esa es la regla que evita el solape.

---

## 6. Plan de QA real y criterios de «hecho»

### 6.1 Automatizado (G)

| Capa | Qué | Cómo |
|---|---|---|
| Unitarias (vitest) | `MoneyState` (4 estados; `children` no se invoca sin datos); `useFiltrosUrl` (default no se escribe, inválido cae al default, `replace` vs `push`); `periodo` (límites de mes/trimestre/año, cambio de mes en Bogotá a las 7 p.m.); `estadosFactura` (todos los códigos + desconocido → «Estado en revisión»); `asistenteFactura` (validación por paso, mapeo exacto al body de `providers`); `FrasesAtencion`; modelos de cada pestaña | `cd frontend && npx vitest run src/components/finanzas src/lib/finanzas src/test/finanzasV2*` |
| Tipos | cero errores nuevos | `cd frontend && npx tsc --noEmit` |
| Lint | `?? 0` en `components/finanzas/v2/**` y t. prohibidos | `npm run lint` (con la regla local) |
| Reversa del flag | con `FINANZAS_V2=false` (mock de `import.meta.env`): `/accounting` renderiza `AccountingPage`; `getNavigationByRole('school')` es **idéntico** al de hoy (snapshot generado **antes** de tocar `navigation.ts`) | `finanzasV2.flag.test.tsx` |
| No regresión de menú | correr siempre `retiradas.test.tsx`, `coachMas*.test.ts`, `MobileBottomNav.test.tsx`, `src/config` (129 verdes hoy) más los «208» si se identifican (§3.3) | vitest |
| Sin ceros falsos | con la red caída (mock de `supabase` con error) ninguna pestaña V2 contiene el texto `$0` ni `0` como monto; sí «No se pudo cargar … Reintentar» | `finanzasV2.sinCerosFalsos.test.tsx` |

### 6.2 Playwright contra el demo (G; **no corrido en esta sesión [no verificado]**)

Frontend local `:3001` (config existente) contra la escuela **demo** (nunca una escuela de cliente; **una sola Supabase para todos los ambientes**, ver CLAUDE.md del repo: no se escriben datos en escuelas reales; los gastos de prueba llevan prefijo `QA-` y se anulan al terminar). Cuentas: dueño de la escuela demo y un `accountant` de prueba **[verificar que exista]**.

Casos mínimos (todos en 390×844 **y** 1280×800):
1. `/accounting` → redirige a `/dinero?tab=movimientos` con la query conservada; `/accounting/payroll?x=1` → `?tab=nomina&x=1`.
2. Recargar `/dinero?tab=por-pagar&filtro=semana` conserva pestaña y filtro; botón atrás vuelve a la pestaña anterior.
3. Resumen: las 4 tarjetas son enlaces y llegan a su detalle con el mes correcto; red caída en una tarjeta (`page.route` aborta una RPC) → solo esa muestra «No se pudo cargar… Reintentar» y **al tocar Reintentar se recupera**.
4. Movimientos a 390 px: sin scroll horizontal, tarjetas, cada botón ≥ 44×44 (`boundingBox`), FAB no tapa la barra inferior (safe-area emulada con `env()`).
5. Registrar gasto con y sin comprobante; **anular gasto pide motivo y NO ofrece Deshacer**; el gasto desaparece del total.
6. Inactivar empleado → toast con Deshacer; tocar Deshacer a los 3 s → el empleado sigue activo; sin tocar → inactivo a los 8 s; **recargar a los 3 s → ya inactivo** (la cola se ejecuta al salir).
7. Contador: ve las 6 pestañas; **no existe** (no «deshabilitado») ningún botón de registrar, pagar, anular ni liquidar.
8. Facturación: sin facturador → el asistente arranca en el paso 1, no guarda hasta el 5, queda **en modo pruebas**; con facturador → tarjeta de estado y la lista actual. Una factura `sent` dice «Factura enviada a la DIAN».
9. Menú: la escuela con `accounting` ve **una** entrada «Dinero» y **una** «Facturación electrónica»; sin `accounting` pero con `invoicing`, solo Facturación; con ambos apagados por `module override`, ninguna.
10. `VITE_FINANZAS_V2=false` en el build → `/dinero` no existe en el menú y `/accounting` muestra la página de siempre.
11. Accesibilidad básica: tab con teclado recorre las pestañas, `aria-current`/`aria-selected` correctos, foco visible; contraste claro/oscuro.

### 6.3 Manual (no automatizable)
- Una pasada de 15 min con el dueño de una escuela real **solo lectura** (con su permiso: QA con sesión de cliente pide OK) para validar vocabulario y la frase del Resumen.
- Verificar en un celular físico iOS y Android: safe-area, teclado numérico en montos, hoja inferior con teclado abierto.

### 6.4 «Hecho» cuando
1. Paquetes A–F1 mergeados; `tsc` 0 errores nuevos; vitest de lo nuevo y los 129 de menú verdes.
2. Los 11 casos de §6.2 pasan en 390 px y en escritorio contra el demo.
3. Con el flag en `false`, **diff funcional cero** frente a hoy: menú idéntico (snapshot) y las 6 páginas actuales sin modificar (`git diff --stat` de esos 6 archivos vacío por mi parte).
4. En ninguna pestaña V2 un fallo de red muestra un monto; todas ofrecen Reintentar.
5. Cada tarea frecuente en ≤ 3 toques desde el celular: registrar un gasto (hoy: abrir Contabilidad → botón → formulario con 6 campos → guardar; V2: FAB → 3 campos obligatorios con el resto plegado → guardar; **[medir los toques reales en la prueba, no los doy por hechos]**).
6. El delta de bugs (§3.2) revisado: cada corrección hecha en las 6 páginas durante la ola tiene su equivalente o su prueba V2.
7. Activar facturación de una escuela demo desde cero en ≤ 5 pantallas y sin salir del asistente.

---

## 7. Riesgos y decisiones abiertas (máximo 5)

| # | Decisión / riesgo | Recomendación |
|---|---|---|
| **D-1** | **Páginas nuevas vs `*Classic`** (§3.2): significa que los bugs que hoy corrigen los 5 agentes no llegan solos a la V2. | Páginas nuevas (elegido), con el «delta de bugs» en G. **Alternativa si no te convence:** congelar las 6 páginas 1 semana, copiar a `*Classic` y reescribir en el archivo original; más diff, más riesgo ahora. |
| **D-2** | **¿Dónde vive «Por cobrar» / `/finances`?** Hoy es entrada aparte («Reportes › Finanzas»); §2.6 lo quiere dentro de Cobros. | Fuera del hub en esta ola; el Resumen lo enlaza. Se resuelve con el menú V2 de escuela (§1), que todavía no está en el código. |
| **D-3** | **¿Deshacer al registrar un gasto?** Programar el alta 8 s retrasa que el total y el libro muestren el gasto y crea un riesgo de inconsistencia con el comprobante (alta en dos pasos). | **No** en la primera entrega: gasto sin Deshacer, con «Anular» confirmado (hoy ya existe y es auditable). Deshacer queda solo en inactivar empleado y guardar presupuesto. Reabrir cuando el alta sea **una RPC transaccional** (contab §5.2 la pide; sería migración). |
| **D-4** | **Tarjeta 4 del Resumen:** contab §7 pide «Caja y bancos»; sin mayor no se puede calcular de verdad. | «Por pagar esta semana» ahora; «Caja y bancos» cuando exista F1. **No** se improvisa un saldo sumando cobros y gastos (sería un número que parece caja y no lo es: el mismo tipo de error que el `$0` falso). |
| **D-5** | **Calidad de los «208 casos de menú» y de la reversa:** no encontré esa suite; si es el `qa-discovery` de Playwright, depende de datos del demo que no controlo. Y `FINANZAS_V2` en Vercel hay que fijarlo por proyecto (**ojo: dos `vercel.json`, manda el de la raíz**, `docs/gotchas-tecnicos.md`; y los AAB móviles no se ven afectados porque son web). | Identificar la suite antes de la fase 3; snapshot del menú de hoy como contrato; documentar `VITE_FINANZAS_V2=false` en el runbook de despliegue **sin** tocar `vercel.json`. |

---

## 8. Resumen de lo que verifiqué y lo que no

**Verificado leyendo el código del árbol (2026-12-04):** menús de `school`/`school_admin`/`accountant` y su duplicación; rutas y `ModuleGate` de `App.tsx`; `routePermissions`; ausencia total de `useSearchParams` en las 6 páginas y `components/accounting|finances`; los 6 bloques de error; tamaños de `Button` (40/36 px) y token `h-touch`; ausencia de safe-area en dinero; `InvoicingTab` (estados, fallback, `ProviderConfigDialog`, sin «Deshacer» accionable); `ColaDeshacer`/`DESHACER_MS`; patrón `*Classic` + `lazy` + flag; lista de rutas del BFF de facturación; ausencia de migraciones de libro mayor; los 129 tests de menú/barra pasan.

**No verificado:** los «208 casos»; la firma de `finance_ledger_page` (¿rango o solo mes?); si existe «Reactivar empleado»; el código de `SegmentedTabs` y del hook React de Deshacer; la configuración de eslint; existencia de cuenta `accountant` en el demo; cualquier ejecución de Playwright; uso real de las pantallas en la base viva (no hice SELECT ninguno).
