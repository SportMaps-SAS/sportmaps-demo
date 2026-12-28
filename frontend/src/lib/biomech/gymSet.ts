/**
 * gymSet.ts — análisis de una serie de gimnasio, repetición por repetición (M1 + M2 de
 * docs/specs/body-analisis-por-repeticion-multideporte.md, fase F1).
 *
 * Funciones PURAS (sin React, sin red, sin video; G-IMAGEN: solo coordenadas de pose).
 * Cubre los analizadores que ya existen: hack_squat, incline_press, row.
 *
 * Salida:
 *   - `metrics`: las métricas de SIEMPRE sobre toda la serie (mismos nombres que usan las
 *     banderas y la línea base del BFF; no cambia nada para quien ya las consume).
 *   - `reps`: una entrada por repetición detectada, con tiempos y las mismas métricas calculadas
 *     solo sobre esa repetición. Si la señal no es confiable, `reps` va vacío y `reason` dice por qué:
 *     nunca se inventan repeticiones.
 */
import type { PoseSample } from './volleyball';
import { guideSignal, segmentReps, speedDropPct, type GuideKind, type SegmentResult } from './reps';

export interface Landmark { x: number; y: number; z: number; visibility?: number }
export type Frame = Landmark[];

/**
 * Analizadores con repeticiones. Los tres primeros ya existen en la base; el resto
 * (flexión, sentadilla libre, zancada, dominada, peso muerto, push press) se activan cuando
 * se aplique la migración de catálogo (ver el plan en la spec, fase F1).
 */
export const GYM_ANALYZERS = [
  'hack_squat', 'incline_press', 'row',
  'squat', 'pushup', 'lunge', 'pullup', 'deadlift', 'push_press',
] as const;
export type GymAnalyzerCode = typeof GYM_ANALYZERS[number];

export function isGymAnalyzer(code: string): code is GymAnalyzerCode {
  return (GYM_ANALYZERS as readonly string[]).includes(code);
}

const GUIDE: Record<GymAnalyzerCode, GuideKind> = {
  hack_squat: 'hip_down',
  squat: 'hip_down',
  lunge: 'hip_down',
  incline_press: 'wrist_up',
  row: 'wrist_up',
  push_press: 'wrist_up',
  pushup: 'shoulder_down',
  pullup: 'hip_up',
  deadlift: 'hip_up',
};

// ── Geometría ─────────────────────────────────────────────────────────────────
function angleBetween(a: Landmark, b: Landmark, c: Landmark): number {
  const ba = { x: a.x - b.x, y: a.y - b.y };
  const bc = { x: c.x - b.x, y: c.y - b.y };
  const dot = ba.x * bc.x + ba.y * bc.y;
  const mag = Math.sqrt(ba.x ** 2 + ba.y ** 2) * Math.sqrt(bc.x ** 2 + bc.y ** 2);
  if (mag === 0) return 0;
  return Math.acos(Math.max(-1, Math.min(1, dot / mag))) * (180 / Math.PI);
}
/** Igual que el original del modal: ángulo EN LA CADERA entre cadera→tobillo y cadera→rodilla. */
function valgusAngle2D(hip: Landmark, knee: Landmark, ankle: Landmark): number {
  return angleBetween(ankle, hip, knee);
}
function midpoint(a: Landmark, b: Landmark): Landmark {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
}
function round2(n: number): number { return Math.round(n * 100) / 100; }
const avg = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;

/**
 * Métricas de un tramo de cuadros. `ref` es el cuadro de referencia para la profundidad / el
 * hombro (la posición de partida); por defecto, el primero del tramo.
 */
