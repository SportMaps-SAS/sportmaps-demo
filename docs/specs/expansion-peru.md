# Expansión a Perú: pasarelas, comprobantes SUNAT, datos personales y formato

Estado: **BORRADOR de investigación (F0 de `expansion-multipais.md`). Sin código ni migraciones.**
Fecha de lectura de TODAS las fuentes: **2026-12-30** (salvo que se indique otra).
Hermanos: `expansion-multipais.md`, `expansion-mexico.md` (misma estructura y misma matriz), `pasarela-bold-y-adaptador-de-proveedores.md`, `i18n-ingles-portugues.md`.

## 0. Cómo leer este documento

- Cada hecho lleva su URL. Solo se usó documentación oficial o fuente primaria; lo que no salió de ahí va marcado.
- **[VERIFICAR]** = no se pudo confirmar en fuente oficial (la página bloqueó la lectura, no lo dice, o la única fuente es de terceros). Nada marcado así se debe tratar como cierto.
- **[TERCERO]** = cifra o afirmación de una fuente que no es el proveedor ni la autoridad (blogs, prensa, guías). Solo orienta.
- No se abrió ninguna cuenta, no se enviaron formularios, no se usó ninguna credencial, no se contactó a nadie.
- **Límites de la lectura (dilo tal cual):**
  - `mercadopago.com.pe/costos-de-uso` y `mercadopago.com.pe/ayuda/...` respondieron **403**. Las comisiones de Mercado Pago NO se leyeron en la fuente oficial.
  - `paypal.com/pe/...` (tarifas) respondió **403**. La tarifa de PayPal sale del PDF oficial global de tarifas (`paypalobjects.com`), que sí se pudo leer.
  - `cpe.sunat.gob.pe` (conceptos generales, PSE) respondió **403**; `www.gob.pe` (noticia de SUNAT, ANPD, Minjus) respondió **418**; `congreso.gob.pe` (texto del DS 016-2024-JUS) respondió **404**; `lpderecho.pe` respondió **403**. Lo que se dice de esas páginas viene de resúmenes de búsqueda sobre ellas y va como [VERIFICAR].
  - `stripe.com/en-pe` y la página de Checkout Pro "recibir pagos" dieron **404**.
  - Las resoluciones de SUNAT (`sunat.gob.pe/legislacion/superin/2026/...pdf`) se leyeron bajando el PDF; la RS 000075-2026 se pudo leer completa, la RS 000143-2026 no.
- Esto no es asesoría fiscal ni legal. Lo fiscal y lo legal se confirma con contador y abogado peruanos antes de salir.

## 1. Punto de partida en SportMaps

Verificado en el repo el 2026-12-30:

| Tema | Hoy |
|---|---|
| Adaptador de Mercado Pago | `bff/src/services/pasarelas/mercadopago.ts` es una política (`PoliticaCobroEscuela`) sobre `pagos-escuela.core.ts`. Guarda `payment_provider='mercadopago'`, `provider_reference`, `provider_transaction_id`. Sin protección de doble pago, no devuelve 500 si falla el UPDATE (decisión previa). |
| Moneda | `formatoMontoSobrepago` usa `toLocaleString('es-CO')` y el signo `$` fijos (línea 27); COP fijo en ~67 sitios (`expansion-multipais.md` §2). Para Perú saldría `$` en vez de `S/`. |
| Conexión | Mercado Pago ya se conecta por OAuth. |
| Fiscal | Solo Colombia (Factus/DIAN). |
| País/moneda/zona | No existen en `schools` todavía. |

Consecuencia: igual que en México, no hay nada que construir hasta que existan `schools.country/currency/timezone` (F0) y la capa de formato (F1). Una diferencia de fondo con México: aquí **Stripe no aplica** (§2.2), así que el abanico real de pasarelas es más corto.

## 2. Pasarelas

### 2.1 Mercado Pago (Perú)

