import { describe, it, expect } from 'vitest';
import { contarPorTipo, contarSedesDeConvocatoria, etiquetaDeFiltro, sedeDeConvocatoria, textoDeTipo, tipoDeCobro } from './tipoDeCobro';

// «Llegó el pago de convocatoria» (2026-12-01): un cobro 'otro' del ítem «Convocatoria …» va con su propio filtro.
const base = { child_id: null, parent_id: null, user_id: null, unregistered_athlete_id: null, signup_lead_id: 'l1' };
const SUBA = { ...base, payment_category: 'otro', concept: 'Convocatoria Sede Suba · Cyber Lunes 10 % (comprobante hasta 1-dic 23:59) — Ana Pérez' };
const NORTE = { ...base, payment_category: 'otro', concept: 'Convocatoria Sede Norte · Pago completo — Juan' };
const MAYORES = { ...base, payment_category: 'otro', concept: 'Convocatoria Mayores · Pago completo — Luis' };
const MENSUALIDAD = { ...base, payment_category: 'mensualidad', concept: 'Mensualidad 12/2026 — Ana' };
const OTRO = { ...base, payment_category: 'otro', concept: 'Rifa navideña — Ana' };

describe('tipoDeCobro: convocatorias', () => {
    it('concepto «Convocatoria …» con categoría otro → Convocatoria, con la sede y la opción como servicio', () => {
        const t = tipoDeCobro(SUBA);
        expect(t.clave).toBe('convocatoria');
        expect(t.servicio).toBe('Sede Suba · Cyber Lunes 10 % (comprobante hasta 1-dic 23:59)');
        expect(textoDeTipo(tipoDeCobro(MAYORES))).toBe('Convocatoria · Mayores · Pago completo');
        expect(etiquetaDeFiltro('convocatoria')).toBe('Convocatorias');
    });
    it('no se roba otros cobros: mensualidad y otro siguen igual; una categoría explícita manda', () => {
        expect(tipoDeCobro(MENSUALIDAD).clave).toBe('mensualidad');
        expect(tipoDeCobro(OTRO).clave).toBe('otro');
        expect(tipoDeCobro({ ...SUBA, payment_category: 'inscripcion' }).clave).toBe('inscripcion');
    });
    it('sede del concepto y conteo para el sub-filtro', () => {
        expect(sedeDeConvocatoria(SUBA)).toBe('Sede Suba');
        expect(sedeDeConvocatoria(MAYORES)).toBe('Mayores');
        expect(sedeDeConvocatoria(MENSUALIDAD)).toBeNull();
        expect(contarSedesDeConvocatoria([SUBA, NORTE, MAYORES, SUBA, MENSUALIDAD])).toEqual([
            { sede: 'Mayores', n: 1 }, { sede: 'Sede Norte', n: 1 }, { sede: 'Sede Suba', n: 2 },
        ]);
        expect(contarPorTipo([SUBA, NORTE, MENSUALIDAD]).convocatoria).toBe(2);
    });
});
