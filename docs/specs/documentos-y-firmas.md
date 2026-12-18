# Spec — Documentos y firmas para todas las escuelas (ROADMAP #30)

**Versión:** 0.2 · **Fecha:** 2026-12-17 (v0.1: 2026-10-23) · **Estado:** borrador para revisión del usuario · **Dueño:** producto
**Origen:** pedido del 2026-10-23: «cargar todos los soportes que tiene Monster desde la app, para todas las escuelas, y después firmarlos o una firma aparte».
**Relacionado:** ROADMAP v2.38 #30 · memorias `project_multirol_multisede_f1_2026_10_15` (diseño preliminar de firma) y `project_monster_volley_categorias_roles` · `docs/specs/alta-atleta-por-foto-hoja-matricula.md` · patrón de enlace público `payment_public_tokens`.

> Los supuestos marcados **A CONFIRMAR** son valores por defecto que se usan para diseñar. No se construye nada que dependa de ellos sin que el usuario los confirme (§12).

### Cambios de la v0.2 (2026-12-17)

Se incorporó el borrador «Diseño técnico MVP: firma electrónica propia», ajustado al stack real. Decisiones **tomadas** por el usuario el 2026-12-17:

1. **Varios firmantes por solicitud.** Una solicitud tiene uno o más firmantes y solo queda `firmada` cuando firman todos los requeridos (§9.2).
2. **OTP obligatorio en la firma por enlace.** Sin OTP cuando la persona firma con su sesión iniciada en la app (§9.3). Cierra la decisión abierta 1.

Además se adoptan: documento **congelado** al crear la solicitud, **cadena de hashes** en los eventos, **sesión corta de 15 minutos** tras el OTP, **certificado de evidencias** dentro del PDF final, **copia al firmante**, **página pública de verificación del hash** (§9.4) y número de documento **cifrado y enmascarado** si se decide pedirlo (§12.10). Se fija **5 intentos por código** de OTP (la v0.1 decía 3 en un documento y 5 en otro).

3. **El OTP por WhatsApp es requisito de salida** (decidido el 2026-12-17, después de la primera redacción de esta versión). No es una mejora posterior. Depende de que **Meta apruebe la plantilla de autenticación**, así que esa aprobación se pide al arrancar F3 (§9.3 y §16).

Lo que el borrador proponía y **no** se adopta, con su razón: HTML a PDF (exige un navegador en el BFF; se usa texto con `pdfkit`), SMS (no hay proveedor), bloqueo de objetos WORM (el almacenamiento no lo ofrece; se suple con un bucket sin `UPDATE` ni `DELETE` y el hash) y endpoints públicos directos a la base (`anon` no ejecuta nada; todo pasa por el BFF).

---

### Estado de la construcción (2026-12-17)

La firma del documento por enlace (§9.2 a §9.4, fases F3a a F3c) quedó **construida y ensayada en el gemelo local; la migración aún no está aplicada a la base**. Lo demás de esta spec sigue pendiente.

**Qué hay**

| Capa | Dónde |
|---|---|
| Base | `supabase/migrations/20261217132828_firma_electronica.sql`: `document_templates`, `signature_requests`, `signature_signers`, `signature_otp_challenges`, `signature_events`, bucket privado `school-documents` y las funciones `firma_*__interno` |
| BFF | `bff/src/services/firmas/` y las rutas `/api/v1/firmas` (escuela, con sesión) y `/api/v1/public/firma` (firmante, por enlace) |
| App | `/school/firmas` (plantillas, pedir firma, seguimiento, evidencias), `/firma/:token`, `/firma/copia/:token` y `/verificar-firma` |

**Cómo quedó distinto de lo escrito abajo** (manda esto)

1. **Las tablas de firma no tienen policies.** RLS encendido, cero policies y sin permisos para `anon` ni `authenticated`: solo las lee y escribe el BFF con `service_role`, que valida antes que quien llama administra **esa** escuela o trae el enlace. Las policies de lectura para acudientes llegan con la firma dentro de la app.
2. **La sesión tras el código no es una cookie.** El BFF y la app viven en dominios distintos, así que va una credencial firmada de 15 minutos en la cabecera `X-Firma-Sesion`, guardada solo en la memoria de la página. Los 15 minutos también se exigen en la base.
3. **El código de WhatsApp sale del canal de la plataforma** (decidido). Una sola plantilla de autenticación en Meta para todas las escuelas, `FIRMA_WA_PLANTILLA_OTP`. El mensaje no pasa por la bitácora de WhatsApp, para que el código no quede guardado.
4. **El número de documento del firmante es opcional por plantilla** y solo se puede activar si el BFF tiene `FIRMA_DOC_KEY`. Se guarda cifrado y se muestran los últimos 4 dígitos.
5. **El texto ya armado se congela en la solicitud** (`rendered_text`), además del PDF. El PDF final se vuelve a generar a partir de ese texto, con las firmas y el certificado de evidencias.
6. **La cadena de eventos se ordena por un consecutivo por solicitud** (`seq`), no por el id de la fila.
7. **Tres códigos agotados revocan el enlace de ese firmante**, no la solicitud; la escuela lo reenvía.

**Qué no se construyó todavía**

- Firmar dentro de la app con la sesión iniciada (sin código). Hoy toda firma es por enlace con código.
- `document_consents` y la «firma aparte» de §9.1.
- Copiar el PDF firmado a los soportes del deportista (`athlete_documents`). Hoy vive en `school-documents` y se descarga desde `/school/firmas`.
- Recordatorios automáticos a quien no ha firmado y envío masivo a un grupo.
- Los invariantes I16 a I19 dentro de `invariantes_seguridad()`.

**Qué hace falta para encenderla**

