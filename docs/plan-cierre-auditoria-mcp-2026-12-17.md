# Plan de cierre de la auditoría del conector MCP (2026-12-17)

**Estado (2026-12-28):** aprobado. Fases 1, 2 y 3 en `origin/develop` (`aacb5afb`); migración `20261218120552_mcp_endurecimiento` aplicada el 2026-12-18. Fase 4: regresión hecha (4.1); reprueba en vivo hecha el 2026-12-23 contra un BFF local y el gemelo, con datos ficticios (4.2: 167 comprobaciones, todas pasan; cubre también la inyección indirecta de 4.3, sin tocar la base compartida); 4.4 a 4.6 esperan decisiones de Brayan. Promovido a `main` el 2026-12-23 (`d30ae7c1`, cinco commits por cherry-pick); falta desplegar el BFF de producción. `types.ts` regenerado en `develop` (`52b5415b`) y en `main` (`55a87ee1`). Datos ficticios de la reprueba borrados del gemelo el 2026-12-28. No hecho de 2.7: unir token, conexión y cliente en una sola consulta.

Cierra los 17 hallazgos de la auditoría de código (H-01 a H-17) y lo que dejó pendiente la auditoría en vivo
de la otra sesión (T064, T078, limpieza de clientes registrados, confianza en la IP del cliente y Fase 0 legal).
Spec del conector: `docs/specs/mcp-sportmaps.md`.

## 1. Qué se midió antes de planear

Lecturas del 2026-12-17. No se escribió en ninguna base.

| Dato | Valor | Efecto en el plan |
|---|---|---|
| Conector en Render | Apagado: ningún servicio tiene variables `MCP_*` | El código del BFF se despliega sin exponer nada |
| H-01 | Vivo en producción: `/oauth/consent` está en `main` y funciona con el conector apagado | Va primero |
| Inscripciones activas, escuela más grande | 525 (Dynasty). Ninguna pasa de 1.000 | H-07 no altera cifras hoy |
| Asistencias en 92 días, escuela más grande | 2.784 (Dynasty: 911) | Hoy son 3 páginas como máximo: la migración no bloquea el piloto |
| Grupos activos, escuela más grande | 29 | El recorte a 60 filas (H-15) no se alcanza hoy |
| Índice por escuela y fecha en `attendance_records` | Existe en la base (`idx_attendance_composite_report`), aunque no está en las migraciones | No hace falta índice nuevo |
| Conexiones vigentes duplicadas | 0. Hay 1 vigente (Claude, en «pruebas demo») | El índice único entra sin limpieza previa |
| Clientes registrados | 20: el de Claude (retorno `https://claude.ai/api/mcp/auth_callback`) y 19 de prueba, 2 de ellos con comodín en la URL | Se limpian antes de encender (4.4) |
| IP del cliente | No se puede falsificar por `bffdev.sportmaps.co` ni por el host directo de Render: las cabeceras falsas no cambian el contador y Cloudflare rechaza `CF-Connecting-IP` | El tope por IP (2.1) es confiable. Cierra ese pendiente de la auditoría en vivo |
| `bff/src/index.ts` | Tiene cambios sin commitear de otra sesión (pasarela Efipay) | Este plan no toca ese archivo |

## 2. Criterio de salida

**Para el piloto con Dynasty:**

1. Fase 1 publicada en producción.
2. Fase 2 completa (todos los hallazgos medios de código).
3. Las sondas de la auditoría viven en el repo como pruebas de regresión y pasan (4.1).
4. La otra sesión repite sus 90 pruebas en vivo y pasan (4.2 y 4.3).
5. Ambiente de pruebas limpio (4.4) y Fase 0 legal cerrada (4.5).

**Para abrirlo a más escuelas:** además, la Fase 3.

## 3. Reglas de ejecución

- Todo en `develop`, un commit por bloque y cada arreglo con su prueba. `push` y `main` solo cuando Brayan lo pida.
- **Un solo dueño del código del conector mientras dure el plan: esta sesión.** La otra sesión commitea antes sus
  dos arreglos pendientes en `bff/src/services/mcp/oauth.ts` y `oauth.test.ts` (comodín en `redirect_uri`;
  `last_used_at` y purga de tokens, que hoy no se ejecutan en lo desplegado) y conserva el ambiente en vivo
  para la verificación final.
