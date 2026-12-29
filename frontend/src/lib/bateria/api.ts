/**
 * Batería de pruebas — acceso a datos (contrato compartido).
 *
 * Lecturas: directo a las tablas con la RLS de quien consulta (el staff lee la
 * configuración, las jornadas y los aspirantes de su escuela; el entrenador, los
 * resultados de SUS grupos; la familia, solo los cerrados de su hijo).
 * Escrituras: SOLO por las RPCs SECURITY DEFINER de la migración 20261203154948
 * (nadie escribe directo a las tablas). Ningún dato se calcula aquí para guardarlo.
 *
 * Los errores de las RPCs llegan como texto clave ('sin_permiso', 'prueba_no_aplica: …');
 * mensajeDeError() los pasa a español para el usuario.
 */
import { supabase } from '@/integrations/supabase/client';
import type {
  Aspirante, Baremo, Bateria, DecisionAspirante, Evaluado, FilaLote, Jornada, Medicion,
  Posicion, Prueba, RespuestaCalculo, Resultado, Sexo, SubjectType, Valores,
} from './types';
import type { FilaListaAspirante, ResultadoLote, ResultadoTraer } from './listaAspirantes';

// Las tablas nuevas están en types.ts, pero varias columnas jsonb llegan como Json:
// se castea al contrato de types.ts en un solo lugar (aquí).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

function lanzar(error: { message?: string } | null): void {
  if (error) throw new Error(error.message || 'error_desconocido');
}

// ---------------------------------------------------------------- lecturas

/** Batería activa de la escuela para un deporte (por defecto voleibol). */
export async function obtenerBateriaActiva(schoolId: string, sportKey = 'voleibol'): Promise<Bateria | null> {
  const { data, error } = await db
    .from('bateria_definiciones')
    .select('*')
    .eq('school_id', schoolId)
    .eq('sport_key', sportKey)
    .eq('estado', 'activa')
    .maybeSingle();
  lanzar(error);
  return (data as Bateria) ?? null;
}

export async function listarPruebas(bateriaId: string): Promise<Prueba[]> {
  const { data, error } = await db
    .from('bateria_pruebas')
    .select('*')
    .eq('bateria_id', bateriaId)
    .eq('activo', true)
    .order('orden');
  lanzar(error);
  return (data ?? []) as Prueba[];
}

export async function listarBaremos(bateriaId: string): Promise<Baremo[]> {
  const { data, error } = await db
    .from('bateria_baremos')
    .select('prueba_clave, sexo, edad_min, edad_max, medio_min, medio_max, fuente, ajustado_por_sportmaps, nota')
    .eq('bateria_id', bateriaId);
  lanzar(error);
  return (data ?? []) as Baremo[];
}

/** Jornadas de la escuela, las abiertas primero y las más recientes arriba. */
export async function listarJornadas(schoolId: string): Promise<Jornada[]> {
  const { data, error } = await db
    .from('bateria_jornadas')
    .select('*')
    .eq('school_id', schoolId)
    .order('estado', { ascending: true })
    .order('fecha_inicio', { ascending: false });
  lanzar(error);
  return (data ?? []) as Jornada[];
}

export async function obtenerJornada(jornadaId: string): Promise<Jornada | null> {
  const { data, error } = await db.from('bateria_jornadas').select('*').eq('id', jornadaId).maybeSingle();
  lanzar(error);
  return (data as Jornada) ?? null;
}

/**
 * Posiciones del deporte con el nombre del club: si el club tiene la suya para esa
 * clave, gana la del club; si no, la plantilla SportMaps (school_id NULL).
 */
