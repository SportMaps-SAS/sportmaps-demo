/**
 * Batería de pruebas — F4: PDFs (spec bateria-de-pruebas §8.1, §8.2).
 * Cero red: sesión, cliente del usuario (RLS + bateria_puede_ver), service_role y
 * branding simulados con una base en memoria. Datos de ejemplo, nunca reales.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

type Fila = Record<string, any>;

const h = vi.hoisted(() => ({
    /** Base completa (lo que ve service_role). */
    tablas: {} as Record<string, Fila[]>,
    /** Lo que la RLS le deja ver al usuario, por tabla. */
    visibles: {} as Record<string, Fila[]>,
    nivel: 'admin' as string,
    errorNivel: null as any,
    /** Registro de lecturas con service_role: { tabla, select }. */
    lecturas: [] as { tabla: string; select: string }[],
    rpcs: [] as { fn: string; args: any }[],
}));

/** Query builder mínimo de PostgREST sobre filas en memoria. */
function fakeDb(fuente: () => Record<string, Fila[]>, registrar?: (t: string, s: string) => void) {
    return {
        from(tabla: string) {
            let filas = [...(fuente()[tabla] ?? [])];
            const b: any = {
                select(s: string) { registrar?.(tabla, s); return b; },
                eq(c: string, v: any) { filas = filas.filter((f) => f[c] === v); return b; },
                neq(c: string, v: any) { filas = filas.filter((f) => f[c] !== v); return b; },
                in(c: string, vs: any[]) { filas = filas.filter((f) => vs.includes(f[c])); return b; },
                lt(c: string, v: any) { filas = filas.filter((f) => f[c] < v); return b; },
                order(c: string, o?: { ascending?: boolean }) {
                    const asc = o?.ascending !== false;
                    filas.sort((a, z) => (a[c] < z[c] ? -1 : a[c] > z[c] ? 1 : 0) * (asc ? 1 : -1));
                    return b;
                },
                limit(n: number) { filas = filas.slice(0, n); return b; },
                maybeSingle() { return Promise.resolve({ data: filas[0] ?? null, error: null }); },
                then(ok: any, ko: any) { return Promise.resolve({ data: filas, error: null }).then(ok, ko); },
            };
            return b;
        },
    };
}

vi.mock('../config/supabase', () => ({
    supabase: fakeDb(() => h.tablas, (tabla, select) => h.lecturas.push({ tabla, select })),
}));
vi.mock('../utils/userClient', () => ({
    userClient: () => ({
        ...fakeDb(() => h.visibles),
        rpc: (fn: string, args: any) => {
            h.rpcs.push({ fn, args });
            return Promise.resolve(h.errorNivel ? { data: null, error: h.errorNivel } : { data: h.nivel, error: null });
        },
    }),
}));
vi.mock('../middlewares/authMiddleware', () => ({
    optionalAuth: (req: any, _res: any, next: any) => {
        req.user = req.headers.authorization === 'Bearer valido' ? { id: 'u-1', email: 'x@t.co' } : null;
        next();
    },
}));
vi.mock('../utils/schoolBrandingResolver', () => ({
    resolveSchoolBranding: async (schoolId: string) => ({
        schoolId, schoolName: 'Club de Prueba &amp; Voleibol', logoUrl: null,
        primaryColor: '#111111', secondaryColor: '#F0E000', showWatermark: true, hasWhitelabel: true,
    }),
}));

const { default: router } = await import('./bateria.routes');
const { armarInformeResultado, armarResumenJornada, TOPE_RESUMEN, COLUMNAS } = await import('../services/bateria-informe.service');

const ESCUELA = 'e0000000-0000-4000-8000-000000000001';
const BAT = 'b0000000-0000-4000-8000-000000000001';
const J_ANT = 'a1000000-0000-4000-8000-000000000001';
const J_ACT = 'a1000000-0000-4000-8000-000000000002';
const R_ANT = 'c1000000-0000-4000-8000-000000000001';
const R_ACT = 'c1000000-0000-4000-8000-000000000002';
const NINO = 'd0000000-0000-4000-8000-000000000001';
const CIERRA = 'f0000000-0000-4000-8000-000000000001';

