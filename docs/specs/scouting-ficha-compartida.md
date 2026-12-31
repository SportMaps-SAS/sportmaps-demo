# Scouting — ficha compartida con autorización del acudiente (U7)

**Estado:** borrador para aprobar. Nada de esto está aplicado en la base ni escrito como migración.
**Depende de:** `ficha-y-progreso-unificado.md` (U0–U5), `documentos-y-firmas.md` (la firma de la autorización es opcional), `reportes-periodicos-de-rendimiento.md`.
**Generador del PDF:** `bff/src/utils/fichaScouting.ts` (`dibujarScouting`, `dibujarDossier`). Ya existe y se prueba con datos de ejemplo.

## 1. Qué es y qué NO es

La **ficha de progreso** es para la familia: cómo va el deportista. La **ficha de scouting** es otra pieza, de una hoja, para alguien de afuera (ojeador, otro club, academia, universidad) que decide si lo quiere ver jugar. Lo que un ojeador necesita no es lo que una familia quiere leer, y por eso no se mezclan.

NO es: un buscador de talentos ni un listado público, ni un ranking, ni una comparación entre clubes. **Solo existe cuando el acudiente decide compartirla, con quién y por cuánto tiempo.**

## 2. Principios (no se negocian)

1. **El acudiente decide, no el club.** El club puede preparar y proponer; solo el acudiente (o el deportista mayor de edad) crea el enlace. Un menor jamás queda expuesto por decisión del club.
2. **Menores bajo su acudiente.** El contacto que se muestra es el **del club**, nunca el del menor ni el de la familia. La hoja dice «es menor: no lo contacte directamente».
3. **Lo compartido es una foto congelada.** El enlace sirve el *snapshot* que el acudiente vio y aprobó en la vista previa, no datos vivos. Si cambia algo, se crea otro enlace.
4. **Con fecha de vencimiento y revocable al instante.** Por defecto 30 días, máximo 90. Revocar corta el acceso en la siguiente petición.
5. **Se sabe quién vio.** Para abrirlo, quien recibe el enlace se identifica (nombre, organización, correo) y acepta no redistribuir ni contactar al menor. Cada apertura y descarga queda en un registro que el acudiente ve.
6. **Lista blanca cerrada.** Nada de lesiones, salud, documento, dirección, teléfono ni correo del deportista o su familia. La foto solo con autorización de imagen.
7. **Sin ranking y sin comparar entre clubes.** El percentil solo sale si el grupo de pares tiene al menos 30 deportistas **del propio club**; si no, la hoja dice «sin percentil». La comparación entre clubes de SportMaps queda **apagada** hasta tener el visto del abogado.
8. **El club lo enciende.** Por escuela, apagado por defecto (`scouting_enabled`).

## 3. Lo que la hoja trae y de dónde sale (lo que ya existe vs. lo que falta)

| Bloque de la hoja | Fuente | Estado |
|---|---|---|
| Identidad, categoría, posición, lado hábil | `armarFicha` | existe |
| Valoración del entrenador por periodo, pesos, media ponderada, bajadas explicadas | `ficha_jugador_evaluaciones` (firmadas) | existe; **falta** el motivo de una bajada (nota al firmar) |
| Pruebas físicas con resultado anterior y nivel | `performance_entries` + baremos | existe |
| Estatura/peso en el tiempo (curva) | `performance_entries` | existe |
| Edad relativa (mes de nacimiento) | `date_of_birth` | derivable; solo se muestra el **mes y el año**, nunca la fecha completa |
| Datos por posición y por 70 min, titularidades, minutos, posibles partidos | `match_lineups`, `match_lineup_players`, `match_player_stints` | existen; **falta** el servicio que los agrega por temporada y los lleva a «por 70 min» |
| Nivel de competencia (torneo, liga, categoría) | `competition_results` / torneos | **falta** un campo de nivel por equipo/torneo |
| Video (clips o enlace) | `school_videos`, `school_video_clips` | existen; **falta** elegir cuáles se comparten y dar acceso con vencimiento |
| Posición secundaria, qué aporta, qué debe mirar el ojeador, situación deportiva (club inscrito, disponibilidad, carta de salida) | — | **no existe**: perfil de scouting que redacta el entrenador y revisa el acudiente |
| Contacto del club | ajustes de la escuela | **falta** un contacto de scouting por club (nombre, cargo, correo, teléfono) |
| Percentil con tamaño de la muestra | cálculo sobre el propio club | **falta**; ver principio 7 |

## 4. Flujo