export async function listarPosiciones(schoolId: string, sportKey = 'voleibol'): Promise<Posicion[]> {
  const { data, error } = await db
    .from('ficha_jugador_posiciones')
    .select('school_id, position_key, sigla, nombre, orden, auto_team_ids')
    .eq('sport_key', sportKey)
    .eq('activo', true)
    .or(`school_id.is.null,school_id.eq.${schoolId}`);
  lanzar(error);
  const porClave = new Map<string, Posicion & { delClub: boolean }>();
  for (const p of (data ?? []) as Array<Posicion & { school_id: string | null }>) {
    const delClub = p.school_id === schoolId;
    const previa = porClave.get(p.position_key);
    if (!previa || (delClub && !previa.delClub)) {
      porClave.set(p.position_key, {
        position_key: p.position_key, sigla: p.sigla, nombre: p.nombre, orden: p.orden,
        auto_team_ids: p.auto_team_ids ?? null, delClub,
      });
    }
  }
  return [...porClave.values()]
    .sort((a, b) => a.orden - b.orden)
    .map((p) => ({ position_key: p.position_key, sigla: p.sigla, nombre: p.nombre, orden: p.orden, auto_team_ids: p.auto_team_ids ?? null }));
}

/**
 * Grupos cuyos deportistas puede ANOTAR quien está conectado (la misma regla que
 * _bateria_alcance: el entrenador guarda solo a los de sus grupos; ver, ve a todo el club).
 * null = sin restricción (admin o metodólogo de la escuela) o si no se pudo saber:
 * entonces no se bloquea nada en pantalla y manda la base.
 */
export async function gruposQuePuedoAnotar(schoolId: string): Promise<string[] | null> {
  try {
    const [admin, metodologo, equipos] = await Promise.all([
      db.rpc('user_admin_school_ids'), db.rpc('user_metodologo_school_ids'), db.rpc('coach_team_ids'),
    ]);
    if (admin.error || metodologo.error || equipos.error) return null;
    const tiene = (r: { data: unknown }) => Array.isArray(r.data) && (r.data as string[]).includes(schoolId);
    if (tiene(admin) || tiene(metodologo)) return null;
    return Array.isArray(equipos.data) ? (equipos.data as string[]) : null;
  } catch {
    return null;
  }
}

/**
 * Grupos que dirige quien está conectado en esta escuela (principal o asistente:
 * teams.coach_id y team_coaches, los dos con school_staff.id), para abrir la
 * jornada en ellos. Vacío para el metodólogo (revisa todo el club), para quien no
 * es staff y si la consulta falla: entonces abre en «Todos», como antes.
 */
export async function misGruposEnEscuela(schoolId: string): Promise<string[]> {
  try {
    const { data: ses } = await supabase.auth.getSession();
    const uid = ses.session?.user?.id;
    if (!uid) return [];
    const { data: staff, error } = await db
      .from('school_staff')
      .select('id, es_metodologo')
      .eq('school_id', schoolId)
      .eq('coach_auth_id', uid);
    if (error || !staff?.length) return [];
    const filas = staff as Array<{ id: string; es_metodologo: boolean | null }>;
    if (filas.some((s) => s.es_metodologo)) return [];
    const ids = filas.map((s) => s.id);
    const [{ data: principal }, { data: asistente }] = await Promise.all([
      db.from('teams').select('id').eq('school_id', schoolId).in('coach_id', ids),
      db.from('team_coaches').select('team_id').in('coach_id', ids),
    ]);
    return [...new Set([
      ...((principal ?? []) as Array<{ id: string }>).map((t) => t.id),
      ...((asistente ?? []) as Array<{ team_id: string }>).map((t) => t.team_id),
    ])];
  } catch {
    return [];
  }
}

/**
 * Deportistas que se pueden evaluar en la jornada: los del club (vista
 * school_athletes, con la RLS de quien consulta: el entrenador ve sus grupos) y
 * los aspirantes de la jornada. Filtra por grupos si la jornada los define o si
 * se pasan teamIds.
 */
