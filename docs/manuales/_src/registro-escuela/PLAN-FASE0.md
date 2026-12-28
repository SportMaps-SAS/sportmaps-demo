# Fase 0 — arreglos del registro de escuelas antes de grabar el manual (plan, 2026-11-23)

Este plan se aprueba antes de escribir código, como pide `CLAUDE.md` cuando hay migraciones. Las decisiones de producto están en `PAUTAS.md` §3.

El estado de partida se verificó contra la **base viva**, solo con lecturas:
- `handle_new_user` vivo = versión de `20261105163452` (md5 `ffac91c3…`).
- `get_onboarding_status()` vivo = versión de `20260811110226`. Hay además un overload `get_onboarding_status(uuid)` sin `GRANT` a `authenticated` y que nadie llama; **no se toca**.
- `schools.sports` (text[]) ya existe y guarda nombres en español: «Fútbol» 32, «Multideporte» 129…
- `schools.school_type` tiene **valor por defecto `'academy'`**. Por eso ninguna escuela queda sin tipo, pero todas las que entran por correo salen como «Academia» aunque sean club o gimnasio.
- `schools.onboarding_status` solo admite `pending | in_progress | completed`.

## Radio del cambio (medido en la viva)

| | Escuelas | Sede sin dirección o ciudad | Sin deporte |
|---|---|---|---|
| `completed` | 353 | 298 | 36 |
| `in_progress` | 25 | 19 | 18 |

- **Las 353 `completed`:** no ven ningún cambio. El asistente no se les vuelve a abrir.
- **Las 25 `in_progress`:** las que no tienen dirección (19) verán el paso «Tu Sede» como pendiente. Es justo lo que se quiere.
- **Pasos opcionales:** con A5 y A6, a algunas `in_progress` se les marcarán como hechos pasos que hoy salen pendientes (Entrenador, Cobros con Nequi o Bre-B). Ninguna escuela pierde un paso hecho.

## 1. Base de datos: una migración (`npm run migrations:new -- registro_escuela_tipo_deporte_asistente`)

1. **Estado nuevo del asistente (A2):** reemplazar el CHECK de `schools.onboarding_status` por `pending | in_progress | deferred | completed`. `deferred` significa «salió con "Terminar después"; lo que falta va como lista en el panel».
2. **`handle_new_user` (A1, A3):** es copia exacta del cuerpo vivo y solo cambia el `INSERT` de la escuela del rol `school`:
   - lee `school_type` del metadata y lo acepta solo si es `escuela | club | academy | gimnasio`; si no, cae al valor por defecto;
   - lee `sport_name`, lo limpia (`btrim`, máximo 60 letras) y lo guarda como `sports = ARRAY[sport_name]` cuando no viene vacío;
   - la rama `venue` y todo lo demás quedan **idénticos**;
   - `SET search_path = pg_catalog, public, pg_temp` y sin `GRANT` (es un trigger).
3. **`get_onboarding_status()` (A4, A5, A6):** copia del cuerpo vivo, con tres cambios.
   - `has_branches`: existe una sede `is_main` con `address` y `city` no vacíos.
   - `has_staff`: lo de hoy (`school_members` coach/admin) **o** hay `school_staff` activo de la escuela **o** hay una invitación `pending` con rol `coach` de la escuela.
   - `payment_setup_completed`: cualquier método. Vale banco + número de cuenta, **o** Nequi, **o** Daviplata, **o** llave/número Bre-B, **o** `payment_accounts` con al menos un elemento.
   - Mantiene `SECURITY DEFINER`, `search_path` y `GRANT EXECUTE … TO authenticated` (lo usa el panel).
4. **RPC nueva `crear_mi_escuela(p_nombre text, p_tipo text, p_deporte text) RETURNS uuid` (A3, A7):** reemplaza el `INSERT` en `schools` + `UPSERT` en `school_members` que hoy hace «Registra tu Academia» desde el navegador.
   - Así cumple la regla de «creación multi-fila = RPC transaccional».
   - `SECURITY DEFINER` y `search_path` fijo.
   - **Valida dentro:**
     - el que llama tiene rol `school` y todavía **no** es dueño de ninguna escuela;
     - el nombre tiene entre 2 y 120 letras;
     - el tipo está en la lista;
     - el deporte tiene como máximo 60 letras.
   - Inserta la escuela con `onboarding_status 'in_progress'`, y los triggers crean sede, ajustes, membresía y la suscripción de prueba.
   - Errores en español: «Ya tienes una academia registrada», «Escribe el nombre de tu academia», «Elige el tipo de organización».
   - `REVOKE ALL … FROM PUBLIC, anon, authenticated` + `GRANT EXECUTE … TO authenticated`. Sin `anon`.

## 2. Frontend

