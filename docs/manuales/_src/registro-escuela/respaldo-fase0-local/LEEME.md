# Respaldo de la fase 0 local del registro de escuelas (2026-12-01)

Fase 0 hecha el 2026-11-23 sobre un `develop` viejo, nunca commiteada ni aplicada a la base viva.
`origin/develop` (Brayan, «onboarding etapa 1 y 2», 23-24 nov) resolvió casi lo mismo y ya está vivo,
así que se descartó y solo se rehicieron encima de origin dos aportes: el tipo de organización en el
registro y `crear_mi_escuela` para `/setup/school` (registro con Google).

- `fase0-tracked.patch`: `git diff` de los archivos versionados (aplicable sobre 69677326).
- `nuevos/`: archivos que no existían en el repo (incluye la migración 20261123190220, NO aplicar:
  reemplaza get_onboarding_status y borraría branch_confirmed/has_charges de origin).