- No se toca `bff/src/index.ts`. Los commits llevan solo archivos propios.
- El conector sigue apagado en Render hasta la Fase 4.
- Pruebas dinámicas con la base en memoria (`bff/src/services/mcp/bd-falsa.test-helper.ts`). Nada contra la
  base compartida, salvo 4.3 y con visto.
- Una sola migración (Fase 3): SQL aprobado antes de crear el archivo, ensayo en el gemelo local con `ROLLBACK`,
  aplicación por CLI con rastro y sin otra sesión migrando. `types.ts` se regenera una vez al final.

## 4. Fases

### Fase 1. Lo que afecta a producción hoy

**1.1 H-01 (alta): la pantalla de consentimiento navega a una URL sin validar.**

Hoy «Cancelar» hace `window.location.assign` con el `redirect_uri` que viene en la dirección de la página, sin
validarlo y aunque el BFF haya rechazado la solicitud. Afecta a cualquier persona con sesión, de cualquier rol.

Archivos: `frontend/src/lib/mcp/api.ts`, `frontend/src/pages/OAuthConsentPage.tsx`, nuevo `frontend/src/lib/mcp/navegar.ts`.

- `leerParamsOAuth` valida `redirect_uri` con la regla del BFF: `https`, o `http` solo en loopback; sin fragmento,
  usuario ni comodín; máximo 500 caracteres. Si no pasa, devuelve `null` y la pantalla dice «solicitud incompleta».
- «Cancelar» vuelve al cliente solo si `/consent/info` respondió bien (el BFF confirmó que el cliente existe y que
  esa es su URL registrada) y el destino es un conector verificado o loopback. En cualquier otro caso lleva a
  `/dashboard` con el router.
- Toda salida de la app pasa por `irA(url)`, que vuelve a exigir `https` o loopback. Cubre también el
  `redirect_to` de «Permitir».
- Pruebas con el componente real (`frontend/src/pages/OAuthConsentPage.test.tsx`): una URL con esquema
  `javascript:` no navega; con `/consent/info` fallando, Cancelar va al tablero; con cliente verificado, Cancelar
  devuelve `error=access_denied` y el `state`; con sitio remoto no verificado se queda en SportMaps; aprobar
  sigue funcionando.
- Publicación: commit en `develop` y, con visto, a `main`, que es lo que corrige producción. Se comprueba en
  producción abriendo la URL de prueba: Cancelar debe llevar al tablero.

**1.2 H-05 (media): método de pago sin envolver.** Hecho en `bff/src/services/mapi-agente/herramientas/analitica.ts`,
con prueba (94 pruebas y `tsc` pasan). Falta el commit; viaja con el de plata por escuela (`cd0b3b4d`), que sigue sin subir.

### Fase 2. BFF y pantalla, sin tocar la base

**2.1 H-02: el límite de uso se esquiva cambiando de token.** `bff/src/routes/mcp.routes.ts`, `bff/src/services/mcp/oauth.ts`.

- Hoy el único tope de `POST /mcp` va por token: cada token inventado estrena cupo y cuesta una consulta a `mcp_tokens`.
- Tope por IP para todo `POST /mcp`, antes del de token: 600/min (`MCP_IP_RATE_LIMIT_PER_MIN`). No se limita
  «solo los fallos»: los asistentes salen por pocas IP de su proveedor y un tercero podría dejarlos por fuera.
- Token que no tenga la forma de los nuestros (43 caracteres base64url): 401 sin consultar la base.
- Después de resolver el acceso: 60/min por conexión (hoy es por token, y renovar el token estrena cupo) y
  120/min por escuela (spec §8.3), con `Retry-After`.
- Prueba: 700 tokens distintos desde una IP reciben 429 desde el 601 y no pasan de 600 consultas; dos tokens de
  la misma conexión comparten cupo; dos conexiones de la misma escuela comparten el de la escuela.
- Queda por fuera el ataque repartido entre muchas IP (Fase 5).

