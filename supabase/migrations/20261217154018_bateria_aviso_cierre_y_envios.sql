-- =============================================================================
-- 20261217154018_bateria_aviso_cierre_y_envios.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-17   Versión anterior: 20261217132828
-- Objetivo: que el informe de la batería de pruebas le LLEGUE a la gente.
--   a) Aviso al cerrar: cuando un resultado pasa a 'cerrado', la familia con
--      cuenta (acudiente del niño, el adulto mismo o el perfil vinculado a la
--      ficha sin cuenta) recibe UNA notificación (campana + push) con el enlace
--      a donde se ve el informe. Hoy nadie se enteraba: había que entrar a mirar.
--   b) bateria_envios: registro de los informes entregados por WhatsApp a quien
--      NO tiene cuenta (aspirantes de convocatoria). Lo escribe solo el BFF
--      (service_role) desde POST /api/v1/bateria/aspirantes/:id/whatsapp.
--
-- Decisiones:
--   · El aviso va por DISPARADOR y no dentro de bateria_cerrar_resultado: cubre
--     todos los caminos que cierran (uno por uno, en lote, importador) y no hay
--     que reescribir una RPC cuya definición viva puede diferir del repo.
--   · Un aviso por resultado (aviso_familia_en): reabrir y volver a cerrar NO
--     avisa otra vez. Si no había a quién avisar, la marca queda en NULL.
--   · Se respeta la visibilidad: sin aviso si la batería no es visible_familia
--     o si el club apagó la ficha de ese deportista para la familia.
--   · El aviso nunca tumba el cierre: cualquier fallo del INSERT queda en WARNING.
--   · category = NULL («sin clasificar»): el CHECK vivo de notifications.category
--     se ha ampliado por fuera del repo y cambiarlo aquí obliga a validar toda la
--     tabla. NULL siempre pasa el CHECK y la campana lo muestra igual.
--   · bateria_envios NO guarda el teléfono: solo por dónde salió y el id de Meta.
-- =============================================================================
-- Recordatorios (CLAUDE.md):
--   · Inmutable: una vez commiteada no se edita ni se borra. Un fix va en una
--     migración NUEVA con timestamp posterior.
--   · Toda CREATE FUNCTION lleva SET search_path = pg_catalog, public, pg_temp.
--   · Las funciones nuevas nacen SIN EXECUTE (salvo dueño y service_role):
--     REVOKE ALL ON FUNCTION … FROM PUBLIC, anon;
--     GRANT EXECUTE ON FUNCTION … TO authenticated;   -- o la pantalla da 42501/403
--     anon solo con flujo público demostrado. SECURITY DEFINER no exime al caller.
--   · Helper usado en una POLICY (USING / WITH CHECK): SÍ GRANT EXECUTE a
--     authenticated (y a anon si la policy alcanza a anon en una tabla que lee);
--     la policy corre con el rol de quien consulta: sin GRANT, 42501 en toda la tabla.
--   · Helper que solo llama otra función SECURITY DEFINER: REVOKE ALL … FROM
--     PUBLIC, anon, authenticated y sin GRANT.
--   · RPC que recibe id de escuela/usuario: validar alcance del caller sobre ESE id.
--   · Estados/enums en tablas nuevas: text + CHECK, no CREATE TYPE.
--   · Policies de RLS: nunca SELECT sobre la misma tabla en el USING.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- =============================================================================
-- 1. Aviso a la familia al cerrar
-- =============================================================================
ALTER TABLE public.bateria_resultados
  ADD COLUMN IF NOT EXISTS aviso_familia_en timestamptz;

COMMENT ON COLUMN public.bateria_resultados.aviso_familia_en IS
  'Cuándo se le avisó a la familia que el informe quedó cerrado (una sola vez por resultado). NULL = no se avisó: no había cuenta a quién avisar o la batería/ficha no es visible para la familia. (20261217154018)';

-- Función de disparador: nadie la llama directo (sin EXECUTE para nadie).
CREATE OR REPLACE FUNCTION public._bateria_avisar_cierre()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user    uuid;
  v_nombre  text;
  v_jornada text;
  v_escuela text;
  v_visible boolean;
  v_propio  boolean := false;
