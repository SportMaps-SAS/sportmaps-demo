# Documentos y firmas (#30) — firma electrónica, legalidad y seguridad

**Versión:** 0.2 · **Estado:** análisis previo a la spec, 2026-10-23; actualizado el 2026-12-17. Parte del ROADMAP #30.
**Cambios de la v0.2:** se incorporó el borrador «Diseño técnico MVP: firma electrónica propia». Decisiones **tomadas** por el usuario el 2026-12-17: **varios firmantes por solicitud** y **OTP obligatorio en la firma por enlace** (sin OTP con la sesión iniciada). Con eso cambian §2.2, §2.3, §3, §4 y §6. Se fija **5 intentos por código** (la v0.1 decía 3 aquí y 5 en el diseño de datos). El marco normativo (§1) no cambió de fondo: todo lo marcado **A VALIDAR CON ABOGADO** sigue igual de pendiente, y decidir el mecanismo técnico **no** resuelve ninguna de esas preguntas.
**Alcance:** solo firma, evidencia, consentimiento y seguridad. El catálogo de requisitos, la subida por la familia y la revisión del administrador van en la spec funcional de #30.
**Aviso:** esto **no es concepto jurídico**. Todo lo que dependa de interpretar una norma o de una validación ante la autoridad está marcado **A VALIDAR CON ABOGADO**. No se citan artículos ni sentencias que no se puedan afirmar con certeza.

---

## 0. Lo que ya existe en el repo (verificado el 2026-10-23)

| Pieza | Estado | Dónde |
|---|---|---|
| Firma del acudiente y del deportista | Solo **imagen subida** (foto de la firma en papel). Sin captura en pantalla ni evidencia | `athlete_documents.document_type` = `guardian_signature` / `athlete_signature`; 136 y 142 filas, todas de Monster |
| Enlace público de un solo propósito con vencimiento y estados `vigente` / `vencido` / `revocado` | Existe para cobros | `payment_public_tokens` (`20261004083707_cobro_enlace_publico.sql`) |
| OTP por correo | Existe, para reservas públicas: código de 6 dígitos, guardado con **SHA-256**, vigencia de 10 min, máximo 3 por correo cada 10 min, límite por IP | `bff/src/routes/public-booking.routes.ts` |
| Evidencia de consentimiento | Existe en dos dominios, ambos distintos de este | `payment_consents`, `clinical_consents` y `clinical_consent_texts` (texto versionado) |
| Correo | Función de borde `send-email` (Resend) | `bff/src/routes/invitations.routes.ts` |
| WhatsApp | Cola, plantillas y bandejas; canal por escuela y canal de plataforma | `bff/src/services/whatsapp-*`, `bff/src/jobs/whatsapp-queue.job.ts` |
| PDF | `pdfkit` en el BFF (genera PDF nuevos) y `jspdf` en el frontend. **No hay `pdf-lib`** (no se puede abrir ni sellar un PDF ajeno sin agregarlo) | `bff/package.json`, `frontend/package.json` |
| Captura de firma en pantalla | **No hay** librería de firma (`signature_pad` o similar) | — |
| Política de privacidad | Una sola, canónica | `app.sportmaps.co/politica-de-privacidad` |

**Hallazgo de seguridad menor ya presente:** el generador del OTP de reservas usa `Math.random()` (`generateCode()` en `public-booking.routes.ts`). Para firmas debe usarse `crypto.randomInt`. No se toca aquí, queda como deuda anotada.

---

## 1. Marco normativo (lo que se puede afirmar y lo que no)

### 1.1 Firma electrónica

