// Tipos de organización que una escuela elige al registrarse (/register y
// «Registra tu Academia» tras entrar con Google).
//
// ⚠️ Los `value` NO son etiquetas: son los que v_school_entitlements mapea a
// módulos y los únicos que aceptan fn_schools_type_from_signup, crear_mi_escuela
// (migración 20261213102103) y buildSignupMetadata. Si se agrega una opción acá,
// tiene que existir en esas listas y en el CHECK schools_school_type_check.
export const SCHOOL_TYPE_OPTIONS = [
  { value: 'escuela', label: 'Escuela Deportiva' },
  { value: 'club', label: 'Club Deportivo' },
  { value: 'academy', label: 'Academia' },
  { value: 'gimnasio', label: 'Gimnasio/Fitness' },
] as const;

export type SchoolTypeValue = (typeof SCHOOL_TYPE_OPTIONS)[number]['value'];

export const isSchoolTypeValue = (v: unknown): v is SchoolTypeValue =>
  SCHOOL_TYPE_OPTIONS.some((o) => o.value === v);