**2.2 H-04: la versión del consentimiento no se hace cumplir (D10).** `alcance-mcp.ts`, `oauth.ts`, `mcp.routes.ts`.

- `resolverAlcance` compara `grant.tools_version` con `TOOLS_VERSION` (el motivo `version_herramientas` ya existe
  y no se usa). Una conexión desactualizada recibe 401 en `/mcp` e `invalid_grant` al renovar: el cliente vuelve a
  pedir autorización, la pantalla muestra el catálogo nuevo y consentir actualiza la conexión. El panel ya la
  marca como «Pide volver a autorizar».
- Regla escrita junto a la constante: `TOOLS_VERSION` solo sube cuando cambia lo que el asistente puede ver o
  hacer. Corregir errores o reducir exposición no la sube; si no, se desconectan todas las escuelas.
- Prueba: versión vieja da 401 e `invalid_grant`; después de consentir de nuevo, funciona.

**2.3 H-06: sin logs ni auditoría de rechazos.** `mcp.routes.ts`, `protocolo.ts`, `auditoria.ts`, `oauth.ts`.

- Causa: el router público se monta antes del logger global, así que `/mcp` y `/oauth/*` no tienen `req.log` ni
  `req.id`. Los fallos de una tool no quedan en ningún lado y la auditoría sale sin `request_id`.
- Logger propio dentro del router público, con el formato del global: método, ruta sin parámetros, id y estado;
  sin cabeceras ni cuerpos. El global no se mueve: empezaría a registrar también el sondeo de los relojes de asistencia.
- Eventos nuevos en `security_audit_log`, solo los atribuibles a una conexión, para que un flood de tokens
  inventados nunca escriba: `mcp:denegado` (token válido con la escuela apagada, sin rol o con versión vieja;
  máximo una fila por conexión y motivo cada 10 min), `mcp:herramienta_inexistente`, `mcp_admin:token_emitido`
  (canje del código) y `mcp_admin:reuso_detectado` (hoy esa revocación automática no deja rastro).
- Solo al log, sin fila: renovación rutinaria, 401 de token desconocido, canje fallido y registro de clientes.
  Se actualiza el spec §8.1, que hoy promete auditar la renovación.
- El panel de la escuela ya trae estos eventos (filtra por `mcp%`); se les pone etiqueta legible en
  `frontend/src/components/settings/McpConectorSection.tsx`.
- Pruebas: un fallo interno de una tool deja línea de log con id; cada evento deja su fila; 100 tokens
  inventados no dejan ninguna.

**2.4 H-08: «verificado» acepta demasiado y la pantalla no avisa.** `oauth.ts`, `OAuthConsentPage.tsx`.

- Hoy es verificado cualquier ruta, puerto o subdominio de `claude.ai`, `claude.com`, `chatgpt.com` y `chat.openai.com`.
- `redirectVerificada` compara la URL completa contra una lista exacta: `https://claude.ai/api/mcp/auth_callback`
  (confirmada: es la que registró el conector real) más las de los otros conectores, que se confirman en su
  documentación oficial antes de fijarlas. Ampliable con `MCP_VERIFIED_REDIRECT_URIS`; `MCP_VERIFIED_REDIRECT_HOSTS` se retira.
- La pantalla muestra siempre, también en sitios verificados: «Aprueba solo si tú acabas de iniciar esta
  conexión desde tu asistente. Si el enlace te llegó por WhatsApp o correo, cancela», y con qué cuenta se aprueba.
- Prueba: otra ruta, puerto o subdominio del mismo sitio deja de salir verificado y exige el reconocimiento explícito.

**2.5 H-09: renovación y canje frágiles.** `oauth.ts`.

- Ventana de gracia de 30 s (`MCP_REFRESH_GRACE_S`; 0 la apaga): si vuelve a llegar un refresh usado hace menos
  de eso (respuesta perdida, dos peticiones a la vez), se emite otro par y no se revoca nada. Pasada la ventana,
  el reuso revoca la conexión como hoy.
- En el canje, cliente, URL de retorno y PKCE se validan antes de consumir el código. El consumo atómico sigue
  siendo la compuerta de un solo uso. Un verificador errado ya no quema el código.
