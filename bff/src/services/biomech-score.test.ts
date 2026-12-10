import { describe, it, expect } from 'vitest';
import { evaluarCriterios, puntajeDe, flagsDe, consejoPrincipal, analizarSerie } from './biomech-score';

const hack = { knee_valgus_threshold_deg: 40, min_squat_depth_ratio: 0.6 };

describe('evaluarCriterios', () => {
    it('todo dentro de rango: 100 y sin banderas', () => {
        const ev = evaluarCriterios({ knee_valgus_angle: 20, squat_depth: 0.8 }, hack);
        expect(puntajeDe(ev)).toBe(100);
        expect(flagsDe(ev)).toEqual([]);
        expect(ev.every(e => e.ok)).toBe(true);
    });
    it('ignora criterios sin valor o sin umbral', () => {
        expect(evaluarCriterios({ squat_depth: 0.2 }, {})).toEqual([]);
        expect(evaluarCriterios({}, hack)).toEqual([]);
        expect(puntajeDe([])).toBeNull();
    });
    it('mantiene las banderas de siempre: valgo crítico pasando 1,5×', () => {
        const f = flagsDe(evaluarCriterios({ knee_valgus_angle: 61 }, hack));
        expect(f).toEqual([{ metric: 'knee_valgus_angle', value: 61, threshold: 40, severity: 'critical' }]);
        expect(flagsDe(evaluarCriterios({ knee_valgus_angle: 45 }, hack))[0].severity).toBe('warning');
    });
    it('hiperextensión lumbar es siempre crítica', () => {
        expect(flagsDe(evaluarCriterios({ lumbar_hyperextension: 12 }, { max_lumbar_hyperextension_deg: 10 }))[0].severity).toBe('critical');
    });
    it('penaliza poco si está cerca y mucho si está lejos', () => {
        const cerca = puntajeDe(evaluarCriterios({ squat_depth: 0.58 }, hack))!;
        const lejos = puntajeDe(evaluarCriterios({ squat_depth: 0.2 }, hack))!;
        expect(cerca).toBeGreaterThan(lejos);
        expect(cerca).toBeGreaterThanOrEqual(70);
        expect(lejos).toBeLessThan(cerca);
    });
    it('el puntaje nunca baja de 0', () => {
        const ev = evaluarCriterios({ knee_valgus_angle: 400, squat_depth: 0, lumbar_hyperextension: 90 },
            { ...hack, max_lumbar_hyperextension_deg: 10 });
        expect(puntajeDe(ev)).toBeGreaterThanOrEqual(0);
    });
    it('criterios de mínimo (cierre del codo) y de máximo (flexión) de los ejercicios nuevos', () => {
        const ev = evaluarCriterios({ lockout_elbow_angle: 140, min_elbow_angle: 130 },
            { min_lockout_elbow_angle_deg: 165, max_min_elbow_angle_deg: 100 });
        expect(ev.filter(e => !e.ok).map(e => e.metric).sort()).toEqual(['lockout_elbow_angle', 'min_elbow_angle']);
    });
});

describe('consejoPrincipal', () => {
    it('devuelve un solo consejo: el del criterio que más restó, con el valor y el objetivo', () => {
        const ev = evaluarCriterios({ knee_valgus_angle: 42, squat_depth: 0.1 }, hack);
        const c = consejoPrincipal(ev)!;
        expect(c).toContain('10 %');
        expect(c).toContain('60 %');
    });
    it('sin errores no hay consejo', () => {
        expect(consejoPrincipal(evaluarCriterios({ squat_depth: 0.9 }, hack))).toBeNull();
    });
});

describe('analizarSerie', () => {
    const reps = [
        { index: 1, metrics: { squat_depth: 0.8, knee_valgus_angle: 20 } },
        { index: 2, metrics: { squat_depth: 0.3, knee_valgus_angle: 20 } },
    ];
    it('puntúa cada repetición y promedia la serie', () => {
        const a = analizarSerie({ squat_depth: 0.8, knee_valgus_angle: 20 }, hack, reps);
        expect(a.reps[0].score).toBe(100);
        expect(a.reps[1].score!).toBeLessThan(100);
        expect(a.score!.value).toBe(Math.round((a.reps[0].score! + a.reps[1].score!) / 2));
        expect(a.score!.breakdown.length).toBe(2);
    });
    it('sin repeticiones usa las métricas de la serie', () => {
        expect(analizarSerie({ squat_depth: 0.8, knee_valgus_angle: 20 }, hack).score!.value).toBe(100);
    });
    it('sin criterios evaluables no inventa puntaje', () => {
        const a = analizarSerie({ hip_symmetry: 0.01 }, hack);
        expect(a.score).toBeNull();
        expect(a.quality_rating).toBe('good');
    });
    it('puntaje bajo rebaja el nivel aunque no haya banderas críticas', () => {
        const a = analizarSerie({ squat_depth: 0.0 }, hack);
        expect(a.flags[0].severity).toBe('warning');
        expect(a.score!.value).toBeLessThan(80);
        expect(a.quality_rating).not.toBe('good');
    });
});