**Se puede afirmar con razonable certeza:**
- La **Ley 527 de 1999** reconoce los mensajes de datos y las firmas, y su **artículo 7** trata el requisito de firma: cuando la ley exige una firma, se cumple en un mensaje de datos si se usa un método que **identifique a la persona** y que indique que aprueba el contenido, y si el método es **confiable y apropiado** para el fin con que se generó o comunicó el mensaje.
- El **Decreto 2364 de 2012** reglamenta ese artículo 7 y define la **firma electrónica** en sentido amplio (códigos, contraseñas, datos biométricos, claves criptográficas) como método válido si cumple los criterios de confiabilidad y apropiabilidad, y reconoce que las partes pueden acordar el método.
- Esa firma electrónica «simple» es distinta de la **firma digital** (certificado emitido por una entidad de certificación acreditada), que tiene presunciones más fuertes.
- El borrador de origen cita el Decreto 2364 de 2012 como compilado en el **Decreto 1074 de 2015** (decreto único del sector comercio). Se anota como referencia a confirmar, no como cita verificada: **A VALIDAR CON ABOGADO** el decreto y los artículos vigentes.

**Qué documentos se piensa firmar con este mecanismo:** autorizaciones de tratamiento de datos (deportistas y acudientes de menores), contratos o fichas de inscripción, exoneraciones de responsabilidad y reglamentos aceptados. **Qué no:** pagarés electrónicos (requieren custodia especializada), firma digital certificada y verificación de identidad contra la Registraduría o centrales de riesgo. Esos casos van con un tercero.

**NO se puede afirmar sin concepto legal (A VALIDAR CON ABOGADO):**
1. Que una **firma dibujada en pantalla con evidencia** cumple, por sí sola, el criterio de «confiable y apropiada» para **cada tipo de documento** que pida una escuela (una autorización de imagen no es lo mismo que un consentimiento médico).
2. Si para **documentos de menores** o de **salud** conviene un mecanismo más fuerte (OTP al acudiente, firma digital o sello de tiempo de un tercero acreditado).
3. Qué **artículos y criterios de confiabilidad** del decreto aplican a nuestro diseño y cómo se prueba la **apropiabilidad** (que la firma «pertenezca» al firmante). No se transcriben artículos concretos aquí para no inventarlos.
4. Valor probatorio en un **proceso real** de las evidencias propuestas (huella del documento, IP, dispositivo, hora del servidor).
5. Si la escuela, como contratante de la plataforma, y SportMaps, como proveedor, necesitan un **acuerdo escrito** que fije el método de firma aceptado por las partes.
6. Si una **exoneración de responsabilidad** firmada así tiene el efecto que la escuela espera, sobre todo cuando el deportista es menor. Es el tipo de documento con más riesgo de que la firma valga y la cláusula no.
7. Qué valor tiene la **cofirma del menor** capturada en la sesión del acudiente (firma asistida), y si conviene ofrecerla o es mejor no pedirla.
8. Si un código enviado al **mismo WhatsApp** por el que llegó el enlace (un contacto que cargó la escuela, no el firmante) basta como método que «identifica a la persona».

### 1.2 Datos personales de menores y sensibles

**Se puede afirmar con razonable certeza:**
- La **Ley 1581 de 2012** exige **autorización previa, expresa e informada** del titular para tratar sus datos, y trata de forma especial los **datos sensibles** (los de salud están entre ellos) y los **datos de niños, niñas y adolescentes**.
- El **Decreto 1377 de 2013** reglamenta la ley (autorización, aviso de privacidad, políticas, autorización de menores); hoy está compilado en el decreto único del sector comercio. **A VALIDAR CON ABOGADO** el número y los artículos vigentes de la compilación.
- Para menores prevalece el **interés superior** y, en general, la autorización la da el **representante legal**, atendiendo la opinión del menor según su madurez.

**NO se puede afirmar sin concepto legal (A VALIDAR CON ABOGADO):**
1. Si el **certificado de EPS**, la **foto con camiseta** y el **documento de identidad** de un menor se consideran datos sensibles o solo semiprivados en cada caso, y qué consecuencias tiene para la autorización.
2. Si hay que **registrar la base de datos** ante la autoridad (Registro Nacional de Bases de Datos) por el volumen de la escuela o de la plataforma, y quién responde: **SportMaps como encargado y la escuela como responsable** (hipótesis de trabajo) u otro reparto.
3. Qué debe decir el **aviso de privacidad** en el momento de la subida y cuánto tiempo se conservan los documentos.
4. Si se puede **condicionar** la afiliación a entregar un dato sensible que no es indispensable (la ley restringe condicionar actividades a datos sensibles).
5. El tratamiento de **transferencia o transmisión internacional** si el almacenamiento o el correo están fuera del país (Supabase, Resend, Meta).
6. El **contrato de transmisión de datos** entre cada escuela (Responsable) y SportMaps (Encargado): contenido mínimo y si puede firmarse con este mismo módulo al activar la escuela.

