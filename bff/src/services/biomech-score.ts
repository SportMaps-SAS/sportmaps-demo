/**
 * Banderas, puntaje 0–100 y consejos de SportMaps Body (M3 + M4 de
 * docs/specs/body-analisis-por-repeticion-multideporte.md, fase F2).
 *
 * Funciones PURAS. Los rangos objetivo salen de `exercise_analyzers.thresholds` (editables);
 * los pesos y los textos viven aquí, a la vista. Sin IA: cada consejo es una plantilla con el valor
 * medido y el objetivo. Orientativo: no reemplaza al entrenador.
 *
 * Puntaje = 100 − Σ penalización de cada criterio fuera de su rango:
 *   penalización = peso × (0,3 + 0,7 × min(1, exceso / 0,5))   (exceso = distancia al umbral / umbral)
 * Un criterio solo cuenta si hay valor medido Y umbral definido; si ninguno cuenta, no hay puntaje (null).
 */

export type Severidad = 'warning' | 'critical';

interface Criterio {
    metric: string;
    thresholdKey: string;
    /** 'max': el valor no debe pasar el umbral. 'min': no debe quedar por debajo. */
    dir: 'max' | 'min';
    peso: number;
    /** 'scaled': crítica si pasa 1,5× el umbral; 'critical': siempre; 'warning': siempre aviso. */
    severidad: 'scaled' | 'critical' | 'warning';
    etiqueta: string;
    consejo: (valor: number, objetivo: number) => string;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const pct = (n: number) => Math.round(n * 100);

export const CRITERIOS: Criterio[] = [
    { metric: 'knee_valgus_angle', thresholdKey: 'knee_valgus_threshold_deg', dir: 'max', peso: 25, severidad: 'scaled',
      etiqueta: 'Rodillas alineadas',
      consejo: (v, t) => `Tus rodillas se cierran hacia adentro (${r1(v)}°; objetivo hasta ${r1(t)}°). Empújalas hacia afuera, en línea con la punta de los pies.` },
    { metric: 'squat_depth', thresholdKey: 'min_squat_depth_ratio', dir: 'min', peso: 30, severidad: 'warning',
      etiqueta: 'Profundidad',
      consejo: (v, t) => `Bajaste el ${pct(v)} % del recorrido; apunta a ${pct(t)} % o más. Baja un poco más sin perder la espalda neutra.` },
    { metric: 'lumbar_hyperextension', thresholdKey: 'max_lumbar_hyperextension_deg', dir: 'max', peso: 35, severidad: 'critical',
      etiqueta: 'Zona lumbar',
      consejo: (v, t) => `Tu zona lumbar se arquea de más (${r1(v)}°; máximo ${r1(t)}°). Aprieta el abdomen y mantén la espalda neutra.` },
    { metric: 'shoulder_compensation', thresholdKey: 'max_shoulder_elevation_deg', dir: 'max', peso: 25, severidad: 'warning',
      etiqueta: 'Hombros bajos',
      consejo: (v, t) => `Subes los hombros hacia las orejas (${r1(v)}; máximo ${r1(t)}). Mantenlos abajo y atrás durante todo el movimiento.` },
    { metric: 'elbow_rom', thresholdKey: 'min_elbow_rom_deg', dir: 'min', peso: 30, severidad: 'warning',
      etiqueta: 'Recorrido del codo',
      consejo: (v, t) => `El codo recorrió ${r1(v)}°; apunta a ${r1(t)}° o más. Completa el movimiento, de extensión total a flexión completa.` },
    { metric: 'min_elbow_angle', thresholdKey: 'max_min_elbow_angle_deg', dir: 'max', peso: 30, severidad: 'warning',
      etiqueta: 'Profundidad de la flexión',
      consejo: (v, t) => `Bajaste hasta ${r1(v)}° de codo; apunta a ${r1(t)}° o menos. Baja el pecho más cerca del suelo.` },
    { metric: 'body_line_deviation', thresholdKey: 'max_body_line_deviation_deg', dir: 'max', peso: 30, severidad: 'warning',
      etiqueta: 'Cuerpo en línea recta',
      consejo: (v, t) => `La cadera se sale de la línea del cuerpo (${r1(v)}°; máximo ${r1(t)}°). Aprieta glúteos y abdomen, de hombros a tobillos como una tabla.` },
    { metric: 'min_knee_angle', thresholdKey: 'max_min_knee_angle_deg', dir: 'max', peso: 30, severidad: 'warning',
      etiqueta: 'Profundidad de la rodilla',
      consejo: (v, t) => `La rodilla llegó a ${r1(v)}°; apunta a ${r1(t)}° o menos. Baja un poco más, controlando el descenso.` },
    { metric: 'torso_lean', thresholdKey: 'max_torso_lean_deg', dir: 'max', peso: 20, severidad: 'warning',
      etiqueta: 'Torso erguido',
      consejo: (v, t) => `Inclinas el torso ${r1(v)}° (máximo ${r1(t)}°). Pecho arriba y mirada al frente.` },
    { metric: 'body_swing', thresholdKey: 'max_body_swing', dir: 'max', peso: 20, severidad: 'warning',
      etiqueta: 'Sin balanceo',
      consejo: (v, t) => `Tu cuerpo se balancea (${r1(v)}; máximo ${r1(t)}). Controla el movimiento, sin impulso con las piernas.` },
    { metric: 'min_torso_angle', thresholdKey: 'min_torso_angle_deg', dir: 'min', peso: 35, severidad: 'warning',
      etiqueta: 'Espalda en el levantamiento',
      consejo: (v, t) => `El torso se cierra hasta ${r1(v)}° (mínimo ${r1(t)}°). Empieza con el pecho arriba y la espalda neutra, empujando el piso.` },
    { metric: 'lockout_hip_angle', thresholdKey: 'min_lockout_hip_angle_deg', dir: 'min', peso: 25, severidad: 'warning',
      etiqueta: 'Cierre de cadera',
      consejo: (v, t) => `Terminas con la cadera a ${r1(v)}° (objetivo ${r1(t)}° o más). Termina de pie, con la cadera completamente extendida.` },
    { metric: 'lockout_elbow_angle', thresholdKey: 'min_lockout_elbow_angle_deg', dir: 'min', peso: 25, severidad: 'warning',
      etiqueta: 'Cierre del codo',
      consejo: (v, t) => `Terminas con el codo a ${r1(v)}° (objetivo ${r1(t)}° o más). Extiende los brazos por completo arriba.` },
];

export interface Evaluacion {
    metric: string;
    etiqueta: string;
    valor: number;
    objetivo: number;
    ok: boolean;
    penalizacion: number;
    severidad: Severidad | null;
    consejo: string | null;
}

export function evaluarCriterios(metrics: Record<string, number>, thresholds: Record<string, number>): Evaluacion[] {
    const out: Evaluacion[] = [];
    for (const c of CRITERIOS) {
        const v = metrics[c.metric];
        const t = thresholds[c.thresholdKey];
        if (typeof v !== 'number' || !Number.isFinite(v) || typeof t !== 'number' || !Number.isFinite(t)) continue;
        const fuera = c.dir === 'max' ? v > t : v < t;
        if (!fuera) {
            out.push({ metric: c.metric, etiqueta: c.etiqueta, valor: v, objetivo: t, ok: true, penalizacion: 0, severidad: null, consejo: null });
            continue;
        }
        const exceso = Math.abs(v - t) / (Math.abs(t) > 1e-9 ? Math.abs(t) : 1);
        const penalizacion = Math.round(c.peso * (0.3 + 0.7 * Math.min(1, exceso / 0.5)) * 10) / 10;
        const severidad: Severidad =
            c.severidad === 'critical' ? 'critical'
            : c.severidad === 'scaled' && c.dir === 'max' && v > t * 1.5 ? 'critical'
            : 'warning';
        out.push({ metric: c.metric, etiqueta: c.etiqueta, valor: v, objetivo: t, ok: false, penalizacion, severidad, consejo: c.consejo(v, t) });
    }
    return out;
}

/** 0–100, o null si no hay ningún criterio evaluable. */
export function puntajeDe(ev: Evaluacion[]): number | null {
    if (ev.length === 0) return null;
    const resta = ev.reduce((s, e) => s + e.penalizacion, 0);
    return Math.max(0, Math.round(100 - resta));
}

export function flagsDe(ev: Evaluacion[]): Array<{ metric: string; value: number; threshold: number; severity: Severidad }> {
    return ev.filter(e => !e.ok).map(e => ({ metric: e.metric, value: e.valor, threshold: e.objetivo, severity: e.severidad as Severidad }));
}

/** El consejo del criterio que más restó (uno solo; el resto va en el desglose). */
export function consejoPrincipal(ev: Evaluacion[]): string | null {
    const peor = ev.filter(e => !e.ok).sort((a, b) => b.penalizacion - a.penalizacion)[0];
    return peor?.consejo ?? null;
}

export interface Desglose {
    metric: string;
    etiqueta: string;
    ok: boolean;
    resta: number;
    valor: number;
    objetivo: number;
}

export interface PuntajeSerie {
    value: number;
    breakdown: Desglose[];
    tip: string | null;
}

const desglose = (ev: Evaluacion[]): Desglose[] =>
    ev.map(e => ({ metric: e.metric, etiqueta: e.etiqueta, ok: e.ok, resta: e.penalizacion, valor: e.valor, objetivo: e.objetivo }));

export interface RepConMetricas { metrics: Record<string, number> }

export interface AnalisisSerie<R extends RepConMetricas> {
    flags: ReturnType<typeof flagsDe>;
    score: PuntajeSerie | null;
    reps: Array<R & { score: number | null }>;
    quality_rating: 'good' | 'acceptable' | 'poor';
}

/**
 * Evalúa la serie completa y cada repetición. El puntaje de la serie es el promedio de sus
 * repeticiones si las hay; si no, el de las métricas de toda la serie. El desglose y el consejo
 * salen de la serie completa (lo que más restó en conjunto).
 */
export function analizarSerie<R extends RepConMetricas>(
    metrics: Record<string, number>, thresholds: Record<string, number>, reps: R[] = [],
): AnalisisSerie<R> {
    const evSerie = evaluarCriterios(metrics, thresholds);
    const flags = flagsDe(evSerie);

    const repsPunt = reps.map(r => ({ ...r, score: puntajeDe(evaluarCriterios(r.metrics, thresholds)) }));
    const validos = repsPunt.map(r => r.score).filter((s): s is number => s !== null);
    const valor = validos.length > 0 ? Math.round(validos.reduce((a, b) => a + b, 0) / validos.length) : puntajeDe(evSerie);
    const score: PuntajeSerie | null = valor === null ? null : { value: valor, breakdown: desglose(evSerie), tip: consejoPrincipal(evSerie) };

    const criticas = flags.filter(f => f.severity === 'critical').length;
    let quality_rating: 'good' | 'acceptable' | 'poor' = criticas >= 2 ? 'poor' : criticas === 1 ? 'acceptable' : 'good';
    if (valor !== null) {
        if (valor < 60) quality_rating = 'poor';
        else if (valor < 80 && quality_rating === 'good') quality_rating = 'acceptable';
    }
    return { flags, score, reps: repsPunt, quality_rating };
}
