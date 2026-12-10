import { describe, it, expect } from 'vitest';
import { analyzeGymSet, computeGymMetrics, isGymAnalyzer, type Frame } from './gymSet';
import type { PoseSample } from './volleyball';

/** Cuadro de pose con 33 puntos en posición neutra; `hipY` y `wristY` son los que se mueven. */
function pose(hipY: number, wristY = 0.5): Frame {
  const f: Frame = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.99 }));
  f[11] = { x: 0.45, y: 0.3, z: 0, visibility: 0.99 }; f[12] = { x: 0.55, y: 0.3, z: 0, visibility: 0.99 };
  f[13] = { x: 0.43, y: 0.4, z: 0, visibility: 0.99 }; f[14] = { x: 0.57, y: 0.4, z: 0, visibility: 0.99 };
  f[15] = { x: 0.43, y: wristY, z: 0, visibility: 0.99 }; f[16] = { x: 0.57, y: wristY, z: 0, visibility: 0.99 };
  f[23] = { x: 0.46, y: hipY, z: 0, visibility: 0.99 }; f[24] = { x: 0.54, y: hipY, z: 0, visibility: 0.99 };
  f[25] = { x: 0.44, y: 0.7, z: 0, visibility: 0.99 }; f[26] = { x: 0.56, y: 0.7, z: 0, visibility: 0.99 };
  f[27] = { x: 0.45, y: 0.9, z: 0, visibility: 0.99 }; f[28] = { x: 0.55, y: 0.9, z: 0, visibility: 0.99 };
  return f;
}

/** n repeticiones de sentadilla: la cadera baja de 0.5 a 0.7 y vuelve. */
function squatSet(n: number, fps = 30): PoseSample[] {
  const out: PoseSample[] = [];
  let t = 0;
  const dt = 1 / fps;
  const push = (hip: number) => { out.push({ t, lms: pose(hip) }); t += dt; };
  for (let i = 0; i < 2 * fps; i++) push(0.5);
  for (let r = 0; r < n; r++) {
    const down = Math.round(1.2 * fps), up = Math.round(1.0 * fps);
    for (let i = 0; i < down; i++) push(0.5 + 0.2 * (1 - Math.cos(Math.PI * i / down)) / 2);
    for (let i = 0; i < Math.round(0.3 * fps); i++) push(0.7);
    for (let i = 0; i < up; i++) push(0.5 + 0.2 * (1 + Math.cos(Math.PI * i / up)) / 2);
    for (let i = 0; i < Math.round(0.8 * fps); i++) push(0.5);
  }
  for (let i = 0; i < 2 * fps; i++) push(0.5);
  return out;
}

describe('analyzeGymSet', () => {
  it('cuenta las repeticiones de una sentadilla limpia y da métricas por cada una', () => {
    const a = analyzeGymSet(squatSet(5), 'hack_squat');
    expect(a.reliable).toBe(true);
    expect(a.rep_count).toBe(5);
    expect(a.reps).toHaveLength(5);
    expect(a.reps[0].to_peak_s).toBeGreaterThan(0.5);
    expect(a.reps[0].speed_drop_pct).toBe(0);
    for (const r of a.reps) {
      expect(r.metrics.squat_depth).toBeGreaterThan(0.3);
      expect(r.end_s).toBeGreaterThan(r.start_s);
    }
  });

  it('mantiene las métricas de toda la serie con los mismos nombres de siempre', () => {
    const a = analyzeGymSet(squatSet(3), 'hack_squat');
    expect(Object.keys(a.metrics).sort()).toEqual(['hip_symmetry', 'knee_valgus_angle', 'squat_depth']);
  });

  it('con la cadera quieta no inventa repeticiones y dice por qué', () => {
    const quiet: PoseSample[] = Array.from({ length: 150 }, (_, i) => ({ t: i / 30, lms: pose(0.5) }));
    const a = analyzeGymSet(quiet, 'hack_squat');
    expect(a.reliable).toBe(false);
    expect(a.reps).toEqual([]);
    expect(a.rep_count).toBe(0);
    expect(a.reason).toBeDefined();
  });

  it('con muy pocos cuadros devuelve sin_datos', () => {
    const a = analyzeGymSet([{ t: 0, lms: pose(0.5) }], 'hack_squat');
    expect(a.reason).toBe('sin_datos');
    expect(a.metrics).toEqual({});
  });

  it('press: usa la muñeca como guía y conserva las métricas del press', () => {
    const out: PoseSample[] = [];
    let t = 0;
    for (let i = 0; i < 60; i++) { out.push({ t, lms: pose(0.6, 0.5) }); t += 1 / 30; }
    for (let r = 0; r < 4; r++) {
      for (let i = 0; i < 36; i++) { out.push({ t, lms: pose(0.6, 0.5 - 0.2 * (1 - Math.cos(Math.PI * i / 36)) / 2) }); t += 1 / 30; }
      for (let i = 0; i < 30; i++) { out.push({ t, lms: pose(0.6, 0.5 - 0.2 * (1 + Math.cos(Math.PI * i / 30)) / 2) }); t += 1 / 30; }
      for (let i = 0; i < 24; i++) { out.push({ t, lms: pose(0.6, 0.5) }); t += 1 / 30; }
    }
    for (let i = 0; i < 60; i++) { out.push({ t, lms: pose(0.6, 0.5) }); t += 1 / 30; }
    const a = analyzeGymSet(out, 'incline_press');
    expect(a.rep_count).toBe(4);
    expect(a.metrics.elbow_rom).toBeDefined();
  });
});

