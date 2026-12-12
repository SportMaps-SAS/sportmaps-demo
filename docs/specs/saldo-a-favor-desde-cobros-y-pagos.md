# Saldo a favor desde «Cobros y pagos» (registrar «recibido > cobrado»)

**Estado:** spec **para aprobación** (2026-12-11). Sin código ni migraciones. Compuerta F0: **nada se escribe en la base compartida sin tu OK explícito** (regla del repo: plan antes de código en migraciones).
Origen: soporte Dreamers («el saldo a favor no lo hemos visto funcionando»; cuando una familia paga de más por un artículo la escuela hoy **sube el valor del artículo** para que cuadre).
Relacionados: [`pago-hermanas-un-comprobante.md`](pago-hermanas-un-comprobante.md) (aprobado con cambios el 2026-11-23: define el reparto y la RPC familiar), [`cobros-multiples.md`](cobros-multiples.md) (modal único y `create_charge_batch`), [`editar-pago-y-cierre-de-caja.md`](editar-pago-y-cierre-de-caja.md). Plan maestro: [`../plan-dreamers-cobros-horas-2026-12.md`](../plan-dreamers-cobros-horas-2026-12.md).

> **Qué NO reabre este spec:** las decisiones D1–D17 de `cobros-multiples.md` §3 y las Q1–Q5 de `pago-hermanas-un-comprobante.md` §5 (reparto igual por deportista, residuo a la «ancla», bloquear si recibido < suma). **Sí pide enmendar una línea:** `cobros-multiples.md` §7.3 punto 9 dice «`pay_amount > saldo` → `SOBREPAGO` (un saldo a favor no se modela aquí)». Esa regla de `create_charge_batch` **se mantiene** (el lote sigue rechazando `SOBREPAGO`); lo nuevo es que el excedente se acredita **fuera del lote**, con una RPC propia. Al aprobar, esa línea se edita para decirlo.

---

## 1. Objetivo

Desde «Cobros y pagos» —**un atleta**, **varios atletas** y el **pago de existentes de hermanas**— la escuela debe poder registrar lo que **realmente recibió** (500) aunque los cobros sumen menos (400), y que los 100 de más:

1. queden como **saldo a favor** de la familia, con su rastro (quién, cuándo, de qué pago);
2. se **vean** en el modal («Tiene $100 de saldo a favor»);
3. se **usen**: solos en la próxima mensualidad, y a mano en un artículo u otra categoría.

Caso que lo motiva: artículo de $139.000, la familia manda $150.000 → hoy se edita el artículo a $150.000 (se deforma el precio de lista); debe quedar el artículo en $139.000 y $11.000 de saldo.

## 2. Estado actual (verificado el 2026-12-11, solo lectura)

### 2.1 Pantalla y servidor

| Pieza | Qué hace hoy | Referencia |
|---|---|---|
| Bloque de pago del modal nuevo | Dice «Se registran $X». **No hay campo de monto recibido.** (El `cyp-recibido` de la línea 139 es «¿Quién lo recibió?».) | `frontend/src/components/payment/cobros-y-pagos/PaymentBlock.tsx:242` (y `:139`) |
| `create_charge_batch` (paga cada línea) | Paga con `_registrar_pago_en_cobro`; si `pay_amount` > saldo → `RAISE SOBREPAGO: recibido > saldo`. | `cobros-multiples.md` §7.3 punto 9 (`:583`) |
| BFF | Traduce a «Lo recibido supera el saldo del cobro». | `bff/src/services/charge-batches.service.ts:54` |
| Modal **viejo** | Sí resuelve excedente (`excedenteDeGrupo`, `repartirExcedente`) y usa la RPC familiar cuando hay excedente. | `RegisterCashPaymentModal.tsx:574-581` y `:717` |
| Pago de existentes de hermanas (nuevo) | Usa `register_manual_payments_familia`, que **ya acepta** `p_monto_recibido` y reparte el excedente; el diálogo precarga el monto pero no muestra el reparto. | `PagarExistentesPanel.tsx` |
| Aplicar saldo a mano | `AplicarSaldoAFavorDialog` dentro del modal nuevo. | `CobrosYPagosModal.tsx:924` |

### 2.2 Funciones vivas (`pg_proc`, 2026-12-11)