1. Aplicar la migración y regenerar `types.ts`.
2. En Meta, sobre el canal de la plataforma: una plantilla de **autenticación** (el código) y una de **utilidad** con botón de enlace (la invitación a firmar). Sus nombres van en `FIRMA_WA_PLANTILLA_OTP` y `FIRMA_WA_PLANTILLA_ENLACE`.
3. En Render: esas dos variables y, si se va a pedir documento, `FIRMA_DOC_KEY` (32 bytes en base64).

Mientras Meta no apruebe las plantillas, el código llega por correo y la escuela puede copiar el enlace y enviarlo ella misma.

**Cruce con los soportes obligatorios.** Desde noviembre existe el módulo de soportes (`school_settings.require_athlete_documents`, `required_document_types`, `athlete_documents_status`, recordatorios y el bot de WhatsApp), que ya cubre buena parte de las fases F0, F1 y F4 de esta spec. Antes de seguir con esas fases hay que releerlas contra ese módulo: lo que falte se construye **encima** de él, no al lado. Sigue abierto el punto A1 de la auditoría: el bucket `identity-documents` no tiene límite de tamaño ni de tipo y conserva tres policies sueltas de escritura.

## 1. Problema

Hoy hay **dos caminos de documentos que no se parecen y ninguno sirve para todas las escuelas**:

| | Familia | Escuela |
|---|---|---|
| Pantalla | «Mis hijos» → `UploadChildDocumentsDialog` | Ficha del deportista (`SchoolStudentsManagementPage`) |
| Tipos | **2**: documento de identidad y EPS | **10** (los de Monster) |
| Dónde queda | Solo en el almacenamiento (`identity-documents`, ruta `children/<padre>/<hijo>/docs/`, el tipo se deduce del prefijo del nombre del archivo). **No hay fila en la base** | Tabla `athlete_documents` |
| Quién escribe | El acudiente de ese hijo | Solo `is_school_admin()` (owner, admin, super_admin) |

**Línea base medida el 2026-10-23 (consultas puntuales):**
- `athlete_documents`: **1.009 documentos, 144 deportistas, 1 escuela de 371** (Monster). El 100 % cuelga de **fichas sin cuenta** (`unregistered_athlete_id`): 0 en hijos con cuenta, 0 en adultos con cuenta.
- **0 verificados** y **0 con autor** (`uploaded_by` nulo en todos: se cargaron por script, no desde la app).
- Completitud sobre los 7 tipos que pide el formulario real de Monster: **124 de 144 completos**, 19 con 4 a 6 y 1 con 3 o menos.
- **Ninguna de las 144 fichas de Monster está vinculada a una cuenta de familia** (0 de 144): las familias todavía no pueden ver ni completar nada.
- Lado familia: **70 archivos de 42 padres** en el almacenamiento, sin ninguna fila que los relacione con un tipo, una escuela o una verificación; la escuela no los ve.
- **Las firmas no son firmas.** `guardian_signature` y `athlete_signature` son una imagen subida (foto de una firma en papel). No guardan fecha, texto aceptado, dispositivo ni nada que sirva como evidencia. No existe `document_templates`, `signature_requests` ni `signature_events`.
- Los tipos están fijos en un `CHECK` de la base: ninguna otra escuela puede pedir otros documentos ni marcar cuáles son obligatorios.
- No hay vencimientos (el EPS se vence cada año), ni lista de faltantes, ni aviso a la familia.

## 2. Objetivo

Que **cualquier escuela** defina qué documentos pide, que **la familia (o el atleta adulto) los suba y firme desde la app**, y que **la escuela los revise** con una lista clara de lo que falta, **con evidencia suficiente** para sostener una firma electrónica simple.

Resultado esperado: una familia sin cuenta de contador ni de abogado completa su carpeta desde el celular en menos de 5 minutos y la escuela sabe, sin preguntar, quién está completo.

## 3. Alcance

**Dentro:**
- Catálogo de requisitos configurable por escuela (§5).
- Subida desde la app por familia y por la escuela, unificada en `athlete_documents` (§6, §7).
- Estados, verificación, rechazo con motivo, reemplazo y vencimientos (§8).
- Firma aparte en pantalla y firma de un documento por enlace de un solo uso, con uno o varios firmantes, OTP, evidencia, PDF sellado con certificado de evidencias y verificación pública del hash (§9).
- Avisos por WhatsApp y correo (§10).
- Migración de los 1.009 documentos de Monster y de los 70 archivos de familias sin pérdida (§13).
- Auditoría de seguridad y pruebas (§14).

**Fuera de alcance (por ahora):**
- Firma electrónica avanzada o certificada (firma digital con entidad de certificación, Ley 527 con certificado). Lo que se construye es firma electrónica **simple** con OTP (§9.3).
- **Pagarés electrónicos** (requieren custodia especializada) y **sello de tiempo** de un tercero acreditado. Si una escuela los necesita, van con un proveedor externo.
- **Biometría** (huella, rostro). No se captura ni se guarda.
- **OTP por SMS.** No hay proveedor contratado. El OTP sale por WhatsApp o por correo (§9.3).
- Lectura automática (OCR) del contenido de los documentos. Hoy solo se archivan y se verifican a ojo.
- Validación contra registros oficiales (Registraduría, ADRES).
- Plantillas legales redactadas por SportMaps: la escuela sube su propio texto. SportMaps solo ofrece un ejemplo editable.
- Documentos de entrenadores y de torneos (`coach-certificates`, `EventDocumentsTab`): siguen como están. Se revisa después si conviene unificar.
- Cobro por almacenamiento.

## 4. Roles y qué hace cada uno

