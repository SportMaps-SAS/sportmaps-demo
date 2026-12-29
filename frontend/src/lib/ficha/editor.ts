/**
 * Editor del entrenador (U4) — lógica pura: sin red ni React, se prueba sola.
 *
 * El contrato de lectura espeja `TableroPeriodo` de bff/src/services/ficha-tablero.service.ts.
 * La media en vivo repite la regla de `ficha_jugador_calcular_media` (la guardada al firmar manda).
 */
import type { Banda, SubjectType } from './types';

export interface AtributoPlantilla {
  attr_key: string;
  nombre: string;
  descripcion: string | null;
  peso: number;
  orden: number;
  tipo: string;
  guia_por_nivel: Record<string, string> | null;
}

export type Puntajes = Record<string, number | null>;

export interface EvaluacionTablero {
  id: string;
  version: number;
  status: 'borrador' | 'firmada';
  fortalezas: string | null;
  a_mejorar: string | null;
  objetivos: string | null;
  puntajes: Puntajes;
  media: number | null;
  firmada_en: string | null;
}

export interface DeportistaTablero {
  subject_type: SubjectType;
  subject_id: string;
  nombre: string;
  avatar_url: string | null;
  sport_key: string;
  position_key: string | null;
  posicion_pendiente: boolean;
  atributos: AtributoPlantilla[];
  evaluacion: EvaluacionTablero | null;
  anterior: { periodo_id: string | null; nombre: string; inicio: string; puntajes: Puntajes } | null;
}

export interface PosicionCatalogo { sport_key: string; position_key: string; sigla: string; nombre: string }

export interface ResumenTablero { total: number; firmadas: number; borradores: number; sin_empezar: number; sin_posicion: number }

export interface TableroPeriodo {
  periodo: {
    id: string; nombre: string; tipo: string; inicio: string; fin: string;
    ventana_abre: string; ventana_cierra: string; califica: boolean; estado: 'abierto' | 'cerrado';
    attr_keys: string[] | null;
  };
  equipo: { id: string; name: string; sport: string | null };
  sport_key: string;
  posiciones: PosicionCatalogo[];
  resumen: ResumenTablero;
  deportistas: DeportistaTablero[];
}

/** Lo que el entrenador está escribiendo de un deportista (estado local del editor). */
export interface Borrador {
  puntajes: Puntajes;
  fortalezas: string;
  a_mejorar: string;
  objetivos: string;
}

// ---------------------------------------------------------------------------
// Bandas y media
// ---------------------------------------------------------------------------
export function bandaDe(v: number): Banda {
  if (v >= 75) return 'Destacado';
  if (v >= 50) return 'Logrado';
  if (v >= 25) return 'En proceso';
  return 'Inicial';
}

const CLAVE_GUIA: Record<Banda, string> = { Inicial: 'inicial', 'En proceso': 'en_proceso', Logrado: 'logrado', Destacado: 'destacado' };

/** Lo que significa la nota para ese atributo, si el club escribió la guía. */
export function guiaDeNota(a: AtributoPlantilla, v: number | null): string | null {
  if (v === null || !a.guia_por_nivel) return null;
  return a.guia_por_nivel[CLAVE_GUIA[bandaDe(v)]]?.trim() || null;
}

export interface MediaEnVivo { media: number | null; completa: boolean; puntuados: number; total: number }

/** Misma regla que la base: ≥ 4 atributos con peso puntuados y ≥ 2/3 del peso cubierto. */
export function mediaEnVivo(atributos: AtributoPlantilla[], p: Puntajes): MediaEnVivo {
  const conPeso = atributos.filter((a) => a.peso > 0);
  const total = conPeso.reduce((s, a) => s + a.peso, 0);
  const puntuados = conPeso.filter((a) => typeof p[a.attr_key] === 'number');
  const cubierto = puntuados.reduce((s, a) => s + a.peso, 0);
  if (puntuados.length < 4 || total <= 0 || cubierto * 3 < total * 2) {
    return { media: null, completa: false, puntuados: puntuados.length, total: conPeso.length };
  }
  const suma = puntuados.reduce((s, a) => s + (p[a.attr_key] as number) * a.peso, 0);
  return { media: Math.round(suma / cubierto), completa: true, puntuados: puntuados.length, total: conPeso.length };
}

// ---------------------------------------------------------------------------
// Estado de cada fila
// ---------------------------------------------------------------------------
export type EstadoFila = 'sin_posicion' | 'sin_empezar' | 'borrador' | 'completo' | 'firmada';