export async function listarEvaluados(jornada: Jornada, teamIds?: string[]): Promise<Evaluado[]> {
  const grupos = teamIds?.length ? teamIds : jornada.team_ids ?? null;
  let q = db
    .from('school_athletes')
    .select('id, full_name, avatar_url, athlete_type, team_id, enrolled_team_id, team_name, date_of_birth, is_active')
    .eq('school_id', jornada.school_id)
    .eq('is_active', true);
  if (grupos?.length) q = q.or(`team_id.in.(${grupos.join(',')}),enrolled_team_id.in.(${grupos.join(',')})`);
  const [{ data: atletas, error: e1 }, { data: asp, error: e2 }] = await Promise.all([
    q,
    db.from('bateria_aspirantes').select('*').eq('jornada_id', jornada.id).is('convertido_a', null),
  ]);
  lanzar(e1);
  lanzar(e2);
  const tipo = (t: string | null): SubjectType =>
    t === 'child' ? 'child' : t === 'unregistered' ? 'unregistered' : 'profile';
  const vistos = new Set<string>();
  const lista: Evaluado[] = [];
  for (const a of (atletas ?? []) as Array<Record<string, string | null>>) {
    const id = a.id as string;
    // La vista trae una fila por inscripción: un deportista en dos grupos sale una vez.
    if (!id || vistos.has(id)) continue;
    vistos.add(id);
    lista.push({
      subject_type: tipo(a.athlete_type), subject_id: id, nombre: a.full_name ?? 'Sin nombre',
      avatar_url: a.avatar_url, team_id: a.enrolled_team_id ?? a.team_id, team_name: a.team_name, fecha_nacimiento: a.date_of_birth,
    });
  }
  for (const a of (asp ?? []) as Aspirante[]) {
    lista.push({
      subject_type: 'aspirante', subject_id: a.id, nombre: a.nombre, avatar_url: null,
      team_id: null, team_name: 'Aspirante', fecha_nacimiento: a.fecha_nacimiento,
    });
  }
  return lista.sort((x, y) => x.nombre.localeCompare(y.nombre, 'es'));
}

export async function listarAspirantes(jornadaId: string): Promise<Aspirante[]> {
  const { data, error } = await db.from('bateria_aspirantes').select('*').eq('jornada_id', jornadaId).order('nombre');
  lanzar(error);
  return (data ?? []) as Aspirante[];
}

export async function listarResultados(jornadaId: string): Promise<Resultado[]> {
  const { data, error } = await db
    .from('bateria_resultados')
    .select('*')
    .eq('jornada_id', jornadaId)
    .neq('estado', 'anulado');
  lanzar(error);
  return (data ?? []) as Resultado[];
}

/** Mediciones de varios resultados, en tandas (nada de N+1). */
export async function listarMediciones(resultadoIds: string[]): Promise<Medicion[]> {
  const out: Medicion[] = [];
  for (let i = 0; i < resultadoIds.length; i += 100) {
    const { data, error } = await db
      .from('bateria_mediciones')
      .select('*')
      .in('resultado_id', resultadoIds.slice(i, i + 100));
    lanzar(error);
    out.push(...((data ?? []) as Medicion[]));
  }
  return out;
}

/** Resultados (todas las jornadas) de un deportista: para el informe y el progreso. */
export async function listarResultadosDe(subjectType: SubjectType, subjectId: string): Promise<Resultado[]> {
  const { data, error } = await db
    .from('bateria_resultados')
    .select('*')
    .eq('subject_type', subjectType)
    .eq('subject_id', subjectId)
    .neq('estado', 'anulado')
    .order('fecha_prueba', { ascending: false });
  lanzar(error);
  return (data ?? []) as Resultado[];
}

// ---------------------------------------------------------------- escrituras (RPC)

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  lanzar(error);
  return data as T;
}

export function guardarMedicion(a: {
  jornadaId: string; subjectType: SubjectType; subjectId: string; pruebaClave: string;
  valores: Valores; observacion?: string | null; teamId?: string | null;
}): Promise<RespuestaCalculo> {
  return rpc('bateria_guardar_medicion', {
    p_jornada_id: a.jornadaId, p_subject_type: a.subjectType, p_subject_id: a.subjectId,
    p_prueba_clave: a.pruebaClave, p_valores: a.valores, p_observacion: a.observacion ?? null,
    p_team_id: a.teamId ?? null,
  });
}

/** Una prueba para varias personas, en UNA transacción (una fila mala = nada). Máx 120 filas. */
export function guardarLote(jornadaId: string, pruebaClave: string, filas: FilaLote[]): Promise<{ guardadas: number; resultados: string[] }> {
  return rpc('bateria_guardar_lote', { p_jornada_id: jornadaId, p_prueba_clave: pruebaClave, p_filas: filas });
}

