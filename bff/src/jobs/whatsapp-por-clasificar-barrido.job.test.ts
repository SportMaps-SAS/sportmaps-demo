import { describe, expect, it } from 'vitest';
import { candidatasDelBarrido } from './whatsapp-por-clasificar-barrido.job';

const fila = (id: string, o: Record<string, any> | null, extra: Record<string, any> = {}) => ({ id, school_id: 's', error_message: 'sin_familia', pregunta_ocr: o ? { ...extra, ocr: o } : null });

describe('candidatasDelBarrido', () => {
    it('toma lo que trae monto y no está en la tabla', () => {
        expect(candidatasDelBarrido([fila('a', { amount: 380000 })], new Set()).map((f) => f.id)).toEqual(['a']);
    });
    it('deja fuera lo que ya está en Por clasificar, lo ya marcado y lo sin monto', () => {
        const filas = [fila('a', { amount: 1000 }), fila('b', { amount: 1000 }, { barrido: 'x' }), fila('c', { amount: null }), fila('d', null)];
        expect(candidatasDelBarrido(filas, new Set(['a']))).toEqual([]);
    });
});
