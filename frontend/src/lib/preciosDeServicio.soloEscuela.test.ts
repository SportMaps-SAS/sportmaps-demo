import { describe, it, expect } from 'vitest';
import { columnasDePrecios, formularioDePrecios, parseOpciones, servicioSoloDeLaEscuela } from './preciosDeServicio';

// Convocatorias (2026-12-01): la marca `solo_escuela` y `hasta` viven en las opciones; el editor no las pierde.
const OPCIONES = [
    { clave: 'pago_completo', etiqueta: 'Pago completo', precio: 145000, solo_escuela: true },
    { clave: 'cyber_lunes', etiqueta: 'Cyber Lunes 10 %', precio: 130500, hasta: '2026-12-01', solo_escuela: true },
];

describe('servicioSoloDeLaEscuela / extras de opción', () => {
    it('detecta la marca', () => {
        expect(servicioSoloDeLaEscuela({ opciones: OPCIONES })).toBe(true);
        expect(servicioSoloDeLaEscuela({ opciones: [{ clave: 'a', etiqueta: 'A', precio: 1 }] })).toBe(false);
        expect(servicioSoloDeLaEscuela({ opciones: null })).toBe(false);
        expect(servicioSoloDeLaEscuela(null)).toBe(false);
    });
    it('parseOpciones conserva solo_escuela y hasta', () => {
        const p = parseOpciones(OPCIONES);
        expect(p[0]).toMatchObject({ clave: 'pago_completo', solo_escuela: true });
        expect(p[1]).toMatchObject({ clave: 'cyber_lunes', hasta: '2026-12-01', solo_escuela: true });
    });
    it('abrir y guardar en el editor no borra la marca', () => {
        const f = formularioDePrecios({ price: 145000, opciones: OPCIONES } as any);
        const r = columnasDePrecios(f);
        expect(r.ok).toBe(true);
        const ops = (r as any).columnas.opciones;
        expect(ops.every((o: any) => o.solo_escuela === true)).toBe(true);
        expect(ops[1].hasta).toBe('2026-12-01');
    });
});
