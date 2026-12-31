# Expansión multipaís: cobrar y operar en otros países

Estado: **BORRADOR para aprobar. Sin código ni migraciones.** Fecha: 2026-12-30.
Hermanos: `pasarela-bold-y-adaptador-de-proveedores.md` (patrón de adaptador), `pasarela-bold-plan-de-migraciones.md`, `pasarela-efipay.md`, `i18n-ingles-portugues.md`.

## 1. Objetivo

Que una escuela de cualquier país de Latam, España o EE. UU. entre, elija su país, conecte una pasarela sin ayuda nuestra y cobre en su moneda y en su idioma. Meta comercial: salir a buscar escuelas fuera de Colombia y que el producto no sea el obstáculo.

Decisiones del dueño (2026-12-30):
1. **El idioma va primero.**
2. Cobertura amplia de pasarelas, pero con pocas integraciones que cubran mucho (ver §3), no las ~30 de Controla Club.
3. Todo al alcance de cualquier escuela, sin trámites con nosotros: conexión por cuenta propia.
4. SportMaps como ecosistema donde estén esas escuelas.

## 2. Punto de partida (verificado 2026-12-30)

| Tema | Hoy |
|---|---|
| País / moneda / zona horaria de la escuela | **No existen** en `schools` (solo `city`). `currency: 'COP'` fijo en ~67 sitios; `es-CO` en ~400 |
| Pasarelas | Wompi y Mercado Pago en producción; Bold con enum y columnas aplicados (F3-F5 pendientes); Efipay con cliente puro y sandbox E0, sin cablear |
| Adaptadores | `bff/src/services/pasarelas/` tiene `wompi.ts` y `mercadopago.ts` |
| Tipo de proveedor | `payment_provider` es un **enum** (wompi, mercadopago, bold): cada pasarela nueva exige `ADD VALUE` |
| Formulario de llaves | Atado a `wompi` y `mercadopago` (`payment-providers.routes.ts`) |
| Idioma | Sin capa de traducción; `<html lang="es">` fijo; sin preferencia de idioma por persona ni escuela |
| Fiscal | Factura electrónica (Factus/DIAN) solo Colombia |
| WhatsApp | 28 plantillas de Meta, una lengua cada una |

## 3. Pasarelas del alcance inicial

| Pasarela | Países | Rol | Conexión de la escuela |
|---|---|---|---|
| Mercado Pago | CO, AR, BR, CL, MX, PE, UY | Pilar de Latam; ya integrada | OAuth (ya existe `connect_method`) |
| Wompi + Bold | CO | Colombia (clientes actuales) | Llaves (Wompi), llaves (Bold) |
| dLocal Go | 13 países, entre ellos BO, EC, PY, UY, PE | Rellena donde MP y Stripe no llegan | Credenciales de comercio [VERIFICAR si hay OAuth] |
| Stripe | MX, ES, US y Europa | Europa y EE. UU. | Stripe Connect (OAuth) |
| PayPal | ~12 países | Respaldo global en USD | Credenciales o PayPal Commerce [VERIFICAR] |

Países cubiertos: CO, MX, BR, AR, CL, PE, UY, EC, BO, PY, ES, US. Flojos: Venezuela y parte de Centroamérica; ahí queda **pago manual con comprobante** (ya existe) hasta que una escuela real pida otra pasarela.

No entran por ahora (se integran a pedido de una escuela real, sobre el catálogo de §4.2): PayU Latam, PlacetoPay, Kushki, Flow/Webpay, Conekta, Tilopay, VEXPay y el resto de la lista de Controla Club.

## 4. Diseño

### 4.1 Base multipaís en la escuela
- `schools.country` (ISO-3166 alfa-2), `schools.currency` (ISO-4217) y `schools.timezone`. Default `CO` / `COP` / `America/Bogota` para que ninguna escuela actual cambie.
- Una sola función de formato de dinero y fecha que lee la escuela. Se migran los ~67 `COP` fijos y los `es-CO`, por oleadas, no de un golpe.
- Regla: el idioma de la persona no cambia la moneda de la escuela.

### 4.2 Catálogo de pasarelas como datos
- Tabla `payment_gateway_catalog` (proveedor, países, monedas, métodos, llaves requeridas, método de conexión, estado `disponible` / `a_pedido`). `text + CHECK`, no enum nuevo.
- Migrar `payment_provider` de enum a `text + CHECK` o mantener el enum y agregar valores: decisión en el plan de migración (el enum existente tiene filas vivas en `payments`).
- El formulario de conexión se arma desde el catálogo; sumar una pasarela deja de ser tocar el formulario y el BFF a mano.

