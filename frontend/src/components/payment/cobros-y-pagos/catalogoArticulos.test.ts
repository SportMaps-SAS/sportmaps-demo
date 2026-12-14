import { describe, expect, it } from 'vitest';
import type { ArticuloDeCatalogo } from '@/lib/catalogoDeArticulos';
import {
    agruparCatalogo, detalleDeRepetido, filtrarArticulos, nombresRepetidos, normalizar, ofreceBuscador, ordenarArticulos, valorAlElegir,
} from './catalogoArticulos';

const art = (id: string, name: string, price: number, size_options: string | null = null): ArticuloDeCatalogo => ({ id, name, price, size_options });

const CAT = [
    art('id-0001', 'Trusa de Entrenamiento', 139_000, 'S, M'),
    art('id-0002', 'Viáticos', 0),
    art('id-0003', 'Coreografía', 50_000),
    art('id-0004', 'Trusa de Competencia', 0),
    art('id-0005', 'Trusa de Competencia', 300_000),
    art('id-0006', 'Bloque Magnesio 20hz', 20_000),
];

describe('catalogoArticulos', () => {
    it('normaliza sin tildes ni mayúsculas', () => {
        expect(normalizar('  CoreografÍa  ')).toBe('coreografia');
        expect(normalizar(null)).toBe('');
    });

    it('filtra por nombre sin tildes y por varias palabras', () => {
        expect(filtrarArticulos(CAT, 'viaticos').map((a) => a.id)).toEqual(['id-0002']);
        expect(filtrarArticulos(CAT, 'trusa comp').map((a) => a.id)).toEqual(['id-0004', 'id-0005']);
        expect(filtrarArticulos(CAT, '   ')).toHaveLength(CAT.length);
        expect(filtrarArticulos(CAT, 'zzz')).toEqual([]);
    });

    it('ordena alfabético sin tildes, estable por precio', () => {
        const nombres = ordenarArticulos(CAT).map((a) => `${a.name}|${a.price}`);
        expect(nombres).toEqual([
            'Bloque Magnesio 20hz|20000', 'Coreografía|50000', 'Trusa de Competencia|0',
            'Trusa de Competencia|300000', 'Trusa de Entrenamiento|139000', 'Viáticos|0',
        ]);
    });

    it('agrupa: con precio y sin precio, sin esconder los de $0', () => {
        const g = agruparCatalogo(CAT);
        expect(g.map((x) => x.clave)).toEqual(['con-precio', 'sin-precio']);
        expect(g[0].items.map((a) => a.id)).toEqual(['id-0006', 'id-0003', 'id-0005', 'id-0001']);
        expect(g[1].items.map((a) => a.id)).toEqual(['id-0004', 'id-0002']);
        const total = g.reduce((n, x) => n + x.items.length, 0);
        expect(total).toBe(CAT.length);
    });

    it('no crea grupos vacíos', () => {
        expect(agruparCatalogo([art('a', 'Uno', 10)]).map((x) => x.clave)).toEqual(['con-precio']);
        expect(agruparCatalogo([art('a', 'Uno', 0)]).map((x) => x.clave)).toEqual(['sin-precio']);
        expect(agruparCatalogo([])).toEqual([]);
    });

    it('distingue nombres repetidos con ID corto (y tallas si hay)', () => {
        const rep = nombresRepetidos(CAT);
        expect(detalleDeRepetido(CAT[3], rep)).toBe('#0004');
        expect(detalleDeRepetido(CAT[4], rep)).toBe('#0005');
        expect(detalleDeRepetido(CAT[0], rep)).toBe('');
        const a = art('x-9999', 'Guantes', 5, 'S, M');
        const b = art('x-8888', 'guantes', 6);
        expect(detalleDeRepetido(a, nombresRepetidos([a, b]))).toBe('tallas S, M · #9999');
    });

    it('buscador solo con más de 6 artículos', () => {
        expect(ofreceBuscador(6)).toBe(false);
        expect(ofreceBuscador(7)).toBe(true);
    });

    it('al elegir, un artículo sin precio deja el valor vacío', () => {
        expect(valorAlElegir(art('a', 'X', 0))).toBeNull();
        expect(valorAlElegir(art('a', 'X', 12_000))).toBe(12_000);
    });
});
