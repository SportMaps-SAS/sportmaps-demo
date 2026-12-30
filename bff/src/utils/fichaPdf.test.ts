/** Dibujo de la ficha en PDF (U5). Sin red ni base; datos de ejemplo. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { dibujarFicha, dibujarCategoria, TOPE_CATEGORIA, type FilaCategoria } from './fichaPdf';
import { cuentaMedia, hayPercentil, textoEdadRelativa, MINIMO_PARES } from './fichaScouting';
import { fichaEjemplo, marcaEjemplo, paginasDe } from './fichaPdf.test-helper';

describe('dibujarFicha', () => {
    it('ficha firmada → PDF de 2 hojas', async () => {
        const pdf = await dibujarFicha(fichaEjemplo(), marcaEjemplo);
        expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
        expect(paginasDe(pdf)).toBe(2);
    });

    it('borrador y sin evaluar no revientan (marca de agua)', async () => {
        const b = await dibujarFicha(fichaEjemplo({ modo: 'borrador', nivel: 'coach' }), marcaEjemplo);
        expect(paginasDe(b)).toBeGreaterThanOrEqual(2);
    });

    it('menor de 10: sin media y sin números no revienta', async () => {
        const pdf = await dibujarFicha(fichaEjemplo({ media: null, media_oculta: true }), marcaEjemplo);
        expect(paginasDe(pdf)).toBe(2);
    });

    it('con solo 2 periodos (sin columnas duplicadas) y sin serie ni avance', async () => {
        const f = fichaEjemplo();
        const dos = await dibujarFicha(fichaEjemplo({ serie: f.serie.slice(1) }), marcaEjemplo);
        const sin = await dibujarFicha(fichaEjemplo({ serie: [], avance: null }), marcaEjemplo);
        expect(paginasDe(dos)).toBe(2);
        expect(paginasDe(sin)).toBe(2);
    });

    it('colores inválidos de la escuela caen al color por defecto', async () => {
        const pdf = await dibujarFicha(fichaEjemplo(), { ...marcaEjemplo, primaryColor: 'rojo; drop', secondaryColor: '' });
        expect(paginasDe(pdf)).toBe(2);
    });

    it('nunca imprime documento ni salud aunque vengan en la ficha por error', async () => {
        const f: any = fichaEjemplo({ nivel: 'familia' });
        f.deportista.doc_number = '1020304050';
        f.deportista.medical_info = 'asma';
        const pdf = await dibujarFicha(f, marcaEjemplo);
        // El texto va comprimido: lo que se comprueba es que el generador no lee esos campos.
        for (const archivo of ['fichaPdf.ts', 'fichaScouting.ts']) {
            expect(readFileSync(path.join(__dirname, archivo), 'utf8')).not.toMatch(/doc_number|medical_info|injur|\.lesion/i);
        }
        expect(pdf.length).toBeGreaterThan(1000);
    });
});

describe('dibujarCategoria', () => {
    const fila = (i: number): FilaCategoria => ({
        nombre: `Deportista ${String(i).padStart(2, '0')}`, numero: i, posicion: 'MC', media: 60 + (i % 20), banda: 'Logrado',
        vs_anterior: i % 5 - 2, asistencia_pct: 0.9, estado: i % 3 ? 'firmada' : 'borrador', firmada_en: null, serie: [55, 60 + (i % 20)],
    });
    const base = { equipo: 'Sub-14 A', deporte: 'futbol', periodo: { nombre: 'T3 2026', inicio: '2026-07-01', fin: '2026-09-30' }, entrenadores: [], promedios: [] };

    it('una hoja horizontal con 19 deportistas', async () => {
        const pdf = await dibujarCategoria({ ...base, filas: Array.from({ length: 19 }, (_, i) => fila(i + 1)) }, marcaEjemplo);
        expect(paginasDe(pdf)).toBe(1);
    });

    it('con más del tope no crece sin límite', async () => {
        const pdf = await dibujarCategoria({ ...base, filas: Array.from({ length: TOPE_CATEGORIA + 25 }, (_, i) => fila(i + 1)) }, marcaEjemplo);
        expect(paginasDe(pdf)).toBeLessThanOrEqual(2);
    });

    it('sin deportistas no revienta', async () => {
        const pdf = await dibujarCategoria({ ...base, filas: [] }, marcaEjemplo);
        expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    });
});

describe('ayudas del scouting', () => {
    it('cuentaMedia reproduce la media ponderada y su redondeo', () => {
        const f = fichaEjemplo();
        const c = cuentaMedia(f)!;
        expect(c.pesos).toBe(6);
        expect(c.suma).toBe(70 + 66 + 72 + 60 + 64 + 75);
        expect(c.redondeada).toBe(Math.round(c.suma / c.pesos));
        expect(c.redondeada).toBe(f.media!.valor);
    });

    it('cuentaMedia respeta los pesos', () => {
        const f = fichaEjemplo();
        f.atributos[1].peso = 1.5;
        f.atributos[2].peso = 1.5;
        const c = cuentaMedia(f)!;
        expect(c.pesos).toBe(7);
        expect(c.suma).toBe(70 + 66 * 1.5 + 72 * 1.5 + 60 + 64 + 75);
    });

    it('percentil solo con un grupo de pares suficiente', () => {
        expect(MINIMO_PARES).toBe(30);
        expect(hayPercentil({ grupo: 'Sub-14 · Bogotá', n: 29 } as any)).toBe(false);
        expect(hayPercentil({ grupo: 'Sub-14 · Bogotá', n: 30 } as any)).toBe(true);
        expect(hayPercentil(null)).toBe(false);
    });

    it('edad relativa: nacido en enero vs diciembre', () => {
        expect(textoEdadRelativa(1)).not.toBe(textoEdadRelativa(12));
        expect(textoEdadRelativa(1).length).toBeGreaterThan(5);
    });
});
