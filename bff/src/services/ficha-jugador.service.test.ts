/**
 * Ficha del deportista — armador (U3). Cero red: base en memoria, datos de ejemplo.
 */
import { describe, expect, it } from 'vitest';
import {
    armarFicha, bandaDe, calcularAsistencia, calcularAvance, edadEn, elegirDefiniciones, mediaPonderada, nivelPrueba,
    rollup, ultimoPorClave, valoresEstadisticas, type Baremo, type DefEstadistica, type Puntaje,
} from './ficha-jugador.service';
import { calcularStatsTemporada, EquipoAjenoError, esVallaInvicta } from './football-season-stats.service';

const P = (attr_key: string, puntaje: number | null, peso = 1, orden = 0): Puntaje =>
    ({ attr_key, nombre: attr_key.toUpperCase(), peso, orden, puntaje });

describe('bandaDe', () => {
    it('corta en 25, 50 y 75', () => {
        expect([0, 24, 25, 49, 50, 74, 75, 100].map(bandaDe)).toEqual([
            'Inicial', 'Inicial', 'En proceso', 'En proceso', 'Logrado', 'Logrado', 'Destacado', 'Destacado']);
    });
});

describe('mediaPonderada', () => {
    it('pondera por peso y redondea', () => {
        const r = mediaPonderada([P('a', 80, 2), P('b', 60, 1), P('c', 70, 1), P('d', 90, 1)]);
        expect(r).toEqual({ media: 76, completa: true }); // (160+60+70+90)/5 = 76
    });
    it('peso 0 no cuenta', () => {
        const r = mediaPonderada([P('a', 80), P('b', 60), P('c', 70), P('d', 90), P('z', 0, 0)]);
        expect(r.media).toBe(75);
    });
    it('menos de 4 atributos puntuados → sin media', () => {
        expect(mediaPonderada([P('a', 80), P('b', 60), P('c', 70)])).toEqual({ media: null, completa: false });
    });
    it('menos de 2/3 del peso cubierto → sin media', () => {
        const r = mediaPonderada([P('a', 80), P('b', 60), P('c', 70), P('d', 90), P('e', null), P('f', null), P('g', null), P('h', null)]);
        expect(r.completa).toBe(false);
    });
    it('exactamente 2/3 del peso sí cuenta', () => {
        const r = mediaPonderada([P('a', 80), P('b', 80), P('c', 80), P('d', 80), P('e', null), P('f', null)]);
        expect(r).toEqual({ media: 80, completa: true });
    });
});

describe('rollup (semestre / año calculado)', () => {
    const ev = (id: string, fin: string, status: 'borrador' | 'firmada', ps: Puntaje[]) => ({ id, periodo_fin: fin, status, puntajes: ps });
    it('sin evaluaciones firmadas → null (los borradores no entran)', () => {
        expect(rollup([])).toBeNull();
        expect(rollup([ev('1', '2026-03-31', 'borrador', [P('a', 50)])])).toBeNull();
    });
    it('una sola evaluación → ella misma', () => {
        const r = rollup([ev('1', '2026-03-31', 'firmada', [P('a', 55), P('b', 70)])])!;
        expect(r.map((p) => p.puntaje)).toEqual([55, 70]);
    });
    it('promedia por atributo y toma la plantilla de la más reciente', () => {
        const r = rollup([
            ev('1', '2026-03-31', 'firmada', [P('a', 60), P('viejo', 90)]),
            ev('2', '2026-06-30', 'firmada', [P('a', 80), P('nuevo', 40)]),
            ev('3', '2026-06-30', 'borrador', [P('a', 0)]),
        ])!;
        expect(r.map((p) => [p.attr_key, p.puntaje])).toEqual([['a', 70], ['nuevo', 40]]);
    });
    it('un atributo «no evaluado» no baja el promedio', () => {
        const r = rollup([
            ev('1', '2026-03-31', 'firmada', [P('a', null)]),
            ev('2', '2026-06-30', 'firmada', [P('a', 80)]),
        ])!;
        expect(r[0].puntaje).toBe(80);
    });
});