| Rol | Puede |
|---|---|
| **Acudiente** | Ver los requisitos de la escuela de cada hijo. Subir, reemplazar y borrar **sus propios** documentos pendientes o rechazados. Firmar como acudiente. Ver el estado. No ve documentos de otras familias. |
| **Atleta adulto** | Lo mismo, sobre sí mismo. Firma por sí mismo. |
| **Atleta menor** | No sube ni firma por sí mismo; lo hace su acudiente (regla del producto: los menores van siempre bajo su acudiente). Nunca recibe enlace ni OTP propios. Si la escuela exige también su firma (Monster pide «firma del deportista»), el menor firma **dentro de la sesión ya verificada del acudiente** y queda registrado que fue una firma asistida y por quién (§9.2). El valor de esa cofirma queda **A VALIDAR CON ABOGADO**. |
| **Coach** | Ver el estado de **sus** equipos («faltan documentos» sí, el contenido no). **No** descarga documentos de identidad ni de salud. Solo si la escuela lo habilita por equipo (decisión de la escuela, apagado por defecto). |
| **Admin / owner de la escuela** | Configurar el catálogo, subir por la familia, verificar o rechazar, descargar, ver evidencias de firma, generar solicitudes de firma, exportar. `owner` y `admin`; la regla de «otorgar permisos no se delega» no aplica aquí porque no se otorgan permisos. |
| **Staff** (rol `staff`) | Ver el estado y subir por la familia; no verifica ni descarga identidad. |
| **Plataforma (super_admin)** | Soporte con auditoría; no usa documentos en su operación normal. |

Reglas transversales: cada acceso a un archivo pasa por una URL firmada de corta duración y deja registro (§14). La familia **nunca** lista el almacenamiento: se lee por filas de base.

## 5. Catálogo de requisitos por escuela

Cada escuela tiene una lista de **requisitos**. Un requisito es: *qué se pide, a quién aplica, si es obligatorio y si lleva firma*.

**Campos de un requisito (diseño de datos propuesto, ver §11):**
- `clave` (texto estable, por ejemplo `eps_certificate`) y `etiqueta` visible (editable).
- `aplica_a`: `deportista` o `acudiente`. Esto decide de quién es el documento y quién lo firma.
- `obligatorio`: sí o no.
- `requiere_firma`: ninguna, `firma_aparte` o `firma_en_documento` (§9).
- `vence_en_meses` (opcional; EPS = 12) y `aviso_antes_dias`.
- `solo_menores` / `solo_adultos` (por ejemplo la cédula del acudiente solo aplica a menores).
- `formatos` permitidos (imagen o PDF) y tamaño máximo.
- `orden` y `activo`.

**Catálogo por defecto (los 10 tipos de hoy, copiados a cada escuela al activarse):**

| Clave | Etiqueta | Aplica a | Obligatorio por defecto | Vence |
|---|---|---|---|---|
| `athlete_photo` | Foto del deportista | deportista | Sí | — |
| `eps_certificate` | Certificado EPS | deportista | Sí | 12 meses |
| `athlete_id_front` | Documento del deportista (frente) | deportista | Sí | — |
| `athlete_id_back` | Documento del deportista (reverso) | deportista | No | — |
| `guardian_id_front` | Documento del acudiente (frente) | acudiente | Sí, solo menores | — |
| `guardian_id_back` | Documento del acudiente (reverso) | acudiente | No | — |
| `guardian_signature` | Firma del acudiente | acudiente | Sí, solo menores | — |
| `athlete_signature` | Firma del deportista | deportista | Según la escuela | — |
| `good_standing_certificate` | Paz y salvo | deportista | Según la escuela | — |
| `other` | Otro documento | deportista | No | — |

**Escuelas existentes:** Monster queda con **exactamente los 7 obligatorios que pide hoy** (foto, EPS, documento del deportista, documento del acudiente, firma del acudiente, firma del deportista, paz y salvo) y los otros 3 como opcionales. El resto de escuelas arranca con foto, EPS y documento del deportista como obligatorios; cada una cambia lo que quiera. **A CONFIRMAR:** configurable por escuela desde el primer día (recomendado; el costo ahora es bajo y después es alto).

Un requisito **personalizado** (por ejemplo «Autorización de viaje», «Contrato de matrícula») se crea con una clave generada y no necesita tocar el `CHECK` de la base: el `CHECK` fijo se reemplaza por una referencia al catálogo de la escuela.

## 6. Flujo de la familia

Principios V2 que aplican: **una frase y un botón**, lo normal ya viene marcado, deshacer en vez de «¿Seguro?», celular primero, palabras de la cancha.

1. **Entrada.** «Mis hijos» muestra por cada hijo una barra: «**Faltan 3 de 7 documentos**». Un botón: «Completar ahora». Si todo está al día: «Documentos al día» y el botón desaparece.
2. **Consentimiento de datos (una sola vez por persona y escuela).** Antes de la **primera** subida se muestra el texto de tratamiento de datos de la escuela y SportMaps (A CONFIRMAR, §12.4). Se guarda quién aceptó, cuándo y qué versión del texto.
3. **Lista de pendientes.** Una tarjeta por requisito: nombre, ejemplo corto («foto del carnet de la EPS, vigente»), estado (§8). Un solo botón por tarjeta: «Subir» (cámara o archivo). Las tarjetas se ordenan: rechazados, faltantes, por vencer, hechos.
4. **Subir.** Cámara del celular o archivo. La imagen se comprime en el dispositivo (ya existe `comprimirParaSubir`). Vista previa y «Usar esta foto» / «Tomar otra». Sube y queda **«En revisión»**.
5. **Reemplazar.** Mientras el documento esté en revisión, rechazado o vencido, «Reemplazar» sube otro y guarda el anterior como versión anterior. **Un documento verificado no lo reemplaza la familia**: la escuela lo devuelve a «Rechazado» o la familia pide cambio (A CONFIRMAR).
6. **Rechazo.** Si la escuela rechaza, la tarjeta pasa a «Hay que volver a subirlo» con el motivo escrito por la escuela («la foto sale borrosa»).
7. **Firmar.** Las tarjetas con firma muestran «Firmar» (§9). La familia nunca ve ni firma documentos de otra persona.
8. **Sin cuenta todavía.** Mientras la ficha no esté vinculada a una familia (hoy las 144 de Monster), la escuela puede **enviar un enlace de un solo uso** para completar la carpeta sin registrarse, con el mismo patrón de `payment_public_tokens`. Eso evita depender de que la familia cree cuenta (§9.2).
9. **Deshacer.** Cualquier subida o borrado tiene «Deshacer» durante 8 segundos (patrón V2-0c compartido).

