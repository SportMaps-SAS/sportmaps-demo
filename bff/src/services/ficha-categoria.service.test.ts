/** Resumen por categoría: del tablero a las filas del PDF. Puro. */
import { describe, expect, it } from 'vitest';
import { categoriaDesdeTablero, filaDeDeportista, promediosComunes } from './ficha-categoria.service';
import type { DeportistaTablero, TableroPeriodo } from './ficha-tablero.service';

const ATRS = ['a', 'b', 'c', 'd', 'e'].map((k, i) => ({ attr_key: k, nombre: k.toUpperCase(), descripcion: null, peso: 1, orden: i, tipo: 'tecnico', guia_por_nivel: null }));
const pun = (n: number) => Object.fromEntries(ATRS.map((a) => [a.attr_key, n]));

function dep(nombre: string, over: Partial<DeportistaTablero> = {}): DeportistaTablero {
    return {
        subject_type: 'child', subject_id: nombre, nombre, avatar_url: null, sport_key: 'futbol', position_key: 'medio', posicion_pendiente: false,
        atributos: ATRS,
        evaluacion: { id: 'e', version: 1, status: 'firmada', fortalezas: null, a_mejorar: null, objetivos: null, puntajes: pun(70), media: 70, firmada_en: '2026-10-01T10:00:00Z' },
        anterior: { periodo_id: 'p0', nombre: 'T2', inicio: '2026-04-01', puntajes: pun(60) },
        ...over,
    } as DeportistaTablero;
}
const POS = [{ sport_key: 'futbol', position_key: 'medio', sigla: 'MC', nombre: 'Mediocampista' }];

describe('filaDeDeportista', () => {
    it('firmada: usa la media guardada, la banda y el cambio contra el periodo anterior', () => {
        const f = filaDeDeportista(dep('Ana'), POS);
        expect(f).toMatchObject({ media: 70, banda: 'Logrado', vs_anterior: 10, estado: 'firmada', posicion: 'MC', serie: [60, 70] });
    });

    it('borrador: calcula la media con la misma regla (≥ 4 atributos) y no marca fecha de firma', () => {
        const f = filaDeDeportista(dep('Ben', { evaluacion: { id: 'e', version: 1, status: 'borrador', fortalezas: null, a_mejorar: null, objetivos: null, puntajes: pun(80), media: null, firmada_en: null } }), POS);
        expect(f).toMatchObject({ media: 80, banda: 'Destacado', estado: 'borrador', firmada_en: null });
    });

    it('borrador incompleto (menos de 4 atributos): sin media, no se inventa', () => {
        const parcial = { a: 80, b: 80, c: null, d: null, e: null };
        const f = filaDeDeportista(dep('Cris', { evaluacion: { id: 'e', version: 1, status: 'borrador', fortalezas: null, a_mejorar: null, objetivos: null, puntajes: parcial, media: null, firmada_en: null } }), POS);
        expect(f.media).toBeNull();
        expect(f.banda).toBeNull();
        expect(f.vs_anterior).toBeNull();
    });

    it('sin evaluación: sin_evaluar y sin datos', () => {
        const f = filaDeDeportista(dep('Dani', { evaluacion: null, anterior: null }), POS);
        expect(f).toMatchObject({ estado: 'sin_evaluar', media: null, vs_anterior: null, firmada_en: null });
    });

    it('nunca incluye datos de salud ni documento (la fila es una lista cerrada)', () => {
        const f = filaDeDeportista(dep('Eli'), POS) as Record<string, unknown>;
        expect(Object.keys(f).sort()).toEqual(['asistencia_pct', 'banda', 'estado', 'firmada_en', 'media', 'nombre', 'numero', 'posicion', 'serie', 'vs_anterior'].sort());
    });
});

describe('promediosComunes', () => {
    it('promedia por atributo cuando todos comparten plantilla', () => {
        const p = promediosComunes([dep('A', { evaluacion: { ...dep('x').evaluacion!, puntajes: pun(60) } }), dep('B', { evaluacion: { ...dep('x').evaluacion!, puntajes: pun(80) } })]);
        expect(p).toHaveLength(5);
        expect(p.every((x) => x.valor === 70)).toBe(true);
    });

    it('si las plantillas difieren (posiciones distintas), no promedia', () => {
        const otra = ATRS.slice(0, 4);
        expect(promediosComunes([dep('A'), dep('B', { atributos: otra })])).toEqual([]);
    });

    it('sin evaluados → vacío', () => {
        expect(promediosComunes([dep('A', { evaluacion: null })])).toEqual([]);
    });
});

describe('categoriaDesdeTablero', () => {
    it('arma el equipo, el periodo y una fila por deportista, sin ordenar por nota', () => {
        const t = {
            periodo: { id: 'p', nombre: 'T3', tipo: 'trimestre', inicio: '2026-07-01', fin: '2026-09-30', ventana_abre: '', ventana_cierra: '', califica: true, estado: 'cerrado', attr_keys: null },
            equipo: { id: 'q', name: 'Sub-14 A', sport: 'futbol' }, sport_key: 'futbol', posiciones: POS,
            resumen: { total: 2, firmadas: 2, borradores: 0, sin_empezar: 0, sin_posicion: 0 },
            deportistas: [dep('Zoe', { evaluacion: { ...dep('x').evaluacion!, media: 90, puntajes: pun(90) } }), dep('Abel')],
        } as TableroPeriodo;
        const c = categoriaDesdeTablero(t, ['Entrenador Ejemplo']);
        expect(c.equipo).toBe('Sub-14 A');
        expect(c.entrenadores).toEqual(['Entrenador Ejemplo']);
        expect(c.filas.map((f) => f.nombre)).toEqual(['Zoe', 'Abel']);
    });
});
