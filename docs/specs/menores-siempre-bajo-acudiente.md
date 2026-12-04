# Menores siempre bajo su acudiente

**Estado:** borrador para aprobar, 2026-12-03. No hay código escrito.
**Origen:** Monster's Volley Club, 2026-12-02/03. Dos deportistas menores (Yenny Quintero, 17; Mariana Quintero Gómez, 15) entraron con cuenta propia por el código de escuela y quedaron como identidades aparte de la ficha de su acudiente. Mariana terminó con la mensualidad de diciembre cobrada dos veces ($145.000 + $145.000).
**Regla de producto (decidida 2026-12-03):** todo lo de un menor vive bajo su acudiente adulto. Un menor no es dueño de su inscripción, de sus cobros ni de su membresía.
**Relacionado:** `docs/plan-fusion-identidades-duplicadas.md` (fusión general, sin aprobar), `docs/specs/codigo-de-escuela-union-por-codigo.md`, `docs/specs/cambio-de-rol-atleta-acudiente.md`.

## 1. Qué pasó (medido en producción)

| | Yenny | Mariana |
|---|---|---|
| Solicitud por código | `for_whom='self'`, 7-nov, TI y nacimiento 2009-08-11 | `for_whom='self'`, 1-dic, TI y nacimiento 2011-05-15 |
| ¿Ya existía en la escuela? | No | **Sí**: hija de su acudiente desde el 7-nov, mismo documento y misma fecha, más una ficha `unregistered_athletes` con el mismo documento |
| Aprobación automática | No aplica (sin ficha) | Rechazada por ambigua (dos fichas con ese documento) → bandeja |
| Qué hizo la bandeja | La escuela «asignó» → miembro `athlete` + inscripción «Tarifa plena» + cobro, en la cuenta de la menor | Lo mismo: **tercera identidad**, segunda inscripción activa, segundo cobro de diciembre |
| Después | La mamá creó cuenta de acudiente el 2-dic y pidió unirse con el mismo documento. Su solicitud está **pendiente en la bandeja**: asignarla crearía otra identidad más | La mamá (acudiente) sigue con su ficha y sus pagos |

Hoy hay 3 solicitudes «para mí» de menores en toda la plataforma, las tres de Monster y todas asignadas.

## 2. Los cuatro huecos

1. **El formulario del código deja a un menor pedir «para mí».** Pide la fecha de nacimiento, pero no la usa para impedirlo.
2. **La bandeja «Por asignar» no avisa que la persona ya existe.** Mariana venía con un documento que la escuela ya tenía, y la única acción ofrecida fue crear otra identidad.
3. **La base no tiene ninguna barrera.** Nada impide dos identidades activas con el mismo documento en la misma escuela (ni por `children`, ni por `unregistered_athletes`, ni por la cuenta propia).
4. **No hay herramienta para pasar a un menor bajo su acudiente.** Hoy se hace a mano con SQL, con el orden delicado del índice `uniq_payment_active_period_per_child`.

## 3. Propuesta

### F1 — Cerrar la entrada (frontend + RPC)
- En el formulario del código, si la fecha de nacimiento da menor de 18, la opción «para mí» se cambia por «Pídele a tu acudiente que se una con su cuenta», con el código para compartir por WhatsApp. No hay camino «para mí» de menor.
- `submit_school_join_request` rechaza `for_whom='self'` con nacimiento de menor (la regla vive en la base, no solo en la pantalla).

### F2 — La bandeja reconoce a quien ya existe
- `resolve_school_join_request`, al asignar: si el documento normalizado coincide con una ficha activa de la escuela (`children` o `unregistered_athletes`), **no crea**. La bandeja muestra «Ya está en tu escuela como hija/hijo de ⟨acudiente⟩» y la única acción es **vincular**:
  - Si quien pide es el acudiente: la ficha pasa a ser su hija (mismo efecto que aceptar la invitación).
  - Si quien pide es el propio menor: se rechaza con aviso «Tu acudiente ya te tiene registrada; entra con su cuenta».
- Es la misma lógica de `_join_request_auto_match`, pero aplicada también al camino manual.

