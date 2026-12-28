# Plan maestro — Dreamers: cobros, pagos y banco de horas (diciembre 2026)

**Fecha:** 2026-12-11 · **Rama:** solo `develop` · **Estado:** plan para aprobación. Sin migraciones aplicadas, sin escrituras a la base desde este documento.
Fuente: lista de soporte de Dreamers + pruebas del 11-dic (pago de hermanas con un comprobante) + revisión de specs y código vivo.

Specs relacionados: [`saldo-a-favor-desde-cobros-y-pagos.md`](specs/saldo-a-favor-desde-cobros-y-pagos.md) · [`adjuntar-soporte-a-pago-registrado.md`](specs/adjuntar-soporte-a-pago-registrado.md) · [`pago-hermanas-un-comprobante.md`](specs/pago-hermanas-un-comprobante.md) · [`cobros-multiples.md`](specs/cobros-multiples.md).

## 1. Ya hecho (en `origin/develop`)

| Qué | Commit |
|---|---|
| Selector de mes del modal ya no se aplasta («D…») en V1 y V2 | `6ac7f783`, `1cafab38` |
| Pagar desde «Varios atletas» cobros que ya existen, con un solo comprobante y descuento de hermanos | `ca1c4ff4` |
| Botón principal «Pagar <mes> de estas N» visible | `0fc294f4` |
| Subir soporte de la transferencia en ese pago; la confirmación ya no desaparece | `a82cd787` |
| Descuento de hermanos de Dreamers en **[5, 10]** (dato en BD) | escritura autorizada |
| Ventanas de llegada 25/30 min (dato en BD) | ya aplicado |

## 2. Pendientes

Tamaño: S = horas · M = ~1 día · L = varios días. «Mig.» = requiere migración (una sola sesión la aplica).

| # | Pendiente | Estado | Tamaño | Mig. | Dependencia / decisión | Orden | Responsable |
|---|---|---|---|---|---|---|---|
| P1 | **Adjuntar soporte a un pago ya registrado** (historial) | Spec escrita; sin UI | M | Revisar spec (probable no) | Tu «sí» a la acción en el historial | 1 | Agente FE + BFF |
| P2 | **Mensaje de confirmación** del pago (texto/estado «sin soporte») | Falta saber cuál mensaje | S | No | Decisión U2 | 1 | Agente FE |
| P3 | **Saldo a favor desde Cobros y pagos** (recibido > cobrado) | Spec escrita | L | **Sí** | Decisiones D-SF1…D-SF4 | 2 (F1 tras OK) | Una sesión de migraciones + agente FE |
| P4 | Mostrar el reparto del excedente en el pago de existentes | Diseñado en F2 del spec | S | No | Va con P3 | 3 | Agente FE |
| P5 | Visibilidad del saldo («Tiene $X») y aplicar a artículo con un clic | Diseñado en F3 | M | No | Tras P3 | 4 | Agente FE |
| P6 | **Fecha de pago correcta** de Manuela y Valeria (hoy 5-nov) | Registrados 11-dic sin soporte | S | No (corrección de datos) | Decisión U1; escritura con tu orden | 1 | Yo, con tu orden |
| P7 | **Vigencia desde hoy** al pagar un mes vencido (`fn_extend_enrollment_on_payment_paid` extiende desde HOY en rolling) | Sin decidir | M | **Sí** | Decisión U4 | 3 | Sesión de migraciones |
| P8 | **Anular lote revierte ajustes** (`annul_charge_batch` ↔ `payment_adjustments`) | Sin verificar | S (verificar) | Quizá | Primero medir | 2 | Agente de auditoría (solo lectura) |
| P9 | **Amira**: inscripción por error / pago de noviembre | Sin decidir | S | No | Decisión U3 | 2 | Yo, con tu orden |
| P10 | Horas por incapacidad y «pagar el mes siguiente» | Por definir con Dreamers | M | Posible | Tu reunión de mañana | 4 | Por definir |
| P11 | 2 cargos de sobretiempo de banco de horas por $371.813 | Sin decidir | S | No | Decisión U5 | 2 | Yo, con tu orden |
| P12 | Botón «Dar horas sin cobro» | Pedido | S–M | No (RPC `grant_hour_bank_minutes` existe) | — | 4 | Agente FE |
| P13 | Campo **IVA** | Sin diseño | M | Posible | Tu reunión de mañana | 5 | Por definir |
| P14 | Recargo 5 % por mora | **Se queda APAGADO** hasta terminar de probar (tu orden) | — | No | Reactivar solo cuando lo pidas | — | — |
| P15 | Confirmar que el mensaje de «última clase» está desplegado en Render | Sin verificar | S | No | — | 2 | Yo (solo lectura) |
| P16 | **Torniquete**: bloqueo real en sitio | Grande; depende de hardware | L | Posible | Tu reunión de mañana | 6 | Aparte |
| P17 | Alquiler de espacios | Sin diseño | M–L | Sí | Tu reunión de mañana | 6 | Aparte |