| Archivo | Cambio |
|---|---|
| `contexts/AuthContext.tsx` (`signUp`) | Reenviar `school_type` y `sport_name` en el metadata. Hoy se pierden: el formulario los arma, pero `signUp` no los pasa. |
| `pages/RegisterPage.tsx` | (A3) Campo nuevo **«TIPO DE ORGANIZACIÓN»** para Escuela, con las opciones Escuela Deportiva / Club Deportivo / Academia / Gimnasio-Fitness y validación «Elige el tipo de organización». (A1) La pista «Este deporte autogenerará categorías sugeridas…» pasa a «Lo usaremos para crear tu primer equipo.». (A7) Se quita el segundo aviso de error y queda el de `AuthContext`. |
| `pages/SchoolSetupPage.tsx` (Google) | (A3) Campo **Deporte**, con el mismo buscador del registro extraído a un componente compartido. Guarda con la RPC `crear_mi_escuela`. (A7) Errores en español, nunca el texto crudo de Postgres. |
| `components/onboarding/SchoolOnboardingWizard.tsx` | (A1) «Primer Equipo» trae el deporte precargado desde `schools.sports[0]` cuando está en el catálogo y todavía no hay equipo. (A8) «Invitar Entrenador» usa la misma contratación de la página Entrenadores (`useSchoolStaff`: BFF `/school-staff`, `create_invitation`, `/invitations/bulk-send`), así el entrenador queda vinculado al crear su cuenta. (A2) «Terminar después» pone `deferred` y lleva al panel. (A6) «Saltar» en el último paso hace lo mismo. «Guardar y Finalizar» sigue poniendo `completed`. Se borra el comentario viejo sobre `subscription_plan`. |
| `pages/DashboardPage.tsx` | (A2) La redirección al asistente solo ocurre con `pending` o `in_progress`. Con `deferred`, el panel muestra arriba **«Te falta»** (el `DashboardChecklist` que ya existe, con los pasos de la escuela) y cada ítem abre el asistente en ese paso. Cuando todos los pasos están hechos, se marca `completed` y la lista desaparece. Ya no se incrusta el asistente completo en el panel. |
| `pages/SchoolOnboardingPage.tsx` | Acepta `deferred` (solo redirige con `completed`) y abre el paso pedido (`?paso=coach`). |
| `lib/onboarding/getStepsForRole.ts` | Corrige la descripción «Nombre, logo y dirección fiscal.» por «Nombre, tipo y deporte.». |
| `lib/onboardingGate.ts` | Nueva función pura `debeIrAlAsistente(status)`: true solo para `pending` o `in_progress`. |

**Fuera de alcance** (anotado, no se toca):
- el referido `ref=` que se pierde;
- el `school_name` del link de torneo;
- el footer muerto;
- `?role=` que bloquea las tarjetas;
- Google preseleccionando «Atleta».

## 3. QA

1. **Unitarias (Vitest):**
   - `debeIrAlAsistente` para los 4 estados;
   - `getStepsForRole` con `deferred`;
   - el registro envía `school_type` y `sport_name`;
   - la validación del tipo.
2. **En el gemelo:**
   - aplicar la migración;
   - registro por correo: la escuela nace con `school_type` y `sports`;
   - simular el regreso de Google (`needs_role_selection`) → «Registra tu Academia» con deporte → `crear_mi_escuela`;
   - errores de la RPC: segunda escuela, tipo inválido;
   - asistente: la sede sin dirección queda pendiente;
   - «Primer Equipo» trae el deporte;
   - invitar entrenador crea `school_staff` + invitación y el paso se marca;
   - Cobros solo con Nequi se marca y cierra;
   - «Terminar después» → panel con «Te falta» → retomar → al completar todo desaparece.
3. **Contra el gemelo:** `npm run seguridad:invariantes` (por la RPC nueva) y `npm run migrations:check`.
4. **Revisión** de cada `CREATE FUNCTION`, línea por línea: alcance del que llama, `GRANT` y `search_path`.

## 4. Orden y aplicación

1. Migración y frontend en `develop`, probados en el gemelo.
2. Mostrar el resultado al usuario.
3. **La aplicación a la viva la decide el usuario.** Va en una sola sesión, con `apply_migration`, sin otras sesiones aplicando, y regenerando `types.ts` una sola vez al final.
4. Nada se commitea sin que el usuario lo pida.
5. Después de la fase 0 siguen las capturas, la página interactiva, el PDF y el video (PAUTAS §7).

## 5. Resultado (2026-11-23, en el gemelo)

Implementado en `develop`, sin commit. La migración `20261123190220` **no está aplicada en la viva**.

- **Base de datos** (en una transacción que se deshace):
  - el registro por correo guarda el tipo y el deporte;
  - un tipo inválido cae en `academy`;
  - `crear_mi_escuela` crea la escuela con sede, membresía owner y prueba `trialing`;
  - la RPC rechaza nombre corto, tipo inválido y segunda escuela, y `anon` no tiene `EXECUTE`;
  - las banderas `has_branches`, `has_staff` y `payment_setup_completed` responden como se definió;
  - `deferred` es un estado válido.
- **Punta a punta**: 13 de 13 casos OK, con `validar.mjs correo google`.
  - Por correo: formulario con errores → «Academia Los Tigres» (club, Fútbol) → sede (sin ciudad se rechaza) → Ambos → equipo con Fútbol precargado → plan → entrenador (staff + invitación, paso marcado) → «Terminar después» → panel con «Te falta» (recargar no rebota) → Cobros solo con Nequi → `completed` y la lista desaparece.
  - Google simulado: rol Escuela → «Registra tu Academia» con sus tres errores → «Club Los Halcones» (gimnasio, Natación) → asistente.
- **Unitarias**: `onboardingGate.test.ts` y `getStepsForRole.test.ts`, 12 de 12.
- **Tipos y lint**: `tsc` sin errores; eslint sin errores, solo los avisos que ya existían.
- **Ledger y seguridad**: `migrations:check` OK. `seguridad:invariantes` contra el gemelo sin CRÍTICAS; las ALTA y MEDIA son previas y ajenas a este cambio.
- **Extra**: tildes corregidas en los textos del asistente («dirección», «¿Cómo organizas…?», «cómo recibir pagos», «Recibirá una invitación»).

**Notas para el manual y el video:**
- En el gemelo el correo de invitación no sale (no hay proveedor de correo), y el aviso dice «Contratado, pero sin invitación». En la viva sale «Entrenador contratado».
- Las tarjetas de rol y la casilla de términos de `/register` son `div` con clic, sin rol accesible. Es deuda de accesibilidad, fuera de esta fase.