describe('calcularAvance', () => {
    const actual = [P('a', 80), P('b', 60), P('c', 90), P('d', 40)];
    const ant = { id: 'p1', nombre: 'T1', media: 60, puntajes: [P('a', 70), P('b', 60), P('c', 50), P('d', 45)] };
    const ini = { id: 'p0', nombre: 'T0', media: 50, puntajes: [P('a', 55), P('b', 40), P('c', 50), P('d', 20)] };
    it('deltas contra el anterior y contra el inicio', () => {
        const a = calcularAvance(actual, ant, ini, 70);
        expect(a.cambios.find((c) => c.attr_key === 'a')).toMatchObject({ vs_anterior: 10, vs_inicio: 25 });
        expect(a.cambios.find((c) => c.attr_key === 'd')).toMatchObject({ vs_anterior: -5, vs_inicio: 20 });
        expect(a.media_vs_anterior).toBe(10);
        expect(a.media_vs_inicio).toBe(20);
    });
    it('lo que más mejoró (contra el anterior) y en qué trabajar (menor puntaje)', () => {
        const a = calcularAvance(actual, ant, ini, 70);
        expect(a.mas_mejoro).toEqual(['C', 'A']); // +40 y +10; b no cambió; d bajó
        expect(a.a_trabajar).toEqual(['D', 'B']);
    });
    it('sin referencia no hay delta (no se inventa 0)', () => {
        const a = calcularAvance(actual, null, null, 70);
        expect(a.media_vs_anterior).toBeNull();
        expect(a.cambios.every((c) => c.vs_anterior === null && c.vs_inicio === null)).toBe(true);
        expect(a.mas_mejoro).toEqual([]);
    });
    it('atributo nuevo (sin dato en la referencia) → delta null', () => {
        const a = calcularAvance([P('a', 80), P('nuevo', 50)], ant, null, null);
        expect(a.cambios.find((c) => c.attr_key === 'nuevo')!.vs_anterior).toBeNull();
        expect(a.media_vs_anterior).toBeNull();
    });
});

describe('calcularAsistencia', () => {
    it('(P+T) ÷ total, igual que «Día por día»', () => {
        const a = calcularAsistencia([
            { status: 'present', excuse_reason: null }, { status: 'present', excuse_reason: null },
            { status: 'late', excuse_reason: null }, { status: 'absent', excuse_reason: null },
            { status: 'excused', excuse_reason: 'viaje' },
        ]);
        expect(a).toMatchObject({ presentes: 2, tarde: 1, ausentes: 1, excusadas: 1, total: 5, pct: 60 });
    });
    it('la excusa por lesión sale del denominador y no se cuenta como excusa', () => {
        const a = calcularAsistencia([
            { status: 'present', excuse_reason: null }, { status: 'absent', excuse_reason: null },
            { status: 'excused', excuse_reason: 'lesion' }, { status: 'excused', excuse_reason: 'lesion' },
        ]);
        expect(a).toMatchObject({ total: 2, excusadas: 0, fuera_del_calculo: 2, pct: 50 });
    });
    it('sin registros → null, no 0 %', () => {
        expect(calcularAsistencia([]).pct).toBeNull();
    });
});

