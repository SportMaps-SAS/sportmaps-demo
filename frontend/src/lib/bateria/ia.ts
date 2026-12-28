/**
 * Batería de pruebas · F6 — archivos e IA (spec docs/specs/bateria-de-pruebas.md §9b).
 *
 * Cliente tipado del BFF `/api/v1/bateria/ia` (bff/src/routes/bateria-ia.routes.ts):
 *   POST /documentos            multipart: files[], school_id, tipo, bateria_id?, jornada_id?
 *   POST /configurar            { school_id, documento_ids } → propuesta de batería (o usar_parser)
 *   POST /leer-planilla         { jornada_id, documento_id } → filas leídas (o usar_parser)
 *   POST /analizar              { jornada_id, team_id? } → análisis del grupo
 *   POST /analizar-deportista   { resultado_id } → borrador de observación
 *
 * Regla de la casa: la IA solo PROPONE. Nada de aquí escribe en la base; lo que se
 * confirma en pantalla se guarda con las RPCs de siempre (guardarPropuesta, abajo).
 *
 * El cupo es el de la pizarra (D14): 402 { error, needs_more, request_more_message } →
 * «Quiero más» abre el WhatsApp comercial; 429 = rate limit por usuario.
 *
 * Además: conversión de las filas leídas de una planilla/foto al formato de lectura del
 * importador del Excel (LecturaExcel), para reutilizar su emparejamiento y confirmación.
 */
import { supabase } from '@/integrations/supabase/client';
import { BFF_URL, BFFError, bffClient } from '@/lib/api/bffClient';
import { salesWhatsappLink } from '@/lib/salesContact';
import type { AiBalance } from '@/lib/school/tacticalAi';
import { cruce, normalizarNombre, type FilaExcel, type LecturaExcel, type ProblemaCelda } from './importarExcel';
import type {
  Baremo, Bateria, CampoPrueba, GrupoPrueba, Prueba, ReglasPrueba, Sexo, TipoCalculo, Valores,
} from './types';

export const RUTA_IA = '/api/v1/bateria/ia';

// ================================================================ archivos

export type TipoDocumento = 'manual' | 'baremo' | 'planilla' | 'foto' | 'otro';

export const MAX_ARCHIVOS = 5;
/** 20 MB por archivo (spec §9b.1: «hasta 5 archivos y 20 MB»). */
export const MAX_BYTES_ARCHIVO = 20 * 1024 * 1024;

const MIMES_OK = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
]);
const EXTENSIONES_OK = ['pdf', 'xlsx', 'docx', 'jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'];

/** Para el `accept` del input. */
export const ACCEPT_DOCUMENTOS = [...EXTENSIONES_OK.map((e) => `.${e}`), ...MIMES_OK].join(',');
export const ACCEPT_PLANILLA = '.xlsx,.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,image/*,application/pdf';

const extension = (nombre: string) => (nombre.split('.').pop() ?? '').toLowerCase();

/** ¿Se acepta este archivo? Por mime o, si el teléfono no manda mime, por extensión. */
export function esArchivoPermitido(f: Pick<File, 'name' | 'type'>): boolean {
  if (f.type && MIMES_OK.has(f.type)) return true;
  return EXTENSIONES_OK.includes(extension(f.name));
}

export function esImagen(f: Pick<File, 'name' | 'type'>): boolean {
  return f.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'].includes(extension(f.name));
}

/** Tipo sugerido según el archivo (la persona lo puede cambiar). */
export function tipoSugerido(f: Pick<File, 'name' | 'type'>): TipoDocumento {
  if (esImagen(f)) return 'foto';
  const ext = extension(f.name);
  if (ext === 'xlsx') return /baremo/i.test(f.name) ? 'baremo' : 'planilla';
  if (/baremo/i.test(f.name)) return 'baremo';
  return 'manual';
}

/**
 * Valida la selección antes de subir. Devuelve los archivos aceptados y los motivos de
 * los rechazados, en español para la pantalla.
 */
export function validarArchivos(
  nuevos: Array<Pick<File, 'name' | 'type' | 'size'>>,
  yaElegidos = 0,
): { aceptados: number[]; rechazos: string[] } {
  const aceptados: number[] = [];
  const rechazos: string[] = [];
  nuevos.forEach((f, i) => {
    if (!esArchivoPermitido(f)) {
      rechazos.push(`«${f.name}»: solo PDF, Excel (.xlsx), Word (.docx) o fotos.`);
    } else if (f.size > MAX_BYTES_ARCHIVO) {
      rechazos.push(`«${f.name}» pesa más de 20 MB.`);
    } else if (f.size === 0) {
      rechazos.push(`«${f.name}» está vacío.`);
    } else if (yaElegidos + aceptados.length >= MAX_ARCHIVOS) {
      rechazos.push(`«${f.name}»: máximo ${MAX_ARCHIVOS} archivos por vez.`);
    } else {
      aceptados.push(i);
    }
  });
  return { aceptados, rechazos };
}