/** Campos sensibles que existen en la base y NUNCA pueden salir en el informe. */
const SENSIBLES = {
    telefono: '3001234567', phone: '3001234567', documento: '1020304050', document_number: '1020304050',
    email: 'acudiente@correo.co', parent_phone: '3109876543', parent_email: 'acudiente@correo.co',
    medical_info: 'asma', medical_conditions: 'asma', eps: 'EPS Ejemplo', blood_type: 'O+', allergies: 'maní',
    address: 'Calle 1 # 2-3', monthly_fee: 120000, emergency_contact_phone: '3205550000',
};
const PROHIBIDAS = /telefono|phone|documento|document|email|parent|acudiente|medical|salud|eps|blood|allerg|address|direcci|pago|payment|fee|emergency/i;

function base(estado: 'borrador' | 'cerrado' = 'cerrado', visibleFamilia = true) {
    const med = (resultado_id: string, prueba_clave: string, valor: number | null, nivel: string | null, derivado: number | null = null) =>
        ({ resultado_id, prueba_clave, valor, derivado, nivel, valores: { z1: 4 }, observacion: 'lesión en el tobillo', anotado_por: CIERRA });
    const resultado = (id: string, jornada_id: string, fecha: string, est: string) => ({
        id, jornada_id, school_id: ESCUELA, subject_type: 'child', subject_id: NINO, team_id: null, posicion_key: 'punta',
        sexo: 'F', fecha_nacimiento: '2012-05-01', edad: 14, categoria: 'U15', fecha_prueba: fecha,
        pct_tecnico: 0.6375, calif_tecnico: 'medio', pct_fisico: 0.667, calif_fisico: 'medio',
        resumen: { fortalezas: ['Saque con dirección'], a_mejorar: ['Lumbares (1 min)'] },
        observacion_general: 'Buena actitud. Trabajar la recepción en zona 5.', estado: est, version: 3, historial: [{ motivo: 'reabierto' }],
        evaluado_por: CIERRA, cerrado_por: est === 'cerrado' ? CIERRA : null, cerrado_en: est === 'cerrado' ? '2026-12-03T22:30:00Z' : null,
    });
    h.tablas = {
        bateria_definiciones: [{ id: BAT, school_id: ESCUELA, nombre: 'Evaluación técnica y física', sport_key: 'voleibol', visible_familia: visibleFamilia, corte_alto: 0.75, corte_bajo: 0.5 }],
        bateria_jornadas: [
            { id: J_ANT, school_id: ESCUELA, bateria_id: BAT, nombre: 'T3 2026', tipo: 'trimestre', temporada: 2026, fecha_inicio: '2026-09-10', fecha_fin: null },
            { id: J_ACT, school_id: ESCUELA, bateria_id: BAT, nombre: 'T1 2027', tipo: 'trimestre', temporada: 2027, fecha_inicio: '2026-12-03', fecha_fin: null },
        ],
        bateria_pruebas: [
            { bateria_id: BAT, clave: 'saque', nombre: 'Saque con dirección', grupo: 'tecnica', calculo: 'aciertos', unidad: '%', aplica_a: null, orden: 1, activo: true, instructivo: 'x' },
            { bateria_id: BAT, clave: 'armado', nombre: 'Armado', grupo: 'tecnica', calculo: 'aciertos', unidad: '%', aplica_a: ['armador'], orden: 3, activo: true },
            { bateria_id: BAT, clave: 'levantada', nombre: 'Levantada', grupo: 'tecnica', calculo: 'calidad_ponderada', unidad: '%', aplica_a: ['punta'], orden: 4, activo: true },
            { bateria_id: BAT, clave: 'flexiones', nombre: 'Flexiones de brazos (1 min)', grupo: 'fisica', calculo: 'repeticiones', unidad: 'rep', aplica_a: null, orden: 8, activo: true },
            { bateria_id: BAT, clave: 'lumbares', nombre: 'Lumbares (1 min)', grupo: 'fisica', calculo: 'repeticiones', unidad: 'rep', aplica_a: null, orden: 9, activo: true },
            { bateria_id: BAT, clave: 'alcance', nombre: 'Alcance', grupo: 'medida', calculo: 'medida', unidad: 'cm', aplica_a: null, orden: 13, activo: true },
            { bateria_id: BAT, clave: 'salto_carrera', nombre: 'Salto con carrera', grupo: 'medida', calculo: 'diferencia', unidad: 'cm', aplica_a: null, orden: 15, activo: true },
        ],
        bateria_resultados: [resultado(R_ANT, J_ANT, '2026-09-10', 'cerrado'), resultado(R_ACT, J_ACT, '2026-12-03', estado)],
        bateria_mediciones: [
            med(R_ANT, 'saque', 0.6, 'medio'), med(R_ANT, 'salto_carrera', 40, null, 250), med(R_ANT, 'flexiones', 20, 'sin_baremo'),
            med(R_ACT, 'saque', 0.7, 'medio'), med(R_ACT, 'levantada', 0.575, 'medio'), med(R_ACT, 'flexiones', 22, 'medio'),
            med(R_ACT, 'lumbares', 18, 'bajo'), med(R_ACT, 'alcance', 210, null, 48), med(R_ACT, 'salto_carrera', 44, null, 254),
        ],
        children: [{ id: NINO, full_name: 'Valentina Ejemplo', school_id: ESCUELA, ...SENSIBLES }],
        profiles: [{ id: CIERRA, full_name: 'Metodólogo Ejemplo', ...SENSIBLES }],
        ficha_jugador_posiciones: [
            { school_id: null, sport_key: 'voleibol', position_key: 'punta', nombre: 'Punta' },
            { school_id: ESCUELA, sport_key: 'voleibol', position_key: 'punta', nombre: 'Auxiliar' },
            { school_id: 'otra', sport_key: 'voleibol', position_key: 'punta', nombre: 'Otra cosa' },
        ],
    };
    // Lo que ve el usuario por RLS: el resultado actual (si no es anulado) y la jornada actual.
    h.visibles = {
        bateria_resultados: h.tablas.bateria_resultados.filter((r) => r.id === R_ACT),
        bateria_jornadas: h.tablas.bateria_jornadas.filter((j) => j.id === J_ACT),
    };
}