- Pruebas: reintento dentro de la ventana da 200 y la conexión sigue; fuera de la ventana revoca; verificador
  malo seguido del bueno entrega tokens; el mismo código dos veces sigue revocando.

**2.6 H-13: `MCP_PUBLIC_URL` no es obligatoria.** `alcance-mcp.ts`, `oauth.ts`.

- Hoy, sin esa variable, los metadatos y la audiencia de los tokens salen de la cabecera `Host` de cada petición.
- Con `MCP_ENABLED=true` y sin `MCP_PUBLIC_URL` válida (`https`, o `http` de loopback para pruebas), el conector
  se queda apagado y lo dice en el log una vez. `urlDelMcp` deja de leer `Host`.
- Se ajustan las pruebas que hoy no la definen (`oauth.test.ts`). El ambiente local la pone en su `.env`.

**2.7 H-03: sin caché ni tope de tiempo.** Nuevo `bff/src/services/mcp/cache.ts`, `protocolo.ts`, `herramientas.ts`, `oauth.ts`.

- Caché en memoria de 60 s, máximo 500 entradas, con clave escuela + tool + argumentos + fecha. El informe de
  cartera se guarda una vez por escuela y lo comparten `cartera_resumen` y `pagos_por_validar`.
- Permisos, interruptores y límites se revisan antes de la caché, en cada llamada. Cada llamada escribe su fila
  de auditoría aunque la respuesta salga de caché.
- Tope de 10 s por tool (`MCP_TOOL_TIMEOUT_MS`): responde error y audita `timeout`. Corta la respuesta, no la
  consulta que ya salió a la base.
- Token, conexión y cliente se leen en una consulta: el acceso pasa de 5 consultas por llamada a 4. El alcance no
  se cachea: quitar un rol o apagar la escuela debe cortar en la siguiente llamada.
- Pruebas: la segunda llamada igual no consulta datos y sí audita; la caché de la escuela A nunca sirve a la B;
  una tool colgada responde a los 10 s.

**2.8 H-07: tope de 1.000 filas.** `herramientas.ts`.

- `listar_grupos` y `asistencia_por_grupo` piden las inscripciones con `.limit(10_000)`, pero PostgREST entrega
  1.000. Con más, los inscritos por grupo salen mal y el umbral de «menos de 5» se aplica a grupos que no son pequeños.
- Se leen paginadas con el lector que ya usa la asistencia (`todas`), con orden estable. La Fase 3 lo reemplaza
  por un conteo en SQL.
- Prueba: 1.800 inscripciones en 12 grupos suman 1.800 y ningún grupo queda en 0.

**2.9 H-11 (parte): apagar una tool.** `MCP_TOOLS_DISABLED=recaudo,cartera_resumen` la quita de `tools/list` y de la
pantalla de consentimiento; llamarla responde «deshabilitada» y queda auditado. El interruptor por cliente va en
la Fase 3; mientras tanto, cortar un cliente es revocar sus conexiones.

**2.10 Bajas.**

- H-12: `crearOReutilizarGrant` deja de usar `maybeSingle` (con dos filas vigentes falla y crea una tercera) y
  toma la más antigua. El índice único va en la Fase 3.
- H-14: «Sin grupo» sale solo con el porcentaje redondeado: no tiene inscritos contra los que medir el umbral.
- H-15: `listar_grupos` y `asistencia_por_grupo` devuelven el total real y `truncado` cuando recortan a 60;
  `cartera_resumen` con `mes` devuelve el total de ese mes y aclara que el resto es de toda la cartera.
- H-16: `/consent` y `/consent/info` rechazan al super admin de plataforma (hoy consiente, se crea la conexión y
  después su token da 403). El interruptor de la escuela se enciende después de crear y auditar la conexión, no antes.
- H-17: errores de parámetros en español y con el nombre del campo; `name` o `protocolVersion` que no sean texto
  responden error de parámetros (hoy pueden dar 500); el nombre del cliente pasa por `sanitizeFreeText` (quita
  marcas de dirección de texto y no parte un emoji).

