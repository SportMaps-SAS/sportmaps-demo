/** casarFila conservador: documento exacto; lo demás solo con UN candidato. Puro, sin base. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../config/supabase', () => ({ supabase: { from: () => { throw new Error('sin base en pruebas'); }, rpc: async () => ({ data: null, error: null }) } }));

import { casarFila, DUENO_AMBIGUO, normalizarNombrePersona, type Indices } from './precarga-factura.service';

const A = { key: 'p:A', profile_id: 'A' };
const B = { key: 'p:B', profile_id: 'B' };
const vacio = (): Indices => ({ porDoc: new Map(), porNombre: new Map(), porTel: new Map(), porCorreo: new Map(), pagadores: new Map([[A.key, A], [B.key, B]]) });

describe('casarFila conservador', () => {
    it('documento exacto casa', () => {
        const i = vacio(); i.porDoc.set('123', A);
        expect(casarFila(i, { docDeportista: '123' })).toBe(A);
    });
    it('documento compartido por dos pagadores: nada', () => {
        const i = vacio(); i.porDoc.set('123', DUENO_AMBIGUO);
        expect(casarFila(i, { docDeportista: '123', nombreDeportista: 'x' })).toBeNull();
    });
    it('homónimos (dos pagadores con el mismo nombre): nada', () => {
        const i = vacio(); i.porNombre.set(normalizarNombrePersona('Juan Pérez'), DUENO_AMBIGUO);
        expect(casarFila(i, { nombreDeportista: 'Juan Perez' })).toBeNull();
    });
    it('con documento que no casó, el nombre NO se usa', () => {
        const i = vacio(); i.porNombre.set(normalizarNombrePersona('Juan Pérez'), A);
        expect(casarFila(i, { docDeportista: '999', nombreDeportista: 'Juan Pérez' })).toBeNull();
        expect(casarFila(i, { nombreDeportista: 'Juan Pérez' })).toBe(A);
    });
    it('celular o correo compartido: nada', () => {
        const i = vacio(); i.porTel.set('3001112233', DUENO_AMBIGUO); i.porCorreo.set('f@x.co', DUENO_AMBIGUO);
        expect(casarFila(i, { telefono: '3001112233' })).toBeNull();
        expect(casarFila(i, { correo: 'F@x.co' })).toBeNull();
    });
    it('un criterio ambiguo anula aunque otro sea único', () => {
        const i = vacio(); i.porTel.set('3001112233', DUENO_AMBIGUO); i.porCorreo.set('a@x.co', A);
        expect(casarFila(i, { telefono: '3001112233', correo: 'a@x.co' })).toBeNull();
    });
    it('criterios que señalan a pagadores distintos: nada', () => {
        const i = vacio(); i.porTel.set('3001112233', A); i.porCorreo.set('b@x.co', B);
        expect(casarFila(i, { telefono: '3001112233', correo: 'b@x.co' })).toBeNull();
    });
    it('documento exacto pero celular o correo de OTRO pagador: nada', () => {
        const i = vacio(); i.porDoc.set('123', A); i.porTel.set('3001112233', B); i.porCorreo.set('b@x.co', B);
        expect(casarFila(i, { docDeportista: '123', telefono: '3001112233' })).toBeNull();
        expect(casarFila(i, { docDeportista: '123', correo: 'b@x.co' })).toBeNull();
        i.porTel.set('3009998877', A);
        expect(casarFila(i, { docDeportista: '123', telefono: '3009998877' })).toBe(A);
    });
    it('celular único casa', () => {
        const i = vacio(); i.porTel.set('3001112233', A);
        expect(casarFila(i, { telefono: '300 111 2233' })).toBe(A);
    });
});
