# Roadmap 2027: un solo sistema operativo, en fases de una semana

Fecha: 2026-12-30 · Estado: **para aprobar** · Reemplaza el orden de §7 y §10.4 de [`roadmap-cierre-2026-y-2027-ecosistema.md`](roadmap-cierre-2026-y-2027-ecosistema.md) (v1, que queda como insumo y registro de lo que respondió cada sesión).

**Qué cambió:** se pasó de 4 trimestres a 10 fases de una semana, hasta el 14 de marzo. Cada fase deja una sola cosa funcionando con una escuela real. Lo que viene después no tiene fecha: tiene una condición para abrirse (§6).

**Cómo se verificó:** lectura del repo `sportmaps-demo` (`origin/develop` 66292bd1 y `origin/main` 8d5552e1, 29-dic), del worktree `wt-loop` y de sportmaps.co en vivo (30-dic). No se consultó la base ni se ejecutó la app. Lo que no se pudo confirmar dice **[VERIFICAR]**.

> **Comprobado de nuevo el 30-dic al guardar este archivo (solo lectura):** hay 81 worktrees; la rama `origin/loop/SEG-33` existe y no está contenida en ninguna otra rama remota; `2ae2b69a` (firma) está en `origin/main`; hay 7 migraciones sin trackear (`20261229120353`, `20261229175313`, tres de Spaces F0, `schools_pais_moneda_zona` y `payment_gateway_catalog`); los tres servicios de `render.yaml` apuntan al mismo `SUPABASE_URL`. Sobre la landing: `Canchas.tsx` local sigue con 11 coincidencias de «primeros 50» y `Partners.tsx` local con 4 de «comision» (la copia local puede diferir de lo publicado).

---

## 1. El diagnóstico

A SportMaps no le faltan módulos. Le falta que los que ya existen se comporten como un solo producto y lleguen a las escuelas.

- La V2 de la escuela está construida en parte, pero **las escuelas reales siguen en la versión clásica**. Solo las cuentas `test` y `demo` arrancan en V2.
- La corrección de seguridad SEG-33 está escrita desde el 27-nov y **su rama sigue sin unirse a develop**.
- Firma electrónica está en `main`, sin una prueba real. Dorsales está en develop, sin que nadie haya visto la pantalla en un navegador.
- Hay **80 worktrees** registrados y 36 ramas locales que git no ve unidas a develop (varias son copias de releases).

La IA acortó escribir código. No acortó revisarlo, publicarlo, probarlo con una escuela ni esperar a terceros. Por eso las fases son cortas y **ninguna se cierra con código escrito: se cierra con alguien usándolo**.

## 2. Lo que el documento anterior daba por cierto y ya no lo es

| Decía | Lo que hay hoy | Efecto en el plan |
|---|---|---|
| «Sin código ni migraciones» | Hay 5 migraciones del 30-dic: 3 de Spaces F0 y 2 multipaís. Sus propios documentos dicen que no están aplicadas | No aplicarlas todavía. Solo se commitean |
| Spaces F0 por aprobar (P10) | Su plan dice aprobado el 30-dic y ensayado 73/73 en el gemelo local | Cursos puede adelantarse de abril a marzo |
| Mensajes del acudiente (B3) «tras cerrar RLS» | La migración **quita toda escritura** en `messages`, y su plan dice que el chat futuro no usará esa tabla. La tabla tiene 0 filas | B3 no queda desbloqueado: necesita otro diseño. Sale del Q1; se usa WhatsApp |
| «Sin SSR, nada público posiciona» y «sin sitemap» | Es cierto para la app. **La landing sí tiene** sitemap (~300 URLs), prerender y 5 páginas de clubes | El directorio se publica en la landing. No hace falta SSR en la app |
| Falta captura «crea tu escuela» en torneos | La ficha pública de equipo ya enlaza a `/register` con UTM, pero nada en el código lee esos UTM | Falta guardar el origen, no crear el botón |
| Aprobación masiva por construir (B2) | `BulkApproveGreensDialog` ya existe en Cobros. Falta llevarla a «Hoy» y decidir el «Deshacer» | De tamaño M a S |
| Contradicción sobre firma en `main` | `2ae2b69a` **está en `origin/main`** | Cerrado. Falta la prueba real |
| SobreNosotros con «100K+» y «500+» | Ya no aparece en vivo | Cerrado |
| Partners con comisiones inexistentes | **Sigue en vivo**: promete comisiones recurrentes | Fase 0 |
| Canchas «primeros 50, 3 meses gratis» | **Sigue en vivo**. Contradice tu decisión del 14-oct (un mes) | Fase 0 |
| Efipay en julio–septiembre | Según lo que me contaste, tu cuenta ya está activa y falta dar de alta a cada escuela | Pasa a enero |
| Separar ambientes (G0.2) | Los tres BFF (dev, stg y prod) apuntan a la **misma base** en `render.yaml` | Fase 1, antes de cualquier función nueva |