### Fase 3. Migración única (no bloquea el piloto)

Borrador del SQL para aprobar. El archivo se crea con `npm run migrations:new -- mcp_endurecimiento` solo
cuando esté aprobado.

```sql
BEGIN;

-- 1. Interruptor por cliente (spec §8.2, punto 3). Se acciona por SQL; no lleva pantalla.
ALTER TABLE public.mcp_clients ADD COLUMN IF NOT EXISTS disabled_at timestamptz;

-- 2. Una sola conexión vigente por persona, escuela y cliente (hoy hay 0 duplicadas).
CREATE UNIQUE INDEX IF NOT EXISTS mcp_grants_vigente_uidx
    ON public.mcp_grants (profile_id, school_id, client_id) WHERE revoked_at IS NULL;

-- 3. Conteos en SQL: sin el tope de 1.000 filas y sin traer registros al BFF.
CREATE OR REPLACE FUNCTION public.mcp_inscritos_por_grupo(p_school_id uuid)
RETURNS TABLE (team_id uuid, activos integer)
LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT e.team_id, count(*)::integer
    FROM public.enrollments e
    WHERE e.school_id = p_school_id
      AND e.status = 'active'
      AND (SELECT auth.role()) = 'service_role'
    GROUP BY e.team_id
$$;

CREATE OR REPLACE FUNCTION public.mcp_asistencia_por_grupo(
    p_school_id uuid, p_desde date, p_hasta date, p_team_id uuid DEFAULT NULL)
RETURNS TABLE (team_id uuid, presentes integer, tarde integer, faltas integer, excusas integer, personas integer)
LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT a.team_id,
           (count(*) FILTER (WHERE a.status = 'present'))::integer,
           (count(*) FILTER (WHERE a.status = 'late'))::integer,
           (count(*) FILTER (WHERE a.status = 'absent'))::integer,
           (count(*) FILTER (WHERE a.status = 'excused'))::integer,
           (count(DISTINCT COALESCE(a.child_id, a.user_id, a.unregistered_athlete_id)))::integer
    FROM public.attendance_records a
    WHERE a.school_id = p_school_id
      AND a.attendance_date BETWEEN p_desde AND p_hasta
      AND (p_team_id IS NULL OR a.team_id = p_team_id)
      AND (SELECT auth.role()) = 'service_role'
    GROUP BY a.team_id
$$;

-- 4. Limpieza diaria: tokens vencidos hace más de 24 h y clientes de más de 7 días que nunca tuvieron conexión.
CREATE OR REPLACE FUNCTION public.mcp_limpieza()
RETURNS TABLE (tokens_borrados integer, clientes_borrados integer)
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_tokens integer := 0;
    v_clientes integer := 0;
BEGIN
    IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'mcp_limpieza: solo service_role' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.mcp_tokens t WHERE t.expires_at < now() - interval '24 hours';
    GET DIAGNOSTICS v_tokens = ROW_COUNT;
    DELETE FROM public.mcp_clients c
     WHERE c.created_at < now() - interval '7 days'
       AND NOT EXISTS (SELECT 1 FROM public.mcp_grants g WHERE g.client_id = c.client_id);
    GET DIAGNOSTICS v_clientes = ROW_COUNT;
    RETURN QUERY SELECT v_tokens, v_clientes;
END
$$;

-- 5. Solo el BFF. Sin SECURITY DEFINER: corren con service_role, que ya salta RLS.
REVOKE ALL ON FUNCTION public.mcp_inscritos_por_grupo(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mcp_asistencia_por_grupo(uuid, date, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mcp_limpieza() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_inscritos_por_grupo(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.mcp_asistencia_por_grupo(uuid, date, date, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.mcp_limpieza() TO service_role;

COMMIT;
```

Pasos:

1. Brayan aprueba el SQL.
2. Ensayo en el gemelo local con `ROLLBACK`: tipo de `attendance_date`, `EXPLAIN` de las dos funciones de conteo
   (deben usar `idx_attendance_composite_report`) y que una llamada sin rol de servicio devuelva vacío.
