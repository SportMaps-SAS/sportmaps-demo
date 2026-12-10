import { describe, it, expect } from 'vitest';
import { sanearReps, MAX_REPS } from './biomech-reps';

const buena = { index: 1, start_s: 0, end_s: 2.1, to_peak_s: 0.6, hold_s: 0.3, from_peak_s: 0.5, speed_drop_pct: 0, metrics: { squat_depth: 0.8 } };

describe('sanearReps', () => {
    it('conserva una repetición bien formada', () => {
        expect(sanearReps([buena])).toEqual([buena]);
    });
    it('lo que no es arreglo da vacío', () => {
        expect(sanearReps(undefined)).toEqual([]);
        expect(sanearReps('x')).toEqual([]);
        expect(sanearReps({ a: 1 })).toEqual([]);
    });
    it('descarta repeticiones con campos faltantes o no numéricos', () => {
        expect(sanearReps([{ ...buena, to_peak_s: 'a' }, { ...buena, hold_s: NaN }, null, 5])).toEqual([]);
    });
    it('filtra métricas no numéricas o con nombres raros', () => {
        const r = sanearReps([{ ...buena, metrics: { squat_depth: 0.7, evil: '<x>', 'a.b': 3, depth_2: 4 } }]);
        expect(r[0].metrics).toEqual({ squat_depth: 0.7 });
    });
    it('limita el número de repeticiones', () => {
        const muchas = Array.from({ length: MAX_REPS + 20 }, (_, i) => ({ ...buena, index: i + 1 }));
        expect(sanearReps(muchas)).toHaveLength(MAX_REPS);
    });
    it('descarta campos extra', () => {
        const r = sanearReps([{ ...buena, secreto: 'x' }]);
        expect(r[0]).not.toHaveProperty('secreto');
    });
});
