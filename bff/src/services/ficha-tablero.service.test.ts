/**
 * Tablero del periodo (U4): la regla de la plantilla efectiva (espejo de
 * `_ficha_jugador_plantilla_periodo`) y el armado con una base en memoria.
 */
import { describe, expect, it } from 'vitest';
import {
    armarTablero, deporteDelEquipo, normalizarDeporte, plantillaEfectiva, resumirTablero, sujetosDeInscripciones,
} from './ficha-tablero.service';

const ESC = 'escuela-1';
const at = (o: Record<string, any>) => ({ school_id: null, sport_key: 'futbol', activo: true, fijo_en_todas: false, peso: 1, tipo: 'tecnico', ...o });

describe('plantillaEfectiva', () => {
    const filas = [
        at({ position_key: 'volante', attr_key: 'pase', nombre: 'Pase', orden: 2 }),
        at({ position_key: 'volante', attr_key: 'vision', nombre: 'Visión', orden: 1 }),
        at({ position_key: 'delantero', attr_key: 'remate', nombre: 'Remate', orden: 1 }),
        at({ position_key: 'comun', attr_key: 'actitud', nombre: 'Actitud', orden: 9, fijo_en_todas: true, tipo: 'actitudinal' }),
        at({ position_key: 'comun', attr_key: 'puntualidad', nombre: 'Puntualidad', orden: 10 }),
    ];
    const base = { schoolId: ESC, sport: 'futbol', position: 'volante' };

    it('sin attr_keys: los de la posición + los fijos en todas, ordenados; el común opcional no entra', () => {
        const r = plantillaEfectiva(filas, { ...base, attrKeys: null });
        expect(r.map((a) => a.attr_key)).toEqual(['vision', 'pase', 'actitud']);
    });

    it('con attr_keys (etapa): solo esos + los fijos', () => {
        const r = plantillaEfectiva(filas, { ...base, attrKeys: ['pase', 'puntualidad'] });
        expect(r.map((a) => a.attr_key)).toEqual(['pase', 'actitud', 'puntualidad']);
    });

    it('si el club tiene ALGUNA fila para la posición (aunque apagada), usa solo las suyas', () => {
        const club = [
            ...filas,
            at({ school_id: ESC, position_key: 'volante', attr_key: 'pase', nombre: 'Pase del club', orden: 1 }),
            at({ school_id: ESC, position_key: 'volante', attr_key: 'vision', nombre: 'Visión', orden: 2, activo: false }),
        ];
        const r = plantillaEfectiva(club, { ...base, attrKeys: null });
        expect(r.map((a) => a.nombre)).toEqual(['Pase del club', 'Actitud']);
    });

    it('ignora las filas de otra escuela', () => {
        const otra = [...filas, at({ school_id: 'otra', position_key: 'volante', attr_key: 'x', nombre: 'X' })];
        expect(plantillaEfectiva(otra, { ...base, attrKeys: null }).map((a) => a.attr_key)).not.toContain('x');
    });

    it('la posición «comun» no se duplica a sí misma', () => {
        const r = plantillaEfectiva(filas, { ...base, position: 'comun', attrKeys: ['puntualidad'] });
        expect(r.map((a) => a.attr_key)).toEqual(['actitud', 'puntualidad']);
    });
});

describe('deporte del equipo', () => {
    const conPos = new Set(['futbol', 'natacion', 'generico']);
    it('normaliza tildes y espacios', () => expect(normalizarDeporte(' Fútbol Sala ')).toBe('futbol_sala'));
    it('fútbol → futbol; deporte sin catálogo → generico', () => {
        expect(deporteDelEquipo('Fútbol', conPos)).toBe('futbol');
        expect(deporteDelEquipo('Natación', conPos)).toBe('natacion');
        expect(deporteDelEquipo('Patinaje', conPos)).toBe('generico');
        expect(deporteDelEquipo(null, conPos)).toBe('generico');
    });
});

describe('sujetosDeInscripciones', () => {
    it('toma activos y pausados, descarta el resto y no duplica', () => {
        const r = sujetosDeInscripciones(
            [
                { child_id: 'c1', status: 'active' },
                { child_id: 'c1', status: 'paused' },
                { child_id: 'c2', status: 'cancelled' },
                { user_id: 'u1', status: null },
                { unregistered_athlete_id: 'n1', status: 'active' },
            ],
            [{ id: 'c3' }, { id: 'c1' }],
        );
        expect(r.map((s) => `${s.subject_type}:${s.subject_id}`).sort()).toEqual(['child:c1', 'child:c3', 'profile:u1', 'unregistered:n1']);
    });
});