**Coherencia con los textos legales v3.0:** este módulo trata datos de deportistas por cuenta de la escuela. La autorización la recoge **la escuela** (`docs/legal/plantilla-autorizacion-acudientes.md`), no el registro de SportMaps (`docs/legal/autorizacion-registro-sportmaps.md`). Por eso la evidencia de estas firmas **no** va a `legal_acceptances`.

---

## 2. Opciones técnicas

Se separan **tres capas** que pueden combinarse: (a) cómo se captura la firma, (b) cómo se verifica quién firma, (c) cómo se sella lo firmado.

### 2.1 Cómo se captura

| Opción | Cómo funciona | Pros | Contras | Costo |
|---|---|---|---|---|
| **A. Firma dibujada en canvas** | La persona firma con el dedo o el mouse; se guarda la imagen y los trazos | Familiar para la gente; funciona en celular | Por sí sola prueba poco (cualquiera puede dibujar) | Una librería pequeña (por ejemplo `signature_pad`) o código propio; sin costo recurrente |
| **B. Aceptación con clic («Acepto y firmo»)** | Casilla con el texto exacto + botón | Simple, sin fricción | Evidencia más débil para documentos sensibles | Ninguno |
| **A + B (decidido en v0.2)** | Casilla con la declaración exacta **siempre**; firma dibujada **si la plantilla la pide** | La casilla fija qué texto se aceptó; el dibujo es lo que la gente reconoce como firma | Dos gestos en vez de uno | Una librería pequeña |
| **C. Firma física escaneada** (lo que hay hoy) | Foto del papel firmado | Cubre lo ya cargado de Monster | No se puede verificar ni auditar | Ninguno |

### 2.2 Cómo se verifica quién firma

| Opción | Pros | Contras | Costo |
|---|---|---|---|
| **Enlace de un solo uso al contacto de la ficha** (patrón `payment_public_tokens`) | Ya existe el patrón; no pide cuenta | Si reenvían el enlace, firma otra persona | Ninguno adicional |
| **OTP por correo** (patrón de `public-booking.routes.ts`) | Ya existe, Resend ya está pagado (Pro, 50.000 al mes) | El correo puede ser compartido o estar mal escrito | Casi cero |
| **OTP por WhatsApp** | Casi todos los acudientes lo usan; el teléfono suele ser personal | Requiere **plantilla de autenticación aprobada por Meta** y tiene costo por mensaje; **verificar la tarifa vigente de Meta** antes de comprometer | Por mensaje; sin cifra aquí porque cambia |
| **Cuenta autenticada de SportMaps** | Identidad ya establecida | Hoy el 99 % de los acudientes de Monster no tiene cuenta | — |

**Decidido en v0.2 (2026-12-17):**

- **Por enlace: OTP obligatorio**, siempre. No se configura por escuela ni por documento.
- **Con sesión iniciada en la app: sin OTP.** La cuenta ya identifica a la persona.
- **Reglas del código:** 6 dígitos con `crypto.randomInt` (no el `Math.random()` de reservas), guardado solo como hash, vigencia de **10 minutos**, **5 intentos por código**, máximo **3 envíos por hora** por firmante, límite por IP, de un solo uso. Mensajes de error genéricos: no se dice si estaba mal, vencido o agotado. Al tercer código agotado se revoca el enlace de **ese** firmante y la escuela lo reenvía.
- **Canal:** el **mismo por el que llegó el enlace** (WhatsApp o correo); si la ficha tiene los dos, el firmante puede pedirlo por el otro. **El OTP por WhatsApp es requisito de salida** y exige una **plantilla de autenticación aprobada por Meta**: se somete al empezar la fase, y sin ella la firma por enlace no sale a producción. **SMS no**: no hay proveedor contratado.
- **Sesión corta:** tras verificar el código hay **15 minutos** para firmar; después se pide otro. La regla se comprueba en la base, no solo en el navegador.
- **Un enlace por firmante.** Con varios firmantes cada uno tiene su token, su código y su evidencia; nadie firma con el enlace de otro.

