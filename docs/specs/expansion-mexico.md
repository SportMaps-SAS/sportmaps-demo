# Expansión a México: pasarelas, CFDI, datos personales y formato

Estado: **BORRADOR de investigación (F0 de `expansion-multipais.md`). Sin código ni migraciones.**
Fecha de lectura de TODAS las fuentes: **2026-12-30** (salvo que se indique otra).
Hermanos: `expansion-multipais.md`, `pasarela-bold-y-adaptador-de-proveedores.md`, `i18n-ingles-portugues.md`.

## 0. Cómo leer este documento

- Cada hecho lleva su URL. Solo se usó documentación oficial o fuente primaria.
- **[VERIFICAR]** = no se pudo confirmar en fuente oficial (la página bloqueó la lectura, no lo dice, o la única fuente es de terceros). Nada marcado así se debe tratar como cierto.
- **[TERCERO]** = cifra o afirmación que viene de una fuente que no es la del proveedor ni la autoridad. Solo orienta.
- No se abrió ninguna cuenta, no se enviaron formularios y no se usó ninguna credencial.
- Límite de la lectura: `mercadopago.com.mx` respondió **403** a la lectura automática en las páginas de costos, de cuenta y de comisiones. Las cifras de Mercado Pago salen de un resumen de búsqueda sobre sus páginas oficiales, no de la lectura directa; por eso van como [VERIFICAR].
- Esto no es asesoría fiscal ni legal. Lo fiscal y lo legal se confirma con contador y abogado mexicanos antes de salir.

## 1. Punto de partida en SportMaps

Verificado en el repo el 2026-12-30:

| Tema | Hoy |
|---|---|
| Adaptador de Mercado Pago | `bff/src/services/pasarelas/mercadopago.ts` es una **política** (`PoliticaCobroEscuela`) sobre el núcleo `pagos-escuela.core.ts`. Guarda `payment_provider='mercadopago'`, `provider_reference`, `provider_transaction_id`. |
| Moneda | `formatoMontoSobrepago` usa `toLocaleString('es-CO')` y el signo `$` fijos; la moneda COP está fija en ~67 sitios (`expansion-multipais.md` §2). |
| Conexión | Mercado Pago ya se conecta por OAuth (`connect_method`). |
| Fiscal | Solo Colombia (Factus/DIAN). |
| País/moneda/zona | No existen en `schools` todavía. |

Consecuencia: para México no hay nada que construir en MP hasta que existan `schools.country/currency/timezone` (F0) y la capa de formato (F1). Conductas heredadas de MP (sin protección de doble pago, no devuelve 500 si falla el UPDATE) se mantienen por decisión previa; en México se debe decidir si se adoptan las protecciones de Wompi antes de cobrar dinero real.

## 2. Pasarelas

### 2.1 Mercado Pago (México)