**Además:** `docs/ROADMAP.md` se declara «el único roadmap». Este documento sería el segundo. En la Fase 0 se integra allí como el corte vigente.

## 3. Qué significa «un solo sistema operativo»

Son siete piezas compartidas. Todo módulo nuevo las usa; ninguno crea la suya.

| # | Pieza | Cómo está hoy | Cómo queda | Fase |
|---|---|---|---|---|
| 1 | **Hoy** (pendientes) | El entrenador tiene pendientes; la escuela no tiene agregador | Un solo contrato de pendiente (tipo, urgencia, acción, rol). Cada módulo publica ahí | 2 |
| 2 | **Navegación** | Dos árboles de menú de escuela, más clásico y V2 a la vez | V2 para todos y un solo árbol por rol | 3 |
| 3 | **Dinero** | Varios caminos para registrar un pago, código de cobro recurrente viejo, dos webhooks de Wompi por aclarar | Un camino de cobro, con cada pasarela como adaptador y las llaves de quien cobra | 4 |
| 4 | **Identidad y roles** | El registro por correo ofrece 9 roles; por Google faltan las canchas | Una sola lista de roles y una cuenta con varios roles | 5 |
| 5 | **Cara pública** | Escuela, entrenador, evento, cancha y tienda, cada uno por su lado | Un patrón de perfil público, indexado desde la landing | 6 y 7 |
| 6 | **Ficha de la persona** | Ficha encendida para todas las escuelas; carnet y PDF aparte | Una ficha; carnet, PDF e informe son vistas de ella | 7 y 8 |
| 7 | **Comunicación** | WhatsApp, notificaciones, `messages` vacío y chat de tienda | WhatsApp y notificaciones por el despachador. Sin chat propio por ahora | 0 y 2 |

**Regla de entrada:** si una función no usa estas piezas o no mejora una de ellas, no entra antes del 14 de marzo.

## 4. Las fases

Reglas para todas:

- **Una semana, un resultado.** Si el jueves no se ve posible, se recorta el alcance; la fecha no se mueve.
- **Terminado** quiere decir: en `main`, desplegado, visto en un celular real y usado por una escuela, con un número de antes y después.
- **Dos carriles de código como máximo**, y una sola sesión que aplica migraciones.
- Siguen vigentes: publicar solo lo que corre, menores bajo su acudiente, y SportMaps no mueve plata de terceros.

### Fase 0 · Orden en casa — 30 dic a 3 ene

**Resultado:** nada valioso vive solo en tu disco y la web no promete lo que no existe.

1. Commitear lo que no está en git: auditoría de roles, este roadmap, specs de cursos y multipaís, y las 6 migraciones pendientes. Cada sesión sube solo lo suyo, sin `git add -A`.
2. Commitear también la ficha U5, el widget de Mapi, los cierres de la sesión de IA y el `ROADMAP.md` del loop.
3. Aplicar **solo** `20261229120353` (cierre de `messages`). Las de Spaces y multipaís esperan.
4. Landing: retirar Partners con redirección y corregir la oferta de Canchas. Agregar el guardián de promesas al build.
5. Retirar de la venta el addon de nutrición: la página está vacía.
6. Integrar este plan en `docs/ROADMAP.md`. Retirar el loop y pasar su cola aquí.
7. Limpiar worktrees: revisar cada uno, borrar los que ya están en develop y dejar máximo 5.
8. Arrancar los relojes externos de §5.