describe('edadEn', () => {
    it('cuenta años cumplidos', () => {
        expect(edadEn('2013-03-14', '2026-03-13')).toBe(12);
        expect(edadEn('2013-03-14', '2026-03-14')).toBe(13);
        expect(edadEn(null, '2026-01-01')).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// armarFicha con una base en memoria
// ---------------------------------------------------------------------------
type Fila = Record<string, any>;
function fakeDb(tablas: Record<string, Fila[]>, lecturas?: { tabla: string; select: string }[]) {
    return {
        from(tabla: string) {
            let filas = [...(tablas[tabla] ?? [])];
            const b: any = {
                select(s: string) { lecturas?.push({ tabla, select: s }); return b; },
                eq(c: string, v: any) { filas = filas.filter((f) => f[c] === v); return b; },
                in(c: string, vs: any[]) { filas = filas.filter((f) => vs.includes(f[c])); return b; },
                gte(c: string, v: any) { filas = filas.filter((f) => f[c] >= v); return b; },
                lte(c: string, v: any) { filas = filas.filter((f) => f[c] <= v); return b; },
                order(c: string, o?: { ascending?: boolean }) {
                    const asc = o?.ascending !== false;
                    filas.sort((a, z) => (a[c] < z[c] ? -1 : a[c] > z[c] ? 1 : 0) * (asc ? 1 : -1));
                    return b;
                },
                maybeSingle() { return Promise.resolve({ data: filas[0] ?? null, error: null }); },
                then(ok: any, ko: any) { return Promise.resolve({ data: filas, error: null }).then(ok, ko); },
            };
            return b;
        },
    } as any;
}

const S = 's1', K = 'kid1', T = 't1';
const attrs = ['reflejos', 'aereo', 'mano', 'pies', 'saque', 'ubic'];
const ps = (eid: string, vals: number[]) =>
    attrs.map((a, i) => ({ evaluacion_id: eid, attr_key: a, nombre: a, peso: 1, orden: i, puntaje: vals[i] }));

function mundo(): Record<string, Fila[]> {
    return {
        children: [{ id: K, school_id: S, full_name: 'Camila Rojas', avatar_url: null, date_of_birth: '2013-03-14', team_id: T,
            doc_number: '123', medical_info: 'asma' }],
        ficha_jugador_perfiles: [{ school_id: S, subject_type: 'child', subject_id: K, sport_key: 'futbol', position_key: 'arquero', lado_habil: 'derecho', visible_familia: true }],
        enrollments: [{ school_id: S, child_id: K, team_id: T, jersey_number: 1, status: 'active', created_at: '2026-01-10' }],
        teams: [{ id: T, name: 'Sub-13', sport: 'futbol' }],
        ficha_jugador_posiciones: [{ school_id: null, sport_key: 'futbol', position_key: 'arquero', sigla: 'POR', nombre: 'Arquero', zona_texto: 'Área chica', activo: true }],
        ficha_jugador_periodos: [
            { id: 'p1', school_id: S, team_id: T, tipo: 'trimestre', nombre: 'T1', inicio: '2026-01-01', fin: '2026-03-31', califica: true, estado: 'cerrado' },
            { id: 'p2', school_id: S, team_id: T, tipo: 'trimestre', nombre: 'T2', inicio: '2026-04-01', fin: '2026-06-30', califica: true, estado: 'cerrado' },
            { id: 'p3', school_id: S, team_id: T, tipo: 'trimestre', nombre: 'T3', inicio: '2026-07-01', fin: '2026-09-30', califica: true, estado: 'abierto' },
            { id: 'p4', school_id: S, team_id: T, tipo: 'trimestre', nombre: 'T4', inicio: '2026-10-01', fin: '2026-12-31', califica: true, estado: 'abierto' },
            { id: 'ps', school_id: S, team_id: T, tipo: 'semestre', nombre: 'S1', inicio: '2026-01-01', fin: '2026-06-30', califica: false, estado: 'cerrado' },
        ],
        ficha_jugador_evaluaciones: [
            { id: 'e1', school_id: S, subject_type: 'child', subject_id: K, periodo_id: 'p1', periodo_tipo: 'trimestre', periodo_inicio: '2026-01-01', periodo_fin: '2026-03-31', status: 'firmada', fortalezas: 'F1', a_mejorar: null, objetivos: null, firmada_en: '2026-04-02T10:00:00Z' },
            { id: 'e2', school_id: S, subject_type: 'child', subject_id: K, periodo_id: 'p2', periodo_tipo: 'trimestre', periodo_inicio: '2026-04-01', periodo_fin: '2026-06-30', status: 'firmada', fortalezas: 'F2', a_mejorar: 'M2', objetivos: 'O2', firmada_en: '2026-07-02T10:00:00Z' },
            { id: 'e3', school_id: S, subject_type: 'child', subject_id: K, periodo_id: 'p3', periodo_tipo: 'trimestre', periodo_inicio: '2026-07-01', periodo_fin: '2026-09-30', status: 'borrador', fortalezas: 'BORRADOR-SECRETO', a_mejorar: null, objetivos: null, firmada_en: null },
        ],
        ficha_jugador_evaluacion_puntajes: [
            ...ps('e1', [60, 50, 55, 40, 50, 60]), ...ps('e2', [70, 60, 65, 50, 60, 75]), ...ps('e3', [99, 99, 99, 99, 99, 99]),
        ],
        ficha_jugador_evaluacion_medias: [
            { evaluacion_id: 'e1', media: 53, completa: true }, { evaluacion_id: 'e2', media: 63, completa: true },
        ],
        ficha_jugador_evaluacion_firmas: [
            { evaluacion_id: 'e2', nombre_impreso: 'Andrés Molina', cargo: 'Entrenador', firmado_en: '2026-07-02T10:00:00Z' },
        ],
        ficha_jugador_periodo_extra: [{ periodo_id: 'p2', subject_type: 'child', subject_id: K, observaciones_club: 'Nota del club' }],
        ficha_jugador_historial_manual: [{ school_id: S, subject_type: 'child', subject_id: K, anio: 2024, club_nombre: 'Escuela Municipal', categoria: 'Sub-11', rol: 'Convocada', partidos: 9 }],
        attendance_records: [
            { school_id: S, child_id: K, attendance_date: '2026-04-05', status: 'present', excuse_reason: null },
            { school_id: S, child_id: K, attendance_date: '2026-04-12', status: 'late', excuse_reason: null },
            { school_id: S, child_id: K, attendance_date: '2026-04-19', status: 'absent', excuse_reason: null },
            { school_id: S, child_id: K, attendance_date: '2026-04-26', status: 'excused', excuse_reason: 'lesion' },
            { school_id: S, child_id: K, attendance_date: '2026-08-01', status: 'absent', excuse_reason: null }, // fuera del rango de p2
        ],
    };
}
const base = { schoolId: S, subjectType: 'child' as const, subjectId: K, hoy: '2026-12-28' };

describe('armarFicha', () => {
    it('familia: solo lo firmado, y por defecto el periodo más reciente CON evaluación firmada', async () => {
        const f = (await armarFicha(fakeDb(mundo()), { ...base, nivel: 'familia', verMedia: true }))!;
        expect(f.periodo!.nombre).toBe('T2');
        expect(f.modo).toBe('firmada');
        expect(f.media).toEqual({ valor: 63, banda: 'Logrado' });
        expect(JSON.stringify(f)).not.toContain('BORRADOR-SECRETO');
        expect(f.observaciones_club).toBeNull();
        expect(f.serie.map((s) => [s.nombre, s.media])).toEqual([['T1', 53], ['T2', 63], ['T3', null], ['T4', null]]);
    });

    it('staff: ve el borrador del periodo T3 (marcado) y las observaciones del club en T2', async () => {
        const t3 = (await armarFicha(fakeDb(mundo()), { ...base, nivel: 'coach', verMedia: true, periodoId: 'p3' }))!;
        expect(t3.modo).toBe('borrador');
        expect(t3.serie.find((s) => s.nombre === 'T3')).toMatchObject({ borrador: true });
        const t2 = (await armarFicha(fakeDb(mundo()), { ...base, nivel: 'admin', verMedia: true, periodoId: 'p2' }))!;
        expect(t2.observaciones_club).toBe('Nota del club');
    });

    it('avance de T2 contra T1: deltas por atributo y de la media', async () => {
        const f = (await armarFicha(fakeDb(mundo()), { ...base, nivel: 'familia', verMedia: true, periodoId: 'p2' }))!;
        expect(f.avance!.anterior).toEqual({ periodo_id: 'p1', nombre: 'T1' });
        expect(f.avance!.media_vs_anterior).toBe(10);
        expect(f.avance!.cambios.find((c) => c.attr_key === 'ubic')).toMatchObject({ actual: 75, vs_anterior: 15 });
        expect(f.avance!.mas_mejoro).toEqual(['ubic', 'reflejos']);
    });

    it('menor de 10 (verMedia=false): palabras sí, media y su evolución no', async () => {
        const f = (await armarFicha(fakeDb(mundo()), { ...base, nivel: 'familia', verMedia: false, periodoId: 'p2' }))!;
        expect(f.media).toBeNull();
        expect(f.media_oculta).toBe(true);
        expect(f.atributos[0].banda).toBe('Logrado');
        expect(f.serie.every((s) => s.media === null)).toBe(true);
        expect(f.avance!.media_vs_anterior).toBeNull();
        expect(f.avance!.media_vs_inicio).toBeNull();
    });

    it('semestre = roll-up calculado de las firmadas del rango (T1 y T2), sin borrador', async () => {
        const f = (await armarFicha(fakeDb(mundo()), { ...base, nivel: 'coach', verMedia: true, periodoId: 'ps' }))!;
        expect(f.modo).toBe('calculada');
        expect(f.atributos.find((a) => a.attr_key === 'reflejos')!.puntaje).toBe(65); // (60+70)/2
        expect(f.media!.valor).toBe(mediaPonderada(f.atributos.map((a, i) => P(a.attr_key, a.puntaje, a.peso, i))).media);
        expect(f.textos).toBeNull();
    });

    it('asistencia = la del mismo rango del periodo, con lesión fuera del denominador', async () => {
        const f = (await armarFicha(fakeDb(mundo()), { ...base, nivel: 'coach', verMedia: true, periodoId: 'p2' }))!;
        expect(f.asistencia).toMatchObject({ presentes: 1, tarde: 1, ausentes: 1, excusadas: 0, fuera_del_calculo: 1, total: 3, pct: 67 });
    });

    it('lista blanca: nada de documento, salud ni lesiones en la salida; y las columnas pedidas son explícitas', async () => {
        const lecturas: { tabla: string; select: string }[] = [];
        const f = (await armarFicha(fakeDb(mundo(), lecturas), { ...base, nivel: 'admin', verMedia: true }))!;
        const s = JSON.stringify(f);
        expect(s).not.toMatch(/123|asma|medical|doc_number|lesion|injur/i);
        expect(lecturas.every((l) => !l.select.includes('*'))).toBe(true);
        expect(lecturas.some((l) => l.tabla === 'athlete_injury_log')).toBe(false);
    });

    it('ficha apagada a la familia en el perfil → null', async () => {
        const m = mundo(); m.ficha_jugador_perfiles[0].visible_familia = false;
        expect(await armarFicha(fakeDb(m), { ...base, nivel: 'familia', verMedia: true })).toBeNull();
        expect(await armarFicha(fakeDb(m), { ...base, nivel: 'coach', verMedia: true })).not.toBeNull();
    });

    it('deportista de otra escuela → null; periodo ajeno → null', async () => {
        expect(await armarFicha(fakeDb(mundo()), { ...base, schoolId: 'otra', nivel: 'admin', verMedia: true })).toBeNull();
        expect(await armarFicha(fakeDb(mundo()), { ...base, nivel: 'admin', verMedia: true, periodoId: 'no-existe' })).toBeNull();
    });

    it('sin evaluaciones: ficha honesta con modo sin_evaluacion y asistencia/historial', async () => {
        const m = mundo(); m.ficha_jugador_evaluaciones = [];
        const f = (await armarFicha(fakeDb(m), { ...base, nivel: 'familia', verMedia: true }))!;
        expect(f.modo).toBe('sin_evaluacion');
        expect(f.atributos).toEqual([]);
        expect(f.media).toBeNull();
        expect(f.historial_manual[0]).toMatchObject({ anio: 2024, club: 'Escuela Municipal' });
        expect(f.deportista).toMatchObject({ nombre: 'Camila Rojas', edad: 13, numero: 1, categoria: 'Sub-13' });
        expect(f.deportista.posicion).toMatchObject({ sigla: 'POR' });
    });

    it('firmas: solo las de la evaluación mostrada', async () => {
        const f = (await armarFicha(fakeDb(mundo()), { ...base, nivel: 'familia', verMedia: true, periodoId: 'p2' }))!;
        expect(f.firmas).toEqual([{ nombre: 'Andrés Molina', cargo: 'Entrenador', firmado_en: '2026-07-02T10:00:00Z' }]);
        expect(f.firmada_en).toBe('2026-07-02T10:00:00Z');
    });
});


// ---------------------------------------------------------------------------
// Estadísticas de temporada y pruebas físicas (U3b)
// ---------------------------------------------------------------------------
const bar = (sexo: 'M' | 'F' | 'todos', school_id: string | null = null, extra: Partial<Baremo> = {}): Baremo =>
    ({ school_id, metric_key: 'salto_largo_cm', sexo, edad_min: 12, edad_max: 14, corte_medio: 120, corte_bueno: 150, corte_excelente: 180, ...extra });

describe('nivelPrueba', () => {
    it('más es mejor: cortes crecientes', () => {
        const b = [bar('todos')];
        expect([100, 120, 150, 180, 200].map((v) => nivelPrueba('s', 'salto_largo_cm', v, 13, 'F', b)))
            .toEqual(['bajo', 'medio', 'bueno', 'excelente', 'excelente']);
    });
    it('menos es mejor: cortes decrecientes', () => {
        const b = [bar('todos', null, { metric_key: 'velocidad_30m', corte_medio: 6, corte_bueno: 5.5, corte_excelente: 5 })];
        expect([7, 6, 5.5, 5, 4.5].map((v) => nivelPrueba('s', 'velocidad_30m', v, 13, 'M', b)))
            .toEqual(['bajo', 'medio', 'bueno', 'excelente', 'excelente']);
    });
    it('sin baremo para esa edad o sexo → null, nunca inventa', () => {
        expect(nivelPrueba('s', 'salto_largo_cm', 100, 9, 'F', [bar('todos')])).toBeNull();
        expect(nivelPrueba('s', 'salto_largo_cm', 100, 13, 'F', [bar('M')])).toBeNull();
        expect(nivelPrueba('s', 'salto_largo_cm', 100, 13, null, [bar('F')])).toBeNull();
        expect(nivelPrueba('s', 'otra', 100, 13, 'F', [bar('todos')])).toBeNull();
        expect(nivelPrueba('s', 'salto_largo_cm', null, 13, 'F', [bar('todos')])).toBeNull();
        expect(nivelPrueba('s', 'salto_largo_cm', 100, null, 'F', [bar('todos')])).toBeNull();
    });
    it('el baremo del club gana al de SportMaps y el de su sexo al de «todos»', () => {
        const club = bar('todos', 's', { corte_medio: 10, corte_bueno: 20, corte_excelente: 30 });
        expect(nivelPrueba('s', 'salto_largo_cm', 25, 13, 'F', [bar('todos'), club])).toBe('bueno');
        expect(nivelPrueba('otra', 'salto_largo_cm', 25, 13, 'F', [bar('todos'), club])).toBe('bajo');
        const fem = bar('F', null, { corte_medio: 10, corte_bueno: 20, corte_excelente: 30 });
        expect(nivelPrueba('s', 'salto_largo_cm', 25, 13, 'femenino', [bar('todos'), fem])).toBe('bueno');
    });
});

describe('estadísticas: definiciones y valores', () => {
    const def = (sport_key: string, position_key: string, stat_key: string, orden: number, fuente = 'futbol_alineacion'): DefEstadistica =>
        ({ sport_key, position_key, stat_key, nombre: stat_key, fuente, orden });
    const defs = [def('futbol', 'arquero', 'partidos', 1), def('futbol', 'delantero', 'goles', 1, 'futbol_eventos'),
        def('natacion', '*', 'competencias', 1, 'competencias'), def('generico', '*', 'asistencia_pct', 1, 'asistencia'), def('generico', '*', 'sesiones', 2, 'asistencia')];
    it('(deporte, posición) → (deporte, *) → genérico', () => {
        expect(elegirDefiniciones(defs, 'futbol', 'arquero').map((d) => d.stat_key)).toEqual(['partidos']);
        expect(elegirDefiniciones(defs, 'natacion', 'libre').map((d) => d.stat_key)).toEqual(['competencias']);
        expect(elegirDefiniciones(defs, 'voleibol', 'punta').map((d) => d.stat_key)).toEqual(['asistencia_pct', 'sesiones']);
        expect(elegirDefiniciones(defs, null, null)).toHaveLength(2);
    });
    it('atajadas sin dato = null (no 0); vallas según defensa o arquero; fuente sin construir = null', () => {
        const f: any = { matches_played: 5, minutes_played: 300, goals: 1, assists: 2, saves: null, clean_sheets_gk: 3, clean_sheets_def: 1 };
        const asist = calcularAsistencia([{ status: 'present', excuse_reason: null }]);
        const d = (k: string, fuente = 'futbol_alineacion') => def('futbol', 'x', k, 1, fuente);
        const v = (k: string, code: string | null, fut: any = f) =>
            valoresEstadisticas([d(k)], { futbol: fut, lineupCode: code, asistenciaTemporada: asist, evaluacionesFirmadas: 2, antiguedadMeses: 14 })[0].valor;
        expect(v('atajadas', 'arquero')).toBeNull();
        expect(v('vallas_invictas', 'arquero')).toBe(3);
        expect(v('vallas_invictas', 'defensa')).toBe(1);
        expect(v('partidos', null, null)).toBe(0);      // sin alineaciones: 0 partidos, no «sin dato»
        expect(v('atajadas', 'arquero', null)).toBeNull();
        expect(v('competencias', null)).toBeNull();
        expect(v('evaluaciones', null)).toBe(2);
        expect(v('antiguedad', null)).toBe(14);
        expect(v('asistencia_pct', null)).toBe(100);
    });
});

describe('ultimoPorClave', () => {
    it('toma el último con fecha ≤ hasta', () => {
        const m = ultimoPorClave([
            { metric_key: 'a', fecha: '2026-01-10', v: 1 }, { metric_key: 'a', fecha: '2026-05-10', v: 2 },
            { metric_key: 'a', fecha: '2026-11-10', v: 3 }, { metric_key: 'b', fecha: '2027-01-01', v: 9 },
        ], '2026-06-30');
        expect(m.get('a')!.v).toBe(2);
        expect(m.has('b')).toBe(false);
    });
});

describe('esVallaInvicta', () => {
    const base = { rol: 'arquero' as const, position_code: 'arquero', role: 'starter', minutos: 60, duracion: 80, recibidos: 0 };
    it('arquero ≥ 75 % con 0 recibidos', () => {
        expect(esVallaInvicta(base)).toBe(true);
        expect(esVallaInvicta({ ...base, minutos: 59 })).toBe(false);
        expect(esVallaInvicta({ ...base, recibidos: 1 })).toBe(false);
    });
    it('sin marcador, sin duración o sin minutos no cuenta', () => {
        expect(esVallaInvicta({ ...base, recibidos: null })).toBe(false);
        expect(esVallaInvicta({ ...base, duracion: null })).toBe(false);
        expect(esVallaInvicta({ ...base, minutos: null })).toBe(false);
    });
    it('defensa solo si fue titular; un defensa no suma como arquero', () => {
        expect(esVallaInvicta({ ...base, rol: 'defensa', position_code: 'defensa' })).toBe(true);
        expect(esVallaInvicta({ ...base, rol: 'defensa', position_code: 'defensa', role: 'sub' })).toBe(false);
        expect(esVallaInvicta({ ...base, rol: 'arquero', position_code: 'defensa' })).toBe(false);
    });
});

function mundoFutbol(): Record<string, Fila[]> {
    const m = mundo();
    m.teams = [{ id: T, school_id: S, name: 'Sub-13', sport: 'futbol', default_match_minutes: 60 }];
    m.ficha_jugador_perfiles = [{ ...m.ficha_jugador_perfiles[0] }];
    m.ficha_jugador_posiciones = [{ school_id: null, sport_key: 'futbol', position_key: 'arquero', sigla: 'POR', nombre: 'Arquero', zona_texto: 'Área chica', lineup_code: 'arquero', activo: true }];
    m.ficha_jugador_estadisticas_def = [
        { sport_key: 'futbol', position_key: 'arquero', stat_key: 'partidos', nombre: 'Partidos', fuente: 'futbol_alineacion', orden: 1 },
        { sport_key: 'futbol', position_key: 'arquero', stat_key: 'minutos', nombre: 'Minutos', fuente: 'futbol_alineacion', orden: 2 },
        { sport_key: 'futbol', position_key: 'arquero', stat_key: 'vallas_invictas', nombre: 'Vallas invictas', fuente: 'futbol_vallas', orden: 3 },
        { sport_key: 'futbol', position_key: 'arquero', stat_key: 'atajadas', nombre: 'Atajadas', fuente: 'futbol_alineacion', orden: 4 },
    ];
    // 3 partidos jugados de equipo (60 min c/u por la categoría): 0-0 local, 2-1 visitante (recibió 2... ver abajo), 1-0 sin lado.
    m.match_results = [
        { id: 'm1', team_id: T, status: 'played', match_date: '2026-04-05', is_home: true, home_score: 2, away_score: 0, live_periods_count: null, live_period_minutes: null },
        { id: 'm2', team_id: T, status: 'played', match_date: '2026-05-05', is_home: false, home_score: 3, away_score: 1, live_periods_count: null, live_period_minutes: null },
        { id: 'm3', team_id: T, status: 'played', match_date: '2026-06-05', is_home: null, home_score: 1, away_score: 0, live_periods_count: null, live_period_minutes: null },
        { id: 'm4', team_id: T, status: 'played', match_date: '2026-07-05', is_home: true, home_score: 1, away_score: 0, live_periods_count: null, live_period_minutes: null },
    ];
    m.match_lineups = ['m1', 'm2', 'm3', 'm4'].map((id, i) => ({ id: `l${i + 1}`, school_id: S, team_id: T, source_type: 'team_match', source_id: id }));
    m.match_lineup_players = [
        { lineup_id: 'l1', subject_type: 'child', subject_id: K, role: 'starter', position_code: 'arquero', minutes_played: 60, saves: 4 },
        { lineup_id: 'l2', subject_type: 'child', subject_id: K, role: 'starter', position_code: 'arquero', minutes_played: 60, saves: 6 },
        { lineup_id: 'l3', subject_type: 'child', subject_id: K, role: 'starter', position_code: 'arquero', minutes_played: 60, saves: null },
        { lineup_id: 'l4', subject_type: 'child', subject_id: K, role: 'starter', position_code: 'arquero', minutes_played: 30, saves: 2 }, // 50 %: no es valla
        { lineup_id: 'l1', subject_type: 'child', subject_id: 'otro', role: 'starter', position_code: 'delantero', minutes_played: 60, saves: null },
    ];
    m.football_match_events = [{ school_id: S, team_id: T, source_type: 'team_match', source_id: 'm1', subject_type: 'child', subject_id: 'otro', type: 'goal' }];
    m.performance_entries = [
        { school_id: S, subject_type: 'child', subject_id: K, metric_key: 'salto_largo_cm', value: 140, recorded_at: '2026-05-01T17:00:00Z', context_type: 'prueba_fisica' },
        { school_id: S, subject_type: 'child', subject_id: K, metric_key: 'salto_largo_cm', value: 160, recorded_at: '2026-11-01T17:00:00Z', context_type: 'prueba_fisica' },
        { school_id: S, subject_type: 'child', subject_id: K, metric_key: 'velocidad_30m', value: 5.2, recorded_at: '2026-05-01T17:00:00Z', context_type: 'prueba_fisica' },
        { school_id: S, subject_type: 'child', subject_id: K, metric_key: 'estatura_cm', value: 162, recorded_at: '2026-05-01T17:00:00Z', context_type: 'prueba_fisica' },
        { school_id: S, subject_type: 'child', subject_id: K, metric_key: 'peso_kg', value: 51, recorded_at: '2026-05-01T17:00:00Z', context_type: 'prueba_fisica' },
        { school_id: S, subject_type: 'child', subject_id: 'otro', metric_key: 'salto_largo_cm', value: 999, recorded_at: '2026-05-01T17:00:00Z', context_type: 'prueba_fisica' },
    ];
    m.sport_metric_definitions = [
        { metric_key: 'salto_largo_cm', display_name: 'Salto largo sin impulso', unit: 'cm' },
        { metric_key: 'velocidad_30m', display_name: 'Velocidad 30 m', unit: 's' },
    ];
    m.ficha_jugador_baremos = [
        { school_id: null, metric_key: 'salto_largo_cm', sexo: 'F', edad_min: 12, edad_max: 14, corte_medio: 120, corte_bueno: 150, corte_excelente: 180 },
        // velocidad: sin baremo para su edad → sin nivel
        { school_id: null, metric_key: 'velocidad_30m', sexo: 'F', edad_min: 8, edad_max: 10, corte_medio: 6.5, corte_bueno: 6, corte_excelente: 5.5 },
    ];
    m.children[0].gender = 'F';
    return m;
}

describe('calcularStatsTemporada (compartido con season-stats)', () => {
    it('partidos, minutos, atajadas y vallas; marcador ausente o lado desconocido no cuentan', async () => {
        const r = await calcularStatsTemporada(fakeDb(mundoFutbol()), { schoolId: S, teamId: T });
        const j = r.stats.find((x) => x.subject_id === K)!;
        expect(r.team_matches_played).toBe(4);
        expect(j).toMatchObject({ matches_played: 4, minutes_played: 210, saves: 12 });
        // m1: local 2-0 → recibió 0, 60/60 → valla. m2: visitante 3-1 → recibió 3. m3: sin lado → no cuenta. m4: 30/60 → no.
        expect(j.clean_sheets_gk).toBe(1);
        expect(j.clean_sheets_def).toBe(0);
        expect(r.stats.find((x) => x.subject_id === 'otro')).toMatchObject({ goals: 1, saves: null });
    });
    it('equipo de otra escuela → EquipoAjenoError', async () => {
        await expect(calcularStatsTemporada(fakeDb(mundoFutbol()), { schoolId: 'otra', teamId: T })).rejects.toBeInstanceOf(EquipoAjenoError);
    });
    it('con rango: solo los partidos del rango', async () => {
        const r = await calcularStatsTemporada(fakeDb(mundoFutbol()), { schoolId: S, teamId: T, from: '2026-04-01', to: '2026-04-30' });
        expect(r.team_matches_played).toBe(1);
        expect(r.stats.find((x) => x.subject_id === K)).toMatchObject({ matches_played: 1, minutes_played: 60, clean_sheets_gk: 1 });
    });
});

describe('armarFicha: estadísticas, pruebas y medidas', () => {
    it('las 4 estadísticas del arquero salen del mismo cálculo que season-stats', async () => {
        const f = (await armarFicha(fakeDb(mundoFutbol()), { ...base, nivel: 'coach', verMedia: true, periodoId: 'p2' }))!;
        expect(f.temporada).toBe(2026);
        expect(f.estadisticas.map((e) => [e.key, e.valor])).toEqual([['partidos', 4], ['minutos', 210], ['vallas_invictas', 1], ['atajadas', 12]]);
    });

    it('pruebas: lo vigente al cierre del periodo, nivel por edad y sexo a la fecha de la prueba, sin baremo = sin nivel', async () => {
        const f = (await armarFicha(fakeDb(mundoFutbol()), { ...base, nivel: 'coach', verMedia: true, periodoId: 'p2' }))!;
        // p2 termina el 30-jun: la de noviembre (160) no existe todavía; vale la de mayo (140 → medio).
        expect(f.pruebas.map((p) => [p.metric_key, p.valor, p.nivel])).toEqual([['velocidad_30m', 5.2, null], ['salto_largo_cm', 140, 'medio']]);
        expect(f.pruebas.find((p) => p.metric_key === 'salto_largo_cm')).toMatchObject({ nombre: 'Salto largo sin impulso', unidad: 'cm', fecha: '2026-05-01' });
        // en T4 (cierra en dic.) ya vale la de noviembre
        const t4 = (await armarFicha(fakeDb(mundoFutbol()), { ...base, nivel: 'coach', verMedia: true, periodoId: 'p4' }))!;
        expect(t4.pruebas.find((p) => p.metric_key === 'salto_largo_cm')).toMatchObject({ valor: 160, nivel: 'bueno' });
    });

    it('medidas y ningún dato de otro deportista', async () => {
        const f = (await armarFicha(fakeDb(mundoFutbol()), { ...base, nivel: 'familia', verMedia: true, periodoId: 'p2' }))!;
        expect(f.deportista.medidas).toEqual({ estatura_cm: 162, peso_kg: 51, envergadura_cm: null });
        expect(JSON.stringify(f)).not.toContain('999');
        expect(f.pruebas.some((p) => ['estatura_cm', 'peso_kg'].includes(p.metric_key))).toBe(false);
    });

    it('deporte sin definición propia → genérico con asistencia y sesiones de la temporada', async () => {
        const m = mundoFutbol();
        m.ficha_jugador_perfiles = []; m.teams[0].sport = 'patinaje';
        m.ficha_jugador_estadisticas_def = [
            { sport_key: 'generico', position_key: '*', stat_key: 'asistencia_pct', nombre: 'Asistencia %', fuente: 'asistencia', orden: 1 },
            { sport_key: 'generico', position_key: '*', stat_key: 'sesiones', nombre: 'Sesiones', fuente: 'asistencia', orden: 2 },
        ];
        const f = (await armarFicha(fakeDb(m), { ...base, nivel: 'coach', verMedia: true, periodoId: 'p2' }))!;
        // temporada 2026: 1 presente + 1 tarde + 1 ausente + 1 ausente (agosto) ; la lesión sale del denominador
        expect(f.estadisticas.map((e) => [e.key, e.valor])).toEqual([['asistencia_pct', 50], ['sesiones', 2]]);
        expect(f.asistencia.total).toBe(3); // el periodo sigue siendo solo abril
    });

    it('sin nada cargado: estadísticas honestas (null donde no hay fuente) y sin pruebas', async () => {
        const m = mundoFutbol();
        m.match_results = []; m.match_lineups = []; m.match_lineup_players = []; m.performance_entries = [];
        const f = (await armarFicha(fakeDb(m), { ...base, nivel: 'familia', verMedia: true, periodoId: 'p2' }))!;
        expect(f.estadisticas.map((e) => [e.key, e.valor])).toEqual([['partidos', 0], ['minutos', 0], ['vallas_invictas', 0], ['atajadas', null]]);
        expect(f.pruebas).toEqual([]);
        expect(f.deportista.medidas).toEqual({ estatura_cm: null, peso_kg: null, envergadura_cm: null });
    });
});