let server: http.Server;
let url: string;
beforeAll(async () => {
    const app = express();
    app.use('/api/v1/bateria', router);
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/bateria`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

beforeEach(() => {
    base();
    h.nivel = 'admin';
    h.errorNivel = null;
    h.lecturas = [];
    h.rpcs = [];
});

async function pedir(ruta: string, token: string | null = 'valido') {
    const r = await fetch(`${url}${ruta}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, tipo: r.headers.get('content-type') ?? '', headers: r.headers, buf };
}

const esPdf = (b: Buffer) => b.length > 1000 && b.subarray(0, 5).toString('latin1') === '%PDF-';
const paginasPdf = (b: Buffer) => (b.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;

describe('GET /resultados/:id/pdf — autorización', () => {
    it('sin sesión → 401', async () => {
        expect((await pedir(`/resultados/${R_ACT}/pdf`, null)).status).toBe(401);
        expect((await pedir(`/resultados/${R_ACT}/pdf`, 'falso')).status).toBe(401);
    });

    it("puede_ver 'ninguno' → 404 y sin leer nada con service_role", async () => {
        h.nivel = 'ninguno';
        const r = await pedir(`/resultados/${R_ACT}/pdf`);
        expect(r.status).toBe(404);
        expect(h.lecturas).toEqual([]);
        expect(h.rpcs[0]).toEqual({ fn: 'bateria_puede_ver', args: { p_subject_type: 'child', p_subject_id: NINO, p_school_id: ESCUELA } });
    });

    it('la RLS no le devuelve el resultado → 404 (no revela que existe)', async () => {
        h.visibles.bateria_resultados = [];
        expect((await pedir(`/resultados/${R_ACT}/pdf`)).status).toBe(404);
        expect(h.rpcs).toEqual([]);
    });

    it('id que no es uuid → 404', async () => {
        expect((await pedir('/resultados/abc/pdf')).status).toBe(404);
    });

    it('familia con borrador → 404', async () => {
        base('borrador');
        h.nivel = 'familia';
        const r = await pedir(`/resultados/${R_ACT}/pdf`);
        expect(r.status).toBe(404);
        expect(h.lecturas).toEqual([]);
    });

    it('familia con cerrado pero batería no visible para la familia → 404', async () => {
        base('cerrado', false);
        h.nivel = 'familia';
        expect((await pedir(`/resultados/${R_ACT}/pdf`)).status).toBe(404);
    });

    it('familia con cerrado → 200 application/pdf de una página', async () => {
        h.nivel = 'familia';
        const r = await pedir(`/resultados/${R_ACT}/pdf`);
        expect(r.status).toBe(200);
        expect(r.tipo).toContain('application/pdf');
        expect(r.headers.get('cache-control')).toContain('no-store');
        expect(esPdf(r.buf)).toBe(true);
        expect(paginasPdf(r.buf)).toBe(1);
    });

    it('staff con borrador → 200 (con marca de agua)', async () => {
        base('borrador');
        for (const nivel of ['admin', 'metodologo', 'coach']) {
            h.nivel = nivel;
            const r = await pedir(`/resultados/${R_ACT}/pdf`);
            expect(r.status).toBe(200);
            expect(esPdf(r.buf)).toBe(true);
        }
    });

    it('resultado anulado → 404 aunque sea staff', async () => {
        h.visibles.bateria_resultados = [{ ...h.visibles.bateria_resultados[0], estado: 'anulado' }];
        expect((await pedir(`/resultados/${R_ACT}/pdf`)).status).toBe(404);
    });

    it('si bateria_puede_ver falla → 500, no 200', async () => {
        h.errorNivel = { message: 'boom' };
        expect((await pedir(`/resultados/${R_ACT}/pdf`)).status).toBe(500);
    });
});

describe('armador del informe — LISTA BLANCA', () => {
    function clavesProfundas(o: unknown, out: string[] = []): string[] {
        if (Array.isArray(o)) o.forEach((x) => clavesProfundas(x, out));
        else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { out.push(k); clavesProfundas(v, out); }
        return out;
    }

    it('no incluye claves ni valores de contacto, documento, salud ni pagos (aunque la base los tenga)', async () => {
        const inf = await armarInformeResultado(fakeDb(() => h.tablas, (tabla, select) => h.lecturas.push({ tabla, select })), R_ACT);
        expect(inf).not.toBeNull();
        const claves = clavesProfundas(inf);
        expect(claves.filter((k) => PROHIBIDAS.test(k))).toEqual([]);
        const json = JSON.stringify(inf);
        for (const v of Object.values(SENSIBLES)) expect(json).not.toContain(String(v));
        // Ni la observación POR PRUEBA (en cancha se anota «lesión»), ni lo crudo, ni el historial.
        expect(json).not.toContain('lesión');
        expect(claves).not.toContain('valores');
        expect(claves).not.toContain('historial');
        expect(claves).not.toContain('fecha_nacimiento');
    });

    it('cada lectura pide columnas explícitas de la lista blanca (nunca *)', async () => {
        await armarInformeResultado(fakeDb(() => h.tablas, (tabla, select) => h.lecturas.push({ tabla, select })), R_ACT);
        expect(h.lecturas.length).toBeGreaterThan(0);
        for (const l of h.lecturas) {
            expect(l.select).not.toContain('*');
            expect(l.select).not.toMatch(PROHIBIDAS);
        }
        for (const cols of Object.values(COLUMNAS)) expect(cols).not.toMatch(PROHIBIDAS);
    });

    it('arma el contenido: posición del club, progreso contra la jornada anterior cerrada y cierre', async () => {
        const inf = (await armarInformeResultado(fakeDb(() => h.tablas), R_ACT))!;
        expect(inf.deportista).toEqual({ nombre: 'Valentina Ejemplo', categoria: 'U15', posicion: 'Auxiliar', edad: 14 });
        expect(inf.tecnicas.map((t) => t.clave)).toEqual(['saque', 'levantada']); // armado no le toca a una punta
        expect(inf.tecnicas[0]).toMatchObject({ valor: 0.7, anterior: 0.6, tendencia: 'sube' });
        expect(inf.fisicas.find((f) => f.clave === 'flexiones')).toMatchObject({ orientativo: true, tendencia: 'sube' });
        expect(inf.medidas.find((m) => m.clave === 'salto_carrera')).toMatchObject({ valor: 44, derivado: 254, anterior: 40, tendencia: 'sube' });
        expect(inf.anterior).toEqual({ jornada: 'T3 2026', fecha_prueba: '2026-09-10' });
        expect(inf.cierre).toEqual({ por: 'Metodólogo Ejemplo', en: '2026-12-03T22:30:00Z' });
        expect(inf.fortalezas).toEqual(['Saque con dirección']);
    });

    it('con soloVisibleFamilia devuelve null si es borrador', async () => {
        base('borrador');
        expect(await armarInformeResultado(fakeDb(() => h.tablas), R_ACT, { soloVisibleFamilia: true })).toBeNull();
    });
});

describe('GET /jornadas/:id/resumen.pdf', () => {
    function muchos(n: number) {
        const filas = Array.from({ length: n }, (_, i) => ({
            id: `c2000000-0000-4000-8000-${String(i).padStart(12, '0')}`, jornada_id: J_ACT, school_id: ESCUELA,
            subject_type: 'unregistered', subject_id: `u-${i}`, posicion_key: 'punta', edad: 13, categoria: 'U15',
            pct_tecnico: 0.5 + (i % 5) / 10, calif_tecnico: 'medio', pct_fisico: 0.6, calif_fisico: 'medio', estado: i % 3 ? 'cerrado' : 'borrador',
        }));
        h.tablas.unregistered_athletes = filas.map((f, i) => ({ id: f.subject_id, full_name: `Deportista ${String(i).padStart(3, '0')}`, ...SENSIBLES }));
        h.tablas.bateria_mediciones = filas.map((f) => ({ resultado_id: f.id, prueba_clave: 'saque', valor: 0.7, derivado: null, nivel: 'medio' }));
        h.visibles.bateria_resultados = filas;
        return filas;
    }

    it('sin sesión → 401', async () => {
        expect((await pedir(`/jornadas/${J_ACT}/resumen.pdf`, null)).status).toBe(401);
    });

    it('la RLS no le devuelve la jornada (familia u otra escuela) → 404', async () => {
        h.visibles.bateria_jornadas = [];
        expect((await pedir(`/jornadas/${J_ACT}/resumen.pdf`)).status).toBe(404);
        expect(h.lecturas).toEqual([]);
    });

    it('staff → 200 application/pdf', async () => {
        const r = await pedir(`/jornadas/${J_ACT}/resumen.pdf`);
        expect(r.status).toBe(200);
        expect(r.tipo).toContain('application/pdf');
        expect(esPdf(r.buf)).toBe(true);
        expect(r.headers.get('x-bateria-paginas')).toBe('1');
    });

    it(`más de ${60} deportistas → pagina (?pagina=2 trae el resto; fuera de rango 404; inválida 400)`, async () => {
        muchos(TOPE_RESUMEN + 1);
        const p1 = await pedir(`/jornadas/${J_ACT}/resumen.pdf`);
        expect(p1.status).toBe(200);
        expect(p1.headers.get('x-bateria-paginas')).toBe('2');
        expect(p1.headers.get('x-bateria-total')).toBe('61');
        const p2 = await pedir(`/jornadas/${J_ACT}/resumen.pdf?pagina=2`);
        expect(p2.status).toBe(200);
        expect(p2.headers.get('x-bateria-pagina')).toBe('2');
        expect(esPdf(p2.buf)).toBe(true);
        expect((await pedir(`/jornadas/${J_ACT}/resumen.pdf?pagina=3`)).status).toBe(404);
        expect((await pedir(`/jornadas/${J_ACT}/resumen.pdf?pagina=cero`)).status).toBe(400);
    });

    it('armador: 60 por página, orden por nombre, una sola lectura por tabla (sin N+1)', async () => {
        const filas = muchos(TOPE_RESUMEN + 5);
        const db = fakeDb(() => h.tablas, (tabla, select) => h.lecturas.push({ tabla, select }));
        const j = h.tablas.bateria_jornadas.find((x) => x.id === J_ACT) as any;
        const p1 = (await armarResumenJornada(db, j, filas as any, 1))!;
        expect(p1.filas).toHaveLength(60);
        expect(p1.filas[0].nombre).toBe('Deportista 000');
        expect(p1).toMatchObject({ pagina: 1, paginas: 2, total: 65, desde: 1, hasta: 60 });
        const porTabla = h.lecturas.reduce<Record<string, number>>((a, l) => ({ ...a, [l.tabla]: (a[l.tabla] ?? 0) + 1 }), {});
        expect(porTabla).toEqual({
            bateria_definiciones: 1, bateria_pruebas: 1, unregistered_athletes: 1, bateria_mediciones: 1, ficha_jugador_posiciones: 1,
        });
        const p2 = (await armarResumenJornada(db, j, filas as any, 2))!;
        expect(p2).toMatchObject({ desde: 61, hasta: 65 });
        expect(p2.filas).toHaveLength(5);
        expect(JSON.stringify(p2)).not.toContain(SENSIBLES.telefono);
        expect(p1.columnas.tecnicas.map((c) => c.clave)).toEqual(['saque', 'armado', 'levantada']);
        expect(p1.columnas.saltos.map((c) => c.clave)).toEqual(['salto_carrera']);
    });
});