export function computeGymMetrics(frames: Frame[], code: GymAnalyzerCode, ref?: Frame): Record<string, number> {
  if (frames.length < 3) return {};
  const first = ref ?? frames[0];
  const m: Record<string, number> = {};

  if (code === 'hack_squat' || code === 'squat') {
    const lv = frames.map(f => valgusAngle2D(f[23], f[25], f[27]));
    const rv = frames.map(f => valgusAngle2D(f[24], f[26], f[28]));
    m.knee_valgus_angle = round2((avg(lv) + avg(rv)) / 2);
    const sHipY = (first[23].y + first[24].y) / 2;
    const maxHipY = Math.max(...frames.map(f => (f[23].y + f[24].y) / 2));
    const ankleY = (first[27].y + first[28].y) / 2;
    const range = ankleY - sHipY;
    m.squat_depth = round2(range > 0.01 ? Math.min(1, (maxHipY - sHipY) / range) : 0.5);
    m.hip_symmetry = round2(avg(frames.map(f => Math.abs(f[23].y - f[24].y))));
  }

  if (code === 'incline_press') {
    const le = frames.map(f => angleBetween(f[11], f[13], f[15]));
    const re = frames.map(f => angleBetween(f[12], f[14], f[16]));
    m.elbow_rom = round2(((Math.max(...le) - Math.min(...le)) + (Math.max(...re) - Math.min(...re))) / 2);
    const baseY = (first[11].y + first[12].y) / 2;
    const minY = Math.min(...frames.map(f => (f[11].y + f[12].y) / 2));
    m.shoulder_compensation = round2(Math.max(0, (baseY - minY) * 90));
    m.bilateral_symmetry = round2(avg(frames.map((_, i) => Math.abs(le[i] - re[i]))));
  }

  if (code === 'row') {
    const la = frames.map(f => angleBetween(midpoint(f[11], f[12]), midpoint(f[23], f[24]), midpoint(f[25], f[26])));
    m.lumbar_hyperextension = round2(Math.max(0, Math.max(...la) - 160));
    const ta = frames.map(f => {
      const h = midpoint(f[23], f[24]), s = midpoint(f[11], f[12]);
      return Math.abs(Math.atan2(s.x - h.x, h.y - s.y) * (180 / Math.PI));
    });
    m.torso_angle = round2(avg(ta));
    const le = frames.map(f => angleBetween(f[11], f[13], f[15]));
    const re = frames.map(f => angleBetween(f[12], f[14], f[16]));
    m.pull_symmetry = round2(Math.abs((Math.max(...le) - Math.min(...le)) - (Math.max(...re) - Math.min(...re))));
  }

  const elbowAvg = () => frames.map(f => (angleBetween(f[11], f[13], f[15]) + angleBetween(f[12], f[14], f[16])) / 2);
  const kneeAvg = () => frames.map(f => (angleBetween(f[23], f[25], f[27]) + angleBetween(f[24], f[26], f[28])) / 2);
  const torsoLean = () => avg(frames.map(f => {
    const h = midpoint(f[23], f[24]), sh = midpoint(f[11], f[12]);
    return Math.abs(Math.atan2(sh.x - h.x, h.y - sh.y) * (180 / Math.PI));
  }));

  if (code === 'pushup') {
    const el = elbowAvg();
    m.min_elbow_angle = round2(Math.min(...el));
    m.elbow_rom = round2(Math.max(...el) - Math.min(...el));
    // Línea del cuerpo: hombro–cadera–tobillo. 180° = recta; menos = cadera caída o en alto.
    m.body_line_deviation = round2(Math.max(...frames.map(f =>
      Math.abs(180 - angleBetween(midpoint(f[11], f[12]), midpoint(f[23], f[24]), midpoint(f[27], f[28]))))));
    const le = frames.map(f => angleBetween(f[11], f[13], f[15]));
    const re = frames.map(f => angleBetween(f[12], f[14], f[16]));
    m.bilateral_symmetry = round2(avg(le.map((v, i) => Math.abs(v - re[i]))));
  }

  if (code === 'lunge') {
    m.min_knee_angle = round2(Math.min(...frames.map(f =>
      Math.min(angleBetween(f[23], f[25], f[27]), angleBetween(f[24], f[26], f[28])))));
    m.torso_lean = round2(torsoLean());
  }

  if (code === 'pullup') {
    const el = elbowAvg();
    m.elbow_rom = round2(Math.max(...el) - Math.min(...el));
    const xs = frames.map(f => (f[23].x + f[24].x) / 2);
    m.body_swing = round2((Math.max(...xs) - Math.min(...xs)) * 100);
  }

  if (code === 'deadlift') {
    const ang = frames.map(f => angleBetween(midpoint(f[11], f[12]), midpoint(f[23], f[24]), midpoint(f[25], f[26])));
    m.min_torso_angle = round2(Math.min(...ang));
    m.lockout_hip_angle = round2(Math.max(...ang));
  }

  if (code === 'push_press') {
    m.min_knee_angle = round2(Math.min(...kneeAvg()));
    m.lockout_elbow_angle = round2(Math.max(...elbowAvg()));
    m.torso_lean = round2(torsoLean());
  }

  return m;
}

// ── Serie completa ────────────────────────────────────────────────────────────
export interface GymRep {
  index: number;
  /** Segundos desde el inicio de la serie. */
  start_s: number;
  end_s: number;
  /** Fase hacia el extremo (descenso en sentadilla, empuje en press), en segundos. */
  to_peak_s: number;
  /** Pausa en el extremo (fondo o lockout), en segundos. */
  hold_s: number;
  /** Fase de vuelta, en segundos. */
  from_peak_s: number;
  /** Caída de velocidad respecto de la primera repetición, en % (0 en la primera). */
  speed_drop_pct: number;
  /** Mismas métricas de la serie, solo sobre esta repetición. */
  metrics: Record<string, number>;
}

export interface GymSetAnalysis {
  metrics: Record<string, number>;
  reps: GymRep[];
  rep_count: number;
  /** Confianza 0..1 de la detección de repeticiones. */
  confidence: number;
  reliable: boolean;
  reason?: SegmentResult['reason'];
  incompleteAtEnd: boolean;
}

export function analyzeGymSet(samples: PoseSample[], code: GymAnalyzerCode): GymSetAnalysis {
  const frames = samples.map(s => s.lms as Frame);
  const metrics = computeGymMetrics(frames, code);

  if (samples.length < 3) {
    return { metrics, reps: [], rep_count: 0, confidence: 0, reliable: false, reason: 'sin_datos', incompleteAtEnd: false };
  }

  const seg = segmentReps(guideSignal(samples, GUIDE[code]));
  if (!seg.reliable) {
    return {
      metrics, reps: [], rep_count: 0, confidence: round2(seg.confidence),
      reliable: false, reason: seg.reason, incompleteAtEnd: seg.incompleteAtEnd,
    };
  }

  const t0 = samples[0].t;
  const drops = speedDropPct(seg.reps);
  const reps: GymRep[] = seg.reps.map((r, i) => {
    const idx: number[] = [];
    samples.forEach((s, k) => { if (s.t >= r.startT && s.t <= r.endT) idx.push(k); });
    const part = idx.map(k => frames[k]);
    return {
      index: r.index,
      start_s: round2(r.startT - t0),
      end_s: round2(r.endT - t0),
      to_peak_s: round2(r.toPeakS),
      hold_s: round2(r.holdS),
      from_peak_s: round2(r.fromPeakS),
      speed_drop_pct: round2(drops[i] ?? 0),
      metrics: computeGymMetrics(part, code, part[0]),
    };
  });

  return {
    metrics, reps, rep_count: reps.length, confidence: round2(seg.confidence),
    reliable: true, incompleteAtEnd: seg.incompleteAtEnd,
  };
}
