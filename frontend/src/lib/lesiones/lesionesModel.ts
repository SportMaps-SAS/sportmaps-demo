/**
 * MOD-37 — lesiones del CLUB (athlete_injury_log). Lógica pura, sin React ni red.
 * No es historia clínica: fechas, zona del cuerpo, contexto y una nota corta.
 * Spec: docs/specs/evaluacion-por-etapas-y-contenidos.md §2.3.
 */

export type SujetoLesion = 'child' | 'profile' | 'unregistered';

export type ZonaCuerpo =
  | 'cabeza' | 'cuello' | 'hombro' | 'brazo' | 'codo' | 'muneca_mano' | 'espalda'
  | 'abdomen' | 'cadera' | 'muslo' | 'rodilla' | 'pierna' | 'tobillo' | 'pie' | 'otra';

export type ContextoLesion = 'entreno' | 'partido' | 'fuera' | 'otro';

/** Mismos valores que los CHECK de la tabla. */
export const ZONAS: readonly { valor: ZonaCuerpo; etiqueta: string }[] = [
  { valor: 'tobillo', etiqueta: 'Tobillo' },
  { valor: 'rodilla', etiqueta: 'Rodilla' },
  { valor: 'muslo', etiqueta: 'Muslo' },
  { valor: 'pierna', etiqueta: 'Pierna' },
  { valor: 'pie', etiqueta: 'Pie' },
  { valor: 'cadera', etiqueta: 'Cadera' },
  { valor: 'espalda', etiqueta: 'Espalda' },
  { valor: 'abdomen', etiqueta: 'Abdomen' },
  { valor: 'hombro', etiqueta: 'Hombro' },
  { valor: 'brazo', etiqueta: 'Brazo' },
  { valor: 'codo', etiqueta: 'Codo' },
  { valor: 'muneca_mano', etiqueta: 'Muñeca o mano' },
  { valor: 'cuello', etiqueta: 'Cuello' },
  { valor: 'cabeza', etiqueta: 'Cabeza' },
  { valor: 'otra', etiqueta: 'Otra' },
] as const;

export const CONTEXTOS: readonly { valor: ContextoLesion; etiqueta: string }[] = [
  { valor: 'entreno', etiqueta: 'En el entreno' },
  { valor: 'partido', etiqueta: 'En un partido' },
  { valor: 'fuera', etiqueta: 'Fuera del club' },
  { valor: 'otro', etiqueta: 'Otro' },
] as const;

export interface Lesion {
  id: string;
  school_id: string;
  team_id: string | null;
  subject_type: SujetoLesion;
  subject_id: string;
  started_on: string;
  expected_return_on: string | null;
  returned_on: string | null;
  body_zone: ZonaCuerpo;
  context: ContextoLesion;
  note: string | null;
  created_at: string;
}

export function etiquetaZona(z: string): string {
  return ZONAS.find((x) => x.valor === z)?.etiqueta ?? 'Otra';
}

export function etiquetaContexto(c: string): string {
  return CONTEXTOS.find((x) => x.valor === c)?.etiqueta ?? 'Otro';
}

/** ¿Está lesionado ese día? Desde started_on (incluido) hasta returned_on (excluido). */
export function lesionVigente(l: Pick<Lesion, 'started_on' | 'returned_on'>, dia: string): boolean {
  return l.started_on <= dia && (l.returned_on === null || l.returned_on > dia);
}

function diasEntre(desde: string, hasta: string): number {
  const a = Date.UTC(+desde.slice(0, 4), +desde.slice(5, 7) - 1, +desde.slice(8, 10));
  const b = Date.UTC(+hasta.slice(0, 4), +hasta.slice(5, 7) - 1, +hasta.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

/** Días fuera: hasta el regreso o, si sigue lesionado, hasta hoy (incluido). */
export function diasFuera(l: Pick<Lesion, 'started_on' | 'returned_on'>, hoy: string): number {
  if (l.returned_on) return Math.max(0, diasEntre(l.started_on, l.returned_on));
  return Math.max(1, diasEntre(l.started_on, hoy) + 1);
}

export interface FormLesion {
  started_on: string;
  expected_return_on: string;
  returned_on: string;
  body_zone: ZonaCuerpo | '';
  context: ContextoLesion | '';
  note: string;
}

export function formVacio(hoy: string): FormLesion {
  return { started_on: hoy, expected_return_on: '', returned_on: '', body_zone: '', context: '', note: '' };
}

export function formDesde(l: Lesion): FormLesion {
  return {
    started_on: l.started_on,
    expected_return_on: l.expected_return_on ?? '',
    returned_on: l.returned_on ?? '',
    body_zone: l.body_zone,
    context: l.context,
    note: l.note ?? '',
  };
}

/** Mensaje del primer error, o null si se puede guardar. Mismas reglas que la RPC. */
export function validarLesion(f: FormLesion, hoy: string): string | null {
  if (!f.started_on) return 'Pon desde cuándo está lesionado.';
  if (f.started_on > hoy) return 'La lesión no puede empezar en el futuro.';
  if (!f.body_zone) return 'Escoge la zona del cuerpo.';
  if (!f.context) return 'Escoge dónde pasó.';
  if (f.expected_return_on && f.expected_return_on < f.started_on) return 'El regreso esperado no puede ser antes de la lesión.';
  if (f.returned_on && f.returned_on < f.started_on) return 'El regreso no puede ser antes de la lesión.';
  if (f.note.length > 500) return 'La nota va hasta 500 caracteres.';
  return null;
}
