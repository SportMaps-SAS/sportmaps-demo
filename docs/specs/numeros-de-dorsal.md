# Números de dorsal por grupo

> Estado: **borrador para aprobar.** Nada de esto está aplicado ni escrito en migraciones.
> Origen: Monster's Volley Club (Excel «NÚMEROS YA ESCOGIDOS POR CATEGORIA 2026», actualizado 25-sep) + necesidad general de cualquier deporte que use dorsal.

## 1. Problema

- Las familias y los entrenadores escogen el dorsal por fuera de la app (Excel/WhatsApp). El Excel de Monster es una foto del 25-sep: ya está desactualizado.
- Hoy existen columnas sueltas (`children.dorsal`, `school_members.dorsal`, `school_athletes.dorsal`, `unregistered_athletes.dorsal`, `enrollments.jersey_number`, `match_lineup_players.jersey_number`, `event_team_members.shirt_number`), todas **sin ninguna regla de unicidad**. En Monster hay 0 dorsales cargados (124 miembros, 90 hijos al 2026-12-29).
- Un `UNIQUE` simple no sirve: el mismo número se repite entre categorías. La unidad de unicidad es el **pool de numeración**.

## 2. Decisiones tomadas (2026-12-29)

| # | Decisión |
|---|---|
| D1 | Los números disponibles se calculan **por grupo**. Los grupos que comparten numeración se agrupan en un **pool**; los demás tienen pool propio. |
| D2 | **Escogen familia y entrenador** (los dos pueden reservar/cambiar). |
| D3 | Primero spec, después migración (plan antes de código). |

### Por confirmar
- ¿La escuela aprueba o puede bloquear? (propuesta: sí puede bloquear la elección y reasignar, no hace falta aprobación previa).
- ¿El atleta puede cambiar su número después de elegir? (propuesta: sí hasta que la escuela bloquee; cada cambio queda en historial).

## 3. Datos del Excel de Monster

11 categorías. Las columnas repetidas indican pools compartidos:

| Pool | Grupos |
|---|---|
| Proyección mini | U9 y U11 Proyección (Minivoley) |
| Femenino U13–U17 | U13 y U15 Femenino Proyección + U15 Femenino Competencia |
| Masculino U15–U17 | U15 Masculino + U17 Masculino |
| U17 Femenino | U17 Femenino Proyección |
| Femenino mayor | U19 y U21 Femenino + Mayores Femenino (2006 en adelante) |
| Masculino mayor | U19 y U21 Masculino + Mayores Masculino (2006 en adelante) |
| Mixto mayores | Perfeccionamiento Mixto Mayores (abierta) |

El Excel **trae solo números, sin nombres**: se importa como «ocupado sin dueño» y cada familia/entrenador reclama el suyo. Si Iván tiene lista con nombre y número, se asigna directo.

Los pools se arman por nombre de grupo contra `teams` de la escuela (`eb3ebc77-…`) y se revisan a mano antes de importar; los nombres del Excel no coinciden 1:1 con `teams.name`.

## 4. Modelo de datos (propuesta)

```
jersey_number_pools
  id uuid pk, school_id uuid → schools, name text, season text,
  min_number smallint default 0, max_number smallint default 99,
  locked boolean default false, created_at
  unique (school_id, name, season)

jersey_number_pool_teams            -- qué grupos pertenecen a un pool
  pool_id → jersey_number_pools, team_id → teams
  primary key (team_id, pool_id)     -- un grupo, un pool por temporada

jersey_numbers
  id uuid pk, pool_id → jersey_number_pools, number smallint,
  athlete_kind text check (athlete_kind in ('child','member','unregistered')),
  athlete_id uuid null,              -- null = ocupado sin dueño (viene del Excel)
  claimed_by uuid → profiles(id) null, claimed_role text,
  created_at, updated_at
  unique (pool_id, number)           -- garantía real contra duplicados
```