**Sale cuando:** `git status` limpio, máximo 5 worktrees y `/partners` redirige.
**Si no alcanza:** se aplaza el punto 7.

### Fase 1 · Separar pruebas de producción — 4 a 10 ene

**Resultado:** ningún agente ni prueba puede tocar datos de una escuela real.

- Seguir `separar-prod-de-dev-stg.md`: la base actual queda como producción y dev/staging pasan a un proyecto nuevo con datos de ejemplo. Antes, confirmar el costo del segundo proyecto.
- Pasarelas en sandbox fuera de producción.
- Unir SEG-33 (hay que actualizar la rama, tiene un mes) y cerrar SEG-32 y MOD-17.
- Arreglar los 3 tests del BFF que fallan **[VERIFICAR si siguen rotos]**.

**Sale cuando:** una prueba demuestra que dev no lee ni escribe en producción, y SEG-33 está en `main`.
**Si no alcanza:** se separa dev y staging queda para la semana siguiente. La limpieza de cuentas de prueba en producción va después, con lista aprobada por ti.

### Fase 2 · «Hoy» de la escuela — 11 a 17 ene

**Resultado:** el dueño abre la app, ve qué necesita de él y lo resuelve ahí.

- Agregador de pendientes: comprobantes, vencidos, solicitudes de ingreso y entrenadores sin lista (B1).
- Aprobar en grupo los comprobantes que coinciden, desde «Hoy» (B2). Nunca con `parent_id` nulo; la familia ve «recibido» hasta que alguien aprueba.
- Deportistas en riesgo como un tipo más de pendiente (B8). Sin mensajes automáticos.

**Ojo con «Deshacer»:** la regla actual del código lo prohíbe en pagos. Propuesta: esperar 8 segundos **antes** de escribir y de avisar a la familia. Así no se revierte un pago; simplemente no llegó a ocurrir.

**Sale cuando:** un dueño real aprueba 9 comprobantes en 30 segundos o menos. La meta de la spec es pasar de 36 toques a 4.
**Si no alcanza:** sale B8.

### Fase 3 · V2 en escuelas reales — 18 a 24 ene

**Resultado:** las primeras dos escuelas trabajan en V2 todos los días.

- Interruptor de piloto por escuela. El código ya lo espera, pero la columna no existe.
- Empezar con **Besser y Monster**. Dynasty entra después: su administración trabaja en papel y necesita acompañamiento.
- Un solo árbol de menú para `school` y `school_admin`.
- Borrar las ~2.800 líneas muertas de organizador y resolver las pantallas de admin sin menú (C1, C2, C4).

**Sale cuando:** las dos escuelas completan 5 días sin volver a la clásica, o se sabe exactamente qué las hizo volver.
**Si no alcanza:** queda una sola escuela. La limpieza de código se aplaza.

### Fase 4 · Dinero por un solo camino — 25 a 31 ene

**Resultado:** una escuela cobra una mensualidad por Efipay y le llega directo.

- Efipay en producción con una escuela piloto. El dinero nunca pasa por SportMaps.
- Confirmar qué webhook usa Wompi y retirar el otro (G0.3).
- Un solo modal para registrar pagos y borrar el cobro recurrente viejo (`LIMP-REC`).
- Cerrar los residuales de autopay (G0.4).

**Sale cuando:** hay un pago real conciliado de punta a punta y uno repetido a propósito que no se duplica.
**Si no alcanza:** `LIMP-REC` y el modal pasan al siguiente hueco. El webhook no se aplaza.

### Fase 5 · Puertas de entrada — 1 a 7 feb

