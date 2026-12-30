/**
 * Scouting de la ficha — cliente tipado del BFF (docs/specs/scouting-ficha-compartida.md).
 * Privado (sesión): el acudiente comparte, el entrenador redacta el perfil, la administración el contacto.
 * Público (sin sesión): quien recibe el enlace se identifica y ve la hoja.
 */
import { bffClient, BFF_URL, BFFError } from '@/lib/api/bffClient';

export type SujetoScouting = 'child' | 'profile';
export type SeccionScouting = 'progreso' | 'posicion' | 'fisico' | 'video' | 'contacto';
export type DiasEnlace = 7 | 30 | 90;

export const SECCIONES: Array<{ key: SeccionScouting; titulo: string; ayuda: string }> = [
  { key: 'progreso', titulo: 'Progreso', ayuda: 'Valoración del cuerpo técnico, atributos y media.' },
  { key: 'posicion', titulo: 'Posición', ayuda: 'Posición, lado hábil y lo que aporta al equipo.' },
  { key: 'fisico', titulo: 'Pruebas físicas', ayuda: 'Estatura, peso y resultados de las pruebas.' },
  { key: 'video', titulo: 'Video', ayuda: 'Solo los clips que el club ya subió.' },
  { key: 'contacto', titulo: 'Contacto del club', ayuda: 'Para contactar al deportista hay que pasar por el club.' },
];

/** Límites del CHECK en la migración 20261230171043. */
export const LIMITES_PERFIL = {
  posicion_secundaria: 40, aporta: 600, mirar: 600, disponibilidad: 200, situacion: 300,
} as const;
export const LIMITES_CONTACTO = { nombre: 80, cargo: 60, correo: 120, telefono: 30 } as const;

export interface PerfilScouting {
  posicion_secundaria: string | null;
  aporta: string | null;
  mirar: string | null;
  disponibilidad: string | null;
  situacion: string | null;
}

export interface ContactoScouting {
  nombre: string;
  cargo: string | null;
  correo: string | null;
  telefono: string | null;
}

export interface EnlaceScouting {
  id: string;
  etiqueta: string | null;
  secciones: SeccionScouting[];
  created_at: string;
  expira_en: string;
  revocado_en: string | null;
  aperturas: number;
  ultima_apertura: string | null;
}

export interface EstadoScouting {
  habilitado: boolean;
  puede: boolean;
  motivo: string | null;
  evaluacion_id: string | null;
  edad_minima: number | null;
  perfil: PerfilScouting | null;
  contacto: ContactoScouting | null;
  enlaces: EnlaceScouting[];
}

export type BandaSnapshot = 'Inicial' | 'En proceso' | 'Logrado' | 'Destacado';

/** Foto congelada de la ficha (espejo de `SnapshotScouting` en bff/src/services/scouting.service.ts), tolerante: todo opcional. */
export interface SnapshotScouting {
  version?: number;
  generado_en?: string;
  secciones?: SeccionScouting[];
  club?: { nombre?: string; logo_url?: string | null; color_primario?: string; color_secundario?: string } | null;
  deportista?: {
    nombre?: string; edad?: number | null; categoria?: string | null; deporte?: string | null;
    nacimiento?: { mes: number; anio: number } | null;
  };
  periodo?: { nombre: string; inicio?: string; fin?: string } | null;
  temporada?: number;
  firmada_en?: string | null;
  firmas?: Array<{ nombre: string; cargo: string; firmado_en: string }>;
  progreso?: {
    atributos?: Array<{ attr_key?: string; nombre: string; peso?: number; puntaje: number | null; banda: string | null }>;
    media?: { valor: number; banda: string } | null;
    media_oculta?: boolean;
    serie?: Array<{ nombre: string; media: number | null }>;
  } | null;
  posicion?: {
    posicion?: { key?: string; sigla: string; nombre: string } | null;
    lado_habil?: string | null;
    estadisticas?: Array<{ key?: string; nombre: string; valor: number | null; unidad: string | null }>;
    perfil?: PerfilScouting | null;
  } | null;
  fisico?: {
    medidas?: { estatura_cm: number | null; peso_kg: number | null };
    pruebas?: Array<{ metric_key?: string; nombre: string; unidad: string | null; valor: number; fecha?: string; nivel: string | null }>;
  } | null;
  video?: Array<{ titulo: string; duracion: string }> | null;
  contacto?: Partial<ContactoScouting> | null;
}

export interface AperturaScouting {
  accion: 'abrio' | 'pdf' | 'video';
  visitante_nombre: string | null;
  visitante_organizacion: string | null;
  created_at: string;
}

/** Lo que devuelve la vista previa: la foto y las huellas que luego se envían al crear el enlace (consentimiento demostrable). */
export interface VistaPreviaScouting {
  snapshot: SnapshotScouting;
  snapshot_sha256: string;
  texto_sha256: string;
  policy_version: string;
}

export interface DatosCrearEnlace {
  secciones: SeccionScouting[];
  dias: DiasEnlace;
  etiqueta?: string;
  acepto: true;
  texto_sha256: string;
  snapshot_sha256: string;
}

export interface EnlaceCreado { id: string; url: string; token: string; expira_en: string }

export interface EntradaPublica {
  snapshot: SnapshotScouting;
  club: { nombre: string; logo_url: string | null };
  expira_en: string;
  pdf_url: string;
}