1. **El entrenador completa el perfil de scouting** del deportista (posición secundaria, qué aporta, qué debe mirar el ojeador, disponibilidad). Es un texto del club, firmado como el resto de la ficha.
2. **El acudiente abre «Compartir con un ojeador»** en la app. Ve la **vista previa exacta** de lo que se enviará, con casillas por sección (progreso, datos de posición, pruebas físicas, video, contacto del club). Lo que desmarca no viaja.
3. Elige **vencimiento** (7, 30 o 90 días) y, si quiere, para quién es (etiqueta libre: «Club X»). Lee y **acepta la autorización** (texto versionado). Opcional por club: la autorización se firma con la firma electrónica del módulo de firmas.
4. El sistema crea el enlace y lo muestra **una sola vez** (se guarda solo su huella). El acudiente lo envía como quiera: copiar, WhatsApp, correo.
5. **Quien recibe el enlace** abre una página sin sesión, se identifica, acepta las condiciones y ve la hoja; puede descargar el PDF, que sale con **su nombre y la fecha como marca de agua** (disuade la redistribución).
6. El acudiente ve en su pantalla **quién abrió y cuándo**, y puede **revocar** en un clic.

## 5. Modelo de datos propuesto (a aprobar antes de escribir migraciones)

Todo con `text + CHECK`, `SET search_path`, `GRANT EXECUTE` explícito (nunca a `anon` salvo lo público demostrado) y policies con `(SELECT auth.uid())` envuelto. FKs de negocio a `profiles(id)`.

**`scouting_perfiles`** — lo que el club redacta, por deportista (`UNIQUE (school_id, subject_type, subject_id)`)
`school_id, subject_type, subject_id, posicion_secundaria, aporta, mirar, disponibilidad, situacion, videos_ids uuid[], updated_by, updated_at`. Escribe el entrenador/administración (`user_staff_school_ids()`); la familia lo lee.

**`scouting_contactos`** — contacto de scouting del club (`school_id` único): `nombre, cargo, correo, telefono`. Solo administración (`user_admin_school_ids()`).

**`scouting_autorizaciones`** — el consentimiento del acudiente, versionado (patrón de `body_metric_consents`)
`id, school_id, subject_type, subject_id, grantor_id, policy_version, texto_sha256, firma_solicitud_id (opcional), granted_at`. Inmutable.

**`scouting_enlaces`** — lo compartido
`id, school_id, subject_type, subject_id, autorizacion_id, evaluacion_id (la firmada que se congeló), token_hash (sha256, único), secciones text[] CHECK ⊆ {progreso, posicion, fisico, video, contacto}, destinatario_etiqueta, snapshot jsonb (ScoutingDatos congelado), pdf_sha256, expira_en, revocado_en, revocado_por, creado_en`. CHECK `expira_en <= creado_en + 90 días`.

**`scouting_aperturas`** — quién vio (solo escribe el BFF con `service_role`)
`id, enlace_id, visto_en, accion text CHECK IN ('abrio','pdf','video'), visitante_nombre, visitante_org, visitante_correo, acepto_condiciones boolean, ip_hash, ua_hash`. Las IP y el agente se guardan **con hash y sal**, no en claro. Retención 12 meses.

**RPCs `SECURITY DEFINER`** (una sola transacción cada una; validan el alcance **adentro**):
- `scouting_crear_enlace(p_subject_type, p_subject_id, p_school_id, p_secciones, p_dias, p_etiqueta, p_policy_version)` → solo el acudiente del menor (o el propio deportista mayor de 18) y solo si el club tiene `scouting_enabled`; congela el snapshot, inserta autorización + enlace y devuelve el id (el token lo genera el BFF y entrega el hash).
- `scouting_revocar_enlace(p_id)` → solo quien lo creó, o administración del club como medida de emergencia (queda registrado quién).
- Lectura del registro de aperturas: policy `SELECT` para el acudiente que creó el enlace.

**Flag:** `school_settings.scouting_enabled boolean default false`.

## 6. BFF y frontend

- **Privadas (sesión):** `GET/PUT /api/v1/scouting/perfil/:tipo/:id` (entrenador), `GET .../vista-previa` (acudiente: arma `ScoutingDatos` con la misma lista blanca), `POST /api/v1/scouting/enlaces`, `GET /api/v1/scouting/enlaces?school_id&sujeto`, `POST .../:id/revocar`, `GET .../:id/aperturas`.
- **Pública (sin sesión):** `POST /api/v1/scouting/p/:token/entrar` (identificación + condiciones → cookie de sesión corta de lectura), `GET /api/v1/scouting/p/:token` (JSON del snapshot), `GET /api/v1/scouting/p/:token/pdf`. Reglas: limitador estricto por IP y por token; respuestas **idénticas** (404) para token inexistente, vencido o revocado; `Cache-Control: no-store` y `X-Robots-Tag: noindex`; el token es de 32 bytes aleatorios y la búsqueda es por hash.
- **Frontend:** pantalla del acudiente (vista previa con casillas, vencimiento, historial de aperturas, revocar), editor del perfil de scouting para el entrenador, página pública `/scouting/:token`.
- **PDF:** se dibuja desde el **snapshot**, nunca desde datos vivos. La marca de agua con el nombre del visitante se agrega al servirlo.

