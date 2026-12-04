/**
 * Batería F6 — /api/v1/bateria/ia (spec bateria-de-pruebas §9b): permisos, «sin IA
 * primero», privacidad del prompt, cupo (402), salida inválida (502 sin cobrar), caché y
 * purga de vencidos. Cero red: sesión, cliente del usuario (RLS + bateria_puede_ver),
 * service_role, storage, libro de cupo y modelo simulados. Datos de ejemplo, nunca reales.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { PDF_MINIMO, xlsxMonster } from '../services/__fixtures__/bateriaIaArchivos';
import { FakeTacticalAiLedger } from '../services/__fixtures__/fakeTacticalAiLedger';

type Fila = Record<string, any>;

const h = vi.hoisted(() => {
    process.env.BATERIA_IA_PER_MINUTE = '1000';
    process.env.BATERIA_IA_UPLOADS_PER_MINUTE = '1000';
    return {
        tablas: {} as Record<string, Fila[]>,
        storage: new Map<string, Buffer>(),
        storageRemovidos: [] as string[],
        /** Nivel de bateria_puede_ver con sujeto 'aspirante' (staff de la escuela), por escuela. */
        nivelEscuela: {} as Record<string, string>,
        /** Nivel para un deportista concreto. */
        nivelSujeto: 'admin',
        /** Lo que la RLS deja ver (null = lo mismo que la base). */
        visibles: null as Record<string, Fila[]> | null,
        ledger: null as any,
        llm: vi.fn(),
    };
});

/** Query builder mínimo de PostgREST sobre filas en memoria. */
function fakeDb(fuente: () => Record<string, Fila[]>, escribible = false) {
    return {
        from(tabla: string) {
            let filas = [...(fuente()[tabla] ?? [])];
            let borrar = false;
            const b: any = {
                select() { return b; },
                eq(c: string, v: any) { filas = filas.filter((f) => f[c] === v); return b; },
                neq(c: string, v: any) { filas = filas.filter((f) => f[c] !== v); return b; },
                in(c: string, vs: any[]) {
                    filas = filas.filter((f) => vs.includes(f[c]));
                    if (borrar) {
                        const ids = new Set(filas.map((f) => f.id));
                        h.tablas[tabla] = (h.tablas[tabla] ?? []).filter((f) => !ids.has(f.id));
                        return Promise.resolve({ error: null });
                    }
                    return b;
                },
                lt(c: string, v: any) { filas = filas.filter((f) => f[c] != null && f[c] < v); return b; },
                order(c: string, o?: { ascending?: boolean }) {
                    const asc = o?.ascending !== false;
                    filas.sort((a, z) => (a[c] < z[c] ? -1 : a[c] > z[c] ? 1 : 0) * (asc ? 1 : -1));
                    return b;
                },
                limit(n: number) { filas = filas.slice(0, n); return b; },
                maybeSingle() { return Promise.resolve({ data: filas[0] ?? null, error: null }); },
                insert(x: Fila | Fila[]) {
                    if (!escribible) return Promise.resolve({ error: { code: '42501', message: 'rls' } });
                    const nuevas = Array.isArray(x) ? x : [x];
                    if (tabla === 'bateria_ia_cache' && (h.tablas[tabla] ?? []).some((f) => nuevas.some((n) => n.hash === f.hash && n.tipo === f.tipo && n.school_id === f.school_id))) {
                        return Promise.resolve({ error: { code: '23505' } });
                    }
                    h.tablas[tabla] = [...(h.tablas[tabla] ?? []), ...nuevas];
                    return Promise.resolve({ error: null });
                },
                delete() { borrar = true; return b; },
                then(ok: any, ko: any) { return Promise.resolve({ data: filas, error: null }).then(ok, ko); },
            };
            return b;
        },
    };
}