BEGIN
  -- A quién: la cuenta que ve el informe de ese deportista.
  IF NEW.subject_type = 'child' THEN
    SELECT c.parent_id, c.full_name INTO v_user, v_nombre
      FROM public.children c WHERE c.id = NEW.subject_id;
  ELSIF NEW.subject_type = 'profile' THEN
    v_user := NEW.subject_id;
    v_propio := true;
  ELSIF NEW.subject_type = 'unregistered' THEN
    SELECT ua.linked_profile_id, ua.full_name INTO v_user, v_nombre
      FROM public.unregistered_athletes ua WHERE ua.id = NEW.subject_id;
    v_propio := true;
  END IF;
  -- Aspirante, ficha sin cuenta vinculada o niño sin acudiente: no hay a quién.
  IF v_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user) THEN
    RETURN NEW;
  END IF;

  -- Lo mismo que decide la RLS de la familia: batería visible y ficha no apagada.
  SELECT d.visible_familia, j.nombre INTO v_visible, v_jornada
    FROM public.bateria_jornadas j
    JOIN public.bateria_definiciones d ON d.id = j.bateria_id
   WHERE j.id = NEW.jornada_id;
  IF NOT COALESCE(v_visible, false) THEN
    RETURN NEW;
  END IF;
  IF NOT COALESCE((SELECT pf.visible_familia FROM public.ficha_jugador_perfiles pf
                    WHERE pf.school_id = NEW.school_id AND pf.subject_type = NEW.subject_type
                      AND pf.subject_id = NEW.subject_id), true) THEN
    RETURN NEW;
  END IF;

  SELECT s.name INTO v_escuela FROM public.schools s WHERE s.id = NEW.school_id;

  BEGIN
    INSERT INTO public.notifications (user_id, school_id, title, message, type, link, data)
    VALUES (
      v_user,
      NEW.school_id,
      CASE WHEN v_propio THEN 'Ya está tu informe de pruebas'
           ELSE 'Ya está el informe de pruebas de ' || COALESCE(split_part(btrim(v_nombre), ' ', 1), 'tu hijo') END,
      COALESCE(v_escuela, 'Tu escuela') || ' cerró el resultado de ' || COALESCE(v_jornada, 'las pruebas') || '. '
        || CASE WHEN v_propio THEN 'Míralo en Progreso y descárgalo en PDF.'
                ELSE 'Míralo en Mis hijos, pestaña Progreso, y descárgalo en PDF.' END,
      'info',
      CASE WHEN v_propio THEN '/stats' ELSE '/children' END,
      jsonb_build_object('kind', 'bateria_informe', 'resultado_id', NEW.id, 'school_id', NEW.school_id)
    );
    NEW.aviso_familia_en := now();
  EXCEPTION WHEN OTHERS THEN
    -- El cierre manda: un aviso que falla no puede devolver el resultado a borrador.
    RAISE WARNING '[bateria] no se pudo avisar el cierre del resultado %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._bateria_avisar_cierre() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bateria_avisar_cierre ON public.bateria_resultados;
CREATE TRIGGER trg_bateria_avisar_cierre
  BEFORE UPDATE OF estado ON public.bateria_resultados
  FOR EACH ROW
  WHEN (NEW.estado = 'cerrado' AND OLD.estado IS DISTINCT FROM 'cerrado' AND NEW.aviso_familia_en IS NULL)
  EXECUTE FUNCTION public._bateria_avisar_cierre();

-- =============================================================================
-- 2. Registro de informes enviados a quien no tiene cuenta
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.bateria_envios (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  jornada_id    uuid        NOT NULL REFERENCES public.bateria_jornadas(id) ON DELETE CASCADE,
  resultado_id  uuid        NOT NULL REFERENCES public.bateria_resultados(id) ON DELETE CASCADE,
  aspirante_id  uuid        REFERENCES public.bateria_aspirantes(id) ON DELETE SET NULL,
  canal         text        NOT NULL DEFAULT 'whatsapp' CHECK (canal = ANY (ARRAY['whatsapp'])),
  -- ventana: documento dentro de las 24 h · plantilla: plantilla aprobada con el PDF
  -- · manual: alguien del club lo mandó desde su propio WhatsApp y lo marcó.
  via           text        NOT NULL CHECK (via = ANY (ARRAY['ventana','plantilla','manual'])),
  estado        text        NOT NULL DEFAULT 'enviado' CHECK (estado = ANY (ARRAY['enviado','fallido'])),
  wa_message_id text        CHECK (wa_message_id IS NULL OR char_length(wa_message_id) <= 200),
  detalle       text        CHECK (detalle IS NULL OR char_length(detalle) <= 300),
  enviado_por   uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bateria_envios_jornada ON public.bateria_envios (jornada_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bateria_envios_resultado ON public.bateria_envios (resultado_id);
COMMENT ON TABLE public.bateria_envios IS
  'Informes de la batería entregados por WhatsApp a quien no tiene cuenta (aspirantes). Solo la escribe el BFF con service_role; la leen el admin y el metodólogo de la escuela. No guarda el teléfono. (20261217154018)';

ALTER TABLE public.bateria_envios ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bateria_envios_select ON public.bateria_envios;
CREATE POLICY bateria_envios_select ON public.bateria_envios
  FOR SELECT TO authenticated
  USING (
    school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])
    OR school_id = ANY ((SELECT public.user_metodologo_school_ids())::uuid[])
  );

REVOKE ALL ON public.bateria_envios FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bateria_envios TO authenticated;
GRANT ALL ON public.bateria_envios TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