| Tema | Hallazgo | Fuente |
|---|---|---|
| Cuenta propia de la escuela | Requiere RFC. Pueden abrirla persona física, persona física con actividad empresarial (PFAE) y persona moral. Persona física: RFC, identificación oficial vigente, contacto. Persona moral: RFC, ID del representante legal, correo, teléfono; puede pedir acta constitutiva, poder notarial, beneficiarios finales y comprobante de domicilio. Pide Constancia de Situación Fiscal; razón social y código postal deben coincidir exactamente con el SAT. Verificación de identidad: 24 a 72 horas hábiles según su blog. **[VERIFICAR en la app]**: fuente es el blog de marketing de MP, no documentación técnica. | https://www.mercadopago.com.mx/blog/requisitos-cuenta-empresa-mercado-pago · https://www.mercadopago.com.mx/cuenta-negocio |
| Métodos (Checkout Pro, MX) | Tarjetas de crédito y débito, **transferencia SPEI**, **OXXO**, Paycash, Citibanamex, Santander, BBVA Bancomer, cuenta Mercado Pago y Meses sin Tarjeta. Pago como invitado sin cuenta MP. 3DS 2.0. Opciones de cuotas personalizables en el botón. | https://www.mercadopago.com.mx/developers/es/docs/checkout-pro/payment-methods |
| MSI (meses sin intereses) | La documentación leída solo dice que las "opciones de cuotas" son configurables; **no se confirmó qué plazos MSI hay ni quién asume el costo**. [VERIFICAR] | misma página |
| CoDi / DiMo | No aparecen en la lista de métodos de Checkout Pro. [VERIFICAR] | misma página |
| Moneda | MXN (cuentas de prueba se crean con país fijo). | https://www.mercadopago.com.mx/developers/es/docs/checkout-pro/additional-content/your-integrations/test/accounts |
| Conexión a plataforma | OAuth *authorization code* (devuelve `access_token` y `refresh_token`); el código dura **10 minutos y es de un solo uso**; el `refresh_token` dura **6 meses**; PKCE opcional. Es el mismo mecanismo que ya usamos. | https://www.mercadopago.com.mx/developers/es/docs/security/oauth/introduction |
| Comisión para la plataforma | Sí: con credenciales OAuth del vendedor, `marketplace_fee` en `/checkout/preferences` (Checkout Pro) o `application_fee` en `/payments` (Checkout API). La comisión de MP se descuenta primero del vendedor y luego la del marketplace del saldo restante. La página titula "porcentaje" pero describe un monto: [VERIFICAR unidad]. No lista países ni límites: [VERIFICAR que aplique en MX]. | https://www.mercadopago.com.mx/developers/es/docs/checkout-pro/how-tos/integrate-marketplace |
| Comisiones publicadas | Resumen de búsqueda sobre la página oficial de Link de pago MX: tarjeta de crédito **3.49 %** (dinero al instante), **3.19 %** (7 días), **2.95 %** (30 días), más **$4.00 MXN fijos + IVA**. IVA solo sobre la comisión. **[VERIFICAR]**: no se pudo abrir la página (403). Point usa otra tabla (3.50 % base). | https://www.mercadopago.com.mx/herramientas-para-vender/link-de-pago · https://www.mercadopago.com.mx/blog/comisiones-point-mercado-pago-mexico |
| Liquidación | Depende del plazo elegido (instantáneo, 7 o 30 días según la tabla anterior). [VERIFICAR para Checkout Pro de plataforma y para OXXO/SPEI] | ídem |
| Webhooks y firma | Header `x-signature` con formato `ts=<timestamp>,v1=<firma>` y header `x-request-id`; la clave secreta sale de "Tus integraciones > Webhooks"; no caduca. La página **no detalla** el algoritmo exacto ni la cadena firmada (solo "basada en HMAC"): ya lo implementa nuestro adaptador de Colombia; [VERIFICAR que sea idéntico en MX]. Respuesta esperada 200/201, tiempo de espera 22 s, reintento cada 15 min. Tópico `mp-connect` avisa vinculación/desvinculación OAuth. | https://www.mercadopago.com.mx/developers/es/docs/your-integrations/notifications/webhooks |
| Reembolsos | Checkout Pro expone "una sola API para crear, consultar, cancelar y reembolsar". Reembolsos de OXXO/SPEI: [VERIFICAR]. | https://www.mercadopago.com.mx/developers/es/docs/checkout-pro/payment-methods |
| Sandbox | Cuentas de prueba: una por app automática, hasta 15; el país se elige al crear y no cambia; vendedor y comprador del mismo país; hay saldo ficticio y tarjetas de prueba. Con las credenciales de prueba basta para validar. | https://www.mercadopago.com.mx/developers/es/docs/checkout-pro/additional-content/your-integrations/test/accounts |
| Restricciones de rubro | No se encontró política de rubros prohibidos de MP MX para educación/deportes. [VERIFICAR] | — |

Notas propias:
- **Riesgo operativo ya conocido**: el ambiente dev de MP apunta a PRODUCCIÓN (`expansion-multipais.md` §6). Para México se necesitan credenciales de prueba separadas y cuentas de prueba MX.
- Un solo token OAuth por escuela: el `refresh_token` caduca a los 6 meses, hay que renovarlo antes (tarea programada, no a mano).

### 2.2 Stripe (México)

