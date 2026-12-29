/**
 * Plan de importación de dorsales: nombres de categorías del Excel de Monster contra los
 * nombres de grupos de la app. Datos de ejemplo: solo números y nombres de grupo, sin personas.
 */
import { describe, expect, it } from 'vitest';
import { normalizar, planearImportacion, puntaje, tokens, type CategoriaExcel, type EquipoLite } from './jersey-import.service';

const EQUIPOS: EquipoLite[] = [
    'U9 Y U11 MIXTO', 'U13 MIXTO', 'U15 FEMENINO COMPETENCIA', 'U15 FEMENINO PROYECCION', 'U15 MASCULINO',
    'U17 FEMENINO PROFUNDIZACION', 'U17 MASCULINO COMPETENCIA', 'U17 MASCULINO PROFUNDIZACIÓN',
    'U19 Y U21 FEMENINO', 'U19 Y U21 MASCULINO', 'MAYORES FEMENINO', 'MAYORES MASCULINO',
    'MIXTO MAYORES PROFUNDIZACION', 'MAYORES FEMENINO (NORTE)',
].map((name, i) => ({ id: `t${i}`, name }));
const id = (n: string) => EQUIPOS.find((e) => e.name === n)!.id;

describe('normalizar / tokens', () => {
    it('quita tildes, paréntesis y signos', () => {
        expect(normalizar('MAYORES FEMENINO (2006 EN ADELANTE)')).toBe('mayores femenino');
        expect(normalizar('U17 MASCULINO PROFUNDIZACIÓN')).toBe('u17 masculino profundizacion');
    });
    it('trata perfeccionamiento y profundización como lo mismo', () => {
        expect(tokens('PERFECCIONAMIENTO MIXTO MAYORES (ABIERTA)')).toEqual(tokens('MIXTO MAYORES PROFUNDIZACION'));
    });
    it('puntaje 0 sin palabras en común', () => {
        expect(puntaje('U9 Y U11', 'MAYORES FEMENINO')).toBe(0);
    });
});

describe('planearImportacion', () => {
    const cats: CategoriaExcel[] = [
        { name: 'U15 FEMENINO COMPETENCIA', numbers: [2, 22, 5] },
        { name: 'U13 Y U15 FEMENINO PROYECCIÓN', numbers: [5, 22, 2] }, // misma lista, otro orden
        { name: 'U15 MASCULINO', numbers: [9, 8, 9] },
        { name: 'MAYORES FEMENINO (2006 EN ADELANTE)', numbers: [1, 22] },
        { name: 'PERFECCIONAMIENTO MIXTO MAYORES (ABIERTA)', numbers: [11] },
    ];
    const plan = planearImportacion(cats, EQUIPOS);

    it('ordena y deduplica los números y avisa de los repetidos', () => {
        expect(plan.categorias[0].numbers).toEqual([2, 5, 22]);
        expect(plan.categorias[2].numbers).toEqual([8, 9]);
        expect(plan.categorias[2].duplicados).toEqual([9]);
    });

    it('sugiere el grupo correcto aunque el nombre no coincida 1:1', () => {
        expect(plan.categorias[0].sugeridos[0].teamId).toBe(id('U15 FEMENINO COMPETENCIA'));
        expect(plan.categorias[1].sugeridos[0].teamId).toBe(id('U15 FEMENINO PROYECCION'));
        expect(plan.categorias[4].sugeridos[0].teamId).toBe(id('MIXTO MAYORES PROFUNDIZACION'));
    });

    it('no sugiere más de 3 grupos por categoría', () => {
        for (const c of plan.categorias) expect(c.sugeridos.length).toBeLessThanOrEqual(3);
    });

    it('junta en un solo pool las categorías con la misma lista de números', () => {
        const compartido = plan.pools.find((p) => p.categorias.length === 2)!;
        expect(compartido.categorias).toEqual([0, 1]);
        expect(compartido.numbers).toEqual([2, 5, 22]);
        expect(compartido.teamIds).toEqual([id('U15 FEMENINO COMPETENCIA'), id('U15 FEMENINO PROYECCION')]);
        expect(compartido.name).toBe('U15 FEMENINO COMPETENCIA + U13 Y U15 FEMENINO PROYECCIÓN');
    });

    it('cada categoría con lista propia queda en su pool', () => {
        expect(plan.pools).toHaveLength(4);
    });

    it('una categoría sin números no crea pool', () => {
        const p = planearImportacion([{ name: 'U15 MASCULINO', numbers: [] }], EQUIPOS);
        expect(p.pools).toHaveLength(0);
        expect(p.categorias[0].sugeridos[0].teamId).toBe(id('U15 MASCULINO'));
    });

    it('sin grupos parecidos no sugiere nada', () => {
        const p = planearImportacion([{ name: 'NATACION ELITE', numbers: [1] }], EQUIPOS);
        expect(p.categorias[0].sugeridos).toEqual([]);
        expect(p.pools[0].teamIds).toEqual([]);
    });
});