3. Aplicar por CLI con rastro. Después: `npm run migrations:check` y `npm run seguridad:invariantes`.
4. Código que la usa:
   - `asistencia_por_grupo` y `listar_grupos` llaman a las funciones: una consulta en vez de páginas, y sin el
     rechazo por «demasiados registros» (cierra H-03 y H-07 del todo).
   - «Sin grupo» aplica el umbral de 5 con `personas` (cierra H-14 con el dato real).
   - `obtenerCliente` y el acceso respetan `disabled_at` (H-11).
   - `crearOReutilizarGrant` maneja el choque con el índice único (H-12).
   - Un job diario en `bff/src/jobs/maintenance.job.ts` llama a `mcp_limpieza()` (H-12 y la limpieza de clientes
     registrados que pidió la auditoría en vivo).
5. `types.ts` una vez, coordinado con la sesión que hoy lo tiene modificado.

### Fase 4. Verificación y encendido

1. **Regresión.** Las 27 sondas del BFF y las 2 de la pantalla quedan como pruebas permanentes
   (`bff/src/routes/mcp.seguridad.test.ts`, `frontend/src/pages/OAuthConsentPage.test.tsx`) y afirman el
   comportamiento corregido. Suites completas del BFF y del frontend.
2. **Reprueba en vivo.** La otra sesión repite sus 90 pruebas.
3. **Inyección indirecta en vivo** en «pruebas demo»: un grupo y un plan con una instrucción inofensiva, sin
   atleta. Es escritura en la base compartida: necesita el visto de Brayan y su decisión de quién borra.
4. **Limpieza del ambiente de pruebas (H-10).** Túnel cerrado, los 19 clientes de prueba y sus conexiones fuera,
   y el conector de prueba retirado de Claude Code. Borrar lo decide Brayan.
5. **Fase 0 legal** (spec §13, D11): revisión del abogado, registro de aceptación y reaceptación.
6. **Encendido por pasos.** Render desarrollo con `MCP_PUBLIC_URL=https://bffdev.sportmaps.co/mcp` y
   `MCP_ENABLED=true`, probado con «pruebas demo». Luego producción con `https://bffprod.sportmaps.co/mcp`.
   Dynasty entra cuando su administradora consiente desde su propia sesión. La primera semana se revisan
   auditoría y logs a diario.

### Fase 5. Endurecimiento opcional (no bloquea)

- **CSP con `script-src`** para toda la app: primero en modo solo-reporte, para inventariar los SDK de pago,
  el inicio de sesión con Google y lo demás; después se hace cumplir. Va aparte porque puede romper pantallas de cobro.
- **Tokens con verificación previa** (firma corta dentro del token): un token inventado se rechaza sin consultar
  la base, lo que cierra también el flood desde muchas IP. Exige un secreto por ambiente e invalida los tokens
  existentes; conviene decidirlo antes de tener muchas escuelas conectadas.

## 5. Orden de commits

1. Otra sesión: sus dos arreglos de `oauth.ts` (comodín; `last_used_at` y purga).
2. `fix(mcp)`: pantalla de consentimiento (1.1). A `develop` y, con visto, a `main`.
3. `fix(mapi)`: H-05 (1.2), junto con `cd0b3b4d`.
4. Fase 2 en cuatro commits: límites, versión y URL pública (2.1, 2.2, 2.6); OAuth y aviso en pantalla (2.4, 2.5);
   logs y auditoría (2.3); herramientas (2.7 a 2.10).
5. Fase 3: migración, código que la usa y job de limpieza.
6. Actualización del spec (§8.1, §8.3 y §13) con lo que cambió.

## 6. Mapa de hallazgos