| Función | Quién puede ejecutarla | Qué hace |
|---|---|---|
| `register_manual_payments_familia(p_school_id, p_payment_ids[], p_method, p_payment_date, p_reference_base, p_receipt_url, p_receipt_fields, p_monto_recibido, p_ancla_child, p_nota_otro_medio)` | `authenticated`, `service_role` | Pago de grupo; rechaza `recibido_menor`; reparte el excedente por deportista con `grupo_registro`; **sí fija el GUC** `sportmaps.sin_saldo_a_favor` (para que el trigger no acredite dos veces). |
| `_saldo_a_favor_registrar(p_payment_id, p_monto_recibido, p_actor, p_motivo, p_abonado_antes)` | **solo el dueño** (`postgres`) | Acredita el sobrante de un pago. |
| `_saldo_a_favor_consumir(p_school_id, p_dueno text, p_actor)` | **solo el dueño** | Aplica el saldo al cobro pendiente más antiguo, **solo mensualidades** (decisión del club del 4-dic escrita en la función). |
| `aplicar_saldo_a_favor(p_payment_id, p_monto)` | `authenticated`, `service_role` | Aplicación **manual** a otras categorías; la habilita `school_settings.saldo_a_favor_manual_otras_categorias` (**`true` en Dreamers**). |
| `fn_payments_saldo_a_favor_al_aprobar` (trigger) | — | Acredita cuando un pago pasa `awaiting_approval → paid` con comprobante y `ocr_amount` mayor al esperado; **lee el GUC** `sportmaps.sin_saldo_a_favor`. |
| `create_charge_batch` | `authenticated` (vía BFF) | **No** fija el GUC y **no** usa `grupo_registro`. |

`payment_adjustments` ya tiene la columna `grupo_registro uuid NULL` (migración A del spec de hermanas aplicada). El «dueño» del saldo es **por deportista** (`c:<child_id>`).

### 2.3 Base viva

| Escuela | Saldos creados | Consumos |
|---|---|---|
| Dynasty | 36 por $2.117.500 | 32 por $1.967.500 |
| Monster | 16 por $754.750 | 18 por $688.750 |
| **Dreamers** | **0** | **0** (ningún pago con `amount_paid > amount`) |

**Lectura:** la función no está rota. En Dreamers **ningún camino la ha disparado**: sus pagos entran por registro manual (que antes no acreditaba) y no por comprobante desde la app.

### 2.4 Los cuatro caminos, según qué hacen con «recibido > cobrado»

| Camino | Resultado |
|---|---|
| `register_manual_payments_familia` (modal viejo; pago de existentes) | Acepta; excedente reparto igual por deportista, un ajuste `saldo_a_favor` por hija. |
| Comprobante desde la app (trigger) | Acredita el sobrante que lee el comprobante, con candados (sin huella ni referencia → no acredita; lectura > 4× lo esperado → revisión; lectura escrita por la administración sin nota → revisión). |
| `create_charge_batch` (modal nuevo, un atleta) | **Rechaza** con `SOBREPAGO`. No existe la idea de «recibido». |
| `_saldo_a_favor_registrar` / `_saldo_a_favor_consumir` directas | Solo dueño: la admin no las llama. |

## 3. Decisiones de producto abiertas (con recomendación)

| # | Decisión | Opciones | **Recomendación** |
|---|---|---|---|
| **D-SF1** | ¿El saldo es **de la familia** o **de cada hija**? | (a) por deportista (como hoy, `c:<child_id>`); (b) por familia. | **(a) por deportista en F1–F3.** Es lo ya aprobado (Q2 de hermanas) y no obliga a migrar libros existentes. En F3 la pantalla muestra además «Saldo de la familia: $X» **solo informativo** (suma de las hermanas) y deja elegir **de cuál hermana** se aplica a mano. Pasar a (b) solo si Dreamers lo pide, con su propio spec. |
| **D-SF2** | ¿Se consume **solo en mensualidades** o también en artículos? | (a) auto solo mensualidades + manual en el resto (hoy); (b) auto también en artículos. | **(a), sin cambios.** Es decisión del club (4-dic) y la aplicación manual ya está habilitada para Dreamers. El caso del artículo se resuelve así: el artículo queda en su precio, el sobrante es saldo y la admin lo aplica con un clic al artículo siguiente. |
| **D-SF3** | ¿Cómo se **reparte** el excedente entre hermanas? | Ya resuelto en `pago-hermanas-un-comprobante.md` Q2. | **No se reabre:** partes iguales por deportista, pesos enteros, residuo a la «ancla»; con una sola deportista, completo a ella. |
| **D-SF4** | **Un solo camino por pago:** ¿el excedente lo declara la escuela («monto recibido») o lo lee el comprobante? | (a) declara la escuela y se **desactiva** la acreditación del trigger para ese pago; (b) ambos. | **(a).** Es lo que ya hace la RPC familiar con el GUC. (b) abre la doble acreditación (ver §6). |