**Por qué WhatsApp es requisito y no mejora:** el contacto habitual de las familias es el teléfono (en Monster, casi el único). Con el código solo por correo, las fichas sin correo no podrían firmar.

Se mantiene así la recomendación de la v0.1 (código al mismo canal del enlace). Límite que hay que tener claro: enlace y código por el mismo WhatsApp prueban que quien firma **tiene ese teléfono**, no que sea el acudiente. El código frena el enlace reenviado, no un teléfono mal digitado en la ficha.

### 2.3 Cómo se sella lo firmado

| Opción | Cómo | Pros | Contras | Costo |
|---|---|---|---|---|
| **PDF final propio con certificado (decidido en v0.2 para plantillas de texto)** | La plantilla es **texto**, no un PDF ajeno. Al crear la solicitud se renderiza con `pdfkit` y se **congela** con su hash. Al firmar todos se renderiza el PDF final: el mismo documento + un bloque por firmante + una página de **certificado de evidencias** que cita el hash del congelado | Sin dependencias nuevas; se ve como un documento firmado; no hay que abrir PDF de terceros | Dos archivos y dos hash (congelado y final); el vínculo entre ambos lo da el certificado | Cero |
| **Constancia aparte (para plantillas que son un PDF de la escuela)** | El documento original **no se modifica**. Se genera con `pdfkit` (ya instalado) un PDF de **constancia de firma** con: hash del original, firma, nombre, fecha y hora del servidor, canal de verificación y datos de evidencia | Sin dependencias nuevas; el original queda intacto y su hash sirve de prueba | La firma no aparece «sobre» el documento | Cero |
| **HTML a PDF** (lo proponía el borrador de origen) | Plantilla en HTML renderizada con un navegador sin interfaz | Diseño libre | Exige un navegador en el BFF, donde la memoria ya es el límite; abre la puerta a inyección en variables | **Descartado** |
| **Estampar sobre el PDF** | Se agrega `pdf-lib` y se dibuja la firma sobre la plantilla | Se ve como un documento firmado | Dependencia nueva a revisar (licencia y mantenimiento); riesgo de PDF malformado | Una dependencia |
| **SHA-256 del documento y de la firma** | `crypto.createHash('sha256')` en el BFF (ya usado en el repo) | Detecta cualquier alteración posterior | Prueba integridad, no identidad | Cero |
| **Sello de tiempo de un tercero acreditado** | Una entidad externa certifica la hora | Mayor fuerza probatoria sobre el «cuándo» | Costo por sello y por contrato; **cotizar y A VALIDAR CON ABOGADO** si se necesita | Por sello, sin cifra aquí |
| **Firma digital con certificado** | La entidad emite un certificado a cada firmante | Presunciones legales más fuertes | Inviable para miles de acudientes | Alto; no recomendado |

**Hora de referencia:** la hora del **servidor** (`now()` de la base), nunca la del dispositivo. Se guarda en UTC y se muestra en hora de Bogotá; el certificado trae las dos.

**Bloqueo de objetos (WORM):** el borrador de origen lo pedía para el PDF final. El almacenamiento de Supabase no lo ofrece. Lo suple un bucket privado sin `UPDATE` ni `DELETE` para la API, escritura solo del BFF y el hash guardado en la base y en la cadena de eventos: un reemplazo no se impide del todo, pero se detecta.

**Verificación posterior:** página pública donde se sube un PDF y se compara su hash con los registrados. Responde solo «coincide, sellado el [fecha]» o «no coincide»; no revela nombres, escuela ni contenido, y el archivo no sale del navegador (el hash se calcula ahí).

---

## 3. Evidencia mínima y cómo hacerla inalterable

### 3.1 Qué se guarda por cada firma

