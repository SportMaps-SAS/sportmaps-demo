/**
 * «Qué me falta calificar» (U4): conteos por equipo y periodo con una base en memoria.
 */
import { describe, expect, it } from 'vitest';
import { armarPendientes } from './ficha-pendientes.service';

type Fila = Record<string, any>;
const ESC = 'escuela-1';

function fakeDb(t: Record<string, Fila[]>, lecturas?: string[]) {
    return {
        from(tabla: string) {
            let filas = [...(t[tabla] ?? [])];
            const b: any = {
                select() { lecturas?.push(tabla); return b; },
                eq(c: string, v: any) { filas = filas.filter((f) => f[c] === v); return b; },
                in(c: string, vs: any[]) { filas = filas.filter((f) => vs.includes(f[c])); return b; },
                then(ok: any, ko: any) { return Promise.resolve({ data: filas, error: null }).then(ok, ko); },
            };
            return b;
        },
    } as any;
}

const per = (o: Fila = {}) => ({
    id: 'p1', school_id: ESC, team_id: 'eq1', nombre: 'Trimestre 2', ventana_abre: '2026-06-15', ventana_cierra: '2026-07-15', ...o,
});

function mundo(): Record<string, Fila[]> {
    return {
        teams: [{ id: 'eq1', school_id: ESC, name: 'Sub-10' }, { id: 'eq2', school_id: ESC, name: 'Sub-12' }],
        enrollments: [
            { school_id: ESC, child_id: 'c1', status: 'active', team_id: 'eq1', scheduling_team_id: null },
            { school_id: ESC, child_id: 'c2', status: 'active', team_id: 'eq1', scheduling_team_id: null },
            { school_id: ESC, child_id: 'c3', status: 'active', team_id: 'eq1', scheduling_team_id: null },
            { school_id: ESC, child_id: 'c9', status: 'cancelled', team_id: 'eq1', scheduling_team_id: null },
            { school_id: ESC, child_id: 'c4', status: 'active', team_id: 'eq2', scheduling_team_id: null },
            { school_id: ESC, child_id: 'c5', status: 'active', team_id: null, scheduling_team_id: 'eq2' },
        ],
        children: [{ id: 'c6', school_id: ESC, team_id: 'eq1' }],
        ficha_jugador_evaluaciones: [
            { school_id: ESC, periodo_id: 'p1', subject_type: 'child', subject_id: 'c1', status: 'firmada' },
            { school_id: ESC, periodo_id: 'p1', subject_type: 'child', subject_id: 'c2', status: 'borrador' },
            // quien ya no está en el equipo no cuenta
            { school_id: ESC, periodo_id: 'p1', subject_type: 'child', subject_id: 'c77', status: 'firmada' },
        ],
    };
}

describe('armarPendientes', () => {
    it('sin periodos no lee nada', async () => {
        const lect: string[] = [];
        expect(await armarPendientes(fakeDb(mundo(), lect), { schoolId: ESC, periodos: [], hoy: '2026-07-01' })).toEqual([]);
        expect(lect).toEqual([]);
    });

    it('cuenta total, firmadas y borradores del equipo (incluye los hijos con team_id y excluye los cancelados)', async () => {
        const [p] = await armarPendientes(fakeDb(mundo()), { schoolId: ESC, periodos: [per()], hoy: '2026-07-01' });
        expect(p).toMatchObject({
            periodo_id: 'p1', equipo: 'Sub-10', total: 4, firmadas: 1, borradores: 1, faltan: 3, vencido: false,
        });
    });

    it('el equipo de horario (scheduling_team_id) también cuenta', async () => {
        const [p] = await armarPendientes(fakeDb(mundo()), {
            schoolId: ESC, periodos: [per({ id: 'p2', team_id: 'eq2' })], hoy: '2026-07-01',
        });
        expect(p).toMatchObject({ equipo: 'Sub-12', total: 2, firmadas: 0, faltan: 2 });
    });

    it('si todo está firmado, el equipo no aparece; si el equipo está vacío, tampoco', async () => {
        const db = mundo();
        db.ficha_jugador_evaluaciones = ['c1', 'c2', 'c3', 'c6'].map((id) => ({ school_id: ESC, periodo_id: 'p1', subject_type: 'child', subject_id: id, status: 'firmada' }));
        expect(await armarPendientes(fakeDb(db), { schoolId: ESC, periodos: [per()], hoy: '2026-07-01' })).toEqual([]);
        db.teams.push({ id: 'eq3', school_id: ESC, name: 'Vacío' });
        expect(await armarPendientes(fakeDb(mundo()), { schoolId: ESC, periodos: [per({ id: 'p3', team_id: 'eq3' })], hoy: '2026-07-01' })).toEqual([]);
    });

    it('marca vencido cuando la ventana ya cerró y ordena por quien vence primero', async () => {
        const r = await armarPendientes(fakeDb(mundo()), {
            schoolId: ESC,
            periodos: [per({ id: 'p2', team_id: 'eq2', ventana_cierra: '2026-08-30' }), per()],
            hoy: '2026-07-20',
        });
        expect(r.map((x) => [x.equipo, x.vencido])).toEqual([['Sub-10', true], ['Sub-12', false]]);
    });

    it('un equipo de otra escuela no se cuenta', async () => {
        const r = await armarPendientes(fakeDb(mundo()), { schoolId: ESC, periodos: [per({ team_id: 'eq-ajeno' })], hoy: '2026-07-01' });
        expect(r).toEqual([]);
    });

    it('solo devuelve conteos y nombres de equipo (nada del deportista)', async () => {
        const r = await armarPendientes(fakeDb(mundo()), { schoolId: ESC, periodos: [per()], hoy: '2026-07-01' });
        expect(Object.keys(r[0]).sort()).toEqual([
            'borradores', 'equipo', 'faltan', 'firmadas', 'periodo_id', 'periodo_nombre', 'team_id', 'total', 'vencido', 'ventana_cierra',
        ]);
    });
});
