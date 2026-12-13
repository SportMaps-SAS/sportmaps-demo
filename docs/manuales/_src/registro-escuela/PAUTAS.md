# Registro de escuelas — pautas del manual interactivo, PDF y video (2026-11-23)

Estas pautas son la fuente de verdad del trabajo. Las decisiones las tomó el usuario el 2026-11-23. El mapa del flujo sale del código (`RegisterPage.tsx`, `SchoolSetupPage.tsx`, `SchoolOnboardingWizard.tsx`, `handle_new_user`).

## 1. Alcance

- **Rol:** solo **escuela**, es decir, el dueño que crea su cuenta y su academia. No se cubren «Club / Canchas» (facility_manager) ni los demás roles.
- **Entradas que se cubren:**
  - Landing → «Registrarse» → tarjeta **Escuela**, con correo y contraseña.
  - **Google**: «Registrarme con Google» → «¿Cómo usarás SportMaps?» → «Registra tu Academia».
  - Los links de referido y de torneo («Prueba gratis») se mencionan en una línea; no tienen recorrido propio.
- **Confirmación de correo:** producción **no la pide**. De 148 registros por correo de los últimos 30 días, 147 quedaron confirmados al instante. El manual no muestra «¡Casi listo! / revisa tu correo»: tras «Crear mi cuenta» se entra directo.
- **Prueba gratis:** 1 mes desde que se crea la escuela (plan starter, `trialing`). Se explica con el aviso «Tu periodo de prueba termina en N días».

## 2. Entregables

| Pieza | Decisión |
|---|---|
| **Manual interactivo** | Una página web paso a paso **con ramas**. La escuela elige «Correo o Google» y «Equipos, Planes o Ambos», y la guía muestra solo sus pasos, cada uno con su captura real y su clip corto. Se comparte con un link y vive también en `docs/manuales/academias/`. |
| **PDF** | El manual clásico V2, con el mismo sistema visual. Las ramas van en secciones «Si elegiste…». |
| **Video** | **Un solo video largo** que recorre todas las ramas seguidas. |
| **Pantallas** | **Computador** (1440 px) para el manual y el video principal, y **una versión de celular** (vertical) del video. |

## 3. Arreglos previos (fase 0: van ANTES de grabar)

Decididos por el usuario:

| # | Hoy | Debe quedar |
|---|---|---|
| A1 | «Deporte principal» es obligatorio pero **no se guarda**. Además promete «autogenerará categorías sugeridas». | **Se guarda** como deporte de la escuela y el asistente lo **trae precargado** en «Primer Equipo». El texto deja de prometer categorías automáticas. |
| A2 | «Terminar después» marca el asistente como terminado y **nunca vuelve**. | Sale al panel **sin cerrar** el asistente. En el panel queda una **lista de lo que falta** («Te falta: entrenador, primer atleta, cobros») que lo retoma con un clic. |
| A3 | El registro por correo no pide el **tipo de organización**; el de Google no pide el **deporte**. | **Los dos caminos piden los dos datos**: tipo (Escuela Deportiva, Club Deportivo, Academia, Gimnasio/Fitness) y deporte. |
| A4 | «Tu Sede» se marca solo (la sede nace vacía) y nunca se pide la dirección. | El paso cuenta solo con **dirección y ciudad**. El asistente arranca ahí. |

Arreglos menores que entran en la misma fase, porque se ven en el video:

| # | Hoy | Debe quedar |
|---|---|---|
| A5 | El paso **Entrenador** nunca se marca hecho: se escribe en `school_staff` pero se cuenta en `school_members`. | Se marca hecho al invitar. |
| A6 | **Cobros** con solo Nequi o Bre-B guarda, pero la píldora queda sin hecho. «Saltar» en el último paso no hace nada. | Cuenta como hecho con cualquier método. Saltar el último paso sale al panel. |
| A7 | Si falla el registro salen **dos avisos de error**. «Registra tu Academia» muestra el error crudo en inglés. | Un solo aviso, en español. |
| A8 | La invitación al entrenador (`/register?email&role=coach`) no lo vincula a la escuela: no crea fila de invitación. | Verificarlo. Si no vincula, se usa el flujo real de invitaciones. |