| Tema | Hallazgo | Fuente |
|---|---|---|
| Cuenta propia de la escuela | La documentación oficial leída no lista los requisitos de alta. Guías de terceros dicen que la cuenta personal se abre con DNI y la de negocio con **RUC** (RUC 10 = persona natural con negocio; RUC 20 = persona jurídica; para jurídica: ficha RUC, DNI del representante, partida registral de SUNARP). **[TERCERO][VERIFICAR en la app]** | https://kom.pe/requisitos-para-afiliarte-a-una-pasarela-de-pago-en-peru-por-marca/ · https://kom.pe/como-vender-en-mercado-libre-peru-requisitos-cuenta-y-boleta/ |
| Métodos | **Checkout Pro**: tarjeta de crédito/débito, cuenta Mercado Pago y **Yape**. **Checkout API (sitios web)**: tarjetas, Yape, **PagoEfectivo ATM** y **PayCash**; en apps móviles solo tarjetas. PagoEfectivo/PayCash **no** aparecen en Checkout Pro. Transferencias bancarias: no aparecen. | https://www.mercadopago.com.pe/developers/es/docs/checkout-pro/payment-methods · https://www.mercadopago.com.pe/developers/es/docs/checkout-api-orders/payment-methods |
| Yape: cómo funciona | El comprador genera un **OTP en la app Yape**; el frontend lo convierte en token y el backend crea la order (`payment_method.id = yape`, `type = debit_card`, código de área 51). **El token es de un solo uso**: hay que generar uno por intento. Tope por transacción de **S/ 500, S/ 900 o S/ 2,000 según el límite que el usuario configuró en su app Yape**. En modo automático el pago es síncrono y, si se aprueba, no se cancela: se reembolsa. Recurrencia: la página no la trata. Que la integración Yape funcione con las credenciales OAuth del vendedor: la página solo habla del Access Token de la aplicación **[VERIFICAR]**. | https://www.mercadopago.com.pe/developers/es/docs/checkout-api-orders/payment-integration/websites/yape |
| Yape: límites generales | Un resumen de búsqueda sobre la ayuda oficial (403 al leerla directo) dice tope S/ 2,000 y mínimo S/ 1. **[VERIFICAR]** | https://www.mercadopago.com.pe/ayuda/monto-minimo-maximo-medios-de-pago_2491 |
| Aviso sobre APIs | La documentación de Mercado Pago indica que las funciones nuevas estarán **solo en la API de Orders**. Hoy nuestro adaptador usa el modelo de preferencias de Checkout Pro: antes de construir, decidir si Perú se hace sobre Orders. **[VERIFICAR el alcance real]** (dato de un resumen de búsqueda sobre la documentación oficial). | https://www.mercadopago.com.pe/developers/es/reference/online-payments/checkout-pro-orders/overview |
| Moneda | **PEN**: el ejemplo de respuesta de Yape trae `currency: PEN` y `country_code: PER`. Que acepte USD: no se encontró. **[VERIFICAR]** | página de Yape arriba |
| Conexión a plataforma | OAuth *authorization code*: el código dura **10 minutos y es de un solo uso**; el `refresh_token` dura **6 meses**; PKCE opcional. La página no restringe por país. Es el mismo mecanismo que ya usamos. | https://www.mercadopago.com.pe/developers/es/docs/security/oauth/introduction |
| Comisión para la plataforma | `marketplace_fee` en `/checkout/preferences` con las credenciales del vendedor obtenidas por OAuth. La página describe un **monto**, aunque un encabezado dice "porcentaje" (**[VERIFICAR unidad]**); el ejemplo usa `currency_id: ARS`; no lista países. La comisión de MP se descuenta primero del vendedor y luego la del marketplace del saldo restante. Existe también la variante de Checkout API (`application_fee`). **[VERIFICAR que aplique en PE y en qué moneda]** | https://www.mercadopago.com.pe/developers/es/docs/checkout-pro/how-tos/integrate-marketplace · https://www.mercadopago.com.pe/developers/es/docs/checkout-api/how-tos/integrate-marketplace (solo aparece en resultados de búsqueda, no se leyó) |
| Comisiones publicadas | La página oficial (403) no se leyó. Un blog dice **3.49 % o 3.29 %** según cuándo quieras el dinero, **más S/ 1.00 fijo por venta**, y que Yape paga la comisión completa igual que una tarjeta. **[TERCERO][VERIFICAR]**. No usar en oferta comercial. | https://kom.pe/comisiones-de-mercado-pago-en-peru-cuanto-te-descuenta-por-venta/ |
| Liquidación | Según el mismo blog: "al instante" o en **14 días** con comisión menor. **[TERCERO][VERIFICAR]** | https://kom.pe/plazos-de-abono-de-pasarelas-en-peru-cuando-llega-tu-dinero/ |
| Webhooks y firma | Header `x-signature` con formato `ts=...,v1=...`, validado con la clave secreta de "Tus integraciones". La página **no detalla** el algoritmo ni la cadena firmada ("basada en HMAC"): ya lo implementa el adaptador de Colombia; **[VERIFICAR que sea idéntico en PE]**. Respuesta 200/201, espera 22 s, reintento cada 15 min. Tópicos: `payment`, `mp-connect`, `topic_chargebacks_wh`, `topic_merchant_order_wh`, entre otros. | https://www.mercadopago.com.pe/developers/es/docs/your-integrations/notifications/webhooks |
| Reembolsos | Yape y Orders: endpoint de refund de la order (ver arriba). Reembolso de PagoEfectivo/PayCash: no se encontró. **[VERIFICAR]** | página de Yape |
| Sandbox | Cuentas de prueba: una por app automática, hasta 15; el país se elige al crear y no cambia; vendedor y comprador del mismo país; saldo ficticio y tarjetas de prueba. La página **no lista los países**, así que que Perú esté disponible no está confirmado en ella; tampoco menciona Yape en pruebas (hay una guía aparte). **[VERIFICAR]** | https://www.mercadopago.com.pe/developers/es/docs/checkout-pro/additional-content/your-integrations/test/accounts |
| Restricciones de rubro | No se encontró política de rubros prohibidos para educación/deportes. **[VERIFICAR]** | — |

Notas propias:
- **Yape no sirve para una mensualidad mayor al tope del usuario** (S/ 500 por defecto es una de las tres opciones; no se sabe cuál trae de fábrica). Producto debe ocultar Yape o avisar cuando el monto lo supere, igual que en México con OXXO.
- **Yape exige un OTP nuevo por cobro**: no hay cobro automático mensual por Yape en Mercado Pago. Importa para el débito automático (hoy `autopay: null` en MP).
- **Riesgo ya conocido**: el ambiente dev de MP apunta a PRODUCCIÓN (`expansion-multipais.md` §6). Para Perú: credenciales y cuentas de prueba PE separadas.
- El `refresh_token` caduca a los 6 meses: renovar con tarea programada.

