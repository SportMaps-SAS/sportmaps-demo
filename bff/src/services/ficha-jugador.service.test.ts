/**
 * Ficha del deportista — armador (U3). Cero red: base en memoria, datos de ejemplo.
 */
import { describe, expect, it } from 'vitest';
import {
    armarFicha, bandaDe, calcularAsistencia, calcularAvance, edadEn, mediaPonderada, rollup,
    type Puntaje,
} from './ficha-jugador.service';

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
