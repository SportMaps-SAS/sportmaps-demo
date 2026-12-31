/**
 * Ficha del deportista — descargas en PDF (U5). Sin red: sesión, cliente del usuario (RPC de nivel,
 * flag, RLS del periodo) y armadores simulados; el dibujo del PDF es el real.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { fichaEjemplo, marcaEjemplo, paginasDe } from '../utils/fichaPdf.test-helper';
import { crearToken } from '../utils/fichaEnlace';

const h = vi.hoisted(() => ({
    nivel: 'familia' as string,
    verMedia: true,
    flag: true,
    periodoVisible: true,
    errorNivel: null as any,
    modo: 'firmada' as string,
    armados: [] as any[],
    tableros: 0,
    ficha: null as any,
    admin: true,
    cobros: [] as any[],
    correo: 'sofia.perez@correo.com' as string | null,
    envio: 'enviado' as string,
    enviados: [] as any[],
    env: (() => { process.env.SUPABASE_SERVICE_ROLE_KEY = 'llave-de-prueba'; process.env.BFF_PUBLIC_URL = 'https://bff.ejemplo.test'; return true; })(),
}));

vi.mock('../config/supabase', () => ({
    supabase: {
        rpc: async () => ({ data: h.admin ? [ESCUELA] : [], error: null }),
        from: (t: string) => {
            const filas = t === 'payments' ? h.cobros : t === 'children' ? [{ parent_id: null }] : [];
            const b: any = { select: () => b, eq: () => b, is: () => b, then: (ok: any, ko: any) => Promise.resolve({ data: filas, error: null }).then(ok, ko) };
            return b;
        },
    },
}));
vi.mock('../utils/userClient', () => ({
    userClient: () => ({
        from: (t: string) => {
            const dato = t === 'school_settings'
                ? { ficha_tecnica_enabled: h.flag }
                : h.periodoVisible ? { id: PER, school_id: ESCUELA, team_id: 'eq', nombre: 'T3', inicio: '2026-07-01', fin: '2026-09-30' } : null;
            const b: any = { select: () => b, eq: () => b, maybeSingle: () => Promise.resolve({ data: dato, error: null }) };
            return b;
        },
        rpc: (fn: string) => Promise.resolve(fn === 'ficha_jugador_puede_ver'
            ? (h.errorNivel ? { data: null, error: h.errorNivel } : { data: h.nivel, error: null })
            : { data: h.verMedia, error: null }),
    }),
}));
vi.mock('../services/ficha-jugador.service', async (orig) => ({
    ...(await orig<typeof import('../services/ficha-jugador.service')>()),
    armarFicha: vi.fn(async (_db: any, o: any) => { h.armados.push(o); return h.ficha; }),
}));
vi.mock('../services/ficha-tablero.service', async (orig) => ({
    ...(await orig<typeof import('../services/ficha-tablero.service')>()),
    armarTablero: vi.fn(async () => {
        h.tableros++;
        return {
            periodo: { id: PER, nombre: 'T3', tipo: 'trimestre', inicio: '2026-07-01', fin: '2026-09-30', ventana_abre: '', ventana_cierra: '', califica: true, estado: 'cerrado', attr_keys: null },
            equipo: { id: 'eq', name: 'Sub-14 A', sport: 'futbol' }, sport_key: 'futbol', posiciones: [],
            resumen: { total: 0, firmadas: 0, borradores: 0, sin_empezar: 0, sin_posicion: 0 }, deportistas: [],
        };
    }),
}));
vi.mock('../services/avisos-correo.service', () => ({
    enviarConReserva: vi.fn(async (p: any) => { h.enviados.push(p); return h.envio; }),
    fechaColombia: () => '2026-12-30',
}));
vi.mock('./bateria.routes', () => ({
    archivo: (...p: string[]) => p.join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    marcaDe: async () => marcaEjemplo,
    requireSesion: (req: any, res: any, next: any) => {
        if (req.headers.authorization !== 'Bearer valido') return res.status(401).json({ error: 'Token de autorización requerido.' });
        req.user = { id: 'u-1', email: h.correo };
        next();
    },
}));

const { default: router, fichaDescargaPublicaRouter } = await import('./ficha-jugador-pdf.routes');

const ESCUELA = 'e0000000-0000-4000-8000-000000000001';
const NINO = 'd0000000-0000-4000-8000-000000000001';
const PER = 'b0000000-0000-4000-8000-000000000001';
const PERIODO_FICHA = 'b0000000-0000-4000-8000-0000000000a2';

let server: http.Server;
let url: string;
let base: string;
beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1/fichas', router);
    app.use('/api/v1/public/ficha-pdf', fichaDescargaPublicaRouter);
    app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ error: String(err?.message ?? err) }));
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    url = `${base}/api/v1/fichas`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
    h.nivel = 'familia'; h.verMedia = true; h.flag = true; h.periodoVisible = true; h.errorNivel = null;
    h.armados = []; h.tableros = 0; h.ficha = fichaEjemplo(); h.admin = true; h.cobros = []; h.correo = 'sofia.perez@correo.com'; h.envio = 'enviado'; h.enviados = [];
});

async function pedir(ruta: string, token: string | null = 'valido') {
    const r = await fetch(`${url}${ruta}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, tipo: r.headers.get('content-type') ?? '', cache: r.headers.get('cache-control') ?? '', disp: r.headers.get('content-disposition') ?? '', buf };
}
const json = (b: Buffer) => { try { return JSON.parse(b.toString()); } catch { return null; } };
const ruta = (extra = '') => `/child/${NINO}/pdf?school_id=${ESCUELA}${extra}`;

describe('GET /fichas/:tipo/:id/pdf', () => {
    it('sin sesión → 401', async () => {
        expect((await pedir(ruta(), null)).status).toBe(401);
    });

    it('parámetros inválidos: tipo/id → 404; falta school_id o periodo malo → 400', async () => {
        expect((await pedir(`/robot/${NINO}/pdf?school_id=${ESCUELA}`)).status).toBe(404);
        expect((await pedir(`/child/no-uuid/pdf?school_id=${ESCUELA}`)).status).toBe(404);
        expect((await pedir(`/child/${NINO}/pdf`)).status).toBe(400);
        expect((await pedir(ruta('&periodo=xx'))).status).toBe(400);
    });

    it("nivel 'ninguno' → 404 y no se arma nada", async () => {
        h.nivel = 'ninguno';
        expect((await pedir(ruta())).status).toBe(404);
        expect(h.armados).toEqual([]);
    });

    it('error del RPC de nivel → 500 sin armar', async () => {
        h.errorNivel = { message: 'boom' };
        expect((await pedir(ruta())).status).toBe(500);
        expect(h.armados).toEqual([]);
    });

    it('flag apagado → 404 ficha_no_habilitada', async () => {
        h.flag = false;
        const r = await pedir(ruta());
        expect(r.status).toBe(404);
        expect(json(r.buf).error).toBe('ficha_no_habilitada');
        expect(h.armados).toEqual([]);
    });

    it('familia → 403 descarga_por_envio, aunque esté firmada: la ve en la app y el PDF le llega por envío', async () => {
        const r = await pedir(ruta());
        expect(r.status).toBe(403);
        expect(json(r.buf).error).toBe('descarga_por_envio');
        expect(r.tipo).toContain('json');
        expect(h.armados).toEqual([]);
    });

    it('entrenador + ficha firmada → 200, PDF de 2 hojas, sin caché', async () => {
        h.nivel = 'coach';
        h.ficha = fichaEjemplo({ nivel: 'coach' });
        const r = await pedir(ruta());
        expect(r.status).toBe(200);
        expect(r.tipo).toContain('application/pdf');
        expect(r.cache).toContain('no-store');
        expect(r.disp).toContain('.pdf');
        expect(r.buf.subarray(0, 5).toString()).toBe('%PDF-');
        expect(paginasDe(r.buf)).toBe(2);
    });

    it('entrenador + borrador → 200 (sale con marca de agua)', async () => {
        h.nivel = 'coach';
        h.ficha = fichaEjemplo({ modo: 'borrador', nivel: 'coach' });
        const r = await pedir(ruta());
        expect(r.status).toBe(200);
        expect(r.tipo).toContain('application/pdf');
    });

    it('staff sin evaluación → 404, no se entrega un PDF vacío', async () => {
        h.nivel = 'admin';
        h.ficha = fichaEjemplo({ modo: 'sin_evaluacion', nivel: 'admin' });
        expect((await pedir(ruta())).status).toBe(404);
    });

    it('pasa el periodo pedido y a los entrenadores les deja la media visible', async () => {
        h.nivel = 'coach';
        await pedir(ruta(`&periodo=${PER}`));
        expect(h.armados[0]).toMatchObject({ nivel: 'coach', verMedia: true, periodoId: PER });
    });

    it('no revienta si el deportista no existe en la escuela (armador devuelve null)', async () => {
        h.nivel = 'coach';
        h.ficha = null;
        expect((await pedir(ruta())).status).toBe(404);
    });
});

describe('GET /fichas/periodo/:id/categoria/pdf', () => {
    const rc = (id = PER, q = `school_id=${ESCUELA}`) => `/periodo/${id}/categoria/pdf?${q}`;

    it('sin sesión → 401', async () => {
        expect((await pedir(rc(), null)).status).toBe(401);
    });

    it('quien NO es administración (entrenador, familia) → 404 y no se lee nada', async () => {
        h.admin = false;
        expect((await pedir(rc())).status).toBe(404);
        expect(h.tableros).toBe(0);
    });

    it('periodo inválido → 404; falta school_id → 400', async () => {
        expect((await pedir(rc('xx'))).status).toBe(404);
        expect((await pedir(rc(PER, ''))).status).toBe(400);
    });

    it('periodo que la RLS del usuario no deja leer (familia, otro club) → 404 y no se arma el tablero', async () => {
        h.periodoVisible = false;
        expect((await pedir(rc())).status).toBe(404);
        expect(h.tableros).toBe(0);
    });

    it('flag apagado → 404 ficha_no_habilitada', async () => {
        h.flag = false;
        const r = await pedir(rc());
        expect(r.status).toBe(404);
        expect(json(r.buf).error).toBe('ficha_no_habilitada');
        expect(h.tableros).toBe(0);
    });

    it('quien puede leer el periodo → 200, PDF horizontal de una hoja', async () => {
        const r = await pedir(rc());
        expect(r.status).toBe(200);
        expect(r.tipo).toContain('application/pdf');
        expect(r.cache).toContain('no-store');
        expect(paginasDe(r.buf)).toBe(1);
        expect(h.tableros).toBe(1);
    });
});

describe('GET /fichas/:tipo/:id/envio', () => {
    const re = () => `/child/${NINO}/envio?school_id=${ESCUELA}`;
    const vencido = { id: 'p1', status: 'pending', due_date: '2020-01-01' };

    it('sin sesión → 401', async () => {
        expect((await pedir(re(), null)).status).toBe(401);
    });

    it('familia al día → puede recibirla', async () => {
        const r = await pedir(re());
        expect(r.status).toBe(200);
        expect(json(r.buf)).toEqual({ aplica: true, puede_recibir: true, motivo: null, cobros_vencidos: 0 });
    });

    it('familia con un cobro vencido → no puede, con el motivo y el conteo', async () => {
        h.cobros = [vencido, { id: 'p2', status: 'overdue', due_date: null }, { id: 'p3', status: 'paid', due_date: '2020-01-01' }];
        expect(json((await pedir(re())).buf)).toMatchObject({ aplica: true, puede_recibir: false, motivo: 'cobros_vencidos', cobros_vencidos: 2 });
    });

    it('un cobro por vencer o pagado no cuenta', async () => {
        h.cobros = [{ id: 'p1', status: 'pending', due_date: '2999-01-01' }, { id: 'p2', status: 'paid', due_date: '2020-01-01' }];
        expect(json((await pedir(re())).buf).puede_recibir).toBe(true);
    });

    it('staff: no aplica la regla', async () => {
        h.nivel = 'coach';
        h.cobros = [vencido];
        expect(json((await pedir(re())).buf)).toEqual({ aplica: false, puede_recibir: true, motivo: null });
    });

    it("sin permiso sobre el deportista → 404", async () => {
        h.nivel = 'ninguno';
        expect((await pedir(re())).status).toBe(404);
    });
});

async function enviar(extra = '', body: unknown = {}, token: string | null = 'valido') {
    const r = await fetch(`${url}/child/${NINO}/enviar?school_id=${ESCUELA}${extra}`, {
        method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
    });
    return { status: r.status, json: await r.json().catch(() => null) as any };
}

describe('POST /fichas/:tipo/:id/enviar', () => {
    it('sin sesión → 401', async () => {
        expect((await enviar('', {}, null)).status).toBe(401);
    });

    it('familia al día con ficha firmada → correo a SU cuenta con un enlace que vence; no devuelve el correo completo', async () => {
        const r = await enviar();
        expect(r.status).toBe(200);
        expect(r.json).toMatchObject({ enviado: true, canal: 'correo', destino: 's***@correo.com', vigencia_dias: 7 });
        expect(h.enviados).toHaveLength(1);
        const m = h.enviados[0];
        expect(m.destinos).toEqual(['sofia.perez@correo.com']);
        expect(m.tipo).toBe('ficha_pdf_enlace');
        expect(m.respaldo.enlace.url).toMatch(/^https:\/\/bff\.ejemplo\.test\/api\/v1\/public\/ficha-pdf\/[\w-]+\.[\w-]+$/);
        expect(m.respaldo.lineas.join(' ')).toMatch(/vence el/);
        expect(JSON.stringify(r.json)).not.toContain('sofia.perez');
    });

    it('el periodo queda fijado en el enlace aunque no se pidiera', async () => {
        await enviar();
        const token = h.enviados[0].respaldo.enlace.url.split('/public/ficha-pdf/')[1];
        const carga = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
        expect(carga).toMatchObject({ t: 'child', s: NINO, e: ESCUELA, p: PERIODO_FICHA, m: true });
    });

    it('con un cobro vencido → 409 no_al_dia y NO sale correo', async () => {
        h.cobros = [{ id: 'p1', status: 'overdue', due_date: null }];
        const r = await enviar();
        expect(r.status).toBe(409);
        expect(r.json).toMatchObject({ error: 'no_al_dia', cobros_vencidos: 1 });
        expect(h.enviados).toEqual([]);
    });

    it('ficha en borrador → 404 y no sale correo', async () => {
        h.ficha = fichaEjemplo({ modo: 'borrador' });
        expect((await enviar()).status).toBe(404);
        expect(h.enviados).toEqual([]);
    });

    it('WhatsApp todavía no existe → 501', async () => {
        const r = await enviar('', { canal: 'whatsapp' });
        expect(r.status).toBe(501);
        expect(r.json.error).toBe('canal_no_disponible');
        expect(h.enviados).toEqual([]);
    });

    it('canal desconocido → 400', async () => {
        expect((await enviar('', { canal: 'paloma' })).status).toBe(400);
    });

    it('el personal no usa este camino → 400 solo_familia', async () => {
        h.nivel = 'coach';
        expect((await enviar()).status).toBe(400);
        expect(h.enviados).toEqual([]);
    });

    it('sin permiso sobre el deportista → 404', async () => {
        h.nivel = 'ninguno';
        expect((await enviar()).status).toBe(404);
        expect(h.enviados).toEqual([]);
    });

    it('cuenta sin correo → 400 sin_correo', async () => {
        h.correo = null;
        expect((await enviar()).status).toBe(400);
        expect(h.enviados).toEqual([]);
    });

    it('segundo pedido el mismo día → 429; si el proveedor falla → 502', async () => {
        h.envio = 'duplicado';
        expect((await enviar()).status).toBe(429);
        h.envio = 'fallo';
        expect((await enviar()).status).toBe(502);
    });

    it('sin BFF_PUBLIC_URL no se puede armar el enlace → 503 y no sale correo', async () => {
        const antes = process.env.BFF_PUBLIC_URL;
        delete process.env.BFF_PUBLIC_URL;
        try {
            expect((await enviar()).status).toBe(503);
            expect(h.enviados).toEqual([]);
        } finally {
            process.env.BFF_PUBLIC_URL = antes;
        }
    });
});

describe('montaje en index.ts', () => {
    it('el enlace público va ANTES del reviewsRouter de /api/v1, que le exige sesión a todo lo que pasa por él', async () => {
        const { readFileSync } = await import('fs');
        const path = await import('path');
        const fuente = readFileSync(path.join(__dirname, '..', 'index.ts'), 'utf8');
        const publico = fuente.indexOf("app.use('/api/v1/public/ficha-pdf'");
        const resenas = fuente.indexOf("app.use('/api/v1', generalLimiter, reviewsRouter)");
        expect(publico).toBeGreaterThan(0);
        expect(resenas).toBeGreaterThan(0);
        expect(publico).toBeLessThan(resenas);
    });
});

describe('GET /public/ficha-pdf/:token (público)', () => {
    const token = (c: Partial<{ t: 'child'; s: string; e: string; p: string | null; m: boolean }> = {}, ahora = new Date()) =>
        crearToken({ t: 'child', s: NINO, e: ESCUELA, p: PERIODO_FICHA, m: true, ...c }, ahora).token;
    const abrir = async (t: string) => {
        const r = await fetch(`${base}/api/v1/public/ficha-pdf/${t}`);
        return { status: r.status, tipo: r.headers.get('content-type') ?? '', robots: r.headers.get('x-robots-tag') ?? '', cache: r.headers.get('cache-control') ?? '', buf: Buffer.from(await r.arrayBuffer()) };
    };

    it('token válido, ficha firmada y al día → PDF, sin sesión, sin caché y sin indexar', async () => {
        const r = await abrir(token());
        expect(r.status).toBe(200);
        expect(r.tipo).toContain('application/pdf');
        expect(r.cache).toContain('no-store');
        expect(r.robots).toContain('noindex');
        expect(paginasDe(r.buf)).toBe(2);
        expect(h.armados[0]).toMatchObject({ nivel: 'familia', verMedia: true, periodoId: PERIODO_FICHA, subjectId: NINO });
    });

    it('la decisión de ocultar la media (menor de 10) viaja en el enlace', async () => {
        await abrir(token({ m: false }));
        expect(h.armados[0]).toMatchObject({ verMedia: false });
    });

    it('token vencido, alterado o basura → 404 idéntico, sin leer nada', async () => {
        const viejo = token({}, new Date('2026-01-01T00:00:00Z'));
        const t = token();
        const alterado = `${t.split('.')[0]}.${'A'.repeat(43)}`;
        for (const x of [viejo, alterado, 'basura', 'a.b']) {
            const r = await abrir(x);
            expect(r.status).toBe(404);
            expect(r.tipo).toContain('json');
        }
        expect(h.armados).toEqual([]);
    });

    it('si después de enviado el correo la familia quedó en mora → 403 y no se arma la ficha', async () => {
        h.cobros = [{ id: 'p1', status: 'pending', due_date: '2020-01-01' }];
        const r = await abrir(token());
        expect(r.status).toBe(403);
        expect(h.armados).toEqual([]);
    });

    it('si la ficha dejó de estar firmada (anulada) → 404', async () => {
        h.ficha = fichaEjemplo({ modo: 'borrador' });
        expect((await abrir(token())).status).toBe(404);
    });
});