## 7. Flujo de la escuela

1. **Configuración.** «Configuración → Documentos»: lista de requisitos con interruptores (obligatorio, requiere firma, vence en N meses) y botón «Agregar documento». Los cambios solo afectan hacia adelante; quitar un requisito obligatorio no borra lo subido.
2. **Bandeja «Documentos».** Filtros: por equipo, por estado, «faltan documentos», «por vencer en 30 días». Una fila por deportista: foto, nombre, «5 de 7», semáforo. Acción en lote: «Avisar a quienes faltan» (§10).
3. **Revisar.** Vista del documento con zoom. Dos botones: «Verificar» y «Rechazar». Rechazar pide el motivo (lista de motivos rápidos más texto libre). Todo queda con quién, cuándo y desde dónde.
4. **Subir por la familia.** El admin puede subir en nombre de la familia (hoy es lo único que puede hacer); queda marcado «subido por la escuela».
5. **Descargar.** Un documento o toda la carpeta del deportista en un solo PDF o ZIP. Cada descarga queda registrada.
6. **Vencimientos.** El EPS vence a los 12 meses desde la fecha de emisión o de subida (A CONFIRMAR cuál). Al vencer pasa a «Vencido» y la familia recibe aviso. Se ven en un tablero «Por vencer».
7. **Evidencia de firma.** En cada solicitud, un panel: estado de **cada firmante**, línea de tiempo (enviado, visto, código verificado, firmado), fecha y hora (Colombia), texto aceptado, canal por el que se verificó, dispositivo, dirección de red, huella (hash) del documento congelado y del PDF final, y si la cadena de eventos está íntegra. Desde ahí se descarga el PDF final con su certificado de evidencias, se reenvía el enlace a quien falta o se cancela la solicitud.
8. **Exportar.** Reporte para auditorías (qué tiene cada deportista y desde cuándo). **No** exporta los archivos de identidad de menores sin un permiso explícito y registro.

## 8. Estados de un documento

```
(sin subir) → en_revision → verificado
                  │              │
                  ├→ rechazado ──┘ (la familia vuelve a subir → en_revision)
                  └→ vencido     (verificado o en_revision cuyo vencimiento ya pasó)
```

| Estado | Significado | Quién lo cambia |
|---|---|---|
| `faltante` | El requisito aplica y no hay archivo | calculado |
| `en_revision` | Subido, la escuela aún no lo mira | familia o escuela al subir |
| `verificado` | La escuela lo revisó y está bien | admin, con fecha y autor |
| `rechazado` | La escuela pide otro, con motivo | admin |
| `vencido` | Pasó su vigencia | calculado (tarea diaria) |
| `no_aplica` | El requisito no aplica a esta persona (por ejemplo cédula del acudiente a un adulto) | calculado |

Reglas: un documento rechazado o vencido **no cuenta** para «completo». «Completo» = todos los requisitos obligatorios aplicables en `en_revision` o `verificado` (A CONFIRMAR si «completo» exige `verificado`; recomendado: `en_revision` cuenta como entregado y `verificado` como cerrado, y se muestran las dos cifras).

## 9. Firmas

Hay dos formas de firmar, porque la escuela y la familia las necesitan en situaciones distintas.

### 9.1 Firma aparte (en pantalla)

Para requisitos como «Firma del acudiente» o «Firma del deportista» que hoy son una foto.

- Lienzo táctil (dedo o ratón) con «Borrar» y «Firmar». Por debajo, el texto que la persona **acepta** al firmar (lo define la escuela; por defecto: «Acepto el reglamento y autorizo el tratamiento de datos de [nombre del deportista]»).
- Se guarda la imagen de la firma **y** un registro de evidencia: persona, rol (acudiente o deportista), escuela, deportista, fecha y hora, texto exacto aceptado y su versión, dirección de red, agente de navegador y huella (hash) de la imagen.
- Una firma queda **inmutable**. Cambiarla crea una nueva y conserva la anterior.
- Si la escuela ya tiene la firma en papel escaneada (como Monster hoy), el admin puede subirla como «firma escaneada» y queda marcada así: **no** equivale a una firma en pantalla con evidencia.

### 9.2 Firma del documento (enlace de un solo uso)

Para contratos o fichas de inscripción, autorizaciones de tratamiento de datos, exoneraciones y reglamentos que la escuela redacta.

**Firmantes.** Una solicitud tiene **uno o más firmantes**, según lo que pida la plantilla:

| La plantilla pide | Deportista menor | Deportista adulto |
|---|---|---|
| Acudiente | Firma el acudiente | No aplica: firma el propio deportista |
| Deportista | Firma el acudiente (un menor nunca firma solo) | Firma el deportista |
| Ambos | Firma el acudiente **y**, en la misma sesión, el menor (firma asistida) | Firma el deportista |

El sistema **no deja crear ni completar** una solicitud de un menor sin su acudiente. De cada acudiente se guarda su **parentesco declarado** y el nombre del menor.

**Pasos.**