export function tamanoLegible(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

// ================================================================ resultados de las llamadas

export type ResultadoIa<T> =
  | { kind: 'ok'; data: T }
  /** 402: se acabó el cupo de IA del mes (el de la pizarra). */
  | { kind: 'needs_more'; message: string; requestMoreMessage: string | null; balance: AiBalance | null }
  /** 429: vas muy rápido. */
  | { kind: 'rate_limit'; message: string; retryAfterSeconds: number | null }
  | { kind: 'error'; message: string };

/** Convierte cualquier error de una llamada al BFF en un resultado para la pantalla. */
export function resultadoDeError(err: unknown): Exclude<ResultadoIa<never>, { kind: 'ok' }> {
  if (err instanceof BFFError) {
    const body = (err.body ?? {}) as {
      error?: string; detalle?: string; needs_more?: boolean; limited_by?: AiBalance['limited_by'];
      request_more_message?: string; balance?: AiBalance;
    };
    if (err.status === 402) {
      return {
        kind: 'needs_more',
        message: body.error || 'Usaste tu IA de este mes.',
        requestMoreMessage: body.request_more_message ?? null,
        balance: body.balance ? { ...body.balance, limited_by: body.balance.limited_by ?? body.limited_by ?? null } : null,
      };
    }
    if (err.status === 429) {
      return {
        kind: 'rate_limit',
        message: body.error || 'Vas muy rápido: espera un minuto e inténtalo de nuevo.',
        retryAfterSeconds: err.retryAfterSeconds ?? null,
      };
    }
    if (err.status === 413) return { kind: 'error', message: 'Los archivos pesan demasiado. Máximo 20 MB por archivo.' };
    if (err.status === 401) return { kind: 'error', message: 'Tu sesión venció. Vuelve a iniciar sesión.' };
    if (err.status === 403) return { kind: 'error', message: body.error || 'No tienes permiso para hacer esto en esta escuela.' };
    if (err.status === 422) return { kind: 'error', message: body.error || 'Los datos no alcanzan para esto todavía.' };
    if (err.status === 504) return { kind: 'error', message: 'La IA tardó demasiado en responder. Inténtalo de nuevo en un rato.' };
    if (err.status === 502) return { kind: 'error', message: body.error || 'La IA respondió algo que no pudimos usar. Inténtalo de nuevo.' };
    if (err.status >= 500) return { kind: 'error', message: 'La IA no está disponible en este momento. Inténtalo en unos minutos.' };
    return { kind: 'error', message: body.error || err.message || 'No se pudo completar. Inténtalo de nuevo.' };
  }
  return { kind: 'error', message: 'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.' };
}

async function llamar<T>(ruta: string, body: unknown): Promise<ResultadoIa<T>> {
  try {
    const data = await bffClient.post<T>(`${RUTA_IA}${ruta}`, body);
    return { kind: 'ok', data };
  } catch (err) {
    return resultadoDeError(err);
  }
}

// ================================================================ POST /documentos

export interface DocumentoSubido {
  id: string;
  nombre: string;
  tipo: TipoDocumento;
  mime?: string;
  bytes?: number;
  borrar_despues?: string | null;
  /** Plantilla conocida: se lee sin IA. */
  usar_parser?: boolean;
}

export interface SubirDocumentosArgs {
  schoolId: string;
  archivos: Array<{ file: File; tipo: TipoDocumento }>;
  bateriaId?: string | null;
  jornadaId?: string | null;
  /** 0–100 mientras sube. */
  onProgreso?: (pct: number) => void;
}

/** Arma el multipart (aparte para poder probarlo). */
export function armarFormData(a: Omit<SubirDocumentosArgs, 'onProgreso'>): FormData {
  const fd = new FormData();
  fd.append('school_id', a.schoolId);
  // `tipo` repetido, uno por archivo y en el mismo orden que `files`.
  for (const x of a.archivos) {
    fd.append('files', x.file, x.file.name);
    fd.append('tipo', x.tipo);
  }
  if (a.bateriaId) fd.append('bateria_id', a.bateriaId);
  if (a.jornadaId) fd.append('jornada_id', a.jornadaId);
  return fd;
}

/**
 * Sube los archivos con XMLHttpRequest (fetch no da progreso de subida). Mismas
 * cabeceras que bffClient: JWT de Supabase y x-school-id.
 */
export async function subirDocumentos(a: SubirDocumentosArgs): Promise<ResultadoIa<{ documentos: DocumentoSubido[] }>> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new BFFError(401, 'No hay sesión activa. Por favor inicia sesión.');
    const fd = armarFormData(a);
    const data = await new Promise<{ documentos: DocumentoSubido[] }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${BFF_URL}${RUTA_IA}/documentos`);
      xhr.setRequestHeader('Authorization', `Bearer ${session.access_token}`);
      xhr.setRequestHeader('x-school-id', bffClient.getSchoolId() ?? a.schoolId);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && a.onProgreso) a.onProgreso(Math.min(100, Math.round((e.loaded / e.total) * 100)));
      };
      xhr.onerror = () => reject(new TypeError('Failed to fetch'));
      xhr.onload = () => {
        let body: unknown;
        try { body = JSON.parse(xhr.responseText); } catch { body = null; }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({ documentos: ((body as { documentos?: DocumentoSubido[] } | null)?.documentos ?? []) });
          return;
        }
        const retry = Number(xhr.getResponseHeader('Retry-After'));
        const msg = (body as { error?: string } | null)?.error ?? `Error ${xhr.status}`;
        reject(new BFFError(xhr.status, msg, body, Number.isFinite(retry) && retry > 0 ? retry : undefined));
      };
      xhr.send(fd);
    });
    a.onProgreso?.(100);
    return { kind: 'ok', data };
  } catch (err) {
    return resultadoDeError(err);
  }
}

// ================================================================ POST /configurar

export type MarcaIa = 'leido' | 'propuesto' | 'dudoso';

export interface PruebaPropuesta {
  clave: string;
  nombre: string;
  grupo: GrupoPrueba;
  /** Puede venir un tipo que no existe: normalizarPropuesta lo baja a «medida». */
  calculo: TipoCalculo | string;
  campos: CampoPrueba[];
  reglas?: ReglasPrueba;
  total?: number | null;
  unidad: Prueba['unidad'] | string;
  aplica_a?: string[] | null;
  por_posicion?: Record<string, string>;
  instructivo?: string | null;
  montaje_url?: string | null;
  orden?: number;
  activo?: boolean;
}

/** El p_payload de bateria_guardar_definicion. */
export interface DefinicionPropuesta {
  id?: string;
  nombre: string;
  sport_key: string;
  estado?: 'borrador' | 'activa' | 'archivada';
  corte_alto?: number;
  corte_bajo?: number;
  formula_fisico?: 'con_nivel' | 'fija';
  visible_familia?: boolean;
  pruebas: PruebaPropuesta[];
}

/** Una fila de bateria_cargar_baremo. */
export interface FilaBaremo {
  prueba_clave: string;
  sexo: Sexo | string;
  edad_min: number;
  edad_max: number;
  medio_min: number;
  medio_max: number;
  fuente: string;
  ajustado_por_sportmaps?: boolean;
  nota?: string | null;
}

/** Una fila de bateria_cargar_categorias. */
export interface FilaCategoria {
  nombre: string;
  anio_desde: number | null;
  anio_hasta: number | null;
  fuente?: string | null;
}

export interface CategoriasTemporada { temporada: number; filas: FilaCategoria[] }

export interface DudaIa { texto: string; fuente_en_documento?: string | null }

export interface PropuestaBateria {
  definicion: DefinicionPropuesta;
  baremo: FilaBaremo[];
  /** En la pantalla es una lista (el BFF manda UNA temporada o null: normalizarPropuesta la envuelve). */
  categorias: CategoriasTemporada[];
  /**
   * Marcas del BFF por clave de prueba: 'pruebas.<clave>', 'pruebas.<clave>.calculo' | '.total' |
   * '.campos' | '.grupo', 'baremo.<clave>', 'categorias', 'cortes'. Lo que no aparece = 'propuesto'.
   */
  marcas: Record<string, MarcaIa>;
  dudas: DudaIa[];
}

/** La propuesta tal como llega del BFF. */
export interface PropuestaBff extends Omit<PropuestaBateria, 'categorias'> {
  categorias: CategoriasTemporada | CategoriasTemporada[] | null;
}

export interface RespuestaConfigurar {
  usar_parser: boolean;
  /** Con usar_parser: el documento que se lee sin IA. */
  documento_id?: string;
  mensaje?: string;
  propuesta?: PropuestaBff;
  balance?: AiBalance | null;
}

export function configurarDesdeDocumentos(schoolId: string, documentoIds: string[]): Promise<ResultadoIa<RespuestaConfigurar>> {
  return llamar('/configurar', { school_id: schoolId, documento_ids: documentoIds });
}

// ================================================================ POST /leer-planilla

export interface FilaLeidaIa {
  nombre_leido: string;
  /** 0–1. */
  confianza: number | string | null;
  prueba_clave: string;
  valores: Record<string, number | string | null>;
  /** Campos (claves de `valores`) que la IA leyó con letra dudosa: se resaltan. */
  campos_dudosos?: string[];
  baja_confianza?: boolean;
}

export interface RespuestaLeerPlanilla { usar_parser?: boolean; filas?: FilaLeidaIa[]; descartadas?: number; balance?: AiBalance | null }

export function leerPlanilla(jornadaId: string, documentoId: string): Promise<ResultadoIa<RespuestaLeerPlanilla>> {
  return llamar('/leer-planilla', { jornada_id: jornadaId, documento_id: documentoId });
}

// ================================================================ POST /analizar y /analizar-deportista

export interface PuntoAnalisis { texto: string; pruebas: string[] }
export interface CambioDeportista {
  /** Id anónimo (d1, d2…) que el BFF traduce en `ids`. */
  id: string;
  detalle: string;
  /** Lo pone humanizarAnalisis: el nombre del deportista o «Deportista N». */
  nombre?: string;
}
export interface PropuestaTrabajo { titulo: string; detalle: string; pruebas: string[] }

export interface AnalisisGrupo {
  resumen: string;
  fortalezas: PuntoAnalisis[];
  debilidades: PuntoAnalisis[];
  progreso: { mejoraron: CambioDeportista[]; retrocedieron: CambioDeportista[] };
  propuestas: PropuestaTrabajo[];
}

/** d1 → a quién corresponde (a la IA nunca le llegan nombres). */
export interface IdAnonimo { resultado_id: string; subject_type: string; subject_id: string }

export interface RespuestaAnalizar {
  jornada_id: string;
  team_id: string | null;
  analisis: AnalisisGrupo;
  ids: Record<string, IdAnonimo>;
  cached?: boolean;
  balance?: AiBalance | null;
  modelo?: string;
}

export interface BorradorDeportista { observacion: string; fortalezas: string[]; a_mejorar: string[] }

export interface RespuestaAnalizarDeportista {
  resultado_id: string;
  borrador: BorradorDeportista;
  cached?: boolean;
  balance?: AiBalance | null;
  modelo?: string;
}

const texto = (x: unknown): string => (typeof x === 'string' ? x.trim() : '');
const listaTextos = (x: unknown): string[] => (Array.isArray(x) ? x : []).map(texto).filter(Boolean);
const lista = <T>(x: unknown, f: (o: Record<string, unknown>) => T | null): T[] =>
  (Array.isArray(x) ? x : []).filter((o) => o && typeof o === 'object').map((o) => f(o as Record<string, unknown>)).filter((o): o is T => o !== null);

/** Defensa en el cliente: el BFF ya validó con su esquema, pero nada roto llega a la pantalla. */
export function normalizarAnalisis(raw: unknown): AnalisisGrupo {
  const r = (raw ?? {}) as Record<string, unknown>;
  const punto = (o: Record<string, unknown>): PuntoAnalisis | null =>
    (texto(o.texto) ? { texto: texto(o.texto), pruebas: listaTextos(o.pruebas) } : null);
  const cambio = (o: Record<string, unknown>): CambioDeportista | null =>
    (texto(o.id) ? { id: texto(o.id), detalle: texto(o.detalle) } : null);
  const prog = (r.progreso ?? {}) as Record<string, unknown>;
  return {
    resumen: texto(r.resumen),
    fortalezas: lista(r.fortalezas, punto),
    debilidades: lista(r.debilidades, punto),
    progreso: { mejoraron: lista(prog.mejoraron, cambio), retrocedieron: lista(prog.retrocedieron, cambio) },
    propuestas: lista(r.propuestas, (o) => (texto(o.titulo) || texto(o.detalle)
      ? { titulo: texto(o.titulo), detalle: texto(o.detalle), pruebas: listaTextos(o.pruebas) } : null)),
  };
}

/**
 * Cambia los ids anónimos (d1, d2…) por el nombre del deportista: `ids` dice a qué
 * subject_id corresponde cada uno y `nombres` (subject_id → nombre) lo pone quien
 * monta el componente. Sin nombre: «Deportista 1».
 */
export function humanizarAnalisis(
  a: AnalisisGrupo, ids: Record<string, IdAnonimo> | undefined, nombres: Record<string, string> | undefined,
): AnalisisGrupo {
  const nombreDe = (id: string): string => {
    const n = Number(id.replace(/^d/i, ''));
    const real = ids?.[id.toLowerCase()]?.subject_id;
    return (real && nombres?.[real]?.trim()) || `Deportista ${Number.isFinite(n) ? n : id}`;
  };
  const h = (t: string) => t.replace(/\bd(\d{1,3})\b/gi, (_m, n: string) => nombreDe(`d${Number(n)}`));
  const cambio = (c: CambioDeportista): CambioDeportista => ({ ...c, nombre: nombreDe(c.id), detalle: h(c.detalle) });
  return {
    resumen: h(a.resumen),
    fortalezas: a.fortalezas.map((x) => ({ ...x, texto: h(x.texto) })),
    debilidades: a.debilidades.map((x) => ({ ...x, texto: h(x.texto) })),
    progreso: { mejoraron: a.progreso.mejoraron.map(cambio), retrocedieron: a.progreso.retrocedieron.map(cambio) },
    propuestas: a.propuestas.map((x) => ({ ...x, titulo: h(x.titulo), detalle: h(x.detalle) })),
  };
}

export async function analizarJornada(jornadaId: string, teamId?: string | null): Promise<ResultadoIa<RespuestaAnalizar>> {
  const r = await llamar<RespuestaAnalizar>('/analizar', { jornada_id: jornadaId, ...(teamId ? { team_id: teamId } : {}) });
  return r.kind === 'ok'
    ? { kind: 'ok', data: { ...r.data, analisis: normalizarAnalisis(r.data?.analisis), ids: r.data?.ids ?? {} } }
    : r;
}

/** Máximo de la observación general en la base (bateria_guardar_observacion). */
export const MAX_OBSERVACION = 2000;
/** Máximo del borrador que devuelve el BFF. */
export const MAX_BORRADOR = 1000;

export async function analizarDeportista(resultadoId: string): Promise<ResultadoIa<RespuestaAnalizarDeportista>> {
  const r = await llamar<RespuestaAnalizarDeportista>('/analizar-deportista', { resultado_id: resultadoId });
  if (r.kind !== 'ok') return r;
  const b = (r.data?.borrador ?? {}) as Partial<Record<keyof BorradorDeportista, unknown>>;
  const observacion = texto(b.observacion).slice(0, MAX_BORRADOR);
  if (!observacion) return { kind: 'error', message: 'La IA no devolvió un borrador. Inténtalo de nuevo.' };
  return {
    kind: 'ok',
    data: { ...r.data, borrador: { observacion, fortalezas: listaTextos(b.fortalezas), a_mejorar: listaTextos(b.a_mejorar) } },
  };
}

// ================================================================ cupo («Te queda X %»)

/** El cupo es el de la pizarra (D14). null si no se pudo leer: la barra no se muestra. */
export async function obtenerCupoIa(): Promise<AiBalance | null> {
  try {
    return await bffClient.get<AiBalance>('/api/v1/school/tactical/ai-balance');
  } catch {
    return null;
  }
}

export function textoCupo(b: AiBalance | null | undefined): string | null {
  if (!b || typeof b.remaining_pct !== 'number') return null;
  if (b.exhausted) return 'Usaste tu IA de este mes';
  return `Te queda el ${Math.max(0, Math.round(b.remaining_pct))} % de tu IA este mes`;
}

/** wa.me del comercial con el mensaje del BFF o uno propio (sin datos de deportistas). */
export function enlaceQuieroMas(requestMoreMessage?: string | null, b?: AiBalance | null): string {
  const consumo = b ? ` Este mes llevo el ${Math.round(b.pct)} % de mi IA.` : '';
  return salesWhatsappLink(
    requestMoreMessage || b?.request_more_message
      || `Hola, uso la batería de pruebas de SportMaps y se me acabó la IA del mes.${consumo} Quiero una recarga.`,
  );
}

// ================================================================ revisión de la propuesta

export const TIPOS_CALCULO: TipoCalculo[] = ['aciertos', 'calidad_ponderada', 'repeticiones', 'mejor_intento', 'medida', 'diferencia'];
export const UNIDADES: Prueba['unidad'][] = ['%', 'rep', 'cm', 's', 'kg', 'm'];
const GRUPOS: GrupoPrueba[] = ['tecnica', 'fisica', 'medida'];

export const ETIQUETA_GRUPO: Record<GrupoPrueba, string> = { tecnica: 'Técnica', fisica: 'Física', medida: 'Medida' };

export const NOMBRE_CALCULO: Record<TipoCalculo, string> = {
  aciertos: 'Aciertos',
  calidad_ponderada: 'Calidad ponderada',
  repeticiones: 'Repeticiones',
  mejor_intento: 'Mejor intento',
  medida: 'Medida',
  diferencia: 'Diferencia (salto)',
};

/** El tipo de cálculo explicado en palabras, con los datos de ESA prueba. */
export function explicarCalculo(p: Pick<PruebaPropuesta, 'calculo' | 'total' | 'campos' | 'unidad' | 'reglas'>): string {
  const total = p.total ? `${p.total}` : 'el total de';
  const n = p.campos?.length ?? 0;
  switch (p.calculo) {
    case 'aciertos':
      return `Se cuentan los aciertos en ${n === 1 ? 'un campo' : `${n} campos`} y se dividen entre ${total} intentos: da el % bien.`;
    case 'calidad_ponderada': {
      const pesos = (p.campos ?? []).filter((c) => c.peso !== undefined && c.peso !== 1).map((c) => `${c.etiqueta ?? c.clave} vale ${String(c.peso).replace('.', ',')}`);
      return `Cada intento vale según su calidad${pesos.length ? ` (${pesos.join(', ')})` : ''}; la suma se divide entre ${total} intentos: da el %.`;
    }
    case 'repeticiones':
      return 'Se anota cuántas repeticiones hizo. El nivel (alto, medio, bajo) sale del baremo por edad y sexo.';
    case 'mejor_intento':
      return `Se anotan ${n > 1 ? `${n} intentos` : 'los intentos'} y vale el mejor. El nivel sale del baremo.`;
    case 'medida':
      return p.reglas?.ref
        ? `Se anota la medida (${p.unidad}) y se le resta «${p.reglas.ref}». Se compara contra sí mismo, jornada a jornada.`
        : `Se anota la medida (${p.unidad}). Se compara contra sí mismo, jornada a jornada.`;
    case 'diferencia':
      return `Se anota la marca que toca y se le resta «${p.reglas?.ref ?? 'la referencia'}»: da los ${p.unidad} que saltó.`;
    default:
      return 'Prueba sin cálculo automático: se anota el número.';
  }
}

/** «definicion.pruebas.0.nombre» y «definicion.pruebas[0].nombre» son la misma ruta. */
export function normalizarRuta(ruta: string): string {
  return ruta.replace(/\[(\d+)\]/g, '.$1').replace(/^\./, '');
}

/**
 * Marca de un valor. Busca la ruta exacta y, si no está, la de su padre: la del BFF va por
 * clave de prueba, así que «pruebas.saque.campos.0.max» hereda de «pruebas.saque.campos» y
 * luego de «pruebas.saque»; «baremo.salto.2.medio_min» de «baremo.salto»; «cortes.alto» de
 * «cortes». Sin marca = «propuesto por la IA».
 */
export function marcaDe(marcas: Record<string, MarcaIa>, ruta: string): MarcaIa {
  const norm: Record<string, MarcaIa> = {};
  for (const [k, v] of Object.entries(marcas ?? {})) norm[normalizarRuta(k)] = v;
  let r = normalizarRuta(ruta);
  for (;;) {
    if (norm[r]) return norm[r];
    const i = r.lastIndexOf('.');
    if (i < 0) return 'propuesto';
    r = r.slice(0, i);
  }
}

/**
 * Ruta de un dato de la pantalla («definicion.pruebas[0].total», «baremo[3].medio_min») →
 * ruta de su marca en el vocabulario del BFF («pruebas.saque.total», «baremo.salto.3.medio_min»,
 * «cortes.alto», «categorias.0.1.nombre»). marcaDe sube por los padres desde ahí.
 */
export function rutaDeMarca(p: Pick<PropuestaBateria, 'definicion' | 'baremo'>, rutaDatos: string): string {
  const r = normalizarRuta(rutaDatos);
  let m = /^definicion\.pruebas\.(\d+)(.*)$/.exec(r);
  if (m) return `pruebas.${p.definicion.pruebas[Number(m[1])]?.clave ?? m[1]}${m[2]}`;
  m = /^definicion\.corte_(alto|bajo)$/.exec(r);
  if (m) return `cortes.${m[1]}`;
  m = /^baremo\.(\d+)(.*)$/.exec(r);
  if (m) return `baremo.${p.baremo[Number(m[1])]?.prueba_clave ?? '?'}.${m[1]}${m[2]}`;
  m = /^categorias\.(\d+)\.filas\.(\d+)(.*)$/.exec(r);
  if (m) return `categorias.${m[1]}.${m[2]}${m[3]}`;
  return r;
}

/** Copia de `obj` con `valor` en `ruta` («definicion.pruebas[0].total»). No muta el original. */
export function conValor<T>(obj: T, ruta: string, valor: unknown): T {
  const partes = normalizarRuta(ruta).split('.');
  const raiz = structuredClone(obj) as unknown as Record<string, unknown>;
  let nodo: Record<string, unknown> = raiz;
  for (let i = 0; i < partes.length - 1; i++) {
    const sig = nodo[partes[i]];
    if (sig === null || typeof sig !== 'object') throw new Error(`ruta_invalida: ${ruta}`);
    nodo = sig as Record<string, unknown>;
  }
  nodo[partes[partes.length - 1]] = valor;
  return raiz as unknown as T;
}

export const ETIQUETA_MARCA: Record<MarcaIa, string> = {
  leido: 'Leído del documento',
  propuesto: 'Propuesto por la IA',
  dudoso: 'Dudoso',
};

const num = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v.replace(',', '.')))) return Number(v.replace(',', '.'));
  return null;
};

const claveSegura = (s: string, i: number) =>
  normalizarNombre(s).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || `prueba_${i + 1}`;

/**
 * Deja la propuesta lista para editar y guardar: tipos de cálculo válidos (uno que no
 * existe se baja a «medida» y queda DUDOSO, spec §9b.1 punto 4), claves únicas,
 * números de verdad y orden. No inventa valores.
 */
export function normalizarPropuesta(p: PropuestaBff | PropuestaBateria): PropuestaBateria {
  const invalidas: string[] = [];
  const vistas = new Set<string>();
  const pruebas = (p.definicion?.pruebas ?? []).map((x, i): PruebaPropuesta => {
    let clave = claveSegura(x.clave || x.nombre || '', i);
    while (vistas.has(clave)) clave = `${clave}_${i + 1}`;
    vistas.add(clave);
    const calculoOk = TIPOS_CALCULO.includes(x.calculo as TipoCalculo);
    if (!calculoOk) invalidas.push(clave);
    const unidad = UNIDADES.includes(x.unidad as Prueba['unidad']) ? x.unidad : (x.calculo === 'aciertos' || x.calculo === 'calidad_ponderada' ? '%' : 'rep');
    return {
      ...x,
      clave,
      nombre: (x.nombre ?? '').trim() || clave,
      grupo: GRUPOS.includes(x.grupo) ? x.grupo : 'fisica',
      calculo: calculoOk ? x.calculo : 'medida',
      campos: (x.campos ?? []).map((c, j) => ({
        ...c,
        clave: claveSegura(c.clave || c.etiqueta || `campo_${j + 1}`, j),
        ...(num(c.max) !== null ? { max: num(c.max) as number } : {}),
        ...(num(c.min) !== null ? { min: num(c.min) as number } : {}),
        ...(num(c.peso) !== null ? { peso: num(c.peso) as number } : {}),
      })),
      reglas: x.reglas && typeof x.reglas === 'object' ? x.reglas : {},
      total: num(x.total),
      unidad,
      aplica_a: Array.isArray(x.aplica_a) && x.aplica_a.length ? x.aplica_a : null,
      orden: i + 1,
    };
  });
  // Si la clave cambió al normalizar, el baremo y las referencias apuntan a la nueva.
  const claveNueva = new Map((p.definicion?.pruebas ?? []).map((x, i) => [x.clave, pruebas[i].clave]));
  for (const x of pruebas) {
    if (x.reglas?.ref) x.reglas = { ...x.reglas, ref: claveNueva.get(x.reglas.ref) ?? x.reglas.ref };
  }
  // Marcas: 'pruebas.<clave>…' y 'baremo.<clave>' siguen a la clave normalizada.
  const marcas: Record<string, MarcaIa> = {};
  for (const [k, v] of Object.entries(p.marcas ?? {})) {
    const r = normalizarRuta(k);
    const m = /^(pruebas|baremo)\.([^.]+)(.*)$/.exec(r);
    marcas[m ? `${m[1]}.${claveNueva.get(m[2]) ?? m[2]}${m[3]}` : r] = v;
  }
  for (const c of invalidas) marcas[`pruebas.${c}.calculo`] = 'dudoso';
  const cats = Array.isArray(p.categorias) ? p.categorias : p.categorias ? [p.categorias] : [];
  return {
    definicion: { ...p.definicion, nombre: (p.definicion?.nombre ?? '').trim(), sport_key: p.definicion?.sport_key || 'voleibol', pruebas },
    baremo: (p.baremo ?? []).map((b) => ({
      ...b,
      prueba_clave: claveNueva.get(b.prueba_clave) ?? b.prueba_clave,
      edad_min: num(b.edad_min) ?? 0,
      edad_max: num(b.edad_max) ?? 0,
      medio_min: num(b.medio_min) ?? 0,
      medio_max: num(b.medio_max) ?? 0,
      fuente: b.fuente || 'Documento del club',
    })),
    categorias: cats.filter((c) => c && typeof c === 'object').map((c) => ({
      temporada: num(c.temporada) ?? new Date().getFullYear(),
      filas: (c.filas ?? []).map((f) => ({ ...f, anio_desde: num(f.anio_desde), anio_hasta: num(f.anio_hasta) })),
    })),
    marcas,
    dudas: (p.dudas ?? []).filter((d) => d && typeof d.texto === 'string' && d.texto.trim()),
  };
}

/** Problemas que la base rechazaría: se muestran antes de dejar guardar. */
export function validarPropuesta(p: PropuestaBateria): string[] {
  const out: string[] = [];
  const d = p.definicion;
  if (!d.nombre.trim()) out.push('Ponle un nombre a la batería.');
  if (!d.pruebas.length) out.push('La batería necesita al menos una prueba.');
  if (d.pruebas.length > 40) out.push('Máximo 40 pruebas por batería.');
  const claves = new Set<string>();
  d.pruebas.forEach((x) => {
    if (claves.has(x.clave)) out.push(`Dos pruebas tienen la misma clave «${x.clave}».`);
    claves.add(x.clave);
    if (!x.nombre.trim()) out.push(`Una prueba no tiene nombre (${x.clave}).`);
    if (!x.campos.length) out.push(`«${x.nombre}» no tiene ningún campo para anotar.`);
    if ((x.calculo === 'aciertos' || x.calculo === 'calidad_ponderada') && !(Number(x.total) > 0)) {
      out.push(`«${x.nombre}»: falta el total de intentos (por ejemplo 20 balones).`);
    }
    if ((x.calculo === 'diferencia') && !x.reglas?.ref) out.push(`«${x.nombre}»: falta de qué prueba se resta la marca.`);
  });
  p.baremo.forEach((b) => {
    const nombre = d.pruebas.find((x) => x.clave === b.prueba_clave)?.nombre ?? b.prueba_clave;
    if (!claves.has(b.prueba_clave)) out.push(`El baremo menciona «${b.prueba_clave}», que no está entre las pruebas.`);
    if (b.sexo !== 'M' && b.sexo !== 'F') out.push(`Baremo de «${nombre}»: el sexo debe ser M o F.`);
    if (b.edad_min > b.edad_max) out.push(`Baremo de «${nombre}»: la edad mínima es mayor que la máxima.`);
    if (b.medio_min > b.medio_max) out.push(`Baremo de «${nombre}»: el rango medio está al revés.`);
  });
  // Edades solapadas por prueba y sexo (bateria_cargar_baremo las rechaza).
  for (let i = 0; i < p.baremo.length; i++) {
    for (let j = i + 1; j < p.baremo.length; j++) {
      const a = p.baremo[i]; const b = p.baremo[j];
      if (a.prueba_clave === b.prueba_clave && a.sexo === b.sexo && a.edad_min <= b.edad_max && b.edad_min <= a.edad_max) {
        const nombre = d.pruebas.find((x) => x.clave === a.prueba_clave)?.nombre ?? a.prueba_clave;
        out.push(`Baremo de «${nombre}» (${a.sexo}): las edades ${a.edad_min}–${a.edad_max} y ${b.edad_min}–${b.edad_max} se cruzan.`);
      }
    }
  }
  p.categorias.forEach((c) => {
    if (c.filas.length > 30) out.push(`Temporada ${c.temporada}: máximo 30 categorías.`);
    c.filas.forEach((f) => { if (!f.nombre?.trim()) out.push(`Temporada ${c.temporada}: una categoría no tiene nombre.`); });
    for (let i = 0; i < c.filas.length; i++) {
      for (let j = i + 1; j < c.filas.length; j++) {
        const a = c.filas[i]; const b = c.filas[j];
        if ((a.anio_desde ?? -1) <= (b.anio_hasta ?? 9999) && (b.anio_desde ?? -1) <= (a.anio_hasta ?? 9999)) {
          out.push(`Temporada ${c.temporada}: «${a.nombre}» y «${b.nombre}» se cruzan en los años.`);
        }
      }
    }
  });
  return [...new Set(out)];
}

/** Cuántos valores siguen dudosos (la pantalla pide revisarlos antes de guardar). */
export function contarDudosos(marcas: Record<string, MarcaIa>): number {
  return Object.values(marcas).filter((m) => m === 'dudoso').length;
}

// ---------------------------------------------------------------- guardar (RPC, con la sesión de quien confirma)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message || 'error_desconocido');
  return data as T;
}

export function guardarDefinicion(schoolId: string, payload: DefinicionPropuesta): Promise<{ id: string; version: number; estado: string; version_subio: boolean }> {
  return rpc('bateria_guardar_definicion', { p_school_id: schoolId, p_payload: payload });
}

export function cargarBaremo(bateriaId: string, filas: FilaBaremo[]): Promise<number> {
  return rpc('bateria_cargar_baremo', { p_bateria_id: bateriaId, p_filas: filas });
}

export function cargarCategorias(schoolId: string, sportKey: string, temporada: number, filas: FilaCategoria[]): Promise<number> {
  return rpc('bateria_cargar_categorias', { p_school_id: schoolId, p_sport: sportKey, p_temporada: temporada, p_filas: filas });
}

export interface DepsGuardar {
  guardarDefinicion: typeof guardarDefinicion;
  cargarBaremo: typeof cargarBaremo;
  cargarCategorias: typeof cargarCategorias;
}

export interface EstadoGuardado {
  /** Id de la batería ya creada: un reintento la ACTUALIZA, no crea otra. */
  bateriaId: string | null;
  baremoHecho: boolean;
  temporadasHechas: number[];
}

export const GUARDADO_INICIAL: EstadoGuardado = { bateriaId: null, baremoHecho: false, temporadasHechas: [] };

/**
 * Guarda lo confirmado: definición → baremo → categorías. Son tres RPC (cada una es una
 * transacción); si una falla, devuelve hasta dónde llegó para reintentar sin duplicar.
 */
export async function guardarPropuesta(
  schoolId: string,
  p: PropuestaBateria,
  opciones: { activar: boolean },
  previo: EstadoGuardado = GUARDADO_INICIAL,
  deps: DepsGuardar = { guardarDefinicion, cargarBaremo, cargarCategorias },
): Promise<{ estado: EstadoGuardado; error: unknown | null }> {
  const estado: EstadoGuardado = { ...previo, temporadasHechas: [...previo.temporadasHechas] };
  try {
    // Siempre se manda la definición (con su id si ya se creó): así un reintento después de
    // corregir algo actualiza la misma batería en lugar de crear otra.
    const def: DefinicionPropuesta = {
      ...p.definicion,
      ...(estado.bateriaId ? { id: estado.bateriaId } : {}),
      estado: opciones.activar ? 'activa' : 'borrador',
      pruebas: p.definicion.pruebas.map((x, i) => ({ ...x, orden: i + 1 })),
    };
    const r = await deps.guardarDefinicion(schoolId, def);
    estado.bateriaId = r.id;
    if (!estado.baremoHecho) {
      if (p.baremo.length) await deps.cargarBaremo(estado.bateriaId, p.baremo);
      estado.baremoHecho = true;
    }
    for (const c of p.categorias) {
      if (!c.filas.length || estado.temporadasHechas.includes(c.temporada)) continue;
      await deps.cargarCategorias(schoolId, p.definicion.sport_key, c.temporada, c.filas);
      estado.temporadasHechas.push(c.temporada);
    }
    return { estado, error: null };
  } catch (e) {
    return { estado, error: e };
  }
}

const MENSAJES_GUARDAR: Array<[string, string]> = [
  ['solo_admin', 'Esto lo hace un administrador de la escuela.'],
  ['sin_permiso', 'No tienes permiso para configurar la batería en esta escuela.'],
  ['bateria_no_habilitada', 'La batería de pruebas no está activa en esta escuela.'],
  ['pruebas_requeridas', 'La batería necesita entre 1 y 40 pruebas.'],
  ['clave_repetida', 'Dos pruebas tienen la misma clave.'],
  ['baremo_prueba_o_sexo_invalido', 'El baremo menciona una prueba que no existe o un sexo que no es M o F.'],
  ['baremo_edades_solapadas', 'En el baremo hay edades que se cruzan para la misma prueba y sexo.'],
  ['categorias_solapadas', 'Hay categorías que se cruzan en los años.'],
  ['filas_invalidas', 'Hay demasiadas filas o vienen mal formadas.'],
  ['payload_invalido', 'La batería vino mal formada. Revisa los datos.'],
  ['check constraint', 'Algún valor no es válido (tipo de cálculo, unidad o grupo). Revísalo.'],
];

export function mensajeErrorGuardar(e: unknown): string {
  const texto = e instanceof Error ? e.message : String(e ?? '');
  for (const [clave, msg] of MENSAJES_GUARDAR) if (texto.includes(clave)) return msg;
  if (/failed to fetch|network/i.test(texto)) return 'Sin conexión. Revisa tu internet e inténtalo de nuevo.';
  return 'No se pudo guardar la batería. Inténtalo de nuevo.';
}

// ================================================================ planilla/foto → lectura del importador

export const UMBRAL_CONFIANZA = 0.7;

/** ¿La IA leyó esto con baja confianza (letra dudosa)? */
export function esConfianzaBaja(c: FilaLeidaIa['confianza']): boolean {
  if (c === null || c === undefined) return true;
  if (typeof c === 'number') return !(c >= UMBRAL_CONFIANZA);
  const t = String(c).trim().toLowerCase();
  if (['alta', 'high'].includes(t)) return false;
  const n = Number(t.replace(',', '.'));
  if (Number.isFinite(n)) return !(n >= UMBRAL_CONFIANZA);
  return true;
}

export interface OpcionesLecturaIa {
  temporada: number;
  /** Fecha de la evaluación (YYYY-MM-DD); por defecto, hoy. */
  fechaEvaluacion?: string | null;
  /** Para ignorar pruebas/campos que no existen y para que la prueba de cruce dé 0. */
  pruebas?: Prueba[];
  baremos?: Baremo[];
  bateria?: Pick<Bateria, 'corte_alto' | 'corte_bajo' | 'formula_fisico'>;
}

export interface LecturaIa {
  lectura: LecturaExcel;
  /** fila → claves de prueba leídas con baja confianza o con algún campo dudoso. */
  dudosas: Record<number, string[]>;
  /** fila → prueba_clave → campos dudosos (las celdas que se resaltan). */
  celdasDudosas: Record<number, Record<string, string[]>>;
}

const CALCULADAS_VACIAS: FilaExcel['calculadas'] = {
  saque: null, recepcion: null, armado: null, levantada: null, ataque: null, defensa: null, pct_fisico: null,
  alcance_sobre_estatura: null, salto_estatico: null, salto_carrera: null, salto_bloqueo: null,
};

/**
 * Filas que leyó la IA (una por deportista × prueba) → LecturaExcel del importador.
 * Agrupa por nombre normalizado; números en las filas 1, 2, 3… (no hay fila de Excel).
 * Las columnas «calculadas» se llenan con lo que calcula la app, para que la prueba de
 * cruce no muestre diferencias falsas (una foto no trae fórmulas que cruzar).
 */
export function lecturaDesdeFilasIa(filas: FilaLeidaIa[], o: OpcionesLecturaIa): LecturaIa {
  const pruebasPorClave = o.pruebas ? new Map(o.pruebas.map((p) => [p.clave, p])) : null;
  const porNombre = new Map<string, FilaExcel>();
  const dudosas: Record<number, string[]> = {};
  const celdasDudosas: Record<number, Record<string, string[]>> = {};
  const errores: ProblemaCelda[] = [];
  const avisos: ProblemaCelda[] = [];
  const nombresPrueba = (c: string) => pruebasPorClave?.get(c)?.nombre ?? c;

  for (const f of filas ?? []) {
    const nombre = (f?.nombre_leido ?? '').trim();
    if (!nombre) continue;
    const k = normalizarNombre(nombre);
    let fila = porNombre.get(k);
    if (!fila) {
      fila = {
        fila: porNombre.size + 1, nombre, sexo: null, nacimiento: null, posicionTexto: null, posicionKey: null,
        observacion: null, capturas: {}, observaciones: {}, calculadas: { ...CALCULADAS_VACIAS },
      };
      porNombre.set(k, fila);
    }
    const prueba = pruebasPorClave?.get(f.prueba_clave);
    if (pruebasPorClave && !prueba) {
      avisos.push({ hoja: f.prueba_clave, celda: '', fila: fila.fila, mensaje: `«${nombre}»: la prueba «${f.prueba_clave}» no está en la batería; no se importa.` });
      continue;
    }
    const valores: Valores = { ...(fila.capturas[f.prueba_clave] ?? {}) };
    let alguno = false;
    for (const [campo, v] of Object.entries(f.valores ?? {})) {
      if (prueba && !prueba.campos.some((c) => c.clave === campo)) continue;
      if (v === null || v === undefined || v === '') continue;
      const n = num(v);
      if (n === null) {
        errores.push({ hoja: nombresPrueba(f.prueba_clave), celda: campo, fila: fila.fila, mensaje: `«${nombre}», ${nombresPrueba(f.prueba_clave)}: «${String(v)}» no es un número.` });
        continue;
      }
      valores[campo] = n;
      alguno = true;
    }
    if (alguno) fila.capturas[f.prueba_clave] = valores;
    const campos = (Array.isArray(f.campos_dudosos) ? f.campos_dudosos : [])
      .filter((c) => typeof c === 'string' && (!prueba || prueba.campos.some((x) => x.clave === c)));
    if (campos.length) {
      const porPrueba = (celdasDudosas[fila.fila] ??= {});
      porPrueba[f.prueba_clave] = [...new Set([...(porPrueba[f.prueba_clave] ?? []), ...campos])];
    }
    const baja = typeof f.baja_confianza === 'boolean' ? f.baja_confianza : esConfianzaBaja(f.confianza);
    if (baja || campos.length) {
      dudosas[fila.fila] = [...new Set([...(dudosas[fila.fila] ?? []), f.prueba_clave])];
    }
  }

  for (const [n, claves] of Object.entries(dudosas)) {
    const fila = [...porNombre.values()].find((x) => x.fila === Number(n));
    if (!fila) continue;
    const detalle = claves.map((c) => {
      const campos = celdasDudosas[fila.fila]?.[c] ?? [];
      const etiquetas = campos.map((k) => pruebasPorClave?.get(c)?.campos.find((x) => x.clave === k)?.etiqueta ?? k);
      return etiquetas.length ? `${nombresPrueba(c)} (${etiquetas.join(', ')})` : nombresPrueba(c);
    });
    avisos.push({
      hoja: claves.join(', '), celda: Object.values(celdasDudosas[fila.fila] ?? {}).flat().join(', '), fila: fila.fila,
      mensaje: `«${fila.nombre}»: la IA no está segura de lo que leyó en ${detalle.join(', ')}. Compáralo con la hoja.`,
    });
  }

  const lectura: LecturaExcel = {
    temporada: o.temporada,
    fechaEvaluacion: o.fechaEvaluacion ?? null,
    filas: [...porNombre.values()].filter((x) => Object.keys(x.capturas).length > 0),
    errores,
    avisos,
  };

  if (o.pruebas && o.baremos && o.bateria) {
    for (const d of cruce(lectura, o.pruebas, o.baremos, o.bateria)) {
      const fila = lectura.filas.find((x) => x.fila === d.fila);
      if (fila) fila.calculadas[d.concepto] = d.app;
    }
  }
  return { lectura, dudosas, celdasDudosas };
}