**Cómo se trabaja la fase 0** (según `CLAUDE.md`):
- Es full-stack: base de datos, RPC o trigger, frontend y QA.
- **Plan antes de código** para lo que toque `handle_new_user` u otras migraciones. Esas migraciones se crean con `npm run migrations:new` y llevan `GRANT EXECUTE` y `search_path`.
- Se prueba primero en el gemelo. **El usuario decide cuándo se aplica a la viva.**

## 4. Recorrido que cubren el manual y el video

1. **Crear cuenta**: correo, contraseña con su medidor, nombre, WhatsApp, «Soy… Escuela», nombre de la academia, tipo, deporte y términos → «Crear mi cuenta».
   - *Rama Google:* «Registrarme con Google» → elegir **Escuela / Centro** → «Registra tu Academia» (nombre, tipo y deporte).
2. **Asistente «Configura {academia}»**: qué es cada píldora y qué hacen «Anterior», «Saltar», «Siguiente» y «Terminar después».
3. **Tu Sede**: dirección, ciudad y teléfono → «Confirmar Sede».
4. **Modelo**: Equipos, Planes o Ambos, y qué cambia con cada uno.
   - *Rama Equipos:* «Primer Equipo» (nombre, deporte precargado, precio mensual).
   - *Rama Planes:* «Primer Plan» (nombre, precio, cobro cada mes/trimestre/año, sesiones).
   - *Rama Ambos:* los dos pasos.
5. **Entrenador** (opcional): nombre y correo → invitación.
6. **Primer atleta** (opcional): mayor o menor de edad. Si es menor, correo y teléfono del acudiente → invitación al acudiente.
7. **Cobros** (opcional): Nequi, llave Bre-B o cuenta bancaria, y WhatsApp → «Guardar y Finalizar».
8. **Llegada al panel**: aviso de la prueba gratis, lista de lo que falta (A2) y primeros pasos sugeridos, alineados con el correo de bienvenida («Cargue a sus deportistas», «Arme sus grupos y horarios», «Configure los cobros a las familias»).
9. **Si se sale a mitad**: al volver, retoma en el primer paso pendiente. Los datos sin guardar se pierden.

**Video único** (orden de grabación):
- El camino por correo con modelo **Ambos**, para mostrar Equipo y Plan, y todos los opcionales.
- Al final, un tramo corto de la **rama Google** hasta «Registra tu Academia».
- Las pantallas de Equipos y Planes se mencionan al elegir el modelo.

## 5. Datos y entorno

- **Siempre en el gemelo local**, nunca en la viva. El frontend se sirve como build en el puerto 3102 y el BFF del gemelo corre en el 3103 con `CRONS_ENABLED=false`. Receta: memoria `project_manual_acudiente_pago_por_hijo`.
- **Cuenta y academia ficticias** creadas en el momento: «Academia Los Tigres», dueña «Carolina Ortiz», `carolina.tigres@demo.sportmaps.co`, fútbol, Bogotá. Entrenador y atleta también ficticios.
- **Rama Google:** no se puede iniciar sesión con Google en el gemelo. Se muestra el botón y se simula el regreso (perfil con `needs_role_selection`) para grabar «¿Cómo usarás SportMaps?» en adelante.
- Antes de cada toma se reinicia: se borran la cuenta y la escuela de prueba.

## 6. Estilo

- **Tuteo y frases cortas**, con los textos exactos de los botones entre «comillas».
- **Voz** `es-CO-GonzaloNeural` (edge-tts), con subtítulos `.srt` y cursor visible, como los videos V2.
- **Sistema visual** de los manuales: `docs/manuales/_src/manual-acudiente-v2/manual.css`. La página interactiva usa los mismos colores y tipografías (Inter y Baloo 2).
- **Destinos:**
  - PDF y página: `docs/manuales/academias/` y OneDrive `documentos guias`.
  - Video: `docs/manuales/video/registro-escuela.mp4` y `registro-escuela-celular.mp4`.
  - Fuente: `docs/manuales/_src/registro-escuela/`.

## 7. Orden de trabajo

1. **Fase 0:** primero el plan de los arreglos A1-A8, para que el usuario lo apruebe. Después se implementan y se validan en el gemelo.
2. **Capturas:** `capture.mjs`, en computador y en celular.
3. **Página interactiva y PDF:** `build.mjs`.
4. **Video:** `video.mjs` en computador y en celular. Se arma primero un ensayo con `ENSAYO=1`.
5. **Revisión con el usuario**, publicación del link y copia a OneDrive.