### 2.2 Stripe (Perú): **no opera, se descarta**

| Tema | Hallazgo | Fuente |
|---|---|---|
| Disponibilidad | La página oficial de países de Stripe, leída el 2026-12-30, lista en Latinoamérica **solo Brasil y México**; Perú no aparece. (El resumen de lectura es de la herramienta; **[VERIFICAR]** abriendo la lista a mano.) | https://stripe.com/global |
| Corroboración | Guías de terceros dicen que Stripe no tiene presencia directa en Perú y que un comercio peruano lo usa solo con una entidad extranjera (por ejemplo, una sociedad en EE. UU. por Atlas), con obligaciones fiscales de dos países. **[TERCERO]** Una página de una constituyente de empresas afirma lo contrario; es material promocional y no se acepta. | https://www.global66.com/blog/?p=18580 · https://www.zenind.com/help/post/how-to-open-a-stripe-account-in-peru-a-practical-guide-for-founders-using-a-us-company |
| Lectura fallida | `stripe.com/en-pe` dio 404 (no existe página local de Perú). | https://stripe.com/en-pe |

Conclusión: para una escuela peruana con RUC **no se puede abrir cuenta Stripe ni conectarla por Connect**. Se descarta para Perú. Reabrir solo si la lista oficial cambia. Esto deja el alcance de cinco en tres pasarelas reales (§2.5).

### 2.3 dLocal Go (Perú)

| Tema | Hallazgo | Fuente |
|---|---|---|
| Producto | dLocal Go es el autoservicio para pymes; es **distinto** de la API empresarial (`docs.dlocal.com`). La documentación de Perú que se leyó es la **empresarial**. No mezclar. | https://dlocalgo.com · https://docs.dlocal.com/docs/peru |
| Cuenta propia | Perú figura entre los países donde se puede cobrar local e internacional. La lista de documentos/KYC (RUC, persona natural vs jurídica) **no se encontró**. **[VERIFICAR]** La API empresarial exige que el pagador envíe **DNI (8 dígitos) o RUC (11)**. | https://dlocalgo.com/en/coverage · https://docs.dlocal.com/docs/peru |
| Métodos (API empresarial, Perú) | Tarjetas Visa/Mastercard/Amex/Diners (mín. S/ 5; Diners S/ 1; reembolsos sí); **PagoEfectivo** (mín. S/ 5; vence hasta 5 días; reembolso sí); **BCP** transferencia (mín. S/ 5; 5 días); **Payvalida** transferencia; **Yape** de un cobro (mín. S/ 1; vence en 20 min; reembolso total/parcial hasta 365 días); **Yape Recurring** (cobro tokenizado `ON_DEMAND`, el token no vence hasta cancelar; hay que ofrecer cancelación al usuario); **LigoPay** (QR + transferencia). **Plin no aparece.** Qué subconjunto expone dLocal Go: **[VERIFICAR]**. | https://docs.dlocal.com/docs/peru |
| Límites Yape | **S/ 2,000 por transacción y S/ 2,000 por día.** Código de rechazo 319 si se pasa. Un usuario tiene una sola inscripción Yape recurrente activa. | https://docs.dlocal.com/docs/peru |
| Moneda | Moneda local **PEN**, 2 decimales. Algunos métodos permiten cobrar en **USD** con `currency_to_charge: "USD"` (BCP lo soporta; varía por método y requiere hablar con su equipo). La facturación de dLocal Go a la escuela puede ir en USD (ficha de Shopify, **[TERCERO]**). | https://docs.dlocal.com/docs/peru · https://apps.shopify.com/dlocal-go-credit-cards |
| Conexión a plataforma | Credenciales por escuela (API Key y Secret Key), sandbox separado. **No se encontró OAuth ni modelo de plataforma** para dLocal Go; la página comercial menciona "split" sin describirlo. Para cobrarle comisión a las escuelas haría falta acuerdo con dLocal. **[VERIFICAR]** | https://helpcenter.dlocalgo.com/en/articles/7339130-where-do-i-get-the-credentials-to-integrate-with-dlocal-go |
| Comisiones | La página de cobertura (leída) no da cifras por método: "sin costo de alta ni mensualidad; comisión por transacción, reembolso o liquidación menor a USD 10". No se encontró tarifa de Perú. Un PDF hospedado por PromPerú menciona ~5.4 % + fija sin atarlo claramente a dLocal: **no usar [TERCERO]**. | https://dlocalgo.com/en/coverage |
| Liquidación | Tarjeta: hasta 7 días a la cuenta dLocal Go; transferencia/efectivo: 3 días; retiro al banco hasta 48 h hábiles. (La página no distingue Perú; menciona PIX, que es de Brasil: **[VERIFICAR]** que aplique.) | https://dlocalgo.com/en/coverage |
| Webhooks y firma | (API empresarial) HMAC-SHA256: se recalcula con `x-login`, `secretKey`, el header `X-date` y el cuerpo, y se compara con el header `Signature`. Responder 200; si no, reintenta **cada hora durante 7 días**; recomienda idempotencia por `id` u `order_id`. Que dLocal Go haga lo mismo: **[VERIFICAR]**. | https://docs.dlocal.com/reference/verifications-notifications · https://docs.dlocal.com/docs/peru |
| Reembolsos | API empresarial: sí en tarjetas, PagoEfectivo, BCP y Payvalida; Yape total/parcial hasta 365 días. En dLocal Go: **[VERIFICAR]**. | https://docs.dlocal.com/docs/peru |
| Contracargos | Soportados en las seis tarjetas de la tabla. | https://docs.dlocal.com/docs/peru |
| Sandbox | Sí en dLocal Go (llaves y modo Sandbox separados). | https://helpcenter.dlocalgo.com/en/articles/7834541-install-dlocal-go-test-mode-redirect-checkout |
| Restricciones de rubro | No se encontraron. **[VERIFICAR]** | — |

