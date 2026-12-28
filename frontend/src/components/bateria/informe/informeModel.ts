/**
 * Informe del deportista (spec bateria-de-pruebas §7.3) — modelo PURO.
 *
 * Arma el contenido de la hoja «Ficha» del Excel a partir de un resultado, sus
 * mediciones y el catálogo de pruebas, y lo compara con el resultado CERRADO
 * anterior del mismo sujeto (§4.6 «Progreso»: se calcula al leer, no se guarda).
 *
 * Sin catálogo (la RLS de F1 no deja a la familia leer bateria_pruebas ni
 * bateria_jornadas) el informe NO se rompe: cada medición se describe con la
 * plantilla conocida de la batería de Monster o, si la clave es otra, con una
 * inferencia honesta (grupo por el tipo de nivel, nombre a partir de la clave).
 */
import type {
  Calificacion, GrupoPrueba, Medicion, Nivel, Prueba, Resultado,
} from '@/lib/bateria/types';
import { pct } from '@/lib/bateria/calculo';

export type Unidad = Prueba['unidad'];

/** Lo mínimo de una prueba que necesita el informe. */
export interface PruebaInfo {
  clave: string;
  nombre: string;
  grupo: GrupoPrueba;
  unidad: Unidad;
  orden: number;
  aplica_a: string[] | null;
  calculo: Prueba['calculo'] | null;
}

/**
 * Plantilla de la batería de Monster (siembra de 20261203154948). Solo se usa
 * cuando el catálogo no se pudo leer (familia): nunca pisa lo que trae la base.
 */
const PLANTILLA: Record<string, Omit<PruebaInfo, 'clave'>> = {
  saque: { nombre: 'Saque con dirección', grupo: 'tecnica', unidad: '%', orden: 1, aplica_a: null, calculo: 'aciertos' },
  recepcion: { nombre: 'Recepción', grupo: 'tecnica', unidad: '%', orden: 2, aplica_a: null, calculo: 'calidad_ponderada' },
  armado: { nombre: 'Armado', grupo: 'tecnica', unidad: '%', orden: 3, aplica_a: ['armador'], calculo: 'aciertos' },
  levantada: { nombre: 'Levantada', grupo: 'tecnica', unidad: '%', orden: 4, aplica_a: ['punta', 'central', 'opuesto', 'libero', 'sin_posicion'], calculo: 'calidad_ponderada' },
  ataque: { nombre: 'Ataque', grupo: 'tecnica', unidad: '%', orden: 5, aplica_a: ['armador', 'punta', 'central', 'opuesto', 'sin_posicion'], calculo: 'aciertos' },
  defensa: { nombre: 'Defensa', grupo: 'tecnica', unidad: '%', orden: 6, aplica_a: null, calculo: 'calidad_ponderada' },
  abdominales: { nombre: 'Abdominales (1 min)', grupo: 'fisica', unidad: 'rep', orden: 7, aplica_a: null, calculo: 'repeticiones' },
  flexiones: { nombre: 'Flexiones de brazos (1 min)', grupo: 'fisica', unidad: 'rep', orden: 8, aplica_a: null, calculo: 'repeticiones' },
  lumbares: { nombre: 'Lumbares (1 min)', grupo: 'fisica', unidad: 'rep', orden: 9, aplica_a: null, calculo: 'repeticiones' },
  sentadillas: { nombre: 'Sentadillas (1 min)', grupo: 'fisica', unidad: 'rep', orden: 10, aplica_a: null, calculo: 'repeticiones' },
  flexibilidad: { nombre: 'Flexibilidad', grupo: 'fisica', unidad: 'cm', orden: 11, aplica_a: null, calculo: 'mejor_intento' },
  estatura: { nombre: 'Estatura', grupo: 'medida', unidad: 'cm', orden: 12, aplica_a: null, calculo: 'medida' },
  alcance: { nombre: 'Alcance', grupo: 'medida', unidad: 'cm', orden: 13, aplica_a: null, calculo: 'medida' },
  salto_estatico: { nombre: 'Salto estático', grupo: 'medida', unidad: 'cm', orden: 14, aplica_a: null, calculo: 'diferencia' },
  salto_carrera: { nombre: 'Salto con carrera', grupo: 'medida', unidad: 'cm', orden: 15, aplica_a: null, calculo: 'diferencia' },
};