### F3 — Barrera en la base
- Trigger en `enrollments` (BEFORE INSERT, y UPDATE que la pase a `active`): rechaza una segunda inscripción activa en la misma escuela para la misma persona, identificada por documento normalizado entre `children`, `unregistered_athletes` y `profiles.document_number`. Mensaje claro, no 23505.
- No se hace como UNIQUE porque hay 2 pares con documento mal digitado (Silvana/Sara Sánchez en SPIRIT, Juan Camilo/Juan José Ramírez en GYM RM) que la escuela tiene que corregir primero.

### F4 — Pasar un menor bajo su acudiente (consola super_admin)
- RPC `pasar_menor_a_acudiente(p_profile_menor uuid, p_child_id uuid)` (`SECURITY DEFINER`, solo `is_platform_admin()`, `search_path` fijo, `GRANT` solo a `authenticated` con el gate adentro), en una sola transacción:
  1. Anula los cobros del menor que dupliquen un periodo que ya tiene la ficha del acudiente (primero el `status`, después se mueve; si no, revienta el índice único).
  2. Mueve a la ficha (`child_id`, `user_id = NULL`) los cobros pagados y los pendientes no duplicados, y las inscripciones; si la ficha ya tiene una activa en esa escuela, cancela la del menor y conserva equipo y cuota en la que queda.
  3. Si la ficha no tenía escuela, le pone la escuela, la sede y el equipo de la inscripción del menor.
  4. Pasa a `inactive` la membresía `athlete` del menor y deja `audit_logs` con todo lo movido.
  5. **No borra la cuenta.** Borrarla es un paso aparte, a pedido de la familia (ver `project_delete_user_gotchas`).
- Pantalla en la consola de soporte: buscar por correo o documento → ver las dos identidades lado a lado → «Pasar a su acudiente».

## 4. Decisiones abiertas

| # | Pregunta | Propuesta |
|---|---|---|
| D1 | ¿El menor puede seguir entrando con su propia cuenta (para ver horarios y asistencia) después de pasarlo? | No por ahora: no hay tabla multi-acudiente ni «cuenta de menor ligada». Entra la familia por la cuenta del acudiente. |
| D2 | Mayores de edad (Esteban Herrera en Dynasty, 19 años, también duplicado con ficha de hijo) | Fuera de esta regla: para adultos sobrevive su cuenta propia (`plan-fusion-identidades-duplicadas.md`). |
| D3 | ¿F4 también para la escuela, o solo soporte? | Solo soporte al principio; mueve plata. |

## 5. Orden

F2 + F3 primero (son las que evitan el cobro doble), F1 en el mismo lote, F4 después. Mientras tanto, los dos casos de Monster se resuelven a mano con el mismo procedimiento de F4.

---

## 6. Plan de implementación (aprobado para planear 2026-12-03 — sin código todavía)

### 6.0 Por qué la bandeja no avisó (verificado en el código)

- `list_school_join_requests` (`20261105212701`, líneas ~408-440) arma `exact_matches` solo con fichas **libres**: `unregistered_athletes` con `linked_profile_id IS NULL` y `children` con `parent_id IS NULL`, y a `children` solo la mira si `for_whom = 'child'`. Mariana ya tenía acudiente y su solicitud era «para mí»: **la bandeja no mostró ninguna coincidencia**.
- `resolve_school_join_request` (`20261026132948`), rama `self`: inserta `school_members` role `athlete` sin mirar documento ni edad. Después `confirm_school_join_request_enrollment` crea la inscripción y el cobro sobre `user_id`.
- `JoinSchoolByCodePage.tsx:98` preselecciona «Para mí» si `profiles.role = 'athlete'`; `schoolJoinCode.ts:111` avisa del caso inverso (hijo mayor de edad) pero no del menor «para mí».

### 6.1 Lote 1 — una migración, una rama, se aplica de una sola vez (F1 + F2 + F3)

Migración `npm run migrations:new -- menores_bajo_acudiente_union_y_guard`. Cada función se reemite **desde la definición viva** (`select prosrc … where proname = …` antes de escribir), cambiando solo lo descrito.