**Resultado:** cualquiera puede registrarse y encontrar algo útil sin que lo inviten.

- Una sola lista de roles para correo y Google, con canchas incluidas (A1).
- Entrenador sin escuela: unirse por código, crear su grupo o pasar a entrenador personal (A5). Familia sin escuela: unirse por código (P8).
- Guardar de dónde llegó cada registro (UTM y enlace) y conectar `referral_code` con prueba de no regresión (P6).

**Sale cuando:** el 100 % de los registros nuevos queda con origen y rol, y ningún rol cae en una pantalla vacía.
**Referencia:** en octubre, 39 de 184 padres y atletas nuevos (21 %) quedaron sin escuela.
**Si no alcanza:** `referral_code` se aplaza.

### Fase 6 · Directorio en la landing — 8 a 14 feb

**Resultado:** Google puede encontrar a tus escuelas.

- Extender las páginas de clubes de la landing con datos de `/api/explorar`, regeneradas en cada build y dentro del sitemap.
- Solo entran escuelas con perfil público activado y permiso.
- Vista previa al compartir en WhatsApp para escuela, torneo, cancha y entrenador (P4).
- Retirar del mapa del inicio las entidades y los teléfonos sin fuente **[VERIFICAR cuáles quedan]**.
- `/explorar` sigue apagado dentro de la app.

**Sale cuando:** todas las escuelas cliente que aceptaron tienen página indexable, con botón que lleva a su clase de prueba (A8).
**Si no alcanza:** salen canchas y entrenadores; quedan las escuelas.

### Fase 7 · Perfil del entrenador — 15 a 21 feb

**Resultado:** un entrenador comparte un enlace que lo vende.

- Verificar en vivo `/entrenador/:userId` y sumarle videos de YouTube. El código para leer enlaces ya existe en partidos.
- Botón para contactar o reservar, y página en el directorio.
- El deportista ve su propia ficha (A3).

**Sale cuando:** 5 entrenadores reales publican su perfil. Los de Carmel y Besser son los primeros candidatos.
**No entra:** reseñas (requieren moderación), video propio con Bunny y portafolio de menores.

### Fase 8 · Una sola versión móvil — 22 a 28 feb

**Resultado:** Android e iOS llevan todo lo anterior.

- Congelar develop, probar en celulares reales y armar los paquetes finales. Revisar que apunten a producción: Codemagic apuntaba a `bffdev`.
- Durante la congelación solo entran arreglos.

**Sale cuando:** ambas versiones están enviadas a revisión. La fecha de aprobación depende de las tiendas.
**Si no alcanza:** sale Android primero.

### Fase 9 · Un curso real — 1 a 14 mar (dos semanas)

**Resultado:** Monster publica un curso y sus deportistas lo terminan.

- **Semana 1:** aplicar Spaces F0 y crear módulos, lecciones con video de YouTube y avance.
- **Semana 2:** cuestionario corregido en servidor, certificado y publicación.
- Gratis en esta fase. Menores: solo leen, bajo su acudiente.

**Sale cuando:** 10 personas terminan el curso.
**Si no alcanza:** el certificado se aplaza.

## 5. Relojes que la IA no acorta: arrancan esta semana

No necesitan código y sí bloquean fases. Si empiezan tarde, corren la fecha.

| Trámite | Responsable | Bloquea |
|---|---|---|
| Google Play: 12 probadores durante 14 días y estado de la consola | Brayan | Fase 8 |
| Apple: estado de cuenta y TestFlight | Brayan | Fase 8 |
| Efipay: alta de la primera escuela como comercio | Brayan y la escuela | Fase 4 |
| Panel de Wompi: a qué dirección apunta el webhook | Brayan (10 minutos) | Fase 4 |
| Permiso escrito de los clubes para nombre, logo y página | Luisa o Julián | Fase 6 |
| Abogado: firma, menores, MCP y cobros de terceros | Brayan | Firma, MCP y creadores |
| Firma electrónica: prueba real completa | Brayan | Poder ofrecerla |
| Monster: Excel de dorsales de Iván y prueba en vivo | Brayan | Cerrar dorsales |