describe('resumirTablero', () => {
    it('cuenta firmadas, borradores y sin empezar', () => {
        const r = resumirTablero([
            { posicion_pendiente: false, evaluacion: { status: 'firmada' } },
            { posicion_pendiente: false, evaluacion: { status: 'borrador' } },
            { posicion_pendiente: true, evaluacion: null },
            { posicion_pendiente: false, evaluacion: null },
        ]);
        expect(r).toEqual({ total: 4, firmadas: 1, borradores: 1, sin_empezar: 2, sin_posicion: 1 });
    });
});

// ---------------------------------------------------------------------------
// Armado con base en memoria
// ---------------------------------------------------------------------------
type Fila = Record<string, any>;
function fakeDb(t: Record<string, Fila[]>) {
    return {
        from(tabla: string) {
            let filas = [...(t[tabla] ?? [])];
            const b: any = {
                select() { return b; },
                eq(c: string, v: any) { filas = filas.filter((f) => f[c] === v); return b; },
                in(c: string, vs: any[]) { filas = filas.filter((f) => vs.includes(f[c])); return b; },
                lt(c: string, v: any) { filas = filas.filter((f) => f[c] < v); return b; },
                or(expr: string) {
                    const partes = expr.split(',').map((p) => p.split('.'));
                    filas = filas.filter((f) => partes.some(([c, op, v]) => (op === 'is' ? f[c] === null || f[c] === undefined : f[c] === v)));
                    return b;
                },
                order(c: string, o?: { ascending?: boolean }) {
                    filas.sort((x, y) => (String(x[c]) < String(y[c]) ? -1 : 1) * (o?.ascending === false ? -1 : 1));
                    return b;
                },
                then(ok: any, ko: any) { return Promise.resolve({ data: filas, error: null }).then(ok, ko); },
            };
            return b;
        },
    } as any;
}

const periodo = {
    id: 'p2', school_id: ESC, team_id: 'eq1', nombre: 'Trimestre 2', tipo: 'trimestre', inicio: '2026-04-01', fin: '2026-06-30',
    ventana_abre: '2026-06-15', ventana_cierra: '2026-07-15', califica: true, estado: 'abierto', attr_keys: null,
};

function tablas(): Record<string, Fila[]> {
    return {
        teams: [{ id: 'eq1', school_id: ESC, name: 'Sub-10', sport: 'Fútbol' }],
        enrollments: [
            { school_id: ESC, child_id: 'c1', status: 'active', team_id: 'eq1' },
            { school_id: ESC, child_id: 'c2', status: 'active', team_id: 'eq1' },
            { school_id: ESC, child_id: 'c9', status: 'cancelled', team_id: 'eq1' },
        ],
        children: [
            { id: 'c1', school_id: ESC, team_id: null, full_name: 'Zoe Pérez', avatar_url: null },
            { id: 'c2', school_id: ESC, team_id: null, full_name: 'Ana Gómez', avatar_url: 'a.png' },
        ],
        ficha_jugador_perfiles: [{ school_id: ESC, subject_type: 'child', subject_id: 'c1', sport_key: 'futbol', position_key: 'volante' }],
        ficha_jugador_posiciones: [
            { school_id: null, sport_key: 'futbol', position_key: 'volante', sigla: 'VOL', nombre: 'Volante', orden: 1, activo: true },
            { school_id: null, sport_key: 'generico', position_key: 'general', sigla: 'GEN', nombre: 'General', orden: 1, activo: true },
        ],
        ficha_jugador_atributos: ['pase', 'vision', 'control', 'remate'].map((k, i) =>
            ({ school_id: null, sport_key: 'futbol', position_key: 'volante', attr_key: k, nombre: k, peso: 1, orden: i, activo: true, tipo: 'tecnico', fijo_en_todas: false })),
        ficha_jugador_evaluaciones: [
            { id: 'e-act', school_id: ESC, periodo_id: 'p2', subject_type: 'child', subject_id: 'c1', version: 3, status: 'borrador', fortalezas: 'Buen pase', periodo_inicio: '2026-04-01', periodo_fin: '2026-06-30' },
            { id: 'e-ant', school_id: ESC, periodo_id: 'p1', subject_type: 'child', subject_id: 'c1', version: 2, status: 'firmada', periodo_inicio: '2026-01-01', periodo_fin: '2026-03-31' },
        ],
        ficha_jugador_evaluacion_puntajes: [
            ...['pase', 'vision', 'control', 'remate'].map((k, i) => ({ evaluacion_id: 'e-act', attr_key: k, peso: 1, orden: i, puntaje: 60 + i * 10 })),
            ...['pase', 'vision', 'control', 'remate'].map((k, i) => ({ evaluacion_id: 'e-ant', attr_key: k, peso: 1, orden: i, puntaje: 40 })),
        ],
        ficha_jugador_evaluacion_medias: [],
        ficha_jugador_periodos: [{ id: 'p1', nombre: 'Trimestre 1' }],
    };
}