1. La escuela crea una **plantilla**: un texto con campos de una lista cerrada (nombre del deportista, del acudiente, de la escuela, fecha, plan). Cada edición crea una **versión nueva**; las anteriores no cambian.
2. Para una familia concreta genera una **solicitud de firma**. En ese momento el sistema arma el documento con los datos reales, lo guarda en PDF y lo **congela** con su huella (hash): lo que se firma no cambia aunque la plantilla se edite después. Los datos se insertan como texto plano, nunca como formato.
3. Cada firmante recibe **su propio enlace** por WhatsApp o correo. El enlace es de un solo uso, su ficha (token) se guarda solo como huella, vence a los **7 días** y pertenece a un solo firmante de una sola solicitud. Deja de servir al firmar, rechazar, cancelar o vencer.
4. El firmante abre `/firma/<token>` **sin iniciar sesión** (por eso sirve a las fichas que aún no tienen cuenta) y ve el documento completo.
5. Pide un **código de 6 dígitos** que llega al contacto registrado en la ficha, mostrado enmascarado («te lo enviamos a c•••@gmail.com»), y lo escribe (§9.3).
6. Con el código verificado tiene **15 minutos** para marcar «Leí y acepto», dibujar la firma si la plantilla la pide y pulsar «Firmar». También puede **rechazar**, con un motivo opcional. Pasados los 15 minutos pide otro código.
7. Si la plantilla pide además la firma del menor, se captura en esa misma sesión y queda marcada como **firma asistida** por el acudiente.
8. Cuando firman **todos** los firmantes requeridos, el sistema **sella** el PDF final: documento congelado + un bloque por firmante (nombre, calidad en la que firma, fecha y hora, método) + una página de **certificado de evidencias**. Se guarda la huella del PDF final y el evento de sellado entra a la cadena de eventos. Mientras falte alguien, la solicitud sigue pendiente y la escuela ve quién falta.
9. La escuela recibe el aviso y el PDF final queda en la carpeta del deportista como documento verificado automáticamente. Cada firmante recibe **su copia** por un enlace de descarga que vence.
10. Si un firmante rechaza, la solicitud queda **rechazada** y los enlaces de los demás dejan de servir. La escuela puede **cancelar** una solicitud pendiente o **reenviar** un enlace (el anterior se invalida). Si vence, genera otra.

**El certificado de evidencias trae:** identificador de la solicitud; huella del documento congelado y del PDF final; línea de tiempo (enviado, visto, código verificado, firmado) con fecha y hora de Bogotá y su equivalente UTC; dirección de red y dispositivo de cada evento; versión y texto exacto de la declaración aceptada; canal por el que se verificó cada firmante; y los datos del firmante **enmascarados** (documento como `****1234`, correo y teléfono parciales).

### 9.3 Validez y verificación de quién firma

- **Decidido (2026-12-17):** firma electrónica **simple** con evidencia (Ley 527 de 1999 y Decreto 2364 de 2012; las referencias exactas quedan **A VALIDAR CON ABOGADO**).
- **Firma por enlace: el código (OTP) es obligatorio.** No se configura por escuela ni por requisito.
- **Firma con la sesión iniciada en la app: sin OTP.** La cuenta ya identifica a la persona. Aplica a la firma aparte (§9.1) y a firmar un documento desde «Mis hijos».
- **Reglas del código:** 6 dígitos, vigencia de 10 minutos, **5 intentos por código**, máximo 3 envíos por hora por firmante y límite por dirección de red. Los mensajes de error son siempre el mismo: no dicen si el código estaba mal, vencido o agotado. Tras 3 códigos agotados el enlace de ese firmante se revoca y la escuela genera otro.
- **Canal del código:** el **mismo por el que llegó el enlace**. Enlace por WhatsApp, código por WhatsApp; enlace por correo, código por correo. Si la ficha tiene los dos contactos, el firmante puede pedirlo por el otro. **SMS no**: no hay proveedor.
- **El código por WhatsApp exige una plantilla de autenticación aprobada por Meta.** Sin esa aprobación no se puede enviar, y la firma por enlace **no sale a producción** sin ella. La plantilla se somete a aprobación al **empezar F3a**, no al final, porque el plazo no depende de nosotros. Tiene costo por mensaje: verificar la tarifa vigente antes de comprometer precio con las escuelas.
- **Desde qué número sale — DECIDIDO 2026-12-17:** desde el **canal de WhatsApp de la plataforma**, con una sola plantilla y una sola aprobación para todas las escuelas.
- **Mientras Meta no apruebe la plantilla:** solo se puede probar con fichas que tengan correo. Es un estado de pruebas, no de salida.
- **No cubre:** firma digital certificada, pagarés ni verificación de identidad contra la Registraduría o centrales de riesgo. Si una escuela necesita validez frente a terceros para contratos de costo alto, se evalúa un proveedor externo.
- La evidencia se conserva mientras exista la relación con la escuela **más** el plazo legal que defina el consentimiento de datos (A CONFIRMAR con el contador y el abogado). No se guarda biometría.

### 9.4 Verificar un documento firmado

Página pública `/verificar-firma`: cualquier persona sube un PDF y el sistema compara su huella con las registradas. Responde solo **«coincide con un documento sellado el [fecha]»** o **«no coincide»**. No muestra nombres, escuela ni contenido, tiene límite de consultas por dirección de red y el archivo no se guarda: la huella se calcula en el navegador. Sirve para que un tercero compruebe que el PDF que le entregaron no fue alterado.

## 10. Avisos

Principio V2: **una frase y un botón**.

| Evento | Canal | Mensaje | Botón |
|---|---|---|---|
| Faltan documentos | WhatsApp (si hay canal) o correo | «A [deportista] le faltan 3 documentos en [escuela].» | «Subirlos» (enlace a la lista) |
| Documento rechazado | WhatsApp o correo | «[Escuela] no pudo aceptar [documento]: [motivo].» | «Volver a subirlo» |
| Por vencer (30 días) | Correo | «El certificado EPS de [deportista] vence el [fecha].» | «Subir el nuevo» |
| Pedir firma | WhatsApp o correo | «[Escuela] te envió [documento] para firmar.» | «Firmar» (enlace de un solo uso, uno por firmante) |
| Código para firmar | El mismo canal del enlace: WhatsApp (plantilla de autenticación aprobada por Meta, con el formato que Meta fija) o correo | «Tu código para firmar es 123456. Vence en 10 minutos.» | — |
| Falta un firmante | In-app a la escuela | «[Documento] de [deportista]: firmó 1 de 2. Falta [nombre].» | «Reenviar enlace» |
| Documento firmado | In-app y correo a la escuela | «[Deportista]: [documento] quedó firmado.» | «Ver» |
| Copia para el firmante | El mismo canal del enlace | «Aquí está tu copia de [documento].» | «Descargar» (enlace que vence) |
| Firma rechazada | In-app a la escuela | «[Firmante] no aceptó [documento].» | «Ver» |
| Todo al día | In-app | «Documentos al día» | — |