### 4.3 Adaptador por pasarela
Mismo contrato `AdaptadorPasarela` de la spec de Bold: `crearCobro`, validar y procesar webhook, consultar estado, reembolso. Dos adaptadores nuevos (`stripe.ts`, `dlocal.ts`) más `paypal.ts`, `bold.ts` y `efipay.ts`. Núcleo común: no se copia `handleSchoolPayment` por pasarela.

### 4.4 Conexión sin ayuda nuestra
- Asistente «Conectar pasarela» por país: muestra solo las pasarelas de su país y su moneda, con OAuth cuando exista.
- Validación al guardar: la llave se prueba contra la API de la pasarela y se avisa si es de prueba o producción.
- Botón «Pedir» para las pasarelas `a_pedido`, que deja el pedido registrado.

### 4.5 Idioma
Sigue `i18n-ingles-portugues.md`. Orden: capa de traducción y preferencia de idioma por persona; español neutro; portugués de Brasil; inglés. Etiquetas de estado salen de funciones únicas, nunca del valor crudo.

### 4.6 Fiscal y legal por país
- Factura electrónica: solo Colombia hoy. Fuera de Colombia, el cobro se registra sin factura electrónica; se documenta por país qué exige la autoridad.
- Términos y política de datos por país (la Política aún no puede afirmar IP/versión hasta cerrar `legal_acceptances` 0.3).
- Plantillas de WhatsApp: una por idioma, creadas y aprobadas en Meta.

## 5. Fases

| Fase | Qué | Depende de |
|---|---|---|
| **F0** | Plan de migración de país/moneda/zona; catálogo de pasarelas; verificar cobertura real de dLocal Go, Stripe y PayPal (países, aceptan escuelas deportivas, OAuth, comisiones) | Aprobar esta spec |
| **F1** | Capa de idioma y preferencia por persona; español neutro; formato único de dinero y fecha | F0 |
| **F2** | Cerrar Colombia: Bold F3-F5 y cablear Efipay; probar el adaptador con 4 pasarelas | F0 |
| **F3** | Mercado Pago multipaís (AR, BR, CL, MX, PE, UY): moneda por sitio, credenciales y webhooks por país | F0, F1 |
| **F4** | Stripe (Connect), luego dLocal Go, luego PayPal | F0, F3 |
| **F5** | Portugués de Brasil e inglés; plantillas de WhatsApp por idioma | F1 |
| **F6** | Asistente de conexión autoservicio y página pública por país | F3, F4 |

El idioma (F1) y la base (F0) son lo primero; F2 puede correr en paralelo porque es solo Colombia.

## 6. Reglas que aplican (CLAUDE.md)

- Plan de migración antes de código; revisar policies línea por línea antes de aplicar.
- **Una sola sesión aplica migraciones** y `types.ts` se regenera una vez al final del lote (la base es una sola y el Disk IO es limitado).
- Migraciones nuevas por `npm run migrations:new`, con `GRANT EXECUTE` y `search_path` en cada RPC.
- Secretos de pasarela cifrados (`payment-crypto`), nunca devueltos al frontend.
- Pruebas de caracterización de Wompi y MP antes de tocar el núcleo.
- Dev de Mercado Pago apunta a PRODUCCIÓN: no probar cobros reales ahí.

## 7. Riesgos

- Cada país suma tributos y reglas locales (retenciones, facturación, protección de datos) que no resuelve la pasarela.
- Aprobación comercial de cada pasarela puede tardar semanas (cuentas, KYC, aprobación de Meta para plantillas): arrancarla temprano.
- Una pasarela que no acepta el rubro o la comisión inviabiliza la oferta en un país: por eso F0 verifica antes de construir.
- Tamaño del refactor de idioma (~1.000 textos y ~870 formatos fijos): por oleadas con un gate que impida volver a escribir `COP` o `es-CO` directo.

## 8. Decisiones pendientes

1. País de salida comercial (propuesta: México o Perú por Mercado Pago, o Brasil si pesa el idioma).
2. ¿Enum a `text + CHECK` o `ADD VALUE`? Se resuelve en el plan de migración de F0.
3. Quién abre las cuentas de comercio de SportMaps ante dLocal, Stripe y PayPal si hace falta una cuenta de plataforma, y a nombre de qué entidad.
4. Cuántos idiomas en la primera salida (español neutro solo, o más portugués).