- `text + CHECK`, no `CREATE TYPE`. FKs de negocio a `profiles(id)`.
- RLS: lectura para miembros activos de la escuela (`user_school_ids()`, solo ver ocupados/libres, **sin nombres** para familias); escritura **solo por RPC**. Policies con `(SELECT auth.uid())` envuelto y `TO authenticated`.
- La columna `dorsal` existente se **sincroniza** desde la RPC (no se elimina); el resto de pantallas (alineación, partido en vivo, planillas) siguen leyendo lo de siempre.

## 5. RPCs (todas `SECURITY DEFINER`, `SET search_path = pg_catalog, public, pg_temp`)

| RPC | Quién | Qué hace |
|---|---|---|
| `jersey_available(p_team_id)` | familia, entrenador, staff | Devuelve `{number, taken boolean}` del pool del grupo. Valida alcance adentro. |
| `claim_jersey_number(p_athlete_kind, p_athlete_id, p_team_id, p_number)` | familia (de su hijo), entrenador (de sus grupos), staff | `SELECT … FOR UPDATE`; libera el anterior del atleta, reserva el nuevo, actualiza `dorsal`. Error claro si ya está tomado o el pool está bloqueado. |
| `release_jersey_number(...)` | idem | Libera. |
| `admin_set_pool(...)`, `admin_assign_jersey(...)`, `admin_lock_pool(...)` | `user_admin_school_ids()` | Gestión de la escuela. |
| `import_jersey_taken(p_pool_id, p_numbers int[])` | admin | Marca como ocupados sin dueño. |

Cada una con `GRANT EXECUTE … TO authenticated` y **sin** `anon`. Nada de `notify_user` salvo a sí mismo / staff de la escuela.

Tests de concurrencia en la fase backend: dos reservas simultáneas del mismo número → una gana, la otra recibe error.

## 6. Pantallas

1. **Acudiente / atleta:** cuadrícula 0–99 del pool de su grupo; tomados en gris, libres seleccionables, el propio resaltado. Un toque para elegir, confirmación, listo. Va dentro del flujo del acudiente, sin pantalla nueva en el menú.
2. **Entrenador:** misma cuadrícula, por jugador de sus grupos (`misGruposEnEscuela`).
3. **Escuela:** vista por pool (quién tiene qué número, huecos, «sin dueño»), reasignar, bloquear, importar Excel.
4. Respeta los dos árboles de menú y V2 del rol; no se publica hasta que la escuela esté completa (decisión V2 del 12-28).

## 7. Generalización a otros deportes

- Los pools no dependen de vóleibol: `jersey_number_pools` es por escuela y temporada, con rango configurable (fútbol 1–99, básquet 0–99 con restricciones propias, etc.).
- Config por escuela: rango, números reservados, si el atleta puede cambiar, si se permite repetir entre pools.
- Deportes sin dorsal no ven nada: se muestra solo si el grupo pertenece a un pool.

## 8. Fases (sin ramas por fases, de corrido)

1. Migración (tablas + RLS + RPCs + GRANTs) con plan revisado línea por línea de las policies; tests de concurrencia.
2. BFF/API + importador del Excel.
3. Frontend: acudiente/atleta, entrenador, escuela.
4. Cargar pools y números de Monster; QA real con sesión simulada (con OK del usuario si usa sesión de cliente).
5. Auditoría: `npm run seguridad:invariantes`, revisar policies de las tablas nuevas.

## 9. Riesgos

- **Excel viejo (25-sep):** puede haber números ya usados que no figuran; la escuela debe revisar el pool antes de abrir la elección.
- **Colisión con `dorsal` suelto:** si hoy alguien ya lo escribe a mano en `CreateChildModal`, hay que enrutar esa escritura por la RPC o aceptar que quede fuera del pool. Decisión pendiente: **deshabilitar el campo libre cuando el grupo tenga pool**.
- **Disk IO:** `jersey_available` lee una sola tabla por pool; sin N+1. Aplicar la migración desde **una sola sesión**.