Reglas: máximo un recordatorio por semana por deportista; **no se escribe a la familia de un deportista dado de baja** (misma regla que `invitaciones-atleta-inactivo`); la escuela puede apagar los avisos automáticos; todo mensaje por WhatsApp respeta las plantillas aprobadas y la ventana de conversación. **Los enlaces de correo y WhatsApp se arman siempre con el origen de producción**, nunca con una variable local (lección del 2026-10-23, `feedback_scripts_correo_frontend_url_localhost`).

## 11. Diseño de datos propuesto (sin código)

Nada de esto se aplica sin plan aprobado. Todo con RLS, funciones `SECURITY DEFINER` con `search_path` fijo y `GRANT EXECUTE` explícito (CLAUDE.md). Los estados y tipos son `text + CHECK`, no `CREATE TYPE`.

- `school_document_requirements`: el catálogo por escuela (campos de §5). Reemplaza el `CHECK` fijo de `athlete_documents.document_type` por una referencia (clave) a este catálogo, validada por trigger y no por un `CHECK`.
- `athlete_documents` (existente): se amplía con `status`, `version`, `reemplaza_a`, `verified_by/at` (ya existen), `rejected_reason`, `expires_at`, `subido_por_rol` (familia, escuela, enlace) y `requirement_id`. Se conservan las tres columnas de sujeto con su `XOR`.
- `document_consents`: consentimiento de datos **ante la escuela** (persona, escuela, sujeto, versión del texto y su huella, fecha, red). Es un nombre único: reemplaza al `data_processing_consents` que mencionaba la v0.1 del diseño de datos. **No** es `legal_acceptances` (`docs/specs/legal-acceptances-plan.md`), que guarda lo que la persona acepta ante SportMaps por su cuenta; aquí la Responsable es la escuela.
- `document_templates`: plantillas de firma de la escuela (texto con campos de lista cerrada, versión inmutable, requisito, quién debe firmar).
- `signature_requests`: solicitudes (plantilla y versión, deportista, documento **congelado** y su huella, PDF final y su huella, estado, vencimiento, quién la creó). Ya **no** guarda el token: va por firmante.
- `signature_signers`: un renglón por firmante (calidad en la que firma, nombre, parentesco declarado, contacto, token **solo como hash**, estado propio, verificación, texto aceptado, firma). El número de documento, si se pide, va **cifrado** y se muestra enmascarado.
- `signature_otp_challenges`: códigos de un solo uso (solo su huella, vencimiento, intentos, consumo). Sin acceso para ningún rol de la API.
- `signature_events`: línea de tiempo inmutable por solicitud y firmante (creada, enviada, vista, código enviado, código correcto o fallido, firmada, rechazada, sellada…), con fecha, red y agente, y **encadenada por huella**: cada evento guarda la huella del anterior. Sin `UPDATE` ni `DELETE`, tampoco para el rol de servicio (trigger).
- `document_access_log`: quién abrió o descargó qué y cuándo.

**RLS en palabras:**
- Lectura/escritura de la familia: solo filas cuyo sujeto sea su hijo (`is_parent_of_child`) o ella misma, y solo en estados donde le corresponde escribir. Nunca por `user_school_ids()` (incluye a todos los padres).
- Staff de la escuela: `user_staff_school_ids()` para ver el estado; **descargar identidad y salud** solo `user_admin_school_ids()`.
- Verificar o rechazar: solo administración de la escuela (no delega permisos).
- Todo acceso a un archivo por URL firmada de corta duración desde una RPC que valida el vínculo.
- **No** se usa una policy «por token»: las rutas de enlace público van por RPC `SECURITY DEFINER` que recibe el token, lo compara por hash y consume (trampa 5 del CLAUDE.md).
- `FOR ALL` nunca sin `WITH CHECK`.

**Almacenamiento:** se mantiene el bucket privado `identity-documents` como legado y lo nuevo va a `school-documents` (detalle en el diseño de datos §3.7). Las rutas nuevas se organizan por escuela y deportista (`<escuela>/<sujeto>/...`), y las policies de `storage.objects` dejan de depender del `auth.uid()` en un segmento de la ruta del padre, que hoy es lo que obliga a tener esa estructura frágil. El documento congelado, las firmas y el PDF final **no se pueden reemplazar ni borrar** desde la API: es lo que suple al bloqueo de objetos (WORM), que el almacenamiento no ofrece.

**Fechas:** se guardan en UTC con la hora del servidor (nunca la del dispositivo) y se muestran en hora de Bogotá.

**Registros (logs):** sin tokens, sin códigos y sin datos personales completos.

## 12. Decisiones abiertas (A CONFIRMAR)