| # | Objeto | Cambio |
|---|---|---|
| M1 | `public.es_menor(p_birth date) → boolean` | Helper `IMMUTABLE`-safe (recibe la fecha de hoy en Bogotá como parámetro o usa `STABLE`): `p_birth > (hoy_bogota - interval '18 years')`. `REVOKE ALL … FROM PUBLIC, anon, authenticated` (solo lo llaman funciones `SECURITY DEFINER`). |
| M2 | `submit_school_join_request` | Si `p_for_whom = 'self'` y `es_menor(p_birth_date)` → `RAISE EXCEPTION 'MENOR_PARA_MI'` (`22023`) con mensaje «Eres menor de edad: pídele a tu acudiente que se una con su cuenta usando este mismo código». Firma y `GRANT` iguales. |
| M3 | `_identidad_en_escuela(p_school uuid, p_doc text) → TABLE(source, id, full_name, acudiente_id, acudiente_nombre, tiene_inscripcion_activa)` | Busca el documento normalizado en **todas** las identidades activas de la escuela: `children` (con o sin acudiente), `unregistered_athletes` (vinculadas o no) y cuentas propias (`profiles.document_number` + `school_members` role athlete activo). `SECURITY DEFINER`, `search_path` fijo, `REVOKE` de todos. |
| M4 | `list_school_join_requests` | Nuevo campo `ya_existe` por solicitud = filas de M3 (sin importar `for_whom` ni si la ficha está vinculada). `exact_matches` no cambia. |
| M5 | `resolve_school_join_request` | Antes de `assign`: si M3 devuelve algo → `RAISE 'YA_EXISTE'` (`23505`) con el nombre y el acudiente. Si la solicitud es `self` de menor (por `birth_date`) → solo se permite `reject`. `link` se amplía: un acudiente puede vincularse a una ficha **sin acudiente**; si la ficha ya tiene acudiente distinto, error como hoy (lo resuelve soporte). |
| M6 | Trigger `trg_guard_segunda_inscripcion_activa` en `enrollments` (`BEFORE INSERT OR UPDATE OF status, child_id, user_id, unregistered_athlete_id`) | Si `NEW.status = 'active'`, resuelve el documento del sujeto (child → `children.doc_number`, unregistered → `unregistered_athletes.doc_number`, user → `profiles.document_number`) y rechaza si **otro sujeto** de la misma escuela con el mismo documento normalizado tiene inscripción activa. Exentos: escuelas con `account_type <> 'real'`, documento NULL/vacío, y `SET LOCAL app.permitir_atleta_duplicado = 'on'` (la misma válvula de `bloquear_atleta_duplicado`). Mensaje con el nombre existente, no un 23505 pelado. |

Reglas de la casa que aplican: `SET search_path = pg_catalog, public, pg_temp` en las 6; `REVOKE` explícito de `authenticated` y `anon` en los helpers; las RPC que ya tenían `GRANT … TO authenticated` lo conservan; nada de policies nuevas; sin `CREATE TYPE`.

**Antes de aplicar — medir el radio (solo lectura):**
1. ¿Cuántas parejas de sujetos con el mismo documento tienen hoy inscripción activa en la misma escuela? Esas no se rompen (el trigger solo actúa al insertar o activar), pero hay que listarlas: cualquier edición que reactive una choca. Se esperan Mariana (si no se aplicó el arreglo), Esteban Herrera (Dynasty) y los 2 pares de documento mal digitado.
2. ¿Qué caminos insertan `enrollments` activas en lote? (carga masiva, `create_enrollment_*`, BFF `students-create-one`, `accept_invitation_pro`, `reclamar_ficha_por_codigo`). Cada uno se prueba contra el trigger en el bloque de pruebas.

**Pruebas (al final del `.sql`, `BEGIN … ROLLBACK`, en escuela `account_type='test'`):**
- T1 `self` con nacimiento de menor → `MENOR_PARA_MI`. `self` adulto → pasa.
- T2 solicitud `self` cuyo documento ya es de un hijo con acudiente → `assign` falla con `YA_EXISTE`; `reject` pasa.
- T3 solicitud `child` del acudiente sobre ficha sin acudiente con mismo documento → `link` pasa; `assign` falla.
- T4 segunda inscripción activa con mismo documento, otro sujeto → falla; con la válvula → pasa; misma persona en otro equipo (mismo sujeto) → pasa.
- T5 escuela `test` → el trigger no actúa.
- T6 `accept_invitation_pro` y `reclamar_ficha_por_codigo` con ficha precargada → siguen pasando (no crean segundo sujeto).