## 4. Diseño

### 4.1 Contrato nuevo (un atleta, modal nuevo)

El payload `payment` del BFF gana un campo **opcional** `monto_recibido`. Reglas:
- `monto_recibido` ausente → comportamiento de hoy, intacto.
- `monto_recibido == suma pagada` → igual que hoy.
- `monto_recibido < suma` → **se bloquea** en pantalla (mensaje de Q3: «Lo recibido es menor que lo que cubren estos cobros. Registra cada cobro con su abono»).
- `monto_recibido > suma` → el lote paga **cada línea por su valor exacto** y el excedente se acredita en **la misma transacción**.

**Opción recomendada (atómica):** una RPC envoltura `crear_lote_con_excedente` que llama a `create_charge_batch` y, si hay excedente, a la función interna de acreditación. Una sola llamada plpgsql = una sola transacción: no puede quedar «pagado sin saldo». La envoltura **no modifica** `create_charge_batch` (23 k caracteres, mucha superficie).
**Alternativa (dos pasos):** el BFF llama primero al lote y luego a `registrar_excedente_de_pago`, con idempotencia por `grupo_registro` determinista. Más simple de escribir, pero si falla el paso 2 queda pagado sin saldo (la pantalla debe decirlo y ofrecer reintento idempotente). **No recomendada** para plata.

### 4.2 Función interna compartida

No se escribe una tercera copia de la lógica de acreditación: se **extrae** de `register_manual_payments_familia` (leer su cuerpo con `pg_get_functiondef`) una función interna `_saldo_a_favor_acreditar_grupo(...)` que usan las dos RPC. Ver la nota de `pago-hermanas-un-comprobante.md` §2.1: **no** se llama a `_saldo_a_favor_registrar` con «recibido − suma de los demás» (resta dos veces lo cubierto por el mismo `receipt_url`).

### 4.3 BORRADOR del SQL (solo contrato y guardas; **no ejecutar**)

> El cuerpo de acreditación se completa al extraerlo de la RPC familiar. Verificar contra `pg_get_functiondef` antes de escribir la migración (`npm run migrations:new -- saldo-a-favor-cobros-y-pagos`).