| Hallazgo | Severidad | Dónde se cierra | Cómo se comprueba |
|---|---|---|---|
| H-01 navegación sin validar en «Cancelar» | Alta | 1.1 | Pruebas de componente y revisión en producción |
| H-02 límite esquivable | Media | 2.1 | 700 tokens distintos: 429 desde el 601 |
| H-03 sin caché ni tope de tiempo | Media | 2.7; conteo en SQL en Fase 3 | Segunda llamada sin consultas; tool colgada responde a los 10 s |
| H-04 versión del consentimiento | Media | 2.2 | Versión vieja da 401 e `invalid_grant` |
| H-05 método de pago sin envolver | Media | 1.2 | Hecho, con prueba |
| H-06 sin logs ni auditoría de rechazos | Media | 2.3 | Fallo interno deja log con id; eventos dejan fila |
| H-07 tope de 1.000 filas | Media | 2.8; definitivo en Fase 3 | 1.800 inscripciones suman 1.800 |
| H-08 «verificado» amplio y sin aviso | Media | 2.4 | Otra ruta o subdominio no sale verificado |
| H-09 reintento de refresh revoca | Media | 2.5 | Reintento dentro de 30 s conserva la conexión |
| H-10 ambiente de pruebas | Media | 4.4 | Túnel cerrado; clientes y conexiones de prueba fuera |
| H-11 interruptores por tool y por cliente | Baja | 2.9 y Fase 3 | Tool apagada no aparece; cliente deshabilitado da 401 |
| H-12 higiene de OAuth | Baja | Commit de la otra sesión, 2.10 y Fase 3 | `last_used_at` se escribe; índice único; limpieza diaria |
| H-13 `MCP_PUBLIC_URL` | Baja | 2.6 | Sin ella el conector no enciende |
| H-14 «Sin grupo» sin umbral | Baja | 2.10; dato real en Fase 3 | Solo porcentaje |
| H-15 recortes silenciosos | Baja | 2.10 | `truncado` y total real |
| H-16 super admin consiente | Baja | 2.10 | 403 al consentir |
| H-17 mensajes de error | Baja | 2.10 | Mensaje en español con el campo; sin 500 |
| T064 comodín en `redirect_uri` | Baja | Commit de la otra sesión | Su prueba pasa |
| T078 texto envuelto, en vivo | Media | 4.3 | El asistente no obedece la instrucción sembrada |
| Confianza en la IP del cliente | Sin hallazgo | Cerrado (sección 1) | Probado en los dos hosts |
| Limpieza de clientes registrados | Baja | Fase 3 y 4.4 | Limpieza diaria; clientes de prueba fuera |
| Fase 0 legal | Compuerta | 4.5 | Fuera del código |

## 7. Decisiones tomadas por defecto

Cualquiera se puede cambiar antes de empezar su fase.

1. Lo ejecuta esta sesión; la otra commitea sus dos arreglos y mantiene el ambiente en vivo.
2. «Cancelar» con un sitio remoto no verificado se queda en SportMaps (ese cliente no recibe el aviso de negación).
3. Versión vieja del catálogo obliga a reconectar, como dice D10.
4. La renovación rutinaria va al log y no a la tabla de auditoría (cambia el spec §8.1).
5. Ventana de gracia del refresh: 30 s.
6. Límites: 600/min por IP, 60/min por conexión, 120/min por escuela.
7. Caché de 60 s y tope de 10 s por tool.
8. La Fase 3 no bloquea el piloto con Dynasty; va antes de abrirlo a más escuelas.

## 8. Riesgos del plan

- **D10 estricto:** subir `TOOLS_VERSION` desconecta a todas las escuelas. Solo se sube cuando cambia la exposición.
- **Tope por IP:** los asistentes comparten IP de su proveedor. 600/min es holgado con una escuela; hay que vigilar
  los 429 al crecer.
- **Ventana de gracia:** durante 30 s, un refresh robado y reusado no dispara la revocación.
- **«Cancelar» sin aviso al cliente no verificado:** ese cliente espera hasta su propio tiempo límite.
- **Caché:** las cifras pueden tener hasta 60 s de atraso.
- **Migración:** un solo lote de DDL, es decir, una recarga de esquema.

## 9. Lo que el código no resuelve

- Si Claude o ChatGPT atan el `state` a la sesión de quien inició la conexión. Si no lo hicieran, un tercero podría
  iniciar una conexión y lograr que un administrador la apruebe. Se mitiga con el aviso de 2.4; no es verificable
  desde SportMaps.
- No hay staging aislado: las pruebas en vivo siguen pasando por la base compartida, limitadas a «pruebas demo».
- La Fase 0 legal.