Después: `npm run migrations:check`, `npm run seguridad:invariantes`, y **una** regeneración de `types.ts` al final.

### 6.2 Lote 1 — frontend (misma rama)

| Archivo | Cambio |
|---|---|
| `frontend/src/lib/schoolJoinCode.ts` | `validateJoinRequestForm`: error si `forWhom='self'` y edad < 18, con el texto de M2. Test en `schoolJoinCode.test.ts`. |
| `frontend/src/pages/JoinSchoolByCodePage.tsx` | Si la fecha da menor y eligió «Para mí»: en vez de enviar, tarjeta «Pídele a tu acudiente que se una» con botón de WhatsApp que comparte el código. Si el perfil es `athlete` y su `date_of_birth` es de menor, no preseleccionar «Para mí» (línea 98). |
| `frontend/src/lib/api/schoolJoin.ts` + `PorAsignarSection.tsx` | Mostrar `ya_existe`: «Ya está en tu escuela como ⟨nombre⟩ (hija de ⟨acudiente⟩)». Con `ya_existe`, ocultar «Asignar»; dejar «Vincular» (si aplica) y «Rechazar», con el motivo precargado «Ya está registrada por su acudiente; entra con la cuenta de su acudiente». Mapear `MENOR_PARA_MI` y `YA_EXISTE` en `joinErrorMessage`. |

### 6.3 Lote 2 — F4, herramienta de soporte (rama aparte, después del lote 1)

- Migración `pasar_menor_a_acudiente(p_profile_menor uuid, p_child_id uuid, p_dry_run boolean DEFAULT true) → jsonb`. Gate adentro: `is_platform_admin()`. `GRANT EXECUTE … TO authenticated` (el gate está adentro), `REVOKE` de `anon`. Con `p_dry_run` devuelve lo que movería sin escribir.
- Pasos, en este orden y en una transacción (es lo mismo que el script manual de Monster, generalizado):
  1. Validar: la ficha es de un acudiente adulto; el menor tiene `date_of_birth` de menor (en el perfil o en la solicitud); mismo documento normalizado o confirmación explícita (`p_forzar`).
  2. Si la ficha no tiene escuela: ponerle escuela, sede y equipo de la inscripción activa del menor (dispara `auto_add_parent_to_school`).
  3. Cobros del menor cuyo `(period_year, period_month, categoría)` ya existe activo en la ficha → `status = 'cancelled'` con nota **antes** de mover (índice `uniq_payment_active_period_per_child`).
  4. Mover el resto: `child_id = ficha`, `user_id = NULL`, `parent_id = acudiente`, nota.
  5. Inscripciones: si la ficha ya tiene activa en ese equipo → cancelar la del menor (el trigger `fn_cancel_payments_on_enrollment_cancel` ya no encuentra cobros suyos, se movieron); si no → mover `child_id`/`user_id`.
  6. `school_members` del menor → `inactive`; solicitudes pendientes del acudiente con ese documento → `linked`.
  7. `audit_logs` con el `jsonb` de todo lo movido.
- UI en la consola de soporte (`/admin/soporte`): buscar por correo o documento → dos columnas (cuenta del menor / ficha del acudiente) → «Simular» (dry run) → «Pasar a su acudiente».
- Pruebas: los dos casos reales de Monster como fixtures (cobro duplicado de diciembre; ficha sin escuela), en escuela de prueba.

### 6.4 Estimación y riesgos

| | Esfuerzo | Riesgo principal |
|---|---|---|
| Lote 1 base (M1–M6) | 1 día con pruebas | M6 frena un camino de alta legítimo que no se probó → mitigado por la válvula y T6 |
| Lote 1 frontend | ½ día | Ninguno fuerte |
| Lote 2 (F4) | 1 día | Mover cobros con comprobantes ya leídos por el libro (`fn_payments_libro_comprobantes` corre en UPDATE): probar con un cobro pagado con comprobante |

Una sola sesión aplica (regla de Disk IO). Sin ramas por fase si se prefiere todo de corrido (ver memoria `feedback_sin_ramas_por_fases_todo_de_corrido`).