**Carril comercial, cada semana:** Julián y Luisa siguen con demos y pruebas activas. Cada viernes se publica una sola cosa que ya funcione. La versión anterior no tenía ninguna meta de ventas; este plan necesita una (§8, decisión 5).

## 6. Después del 14 de marzo: por condición, no por trimestre

El 15 de marzo se revisa esta tabla y se arman las siguientes fases con lo que cumpla.

| Apuesta | Se abre cuando |
|---|---|
| Comunidad privada por escuela | El curso de Monster se completó y existen reportes, bloqueo y moderación |
| Comunidad pública y chat | La privada lleva 60 días sin incidentes y hay alguien que modera |
| Cobrar cursos y torneos en línea (A7) | Un mes de Efipay sin descuadres y plan de cobros aprobado |
| Invitar al otro acudiente (A6) | Spec de permisos revisada. Es la más pedible después de marzo |
| Avisos y fotos del club (B4) | Existe autorización de imagen en la base |
| Asistencia confirmada (B5) y recordatorio de cita (B6) | V2 en todas las escuelas cliente |
| Reservas en grilla (B7) y panel de organizador (B10) | Un cliente de canchas o torneos que pague |
| Video propio (Bunny) | Alguien pide video privado que YouTube no resuelve |
| Conector MCP | Visto bueno legal y limpieza de clientes `AUDIT-*` |
| Mapi moviendo plata | Un mes de medición de costo y aciertos en el piloto |
| Creadores independientes cobrando | Abogado y contador cerraron H1, H2 y H16 |
| México, Perú e idiomas | Una escuela de ese país dispuesta a pagar. Antes, solo lista de espera |
| Bold, Mercado Pago multipaís, Stripe, PayPal | Una escuela que no puede cobrar con Efipay, Wompi o Mercado Pago actual |
| Empleos deportivos, Marcas, SportPoints | El directorio tiene tráfico medible |

## 7. Los cinco números

Se miden el 4 de enero como línea base y luego cada viernes.

| Número | Meta al 14 de marzo |
|---|---|
| Escuelas cliente trabajando en V2 | Todas las que pagan |
| Tiempo para aprobar los comprobantes del día | 30 segundos para 9 |
| Registros nuevos que quedan sin escuela ni ruta | Menos del 5 % (21 % en octubre) |
| Trabajo construido y sin publicar | Nada con más de 7 días |
| Escuelas que pagan | **20** (decisión de Brayan, 2026-12-30). **Corte intermedio al 31 de enero: 9** |

> **Definición única de «escuela que paga»** (decidida por Brayan, 2026-12-30): factura SaaS pagada con monto > 0 en los **últimos 35 días**, sin contar escuelas de prueba o demo. Es la que se usa para el corte del 31 de enero (9) y la meta del 14 de marzo (20).
>
> **Línea base medida el 2026-12-30** (consulta de solo lectura a producción; 383 escuelas en total):
>
> | Criterio | Escuelas |
> |---|---|
> | **Definición única (35 días)** | **2**: Dreamers Gymnastics (pagó 11-dic) y Monster´s Volley Club (pagó 21-dic) |
> | Factura pagada con monto > 0 en los últimos 60 días | 4: las dos anteriores más Club Deportivo Besser y Dynasty Volley Club (ambas pagaron el 24-nov) |
> | Suscripción de pago `active` (pro: 7, enterprise: 3) | 10: las 4 anteriores, GYM RM (crecimiento, sin factura pagada, exenta de bloqueo) y 5 de prueba o demo (Club Campestre Demo, DEMO VIDEOS, Escuela Demo SportMaps, pruebas demo, QA Hermanos TEMPORAL) |
> | Plan enterprise `grandfathered` (heredado, no es pago nuevo) | 27 |
> | Plan gratis (starter): 1 activa, 7 en prueba, 182 con prueba vencida | 190 |
>
> **Lectura:** con la definición única hoy pagan **2**; con 60 días, 4. Besser y Dynasty salen por la ventana y no porque hayan dejado de pagar: su próximo pago cae en los próximos días y hay que confirmarlo. Las 5 cuentas de prueba no cuentan. Queda por aclarar GYM RM (¿paga por fuera de las facturas?). El pago SaaS se concilia a mano (transferencia o Bre-B), así que las facturas pueden subestimar. Para el corte del 31 de enero hay que pasar de 2 a 9.