- **Qué se firmó:** identificador de la solicitud y de la plantilla, **versión** del texto, el **documento congelado** con los datos reales y su **SHA-256**, y la declaración exacta que se aceptó con su hash.
- **Quién firmó:** un registro **por firmante**: nombre, calidad en la que firma (acudiente, deportista adulto, menor asistido por su acudiente), **parentesco declarado** si es acudiente, y el sujeto al que corresponde (hijo, usuario o ficha sin cuenta, siguiendo el esquema XOR de `athlete_documents`). El tipo y número de documento solo si se decide pedirlo: **cifrado** en reposo y **enmascarado** (`****1234`) en pantallas, PDF y registros.
- **Cómo se verificó:** método (enlace con código, sesión de la app o firma asistida), canal del código (correo o WhatsApp), destino enmascarado, hora de la verificación e intentos fallidos.
- **Cuándo y desde dónde:** hora del servidor, dirección IP (leída de la forma correcta tras Cloudflare, ver lección de `req.ip`), agente de usuario.
- **La firma:** imagen o trazos y su SHA-256.
- **Aceptación del tratamiento de datos:** referencia a la versión del aviso aceptado (ver sección 5).
- **Encadenamiento (obligatorio desde v0.2):** cada evento guarda `prev_hash` y `event_hash` = SHA-256 del hash anterior más el contenido canónico del evento, por solicitud, para detectar borrados o cambios intermedios. El evento de sellado lleva el hash del PDF final.
- **Qué no se guarda:** biometría (huella, rostro), el token del enlace ni el código en claro.

### 3.2 Cómo hacerla inalterable

1. Tabla de eventos de firma **solo de inserción** (append-only): **sin política de UPDATE ni DELETE**, y un disparador que rechace cualquier modificación o borrado, también para el rol de servicio.
2. Escritura **solo por función SECURITY DEFINER** con `search_path` fijo; ningún `INSERT` directo desde el cliente (misma regla que ya aplicamos a `match_reports`).
3. Lectura: la familia ve **sus** firmas; el personal ve las de su escuela; nadie más.
4. Los archivos (firma, constancia) en un **bucket privado** con ruta que incluya la escuela, y URLs firmadas de corta duración para leerlos.
5. Hash encadenado: obligatorio; el sellado se niega si la cadena no cuadra. Sirve para auditoría interna y **no sustituye** al sello de tiempo de un tercero: lo calcula la misma base que guarda los eventos.
6. Anular una firma = **nuevo evento** de revocación, nunca borrar el anterior.
7. Los permisos no bastan para que sea de solo inserción: el rol de servicio se los salta. Por eso el disparador rechaza `UPDATE` y `DELETE` para **todos** los roles.
8. Los registros (logs) del BFF no llevan tokens, códigos ni datos personales completos.

---

## 4. Modelo de amenazas