describe('armarTablero', () => {
    it('lista el equipo ordenado, con plantilla, borrador con media y la firmada anterior', async () => {
        const t = await armarTablero(fakeDb(tablas()), { schoolId: ESC, periodo });
        expect(t.deportistas.map((d) => d.nombre)).toEqual(['Ana Gómez', 'Zoe Pérez']);
        expect(t.sport_key).toBe('futbol');

        const zoe = t.deportistas.find((d) => d.nombre === 'Zoe Pérez')!;
        expect(zoe.position_key).toBe('volante');
        expect(zoe.atributos.map((a) => a.attr_key)).toEqual(['pase', 'vision', 'control', 'remate']);
        expect(zoe.evaluacion).toMatchObject({ id: 'e-act', version: 3, status: 'borrador', fortalezas: 'Buen pase' });
        expect(zoe.evaluacion!.media).toBe(75); // (60+70+80+90)/4
        expect(zoe.anterior).toMatchObject({ nombre: 'Trimestre 1', puntajes: { pase: 40, vision: 40, control: 40, remate: 40 } });
    });

    it('sin posición en un deporte con posiciones: pendiente, sin atributos ni evaluación', async () => {
        const t = await armarTablero(fakeDb(tablas()), { schoolId: ESC, periodo });
        const ana = t.deportistas.find((d) => d.nombre === 'Ana Gómez')!;
        expect(ana.posicion_pendiente).toBe(true);
        expect(ana.atributos).toEqual([]);
        expect(ana.evaluacion).toBeNull();
        expect(t.resumen).toEqual({ total: 2, firmadas: 0, borradores: 1, sin_empezar: 1, sin_posicion: 1 });
        expect(t.posiciones.map((p) => p.position_key)).toContain('volante');
    });

    it('equipo de un deporte sin catálogo usa «generico/general» y no pide posición', async () => {
        const db = tablas();
        db.teams = [{ id: 'eq1', school_id: ESC, name: 'Patín', sport: 'Patinaje' }];
        db.ficha_jugador_atributos = ['tecnica', 'tactica'].map((k, i) =>
            ({ school_id: null, sport_key: 'generico', position_key: 'general', attr_key: k, nombre: k, peso: 1, orden: i, activo: true, tipo: 'tecnico', fijo_en_todas: false }));
        db.ficha_jugador_perfiles = [];
        db.ficha_jugador_evaluaciones = [];
        const t = await armarTablero(fakeDb(db), { schoolId: ESC, periodo });
        expect(t.sport_key).toBe('generico');
        expect(t.deportistas.every((d) => d.position_key === 'general' && !d.posicion_pendiente)).toBe(true);
        expect(t.deportistas[0].atributos.map((a) => a.attr_key)).toEqual(['tecnica', 'tactica']);
    });

    it('no incluye datos personales (solo nombre y avatar)', async () => {
        const t = await armarTablero(fakeDb(tablas()), { schoolId: ESC, periodo });
        expect(Object.keys(t.deportistas[0]).sort()).toEqual(
            ['anterior', 'atributos', 'avatar_url', 'evaluacion', 'nombre', 'posicion_pendiente', 'position_key', 'sport_key', 'subject_id', 'subject_type'].sort());
    });
});