export function cuantosPuntuados(d: DeportistaTablero, b: Borrador): number {
  return d.atributos.filter((a) => typeof b.puntajes[a.attr_key] === 'number').length;
}

/** `completo` = todos los atributos tienen nota: ya se puede firmar sin pensarlo. */
export function estadoFila(d: DeportistaTablero, b: Borrador): EstadoFila {
  if (d.evaluacion?.status === 'firmada') return 'firmada';
  if (d.posicion_pendiente || d.atributos.length === 0) return 'sin_posicion';
  const n = cuantosPuntuados(d, b);
  if (n === 0 && !d.evaluacion) return 'sin_empezar';
  if (n === d.atributos.length) return 'completo';
  return 'borrador';
}

/** Firmable = tiene evaluación guardada, no firmada, con al menos una nota (lo exige la base). */
export function firmable(d: DeportistaTablero, b: Borrador): boolean {
  return d.evaluacion?.status === 'borrador' && cuantosPuntuados(d, b) > 0;
}

export function borradorInicial(d: DeportistaTablero): Borrador {
  const e = d.evaluacion;
  const p: Puntajes = {};
  for (const a of d.atributos) p[a.attr_key] = e && typeof e.puntajes[a.attr_key] === 'number' ? (e.puntajes[a.attr_key] as number) : null;
  return { puntajes: p, fortalezas: e?.fortalezas ?? '', a_mejorar: e?.a_mejorar ?? '', objetivos: e?.objetivos ?? '' };
}

/**
 * «Copiar del periodo anterior»: llena SOLO los atributos que aún no tienen nota, con la nota de la
 * evaluación firmada anterior. Nunca pisa lo que el entrenador ya puso. Devuelve cuántos llenó.
 */
export function copiarDelAnterior(d: DeportistaTablero, b: Borrador): { borrador: Borrador; copiados: number } {
  if (!d.anterior) return { borrador: b, copiados: 0 };
  const puntajes = { ...b.puntajes };
  let copiados = 0;
  for (const a of d.atributos) {
    const previo = d.anterior.puntajes[a.attr_key];
    if (puntajes[a.attr_key] === null && typeof previo === 'number') {
      puntajes[a.attr_key] = previo;
      copiados++;
    }
  }
  return { borrador: { ...b, puntajes }, copiados };
}

export function hayCambios(d: DeportistaTablero, b: Borrador): boolean {
  const base = borradorInicial(d);
  return base.fortalezas !== b.fortalezas || base.a_mejorar !== b.a_mejorar || base.objetivos !== b.objetivos
    || d.atributos.some((a) => base.puntajes[a.attr_key] !== b.puntajes[a.attr_key]);
}

// ---------------------------------------------------------------------------
// Payload de guardado (RPC ficha_jugador_guardar_evaluacion)
// ---------------------------------------------------------------------------
export interface ContextoGuardado { schoolId: string; teamId: string; periodoId: string }

export function payloadGuardar(
  ctx: ContextoGuardado,
  d: Pick<DeportistaTablero, 'subject_type' | 'subject_id' | 'sport_key' | 'position_key' | 'atributos'>,
  b: Borrador,
  existente: { id: string; version: number } | null,
): Record<string, unknown> {
  const comunes = {
    puntajes: d.atributos.map((a) => ({ attr_key: a.attr_key, puntaje: typeof b.puntajes[a.attr_key] === 'number' ? b.puntajes[a.attr_key] : null })),
    fortalezas: b.fortalezas.trim(),
    a_mejorar: b.a_mejorar.trim(),
    objetivos: b.objetivos.trim(),
  };
  if (existente) return { id: existente.id, version: existente.version, ...comunes };
  return {
    school_id: ctx.schoolId, team_id: ctx.teamId, periodo_id: ctx.periodoId,
    subject_type: d.subject_type, subject_id: d.subject_id,
    sport_key: d.sport_key, position_key: d.position_key,
    ...comunes,
  };
}