/** Sexo y/o posición desde la cancha. Escribe de vuelta solo donde falta. */
export function completarDatos(a: {
  jornadaId: string; subjectType: SubjectType; subjectId: string;
  sexo?: Sexo; posicionKey?: string; teamId?: string | null;
}): Promise<RespuestaCalculo> {
  const datos: Record<string, string> = {};
  if (a.sexo) datos.sexo = a.sexo;
  if (a.posicionKey) datos.posicion_key = a.posicionKey;
  return rpc('bateria_completar_datos', {
    p_jornada_id: a.jornadaId, p_subject_type: a.subjectType, p_subject_id: a.subjectId,
    p_datos: datos, p_team_id: a.teamId ?? null,
  });
}

export function guardarObservacion(resultadoId: string, texto: string | null): Promise<void> {
  return rpc('bateria_guardar_observacion', { p_resultado_id: resultadoId, p_texto: texto });
}

export function cerrarResultado(resultadoId: string, version: number): Promise<{ resultado_id: string; estado: string; version: number }> {
  return rpc('bateria_cerrar_resultado', { p_resultado_id: resultadoId, p_version: version });
}

export function reabrirResultado(resultadoId: string, motivo: string): Promise<{ resultado_id: string; estado: string; version: number }> {
  return rpc('bateria_reabrir_resultado', { p_resultado_id: resultadoId, p_motivo: motivo });
}

export function abrirJornada(payload: {
  school_id: string; bateria_id: string; tipo: Jornada['tipo']; nombre: string; temporada: number;
  fecha_inicio: string; fecha_fin?: string | null; bot_oferta_id?: string | null;
  branch_id?: string | null; team_ids?: string[] | null;
}): Promise<string> {
  return rpc('bateria_abrir_jornada', { p_payload: payload });
}

export function cerrarJornada(jornadaId: string, cerrar = true): Promise<void> {
  return rpc('bateria_cerrar_jornada', { p_jornada_id: jornadaId, p_cerrar: cerrar });
}

export function registrarAspirante(jornadaId: string, datos: {
  nombre: string; fecha_nacimiento?: string | null; sexo?: Sexo | null; telefono?: string | null;
  documento?: string | null; posicion_key?: string | null; payment_id?: string | null;
}): Promise<{ id: string; posibles_duplicados: { tipo: string; id: string; nombre: string }[] }> {
  return rpc('bateria_registrar_aspirante', { p_jornada_id: jornadaId, p_datos: datos });
}

/**
 * Trae a los aspirantes de la jornada los inscritos del bot a su convocatoria
 * (bot_oferta_id). Idempotente: lo que ya estaba no se duplica, solo se completa.
 */
export function traerInscritos(jornadaId: string): Promise<ResultadoTraer> {
  return rpc('bateria_traer_inscritos', { p_jornada_id: jornadaId });
}

/** La lista de la escuela (máx. 500). Las filas malas vuelven en `errores` y no se crean. */
export function registrarAspirantesLote(jornadaId: string, filas: FilaListaAspirante[]): Promise<ResultadoLote> {
  return rpc('bateria_registrar_aspirantes_lote', { p_jornada_id: jornadaId, p_filas: filas });
}

export function decidirAspirante(aspiranteId: string, decision: DecisionAspirante, categoria?: string | null, teamId?: string | null): Promise<void> {
  return rpc('bateria_decidir_aspirante', {
    p_aspirante_id: aspiranteId, p_decision: decision, p_categoria: categoria ?? null, p_team_id: teamId ?? null,
  });
}

export function admitirAspirante(aspiranteId: string): Promise<{ subject_type: SubjectType; subject_id: string; nuevo?: boolean; ya_estaba?: boolean }> {
  return rpc('bateria_admitir_aspirante', { p_aspirante_id: aspiranteId });
}

export function puedeVer(subjectType: SubjectType, subjectId: string, schoolId: string): Promise<'admin' | 'metodologo' | 'coach' | 'familia' | 'ninguno'> {
  return rpc('bateria_puede_ver', { p_subject_type: subjectType, p_subject_id: subjectId, p_school_id: schoolId });
}