Puntos 1 y 2 de la lista de Dreamers («no entiendo qué hay que hacer»): se ven **mañana en detalle**, no se tocan hoy.

## 3. Decisiones que necesito de ti

| # | Pregunta | Recomendación |
|---|---|---|
| **U1** | ¿Qué fecha llevan los pagos de Manuela y Valeria: **5-nov**, **9-nov** o **11-dic**? Cambia el historial y la caja del día. | La fecha en que la mamá **realmente transfirió** (la del comprobante). |
| **U2** | ¿Qué mensaje de confirmación hay que ajustar? | Dime cuál (el del modal, el de WhatsApp o el correo). |
| **U3** | Amira: ¿la inscripción fue un error y el pago de noviembre es real? | Mirar su ficha con vos antes de borrar nada. |
| **U4** | Pagar un mes vencido en rolling: ¿la vigencia corre desde **hoy** o desde donde quedó? | Desde donde quedó, si el club no quiere regalar ni quitar días. |
| **U5** | Los 2 sobretiempos ($371.813): ¿se cobran, se perdonan o se dan como horas? | Decidirlo con la escuela. |
| **U6** | Saldo a favor: D-SF1…D-SF4 del spec | Las recomendaciones del spec §3. |
| **U7** | ¿Construyo ya «Adjuntar soporte» en el historial? | Sí; es lo que dejó a Edan sin poder subirlo. |

## 4. Reglas de ejecución

1. **Solo `develop`.** Nunca `main`.
2. **Migraciones: una sola sesión**, plan aprobado antes, ensayo en el gemelo con `ROLLBACK`, `npm run migrations:new`, vía con rastro; `types.ts` una vez al final; después `npm run seguridad:invariantes`.
3. **Sin sondeos al catálogo** (`list_tables`, `get_advisors`, listados de funciones): consultar `pg_proc`/`pg_policies` por nombre.
4. **Agentes en paralelo solo sobre archivos distintos** y siempre en worktree propio; nunca dos agentes tocando DDL.
5. **Plata:** cada cambio pasa auditoría adversarial antes de subir; escrituras sobre datos de clientes solo con tu orden explícita.
6. **Commit con `--only`** de lo propio (el índice es compartido con otras sesiones); no borrar `index.lock`.
7. Agrupar los push (cupo de Vercel).

## 5. Orden de ejecución propuesto

- **Ola 1 (sin migración, en paralelo):** P1 (con tu «sí»), P2 (cuando me digas cuál), P8 y P15 (solo lectura), P6/P9/P11 (cuando decidas).
- **Ola 2 (migración):** P3 F1 tras aprobar el spec; la migración la aplica **una** sesión; P7 si decides U4.
- **Ola 3:** P4, P5 sobre lo que dejó la Ola 2.
- **Ola 4+:** P10, P12, P13, P16, P17 después de la reunión de mañana.