/** 'salto_carrera' → 'Salto carrera'. */
export function humanizarClave(clave: string): string {
  const t = clave.replace(/[_-]+/g, ' ').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Prueba';
}

/** Describe una medición cuya prueba no está en el catálogo. */
export function inferirPrueba(m: Pick<Medicion, 'prueba_clave' | 'nivel' | 'valor' | 'derivado'>): PruebaInfo {
  const conocida = PLANTILLA[m.prueba_clave];
  if (conocida) return { clave: m.prueba_clave, ...conocida };
  let grupo: GrupoPrueba;
  if (m.nivel === null || m.nivel === undefined) grupo = 'medida';
  else if (m.nivel === 'sin_baremo' || m.nivel === 'falta_datos') grupo = 'fisica';
  else if (m.valor !== null && m.valor >= 0 && m.valor <= 1 && m.derivado === null) grupo = 'tecnica';
  else grupo = 'fisica';
  return {
    clave: m.prueba_clave,
    nombre: humanizarClave(m.prueba_clave),
    grupo,
    unidad: grupo === 'tecnica' ? '%' : grupo === 'medida' ? 'cm' : 'rep',
    orden: 1000,
    aplica_a: null,
    calculo: null,
  };
}

/** Catálogo: lo de la base manda; lo que falte se completa con la plantilla o la inferencia. */
export function catalogo(pruebas: Prueba[], mediciones: Medicion[]): Map<string, PruebaInfo> {
  const mapa = new Map<string, PruebaInfo>();
  for (const p of pruebas) {
    if (p.activo === false) continue;
    mapa.set(p.clave, {
      clave: p.clave, nombre: p.nombre, grupo: p.grupo, unidad: p.unidad, orden: p.orden,
      aplica_a: p.aplica_a, calculo: p.calculo,
    });
  }
  for (const m of mediciones) if (!mapa.has(m.prueba_clave)) mapa.set(m.prueba_clave, inferirPrueba(m));
  return mapa;
}

export function esSalto(p: PruebaInfo): boolean {
  return p.calculo === 'diferencia' || /^salto/.test(p.clave);
}

/** ¿La prueba le toca a la posición? Sin posición, solo las que no dependen de ella. */
export function aplicaAPosicion(p: Pick<PruebaInfo, 'aplica_a'>, posicionKey: string | null): boolean {
  if (!p.aplica_a) return true;
  return !!posicionKey && p.aplica_a.includes(posicionKey);
}

// ---------------------------------------------------------------- formato

function numeroCorto(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1).replace('.', ',');
}

const UNIDAD_TEXTO: Record<Unidad, string> = { '%': '%', rep: 'rep', cm: 'cm', s: 's', kg: 'kg', m: 'm' };

/** «70 %», «32 rep», «45 cm», «—». */
export function formatearValor(valor: number | null | undefined, unidad: Unidad): string {
  if (valor === null || valor === undefined || Number.isNaN(valor)) return '—';
  if (unidad === '%') return pct(valor);
  return `${numeroCorto(valor)} ${UNIDAD_TEXTO[unidad] ?? unidad}`;
}

// ---------------------------------------------------------------- progreso

export type Flecha = 'sube' | 'baja' | 'igual';

export interface Progreso {
  anterior: number;
  actual: number;
  delta: number;
  flecha: Flecha;
}

const EPS = 1e-6;

/** Compara dos valores de la misma prueba. Más es mejor en todas las de la batería. */
export function compararValores(actual: number | null | undefined, anterior: number | null | undefined): Progreso | null {
  if (actual === null || actual === undefined || anterior === null || anterior === undefined) return null;
  if (Number.isNaN(actual) || Number.isNaN(anterior)) return null;
  const delta = actual - anterior;
  return { anterior, actual, delta, flecha: Math.abs(delta) < EPS ? 'igual' : delta > 0 ? 'sube' : 'baja' };
}

/** «+10 pts», «−3 rep», «igual». En % la diferencia va en puntos. */
export function textoProgreso(p: Progreso | null, unidad: Unidad): string {
  if (!p) return '';
  if (p.flecha === 'igual') return 'Igual';
  const signo = p.delta > 0 ? '+' : '−';
  const abs = Math.abs(p.delta);
  if (unidad === '%') return `${signo}${numeroCorto(abs * 100)} pts`;
  return `${signo}${numeroCorto(abs)} ${UNIDAD_TEXTO[unidad] ?? unidad}`;
}