## 8. Decisiones que necesito

Las ocho anteriores quedan en cinco. Si no respondes, se avanza con la recomendación, salvo en la 1 y la 4.

1. **¿Se autoriza hoy el commit por sesión y aplicar la migración de `messages`?** Recomiendo sí.
2. **¿Besser y Monster como primeras escuelas en V2?** Recomiendo sí.
3. **¿Se congela lo nuevo hasta el 14 de marzo?** Incluye Spaces hasta la Fase 9, multipaís y pasarelas nuevas. Recomiendo sí: es lo que hace posible el resto.
4. **¿Cobros con las llaves de quien cobra, detrás de una bandera?** Recomiendo sí, con revisión del abogado antes de abrirlo a creadores.
5. ~~¿Cuántas escuelas pagando al 14 de marzo?~~ **Resuelta el 2026-12-30: 20 escuelas pagando al 14 de marzo; corte el 31 de enero: 9.**

**Decisiones 1 a 4 resueltas el 2026-12-30:** commit por sesión y aplicar `messages` (ya estaba aplicada; ver nota de verificación), Besser y Monster en V2, congelar lo nuevo hasta el 14 de marzo (entran arreglos y lo que bloquee operación o cobro de un cliente), y cobros con llaves propias detrás de bandera (creadores solo tras el abogado).

Ya resueltas aquí: directorio antes que comunidad, YouTube antes que Bunny, empleos fuera, loop retirado y móvil a finales de febrero.

## 9. Riesgos

| Riesgo | Qué hacemos |
|---|---|
| Diez fases seguidas con una sola persona que desarrolla | Cada fase trae su recorte. Las fechas no tienen colchón: si necesitas parar una semana, todo se corre una semana y se dice |
| Un cliente pide algo urgente a mitad de fase | Entra si bloquea su operación o su cobro. Lo demás va a la lista |
| La separación de ambientes rompe crons o webhooks | Producción no se mueve; se mueven dev y staging |
| La base se satura con más consultas (Disk IO) | «Hoy» usa una sola consulta agregada; el directorio se genera en el build, no en cada visita |
| Un incidente con menores | Sin chat, sin menores como autores, sin reseñas en este tramo |

## 10. Dónde quedó cada pendiente

| Origen | Fase 0–1 | Fase 2–4 | Fase 5–9 | Por condición |
|---|---|---|---|---|
| Pendientes P1–P12 | P1, P2 (G0.2), P9, P10 (commit) | P2 (G0.3, G0.4), P12 | P3 (en landing), P4, P5, P6, P7, P8, P10 (aplicar), P11 (YouTube) | P11 (Bunny) |
| Bloque A | — | — | A1, A3, A4, A5, A8 | A2, A6, A7, A9 |
| Bloque B | — | B1, B2, B8 | — | B3, B4, B5, B6, B7, B9, B10, B11 |
| Bloque C | C3 | C1, C2, C4 | — | C5, C6 |
| Cola del loop | SEG-32, SEG-33, MOD-17, tests | G0.3, G0.4, LIMP-REC | — | — |

**Sin fase propia, para no perderlos:** G0.5 (inventario multi-escuela) y el residual de G0.1 (límites del bucket `identity-documents`) se cierran **antes de la Fase 6**, porque ahí se abre más superficie pública. DIN-9 va con la Fase 1. UX-14 y las preguntas abiertas de R0 pasan a `docs/ROADMAP.md`.
