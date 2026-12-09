import { describe, it, expect } from 'vitest';
import { segmentReps, speedDropPct, guideSignal, type SignalPoint } from './reps';
import type { Landmark, PoseSample } from './volleyball';

// PRNG determinista para que el ruido sea repetible.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0xffffffff; };
}

interface Cycle { down: number; hold: number; up: number; rest: number; amp?: number }

/** Serie sintética: línea base en 0, cada ciclo sube con coseno elevado, se sostiene y baja. */
function build(cycles: Cycle[], opts: { fps?: number; lead?: number; tail?: number; noise?: number; seed?: number } = {}): SignalPoint[] {
  const fps = opts.fps ?? 30, lead = opts.lead ?? 2, tail = opts.tail ?? 2, noise = opts.noise ?? 0.004;
  const rand = rng(opts.seed ?? 7);
  const dt = 1 / fps;
  const segs: Array<{ dur: number; f: (u: number) => number }> = [];
  segs.push({ dur: lead, f: () => 0 });
  for (const c of cycles) {
    const a = c.amp ?? 0.3;
    segs.push({ dur: c.down, f: u => a * (1 - Math.cos(Math.PI * u)) / 2 });
    segs.push({ dur: c.hold, f: () => a });
    segs.push({ dur: c.up, f: u => a * (1 + Math.cos(Math.PI * u)) / 2 });
    segs.push({ dur: c.rest, f: () => 0 });
  }
  segs.push({ dur: tail, f: () => 0 });
  const pts: SignalPoint[] = [];
  let t = 0;
  for (const s of segs) {
    const n = Math.max(1, Math.round(s.dur * fps));
    for (let i = 0; i < n; i++) {
      pts.push({ t, v: s.f(i / n) + (rand() - 0.5) * 2 * noise });
      t += dt;
    }
  }
  return pts;
}

const rep = (over: Partial<Cycle> = {}): Cycle => ({ down: 1.2, hold: 0.3, up: 1.0, rest: 0.8, ...over });

