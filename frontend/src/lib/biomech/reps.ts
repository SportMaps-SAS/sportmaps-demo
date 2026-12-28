/**
 * reps.ts — detección de repeticiones para SportMaps Body (M1 de
 * docs/specs/body-analisis-por-repeticion-multideporte.md).
 *
 * Funciones PURAS: reciben una serie de tiempo y devuelven repeticiones. Sin React, sin red,
 * sin video (cumple G-IMAGEN: solo trabaja con coordenadas de pose calculadas en el dispositivo).
 *
 * Convención de la señal guía `s(t)`: el valor SUBE hacia el punto extremo de la repetición.
 *   - sentadilla / hack squat: s = altura de cadera hacia abajo  → 'hip_down'
 *   - press / push press:      s = muñeca hacia arriba (lockout)  → 'wrist_up'
 *   - peso muerto, dominada:   s = cadera hacia arriba (cierre)   → 'hip_up'
 *   - flexión de pecho:        s = hombros hacia abajo (fondo)    → 'shoulder_down'
 * El «pico» de cada repetición es ese extremo; las fases se miden hacia y desde el pico.
 *
 * Honestidad: si la señal es plana, ruidosa o está cortada, el resultado trae `reliable: false`
 * y un motivo. NUNCA se inventan repeticiones para que el número parezca completo.
 */
import type { PoseSample } from './volleyball';

// ── Tipos ─────────────────────────────────────────────────────────────────────
export interface SignalPoint { t: number; v: number | null }

export interface Rep {
  /** 1..n en orden. */
  index: number;
  startT: number;
  peakT: number;
  endT: number;
  /** Excursión de la repetición (mismas unidades que la señal). */
  amplitude: number;
  /** Del inicio del movimiento (10 % del rango) a llegar al 90 % de la excursión: descenso en sentadilla, empuje en press. */
  toPeakS: number;
  /** Tiempo sostenido en el extremo (≥ 90 % de la excursión): fondo o lockout. */
  holdS: number;
  /** De salir del extremo (90 %) a volver al 10 %: subida en sentadilla, bajada en press. */
  fromPeakS: number;
}

export interface SegmentResult {
  reps: Rep[];
  /** 0..1. Combina cobertura de datos, relación señal/ruido y regularidad entre repeticiones. */
  confidence: number;
  /** true solo si hay al menos una repetición y la confianza alcanza el mínimo. */
  reliable: boolean;
  /** Presente cuando no es confiable: por qué. */
  reason?: 'sin_datos' | 'senal_plana' | 'sin_repeticiones' | 'baja_confianza';
  /** Ruido estimado de la señal (desviación estándar del residuo). */
  noise: number;
  /** Rango de la señal suavizada (p95 − p5). */
  range: number;
  /** Repetición a medias al final del clip (no se cuenta). */
  incompleteAtEnd: boolean;
}

export interface SegmentOptions {
  /** Excursión mínima absoluta para considerar que hay movimiento (unidades de la señal). */
  minRange?: number;
  /** Ventana de suavizado en segundos. */
  smoothS?: number;
  /** Duración mínima y máxima de una repetición, en segundos. */
  minRepS?: number;
  maxRepS?: number;
  /** Umbrales de histéresis como fracción del rango (low < high). */
  lowFrac?: number;
  highFrac?: number;
  /** Hueco máximo (s) que se rellena por interpolación. */
  maxGapS?: number;
  /** Confianza mínima para `reliable`. */
  minConfidence?: number;
}

const DEFAULTS: Required<SegmentOptions> = {
  minRange: 0.05, // 5 % de la altura de la imagen, en coordenadas normalizadas
  smoothS: 0.15,
  minRepS: 0.8,
  maxRepS: 15,
  lowFrac: 0.25,
  highFrac: 0.6,
  maxGapS: 0.5,
  minConfidence: 0.6,
};

// ── Señales guía desde la pose ────────────────────────────────────────────────
export type GuideKind = 'hip_down' | 'wrist_up' | 'hip_up' | 'shoulder_down';

const MIN_VIS = 0.5;

function meanY(lms: PoseSample['lms'], a: number, b: number): number | null {
  const pa = lms[a], pb = lms[b];
  const oka = !!pa && (pa.visibility ?? 1) >= MIN_VIS;
  const okb = !!pb && (pb.visibility ?? 1) >= MIN_VIS;
  if (oka && okb) return (pa.y + pb.y) / 2;
  if (oka) return pa.y;
  if (okb) return pb.y;
  return null;
}