### 2.4 PayPal (Perú)

| Tema | Hallazgo | Fuente |
|---|---|---|
| Cuenta propia | Perú aparece en la lista oficial de mercados de la tabla de tarifas. Requisitos de KYC en PE (RUC, natural/jurídica): no leídos (la página `paypal.com/pe/...` dio 403). **[VERIFICAR]** | https://www.paypalobjects.com/marketing/ua/OA/merchant-fees/es-ROW-102826.pdf |
| Métodos | Saldo/cuenta PayPal y tarjetas. Yape, PagoEfectivo, Plin: no se encontraron. **[VERIFICAR]** | — |
| Moneda | PEN/USD: **no confirmado**. La tabla de tarifas habla de "comisión fija" por moneda sin que se haya podido leer la fila de Perú. **[VERIFICAR]** | PDF de tarifas |
| Conexión a plataforma | **Complete Payments** (multiparte) requiere formulario y aprobación de PayPal. En su página, Perú **solo figura en el desplegable de países del formulario**, lo que no prueba disponibilidad. Sin esto solo llaves por escuela. **[VERIFICAR]** | https://developer.paypal.com/docs/multiparty/ |
| Comisiones publicadas | Perú está en el grupo con **5.40 % + comisión fija** para recibir transacciones nacionales y para internacionales. Con aprobación de PayPal y volumen mensual recibido: 0.01–3,000 USD = 5.40 %; 3,000.01–10,000 = 4.90 %; 10,000.01–100,000 = 4.70 %; más de 100,000 = 4.40 % (todas + fija). Micropagos: 6.50 % + fija. La cifra de la fija y la fecha del PDF no se pudieron leer. **[VERIFICAR]** | PDF de tarifas |
| Liquidación | No leída. **[VERIFICAR]** | — |
| Webhooks y firma | API de verificación o CRC32; reintentos hasta 25 veces en 3 días (documentación global). | https://developer.paypal.com/api/rest/webhooks/ |
| Reembolsos / Sandbox | Sí por `/v2/payments/captures/{id}/refund`; sandbox de PayPal. | https://developer.paypal.com/docs/multiparty/ |
| Restricciones de rubro | No revisadas. **[VERIFICAR]** | — |

### 2.5 Contraste: las locales dominantes y si el alcance de cinco basta

Lectura corta, sin profundizar. Solo para decidir si falta algo.

| Actor | Qué se leyó | Fuente |
|---|---|---|
| **Culqi** (pasarela peruana) | Integración por plugins, API y SDKs; tarjetas crédito/débito, **Yape**, **PagoEfectivo**, billeteras con QR, **Cuotéalo** (cuotas sin tarjeta, BCP); cargos únicos, one-click, órdenes de pago y **suscripciones**; tarjetas de prueba. Webhooks, requisitos de afiliación y comisiones: **no aparecen** en la página leída. Un blog pone a Culqi entre 2.99 % y 3.99 % para Yape según plan **[TERCERO]**. | https://docs.culqi.com/es/documentacion/ |
| **Izipay** | Portal de desarrolladores con tarjeta, QR, link de pago, Apple Pay, **Yape** (OTP, máximo S/ 2,000), **Plin Interbank** (solo SDK web) y **dispersión de fondos**. Credenciales: código de comercio, clave de API para sesión y clave Hash para la firma. Plugins Magento, VTEX, WooCommerce. Algunas páginas tienen más de un año. | https://developers.izipay.pe/web-core/ · https://developers.izipay.pe/credentials/ |
| **Niubiz** | No se encontró su documentación en la búsqueda; sin lectura. **[VERIFICAR]** | — |
| **Yape / Plin (billeteras)** | Yape Empresa: comisión de **2.95 %** a comercios afiliados desde mayo de 2024; sin afiliar no se cobra pero hay topes y un umbral mensual de recepción de 5 UIT (S/ 25,750 según la nota). **[TERCERO]**: prensa que cita al BCP. No se encontró una API pública de Yape Empresa: lo que existe es Yape **dentro** de pasarelas. | https://larepublica.pe/economia/2024/05/06/yape-cobra-comision-de-295-quienes-y-que-transaccciones-no-pagaran-este-costo-extra-atmp-233646 |

**¿Es suficiente el alcance de cinco?** Para Perú, con matices:
- Stripe no existe → quedan **Mercado Pago, dLocal Go y PayPal**. Solo Mercado Pago tiene un modelo de plataforma que ya conocemos (OAuth + `marketplace_fee`).
- El método que más pesa en Perú (Yape, con PagoEfectivo detrás) lo cubre Mercado Pago (Yape en Checkout Pro; PagoEfectivo solo por Checkout API) y dLocal (API empresarial, también Yape recurrente).
- **Falta una local** como segunda opción real y como respaldo si MP rechaza a una escuela: **Culqi** (suscripciones, PagoEfectivo, Yape) e **Izipay** (Plin y dispersión de fondos, útil para repartir comisión a plataforma). No hay que construirlas ahora; sí **evaluar su modelo de plataforma/split** en P0. Recomendación: no ampliar a más de una local.