| Tema | Hallazgo | Fuente |
|---|---|---|
| Cuenta propia | Stripe tiene cuentas con ubicación México y acepta OXXO y MSI en ellas. Los requisitos exactos de alta (RFC, persona física vs moral, CLABE, documentos) **no se pudieron leer**: la página de soporte dio 404. [VERIFICAR] | https://docs.stripe.com/payments/oxxo |
| Métodos | Tarjetas; **OXXO** (voucher de 32 dígitos; mín. 10 MXN, máx. 10,000 MXN; MXN; vence por defecto a 5 días, configurable de 1 a 7); **transferencia bancaria** (aparece en la tabla de precios; página de documentación de SPEI no encontrada: [VERIFICAR]); **MSI** (ver abajo). CoDi/DiMo: no aparecen. [VERIFICAR] | https://docs.stripe.com/payments/oxxo · https://stripe.com/mx/pricing |
| MSI | Tarjetas de crédito emitidas en México, de consumo (no corporativas), MXN, emisores soportados. Planes 3, 6, 9, 12 meses (y 18 y 24 según emisor). Mínimos por defecto: 300 / 600 / 900 / 1,200 / 1,800 / 2,400 MXN. Recibes el monto completo menos la comisión; el banco cobra al cliente. Hay un **cargo adicional por plan** (ver tabla de precios locales). Soporta Connect: la plataforma define la configuración por defecto de las conectadas y las Standard pueden cambiarla. Reembolsos, disputas y pagos recurrentes: sí. | https://docs.stripe.com/payments/mx-installments |
| Moneda | MXN. | ídem |
| Conexión a plataforma | **Stripe Connect**. Para cuentas nuevas Stripe recomienda crear la cuenta Standard con la API y mandar al usuario por **Account Links** (onboarding hospedado). OAuth sigue vigente "para extensiones o apps que necesitan acceso a una cuenta existente" (`read_write`, `state`, código de un solo uso que vence en 5 minutos; `access_token` y `refresh_token` marcados como **deprecados**: se usa el header `Stripe-Account` con la llave de la plataforma). La página advierte que, para plataformas nuevas, Stripe prefiere Accounts v2 / controller properties. [VERIFICAR qué camino conviene a SportMaps]. | https://docs.stripe.com/connect/standard-accounts · https://docs.stripe.com/connect/oauth-reference |
| Comisión para la plataforma | Sí (Connect). Cobro a conectadas: "Stripe fija precios a tus usuarios" = sin costo para la plataforma; "tú fijas precios" = **MXN 35.00 por cuenta activa al mes + 0.25 % del volumen transferido + MXN 12.00 por transferencia enviada**. El detalle de `application_fee_amount` en cargos directos no se leyó: [VERIFICAR]. | https://stripe.com/mx/pricing |
| Comisiones publicadas | Tarjetas nacionales e internacionales **3.6 % + MXN 3.00**; transferencia bancaria **MXN 7.00 + IVA**; OXXO **4 % + MXN 3.00**; Subscriptions 0.7 %; Invoicing 0.4 %; reembolsos de tarjeta sin costo (no devuelven la comisión original). IVA sobre tarjeta y OXXO: la página no lo dice. [VERIFICAR] Cargo por MSI: [VERIFICAR]. | https://stripe.com/mx/pricing |
| Liquidación | Cuentas nuevas en México: **7 días naturales**; pasa a **3 días hábiles** por defecto cuando califica (puede no pasar por riesgo). Primer pago: 7 a 14 días tras el primer cobro en vivo. Mínimo de pago 10 MXN. OXXO: hasta T+4 (martes a jueves se liquida el lunes siguiente; viernes a lunes, el miércoles). La plataforma puede fijar `delay_days` en conectadas. | https://docs.stripe.com/payouts · https://docs.stripe.com/payments/oxxo |
| Webhooks y firma | Header `Stripe-Signature` con `t=` y `v1=` (HMAC-SHA256 sobre `"<t>.<cuerpo crudo>"` con el secreto `whsec_`); tolerancia por defecto 5 min en las librerías; necesita el cuerpo **sin modificar** (cuidado con el `express.json()` del BFF); reintentos hasta 3 días con backoff exponencial en vivo; no garantiza orden de eventos; hay que deduplicar por id de evento. Para Connect se registra un destino de **cuentas conectadas** además del de la plataforma. | https://docs.stripe.com/webhooks |
| Reembolsos | Tarjeta y MSI: totales y parciales. **OXXO: no se puede reembolsar ni hay contracargo** (hay que acreditar al cliente por otro proceso). | https://docs.stripe.com/payments/oxxo · https://docs.stripe.com/payments/mx-installments |
| Sandbox | Modo de prueba/sandbox con CLI (`stripe listen`, `stripe trigger`); sandbox reintenta 3 veces en pocas horas. | https://docs.stripe.com/webhooks |
| Restricciones de rubro | Educación, escuelas y clubes deportivos **no aparecen** como restringidos ni prohibidos (la lista dice no ser exhaustiva). Sí prohíbe "negative option membership clubs" (membresías con cobro automático de opción negativa) y pruebas gratis con precios poco claros: afecta cómo redactamos las suscripciones/mensualidades recurrentes. Prohibidos para México incluyen cobranza de deudas, servicios de inversión, telemedicina, entre otros. | https://stripe.com/legal/restricted-businesses |