1. ~~**Validez de la firma.**~~ **DECIDIDO 2026-12-17:** firma electrónica simple con evidencia; OTP **obligatorio** en la firma por enlace y sin OTP con la sesión iniciada (§9.3). Sigue abierto solo si alguna escuela necesita firma certificada, que iría con un proveedor externo.
2. ~~**Quién firma por el menor.**~~ **DECIDIDO 2026-12-17:** el acudiente siempre. Una solicitud admite varios firmantes; si la escuela exige la firma del menor, se captura como firma asistida en la sesión del acudiente (§9.2). **A VALIDAR CON ABOGADO** qué valor tiene esa cofirma.
3. **Quién configura los requisitos:** el dueño de la escuela desde el primer día (recomendado) o fijo con los de Monster hasta que otra escuela lo pida.
4. **Datos sensibles de menores:** ¿se exige que cada familia acepte un texto de tratamiento de datos antes de la primera subida? Recomendado: sí, con versión y fecha. Requiere el texto legal (contador/abogado).
5. **«Completo» cuenta `en_revision` o exige `verificado`:** recomendado, dos cifras visibles (entregado y verificado).
6. **Vencimiento del EPS:** desde la fecha de emisión del documento o desde la subida.
7. **Coach:** ¿ve el estado de documentos de sus equipos? Recomendado sí, sin descargar identidad ni salud.
8. **Retención:** cuánto se conservan evidencias y documentos de un deportista dado de baja.
9. ~~**Enlace sin cuenta.**~~ **DECIDIDO 2026-12-17:** el enlace vence a los 7 días; 5 intentos por código y 3 envíos por hora (§9.3).
10. **Número de documento del firmante:** ¿se le pide al firmar? Refuerza la identificación, pero es un dato más que cuidar. Si se pide, va cifrado y enmascarado. Recomendado: pedirlo solo en contratos y exoneraciones.
11. ~~**Fichas sin correo.**~~ **DECIDIDO 2026-12-17:** el código por WhatsApp es requisito de salida, así que una ficha sin correo firma igual. El código sale del **canal de la plataforma** (decidido el mismo día). Queda abierta la **tarifa** por mensaje.
12. **Varios acudientes por menor:** hoy la solicitud admite un acudiente por menor. Que firmen los dos padres depende de #28 (acudientes múltiples).
13. **Contrato de transmisión de datos** entre cada escuela (Responsable) y SportMaps (Encargado): ¿se firma con este mismo módulo al activar la escuela? **A VALIDAR CON ABOGADO.**

## 13. Migración y compatibilidad

- **Monster (1.009 documentos, 144 fichas sin cuenta):** se conservan intactos. Se les asigna `requirement_id` por tipo, `status = verificado` solo si la escuela lo decide (hoy 0 verificados) y `subido_por_rol = escuela`. Ningún archivo se mueve ni se borra.
- **Al vincular una ficha a una cuenta:** los documentos acompañan la ficha (ya lo resuelve `migrate_unregistered_athlete_to_profile`, migración `20261020111530`). Se prueba de nuevo con documentos reales antes de dar por cerrada la fase.
- **Los 70 archivos de familias en el almacenamiento (42 padres):** un script de una sola vez crea la fila en `athlete_documents` con el tipo deducido del prefijo (`identity-` → documento del deportista, `eps-` → EPS), en `en_revision`, sin mover el archivo; los que no se puedan clasificar se dejan como `other`. **Antes de ejecutar:** simulacro con conteo.
- **`UploadChildDocumentsDialog`:** se reemplaza por la nueva pantalla; el diálogo viejo queda como alias hasta que se confirme que nadie lo usa.
- **Las firmas escaneadas existentes** se marcan «firma escaneada», no «firma en pantalla».

## 14. Auditoría y pruebas (obligatorias antes de cerrar cada fase)

**Auditoría de seguridad (al terminar F0, F2 y F3):**
- `npm run seguridad:invariantes` sin violaciones críticas; I1 a I4 revisados sobre las tablas nuevas.
- Lista de **todas** las policies de cada tabla nueva con `pg_policies` (las policies son permisivas y se suman).
- Ninguna tabla nueva legible por `anon` y **ninguna** RPC nueva ejecutable por `anon`: la ruta pública de firma y la de verificación pasan por el BFF con el rol de servicio (corrige la v0.1, que preveía dos RPC para `anon`).
- `GRANT EXECUTE` explícito por RPC y revocado a `PUBLIC` y `anon` donde corresponda.
- Archivos: bucket privado, URLs firmadas de corta duración, sin listado desde el cliente.
- Tokens y códigos: guardados como hash, de un solo uso, con vencimiento y límite de intentos; no aparecen en registros.
- Ruta pública de firma: cabeceras de seguridad, política de seguridad de contenido, protección contra peticiones cruzadas (CSRF) y límite de tasa por dirección de red; CAPTCHA solo si se detecta abuso.
- Ley 1581: texto de consentimiento, finalidad, retención y derecho de supresión revisados.

**Pruebas:**
- **Base, con sesiones simuladas dentro de una transacción que se revierte** (`set_config('request.jwt.claims', …)` + `set local role authenticated`): acudiente ve y escribe solo lo suyo; otro acudiente no ve nada; coach sin descarga de identidad; staff sin verificar; admin sí; `anon` nada. Pruebas negativas explícitas (el padre no verifica, no ve el hijo ajeno, no inserta directo).
- **Concurrencia:** dos subidas del mismo requisito a la vez no dejan dos versiones vigentes; un enlace de firma usado dos veces a la vez firma una sola.
- **Firma:** evidencia completa y inmutable; el PDF sellado trae la huella del original; un enlace consumido, vencido o con demasiados intentos responde igual (sin revelar cuál).
- **Código:** firmar sin código verificado o con la sesión de 15 minutos vencida se rechaza; el sexto intento sobre un mismo código falla aunque sea el correcto; el cuarto envío en una hora se rechaza; intentos repartidos entre varias direcciones de red no superan el tope por firmante.
- **Varios firmantes:** con dos firmantes la solicitud solo queda firmada cuando firman ambos; si uno rechaza, el enlace del otro deja de servir; un menor sin acudiente no se puede crear ni completar.
- **Documento congelado:** editar la plantilla después de enviar no cambia lo enviado.
- **Integridad:** alterar un byte del PDF final hace que la verificación pública diga «no coincide»; alterar o borrar un evento rompe la cadena y la comprobación lo detecta; la verificación pública no revela nombres ni escuela.
- **Contenido:** nombres con tildes, ñ, muy largos o con etiquetas HTML salen como texto en el PDF y en el panel de la escuela; las fechas se guardan en UTC y se muestran en hora de Bogotá.
- **Copia del firmante:** el enlace de descarga vencido no sirve, y compartido no da acceso a nada más que a ese PDF.
- **BFF:** pruebas unitarias de las rutas nuevas y de límites de tasa.
- **Frontend:** `tsc`, eslint y pruebas de los componentes; **e2e en celular** (subir con cámara, reemplazar, firmar) a 360, 768 y 1440 px (`scripts/qa-responsive`).
- **QA real:** con una escuela de prueba y dos cuentas reales (acudiente y admin); lo que toque WhatsApp se prueba con mensajes reales.
- **Migración de datos:** simulacro con conteo antes y después (1.009 y 70).