```sql
-- BORRADOR. Contrato y guardas; el cuerpo de acreditación sale de register_manual_payments_familia.
CREATE OR REPLACE FUNCTION public.registrar_excedente_de_pago(
  p_school_id       uuid,
  p_payment_ids     uuid[],
  p_monto_recibido  numeric,
  p_ancla_child     uuid,
  p_grupo_registro  uuid           -- determinista (p. ej. derivado del client_request_id); es la llave de idempotencia
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid       uuid := (SELECT auth.uid());                 -- envuelto
  v_escuelas  integer;
  v_school    uuid;
  v_suma      numeric;
  v_exc       numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'no_autenticado' USING ERRCODE = '42501';
  END IF;
  IF p_payment_ids IS NULL OR cardinality(p_payment_ids) = 0 OR cardinality(p_payment_ids) > 12 THEN
    RAISE EXCEPTION 'cobros_invalidos' USING ERRCODE = '22023';
  END IF;

  -- El alcance se ata a la escuela de los COBROS, no al parámetro del caller.
  SELECT count(DISTINCT school_id), min(school_id)
    INTO v_escuelas, v_school
    FROM public.payments WHERE id = ANY (p_payment_ids);
  IF v_escuelas <> 1 OR v_school IS DISTINCT FROM p_school_id THEN
    RAISE EXCEPTION 'cobro_ajeno' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.is_school_admin(v_school) OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501';
  END IF;
  IF NOT public.school_is_operational(v_school) THEN
    RAISE EXCEPTION 'escuela_no_operativa' USING ERRCODE = '42501';
  END IF;

  -- Idempotencia: si ya hay ajustes de este grupo, devolver el resultado sin crear nada.
  IF EXISTS (SELECT 1 FROM public.payment_adjustments
              WHERE grupo_registro = p_grupo_registro AND kind = 'saldo_a_favor') THEN
    RETURN jsonb_build_object('ya_registrado', true);
  END IF;

  -- Todos los cobros deben estar pagados en ESTA operación (sin abonos previos) y ser de menores.
  PERFORM 1 FROM public.payments
   WHERE id = ANY (p_payment_ids) FOR UPDATE;
  -- ... validar status='paid', amount_paid = amount, child_id NOT NULL, una sola familia (misma regla que la RPC familiar) ...

  SELECT sum(amount - COALESCE(early_payment_discount_applied, 0)) INTO v_suma
    FROM public.payments WHERE id = ANY (p_payment_ids);
  v_exc := p_monto_recibido - v_suma;
  IF v_exc < 0 THEN
    RAISE EXCEPTION 'recibido_menor' USING ERRCODE = '22023';
  END IF;
  IF v_exc = 0 THEN
    RETURN jsonb_build_object('excedente', 0);
  END IF;

  -- Un solo camino por pago: el trigger no debe acreditar el mismo sobrante otra vez.
  PERFORM set_config('sportmaps.sin_saldo_a_favor', 'on', true);   -- mismo valor que usa la RPC familiar (verificar)

  -- ... reparto igual por deportista, residuo a p_ancla_child, un ajuste kind='saldo_a_favor' por hija
  --     con grupo_registro = p_grupo_registro, y _saldo_a_favor_consumir por dueño ...

  RETURN jsonb_build_object('excedente', v_exc, 'grupo_registro', p_grupo_registro);
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_excedente_de_pago(uuid, uuid[], numeric, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_excedente_de_pago(uuid, uuid[], numeric, uuid, uuid) TO authenticated, service_role;
```

Notas del borrador: `search_path` fijo (invariante I4); `GRANT EXECUTE … TO authenticated` explícito (desde `20261029101115` toda función nace sin `EXECUTE`); `anon` sin acceso; `auth.uid()` envuelto; gate **adentro** y atado al id de escuela del cobro; sin `CREATE TYPE`; índice único parcial `(grupo_registro, payment_id) WHERE kind = 'saldo_a_favor'` como cinturón (**verificar si ya existe** por la migración A antes de crearlo). La envoltura `crear_lote_con_excedente` recibe el mismo juego de argumentos que `create_charge_batch` más `p_monto_recibido` y `p_ancla_child`, y se escribe igual de acotada.

## 5. Plan por fases (todo en `develop`)

| Fase | Qué | Frontend | BFF | Migración | Compuerta |
|---|---|---|---|---|---|
| **F0** | Aprobar este spec y D-SF1…D-SF4; enmendar `cobros-multiples.md` §7.3 punto 9 | — | — | — | Tu OK |
| **F1 · Un atleta** | Campo «Monto recibido» en el bloque de pago (precargado con la suma); aviso «Sobran $100 → quedan como saldo a favor de X»; bloqueo si recibido < suma | `PaymentBlock.tsx` + `lib/cobrosYPagos.ts` (lógica pura y pruebas) | `payment.monto_recibido` opcional (zod) → `crear_lote_con_excedente` | **Sí** (RPC interna + RPC pública + envoltura; posible índice) | Ensayo en el gemelo con `ROLLBACK`; auditoría de plata; `migrations:check` |
| **F2 · Varios y hermanas** | «Varios atletas» **solo genera** (no cobra), así que lo que falta es el **pago de existentes**: mostrar en el diálogo el reparto («Sobran $5.500: $2.750 a cada una») y probar el excedente de punta a punta | `PagarExistentesPanel.tsx` | — (la RPC familiar ya reparte) | No | Pruebas de §7 |
| **F3 · Visibilidad** | «Tiene $X de saldo a favor» siempre visible en el modal; aplicar a un artículo con un clic (`aplicar_saldo_a_favor`); saldo de la familia informativo; vista de saldos por escuela con origen y consumo | `CobrosYPagosModal.tsx`, `AplicarSaldoAFavorDialog` | lectura acotada con `.in()` | No | QA en escuela de prueba |