/** Construye la señal guía (el valor sube hacia el extremo) a partir de cuadros de pose. */
export function guideSignal(samples: PoseSample[], kind: GuideKind): SignalPoint[] {
  return samples.map(s => {
    const idx: [number, number] = kind === 'wrist_up' ? [15, 16] : kind === 'shoulder_down' ? [11, 12] : [23, 24];
    const y = meanY(s.lms, idx[0], idx[1]);
    if (y === null) return { t: s.t, v: null };
    // y crece hacia abajo en la imagen: bajar cadera = y sube; subir muñeca/cadera = −y sube.
    return { t: s.t, v: kind === 'hip_down' || kind === 'shoulder_down' ? y : -y };
  });
}

// ── Utilidades numéricas ──────────────────────────────────────────────────────
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[i];
}

/** Rellena huecos de hasta `maxGapS` por interpolación lineal; los más largos quedan en null. */
function fillGaps(pts: SignalPoint[], maxGapS: number): Array<number | null> {
  const out: Array<number | null> = pts.map(p => p.v);
  let i = 0;
  while (i < pts.length) {
    if (out[i] !== null) { i++; continue; }
    let j = i;
    while (j < pts.length && out[j] === null) j++;
    const left = i - 1, right = j;
    if (left >= 0 && right < pts.length && pts[right].t - pts[left].t <= maxGapS) {
      const a = out[left] as number, b = out[right] as number;
      const span = pts[right].t - pts[left].t || 1;
      for (let k = i; k < j; k++) out[k] = a + (b - a) * ((pts[k].t - pts[left].t) / span);
    }
    i = j;
  }
  return out;
}

/** Media móvil centrada por tiempo; ignora nulos. */
function smooth(pts: SignalPoint[], vals: Array<number | null>, windowS: number): Array<number | null> {
  const half = windowS / 2;
  const out: Array<number | null> = new Array(pts.length).fill(null);
  let lo = 0, hi = 0;
  for (let i = 0; i < pts.length; i++) {
    while (pts[lo].t < pts[i].t - half) lo++;
    while (hi < pts.length && pts[hi].t <= pts[i].t + half) hi++;
    let sum = 0, n = 0;
    for (let k = lo; k < hi; k++) { const v = vals[k]; if (v !== null) { sum += v; n++; } }
    out[i] = vals[i] === null ? null : (n ? sum / n : null);
  }
  return out;
}