## 7. Fases

| Fase | Entrega | Criterio |
|---|---|---|
| **S0** | Este spec aprobado + visto del abogado sobre el texto de la autorización y las transferencias | decisiones de §8 resueltas |
| **S1** | Migración (tablas, RPCs, flag) en el gemelo, con invariantes de seguridad y radio medido | `seguridad:invariantes` limpio; un tercero no lee nada sin token |
| **S2** | BFF: perfil, vista previa, crear/revocar, ruta pública, registro de aperturas; pruebas de privacidad | 401/404 uniformes; la familia de otro niño no ve nada |
| **S3** | Frontend: acudiente, entrenador y página pública | recorrido completo en el gemelo con una cuenta real |
| **S4** | Agregador de partidos «por 70 min» y nivel de competencia | cifras cuadran contra el acta |
| **S5** | Firma electrónica de la autorización (opcional por club), recordatorio de vencimiento | constancia sellada |

## 8. Decisiones pendientes (con recomendación)

1. **Edad mínima para compartir.** *Recomendación:* 12 años; por debajo, el scouting no se ofrece (el club puede subirla o bajarla).
2. **Vencimiento por defecto.** *Recomendación:* 30 días, tope de 90.
3. **Identificación del visitante.** *Recomendación:* obligatoria (nombre, organización, correo) con aceptación de condiciones. Sin verificar el correo en la primera versión; se verifica en S5 si hace falta.
4. **Video.** *Recomendación:* solo clips que el club ya subió, con URL firmada que vence con el enlace; nada de enlaces públicos de YouTube dentro de la hoja.
5. **Percentil.** *Recomendación:* solo contra el propio club con n ≥ 30; la comparación entre clubes queda fuera hasta que el abogado la apruebe (tratamiento agregado de datos de menores entre responsables distintos).
6. **Deportistas mayores de 18.** *Recomendación:* ellos mismos comparten, sin acudiente.
7. **Quién propone.** *Recomendación:* el club puede dejar una **sugerencia** («Mateo tiene perfil para compartir»), pero nunca crear el enlace.
8. **Autorización firmada con firma electrónica.** *Recomendación:* opcional por club en S5; en S1–S4 basta la aceptación registrada con versión y huella del texto.
9. **Dónde se aloja el texto legal y qué dice.** Lo redacta el abogado. Puntos a revisar: tratamiento de datos de menores con autorización del representante legal (Ley 1581 de 2012, art. 7, y la jurisprudencia que lo condiciona al interés superior del menor), finalidad informada, posible **transferencia internacional** si el ojeador está fuera de Colombia, y derechos de supresión y revocatoria.

## 9. Riesgos

- **Redistribución** una vez descargado el PDF: se mitiga con marca de agua nominal y vencimiento, no se elimina. Se le dice al acudiente.
- **Dato falso o desactualizado** en la hoja: por eso es un snapshot con fecha de corte y versión visibles.
- **Presión sobre menores:** sin ranking, sin percentil entre clubes y con edad mínima.
- **Carga:** la ruta pública es la única sin sesión; limitador estricto y sin trabajo pesado (el PDF se genera al pedirlo y se puede cachear por `pdf_sha256`).

## 10. Libertad y traslado entre clubes (pedido del 2026-12-30)

Lo dicho por el producto, tal cual, para convertirlo en spec propio antes de construir:

1. **La familia ve la ficha, no la descarga.** El PDF le llega por **correo o WhatsApp**, y solo si está **al día** (misma regla del paz y salvo: sin cobros vencidos). Ya está hecho en el BFF el chequeo (`GET /fichas/:tipo/:id/envio`) y el bloqueo de la descarga directa; **falta el envío** (ver §10.3).
2. **Libertad.** La familia puede **solicitar la libertad** (carta de salida) para buscar otro club. Con la libertad se habilita llevar la ficha.
3. **Club destino en SportMaps:** al presentar la ficha (código o QR), el club destino **crea de inmediato al deportista con sus datos** (ficha, historial, evaluación firmada), sin volver a digitar. Es un **traslado**, y entra en conflicto con la regla de «menores bajo su acudiente»: lo autoriza el acudiente, nunca el club de origen ni el de destino.
4. **Club destino fuera de SportMaps:** al escanear el QR se le invita a **integrarse con nosotros** (flujo comercial: registro del club y creación de su cuenta).
5. **Resúmenes por categoría y reportes del equipo: solo administración.** Hecho en el BFF y en el botón del frontend.