Reglas de ejecución (CLAUDE.md del repo): **una sola sesión aplica migraciones** (cada DDL recarga el esquema de PostgREST y la base es una sola para dev, stg y prod); `types.ts` se regenera **una sola vez, al final del lote**; no usar `list_tables`, `get_advisors` ni listados de funciones como sondeo (consultar `pg_proc` / `pg_policies` por nombre); aplicar por una vía con rastro, no pegando SQL en el editor; verificar después con `npm run seguridad:invariantes`.

## 6. Riesgos

| Riesgo | Por qué importa | Mitigación |
|---|---|---|
| **Doble acreditación con comprobante** | `create_charge_batch` no fija el GUC; si el modal nuevo declara un excedente **y** se sube comprobante, el trigger podría acreditar el mismo sobrante por la lectura del comprobante. **No está probado**: hoy los pagos del lote pasan `pending → paid` y el trigger corre en `awaiting_approval → paid`, así que probablemente no dispara, pero hay que demostrarlo. | La envoltura fija el GUC (D-SF4 a); prueba específica §7 n.º 7. |
| **Saldo por deportista, no por familia** | Si la mamá paga de más por Valeria, parte queda a nombre de Manuela y una hermana **no** puede usar el saldo de la otra. | D-SF1 (a) + vista informativa de familia en F3 + aplicación manual eligiendo la hermana. |
| **La mora no se cubre con saldo** | `_ajuste_calcular` trabaja sobre `list − descuento`; el recargo queda fuera. | Se mantiene; documentarlo en el aviso del modal. |
| **No hay devolución de plata** | Solo existe `_libro_revertir_saldo_a_favor` (revierte el crédito). | Fuera de alcance; si hace falta devolver efectivo, es un flujo aparte. |
| **Pago a medias** | Alternativa de dos pasos deja «pagado sin saldo» si falla el segundo. | Envoltura atómica (recomendada). |
| **Reintentos** | Doble clic o reenvío. | `grupo_registro` determinista + `ya_registrado` sin ajustes nuevos. |

## 7. Pruebas obligatorias

1. **Exacto** (recibido = suma): nada de saldo, igual que hoy.
2. **Mayor** (recibido > suma): un ajuste `saldo_a_favor` por el excedente; el cobro en `paid`; el artículo **conserva su precio**.
3. **Menor** (recibido < suma): rechazo `recibido_menor`; nada escrito.
4. **Reintento** con el mismo `grupo_registro`: `ya_registrado`, **sin ajustes nuevos**.
5. **Excedente impar** ($5.501, dos hermanas): $2.751 a la ancla y $2.750 a la otra; **una hermana con dos cobros cuenta una vez**.
6. **Aislamiento:** admin de otra escuela, coach, acudiente y anónimo → 42501; cobros de dos escuelas → `cobro_ajeno`; cobros de dos familias → `familia_distinta`.
7. **Sin doble acreditación:** pago con comprobante adjunto + excedente declarado → **un** crédito, no dos.
8. **Consumo:** el siguiente cobro de mensualidad de cada hija se descuenta con su parte; en un artículo, solo con `aplicar_saldo_a_favor` y con el flag de Dreamers.
9. **Concurrencia:** dos administradores sobre el mismo cobro → uno gana, el otro `cobro_no_pagable`.
10. **Simulación con sesión de admin y `ROLLBACK` en el gemelo** (`set_config('request.jwt.claims', …)`), antes de tocar producción; después `npm run seguridad:invariantes` y `proacl` verificado.
11. Pantalla: aviso de reparto, bloqueo del botón con recibido < suma, texto de éxito.

## 8. Pendiente de ti

Aprobar o ajustar **D-SF1…D-SF4** (mi recomendación está en la tabla de §3) y la enmienda de `cobros-multiples.md` §7.3. Con eso escribo la migración y la dejo ensayada en el gemelo; **aplicarla a la base compartida** sigue necesitando tu OK aparte y una sola sesión.
