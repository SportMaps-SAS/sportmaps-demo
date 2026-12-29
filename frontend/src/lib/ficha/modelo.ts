/**
 * Ficha del deportista — lógica de PRESENTACIÓN pura (sin React ni red), para probarla sola.
 * Los números ya vienen calculados por el BFF; aquí solo se eligen palabras, signos y series.
 */
import type { Banda, FichaJugador, NivelPrueba, PeriodoFicha } from './types';

export type Tono = 'good' | 'neutral' | 'bad' | 'info';

/** «+10», «−5» (signo menos real), «Igual». null → null (no hay con qué comparar). */
export function textoDelta(n: number | null | undefined): string | null {
  if (n === null || n === undefined) return null;
  if (n === 0) return 'Igual';
  return n > 0 ? `+${n}` : `\u2212${Math.abs(n)}`;
}

export function tonoDelta(n: number | null | undefined): Tono {
  if (n === null || n === undefined || n === 0) return 'neutral';
  return n > 0 ? 'good' : 'bad';
}

export const BANDA_TONO: Record<Banda, Tono> = {
  Inicial: 'neutral', 'En proceso': 'info', Logrado: 'good', Destacado: 'good',
};

export const NIVEL_PRUEBA_TEXTO: Record<NivelPrueba, string> = {
  bajo: 'Bajo', medio: 'Medio', bueno: 'Bueno', excelente: 'Excelente',
};

/** Frase bajo el título según lo que se está mostrando. */
export function textoModo(modo: FichaJugador['modo'], nivel: FichaJugador['nivel']): string {
  switch (modo) {
    case 'firmada': return 'Evaluación firmada por el cuerpo técnico';
    case 'borrador': return nivel === 'familia' ? 'Evaluación en preparación' : 'Borrador: todavía no está firmado y la familia no lo ve';
    case 'calculada': return 'Calculada con las evaluaciones firmadas de este periodo';
    default: return 'Sin evaluar todavía';
  }
}

export function formatoEstadistica(valor: number | null, unidad: string | null): string {
  if (valor === null) return 'Sin datos todavía';
  const n = valor.toLocaleString('es-CO');
  return unidad ? `${n} ${unidad === '%' ? '%' : unidad}` : n;
}

/** «1 abr – 30 jun 2026» */
export function rangoCorto(inicio: string, fin: string): string {
  const f = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return { y, m, d };
  };
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const a = f(inicio), b = f(fin);
  const dia = (x: { m: number; d: number }) => `${x.d} ${MES[x.m - 1]}`;
  return a.y === b.y ? `${dia(a)} – ${dia(b)} ${b.y}` : `${dia(a)} ${a.y} – ${dia(b)} ${b.y}`;
}

/** «15 jul» */
export function fechaCorta(iso: string): string {
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MES[m - 1]}`;
}

/** Periodos del selector: los que califican primero y más recientes arriba. */
export function periodosParaSelector(periodos: PeriodoFicha[]): PeriodoFicha[] {
  return [...periodos].sort((x, y) => (x.inicio < y.inicio ? 1 : x.inicio > y.inicio ? -1 : 0));
}

export interface PuntoRadar { nombre: string; actual: number; anterior: number | null }

/**
 * Radar con DOS periodos superpuestos. El anterior se reconstruye con el delta que da el BFF
 * (anterior = actual − delta). Sin periodo anterior, el radar es de uno solo (anterior = null).
 */
export function datosRadar(f: FichaJugador): PuntoRadar[] {
  const cambio = new Map((f.avance?.cambios ?? []).map((c) => [c.attr_key, c]));
  return f.atributos
    .filter((a) => a.puntaje !== null)
    .map((a) => {
      const c = cambio.get(a.attr_key);
      const d = c?.vs_anterior;
      return { nombre: a.nombre, actual: a.puntaje as number, anterior: d === null || d === undefined ? null : (a.puntaje as number) - d };
    });
}

export function radarTieneAnterior(puntos: PuntoRadar[]): boolean {
  return puntos.some((p) => p.anterior !== null);
}

export interface PuntoLinea { nombre: string; media: number | null; borrador: boolean; actual: boolean }

export function datosLinea(f: FichaJugador): PuntoLinea[] {
  return f.serie.map((s) => ({ nombre: s.nombre, media: s.media, borrador: s.borrador, actual: s.periodo_id === f.periodo?.id }));
}

/** ¿Hay al menos dos puntos con dato para dibujar una evolución? */
export function lineaTieneEvolucion(puntos: PuntoLinea[]): boolean {
  return puntos.filter((p) => p.media !== null).length >= 2;
}

/** Frase del avance de la media: «+10 vs T1 · +20 desde el inicio». */
export function fraseAvanceMedia(f: FichaJugador): string | null {
  const av = f.avance;
  if (!av) return null;
  const partes: string[] = [];
  const a = textoDelta(av.media_vs_anterior);
  if (a && av.anterior) partes.push(`${a} vs ${av.anterior.nombre}`);
  const i = textoDelta(av.media_vs_inicio);
  if (i && av.inicio && av.inicio.periodo_id !== av.anterior?.periodo_id) partes.push(`${i} desde ${av.inicio.nombre}`);
  return partes.length ? partes.join(' · ') : null;
}

/** ¿La ficha trae algo que mostrar? (para ocultarla del todo en la familia). */
export function fichaVacia(f: FichaJugador): boolean {
  return f.modo === 'sin_evaluacion'
    && f.estadisticas.every((e) => e.valor === null || e.valor === 0)
    && f.pruebas.length === 0
    && f.asistencia.total === 0
    && f.historial_manual.length === 0;
}
