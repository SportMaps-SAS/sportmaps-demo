/**
 * Ficha del deportista — ruta de lectura (U3). Cero red: sesión, cliente del usuario
 * (RPCs de nivel + flag) y service_role simulados con una base en memoria.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

type Fila = Record<string, any>;

const h = vi.hoisted(() => ({
    tablas: {} as Record<string, Fila[]>,
    nivel: 'admin' as string,
    verMedia: true,
    flag: true,
    periodoVisible: true,
    errorNivel: null as any,
    lecturas: [] as string[],
    rpcs: [] as { fn: string; args: any }[],
}));

function fakeDb(fuente: () => Record<string, Fila[]>, registrar?: (t: string) => void) {
    return {
        from(tabla: string) {
            let filas = [...(fuente()[tabla] ?? [])];
            const b: any = {
                select() { registrar?.(tabla); return b; },
                eq(c: string, v: any) { filas = filas.filter((f) => f[c] === v); return b; },
                in(c: string, vs: any[]) { filas = filas.filter((f) => vs.includes(f[c])); return b; },
                gte(c: string, v: any) { filas = filas.filter((f) => f[c] >= v); return b; },
                lte(c: string, v: any) { filas = filas.filter((f) => f[c] <= v); return b; },
                lt(c: string, v: any) { filas = filas.filter((f) => f[c] < v); return b; },
                or(expr: string) {
                    const partes = expr.split(',').map((x) => x.split('.'));
                    filas = filas.filter((f) => partes.some(([c, op, v]) => (op === 'is' ? f[c] === null || f[c] === undefined : f[c] === v)));
                    return b;
                },
                order() { return b; },
                limit() { return b; },
                maybeSingle() { return Promise.resolve({ data: filas[0] ?? null, error: null }); },
                then(ok: any, ko: any) { return Promise.resolve({ data: filas, error: null }).then(ok, ko); },
            };
            return b;
        },
    };
}

vi.mock('../config/supabase', () => ({ supabase: fakeDb(() => h.tablas, (t) => h.lecturas.push(t)) }));
vi.mock('../utils/userClient', () => ({
    userClient: () => ({
        from: (t: string) => (t === 'school_settings'
            ? fakeDb(() => ({ school_settings: [{ school_id: ESCUELA, ficha_tecnica_enabled: h.flag }] })).from(t)
            : t === 'ficha_jugador_periodos'
                ? fakeDb(() => ({ ficha_jugador_periodos: h.periodoVisible ? h.tablas.ficha_jugador_periodos : [] })).from(t)
                : fakeDb(() => ({})).from(t)),
        rpc: (fn: string, args: any) => {
            h.rpcs.push({ fn, args });
            if (fn === 'ficha_jugador_puede_ver') return Promise.resolve(h.errorNivel ? { data: null, error: h.errorNivel } : { data: h.nivel, error: null });
            return Promise.resolve({ data: h.verMedia, error: null });
        },
    }),
}));
vi.mock('../middlewares/authMiddleware', () => ({
    optionalAuth: (req: any, _res: any, next: any) => {
        req.user = req.headers.authorization === 'Bearer valido' ? { id: 'u-1' } : null;
        next();
    },
}));

const { default: router } = await import('./ficha-jugador.routes');

const ESCUELA = 'e0000000-0000-4000-8000-000000000001';
const NINO = 'd0000000-0000-4000-8000-000000000001';
const EQUIPO = 'a0000000-0000-4000-8000-000000000001';
const PER = 'b0000000-0000-4000-8000-000000000001';
const EV = 'c0000000-0000-4000-8000-000000000001';

function mundo() {
    const ps = ['a', 'b', 'c', 'd', 'e'].map((k, i) => ({ evaluacion_id: EV, attr_key: k, nombre: k, peso: 1, orden: i, puntaje: 70 }));
    h.tablas = {
        children: [{ id: NINO, school_id: ESCUELA, full_name: 'Valentina Ejemplo', avatar_url: null, date_of_birth: '2012-05-01', team_id: EQUIPO, doc_number: '1020304050', medical_info: 'asma' }],
        ficha_jugador_perfiles: [], enrollments: [{ school_id: ESCUELA, child_id: NINO, team_id: EQUIPO, jersey_number: 9, status: 'active', created_at: '2026-01-01' }],
        teams: [{ id: EQUIPO, name: 'Sub-14', sport: 'voleibol' }], ficha_jugador_posiciones: [],
        ficha_jugador_periodos: [{ id: PER, school_id: ESCUELA, team_id: EQUIPO, tipo: 'trimestre', nombre: 'T3', inicio: '2026-07-01', fin: '2026-09-30', califica: true, estado: 'cerrado' }],
        ficha_jugador_evaluaciones: [{ id: EV, school_id: ESCUELA, subject_type: 'child', subject_id: NINO, periodo_id: PER, periodo_tipo: 'trimestre', periodo_inicio: '2026-07-01', periodo_fin: '2026-09-30', status: 'firmada', fortalezas: 'Buen saque', a_mejorar: null, objetivos: null, firmada_en: '2026-10-01T10:00:00Z' }],
        ficha_jugador_evaluacion_puntajes: ps,
        ficha_jugador_evaluacion_medias: [{ evaluacion_id: EV, media: 70, completa: true }],
        ficha_jugador_evaluacion_firmas: [], ficha_jugador_periodo_extra: [], ficha_jugador_historial_manual: [], attendance_records: [],
    };
}

let server: http.Server;
let url: string;
beforeAll(async () => {
    const app = express();
    app.use('/api/v1/fichas', router);
    app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ error: String(err?.message ?? err) }));
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/fichas`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => { mundo(); h.nivel = 'admin'; h.verMedia = true; h.flag = true; h.errorNivel = null; h.lecturas = []; h.rpcs = []; });

async function pedir(ruta: string, token: string | null = 'valido') {
    const r = await fetch(`${url}${ruta}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { status: r.status, cache: r.headers.get('cache-control') ?? '', json: await r.json().catch(() => null) as any };
}
const ruta = (extra = '') => `/child/${NINO}?school_id=${ESCUELA}${extra}`;

describe('GET /fichas/:subjectType/:subjectId', () => {
    it('sin sesión → 401', async () => {
        expect((await pedir(ruta(), null)).status).toBe(401);
        expect((await pedir(ruta(), 'falso')).status).toBe(401);
    });

    it('parámetros inválidos: tipo/id → 404; falta school_id o periodo malo → 400', async () => {
        expect((await pedir(`/robot/${NINO}?school_id=${ESCUELA}`)).status).toBe(404);
        expect((await pedir(`/child/no-uuid?school_id=${ESCUELA}`)).status).toBe(404);
        expect((await pedir(`/child/${NINO}`)).status).toBe(400);
        expect((await pedir(ruta('&periodo=xx'))).status).toBe(400);
    });

    it("puede_ver 'ninguno' → 404 y NADA leído con service_role", async () => {
        h.nivel = 'ninguno';
        const r = await pedir(ruta());
        expect(r.status).toBe(404);
        expect(h.lecturas).toEqual([]);
        expect(h.rpcs[0]).toEqual({ fn: 'ficha_jugador_puede_ver', args: { p_subject_type: 'child', p_subject_id: NINO, p_school_id: ESCUELA } });
    });

    it('error del RPC de nivel → 500, sin leer nada', async () => {
        h.errorNivel = { message: 'boom' };
        expect((await pedir(ruta())).status).toBe(500);
        expect(h.lecturas).toEqual([]);
    });

    it('flag apagado → 404 ficha_no_habilitada, sin leer nada', async () => {
        h.flag = false;
        const r = await pedir(ruta());
        expect(r.status).toBe(404);
        expect(r.json.error).toBe('ficha_no_habilitada');
        expect(h.lecturas).toEqual([]);
    });

    it('admin → 200 sin caché, con la ficha y sin datos sensibles', async () => {
        const r = await pedir(ruta());
        expect(r.status).toBe(200);
        expect(r.cache).toContain('no-store');
        expect(r.json.nivel).toBe('admin');
        expect(r.json.media).toEqual({ valor: 70, banda: 'Logrado' });
        expect(r.json.deportista).toMatchObject({ nombre: 'Valentina Ejemplo', numero: 9, categoria: 'Sub-14' });
        expect(JSON.stringify(r.json)).not.toMatch(/1020304050|asma/);
    });

    it('familia con media vetada (menor de 10): sin media, con palabras; pregunta por la media con su sesión', async () => {
        h.nivel = 'familia'; h.verMedia = false;
        const r = await pedir(ruta());
        expect(r.status).toBe(200);
        expect(r.json.media).toBeNull();
        expect(r.json.media_oculta).toBe(true);
        expect(r.json.atributos[0].banda).toBe('Logrado');
        expect(h.rpcs.map((x) => x.fn)).toEqual(['ficha_jugador_puede_ver', 'ficha_jugador_familia_ve_media']);
    });

    it('familia con media permitida: ve la media; el staff no pregunta por la media', async () => {
        h.nivel = 'familia';
        expect((await pedir(ruta())).json.media.valor).toBe(70);
        h.rpcs = []; h.nivel = 'coach';
        await pedir(ruta());
        expect(h.rpcs.map((x) => x.fn)).toEqual(['ficha_jugador_puede_ver']);
    });

    it('periodo inexistente → 404', async () => {
        expect((await pedir(ruta('&periodo=b0000000-0000-4000-8000-0000000000ff'))).status).toBe(404);
    });
});

describe('GET /fichas/periodo/:periodoId/tablero (U4)', () => {
    const rutaT = (id = PER, esc = ESCUELA) => `/periodo/${id}/tablero?school_id=${esc}`;

    it('sin sesión → 401; periodo con id malo → 404; falta school_id → 400', async () => {
        expect((await pedir(rutaT(), null)).status).toBe(401);
        expect((await pedir(rutaT('no-uuid'))).status).toBe(404);
        expect((await pedir(`/periodo/${PER}/tablero`)).status).toBe(400);
    });

    it('periodo que la RLS del usuario no deja ver → 404 y NADA leído con service_role', async () => {
        h.periodoVisible = false;
        const r = await pedir(rutaT());
        expect(r.status).toBe(404);
        expect(h.lecturas).toEqual([]);
        h.periodoVisible = true;
    });

    it('flag apagado → 404 ficha_no_habilitada, sin leer nada', async () => {
        h.flag = false;
        const r = await pedir(rutaT());
        expect(r.status).toBe(404);
        expect(r.json.error).toBe('ficha_no_habilitada');
        expect(h.lecturas).toEqual([]);
    });

    it('entrenador del equipo → 200 sin caché con el tablero del equipo', async () => {
        h.tablas.ficha_jugador_perfiles = [{ school_id: ESCUELA, subject_type: 'child', subject_id: NINO, sport_key: 'generico', position_key: 'general' }];
        h.tablas.ficha_jugador_atributos = [];
        h.tablas.teams = [{ id: EQUIPO, school_id: ESCUELA, name: 'Sub-14', sport: 'voleibol' }];
        const r = await pedir(rutaT());
        expect(r.status).toBe(200);
        expect(r.cache).toContain('no-store');
        expect(r.json.periodo.id).toBe(PER);
        expect(r.json.equipo.name).toBe('Sub-14');
        expect(r.json.deportistas.map((d: any) => d.nombre)).toEqual(['Valentina Ejemplo']);
        expect(JSON.stringify(r.json)).not.toMatch(/1020304050|asma|date_of_birth/);
    });
});

describe('GET /fichas/pendientes (U4)', () => {
    const rutaP = (esc = ESCUELA) => `/pendientes?school_id=${esc}`;
    const abierto = () => {
        h.tablas.ficha_jugador_periodos = [{
            id: PER, school_id: ESCUELA, team_id: EQUIPO, nombre: 'T3', califica: true, estado: 'abierto',
            ventana_abre: '2000-01-01', ventana_cierra: '2999-01-01',
        }];
        h.tablas.ficha_jugador_evaluaciones = [];
    };

    it('sin sesión → 401; sin school_id → 400', async () => {
        expect((await pedir(rutaP(), null)).status).toBe(401);
        expect((await pedir('/pendientes')).status).toBe(400);
    });

    it('flag apagado → lista vacía y NADA leído con service_role', async () => {
        h.flag = false;
        abierto();
        const r = await pedir(rutaP());
        expect(r.status).toBe(200);
        expect(r.json.pendientes).toEqual([]);
        expect(h.lecturas).toEqual([]);
    });

    it('periodo abierto con ventana abierta → conteos por equipo, sin caché y sin datos del deportista', async () => {
        abierto();
        h.tablas.teams = [{ id: EQUIPO, school_id: ESCUELA, name: 'Sub-14', sport: 'voleibol' }];
        const r = await pedir(rutaP());
        expect(r.status).toBe(200);
        expect(r.cache).toContain('no-store');
        expect(r.json.pendientes).toHaveLength(1);
        expect(r.json.pendientes[0]).toMatchObject({ equipo: 'Sub-14', total: 1, firmadas: 0, faltan: 1, vencido: false });
        expect(JSON.stringify(r.json)).not.toMatch(/Valentina|1020304050|asma|date_of_birth/);
    });

    it('si la RLS no deja ver ningún periodo → lista vacía', async () => {
        abierto();
        h.periodoVisible = false;
        const r = await pedir(rutaP());
        expect(r.json.pendientes).toEqual([]);
        h.periodoVisible = true;
    });
});