### 10.1 Qué hay que decidir antes de construir el traslado
- ¿La libertad exige estar **al día** (paz y salvo) o solo la entrega del PDF? *Recomendación:* la libertad la concede el club (con su paz y salvo), y el traslado de datos exige además el visto del acudiente.
- ¿Qué viaja al club destino? *Recomendación:* identidad, categoría, posición, evaluaciones **firmadas**, pruebas físicas y mediciones. **No** viajan pagos, notas internas del club (`observaciones_club`), ni nada de salud.
- ¿El club de origen conserva su copia? *Recomendación:* sí, con el deportista marcado como «traslado a otro club»; la supresión es derecho del titular, no del club.
- ¿Sello de verificación? El QR de la ficha apunta a una verificación con huella: el club destino confirma que lo recibido no fue alterado.

### 10.2 Relación con el scouting
El scouting es compartir **para ser visto**; el traslado es **cambiar de club**. Comparten piezas (autorización del acudiente, snapshot congelado, QR, registro de aperturas) pero son flujos distintos y con consecuencias distintas: no se mezclan en una misma tabla ni en una misma pantalla.

### 10.3 Canales de envío (lo que falta para cerrar el punto 1)
- **Correo:** sale hoy por la función `send-email`; hay que confirmar que acepte adjuntos o enviar un **enlace de descarga con vencimiento** (preferible: no viaja el PDF por correo).
- **WhatsApp:** requiere una **plantilla nueva aprobada por Meta** (como `informe_pruebas_listo`) y subir el documento por la integración del club.
- Registro de cada envío (quién, cuándo, canal) y límite por día para que no sea un canal de spam.

---

## 11. Decisiones del 2026-12-31 (recomendaciones adoptadas)

| # | Tema | Decisión | Estado |
|---|---|---|---|
| 1 | Edad mínima | Piso **12 años**; el club puede subirla hasta 18 pero **no bajarla**. Bajar de 12 es decisión de plataforma, con migración y concepto legal. | Hecho: migración `20261231104855` (CHECK 12–18). |
| 2 | Vigencia y tope | 30 días por defecto, tope 90, máximo 5 enlaces vigentes por deportista. | Ya vigente. |
| 3 | Identidad del visitante | Hoy es autodeclarada (nombre y organización) y los textos no deben prometer lo contrario. **S5:** código de un solo uso al correo del visitante antes de entregar el PDF; la apertura guarda `correo_verificado`. | Pendiente (S5). |
| 4 | Percentil entre clubes | Apagado. Solo percentil dentro del propio club con n ≥ 30. Se enciende con concepto del abogado y base legal para cruzar datos de menores. | Vigente. |
| 5 | Texto de autorización | Revisión legal obligatoria **antes de encender el scouting en un club real** (Ley 1581/2012 art. 7, datos de menores, transferencia internacional). Al aprobarse: se versiona `policy_version` y su sha256 queda en cada autorización. | Pendiente (abogado). |
| 6 | Bloque «Ver video» del PDF | Se dibuja **solo si hay clips elegibles**; en F1 el snapshot viaja sin video y el PDF no muestra QR ni rótulo. | Hecho. |
| 7 | WhatsApp | Crear plantilla en Meta; el envío responde 501 hasta que esté aprobada (ver §11.2). | Pendiente (Meta). |

### 11.1 «Libertad» y traslado de club (esqueleto, requiere spec propio)
- Solo el acudiente (o el deportista mayor de edad) la solicita; **no** la decide el club de origen.
- Exige estar a paz y salvo (misma regla de «al día» de la descarga de la ficha). Si debe, ve qué le falta; no se bloquea la ficha ya firmada.
- Viaja: ficha **firmada** y su historial de periodos (bandas y medias según las reglas de privacidad). **No viaja:** cobros, lesiones, documento de identidad, salud, notas internas del club.
- Si el club destino está en SportMaps, crea el deportista de inmediato con esos datos, previa aceptación del acudiente del lado receptor. Si no está, el QR de verificación de la ficha lo invita a integrarse; los resúmenes y reportes de equipo siguen siendo solo para administración.
- Deja constancia: quién pidió, cuándo, qué se entregó y a quién (registro auditable, no editable).

### 11.2 Plantilla de WhatsApp propuesta (Meta)
- Nombre: `ficha_deportista_enlace` · categoría **UTILITY** · idioma `es`.
- Cuerpo: «Hola {{1}}, la ficha de {{2}} ya está lista. Descárgala aquí: {{3}}. El enlace vence el {{4}}.»
- Variables: acudiente, deportista, URL de `/api/v1/public/ficha-pdf/:token`, fecha de vencimiento. Sin datos de salud ni puntajes en el texto.
- Al aprobarse, la ruta `POST /fichas/:tipo/:id/enviar` con `canal:'whatsapp'` deja de responder 501.