describe('computeGymMetrics', () => {
  it('con menos de 3 cuadros no devuelve nada', () => {
    expect(computeGymMetrics([pose(0.5), pose(0.5)], 'row')).toEqual({});
  });
  it('isGymAnalyzer distingue gimnasio de voleibol', () => {
    expect(isGymAnalyzer('row')).toBe(true);
    expect(isGymAnalyzer('volleyball_serve')).toBe(false);
  });
});

// ── Ejercicios de peso corporal y de barra ────────────────────────────────────
/** Serie con n repeticiones; `place(u)` coloca el cuadro según el avance u ∈ [0,1] (0 = reposo, 1 = extremo). */
function cycles(n: number, place: (u: number) => Frame, fps = 30): PoseSample[] {
  const out: PoseSample[] = [];
  let t = 0;
  const push = (u: number) => { out.push({ t, lms: place(u) }); t += 1 / fps; };
  for (let i = 0; i < 2 * fps; i++) push(0);
  for (let r = 0; r < n; r++) {
    const a = Math.round(1.1 * fps), b = Math.round(0.9 * fps);
    for (let i = 0; i < a; i++) push((1 - Math.cos(Math.PI * i / a)) / 2);
    for (let i = 0; i < Math.round(0.3 * fps); i++) push(1);
    for (let i = 0; i < b; i++) push((1 + Math.cos(Math.PI * i / b)) / 2);
    for (let i = 0; i < Math.round(0.7 * fps); i++) push(0);
  }
  for (let i = 0; i < 2 * fps; i++) push(0);
  return out;
}

describe('ejercicios nuevos', () => {
  it('flexión de pecho: cuenta repeticiones por el movimiento de los hombros y mide el codo', () => {
    const place = (u: number): Frame => {
      const f = pose(0.55);
      const sy = 0.4 + 0.12 * u; // hombros bajan
      f[11] = { ...f[11], y: sy }; f[12] = { ...f[12], y: sy };
      f[13] = { ...f[13], x: 0.45 + 0.1 * u, y: 0.5 }; f[14] = { ...f[14], x: 0.55 - 0.1 * u, y: 0.5 };
      return f;
    };
    const a = analyzeGymSet(cycles(5, place), 'pushup');
    expect(a.rep_count).toBe(5);
    expect(a.metrics.min_elbow_angle).toBeDefined();
    expect(a.metrics.body_line_deviation).toBeDefined();
    expect(a.reps[0].metrics.elbow_rom).toBeDefined();
  });

  it('peso muerto: cuenta por la cadera que sube y mide el ángulo del torso', () => {
    const place = (u: number): Frame => pose(0.7 - 0.2 * u);
    const a = analyzeGymSet(cycles(4, place), 'deadlift');
    expect(a.rep_count).toBe(4);
    expect(a.metrics.min_torso_angle).toBeDefined();
    expect(a.metrics.lockout_hip_angle).toBeGreaterThanOrEqual(a.metrics.min_torso_angle);
  });

  it('sentadilla libre usa las mismas métricas que la hack', () => {
    const place = (u: number): Frame => pose(0.5 + 0.2 * u);
    const a = analyzeGymSet(cycles(3, place), 'squat');
    expect(a.rep_count).toBe(3);
    expect(Object.keys(a.metrics).sort()).toEqual(['hip_symmetry', 'knee_valgus_angle', 'squat_depth']);
  });

  it('zancada, dominada y push press devuelven sus métricas', () => {
    expect(Object.keys(analyzeGymSet(cycles(3, u => pose(0.5 + 0.2 * u)), 'lunge').metrics).sort()).toEqual(['min_knee_angle', 'torso_lean']);
    expect(Object.keys(analyzeGymSet(cycles(3, u => pose(0.7 - 0.2 * u)), 'pullup').metrics).sort()).toEqual(['body_swing', 'elbow_rom']);
    expect(Object.keys(analyzeGymSet(cycles(3, u => pose(0.6, 0.5 - 0.2 * u)), 'push_press').metrics).sort())
      .toEqual(['lockout_elbow_angle', 'min_knee_angle', 'torso_lean']);
  });

  it('isGymAnalyzer reconoce los nuevos', () => {
    for (const c of ['squat', 'pushup', 'lunge', 'pullup', 'deadlift', 'push_press']) expect(isGymAnalyzer(c)).toBe(true);
  });
});