// ── Segmentación ──────────────────────────────────────────────────────────────
export function segmentReps(points: SignalPoint[], options: SegmentOptions = {}): SegmentResult {
  const o = { ...DEFAULTS, ...options };
  const empty = (reason: SegmentResult['reason'], extra: Partial<SegmentResult> = {}): SegmentResult => ({
    reps: [], confidence: 0, reliable: false, reason, noise: 0, range: 0, incompleteAtEnd: false, ...extra,
  });

  const pts = points.filter(p => Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
  if (pts.length < 8) return empty('sin_datos');
  const valid = pts.filter(p => p.v !== null).length;
  const coverage = valid / pts.length;
  if (valid < 8) return empty('sin_datos');

  const filled = fillGaps(pts, o.maxGapS);
  const sm = smooth(pts, filled, o.smoothS);

  const smVals = sm.filter((v): v is number => v !== null).sort((a, b) => a - b);
  const lo5 = percentile(smVals, 0.05), hi95 = percentile(smVals, 0.95);
  const range = hi95 - lo5;

  // Ruido: desviación estándar de (crudo − suavizado) donde hay ambos.
  let rs = 0, rn = 0;
  for (let i = 0; i < pts.length; i++) {
    const raw = pts[i].v, s = sm[i];
    if (raw !== null && s !== null) { rs += (raw - s) ** 2; rn++; }
  }
  const noise = rn ? Math.sqrt(rs / rn) : 0;

  if (range < o.minRange) return empty('senal_plana', { range, noise });

  const lowT = lo5 + range * o.lowFrac;
  const highT = lo5 + range * o.highFrac;

  // Máquina de estados con histéresis.
  const reps: Rep[] = [];
  let armed = false;      // hubo un valle por debajo de `low`
  let inRep = false;
  let startIdx = -1;      // última muestra ≤ low antes de subir
  let lastLowIdx = -1;
  let peakIdx = -1, peakVal = -Infinity;
  let incompleteAtEnd = false;

  const close = (endIdx: number) => {
    // Las fases siguen la convención de tiempo de subida: inicio = última vez en ≤ 10 % del rango
    // global, extremo = primera/última vez en ≥ 90 % de la excursión de ESTA repetición.
    const base = lo5 + range * 0.1;
    let sIdx = startIdx;
    while (sIdx < peakIdx && (sm[sIdx + 1] === null || (sm[sIdx + 1] as number) <= base)) sIdx++;
    let eIdx = endIdx;
    while (eIdx > peakIdx && (sm[eIdx - 1] === null || (sm[eIdx - 1] as number) <= base)) eIdx--;

    const startT = pts[sIdx].t, endT = pts[eIdx].t, peakT = pts[peakIdx].t;
    const dur = endT - startT;
    if (dur < o.minRepS || dur > o.maxRepS) return;

    const amp = peakVal - lo5;
    const top = lo5 + amp * 0.9;
    let up90 = peakIdx, down90 = peakIdx;
    for (let k = sIdx; k <= peakIdx; k++) { const v = sm[k]; if (v !== null && v >= top) { up90 = k; break; } }
    for (let k = eIdx; k >= peakIdx; k--) { const v = sm[k]; if (v !== null && v >= top) { down90 = k; break; } }

    reps.push({
      index: reps.length + 1, startT, peakT, endT, amplitude: amp,
      toPeakS: pts[up90].t - startT,
      holdS: Math.max(0, pts[down90].t - pts[up90].t),
      fromPeakS: endT - pts[down90].t,
    });
  };

  for (let i = 0; i < pts.length; i++) {
    const v = sm[i];
    if (v === null) continue;
    if (!inRep) {
      if (v <= lowT) { armed = true; lastLowIdx = i; }
      else if (armed && v >= highT) {
        inRep = true; startIdx = lastLowIdx; peakIdx = i; peakVal = v;
      }
    } else {
      if (v > peakVal) { peakVal = v; peakIdx = i; }
      if (v <= lowT) { close(i); inRep = false; armed = true; lastLowIdx = i; peakVal = -Infinity; }
    }
  }
  if (inRep) incompleteAtEnd = true; // quedó arriba al terminar el clip: no se cuenta

  if (reps.length === 0) return empty('sin_repeticiones', { range, noise, incompleteAtEnd });

  // Confianza: cobertura de datos × relación señal/ruido × regularidad entre repeticiones.
  const snr = noise > 0 ? range / (noise * 8) : 1;
  const snrScore = Math.max(0, Math.min(1, snr));
  let regularity = 1;
  if (reps.length >= 3) {
    const amps = reps.map(r => r.amplitude);
    const mean = amps.reduce((s, x) => s + x, 0) / amps.length;
    const cv = Math.sqrt(amps.reduce((s, x) => s + (x - mean) ** 2, 0) / amps.length) / (mean || 1);
    regularity = Math.max(0, Math.min(1, 1 - cv)); // cv 0 → 1; cv ≥ 1 → 0
  }
  const confidence = Math.round(Math.min(coverage, snrScore, 0.4 + 0.6 * regularity) * 100) / 100;
  const reliable = confidence >= o.minConfidence;

  return {
    reps, confidence, reliable, noise, range, incompleteAtEnd,
    ...(reliable ? {} : { reason: 'baja_confianza' as const }),
  };
}

// ── Métricas derivadas entre repeticiones (M2) ────────────────────────────────
/**
 * Caída de velocidad pico respecto a la repetición 1, en %: positivo = más lenta.
 * Usa la velocidad media hacia el pico (amplitud / tiempo hacia el pico) como aproximación;
 * es RELATIVA (no m/s), válida para comparar repeticiones del mismo set.
 */
export function speedDropPct(reps: Rep[]): number[] {
  if (reps.length === 0) return [];
  const speed = (r: Rep) => (r.toPeakS > 0 ? r.amplitude / r.toPeakS : 0);
  const first = speed(reps[0]);
  return reps.map(r => (first > 0 ? Math.round((1 - speed(r) / first) * 1000) / 10 : 0));
}