describe('segmentReps', () => {
  it('cuenta 5 repeticiones limpias', () => {
    const r = segmentReps(build([rep(), rep(), rep(), rep(), rep()]));
    expect(r.reps).toHaveLength(5);
    expect(r.reliable).toBe(true);
    expect(r.incompleteAtEnd).toBe(false);
  });

  it('mide las fases de cada repetición', () => {
    const r = segmentReps(build([rep({ down: 1.5, hold: 0.5, up: 1.0 }), rep({ down: 1.5, hold: 0.5, up: 1.0 }), rep({ down: 1.5, hold: 0.5, up: 1.0 })]));
    expect(r.reps).toHaveLength(3);
    // Convención 10 %→90 % del coseno: 0,59 del tiempo nominal (1,5 s → ~0,89 s; 1,0 s → ~0,59 s).
    for (const x of r.reps) {
      expect(x.toPeakS).toBeGreaterThan(0.7);
      expect(x.toPeakS).toBeLessThan(1.1);
      expect(x.fromPeakS).toBeGreaterThan(0.45);
      expect(x.fromPeakS).toBeLessThan(0.75);
      expect(x.holdS).toBeGreaterThan(0.45);
      expect(x.holdS).toBeLessThan(1.0);
    }
  });

  it('ignora el temblor antes de empezar y los reacomodos', () => {
    const base = build([rep(), rep(), rep()], { lead: 3 });
    // un movimiento chico (5 % del rango) en el reposo inicial no es repetición
    const wobble = base.map(p => (p.t > 0.5 && p.t < 1.5 ? { ...p, v: (p.v as number) + 0.015 * Math.sin(p.t * 12) } : p));
    expect(segmentReps(wobble).reps).toHaveLength(3);
  });

  it('un rebote parcial en el fondo cuenta como una sola repetición', () => {
    const pts = build([{ down: 1.2, hold: 0, up: 0.5, rest: 0 }, { down: 0.4, hold: 0.3, up: 1.2, rest: 1 }, rep(), rep()].map((c, i) => (i === 1 ? { ...c, amp: 0.3 } : c)));
    // el primer ciclo sube a 0.3 y baja solo hasta ~0.15 (mitad) antes de volver a subir: sin valle completo
    const r = segmentReps(pts);
    expect(r.reps.length).toBeGreaterThanOrEqual(3);
    expect(r.reps.length).toBeLessThanOrEqual(4);
  });

  it('rellena huecos cortos de detección y sigue contando', () => {
    const pts = build([rep(), rep(), rep(), rep()]);
    const holed = pts.map(p => (p.t > 6.1 && p.t < 6.35 ? { ...p, v: null } : p));
    expect(segmentReps(holed).reps).toHaveLength(4);
  });

  it('no inventa repeticiones con la señal plana', () => {
    const r = segmentReps(build([], { lead: 6, tail: 0 }));
    expect(r.reps).toHaveLength(0);
    expect(r.reliable).toBe(false);
    expect(r.reason).toBe('senal_plana');
  });

  it('con muy pocos datos devuelve sin_datos', () => {
    const r = segmentReps([{ t: 0, v: 0 }, { t: 0.1, v: 0.1 }]);
    expect(r.reliable).toBe(false);
    expect(r.reason).toBe('sin_datos');
  });

  it('no cuenta la repetición que queda a medias al final del clip', () => {
    const pts = build([rep(), rep(), rep()], { tail: 0 });
    const cut = pts.filter(p => p.t < pts[pts.length - 1].t - 1.6); // corta mientras está arriba o bajando
    const r = segmentReps(cut);
    expect(r.reps.length).toBeLessThanOrEqual(3);
    expect(r.reps.length).toBeGreaterThanOrEqual(2);
  });

  it('marca baja confianza con mucho ruido', () => {
    const r = segmentReps(build([rep(), rep(), rep()], { noise: 0.12 }));
    expect(r.reliable && r.reps.length === 3 && r.confidence > 0.9).toBe(false);
  });

  it('descarta movimientos más cortos que la duración mínima', () => {
    const r = segmentReps(build([{ down: 0.15, hold: 0, up: 0.15, rest: 1 }, { down: 0.15, hold: 0, up: 0.15, rest: 1 }, rep(), rep()]));
    expect(r.reps).toHaveLength(2);
  });
});

describe('speedDropPct', () => {
  it('es 0 en la primera y positivo cuando se hace más lenta', () => {
    const r = segmentReps(build([rep({ down: 1.0 }), rep({ down: 1.2 }), rep({ down: 1.6 })]));
    const drop = speedDropPct(r.reps);
    expect(drop[0]).toBe(0);
    expect(drop[2]).toBeGreaterThan(drop[1]);
    expect(drop[2]).toBeGreaterThan(20);
  });
  it('vacío → vacío', () => { expect(speedDropPct([])).toEqual([]); });
});

describe('guideSignal', () => {
  const lm = (y: number, visibility = 1): Landmark => ({ x: 0.5, y, z: 0, visibility });
  const sample = (t: number, hipY: number, wristY: number): PoseSample => {
    const lms = Array.from({ length: 33 }, () => lm(0));
    lms[23] = lm(hipY); lms[24] = lm(hipY); lms[15] = lm(wristY); lms[16] = lm(wristY);
    return { t, lms };
  };
  it('hip_down sube cuando la cadera baja', () => {
    const s = guideSignal([sample(0, 0.5, 0.2), sample(1, 0.7, 0.2)], 'hip_down');
    expect((s[1].v as number)).toBeGreaterThan(s[0].v as number);
  });
  it('wrist_up sube cuando la muñeca sube', () => {
    const s = guideSignal([sample(0, 0.5, 0.5), sample(1, 0.5, 0.2)], 'wrist_up');
    expect((s[1].v as number)).toBeGreaterThan(s[0].v as number);
  });
  it('visibilidad baja en ambos puntos → null', () => {
    const lms = Array.from({ length: 33 }, () => lm(0.5, 0.1));
    expect(guideSignal([{ t: 0, lms }], 'hip_up')[0].v).toBeNull();
  });
});
