-- =============================================================================
-- 20261213113034_bloqueo_borrar_y_restaurar.sql
-- Autor: judegor99   Fecha: 2026-12-13   Versión anterior: 20261213102103
-- Objetivo: permitir el mecanismo de bloqueo «borrar y restaurar» (SDK).
--
-- Contexto: en Dreamers (MB360/ID) ni el Grupo 2 ni apagar el bit de privilegio frenan el paso;
-- lo que sí lo frena es BORRAR al usuario del lector de ENTRADA (con respaldo cifrado local) y
-- devolverlo al pagar. Esa técnica la ejecuta `bloqueo_lector_sdk.ps1` en la PC de la sede, y el
-- bridge la dispara con dos órdenes nuevas. Esta migración solo ensancha dos CHECK para que la
-- base las acepte; no cambia datos, ni políticas, ni funciones.
--
--   · school_settings.access_block_mechanism  : + 'delete_restore'
--   · device_commands.command_type            : + 'block_user_sdk', 'restore_user_sdk'
--
-- Nadie usa los valores nuevos hasta que se despliegue el BFF y el bridge y se cambie a mano el
-- mecanismo de la escuela, así que aplicarla antes que el código es inofensivo.
-- Verificado antes de escribirla (2026-12-13): device_commands 2961 filas con los 8 tipos actuales,
-- school_settings 383 filas con los valores 'disable' y 'group' → ambos cumplen los CHECK nuevos.
-- =============================================================================

BEGIN;

-- Si alguien tiene la tabla tomada, falla rápido en vez de encolar todo detrás de este DDL.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.school_settings
  DROP CONSTRAINT IF EXISTS school_settings_access_block_mechanism_check;
ALTER TABLE public.school_settings
  ADD CONSTRAINT school_settings_access_block_mechanism_check
  CHECK (access_block_mechanism = ANY (ARRAY['group'::text, 'disable'::text, 'delete_restore'::text]));

ALTER TABLE public.device_commands
  DROP CONSTRAINT IF EXISTS device_commands_command_type_check;
ALTER TABLE public.device_commands
  ADD CONSTRAINT device_commands_command_type_check
  CHECK (command_type = ANY (ARRAY[
    'enroll_user'::text, 'delete_user'::text, 'disable_user'::text, 'enable_user'::text,
    'open_door'::text, 'reboot'::text, 'set_drive_time'::text, 'set_group'::text,
    'block_user_sdk'::text, 'restore_user_sdk'::text
  ]));

COMMIT;