## 15. Métricas de éxito (con línea base del 2026-10-23)

| Métrica | Línea base | Meta |
|---|---|---|
| Escuelas que pueden pedir documentos desde la app | 1 de 371 (solo Monster, por script) | Todas |
| Documentos subidos desde la app por la familia | **0** (0 de 1.009 con autor) | > 70 % de las fichas con cuenta |
| Tipos que la familia puede subir | 2 | Todos los del catálogo de su escuela |
| Archivos de familias con fila en la base | 0 de 70 | 70 de 70 |
| Carpetas completas en Monster (7 de 7) | 124 de 144 | 144 de 144 en 30 días |
| Documentos verificados | 0 de 1.009 | Los de las carpetas completas |
| Firmas con evidencia | 0 | 100 % de las firmas nuevas |
| Fichas de Monster vinculadas a una familia | 0 de 144 | Medir con la ola de invitaciones |
| Tiempo para completar la carpeta desde el celular | no medido | < 5 min mediana |

Cada fase se cierra con su número «antes y después» tomado de la base viva con consultas puntuales (sin barridos de catálogo: regla de Disk IO).

## 16. Fases

La regla vigente del usuario es **todo de corrido** (base, BFF, frontend y pruebas en una pasada, sin ramas por fase). Las fases ordenan el trabajo y los puntos de auditoría; **se crea una rama por fase solo si el usuario lo pide**. Una sola sesión aplica migraciones; los tipos generados se regeneran una vez al final del lote.

| Fase | Contenido | Se cierra con |
|---|---|---|
| **F0 · Base** | Catálogo por escuela, ampliación de `athlete_documents`, RLS, RPC de lectura y subida, `document_consents`, `document_access_log`. Migración de Monster y de los 70 archivos (simulacro primero) | Auditoría de seguridad F0 + pruebas de sesión simulada |
| **F1 · Subida y revisión** | Pantalla de la familia (lista de pendientes, subir, reemplazar, rechazo), bandeja y revisión de la escuela, configuración de requisitos | e2e en celular + QR real con Monster |
| **F2 · Firma aparte** | Lienzo, `signature_events`, evidencia, firma escaneada marcada, panel de evidencia | Auditoría F2 + pruebas de inmutabilidad |
| **F3a · Firma del documento: base** | **Someter a Meta la plantilla de autenticación (primer día).** Plantillas con versiones, solicitud con documento congelado, firmantes, eventos encadenados, almacenamiento | Pruebas de sesión simulada + inmutabilidad de eventos |
| **F3b · Firma del documento: flujo** | Ruta pública `/firma/<token>`, OTP por correo y por WhatsApp, sesión de 15 minutos, aceptar y rechazar, varios firmantes, sellado y certificado de evidencias | Auditoría F3 + prueba de enlace de un solo uso concurrente + código real recibido por WhatsApp |
| **F3c · Firma del documento: operación** | Panel de la escuela (quién falta, reenviar, cancelar), copia al firmante, avisos | QA real con dos firmantes |
| **F3d · Firma del documento: endurecimiento** | Pruebas de seguridad, límites de tasa, registros sin datos sensibles, página `/verificar-firma` | Auditoría de cierre. **No sale a producción sin la plantilla de WhatsApp aprobada** |
| **F4 · Avisos y tableros** | Avisos por WhatsApp y correo, «por vencer», lote «Avisar a quienes faltan», reporte de auditoría, métricas | Medición contra la línea base |

**Dependencias:** el código de escuela (#29) ayuda a que haya familias con cuenta a quienes pedirles documentos, pero **no bloquea** F0 a F3 porque el enlace de un solo uso sirve a las fichas sin cuenta.

**Tamaño de F3 (orientativo):** el borrador de origen estima 4 a 5 semanas de una persona para F3a a F3d. **No incluye F0 ni F1**, que van antes: el PDF sellado se guarda en la carpeta del deportista (`athlete_documents`) y en el bucket nuevo.

## 17. Criterios de aceptación

- Una escuela nueva, sin intervención de SportMaps, define sus requisitos y los ve reflejados en la pantalla de la familia.
- Una familia con celular sube todos los documentos de su catálogo, ve «faltan N de M» y recibe el motivo de un rechazo.
- Un acudiente **nunca** ve ni descarga documentos de otra familia (prueba negativa verde).
- El coach no descarga identidad ni salud (prueba negativa verde).
- Toda firma nueva guarda su evidencia completa, inmutable, y el PDF sellado trae la huella del original.
- Un enlace de firma sirve **una sola vez**, incluso con dos intentos simultáneos.
- Nadie firma por enlace sin un código verificado en los últimos 15 minutos.
- Una solicitud con dos firmantes solo queda firmada cuando firman los dos, y la de un menor nunca se completa sin su acudiente.
- El PDF final trae su certificado de evidencias y cualquier persona puede comprobar su huella en `/verificar-firma` sin ver datos de nadie.
- El firmante recibe su copia.
- Los 1.009 documentos de Monster y los 70 archivos de familias siguen accesibles tras la migración, con conteo antes y después igual.
- `npm run seguridad:invariantes` sin violaciones críticas y todas las policies de las tablas nuevas listadas y revisadas.
- Ningún mensaje o correo sale con un enlace a `localhost`.