export const rutaEstado = (t: SujetoScouting, id: string) => `/api/v1/scouting/${t}/${id}/estado`;
export const rutaVistaPrevia = (t: SujetoScouting, id: string) => `/api/v1/scouting/${t}/${id}/vista-previa`;
export const rutaEnlaces = (t: SujetoScouting, id: string) => `/api/v1/scouting/${t}/${id}/enlaces`;
export const rutaPerfil = (t: SujetoScouting, id: string) => `/api/v1/scouting/${t}/${id}/perfil`;
export const rutaEnlace = (id: string) => `/api/v1/scouting/enlaces/${id}`;
export const rutaAperturas = (id: string) => `/api/v1/scouting/enlaces/${id}/aperturas`;
export const rutaContacto = (schoolId: string) => `/api/v1/scouting/contacto?school_id=${encodeURIComponent(schoolId)}`;
const base = (token: string) => `/api/v1/public/scouting/${encodeURIComponent(token)}`;

export const scoutingApi = {
  estado: (t: SujetoScouting, id: string) => bffClient.get<EstadoScouting>(rutaEstado(t, id)),
  vistaPrevia: (t: SujetoScouting, id: string, secciones: SeccionScouting[]) =>
    bffClient.post<VistaPreviaScouting>(rutaVistaPrevia(t, id), { secciones }),
  crearEnlace: (t: SujetoScouting, id: string, datos: DatosCrearEnlace) =>
    bffClient.post<EnlaceCreado>(rutaEnlaces(t, id), datos),
  revocar: (enlaceId: string) => bffClient.delete<{ ok: true }>(rutaEnlace(enlaceId)),
  aperturas: (enlaceId: string) => bffClient.get<{ aperturas: AperturaScouting[] }>(rutaAperturas(enlaceId)),
  guardarPerfil: (t: SujetoScouting, id: string, p: PerfilScouting) => bffClient.put<{ ok: true }>(rutaPerfil(t, id), p),
  contacto: (schoolId: string) => bffClient.get<{ contacto: ContactoScouting | null }>(rutaContacto(schoolId)),
  guardarContacto: (schoolId: string, c: ContactoScouting) => bffClient.put<{ ok: true }>(rutaContacto(schoolId), c),
};

export const scoutingPublicoApi = {
  entrar: (token: string, d: { nombre: string; organizacion: string; email?: string }) =>
    bffClient.post<EntradaPublica>(`${base(token)}/entrar`, { ...d, acepto: true }, undefined, 'public'),
};

/**
 * URL absoluta del PDF. El BFF ya devuelve `pdf_url` con `?nombre=` (el mismo con el que registró la apertura);
 * si no lo trae, se agrega. Puede venir relativa si el BFF no tiene su URL pública configurada.
 */
export function urlPdfPublico(pdfUrl: string, nombre: string): string {
  const abs = /^https?:\/\//i.test(pdfUrl) ? pdfUrl : `${BFF_URL}${pdfUrl.startsWith('/') ? '' : '/'}${pdfUrl}`;
  if (/[?&]nombre=/.test(abs)) return abs;
  return `${abs}${abs.includes('?') ? '&' : '?'}nombre=${encodeURIComponent(nombre)}`;
}

/** El BFF avisa que el módulo está caído: la ficha sigue, sin scouting. */
export function esNoDisponible(e: unknown): boolean {
  return e instanceof BFFError && e.status === 503;
}

const MOTIVOS: Record<string, string> = {
  no_habilitado: 'Compartir con ojeadores no está disponible para esta escuela.',
  edad_minima: 'Todavía no tiene la edad mínima que el club definió para compartir la ficha.',
  sin_evaluacion_firmada: 'Todavía no hay una evaluación firmada por el cuerpo técnico. Cuando la haya, podrás compartirla.',
  no_es_titular: 'Solo el acudiente del deportista (o él mismo, si es mayor de edad) puede compartir la ficha.',
  menor_con_cuenta_propia: 'Por ser menor de edad, la ficha la comparte su acudiente desde su propia cuenta.',
  fuera_de_la_escuela: 'Este deportista ya no pertenece a la escuela, así que no se puede compartir su ficha.',
};

/** Frase en español claro para el motivo por el que no se puede compartir. */
export function textoMotivo(m: string | null | undefined): string {
  if (!m) return 'Ahora mismo no se puede compartir la ficha.';
  return MOTIVOS[m] ?? 'Ahora mismo no se puede compartir la ficha.';
}

export type EstadoEnlace = 'vigente' | 'vencido' | 'revocado';

export function estadoEnlace(e: Pick<EnlaceScouting, 'expira_en' | 'revocado_en'>, ahora: Date = new Date()): EstadoEnlace {
  if (e.revocado_en) return 'revocado';
  return new Date(e.expira_en).getTime() <= ahora.getTime() ? 'vencido' : 'vigente';
}

export function esVistaDesactualizada(e: unknown): boolean {
  return e instanceof BFFError && e.status === 409 && (e.body as { error?: string } | undefined)?.error === 'vista_previa_desactualizada';
}

/** Frase para el usuario según lo que contestó el BFF al crear el enlace. */
export function mensajeCrear(e: unknown): string {
  if (e instanceof BFFError) {
    const codigo = (e.body as { error?: string } | undefined)?.error;
    if (codigo === 'vista_previa_desactualizada') return TEXTO_VISTA_DESACTUALIZADA;
    if (e.status === 429 || codigo === 'demasiados_enlaces') return 'Ya tienes varios enlaces vigentes. Revoca alguno antes de crear otro.';
    if ((e.status === 409 || e.status === 403) && codigo) return textoMotivo(codigo);
    if (e.status === 403) return textoMotivo('no_es_titular');
    if (e.status === 503 && codigo === 'scouting_no_disponible') return textoMotivo('no_habilitado');
  }
  return 'No se pudo crear el enlace. Inténtalo de nuevo en un rato.';
}

export const TEXTO_VISTA_DESACTUALIZADA = 'La ficha cambió mientras la revisabas, revisa de nuevo.';

export const TEXTO_ENLACE_PUBLICO_NO_DISPONIBLE = 'Este enlace no existe o ya no está disponible.';