export function setMetodologo(staffId: string, valor: boolean): Promise<void> {
  return rpc('bateria_set_metodologo', { p_staff_id: staffId, p_valor: valor });
}

// ---------------------------------------------------------------- errores

const MENSAJES: Array<[string, string]> = [
  ['bateria_no_habilitada', 'La batería de pruebas no está activa en esta escuela.'],
  ['sin_permiso', 'No tienes permiso sobre este deportista.'],
  ['solo_metodologo_o_admin', 'Esto lo hace el metodólogo o un administrador.'],
  ['solo_admin', 'Esto lo hace un administrador de la escuela.'],
  ['aspirante_de_otra_jornada', 'Ese aspirante es de otra jornada.'],
  ['fecha_fuera_de_la_jornada', 'Hay sesiones con fechas muy lejos de la jornada. Revisa el mes y el año.'],
  ['fecha_sin_sesion', 'Hay una marca en una fecha que no es una sesión de la jornada.'],
  ['demasiadas_sesiones', 'Son demasiadas sesiones para una jornada (máximo 60).'],
  ['deportista_de_otra_escuela', 'Esa persona no es de esta escuela.'],
  ['demasiadas_filas', 'Son demasiadas personas de una vez.'],
  ['jornada_cerrada', 'La jornada está cerrada: ya no se puede anotar.'],
  ['resultado_cerrado', 'El resultado ya está cerrado. El metodólogo lo puede reabrir.'],
  ['falta_posicion', 'Primero elige la posición del deportista: esta prueba depende de ella.'],
  ['prueba_no_aplica', 'Esta prueba no la hace un deportista de esa posición.'],
  ['suma_excede_total', 'La suma pasa del total de balones. Revisa lo anotado.'],
  ['suma_de_zona_excede', 'Dentro + cerca pasa de los balones de esa zona.'],
  ['valor_fuera_de_rango', 'Hay un número fuera de rango.'],
  ['valor_invalido', 'Hay un valor que no es un número.'],
  ['version_conflict', 'Alguien cambió este resultado mientras lo veías. Recarga e inténtalo de nuevo.'],
  ['sin_mediciones', 'No se puede cerrar sin ninguna prueba anotada.'],
  ['motivo_requerido', 'Escribe el motivo (mínimo 3 letras).'],
  ['aspirante_no_admitido', 'Primero marca al aspirante como admitido.'],
  ['sexo_invalido', 'Sexo inválido.'],
  ['posicion_desconocida', 'Esa posición no existe para este deporte.'],
  ['deportista_de_otra_escuela', 'Ese deportista no es de esta escuela.'],
  ['maximo_120_filas', 'Máximo 120 deportistas por envío.'],
  ['maximo_500_filas', 'Máximo 500 aspirantes por lista. Divide el archivo.'],
  ['filas_invalidas', 'La lista llegó vacía o dañada. Vuelve a elegir el archivo.'],
  ['jornada_no_es_convocatoria', 'Esta jornada no es de convocatoria: aquí no hay aspirantes.'],
  ['jornada_sin_convocatoria_del_bot', 'Esta jornada no está atada a una convocatoria del bot. Elige la convocatoria al crear la jornada.'],
  ['jornada_no_existe', 'No encontramos esta jornada.'],
];

export function mensajeDeError(e: unknown): string {
  const texto = e instanceof Error ? e.message : String(e ?? '');
  for (const [clave, mensaje] of MENSAJES) if (texto.includes(clave)) return mensaje;
  if (/failed to fetch|network|fetch/i.test(texto)) return 'Sin conexión. Quedó guardado en el teléfono y se envía al volver la señal.';
  return 'No se pudo guardar. Inténtalo de nuevo.';
}

/** ¿El error es de red (reintentar) o de regla (mostrar y no reintentar)? */
export function esErrorDeRed(e: unknown): boolean {
  const texto = e instanceof Error ? e.message : String(e ?? '');
  return /failed to fetch|network|fetch|timeout|5\d\d/i.test(texto) && !MENSAJES.some(([c]) => texto.includes(c));
}

// ------------------------------------------------- asistencia a la jornada

