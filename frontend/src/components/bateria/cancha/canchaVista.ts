/**
 * Cancha de la batería — lo que ACORTA la pantalla (modelo puro, sin React ni red):
 * grupos plegables con su avance, «Seguir donde ibas», «Solo los que faltan» y la
 * vista compacta (una línea por deportista). Lo prueba canchaVista.test.ts.
 *
 * Preferencias en localStorage SIEMPRE con el id del usuario en la clave: el mismo
 * teléfono lo comparten entrenadores (docs/gotchas-tecnicos.md, localStorage entre usuarios).
 */
import type { Evaluado, GrupoPrueba, Posicion, Prueba } from '@/lib/bateria/types';
import { aplicabilidad, claveDe, tieneDato, type CapturaFila, type DatosPersona } from './canchaModel';

// ---------------------------------------------------------------- avance por grupo

export interface Progreso { anotados: number; total: number }

/** Una prueba está «lista» cuando todos los que la hacen la tienen anotada. */
export const pruebaLista = (p: Progreso) => p.total > 0 && p.anotados === p.total;

/** «4 de 6 listas»: cuenta solo las pruebas que alguien hace. */
export function avanceGrupo(progresos: Progreso[]): { listas: number; total: number } {
  const conGente = progresos.filter((p) => p.total > 0);
  return { listas: conGente.filter(pruebaLista).length, total: conGente.length };
}

export function textoAvanceGrupo(a: { listas: number; total: number }): string {
  if (a.total === 0) return 'Nadie las hace';
  if (a.listas === a.total) return a.total === 1 ? 'Lista' : 'Todas listas';
  return `${a.listas} de ${a.total} ${a.total === 1 ? 'lista' : 'listas'}`;
}

/**
 * Qué grupo arranca abierto: el de la última prueba usada si aún le falta algo;
 * si no, el primero con algo pendiente; si todo está listo, el de la última prueba
 * (o ninguno). Siempre UNO como máximo: el menú corto es la idea.
 */
export function grupoAbiertoInicial(
  grupos: { grupo: GrupoPrueba; pendiente: boolean }[],
  grupoUltima: GrupoPrueba | null,
): GrupoPrueba | null {
  const ultima = grupoUltima ? grupos.find((g) => g.grupo === grupoUltima) : undefined;
  if (ultima?.pendiente) return ultima.grupo;
  const primero = grupos.find((g) => g.pendiente);
  if (primero) return primero.grupo;
  return ultima?.grupo ?? null;
}

// ---------------------------------------------------------------- lista de una prueba

/** ¿A esta persona le falta esta prueba? (no la hace = no le falta; sin posición = le falta). */
export function faltaEnPrueba(prueba: Prueba, datos: DatosPersona | undefined, captura: CapturaFila | undefined): boolean {
  if (aplicabilidad(prueba, datos?.posicionKey ?? null) === 'no_aplica') return false;
  return !tieneDato(captura?.valores);
}

/**
 * «Solo los que faltan». `retener` = los que se tocaron en esta pasada: no se esconden
 * apenas se anota el primer número (la fila desaparecería debajo del dedo).
 */
export function filtrarFaltantes<T extends Pick<Evaluado, 'subject_type' | 'subject_id'>>(
  lista: T[],
  falta: (k: string) => boolean,
  retener: ReadonlySet<string>,
): T[] {
  return lista.filter((e) => {
    const k = claveDe(e);
    return falta(k) || retener.has(k);
  });
}

/** El siguiente pendiente DESPUÉS del actual en el orden de la lista (da la vuelta). null = no queda nadie. */
export function siguientePendiente(claves: string[], actual: string | null, falta: (k: string) => boolean): string | null {
  const n = claves.length;
  if (n === 0) return null;
  const i = actual ? claves.indexOf(actual) : -1;
  for (let paso = 1; paso <= n; paso++) {
    const k = claves[(i + paso + n) % n];
    if (k !== actual && falta(k)) return k;
  }
  return null;
}

export type ModoVista = 'compacta' | 'completa';

/** Lo que eligió el usuario manda; si nunca eligió, compacta cuando la lista pasa de 8. */
export const UMBRAL_COMPACTA = 8;
export function modoVistaInicial(guardado: string | null, cuantos: number): ModoVista {
  if (guardado === 'compacta' || guardado === 'completa') return guardado;
  return cuantos > UMBRAL_COMPACTA ? 'compacta' : 'completa';
}

/** Lo que bloquea el nivel o el guardado, visible también en la línea compacta. */
export type AvisoLinea = 'error' | 'falta_posicion' | 'falta_sexo' | null;
export function avisoLinea(a: {
  prueba: Prueba;
  datos: DatosPersona;
  hayError: boolean;
  cerrado: boolean;
}): AvisoLinea {
  if (a.hayError) return 'error';
  const ap = aplicabilidad(a.prueba, a.datos.posicionKey);
  if (ap === 'no_aplica') return null;
  if (a.cerrado) return null;
  if (ap === 'falta_posicion') return 'falta_posicion';
  if (!a.datos.sexo) return 'falta_sexo';
  return null;
}

export const TEXTO_AVISO: Record<Exclude<AvisoLinea, null>, string> = {
  error: 'No se guardó',
  falta_posicion: 'Falta posición',
  falta_sexo: '¿Hombre o mujer?',
};

/** Sigla corta de la posición («PAS»); si no hay sigla, el nombre. */
export function siglaPosicion(posiciones: Posicion[], key: string | null | undefined): string | null {
  if (!key) return null;
  const p = posiciones.find((x) => x.position_key === key);
  return p?.sigla || p?.nombre || key;
}

// ---------------------------------------------------------------- preferencias (localStorage)

const usuarioDe = (userId: string | null | undefined) => userId || 'anon';
export const claveUltimaPrueba = (userId: string | null | undefined, jornadaId: string) =>
  `sm.bateria.ultima.${usuarioDe(userId)}.${jornadaId}`;
export const claveSoloFaltan = (userId: string | null | undefined) => `sm.bateria.soloFaltan.${usuarioDe(userId)}`;
export const claveModoVista = (userId: string | null | undefined) => `sm.bateria.vista.${usuarioDe(userId)}`;

type Almacen = Pick<Storage, 'getItem' | 'setItem'>;
const almacenDefecto = (): Almacen | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

/** Lee sin romper (modo privado, cuota llena, sin window). */
export function leerPref(clave: string, almacen: Almacen | null = almacenDefecto()): string | null {
  try {
    return almacen?.getItem(clave) ?? null;
  } catch {
    return null;
  }
}

export function guardarPref(clave: string, valor: string, almacen: Almacen | null = almacenDefecto()): void {
  try {
    almacen?.setItem(clave, valor);
  } catch {
    /* sin almacenamiento: la preferencia vive solo en esta visita */
  }
}