vi.mock('../config/supabase', async () => {
    const { FakeTacticalAiLedger } = await import('../services/__fixtures__/fakeTacticalAiLedger');
    h.ledger = new FakeTacticalAiLedger();
    const L = () => h.ledger;
    const handlers: Record<string, (a: any) => Promise<any>> = {
        tactical_ai_reserve: (a) => L().reserve({ schoolId: a.p_school_id, userId: a.p_user_id, sport: a.p_sport, estimateMicro: a.p_estimate_micro_usd }),
        tactical_ai_settle: (a) => L().settle({
            reservationId: a.p_reservation_id, costMicro: a.p_cost_micro_usd, provider: a.p_provider, model: a.p_model,
            tokens: { input: a.p_input_tokens, output: a.p_output_tokens, cacheRead: a.p_cache_read_tokens, cacheWrite: a.p_cache_write_tokens },
        }),
        tactical_ai_release: (a) => L().release(a.p_reservation_id),
        tactical_ai_record_cache_hit: (a) => L().cacheHit({ schoolId: a.p_school_id, userId: a.p_user_id, sport: a.p_sport }),
        tactical_ai_user_balance: (a) => L().balance(a.p_school_id, a.p_user_id),
    };
    return {
        supabase: {
            ...fakeDb(() => h.tablas, true),
            rpc: async (name: string, args: any) => {
                const fn = handlers[name];
                if (!fn) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
                try { return { data: await fn(args), error: null }; } catch (e: any) { return { data: null, error: e }; }
            },
            storage: {
                from: () => ({
                    upload: async (path: string, datos: Buffer) => { h.storage.set(path, Buffer.from(datos)); return { data: { path }, error: null }; },
                    remove: async (paths: string[]) => { for (const p of paths) { h.storage.delete(p); h.storageRemovidos.push(p); } return { data: [], error: null }; },
                    download: async (path: string) => {
                        const b = h.storage.get(path);
                        return b ? { data: new Blob([b]), error: null } : { data: null, error: { message: 'not found' } };
                    },
                }),
            },
        },
    };
});

const NIL = '00000000-0000-0000-0000-000000000000';
vi.mock('../utils/userClient', () => ({
    userClient: () => ({
        ...fakeDb(() => h.visibles ?? h.tablas),
        rpc: (fn: string, a: any) => {
            if (fn !== 'bateria_puede_ver') return Promise.resolve({ data: null, error: { code: 'PGRST202' } });
            const nivel = a.p_subject_type === 'aspirante' && a.p_subject_id === NIL
                ? h.nivelEscuela[a.p_school_id] ?? 'ninguno'
                : h.nivelSujeto;
            return Promise.resolve({ data: nivel, error: null });
        },
    }),
}));

vi.mock('../middlewares/authMiddleware', () => ({
    requireAuth: (req: any, res: any, next: any) => {
        const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
        if (!m) return res.status(401).json({ error: 'Token de autorización requerido.' });
        req.user = { id: m[1] === 'pobre' ? 'u-pobre' : 'u-1', email: 'x@t.co' };
        req.schoolId = 'cualquiera';
        next();
    },
}));

vi.mock('../services/bateria-ia-llm', async (importOriginal) => {
    const real: any = await importOriginal();
    return { ...real, generarJsonBateria: (p: any) => h.llm(p) };
});

const { default: router } = await import('./bateria-ia.routes');

const ESCUELA = 'e0000000-0000-4000-8000-000000000001';
const OTRA = 'e0000000-0000-4000-8000-000000000002';
const BAT = 'b0000000-0000-4000-8000-000000000001';
const J0 = 'a0000000-0000-4000-8000-000000000000';
const J1 = 'a1000000-0000-4000-8000-000000000001';
const J_OTRA = 'a9000000-0000-4000-8000-000000000009';
const R0 = 'f0000000-0000-4000-8000-000000000000';
const R1 = 'f1000000-0000-4000-8000-000000000001';
const R2 = 'f2000000-0000-4000-8000-000000000002';
const C1 = 'c1000000-0000-4000-8000-000000000001';
const ASP = 'd1000000-0000-4000-8000-000000000001';
const DOC_PDF = '0d000000-0000-4000-8000-000000000001';
const DOC_XLSX = '0d000000-0000-4000-8000-000000000002';