/** Resultados cerrados, del más reciente al más antiguo. */
export function cerrados(resultados: Resultado[]): Resultado[] {
  return resultados
    .filter((r) => r.estado === 'cerrado')
    .sort((a, b) => b.fecha_prueba.localeCompare(a.fecha_prueba) || (b.cerrado_en ?? '').localeCompare(a.cerrado_en ?? ''));
}

/**
 * El último resultado CERRADO del mismo sujeto en una jornada ANTERIOR. Si se
 * conoce la batería de cada jornada, tiene que ser la misma batería (aunque
 * cambie la versión). Nunca la misma jornada.
 */
export function resultadoAnterior(
  resultados: Resultado[],
  actual: Resultado,
  bateriaDeJornada?: (jornadaId: string) => string | null | undefined,
): Resultado | null {
  const bat = bateriaDeJornada?.(actual.jornada_id) ?? null;
  const candidatos = cerrados(resultados).filter((r) => {
    if (r.id === actual.id || r.jornada_id === actual.jornada_id) return false;
    if (r.subject_type !== actual.subject_type || r.subject_id !== actual.subject_id) return false;
    if (r.fecha_prueba > actual.fecha_prueba) return false;
    if (r.fecha_prueba === actual.fecha_prueba && (r.cerrado_en ?? '') >= (actual.cerrado_en ?? '')) return false;
    if (bat) {
      const otra = bateriaDeJornada?.(r.jornada_id) ?? null;
      if (otra && otra !== bat) return false;
    }
    return true;
  });
  return candidatos[0] ?? null;
}

/**
 * Ids de las jornadas que el informe necesita leer (nombres de las pruebas por batería y
 * progreso entre jornadas). Familia: solo las de resultados CERRADOS (F2c: la RLS le deja
 * leer esas). Staff: todas menos las anuladas. Únicos y ordenados (clave de caché estable).
 */
export function jornadaIdsDelInforme(resultados: Resultado[], modo: 'familia' | 'staff'): string[] {
  const lista = resultados.filter((r) => r.estado !== 'anulado' && (modo === 'staff' || r.estado === 'cerrado'));
  return [...new Set(lista.map((r) => r.jornada_id).filter(Boolean))].sort();
}

// ---------------------------------------------------------------- informe

interface FilaBase {
  clave: string;
  nombre: string;
  unidad: Unidad;
  observacion: string | null;
  progreso: Progreso | null;
  /** Le tocaba y no la hizo (o quedó sin número). */
  ausente: boolean;
}

export interface FilaTecnica extends FilaBase {
  pctBien: number | null;
  pctMal: number | null;
  calificacion: Calificacion | null;
}

export interface FilaFisica extends FilaBase {
  valor: number | null;
  nivel: Nivel | null;
  /** Flexiones: el nivel sale de FITNESSGRAM con ritmo; aquí es 1 minuto libre (R3). */
  orientativo: boolean;
}

export interface FilaMedida extends FilaBase {
  valor: number | null;
  /** Alcance: sobre la estatura · salto: la marca que tocó. */
  derivado: number | null;
  esSalto: boolean;
}

export interface InformeArmado {
  resultado: Resultado;
  anterior: Resultado | null;
  tecnicas: FilaTecnica[];
  fisicas: FilaFisica[];
  medidas: FilaMedida[];
  fortalezas: string[];
  aMejorar: string[];
  progresoTecnico: Progreso | null;
  progresoFisico: Progreso | null;
  /** Hay al menos una prueba con flecha. */
  hayProgreso: boolean;
}

const CALIF: ReadonlyArray<Nivel> = ['alto', 'medio', 'bajo'];