| # | Amenaza | Qué podría pasar | Mitigación propuesta |
|---|---|---|---|
| 1 | **Enlace reenviado** a otra persona | Firma alguien que no es el acudiente | Enlace de un solo uso con vencimiento corto + OTP al contacto de la ficha; mostrar el destino enmascarado; avisar al contacto de la ficha cuando se firma |
| 2 | **Firma por un menor** | Un hijo firma por su acudiente | OTP al correo o teléfono del acudiente; el menor **nunca** recibe enlace ni código; la solicitud de un menor no se crea ni se completa sin su acudiente; si la escuela pide la firma del menor, se captura dentro de la sesión verificada del acudiente y queda marcada como asistida; **A VALIDAR CON ABOGADO** el valor de esa cofirma |
| 3 | **Suplantación del acudiente** | Alguien con el teléfono equivocado recibe el enlace | La escuela confirma el contacto en la ficha; aviso a todos los acudientes registrados del hijo (ver #28 padres separados) |
| 4 | **Reutilizar o adivinar el enlace** | Acceso a documentos ajenos | Token aleatorio de 256 bits, guardado como **hash**; estados vigente, usado, vencido y revocado; no revelar si un token existe |
| 5 | **Fuerza bruta del OTP** | Adivinar los 6 dígitos | Máximo **5 intentos por código** (contados en un solo `UPDATE`, también con peticiones en paralelo), 3 envíos por hora por firmante, límite por IP, código de un solo uso, `crypto.randomInt`; al tercer código agotado se revoca el enlace de ese firmante. Con 5 intentos sobre un millón de códigos y 3 códigos por enlace, acertar a ciegas es del orden de 15 en un millón por enlace |
| 6 | **XSS en el canvas o en el nombre** | Script inyectado en la vista del administrador | La firma se guarda como imagen PNG validada, nunca como HTML; escapar todo texto; Política de Seguridad de Contenido; no renderizar SVG subido |
| 7 | **Archivo malicioso** | PDF o imagen con carga dañina, o un archivo enorme | Lista cerrada de tipos (PDF, JPG, PNG, WebP) verificada por **contenido** y no solo por extensión; tope de tamaño; reprocesar imágenes con `sharp` (ya instalado); antivirus o análisis **A EVALUAR** (costo y proveedor por definir) |
| 8 | **Lectura de documentos de menores** | URL filtrada o reenviada | Bucket privado; URL firmada de 5 minutos por lectura y por usuario con permiso; registro de cada apertura por parte del personal |
| 9 | **Personal que ve de más** | Un coach abre cédulas de todo el club | Permiso explícito de ver documentos distinto de ver la lista de deportistas; los coaches no lo tienen por defecto; registro de accesos |
| 10 | **Alterar la evidencia** | Un administrador edita o borra una firma | Tabla append-only sin UPDATE ni DELETE; revocación como evento nuevo; hash del documento fijado al firmar |
| 11 | **Texto cambiado después de firmar** | La escuela cambia la plantilla | Versionar la plantilla y firmar sobre una **versión inmutable** con su hash |
| 12 | **Escuela equivocada** | Documento de una escuela visible en otra | Todo con `school_id` y RLS por escuela; probar con sesiones simuladas de dos escuelas |
| 13 | **Gestión de la llave del correo y de WhatsApp** | Mensajes falsos con enlaces | Dominio y remitente verificados; enlaces solo a `app.sportmaps.co` (ver la lección de `FRONTEND_URL` local: nunca armar enlaces con variables de entorno de desarrollo) |
| 14 | **Retención y borrado** | Guardar documentos para siempre | Política de retención por tipo y derecho de supresión; la **constancia de firma** se conserva aunque se borre el documento adjunto, **A VALIDAR CON ABOGADO** el plazo |
| 15 | **Firmar sin verificar** | Llamar directo al paso de firmar saltándose el código, o reusar una verificación vieja | La firma exige una verificación de menos de 15 minutos, comprobada en la misma sentencia que firma; la cookie de sesión es solo comodidad |
| 16 | **Un firmante bloquea o suplanta a otro** | Con dos firmantes, uno firma por los dos o tumba la solicitud agotando códigos | Un token por firmante que solo firma su renglón; agotar códigos revoca **su** enlace, no la solicitud; rechazar sí cierra la solicitud, y queda registrado quién rechazó |
| 17 | **Solicitud «firmada» a medias** | Se entrega como firmado un documento al que le falta una firma | La solicitud solo pasa a firmada cuando firman todos; no hay PDF final antes de eso; invariante que lo comprueba en la base viva |
| 18 | **Plantilla cambiada tras enviar** | La escuela edita el texto y dice que eso se firmó | Documento congelado con su hash al crear la solicitud; las versiones activas no se editan; el certificado cita el hash del congelado |
| 19 | **La verificación pública como oráculo** | Usarla para averiguar si alguien firmó o para enumerar documentos | Solo responde coincide o no coincide con una fecha; sin nombres ni escuela; exige el hash exacto de un PDF que ya se tiene; límite por IP |
| 20 | **PDF final reemplazado en el almacenamiento** | Alguien con acceso de servicio cambia el archivo | Sin `UPDATE` ni `DELETE` para la API; el hash está en la base y dentro de la cadena; un job por lote recalcula una muestra y reporta diferencias |
| 21 | **Copia del firmante reenviada** | El enlace de descarga circula | Enlace propio con vencimiento que solo entrega ese PDF; nunca una URL larga del almacenamiento por correo |
| 22 | **Inyección en los campos de la plantilla** | Un nombre con etiquetas termina ejecutándose en el panel o rompiendo el PDF | Campos de lista cerrada insertados como texto plano; el cuerpo no es HTML; el panel escapa todo |
| 23 | **Datos en los registros** | Tokens, códigos o cédulas en los logs de Render | Registros sin tokens, códigos ni documentos completos; se revisa tras un flujo completo antes de cerrar la fase |
| 24 | **Petición cruzada en la ruta pública** | Otra página hace firmar a quien tiene la sesión abierta | Cookie `SameSite=Strict`, protección CSRF y cabeceras de seguridad en `/firma`; CAPTCHA solo si hay abuso |

**Pruebas obligatorias antes de dar por cerrado:** sesiones simuladas con padre, otro padre, coach, administrador y personas de otra escuela; intentos de OTP (sexto intento, cuarto envío, en paralelo y desde varias IP); firmar sin código o con la verificación vencida; dos firmantes (uno solo, los dos a la vez, uno rechaza); menor sin acudiente; enlaces vencidos, reutilizados, cancelados y de otra solicitud; plantilla editada tras enviar; PDF final alterado contra la verificación pública; subida de un archivo con extensión falsa; intento de UPDATE y DELETE sobre la evidencia, también con el rol de servicio; e invariantes de seguridad del repo (`npm run seguridad:invariantes`) en verde. La lista numerada está en el diseño de datos §3.12 (N1 a N42).

---

## 5. Consentimiento de tratamiento de datos antes de la primera subida

**Cuándo se pide:** una vez por persona y por escuela, **antes** de subir el primer documento, y de nuevo si cambia la versión del aviso. Sin esa aceptación, la subida queda bloqueada.

**Texto base propuesto — A VALIDAR CON ABOGADO antes de publicarse:**

> **Autorización para el tratamiento de datos personales**
> Yo, [nombre], como [titular / representante legal de [nombre del menor]], autorizo a **[Nombre de la escuela]** (responsable) y a **SportMaps** (encargado de la plataforma) para recopilar, almacenar y usar los documentos y datos que cargo —incluidos documento de identidad, foto, certificado de salud (EPS) y firma— con el fin de gestionar la afiliación, la participación deportiva y la seguridad del deportista.
> Entiendo que algunos de estos datos pueden ser **sensibles**, que **no estoy obligado a entregarlos** salvo los indispensables para la afiliación que la escuela indique, y que los datos de menores se tratan atendiendo su interés superior.
> Puedo consultar, corregir o pedir la supresión de mis datos escribiendo a **[canal de la escuela]** o a **[canal de SportMaps]**. La política completa está en **app.sportmaps.co/politica-de-privacidad**.
> ☐ Acepto la autorización.   ☐ Soy el representante legal del menor.

**Dónde se guarda la aceptación:** en una tabla propia de **solo inserción**, `document_consents` (nombre único en las tres specs), con persona, escuela, sujeto (hijo, usuario o ficha), **versión del texto y su hash**, hora del servidor, canal, IP y agente de usuario. Reutiliza el patrón de versionado de `clinical_consent_texts`. **No** es `legal_acceptances` (plan del 2026-12-16): esa guarda lo que la persona acepta ante SportMaps por su cuenta; esta, lo que acepta ante la escuela.

**Puntos abiertos (A VALIDAR CON ABOGADO):** quién figura como responsable y quién como encargado; si se necesita **opinión del menor** a partir de cierta edad; plazo de conservación de documentos y de evidencias, y cómo se atiende una **supresión** sin destruir la evidencia que hay obligación de conservar; si debe haber una autorización **separada** para datos de salud; qué hacer con las 1.009 fichas de Monster ya cargadas **sin** aceptación registrada; y el **contrato de transmisión** con cada escuela. El texto base de arriba es anterior a los textos v3.0: al redactar el definitivo debe alinearse con `docs/legal/plantilla-autorizacion-acudientes.md`.

---

## 6. Recomendación

### Para Monster

1. **No tocar lo ya cargado.** Los 1.009 documentos y las firmas escaneadas se conservan y se rotulan como «firma física escaneada» (evidencia de nivel bajo).
2. **Fase 1, firma electrónica simple reforzada:** un enlace de un solo uso **por firmante** al contacto de la ficha + **OTP obligatorio** (por WhatsApp o correo, el mismo canal del enlace) + casilla de aceptación + firma dibujada + **PDF final con certificado de evidencias** y hash + registro append-only **encadenado**. Sin dependencias nuevas salvo una librería de captura de firma. **La fecha para Monster depende de la aprobación de Meta**, no solo del desarrollo.
3. **Quién firma:** el **acudiente** por el menor, siempre; el deportista adulto por sí mismo. Monster pide además «firma del deportista»: con varios firmantes por solicitud se captura como **firma asistida** del menor en la sesión del acudiente. Si esa cofirma aporta algo queda **A VALIDAR CON ABOGADO**.
4. **Consentimiento de datos** antes de que cada familia suba por primera vez; para las fichas ya cargadas, pedir la aceptación **en el primer ingreso** (no bloquear la operación actual).
5. **No usar sello de tiempo de tercero ni firma digital todavía**; reevaluar solo si el abogado lo pide para algún documento.

### Para una escuela nueva

1. **Catálogo por defecto** igual al de Monster, configurable por el dueño (qué documentos pide, cuáles son obligatorios, cuáles llevan firma).
2. **Modo de firma por documento:** la plantilla decide **quién** firma (acudiente, deportista o ambos) y si lleva **firma dibujada** además de la casilla. El OTP no es una opción de la escuela: va siempre que se firma por enlace.
3. **Plantillas de la plataforma** (autorización de imagen, de traslado, de salud, de responsabilidad) **redactadas y revisadas por un abogado una sola vez** y reutilizables por todas las escuelas, para que cada escuela no escriba el suyo sin revisión.
4. La escuela acepta un **acuerdo de uso** donde se fija el método de firma y el reparto de responsabilidades (**A VALIDAR CON ABOGADO**).

### Resumen de lo que debe validar un abogado

1. Que la firma electrónica simple con evidencia basta para cada tipo de documento, en especial menores y salud.
2. Reparto responsable y encargado entre la escuela y SportMaps, y si hay que registrar bases de datos.
3. Texto de la autorización, opinión del menor, datos sensibles y no condicionar la afiliación.
4. Plazos de conservación, supresión y tratamiento de las fichas ya cargadas sin aceptación registrada.
5. Si algún documento requiere sello de tiempo de tercero o un mecanismo más fuerte que el OTP.
6. **Exoneraciones de responsabilidad** y documentos de menores: si este nivel de firma sirve y si la cláusula produce el efecto esperado.
7. La **cofirma asistida del menor**: si se ofrece o se quita.
8. El código al **mismo WhatsApp** del enlace: si basta como identificación.
9. El **contrato de transmisión de datos** escuela–SportMaps y si puede firmarse con este módulo.
10. La cita del **Decreto 1074 de 2015** como compilación vigente del Decreto 2364 de 2012.

### Costos de operación a tener presentes

- **Mensajería:** el correo cabe en el plan de Resend ya pagado. El OTP por WhatsApp cuesta por mensaje (plantilla de autenticación de Meta) y ya es parte del costo fijo de cada firma: cotizar con el volumen real y decidir quién lo paga (incluido en el plan o por uso) antes de ofrecerlo.
- **Almacenamiento:** dos PDF por solicitud (congelado y final) más las firmas. Volumen bajo frente a los documentos de identidad.
- **Soporte:** el caso esperado es «no me llega el código» (correo mal digitado en la ficha). La escuela lo corrige y reenvía; no debe llegar a SportMaps.
- **Para más adelante, solo si el abogado lo pide:** sello de tiempo de un proveedor certificado sobre el hash final, verificación de identidad avanzada por uso, y un proveedor externo para pagarés o firma certificada.