/** Una persona marcada en la jornada (bateria_asistencias; el personal de la escuela la lee). */
export interface AsistenciaJornada {
  subject_type: SubjectType;
  subject_id: string;
  asistio: boolean;
  marcado_por: string | null;
  marcado_en: string;
}

export async function listarAsistencias(jornadaId: string): Promise<AsistenciaJornada[]> {
  const { data, error } = await db
    .from('bateria_asistencias')
    .select('subject_type, subject_id, asistio, marcado_por, marcado_en')
    .eq('jornada_id', jornadaId);
  lanzar(error);
  return (data ?? []) as AsistenciaJornada[];
}

/** Una sesión proyectada de la jornada (bateria_sesiones). */
export async function listarSesiones(jornadaId: string): Promise<string[]> {
  const { data, error } = await db.from('bateria_sesiones').select('fecha').eq('jornada_id', jornadaId).order('fecha');
  lanzar(error);
  return ((data ?? []) as Array<{ fecha: string }>).map((s) => String(s.fecha).slice(0, 10));
}

/** Marca de una persona en una sesión (bateria_asistencias_dia; el personal de la escuela la lee). */
export interface AsistenciaDia {
  fecha: string;
  subject_type: SubjectType;
  subject_id: string;
  asistio: boolean;
}

export async function listarAsistenciasDia(jornadaId: string): Promise<AsistenciaDia[]> {
  const { data, error } = await db
    .from('bateria_asistencias_dia')
    .select('fecha, subject_type, subject_id, asistio')
    .eq('jornada_id', jornadaId)
    .limit(6000);
  lanzar(error);
  return (data ?? []) as AsistenciaDia[];
}

/**
 * Guarda las sesiones y la asistencia por día en una sola transacción (RPC).
 * `reemplazar` borra antes lo cargado en la jornada (solo admin o metodólogo).
 */
export async function guardarAsistenciaDias(
  jornadaId: string,
  fechas: string[],
  filas: Array<{ subject_type: SubjectType; subject_id: string; fecha: string; asistio: boolean; no_aplica?: boolean }>,
  reemplazar = false,
): Promise<{ sesiones: number; marcadas: number }> {
  const { data, error } = await db.rpc('bateria_guardar_asistencia_dias', {
    p_jornada_id: jornadaId, p_fechas: fechas, p_filas: filas, p_reemplazar: reemplazar,
  });
  lanzar(error);
  const r = (data ?? {}) as { sesiones?: number; marcadas?: number };
  return { sesiones: Number(r.sesiones ?? 0), marcadas: Number(r.marcadas ?? 0) };
}

/** Marca (o corrige) la asistencia de una o varias personas. Cualquier personal de la escuela. */
export async function marcarAsistencia(
  jornadaId: string,
  filas: Array<{ subject_type: SubjectType; subject_id: string; asistio: boolean }>,
): Promise<number> {
  const { data, error } = await db.rpc('bateria_marcar_asistencia', { p_jornada_id: jornadaId, p_filas: filas });
  lanzar(error);
  return Number((data as { marcadas?: number } | null)?.marcadas ?? 0);
}

/** Lo que el admin ve de la jornada: totales, qué hizo cada entrenador y cada persona. Solo admin o metodólogo. */
export interface InformeJornadaData {
  jornada: { id: string; nombre: string; tipo: string; estado: string; fecha_inicio: string; fecha_fin: string | null };
  totales: { aspirantes: number; asistieron: number; no_asistieron: number; evaluados: number; cerrados: number; decididos: number };
  entrenadores: Array<{
    profile_id: string; nombre: string | null; asistencias_marcadas: number; asistieron: number;
    mediciones: number; cerrados: number; ultima_actividad: string | null;
  }>;
  personas: Array<{
    subject_type: SubjectType; subject_id: string; nombre: string | null; asistio: boolean;
    marcado_por: string | null; marcado_en: string; evaluado: boolean;
  }>;
}

export async function informeJornada(jornadaId: string): Promise<InformeJornadaData> {
  const { data, error } = await db.rpc('bateria_informe_jornada', { p_jornada_id: jornadaId });
  lanzar(error);
  return data as InformeJornadaData;
}