OXXO prohíbe ciertos MCC (software 6538, marketing directo, etc.) pero no educación ni deportes en la lista leída (https://docs.stripe.com/payments/oxxo).

### 2.3 dLocal Go (México)

| Tema | Hallazgo | Fuente |
|---|---|---|
| Producto | dLocal Go es la plataforma de autoservicio de dLocal para pymes y comercios. Es **distinto** de la API empresarial de dLocal (`docs.dlocal.com`): no mezclar documentación. | https://dlocalgo.com |
| Cuenta propia | México aparece como país donde se puede cobrar; un negocio con sede en México puede vender local e internacional. Alta "en 2 pasos"; **no se encontró la lista de documentos/KYC** (RFC, persona física vs moral). [VERIFICAR] | https://helpcenter.dlocalgo.com/en/articles/7229140-in-which-countries-can-i-sell-with-dlocal-go · https://dlocalgo.com |
| Métodos | En la API empresarial de dLocal para México: tarjetas Visa, Mastercard, Amex, Carnet (crédito y débito; mín. 1 MXN; reembolsos, recurrencia y contracargos), **OXXO** (mín. 1 MXN; vence a 10 o 12 días según proveedor), **SPEI** (vence a 1 día), **CoDi QR y CoDi push** (vence a 5 días), Mercado Pago, Kueski Pay, DiDi Paga Después, domiciliación. **MSI: no aparece**. Qué subconjunto expone dLocal Go: [VERIFICAR]. | https://docs.dlocal.com/docs/mexico |
| Moneda | Cobra en MXN el comprador; **la facturación de dLocal Go a la escuela puede ir en USD** (fuente: ficha de Shopify, [TERCERO]). [VERIFICAR] | https://apps.shopify.com/dlocal-go-credit-cards |
| Conexión a plataforma | Credenciales por escuela: **API Key y Secret Key** (panel > Integraciones > "API Integration"); credenciales y ambiente Sandbox separados. **No se encontró OAuth ni modelo de plataforma documentado** para dLocal Go; la página comercial menciona "split de pagos" sin describirlo. Una plataforma que cobre comisión a las escuelas necesitaría acuerdo con dLocal. [VERIFICAR] | https://helpcenter.dlocalgo.com/en/articles/7339130-where-do-i-get-the-credentials-to-integrate-with-dlocal-go |
| Comisiones | La página de cobertura leída directamente solo dice "sin costo de alta ni mensualidad; se cobra comisión por transacción, reembolso o liquidación menor a USD 10", sin cifras por método. Un resumen de búsqueda dio para México tarjetas USD 0.20 + 2.49 %, efectivo USD 0.20 + 2.99 %, transferencia USD 0.20 + 2.49 %, sin impuestos (IVA 16 %). **Las dos lecturas no coinciden: tratar las cifras como [VERIFICAR].** | https://dlocalgo.com/en/coverage |
| Liquidación | Tarjeta: **hasta 7 días** a la cuenta dLocal Go; transferencia/efectivo: **3 días**; retiro al banco: hasta 48 horas hábiles. | https://dlocalgo.com/en/coverage |
| Webhooks y firma | No se encontró artículo de dLocal Go sobre firma. En la API empresarial la firma se recalcula con `X-Login`, fecha y cuerpo con la clave secreta y se compara con el header `Signature`. Que dLocal Go haga lo mismo: [VERIFICAR]. | https://docs.dlocal.com/reference/verifications-notifications |
| Reembolsos | API empresarial: sí para tarjetas, SPEI y CoDi; OXXO por Payout Link previa habilitación. En dLocal Go: [VERIFICAR]. | https://docs.dlocal.com/docs/mexico |
| Sandbox | Sí: llaves y modo "Sandbox" separados; hay instalación de prueba para checkout con redirección. | https://helpcenter.dlocalgo.com/en/articles/7834541-install-dlocal-go-test-mode-redirect-checkout |
| Restricciones de rubro | No se encontraron. [VERIFICAR] | — |

### 2.4 PayPal (México)

| Tema | Hallazgo | Fuente |
|---|---|---|
| Cuenta propia | México figura entre los países donde se puede enviar y recibir pagos y procesar tarjetas Visa, Mastercard y Amex en MXN. Cuenta Empresas sin costo de apertura ni mensualidad. Requisitos de KYC en MX (RFC, persona física/moral): [VERIFICAR]. | https://www.paypal.com/mx/legalhub/paypal/residence-full?locale.x=en_MX · https://developer.paypal.com/expanded/eligibility · https://www.paypal.com/mx/business/paypal-business-fees |
| Métodos | Saldo/cuenta PayPal y tarjetas. **OXXO**: solo en México y en "limited release"/piloto (Braintree). SPEI, CoDi/DiMo y MSI: no se encontraron. [VERIFICAR] | https://developer.paypal.com/braintree/docs/guides/local-payment-methods/oxxo/ |
| Moneda | MXN. | https://www.paypal.com/mx/business/paypal-business-fees |
| Conexión a plataforma | **PayPal Complete Payments** (multiparte): partner fees por transacción (`PLATFORM_FEES` en `/v2/checkout/orders`), liquidadas una vez al día; requiere formulario de plataforma y **aprobación** de PayPal; sandbox disponible. **No se confirmó que esté disponible en México** (el país aparece en el formulario, lo que no prueba disponibilidad). Sin esto solo se puede usar llaves/credenciales por escuela. [VERIFICAR] | https://developer.paypal.com/docs/multiparty/ |
| Comisiones publicadas | Pagos nacionales: **3.95 % + MXN 4.00** por transacción; tarifas por volumen desde 3.65 % (50,000 a 249,999.99 MXN recibidos el mes anterior) hasta 2.95 % (más de 1,000,000 MXN); pagos desde fuera de México +0.50 %; retiro a banco estándar sin costo, instantáneo MXN 40; contracargo MXN 110. Tarifa para volúmenes menores a 50,000 MXN no mostrada explícitamente: [VERIFICAR]. | https://www.paypal.com/mx/business/paypal-business-fees |
| Liquidación | Los fondos recibidos en MX se transfieren a la CLABE interbancaria vinculada (ayuda de PayPal). Plazo: [VERIFICAR]. | https://www.paypal.com/mx/cshelp/article/how-do-i-receive-money-through-paypal-help667?locale.x=en_MX |
| Webhooks y firma | Verificación por la API de verificación (se envía mensaje, id de webhook y headers) o calculando CRC32 y comprobando la firma; cualquier respuesta no 2xx se reintenta hasta **25 veces en 3 días**. | https://developer.paypal.com/api/rest/webhooks/ |
| Reembolsos | Sí por `/v2/payments/captures/{id}/refund` (con partner fee si PayPal lo habilita). | https://developer.paypal.com/docs/multiparty/ |
| Sandbox | Sí (sandbox de PayPal). | https://developer.paypal.com/docs/multiparty/ |
| Restricciones de rubro | No revisadas. [VERIFICAR] | — |

## 3. México-específico

### 3.1 Facturación: CFDI 4.0

Lo confirmado y lo que no:

- El comprobante vigente es el **CFDI versión 4.0** (vigente desde 2022-01-01 según el portal del SAT). Para emitirlo a un cliente el SAT exige **RFC, nombre o razón social, régimen fiscal y código postal del domicilio fiscal del receptor**; sin el régimen fiscal del receptor no se puede emitir. Para venta al público sin datos: RFC genérico `XAXX010101000`, nombre "PUBLICO EN GENERAL", régimen 616, uso `S01` (reglas de CFDI global). Fuentes: https://wwwmat.sat.gob.mx/aplicacion/75169/servicio-de-facturacion-cfdi-version-4.0-(vigente-a-partir-del-1-de-enero-de-2022) · http://omawww.sat.gob.mx/factura/Paginas/documentos/Infografia_FacturaElectronica_Datos_Receptor.pdf · http://omawww.sat.gob.mx/tramitesyservicios/Paginas/documentos/Guia_llenado_CFDI_global.pdf. Las guías encontradas son de 2022; la Resolución Miscelánea cambia cada año: [VERIFICAR vigencia para 2027].
- **Quién emite**: la obligación recae en cada contribuyente. Una escuela con RFC que cobra mensualidades es quien debe expedir el CFDI a sus clientes que lo pidan. No se leyó el texto de la obligación (la página del SAT solo mostró encabezados): [VERIFICAR con contador, incluida la regla de CFDI global para quien no pide factura].
- **Complemento IEDU** (instituciones educativas privadas): según fuentes secundarias es obligatorio para escuelas con **RVOE/autorización**, va dentro del concepto, lleva nombre del alumno, CURP, nivel educativo y RVOE, y el uso de CFDI es `D10`. Fuente primaria: https://www.sat.gob.mx/sitio_internet/cfd/iedu/iedu.pdf (no se leyó el contenido); secundarias [TERCERO]: https://facturama.mx/blog/que-significa/complemento-educativo/ · https://blog.alegra.com/mexico/complemento-iedu/. **Una escuela deportiva sin RVOE normalmente no entra**: [VERIFICAR con contador].
- **IVA**: un blog de consultoría [TERCERO] dice que la enseñanza solo está exenta (art. 15 fr. IV LIVA) si la imparte un establecimiento con autorización o RVOE, y que talleres/cursos sin RVOE causan IVA a 16 %. **Para clases deportivas no se encontró criterio del SAT**: [VERIFICAR]. dLocal Go también indica 16 % de impuesto local para México en su tabla (https://dlocalgo.com/en/coverage, [VERIFICAR]).
- **¿La pasarela emite el CFDI?** En la documentación leída de Mercado Pago, Stripe, dLocal Go y PayPal **no apareció** una función que emita CFDI de la escuela al padre. Se debe asumir que no y que hace falta un **PAC** (Proveedor Autorizado de Certificación) o un proveedor de facturación que lo integre. Ejemplo con API: Facturama publica una integración de CFDI y del complemento IEDU (https://facturama.mx/api/complemento-iedu); Factura.com es otra opción. No se evaluaron precios, contratos ni calidad: [VERIFICAR].
- Nota: Mercado Pago ofrece configurar datos fiscales en su cuenta para ventas presenciales (https://www.mercadopago.com.mx/blog/configurar-datos-fiscales-ventas-presenciales); no se confirmó que cubra pagos de Checkout Pro. [VERIFICAR]

**Impacto en SportMaps frente a Factus/DIAN**

| Eje | Colombia (Factus/DIAN) | México (CFDI 4.0 con PAC) |
|---|---|---|
| Quién emite | La escuela, vía nuestra integración | La escuela, con **su RFC y su certificado de sello digital (CSD)**; hay que decidir si SportMaps guarda el CSD (custodia de secretos fiscales: riesgo alto) o la escuela lo carga en el PAC y nosotros solo usamos una llave del PAC |
| Datos del cliente | Documento del tercero | RFC, razón social exacta, CP fiscal, régimen fiscal y uso CFDI del **padre/pagador**: hay que capturarlos antes de facturar, y deben coincidir con el SAT |
| Documento adicional | Notas, soportes | Complemento de pago (si se factura PPD o se paga diferido) y cancelación con motivo: [VERIFICAR el flujo exacto con el PAC] |
| Qué cambia en el producto | — | Un adaptador fiscal nuevo (`CFDI`), captura de datos fiscales del pagador, catálogo SAT (clave de producto/servicio y unidad), UI de "solicitar factura" y estados de factura |

Recomendación: **no bloquear la salida con CFDI**. Fase 1 de México cobra y registra el pago; CFDI es una fase propia (ver §6), y en el ínterin la escuela factura fuera de SportMaps. Esto coincide con la regla actual de `expansion-multipais.md` §4.6, pero debe quedar dicho a la escuela mexicana de forma explícita en el onboarding.

### 3.2 Protección de datos y menores

- Rige la **nueva LFPDPPP**, publicada el 2025-03-20 y vigente desde el 2025-03-21, que abroga la de 2010; el INAI desapareció y sus atribuciones pasaron a la **Secretaría Anticorrupción y Buen Gobierno**. Fuentes: https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf · https://www.diputados.gob.mx/LeyesBiblio//ref/lfpdppp.htm. La relación de procedimientos y la cifra de plazos del reglamento: [VERIFICAR] (un análisis de terceros dice que el Ejecutivo tenía 90 días para adecuar reglamentos; no se verificó si se publicaron).
- Define el **aviso de privacidad** como el documento que se pone a disposición del titular para informarle el tratamiento (art. 2 fr. I del texto de Diputados). El contenido mínimo y las modalidades (integral/simplificado): [VERIFICAR leyendo la ley].
- **Menores de edad**: nuestro producto trata datos de niños (nombre, edad, fotos, a veces salud o desempeño). Un análisis de terceros indica que la ley **no** regula específicamente el tratamiento de datos de menores [TERCERO]: https://iapp.org/news/a/entendiendo-la-ley-federal-de-protecci-n-de-datos-personales-en-posesi-n-de-los-particulares-en-mexico. [VERIFICAR con abogado] si los datos de salud/biométricos son "sensibles" y qué consentimiento expreso exige. Regla de SportMaps que sí aplica: **menores siempre bajo su acudiente** (memoria del proyecto), y para México se necesita aviso de privacidad propio, mostrado en español de México, y registro de aceptación (`legal_acceptances`, hoy en versión 0.2; la 0.3 con modal sigue pendiente).
- Quién es responsable: la escuela es la responsable del tratamiento; SportMaps actúa como encargado. Se necesita contrato/cláusula de encargo y definir transferencias a las pasarelas (que tratan datos del pagador). [VERIFICAR con abogado]
- Transferencia internacional: el BFF está en Oregón y la base en São Paulo, es decir, fuera de México. Cláusulas y avisos para transferencias: [VERIFICAR con abogado].

### 3.3 Formato: es-MX, MXN, zona horaria, IVA

- Locale: `es-MX`. Moneda: `MXN`, escrita `$1,234.50` (coma de miles y punto decimal en México) y sin COP. Siempre con la capa de formato única de F1, nunca `es-CO` fijo (`expansion-multipais.md` §4.1).
- Zona horaria: México **eliminó el horario de verano** con la Ley de los Husos Horarios (DOF 2022-10-28, vigente 2022-10-30). La frontera norte conserva horario estacional (segundo domingo de marzo al primer domingo de noviembre), pero la cifra de municipios difiere entre fuentes (27 y 33). Fuentes: https://dof.gob.mx/nota_detalle.php%3Fcodigo%3D5670045%26fecha%3D28/10/2022 · https://www.diputados.gob.mx/LeyesBiblio/abro/lsheum.htm. Quintana Roo y Sonora tienen su propia hora: [VERIFICAR] contra el texto de la ley. Identificadores IANA a evaluar [VERIFICAR contra tzdata]: `America/Mexico_City`, `America/Cancun`, `America/Monterrey`, `America/Chihuahua`, `America/Hermosillo`, `America/Mazatlan`, `America/Tijuana`. Por lo tanto `schools.timezone` debe ser por escuela, no por país.
- IVA: tasa general 16 % (aparece en tablas de dLocal Go; dato de la ley a confirmar). Los precios al padre deben decidir si se muestran con IVA incluido: [VERIFICAR con contador] y depende de si la escuela es exenta (ver §3.1).
- Cobro mínimo y máximos por método (OXXO 10 a 10,000 MXN en Stripe; mínimos de MSI desde 300 MXN): el producto debe validar el monto antes de ofrecer el método.

### 3.4 WhatsApp (plantillas es-MX)

- Cada plantilla tiene **un solo idioma**; las traducciones son plantillas separadas con el mismo nombre y otro idioma, y **cada traducción cuenta contra el límite de plantillas**. Meta no traduce. Categorías: utility, marketing, authentication; el precio depende de la categoría. Fuente: https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates/
- El código de idioma `es_MX` se debe confirmar en la lista oficial de idiomas soportados: [VERIFICAR] (la página lo enlaza: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/supported-languages).
- Impacto: hoy hay 28 plantillas en una sola lengua. Si se crean copias `es_MX` serían hasta 28 más; conviene decidir si basta el español neutro ya aprobado o si se necesita variante mexicana (vocabulario: "colegiatura", "mensualidad", "meses sin intereses", "factura"). [VERIFICAR] si Meta cobra o permite el mismo número para México y Colombia.
- El texto de recordatorios de pago no debe prometer "aprobado" sino "recibido" (regla del proyecto).

## 4. Matriz comparativa

Leyenda: Sí = confirmado en fuente oficial leída; No = confirmado que no; **?** = [VERIFICAR].

| Criterio | Mercado Pago MX | Stripe MX | dLocal Go MX | PayPal MX |
|---|---|---|---|---|
| Cuenta propia de escuela | Sí, con RFC (PF, PFAE, moral) | Sí (requisitos ?) | Sí (requisitos ?) | Sí (requisitos ?) |
| Tarjeta | Sí | Sí | Sí (API empresarial) | Sí |
| SPEI | Sí | ? (tabla de precios sí; doc ?) | Sí (API empresarial); Go ? | No encontrado |
| OXXO | Sí | Sí (10 a 10,000 MXN, sin reembolso) | Sí (API empresarial); Go ? | Piloto limitado |
| CoDi / DiMo | No encontrado | No encontrado | CoDi sí (API empresarial); DiMo no | No encontrado |
| MSI | ? (cuotas configurables) | Sí, 3 a 24 meses, con cargo extra | No encontrado | No encontrado |
| MXN | Sí | Sí | Sí (facturación ?) | Sí |
| Conexión de la escuela a la plataforma | OAuth (ya existe) | Connect: Account Links / OAuth (ver §2.2) | Llaves API; OAuth no encontrado | Complete Payments (disponibilidad MX ?) o llaves |
| Comisión para SportMaps | Sí (`marketplace_fee`/`application_fee`; ? en MX) | Sí (Connect; costo por cuenta activa si SportMaps fija precios) | No documentado | Sí (`PLATFORM_FEES`; ? en MX) |
| Comisión publicada | 3.49 / 3.19 / 2.95 % + MXN 4 + IVA (?) | 3.6 % + MXN 3 (tarjeta); OXXO 4 % + MXN 3; transferencia MXN 7 + IVA | cifras en conflicto (?) | 3.95 % + MXN 4 |
| Liquidación | Instantánea / 7 / 30 días según tarifa (?) | 7 días naturales al inicio, luego 3 hábiles; OXXO hasta T+4 | Tarjeta hasta 7 días; efectivo/transferencia 3 días | ? |
| Webhooks y firma | `x-signature` (HMAC); reintentos cada 15 min | `Stripe-Signature` HMAC-SHA256; 3 días de reintentos | ? (dLocal empresarial: firma con X-Login) | API de verificación; 25 reintentos en 3 días |
| Reembolsos | API; OXXO/SPEI ? | Tarjeta y MSI sí; OXXO no | ? | Sí |
| Sandbox | Cuentas de prueba (hasta 15) | Sí | Sí | Sí |
| Rubro educación/deportes | ? | No restringido en lista pública; ojo con membresías de opción negativa | ? | ? |
| CFDI | No encontrado | No encontrado | No encontrado | No encontrado |

## 5. Recomendación: qué va primero en México

**Primero Mercado Pago, segundo Stripe, tercero dLocal Go, PayPal al final.**

Por qué Mercado Pago primero:
1. Ya está integrado y la escuela ya sabe conectarlo por OAuth; el trabajo se reduce a moneda/país por sitio, credenciales de prueba de México y webhooks (la F3 de `expansion-multipais.md`). No requiere un adaptador nuevo ni cambiar el formulario de llaves.
2. Cubre los métodos que más pesan en México con una sola conexión: tarjeta, SPEI y OXXO (confirmado en la documentación de Checkout Pro).
3. Es el único con modelo de comisión para la plataforma ya conocido por nosotros (`marketplace_fee`), sin costo mensual por cuenta de nuestra parte.

Por qué Stripe segundo y no primero: tiene la documentación más clara de MSI, OXXO y Connect, con reglas de reembolso y liquidación publicadas. Pero exige un adaptador nuevo (`stripe.ts`), el modelo Connect, y una decisión sobre el camino de onboarding (Account Links vs. OAuth, ambos con avisos de la propia Stripe). Es la mejor segunda opción y la mejor primera si MP falla en la verificación de sandbox (sobre todo MSI y firma de webhooks).

Por qué dLocal Go no va primero: documentación pública de dLocal Go es delgada (sin firma de webhooks documentada, sin OAuth, sin cifras de comisión consistentes). Solo sube si una escuela mexicana pide CoDi o si Stripe/MP rechazan a un cliente.

Por qué PayPal último: no se confirmó Complete Payments en México, el OXXO es piloto y la comisión es la más alta de las publicadas (3.95 % + MXN 4). Útil como respaldo para pagos desde el exterior, no como pasarela de entrada.

Decisión del dueño que sigue abierta: el **país de salida** (`expansion-multipais.md` §8.1). Si México se elige, MP sale con la menor fricción y CFDI se difiere.

## 6. Fases sugeridas para México

| Paso | Qué | Depende de |
|---|---|---|
| M0 | Cerrar los [VERIFICAR] de este documento con la lista de §8 (sandbox y consulta a contador y abogado) | Aprobar esta spec |
| M1 | Base: `schools.country/currency/timezone` y formato `es-MX`/`MXN`/zona por escuela | F0 y F1 de multipaís |
| M2 | Mercado Pago MX: sitio, credenciales de prueba, webhooks, validación de monto mínimo/máximo por método | M1 |
| M3 | Avisos legales: aviso de privacidad MX, aceptación registrada, menores | revisión de abogado |
| M4 | Stripe MX (Connect, OXXO, MSI) | M2, adaptador `stripe.ts` |
| M5 | CFDI 4.0 vía PAC: captura de datos fiscales del pagador, adaptador fiscal, solicitud de factura | contador y elección de PAC |
| M6 | dLocal Go y PayPal a pedido | M4 |

## 7. Riesgos

- **Fiscal**: sin CFDI integrado, la escuela debe facturar fuera de SportMaps. Si el padre pide factura y no existe el flujo, la escuela lo vive como producto incompleto. Medio-alto.
- **Custodia del CSD**: si SportMaps guarda certificados de sello digital de las escuelas, se vuelve objetivo de seguridad y de responsabilidad legal. Alto; conviene que el PAC los custodie.
- **Datos de menores**: la ley nueva no regula expresamente a menores según una fuente de terceros; no inferir que esté permitido. Medio.
- **MSI**: tiene costo extra por plan en Stripe y requiere tarjetas mexicanas de crédito de consumo; un padre con tarjeta extranjera o de débito no lo verá. Producto debe explicarlo.
- **OXXO**: sin reembolso ni contracargo en Stripe; vence de 1 a 7 días; el pago se confirma hasta el día hábil siguiente. Afecta mora y recordatorios (la mora no cancela).
- **Liquidación inicial lenta** en Stripe (7 días naturales y primer pago hasta 14 días): la escuela nueva espera su dinero; hay que comunicarlo.
- **Verificación de KYC de la escuela** puede tardar y rechazar casos de RFC o razón social que no coincidan con el SAT.
- **Mercado Pago dev apunta a producción**: probar cobros reales por error.
- **Rubro**: Stripe veta membresías de opción negativa; redactar la suscripción mensual con consentimiento claro.
- **Zona horaria**: una zona por país produce vencimientos de mensualidad corridos en Sonora, Quintana Roo y frontera norte.
- **Cifras de comisión** de MP y dLocal Go no verificadas en lectura directa: no usarlas en la landing ni en la oferta comercial hasta confirmarlas.

## 8. Lista de verificación en sandbox y con terceros

Mercado Pago MX
- [ ] Crear cuenta de prueba vendedor y comprador de México; autorizar por OAuth y ver que llegue el webhook `mp-connect`.
- [ ] Cobro por tarjeta, SPEI y OXXO con Checkout Pro; confirmar `payment.status` y que el webhook llegue.
- [ ] Verificar firma `x-signature` con la clave de México (misma cadena firmada que Colombia).
- [ ] `marketplace_fee`: ¿monto o porcentaje?; ¿se acredita a nuestra cuenta en MXN?
- [ ] ¿Hay MSI configurable y quién asume el costo?
- [ ] Reembolso total y parcial por tarjeta; reembolso de OXXO/SPEI.
- [ ] Renovación del `refresh_token` antes de los 6 meses.
- [ ] Tabla de comisiones real de Checkout Pro con plataforma, y plazos de liberación.

Stripe MX
- [ ] Alta Standard por Account Links; comprobar `charges_enabled` tras onboarding de una escuela de prueba.
- [ ] OXXO: voucher, confirmación diferida y eventos `payment_intent.requires_action`/`succeeded`.
- [ ] MSI en una cuenta conectada; confirmar cargo extra y mínimos por plan.
- [ ] Transferencia bancaria/SPEI: ¿existe en México y con qué eventos?
- [ ] Firma con el cuerpo crudo en el BFF y destino de cuentas conectadas.
- [ ] `application_fee_amount` en cargos directos y reembolso de esa comisión.
- [ ] Documentos exigidos para alta en México (persona física vs moral, CLABE).

dLocal Go
- [ ] Alta de prueba: documentos pedidos, tiempos.
- [ ] Qué métodos de México expone realmente (OXXO, SPEI, CoDi).
- [ ] Firma y reintentos de las notificaciones.
- [ ] Tarifa real en MXN o USD; moneda de facturación a la escuela.
- [ ] ¿Hay modelo de plataforma/split para cobrar comisión a las escuelas?

PayPal MX
- [ ] ¿Complete Payments está disponible para plataformas con escuelas en México?
- [ ] Tarifa para volúmenes bajos y plazo de liquidación.
- [ ] Flujo de reembolso con partner fee.

Fiscal, legal y WhatsApp (con terceros)
- [ ] Contador: IVA en clases deportivas sin RVOE; tratamiento del complemento IEDU; CFDI global; complemento de pago; cancelación.
- [ ] Contador/PAC: elegir PAC, ver quién custodia el CSD, costo por timbre.
- [ ] Abogado: aviso de privacidad, datos de menores y sensibles, contrato de encargo y transferencia internacional.
- [ ] Meta: código `es_MX`, política de números y precios para México.
- [ ] Zonas horarias por estado contra tzdata y el texto de la ley.

## 9. Decisiones pendientes

1. Confirmar México como primer país o preferir Perú/Brasil (`expansion-multipais.md` §8.1).
2. Quién abre y a nombre de qué entidad la cuenta de plataforma en Stripe (Connect) y, si se llega, PayPal.
3. CFDI: si SportMaps lo asume (con PAC y custodia de CSD) o lo deja a la escuela en la primera salida.
4. Español neutro vs variante es-MX en textos y plantillas de WhatsApp.
5. Política de MSI: si se ofrece y quién asume el costo (escuela o padre).