export function armarInforme(a: {
  resultado: Resultado;
  /** Mediciones de este resultado y (si hay) del anterior; se filtran por resultado_id. */
  mediciones: Medicion[];
  pruebas: Prueba[];
  anterior?: Resultado | null;
}): InformeArmado {
  const { resultado } = a;
  const anterior = a.anterior ?? null;
  const propias = a.mediciones.filter((m) => m.resultado_id === resultado.id);
  const previas = anterior ? a.mediciones.filter((m) => m.resultado_id === anterior.id) : [];
  const cat = catalogo(a.pruebas, propias);
  const porClave = new Map(propias.map((m) => [m.prueba_clave, m]));
  const previaPorClave = new Map(previas.map((m) => [m.prueba_clave, m]));

  const pruebasDelInforme = [...cat.values()]
    .filter((p) => porClave.has(p.clave) || aplicaAPosicion(p, resultado.posicion_key))
    // Sin catálogo real (familia), lo no medido no se lista como ausente: no se sabe si le tocaba.
    .filter((p) => porClave.has(p.clave) || a.pruebas.some((x) => x.clave === p.clave))
    .sort((x, y) => x.orden - y.orden || x.clave.localeCompare(y.clave));

  const tecnicas: FilaTecnica[] = [];
  const fisicas: FilaFisica[] = [];
  const medidas: FilaMedida[] = [];

  for (const p of pruebasDelInforme) {
    const m = porClave.get(p.clave);
    const valor = m?.valor ?? null;
    const base: FilaBase = {
      clave: p.clave,
      nombre: p.nombre,
      unidad: p.unidad,
      observacion: m?.observacion?.trim() || null,
      progreso: compararValores(valor, previaPorClave.get(p.clave)?.valor ?? null),
      ausente: valor === null,
    };
    if (p.grupo === 'tecnica') {
      const nivel = m?.nivel && CALIF.includes(m.nivel) ? (m.nivel as Calificacion) : null;
      tecnicas.push({ ...base, pctBien: valor, pctMal: valor === null ? null : Math.max(0, 1 - valor), calificacion: nivel });
    } else if (p.grupo === 'fisica') {
      const nivel = m?.nivel ?? null;
      fisicas.push({
        ...base, valor, nivel,
        orientativo: p.clave === 'flexiones' && !!nivel && CALIF.includes(nivel),
      });
    } else {
      medidas.push({ ...base, valor, derivado: m?.derivado ?? null, esSalto: esSalto(p) });
    }
  }

  const progresoTecnico = compararValores(resultado.pct_tecnico, anterior?.pct_tecnico ?? null);
  const progresoFisico = compararValores(resultado.pct_fisico, anterior?.pct_fisico ?? null);
  const hayProgreso = [...tecnicas, ...fisicas, ...medidas].some((f) => f.progreso) || !!progresoTecnico || !!progresoFisico;

  return {
    resultado,
    anterior,
    tecnicas,
    fisicas,
    medidas,
    fortalezas: resultado.resumen?.fortalezas ?? [],
    aMejorar: resultado.resumen?.a_mejorar ?? [],
    progresoTecnico,
    progresoFisico,
    hayProgreso,
  };
}

/** «Nivel» de una fila física en palabras. */
export function textoNivelFisico(f: Pick<FilaFisica, 'nivel' | 'ausente'>): string {
  if (f.ausente) return 'No la hizo';
  switch (f.nivel) {
    case 'alto': return 'ALTO';
    case 'medio': return 'MEDIO';
    case 'bajo': return 'BAJO';
    case 'sin_baremo': return 'Sin baremo · se mide su progreso';
    case 'falta_datos': return 'Falta edad o sexo para el nivel';
    default: return '—';
  }
}

/** Título de una jornada para el selector: su nombre, o la fecha si no se puede leer. */
export function tituloJornada(nombre: string | null | undefined, fechaPrueba: string): string {
  if (nombre?.trim()) return nombre.trim();
  return `Pruebas del ${formatearFecha(fechaPrueba)}`;
}

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** '2026-12-04' → '4 dic 2026'. */
export function formatearFecha(iso: string | null | undefined): string {
  if (!iso) return '';
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!a || !m || !d) return iso;
  return `${d} ${MESES_CORTOS[m - 1]} ${a}`;
}

/** Ruta del PDF individual en el BFF (spec §8.1): GET con la sesión. */
export function rutaPdfResultado(resultadoId: string): string {
  return `/api/v1/bateria/resultados/${resultadoId}/pdf`;
}

/** Clases del semáforo (spec §3.5): SOLO para ALTO / MEDIO / BAJO. */
export const SEMAFORO: Record<'alto' | 'medio' | 'bajo', string> = {
  alto: 'bg-green-100 text-green-800 ring-green-600/20 dark:bg-green-950/60 dark:text-green-300',
  medio: 'bg-amber-100 text-amber-900 ring-amber-600/20 dark:bg-amber-950/60 dark:text-amber-300',
  bajo: 'bg-red-100 text-red-800 ring-red-600/20 dark:bg-red-950/60 dark:text-red-300',
};