// ---------------------------------------------------------------------------
// Errores de la base → frase para el entrenador
// ---------------------------------------------------------------------------
export function mensajeErrorFicha(e: unknown): string {
  const m = String((e as { message?: string } | null)?.message ?? e ?? '');
  const tiene = (s: string) => m.includes(s);
  if (tiene('version_conflict')) return 'Alguien más cambió esta evaluación. Recarga para ver lo último.';
  if (tiene('periodo_cerrado')) return 'Este periodo ya está cerrado: no se puede calificar.';
  if (tiene('evaluacion_no_editable')) return 'Esta evaluación ya está firmada: no se puede editar.';
  if (tiene('ficha_no_habilitada')) return 'La ficha no está habilitada para esta escuela.';
  if (tiene('sin_permiso') || tiene('42501')) return 'No tienes permiso para calificar a este deportista.';
  if (tiene('evaluacion_vacia')) return 'Pon al menos una nota antes de firmar.';
  if (tiene('texto_demasiado_largo')) return 'Un texto pasa de 600 caracteres. Acórtalo.';
  if (tiene('posicion_requerida')) return 'Elige la posición del deportista.';
  if (tiene('periodo_ya_existe')) return 'Ya existe una evaluación de este deportista en el periodo. Recarga.';
  return 'No se pudo guardar. Inténtalo de nuevo.';
}

export function esConflictoDeVersion(e: unknown): boolean {
  return String((e as { message?: string } | null)?.message ?? e ?? '').includes('version_conflict');
}

// ---------------------------------------------------------------------------
// Serializador de guardados: uno en vuelo por deportista, lo último gana
// ---------------------------------------------------------------------------
/**
 * Guardar mientras el entrenador mueve sliders manda varias peticiones seguidas; cada una usa la
 * `version` de la anterior. Si dos van en paralelo, la segunda choca con `version_conflict` contra
 * SU PROPIA edición. Aquí: por clave, solo una en vuelo; lo que llega mientras tanto se junta y
 * se manda al final con la versión ya actualizada (el `armar` se evalúa al enviar, no al encolar).
 */
export function crearSerializador<R>(
  enviar: (clave: string) => Promise<R>,
  alTerminar: (clave: string, r: R) => void,
  alFallar: (clave: string, e: unknown) => void,
) {
  const enVuelo = new Set<string>();
  const pendiente = new Set<string>();
  async function correr(clave: string) {
    enVuelo.add(clave);
    try {
      do {
        pendiente.delete(clave);
        try {
          alTerminar(clave, await enviar(clave));
        } catch (e) {
          pendiente.delete(clave);
          alFallar(clave, e);
          return;
        }
      } while (pendiente.has(clave));
    } finally {
      enVuelo.delete(clave);
    }
  }
  return {
    pedir(clave: string) {
      if (enVuelo.has(clave)) { pendiente.add(clave); return; }
      void correr(clave);
    },
    ocupado: (clave: string) => enVuelo.has(clave),
    /** Espera a que no quede nada en vuelo ni pendiente (para firmar justo después de editar). */
    async vaciar(clave: string) {
      while (enVuelo.has(clave) || pendiente.has(clave)) await new Promise((r) => setTimeout(r, 15));
    },
  };
}

// ---------------------------------------------------------------------------
// Periodos del equipo
// ---------------------------------------------------------------------------
export interface PeriodoLista {
  id: string; nombre: string; tipo: string; inicio: string; fin: string;
  ventana_abre: string; ventana_cierra: string; califica: boolean; estado: 'abierto' | 'cerrado';
}

/**
 * Qué periodo abrir primero: el abierto cuya ventana de calificación incluye hoy; si no hay,
 * el abierto más reciente que ya empezó; si no, el primero de la lista (orden: más nuevo primero).
 * Fechas `YYYY-MM-DD`: se comparan como texto.
 */
export function periodoPorDefecto(periodos: PeriodoLista[], hoy: string): PeriodoLista | null {
  if (periodos.length === 0) return null;
  const abiertos = periodos.filter((p) => p.estado === 'abierto');
  const enVentana = abiertos.find((p) => p.ventana_abre <= hoy && hoy <= p.ventana_cierra);
  if (enVentana) return enVentana;
  const empezado = abiertos.filter((p) => p.inicio <= hoy).sort((a, b) => (a.inicio < b.inicio ? 1 : -1))[0];
  return empezado ?? periodos[0];
}

export type EstadoVentana = 'cerrado' | 'antes' | 'abierta' | 'vencida';

/** ¿Toca calificar ahora? La ventana no bloquea (el entrenador puede adelantarse): solo informa. */
export function estadoVentana(p: Pick<PeriodoLista, 'estado' | 'ventana_abre' | 'ventana_cierra'>, hoy: string): EstadoVentana {
  if (p.estado === 'cerrado') return 'cerrado';
  if (hoy < p.ventana_abre) return 'antes';
  if (hoy > p.ventana_cierra) return 'vencida';
  return 'abierta';
}