let base = '';
let server: http.Server;
beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1/bateria/ia', router);
    server = http.createServer(app);
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/bateria/ia`;
});
afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

const respuestaLlm = (texto: unknown, model = 'claude-sonnet-5-5') => ({
    texto: typeof texto === 'string' ? texto : JSON.stringify(texto), provider: 'claude', model,
    tokens: { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 },
});
const GRUPO_OK = {
    resumen: 'El grupo está parejo en saque.', fortalezas: [{ texto: 'Saque estable', pruebas: ['saque'] }], debilidades: [],
    progreso: { mejoraron: [{ id: 'd1', detalle: 'Subió 15 puntos en saque' }], retrocedieron: [] },
    propuestas: [{ titulo: 'Recepción', detalle: 'Dos sesiones por semana', pruebas: ['saque'] }],
};

beforeEach(() => {
    h.ledger = new FakeTacticalAiLedger();
    h.llm.mockReset();
    h.visibles = null;
    h.nivelEscuela = { [ESCUELA]: 'admin' };
    h.nivelSujeto = 'admin';
    h.storage.clear();
    h.storageRemovidos = [];
    h.storage.set(`${ESCUELA}/${DOC_PDF}-manual.pdf`, PDF_MINIMO);
    h.storage.set(`${ESCUELA}/${DOC_XLSX}-Evaluacion.xlsx`, xlsxMonster());
    h.tablas = {
        school_settings: [{ school_id: ESCUELA, bateria_enabled: true }, { school_id: OTRA, bateria_enabled: true }],
        schools: [{ id: ESCUELA, name: 'Club de Prueba' }],
        profiles: [{ id: 'u-pobre', full_name: 'Entrenador Ejemplo' }],
        bateria_definiciones: [{ id: BAT, school_id: ESCUELA, sport_key: 'voleibol' }],
        bateria_pruebas: [
            { bateria_id: BAT, clave: 'saque', nombre: 'Saque con dirección', calculo: 'aciertos', orden: 1, activo: true, campos: [{ clave: 'z1', etiqueta: 'Zona 1', max: 5 }, { clave: 'z6', etiqueta: 'Zona 6', max: 5 }] },
            { bateria_id: BAT, clave: 'abdominales', nombre: 'Abdominales (1 min)', calculo: 'repeticiones', orden: 2, activo: true, campos: [{ clave: 'valor', etiqueta: 'Repeticiones', max: 150 }] },
        ],
        bateria_jornadas: [
            { id: J0, school_id: ESCUELA, bateria_id: BAT, fecha_inicio: '2026-09-01', estado: 'cerrada' },
            { id: J1, school_id: ESCUELA, bateria_id: BAT, fecha_inicio: '2026-12-01', estado: 'abierta' },
            { id: J_OTRA, school_id: OTRA, bateria_id: 'b-otra', fecha_inicio: '2026-12-01', estado: 'abierta' },
        ],
        // Datos personales que NUNCA deben llegar a la IA (el BFF ni los lee).
        bateria_aspirantes: [{ id: ASP, school_id: ESCUELA, jornada_id: J1, nombre: 'Valentina Rojas', telefono: '3001234567', documento: '1012345678' }],
        school_athletes: [{ id: C1, school_id: ESCUELA, full_name: 'Mariana Gómez', phone: '3109876543' }],
        bateria_resultados: [
            { id: R0, jornada_id: J0, school_id: ESCUELA, subject_type: 'child', subject_id: C1, team_id: 't1', posicion_key: 'punta', sexo: 'F', edad: 13, categoria: 'U15', pct_tecnico: 0.5, calif_tecnico: 'medio', pct_fisico: 0.6, calif_fisico: 'medio', estado: 'cerrado' },
            { id: R1, jornada_id: J1, school_id: ESCUELA, subject_type: 'child', subject_id: C1, team_id: 't1', posicion_key: 'punta', sexo: 'F', edad: 14, categoria: 'U15', pct_tecnico: 0.65, calif_tecnico: 'medio', pct_fisico: 0.8, calif_fisico: 'alto', estado: 'borrador' },
            { id: R2, jornada_id: J1, school_id: ESCUELA, subject_type: 'aspirante', subject_id: ASP, team_id: null, posicion_key: null, sexo: 'F', edad: 15, categoria: 'U17', pct_tecnico: 0.4, calif_tecnico: 'bajo', pct_fisico: null, calif_fisico: null, estado: 'borrador' },
        ],
        bateria_mediciones: [
            { resultado_id: R0, prueba_clave: 'saque', valor: 0.5, derivado: null, nivel: null, observacion: 'Mariana llegó tarde' },
            { resultado_id: R1, prueba_clave: 'saque', valor: 0.65, derivado: null, nivel: null, observacion: 'Mariana mejoró, llamar al 3109876543' },
            { resultado_id: R1, prueba_clave: 'abdominales', valor: 42, derivado: null, nivel: 'alto', observacion: null },
            { resultado_id: R2, prueba_clave: 'saque', valor: 0.4, derivado: null, nivel: null, observacion: 'Valentina' },
        ],
        bateria_documentos: [
            { id: DOC_PDF, school_id: ESCUELA, tipo: 'manual', nombre: 'manual.pdf', mime: 'application/pdf', bytes: PDF_MINIMO.length, storage_path: `${ESCUELA}/${DOC_PDF}-manual.pdf`, borrar_despues: null },
            { id: DOC_XLSX, school_id: ESCUELA, tipo: 'planilla', nombre: 'Evaluacion.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: 100, storage_path: `${ESCUELA}/${DOC_XLSX}-Evaluacion.xlsx`, borrar_despues: '2027-03-01T00:00:00.000Z' },
        ],
        bateria_ia_cache: [],
    };
});

const post = (ruta: string, body: unknown, token: string | null = 'valido') => fetch(`${base}${ruta}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
});