## 3. Perú-específico

### 3.1 Comprobantes electrónicos SUNAT

Lo confirmado:

- El **Sistema de Emisión Electrónica (SEE)** de SUNAT incluye el SEE-SOL, el SEE-Del contribuyente, el SEE-Facturador SUNAT (SFS) y el **SEE-Operador de Servicios Electrónicos (OSE)**, creados por la RS 300-2014/SUNAT y reguladas por las RS 188-2010, 097-2012, 182-2016 y 117-2017. Fuente primaria (texto leído completo): https://www.sunat.gob.pe/legislacion/superin/2026/000075-2026.pdf (considerandos).
- **Quién queda obligado a emitir electrónicamente** (RS 000075-2026/SUNAT, Lima, **29 de abril de 2026**): quien se inscribe en el RUC y opta por el Régimen MYPE Tributario, el Régimen Especial o el Régimen General del impuesto a la renta es designado emisor electrónico **desde el día de su inscripción en el RUC** (antes era desde el tercer mes), y quien deja de ser Nuevo RUS, desde el primer día del mes siguiente; siempre que deba emitir factura, boleta, nota de crédito o de débito. Deben usar el SIRE (registros de ventas y compras electrónicos) desde que adquieren la obligación de llevarlos. (misma fuente, artículos 1, 3 y 4)
- **Vigencia**: un diario oficial reporta que la norma rige desde el **1 de junio de 2026** y "elimina la marcha blanca" (https://elperuano.pe/noticia/296489-sin-marcha-blanca-sunat-exige-facturacion-electronica-desde-el-primer-dia, resumen de búsqueda, no leído). **[VERIFICAR]**
- **Ojo para no confundir**: la RS 000143-2026/SUNAT (publicada 2026-07-31) pospone al 2027 otra resolución, la RS 000048-2026, que trata de servicios aeroportuarios, documentos de atribución y nuevos emisores del SEE. **No es la que obliga a una escuela**; se anota para que nadie la cite por error. Fuente: https://www.elperuano.pe/noticia/301487-sunat-amplia-plazos-para-implementar-nuevas-reglas-de-emision-electronica-conoce-las-nuevas-fechas
- **OSE y PSE**: un resumen de búsqueda sobre las páginas de SUNAT dice que el **PSE** presta servicios al emisor en su nombre y firma con su propio certificado, y que el **OSE** comprueba que el comprobante cumpla las condiciones; los comprobantes validados por OSE con constancia "Aceptado" valen para todo efecto. **[VERIFICAR]** (las páginas `cpe.sunat.gob.pe` dieron 403). https://cpe.sunat.gob.pe/aliados/pse · https://cpe.sunat.gob.pe/aliados/ose · https://cpe.sunat.gob.pe/informacion_general/operador_servicios_electronicos

Lo que **no** se pudo confirmar (y es lo que más importa):
- **Si una escuela deportiva concreta está obligada** y con qué documento (boleta o factura) depende de su régimen tributario y de si está en Nuevo RUS (donde hay reglas distintas). **[VERIFICAR con contador]**
- **Si el pago por una pasarela emite el comprobante**: en la documentación leída de Mercado Pago, dLocal Go y PayPal **no apareció** función de emitir comprobante SUNAT de la escuela al padre. Se debe asumir que **no** y que hace falta un OSE/PSE o un proveedor que lo integre. No se evaluaron proveedores, precios ni contratos. **[VERIFICAR]**

**Impacto frente a Factus/DIAN**

| Eje | Colombia (Factus/DIAN) | Perú (SUNAT) |
|---|---|---|
| Quién emite | La escuela, vía nuestra integración | La escuela, con **su RUC** (y su clave SOL o un OSE/PSE que lo haga); hay que decidir si SportMaps guarda credenciales (riesgo alto) o la escuela las carga en el proveedor |
| Datos del cliente | Documento del tercero | DNI o RUC del padre/pagador; si pide factura, RUC. Captura previa obligada (la API de dLocal ya pide DNI/RUC del pagador) |
| Documentos | Facturas y notas | Factura, boleta, notas de crédito y débito electrónicas; registro de ventas por SIRE (lo lleva la escuela) |
| Qué cambia en el producto | — | Un adaptador fiscal nuevo (`SUNAT`), captura de DNI/RUC, UI de "solicitar factura", estados del comprobante |

Recomendación: igual que en México, **no bloquear la salida con comprobantes**. P1 cobra y registra; el comprobante es fase propia (P5) y, mientras, la escuela factura fuera de SportMaps, dicho de forma explícita en el onboarding.

### 3.2 IGV 18 %

- La tasa total del IGV es **18 %**. SUNAT indica que desde 2026 la composición cambia (la Ley 32387, según un resumen de búsqueda, sube el Impuesto de Promoción Municipal y baja la tasa "pura" sin mover el 18 % total); las páginas leídas no coinciden entre sí en la composición (15.5 % + 2.5 % vs. 16 % + 2 %). Para el precio al padre solo importa el total. **[VERIFICAR composición]** https://orientacion.sunat.gob.pe/3053-concepto-tasa-y-operaciones-gravadas-igv-empresas · https://emprender.sunat.gob.pe/principales-impuestos/impuesto-general-las-ventas-igv/impuesto-general-las-ventas
- **Enseñanza**: SUNAT lista como inafecta la transferencia de bienes y prestación de servicios de universidades, institutos superiores y demás centros educativos "exclusivamente para sus fines propios", y aclara que no todo servicio de una institución educativa es inafecto, solo el "servicio educativo". Un informe antiguo de SUNAT (2013) sobre instituciones deportivas pide opinión técnica del IPD. **Para una academia deportiva privada no se encontró criterio**; un blog dice que un curso sin ser institución educativa tributa. **[TERCERO][VERIFICAR con contador]**. SUNAT: las exoneraciones de los Apéndices I y II rigen hasta el **31-dic-2028** (https://orientacion.sunat.gob.pe/3054-02-operaciones-exoneradas-o-inafectas-y-renuncia-a-la-exoneracion).
- Producto: decidir si el precio mostrado al padre incluye IGV y quién lo define (la escuela decide precios). No inferir de aquí que está exenta o gravada.

### 3.3 Protección de datos personales y menores

- Rige la **Ley 29733** y su **nuevo reglamento, DS 016-2024-JUS**, publicado el **30 de noviembre de 2024**, que reemplaza al DS 003-2013-JUS. El reglamento lo impulsa la Dirección General que ejerce la **Autoridad Nacional de Protección de Datos Personales (ANPD)**, del Ministerio de Justicia. Tiene 135 artículos. Fuentes (resumen de búsqueda; el texto oficial no se pudo abrir): https://www.gob.pe/institucion/anpd/normas-legales/6554453-16-2024-jus · https://www.gob.pe/institucion/minjus/noticias/1067368-ejecutivo-aprueba-nuevo-reglamento-de-la-ley-de-proteccion-de-datos-personales · https://www.elperuano.pe/noticia/266995-minjusdh-el-lunes-31-regira-nuevo-reglamento-de-ley
- **Vigencia**: las fuentes se contradicen (un análisis dice 30 de marzo y El Peruano titula "el lunes 31"; el año es 2025). **[VERIFICAR fecha y plazo de adecuación]**.
- **Menores**: según una nota oficial del Minjus, el reglamento exige políticas de privacidad en lenguaje sencillo para recabar el consentimiento de **mayores de 14**; un formato de terceros dice que bajo 14 se requiere consentimiento de quien ejerce la patria potestad o tutela y que de 14 a 18 pueden consentir por sí mismos. **[TERCERO][VERIFICAR el artículo en el texto oficial]**. Regla de SportMaps que sí aplica: **menores siempre bajo su acudiente**; el producto trata datos de niños (nombre, edad, fotos, a veces salud), así que el consentimiento lo da el acudiente aunque el adolescente tenga 14 o más, y se registra en `legal_acceptances`.
- **Lo que no se pudo leer y va al abogado**: inscripción de bancos de datos ante la ANPD, notificación de incidentes, oficial de datos, contrato de encargo y **flujo transfronterizo** (nuestro BFF está en Oregón y la base en São Paulo, fuera de Perú), datos sensibles/de salud y sanciones. **[VERIFICAR con abogado]**
- Rol: la escuela es la responsable y SportMaps el encargado; falta el contrato de encargo y definir lo que reciben las pasarelas.
- Aviso de privacidad propio para Perú, en es-PE. `legal_acceptances` sigue en 0.2; la 0.3 con modal está pendiente.

### 3.4 Formato: es-PE, PEN, zona horaria

- Locale `es-PE`, moneda `PEN`, símbolo `S/`. Cómo lo formatea `Intl` en Node (coma de miles, punto decimal, espacio tras `S/`) **[VERIFICAR con la versión de Node del BFF y del navegador]**: se prueba con el formateador de F1, no a mano. Nunca `es-CO` fijo (`expansion-multipais.md` §4.1).
- **Zona horaria**: Perú usa `America/Lima`, **UTC-5 todo el año, sin horario de verano** desde 1994 (la última regla de horario de verano en tzdata es de 1994). Fuente: https://data.iana.org/time-zones/tzdb/southamerica. Una zona única simplifica frente a México, pero `schools.timezone` sigue siendo por escuela (decisión de F0).
- Pagos en USD: no confirmado en Mercado Pago; en dLocal solo por método (BCP) y con su equipo. Para la primera salida se asume **solo PEN**.
- Mínimos y máximos por método (tarjeta S/ 5 en dLocal; Yape S/ 1 a S/ 2,000 con tope por usuario; PagoEfectivo mín. S/ 5): validar el monto antes de ofrecer el método.

### 3.5 WhatsApp

- El código `es_PE` **existe** en la lista oficial de idiomas de plantillas de Meta (junto a `es_CO`, `es_MX`, entre otros). https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates/supported-languages
- Cada plantilla tiene un solo idioma; cada traducción es otra plantilla y cuenta contra el límite (hoy hay 28 en una sola lengua); Meta no traduce (https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates/).
- Decidir si basta el español neutro ya aprobado o hace falta variante peruana (vocabulario: "pensión", "mensualidad", "boleta", "yapear"). Precio por conversación en Perú y política de números: **[VERIFICAR]**. Los textos de pago dicen «recibido», nunca «aprobado».

## 4. Matriz comparativa

Leyenda: Sí = confirmado en fuente oficial leída; No = confirmado que no; **?** = [VERIFICAR].

| Criterio | Mercado Pago PE | Stripe PE | dLocal Go PE | PayPal PE |
|---|---|---|---|---|
| Cuenta propia de escuela | Sí; RUC según terceros (?) | **No opera** | Sí; requisitos ? | Sí; requisitos ? |
| Tarjeta | Sí | — | Sí (API empresarial) | Sí |
| Yape | Sí (Checkout Pro y API; tope S/ 500/900/2,000 según el usuario) | — | Sí (API empresarial; recurrente también; Go ?) | No encontrado |
| PagoEfectivo | Solo por Checkout API | — | Sí (API empresarial); Go ? | No encontrado |
| Plin | No encontrado | — | No encontrado | No encontrado |
| Transferencia | No encontrada | — | BCP y Payvalida (empresarial) | No |
| PEN | Sí | — | Sí | ? |
| USD | ? | — | Algunos métodos, con su equipo | ? |
| Conexión de la escuela a la plataforma | OAuth (ya existe) | — | Llaves API; OAuth no encontrado | Complete Payments (disp. PE ?) o llaves |
| Comisión para SportMaps | Sí (`marketplace_fee`, unidad y PE ?) | — | No documentado | Sí (PLATFORM_FEES; PE ?) |
| Comisión publicada | 3.49 / 3.29 % + S/ 1 [TERCERO] | — | no encontrada | 5.40 % + fija (sube a 4.90–4.40 % por volumen, con aprobación) |
| Liquidación | Instantánea o 14 días [TERCERO] | — | Tarjeta hasta 7 días; efectivo/transf. 3 días (?) | ? |
| Webhooks y firma | `x-signature` (HMAC); reintento cada 15 min | — | HMAC-SHA256 con `Signature` (empresarial); cada hora por 7 días | API de verificación; 25 reintentos en 3 días |
| Reembolsos | Order/refund; PagoEfectivo ? | — | Sí (empresarial; Yape hasta 365 días) | Sí |
| Sandbox | Cuentas de prueba (hasta 15; PE ?) | — | Sí | Sí |
| Rubro educación/deportes | ? | — | ? | ? |
| Comprobante SUNAT | No encontrado | — | No encontrado | No encontrado |

## 5. Recomendación: qué va primero en Perú

**Primero Mercado Pago. Segunda opción a evaluar: una local (Culqi o Izipay), no dLocal Go. dLocal Go tercero, PayPal al final. Stripe descartado.**

1. **Mercado Pago**: ya está integrado y conectado por OAuth; cubre tarjeta y Yape en Checkout Pro con una sola conexión; es el único con modelo de plataforma conocido. Pendientes: moneda/país por sitio, credenciales de prueba PE, validar la comisión real, y decidir si Perú se construye sobre Orders (la propia documentación lo empuja) o sobre preferencias. Si se quiere PagoEfectivo, hay que usar Checkout API, con integración distinta a la actual.
2. **Una local (Culqi o Izipay)**: son las que cubren Yape, PagoEfectivo/Plin y suscripciones o dispersión en el mercado, y son el respaldo natural si Mercado Pago rechaza a una escuela. Se evalúa en P0 su modelo de plataforma (split) antes de comprometer un adaptador.
3. **dLocal Go**: la documentación de dLocal Go es delgada (sin firma, sin OAuth, sin tarifa de Perú), aunque la API empresarial es rica (Yape recurrente, PagoEfectivo, BCP). Solo sube si hace falta Yape recurrente o si dLocal ofrece un acuerdo de plataforma.
4. **PayPal**: comisión publicada más alta (5.40 % + fija), moneda y Complete Payments sin confirmar. Solo como respaldo para pagos del exterior.

Decisión del dueño aún abierta: el país de salida (`expansion-multipais.md` §8.1). Si Perú se elige, MP sale con menor fricción y los comprobantes se difieren.

## 6. Fases sugeridas para Perú

| Paso | Qué | Depende de |
|---|---|---|
| P0 | Cerrar los [VERIFICAR] con la lista de §8 (sandbox, contador, abogado) y evaluar el modelo de plataforma de Culqi/Izipay | Aprobar esta spec |
| P1 | Base: `schools.country/currency/timezone` y formato `es-PE`/`PEN`/`America/Lima` por escuela | F0 y F1 de multipaís |
| P2 | Mercado Pago PE: sitio, credenciales de prueba, Yape, webhooks, validación de monto por método (tope Yape), decisión Orders vs preferencias | P1 |
| P3 | Avisos legales: aviso de privacidad PE, aceptación registrada, menores (acudiente) | revisión de abogado |
| P4 | Segunda pasarela local (Culqi o Izipay) si P0 confirma modelo de plataforma | P2 |
| P5 | Comprobantes SUNAT vía OSE/PSE: captura de DNI/RUC, adaptador fiscal, solicitud de factura/boleta | contador y elección de proveedor |
| P6 | dLocal Go y PayPal a pedido | P4 |

## 7. Riesgos

- **Fiscal**: sin comprobante integrado, la escuela emite fuera de SportMaps; desde 2026 el nuevo contribuyente es emisor electrónico desde su inscripción. Si el padre pide factura y no hay flujo, la escuela vive el producto como incompleto. Medio-alto.
- **Credenciales fiscales (clave SOL/certificado)**: si SportMaps las guarda, se vuelve objetivo de seguridad. Alto; que las custodie el OSE/PSE.
- **Yape**: OTP por cobro (sin cobro automático), tope por usuario de S/ 500/900/2,000 y reembolso en vez de cancelación; afecta mensualidades altas, mora y recordatorios.
- **Una sola pasarela con modelo de plataforma**: si Mercado Pago rechaza a una escuela o cambia comisiones, no hay alternativa inmediata (Stripe no opera).
- **Datos de menores**: la regla de edad (14) viene de terceros y de una nota de prensa; no darla por cierta sin el texto oficial. Medio.
- **Transferencia transfronteriza** (BFF en Oregón, base en São Paulo): sin revisión legal. Medio.
- **Comisiones** de Mercado Pago, dLocal Go y la fija de PayPal no verificadas en lectura directa: no usarlas en la landing ni en la oferta.
- **Mercado Pago dev apunta a producción**: probar cobros reales por error.
- **Orders vs preferencias**: construir sobre una API que Mercado Pago deja de ampliar puede obligar a rehacer.
- **KYC de la escuela**: RUC 10 vs 20 y cuenta bancaria a nombre correcto pueden retrasar el alta. [TERCERO]
- **Norma que cambia rápido**: SUNAT emitió varias resoluciones en 2026 y pospuso otras; revisar vigencia antes de cada fase.

## 8. Lista de verificación en sandbox y con terceros

Mercado Pago PE
- [ ] Crear cuenta de prueba vendedor y comprador de **Perú** (confirmar que el país esté disponible); autorizar por OAuth y ver el webhook `mp-connect`.
- [ ] Cobro con tarjeta y con Yape (OTP) en Checkout Pro; confirmar `payment.status` y llegada del webhook.
- [ ] Yape: probar los topes S/ 500, 900 y 2,000, el rechazo por tope y el reembolso (automático no se cancela).
- [ ] PagoEfectivo y PayCash por Checkout API: vencimiento, confirmación diferida, reembolso.
- [ ] Firma `x-signature` con la clave de Perú (misma cadena firmada que Colombia).
- [ ] `marketplace_fee`: ¿monto o porcentaje? ¿en PEN? ¿se acredita a nuestra cuenta?
- [ ] ¿Perú se hace sobre Orders o preferencias? ¿La comisión de plataforma funciona en Orders?
- [ ] Renovación del `refresh_token` antes de los 6 meses.
- [ ] Tabla de comisiones real y plazos de liberación (la página dio 403).
- [ ] Requisitos de alta de la escuela (RUC 10/20, documentos) en la app.

dLocal Go
- [ ] Documentos del alta y tiempos; si pide RUC.
- [ ] Qué métodos de Perú expone de verdad (Yape, PagoEfectivo, BCP, Plin).
- [ ] Firma y reintentos de las notificaciones de dLocal Go (no solo de la API empresarial).
- [ ] Tarifa real de Perú y moneda de facturación a la escuela.
- [ ] Modelo de plataforma/split y Yape recurrente.

PayPal PE
- [ ] ¿Complete Payments está disponible para plataformas con escuelas en Perú?
- [ ] ¿PEN soportado? Comisión fija real y plazo de liquidación.
- [ ] Flujo de reembolso con partner fee.

Locales (contraste)
- [ ] Culqi e Izipay: modelo de plataforma o dispersión, comisiones, webhooks y firma, requisitos de afiliación; Niubiz, no evaluado.

Fiscal, legal y WhatsApp (con terceros)
- [ ] Contador: ¿qué comprobante debe emitir una escuela deportiva (por régimen/Nuevo RUS)? IGV en clases deportivas (inafecto vs gravado); registro por SIRE.
- [ ] Contador/OSE-PSE: elegir proveedor, custodia de credenciales, costo por comprobante.
- [ ] Abogado: texto del DS 016-2024-JUS (menores, edad, vigencia, adecuación), inscripción de bancos de datos, incidentes, oficial de datos, contrato de encargo, transferencia transfronteriza.
- [ ] Meta: política de números y precios para Perú; variante `es_PE` frente al español neutro.
- [ ] Formato `S/` y separadores con `Intl` en las versiones de Node y navegadores que usamos.

## 9. Decisiones pendientes

1. Confirmar Perú como primer país o preferir México/Brasil (`expansion-multipais.md` §8.1).
2. Si se abre una segunda pasarela local (Culqi o Izipay) y cuál; quién abre la cuenta de plataforma.
3. Comprobantes SUNAT: si SportMaps los asume (con OSE/PSE y custodia de credenciales) o los deja a la escuela en la primera salida.
4. Mercado Pago en Perú: construir sobre Orders o sobre preferencias; si se incluye PagoEfectivo (Checkout API).
5. Política de Yape: ocultarlo o avisar sobre el tope; si se ofrece pago recurrente por Yape (solo con dLocal empresarial).
6. Español neutro vs variante es-PE en textos y plantillas de WhatsApp.
7. Si el precio al padre se muestra con IGV incluido y quién lo define (la escuela).