function multipart(campos: Record<string, string | string[]>, archivos: { nombre: string; datos: Buffer; tipo?: string }[]) {
    const bnd = '----bateria' + Math.random().toString(16).slice(2);
    const partes: Buffer[] = [];
    for (const [k, v] of Object.entries(campos)) {
        for (const x of Array.isArray(v) ? v : [v]) partes.push(Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${x}\r\n`));
    }
    for (const a of archivos) {
        partes.push(Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="archivos"; filename="${a.nombre}"\r\nContent-Type: ${a.tipo ?? 'application/octet-stream'}\r\n\r\n`), a.datos, Buffer.from('\r\n'));
    }
    partes.push(Buffer.from(`--${bnd}--\r\n`));
    return { body: Buffer.concat(partes), contentType: `multipart/form-data; boundary=${bnd}` };
}
const subir = (m: ReturnType<typeof multipart>, token: string | null = 'valido') => fetch(`${base}/documentos`, {
    method: 'POST', headers: { 'Content-Type': m.contentType, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: m.body,
});

const usuario = () => h.ledger.user(ESCUELA, 'u-1');

describe('sesión y alcance', () => {
    it('sin sesión → 401 en todos', async () => {
        for (const [ruta, body] of [
            ['/configurar', { school_id: ESCUELA, documento_ids: [DOC_PDF] }],
            ['/leer-planilla', { jornada_id: J1, documento_id: DOC_PDF }],
            ['/analizar', { jornada_id: J1 }],
            ['/analizar-deportista', { resultado_id: R1 }],
        ] as const) {
            expect((await post(ruta, body, null)).status).toBe(401);
        }
        expect((await subir(multipart({ school_id: ESCUELA }, [{ nombre: 'm.pdf', datos: PDF_MINIMO }]), null)).status).toBe(401);
        expect(h.llm).not.toHaveBeenCalled();
    });

    it('familia → 403 (aunque vea la jornada y el resultado cerrado de su hijo)', async () => {
        h.nivelEscuela = { [ESCUELA]: 'ninguno' };
        h.nivelSujeto = 'familia';
        expect((await post('/analizar', { jornada_id: J1 })).status).toBe(403);
        expect((await post('/analizar-deportista', { resultado_id: R1 })).status).toBe(403);
        expect((await post('/leer-planilla', { jornada_id: J1, documento_id: DOC_PDF })).status).toBe(403);
        expect((await post('/configurar', { school_id: ESCUELA, documento_ids: [DOC_PDF] })).status).toBe(403);
        expect((await subir(multipart({ school_id: ESCUELA, tipo: 'foto' }, [{ nombre: 'm.pdf', datos: PDF_MINIMO }]))).status).toBe(403);
        expect(h.llm).not.toHaveBeenCalled();
        expect(h.storage.size).toBe(2);
    });

    it('otra escuela: lo que la RLS no deja ver → 404; su escuela sin ser staff → 403', async () => {
        h.visibles = { ...h.tablas, bateria_jornadas: h.tablas.bateria_jornadas.filter((j) => j.school_id === OTRA), bateria_resultados: [], bateria_documentos: [] };
        h.nivelEscuela = { [OTRA]: 'admin' };
        expect((await post('/analizar', { jornada_id: J1 })).status).toBe(404);
        expect((await post('/analizar-deportista', { resultado_id: R1 })).status).toBe(404);
        expect((await post('/leer-planilla', { jornada_id: J_OTRA, documento_id: DOC_PDF })).status).toBe(404);
        expect((await post('/configurar', { school_id: ESCUELA, documento_ids: [DOC_PDF] })).status).toBe(403);
        expect((await post('/configurar', { school_id: OTRA, documento_ids: [DOC_PDF] })).status).toBe(404);
        expect(h.llm).not.toHaveBeenCalled();
    });

    it('configurar es solo del admin; un entrenador no sube manuales', async () => {
        h.nivelEscuela = { [ESCUELA]: 'coach' };
        expect((await post('/configurar', { school_id: ESCUELA, documento_ids: [DOC_PDF] })).status).toBe(403);
        expect((await subir(multipart({ school_id: ESCUELA, tipo: 'manual' }, [{ nombre: 'm.pdf', datos: PDF_MINIMO }]))).status).toBe(403);
        const ok = await subir(multipart({ school_id: ESCUELA, tipo: 'foto' }, [{ nombre: 'hoja.pdf', datos: PDF_MINIMO }]));
        expect(ok.status).toBe(201);
    });
});

describe('POST /documentos', () => {
    it('sube al bucket privado, registra con retención por tipo y avisa la plantilla de Monster', async () => {
        const r = await subir(multipart({ school_id: ESCUELA, tipo: ['manual', 'planilla'] }, [
            { nombre: 'Manual del club.pdf', datos: PDF_MINIMO, tipo: 'application/pdf' },
            { nombre: 'Evaluacion_Monsters_un_trimestre.xlsx', datos: xlsxMonster() },
        ]));
        expect(r.status).toBe(201);
        const j: any = await r.json();
        expect(j.documentos).toHaveLength(2);
        expect(j.documentos[0]).toMatchObject({ tipo: 'manual', mime: 'application/pdf', borrar_despues: null, usar_parser: false });
        expect(j.documentos[1]).toMatchObject({ tipo: 'planilla', usar_parser: true });
        const dias = (Date.parse(j.documentos[1].borrar_despues) - Date.now()) / 86_400_000;
        expect(dias).toBeGreaterThan(89.9);
        expect(dias).toBeLessThan(90.1);
        const filas = h.tablas.bateria_documentos.filter((d) => j.documentos.some((x: any) => x.id === d.id));
        expect(filas.every((f) => f.school_id === ESCUELA && f.subido_por === 'u-1' && f.storage_path.startsWith(`${ESCUELA}/${f.id}-`))).toBe(true);
        expect(filas.every((f) => h.storage.has(f.storage_path))).toBe(true);
        expect(h.llm).not.toHaveBeenCalled();
    });

    it('purga al subir los vencidos de ESA escuela (storage + fila), no los de otra', async () => {
        const vencido = { id: 'v-1', school_id: ESCUELA, tipo: 'foto', nombre: 'vieja.jpg', mime: 'image/jpeg', bytes: 10, storage_path: `${ESCUELA}/v-1-vieja.jpg`, borrar_despues: '2026-01-01T00:00:00.000Z' };
        const ajeno = { ...vencido, id: 'v-2', school_id: OTRA, storage_path: `${OTRA}/v-2-vieja.jpg` };
        h.tablas.bateria_documentos.push(vencido, ajeno);
        h.storage.set(vencido.storage_path, Buffer.from('x'));
        h.storage.set(ajeno.storage_path, Buffer.from('x'));
        const r = await subir(multipart({ school_id: ESCUELA, tipo: 'foto' }, [{ nombre: 'hoja.pdf', datos: PDF_MINIMO }]));
        expect(r.status).toBe(201);
        expect(((await r.json()) as any).purgados).toBe(1);
        expect(h.storage.has(vencido.storage_path)).toBe(false);
        expect(h.tablas.bateria_documentos.some((d) => d.id === 'v-1')).toBe(false);
        expect(h.storage.has(ajeno.storage_path)).toBe(true);
        expect(h.tablas.bateria_documentos.some((d) => d.id === 'v-2')).toBe(true);
        // Los manuales (borrar_despues NULL) no se tocan.
        expect(h.tablas.bateria_documentos.some((d) => d.id === DOC_PDF)).toBe(true);
    });

    it('rechaza formatos por firma y más de 5 archivos', async () => {
        const exe = await subir(multipart({ school_id: ESCUELA }, [{ nombre: 'manual.pdf', datos: Buffer.from('MZ esto no es un pdf de verdad') }]));
        expect(exe.status).toBe(415);
        const seis = await subir(multipart({ school_id: ESCUELA, tipo: 'foto' }, Array.from({ length: 6 }, (_, i) => ({ nombre: `${i}.pdf`, datos: PDF_MINIMO }))));
        expect(seis.status).toBe(400);
    });
});

describe('sin IA primero: el Excel de Monster', () => {
    it('leer-planilla y configurar responden usar_parser sin llamar al modelo ni reservar', async () => {
        const a = await post('/leer-planilla', { jornada_id: J1, documento_id: DOC_XLSX });
        expect(a.status).toBe(200);
        expect(await a.json()).toMatchObject({ usar_parser: true, documento_id: DOC_XLSX });
        const b = await post('/configurar', { school_id: ESCUELA, documento_ids: [DOC_PDF, DOC_XLSX] });
        expect(b.status).toBe(200);
        expect(await b.json()).toMatchObject({ usar_parser: true, documento_id: DOC_XLSX });
        expect(h.llm).not.toHaveBeenCalled();
        expect(h.ledger.calls).not.toContain('reserve');
    });
});

describe('POST /analizar (grupo)', () => {
    it('a la IA no le llegan nombres, teléfonos, documentos ni ids reales; los ids vuelven traducidos', async () => {
        h.llm.mockResolvedValue(respuestaLlm(GRUPO_OK));
        const r = await post('/analizar', { jornada_id: J1 });
        expect(r.status).toBe(200);
        expect(h.llm).toHaveBeenCalledTimes(1);
        const peticion = h.llm.mock.calls[0][0];
        expect(peticion.modelo).toBe('sonnet');
        expect(peticion.archivos ?? []).toEqual([]);
        // Lo que viaja al modelo (schoolId es solo para el registro de uso local).
        const prompt = JSON.stringify({ system: peticion.system, user: peticion.user, archivos: peticion.archivos });
        for (const prohibido of ['Valentina', 'Rojas', 'Mariana', 'Gómez', '3001234567', '1012345678', '3109876543', C1, ASP, R1, R2, ESCUELA, 'Club de Prueba', 'llegó tarde']) {
            expect(prompt).not.toContain(prohibido);
        }
        // Sí llegan edad, sexo, posición, categoría, valores, niveles y la jornada anterior.
        expect(peticion.user).toContain('"edad":14');
        expect(peticion.user).toContain('"posicion":"punta"');
        expect(peticion.user).toContain('"anterior":{"tecnico_pct":0.5');
        const j: any = await r.json();
        expect(j.analisis.progreso.mejoraron).toEqual([{ id: 'd1', detalle: 'Subió 15 puntos en saque' }]);
        expect(j.ids.d1).toEqual({ resultado_id: R1, subject_type: 'child', subject_id: C1 });
        expect(j.ids.d2).toEqual({ resultado_id: R2, subject_type: 'aspirante', subject_id: ASP });
        expect(j.cached).toBe(false);
        expect(usuario().used).toBeGreaterThan(0);
        expect(usuario().reserved).toBe(0);
    });

    it('la caché evita la segunda llamada (y no cobra)', async () => {
        h.llm.mockResolvedValue(respuestaLlm(GRUPO_OK));
        const a = await post('/analizar', { jornada_id: J1 });
        expect(a.status).toBe(200);
        const usado = usuario().used;
        const b = await post('/analizar', { jornada_id: J1 });
        expect(b.status).toBe(200);
        const jb: any = await b.json();
        expect(jb.cached).toBe(true);
        expect(jb.analisis).toEqual(((await a.json()) as any).analisis);
        expect(h.llm).toHaveBeenCalledTimes(1);
        expect(usuario().used).toBe(usado);
        expect(h.tablas.bateria_ia_cache.filter((c) => c.tipo === 'analizar_grupo')).toHaveLength(1);
    });

    it('salida inválida del modelo → 502 con mensaje claro, se libera la reserva y no se guarda en caché', async () => {
        h.llm.mockResolvedValue(respuestaLlm({ resumen: 12, fortalezas: 'no' }));
        const r = await post('/analizar', { jornada_id: J1 });
        expect(r.status).toBe(502);
        const j: any = await r.json();
        expect(j.error).toMatch(/No se descontó nada de tu cupo/);
        expect(j.detalle).toBe('forma_invalida');
        expect(h.ledger.calls).toContain('release');
        expect(h.ledger.calls).not.toContain('settle');
        expect(usuario().used).toBe(0);
        expect(usuario().reserved).toBe(0);
        expect(h.tablas.bateria_ia_cache).toHaveLength(0);
    });

    it('cupo agotado → 402 needs_more con el mensaje para «Quiero más», sin llamar al modelo', async () => {
        h.ledger.user(ESCUELA, 'u-pobre').budget = 0;
        const r = await post('/analizar', { jornada_id: J1 }, 'pobre');
        expect(r.status).toBe(402);
        const j: any = await r.json();
        expect(j).toMatchObject({ needs_more: true, limited_by: 'user' });
        expect(typeof j.request_more_message).toBe('string');
        expect(j.request_more_message.length).toBeGreaterThan(10);
        expect(h.llm).not.toHaveBeenCalled();
    });

    it('el modelo no responde → 502 sin cobrar', async () => {
        h.llm.mockRejectedValue(Object.assign(new Error('todos fallaron'), { fallas: [{ proveedor: 'claude', error: 'overloaded', ms: 1 }] }));
        const r = await post('/analizar', { jornada_id: J1 });
        expect(r.status).toBe(502);
        expect(usuario().used).toBe(0);
        expect(usuario().reserved).toBe(0);
    });
});

describe('POST /analizar-deportista', () => {
    it('borrador de observación con Haiku, sin nombres ni observaciones previas', async () => {
        h.llm.mockResolvedValue(respuestaLlm({ observacion: 'Mejoró el saque frente al trimestre anterior.', fortalezas: ['Saque'], a_mejorar: ['Recepción'] }, 'claude-haiku-5-5'));
        const r = await post('/analizar-deportista', { resultado_id: R1 });
        expect(r.status).toBe(200);
        const peticion = h.llm.mock.calls[0][0];
        expect(peticion.modelo).toBe('haiku');
        const prompt = JSON.stringify({ system: peticion.system, user: peticion.user, archivos: peticion.archivos });
        for (const prohibido of ['Mariana', '3109876543', C1, R1, 'llegó tarde']) expect(prompt).not.toContain(prohibido);
        expect(await r.json()).toMatchObject({ resultado_id: R1, borrador: { observacion: 'Mejoró el saque frente al trimestre anterior.' }, cached: false });
    });
});

describe('POST /configurar', () => {
    it('propuesta en el formato de las RPC; un cálculo inventado queda degradado con duda; no escribe la batería', async () => {
        h.llm.mockResolvedValue(respuestaLlm({
            nombre: 'Batería del club', sport_key: 'voleibol', corte_alto: 0.75, corte_bajo: 0.5, formula_fisico: 'con_nivel',
            pruebas: [
                { clave: 'saque', nombre: 'Saque', grupo: 'tecnica', calculo: 'aciertos', campos: [{ clave: 'z1', etiqueta: 'Zona 1', max: 10, min: null, peso: null, grupo: null }, { clave: 'z5', etiqueta: 'Zona 5', max: 10, min: null, peso: null, grupo: null }], total: 20, unidad: '%', aplica_a: null, por_posicion: [], reglas_ref: null, reglas_grupos: [], instructivo: 'Saca 20 balones.' },
                { clave: 'test_cooper', nombre: 'Test de Cooper', grupo: 'fisica', calculo: 'vo2max_estimado', campos: [{ clave: 'metros', etiqueta: 'Metros', max: 4000, min: null, peso: null, grupo: null }], total: null, unidad: 'm', aplica_a: null, por_posicion: [], reglas_ref: null, reglas_grupos: [], instructivo: null },
            ],
            baremo: [{ prueba_clave: 'test_cooper', sexo: 'F', edad_min: 12, edad_max: 13, medio_min: 1800, medio_max: 2200, fuente: 'Manual p. 4' }],
            categorias: null,
            dudas: [{ texto: 'El manual no dice cuántos balones van a zona 6.', fuente_en_documento: 'Página 2' }],
            marcas: [{ ruta: 'pruebas.saque.total', marca: 'leido' }],
        }));
        const antes = JSON.stringify(h.tablas.bateria_definiciones);
        const r = await post('/configurar', { school_id: ESCUELA, documento_ids: [DOC_PDF] });
        expect(r.status).toBe(200);
        const j: any = await r.json();
        expect(j.usar_parser).toBe(false);
        const peticion = h.llm.mock.calls[0][0];
        expect(peticion.modelo).toBe('sonnet');
        expect(peticion.archivos).toEqual([{ tipo: 'pdf', nombre: 'manual.pdf', base64: PDF_MINIMO.toString('base64') }]);
        const cooper = j.propuesta.definicion.pruebas.find((p: any) => p.clave === 'test_cooper');
        expect(cooper).toMatchObject({ calculo: 'repeticiones', total: null, campos: [{ clave: 'valor', etiqueta: 'Valor' }] });
        expect(j.propuesta.dudas.some((d: any) => /Prueba sin cálculo automático/.test(d.texto))).toBe(true);
        expect(j.propuesta.dudas).toContainEqual({ texto: 'El manual no dice cuántos balones van a zona 6.', fuente_en_documento: 'Página 2' });
        expect(j.propuesta.marcas).toMatchObject({ 'pruebas.saque.total': 'leido', 'pruebas.test_cooper.calculo': 'dudoso' });
        expect(j.propuesta.baremo).toEqual([{ prueba_clave: 'test_cooper', sexo: 'F', edad_min: 12, edad_max: 13, medio_min: 1800, medio_max: 2200, fuente: 'Manual p. 4' }]);
        expect(j.propuesta.definicion).toMatchObject({ nombre: 'Batería del club', sport_key: 'voleibol', estado: 'borrador' });
        // No escribe nada de la batería: solo la caché.
        expect(JSON.stringify(h.tablas.bateria_definiciones)).toBe(antes);
        expect(h.tablas.bateria_ia_cache.map((c) => c.tipo)).toEqual(['configurar']);
    });
});

describe('POST /leer-planilla', () => {
    it('filas con confianza y celdas dudosas, sin escribir resultados', async () => {
        h.llm.mockResolvedValue(respuestaLlm({ filas: [
            { nombre_leido: 'Laura P.', prueba_clave: 'saque', valores: [{ campo: 'z1', valor: 4, confianza: 0.95 }, { campo: 'z6', valor: 3, confianza: 0.5 }] },
        ] }, 'claude-haiku-5-5'));
        const resultadosAntes = h.tablas.bateria_resultados.length;
        const r = await post('/leer-planilla', { jornada_id: J1, documento_id: DOC_PDF });
        expect(r.status).toBe(200);
        expect(h.llm.mock.calls[0][0].modelo).toBe('haiku');
        expect(await r.json()).toMatchObject({
            usar_parser: false, jornada_id: J1, documento_id: DOC_PDF, descartadas: 0,
            filas: [{ nombre_leido: 'Laura P.', confianza: 0.5, prueba_clave: 'saque', valores: { z1: 4, z6: 3 }, campos_dudosos: ['z6'], baja_confianza: true }],
        });
        expect(h.tablas.bateria_resultados.length).toBe(resultadosAntes);
    });
});
