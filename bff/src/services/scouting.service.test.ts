/**
 * Scouting — servicio: snapshot con lista blanca, token/hashes, PDF desde el snapshot. Sin red.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fichaEjemplo, paginasDe } from '../utils/fichaPdf.test-helper';

const h = vi.hoisted(() => ({
    env: (() => { process.env.SUPABASE_SERVICE_ROLE_KEY = 'llave-de-prueba'; delete process.env.SCOUTING_HASH_SALT; return true; })(),
    ficha: null as any,
    armados: [] as any[],
}));

vi.mock('../config/supabase', () => ({ supabase: {}, SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_ANON_KEY: 'k' }));
vi.mock('./ficha-jugador.service', async (orig) => ({
    ...(await orig<typeof import('./ficha-jugador.service')>()),
    armarFicha: vi.fn(async (_db: any, o: any) => { h.armados.push(o); return h.ficha; }),
}));
vi.mock('../utils/schoolBrandingResolver', () => ({
    resolveSchoolBranding: async () => ({ schoolName: 'Club &amp; Ejemplo', logoUrl: null, primaryColor: '#1c5c34', secondaryColor: '#ff8833' }),
}));

const S = await import('./scouting.service');

const CLUB = { nombre: 'Club Ejemplo', logo_url: null, color_primario: '#1c5c34', color_secundario: '#ff8833' };
const PERFIL = { posicion_secundaria: 'Extremo', aporta: 'Pase largo', mirar: 'Remate zurdo', disponibilidad: 'Fin de año', situacion: 'Sin carta' };
const CONTACTO = { nombre: 'Laura Dirección', cargo: 'Coordinadora', correo: 'scouting@club.test', telefono: '3000000000' };
const base = { verMedia: true, perfil: PERFIL, contacto: CONTACTO, club: CLUB, nacimiento: { mes: 5, anio: 2013 } };

/** Ficha con campos que JAMÁS deben salir, para probar que la lista blanca los corta. */
function fichaSucia(over: any = {}) {
    const f: any = fichaEjemplo(over);
    f.observaciones_club = 'nota interna: lesión de rodilla';
    f.deportista.foto_url = 'https://x/foto.jpg';
    f.deportista.documento = '1234567890';
    f.deportista.lesiones = ['rodilla'];
    f.deportista.salud = 'asma';
    f.deportista.email = 'mateo@familia.test';
    f.deportista.telefono = '3111111111';
    return f;
}

describe('snapshotDesdeFicha: lista blanca', () => {
    it('nunca contiene lesiones, documento, salud, foto, notas del club ni contacto de la familia', () => {
        const snap = S.snapshotDesdeFicha(fichaSucia(), { ...base, secciones: ['progreso', 'posicion', 'fisico', 'video', 'contacto'] });
        const { contacto, ...resto } = snap;
        const texto = JSON.stringify(resto);
        for (const prohibido of ['observaciones_club', 'lesi', 'documento', 'salud', 'asma', 'foto', 'avatar', 'email', 'correo', 'telefono', '1234567890', 'familia.test', 'textos', 'rodilla']) {
            expect(texto.toLowerCase()).not.toContain(prohibido);
        }
        // El único contacto que viaja es el del club, y solo bajo su sección.
        expect(contacto).toEqual(CONTACTO);
    });

    it('sin la sección elegida no viaja nada de ella (perfil con posición, contacto con contacto)', () => {
        const snap = S.snapshotDesdeFicha(fichaSucia(), { ...base, secciones: ['progreso'] });
        expect(snap.posicion).toBeNull();
        expect(snap.fisico).toBeNull();
        expect(snap.contacto).toBeNull();
        expect(snap.video).toBeNull();
        expect(JSON.stringify(snap)).not.toContain('Pase largo');
        expect(JSON.stringify(snap)).not.toContain('scouting@club.test');
        expect(snap.progreso?.atributos.length).toBeGreaterThan(0);
    });

    it('el perfil solo viaja con la sección posición', () => {
        const snap = S.snapshotDesdeFicha(fichaSucia(), { ...base, secciones: ['posicion'] });
        expect(snap.posicion?.perfil).toEqual(PERFIL);
        expect(snap.progreso).toBeNull();
    });

    it('menor de 10 años: palabras, no números (media_oculta, puntajes nulos)', () => {
        const f = fichaSucia();
        f.deportista.edad = 9;
        const snap = S.snapshotDesdeFicha(f, { ...base, secciones: ['progreso'] });
        expect(snap.progreso?.media).toBeNull();
        expect(snap.progreso?.media_oculta).toBe(true);
        expect(snap.progreso?.atributos.every((a) => a.puntaje === null && a.banda)).toBe(true);
        expect(snap.progreso?.serie.every((p) => p.media === null)).toBe(true);
        expect(snap.progreso?.avance?.media_vs_anterior).toBeNull();
    });

    it('si la familia no ve la media (verMedia=false) tampoco sale, aunque tenga más de 10 años', () => {
        const snap = S.snapshotDesdeFicha(fichaSucia(), { ...base, verMedia: false, secciones: ['progreso'] });
        expect(snap.progreso?.media).toBeNull();
        expect(snap.progreso?.media_oculta).toBe(true);
    });

    it('mayor de 10 con permiso: sí lleva la media', () => {
        const snap = S.snapshotDesdeFicha(fichaSucia(), { ...base, secciones: ['progreso'] });
        expect(snap.progreso?.media?.valor).toBe(68);
        expect(snap.progreso?.media_oculta).toBe(false);
    });

    it('solo mes y año de nacimiento, nunca la fecha completa', () => {
        const snap = S.snapshotDesdeFicha(fichaSucia(), { ...base, secciones: ['progreso'] });
        expect(snap.deportista.nacimiento).toEqual({ mes: 5, anio: 2013 });
    });
});

describe('armarSnapshot', () => {
    const db: any = {
        from: (t: string) => {
            const dato = t === 'ficha_jugador_evaluaciones' ? { periodo_id: 'p-1' }
                : t === 'scouting_perfiles' ? PERFIL : t === 'scouting_contactos' ? CONTACTO : { date_of_birth: '2013-05-17' };
            const b: any = { select: () => b, eq: () => b, maybeSingle: () => Promise.resolve({ data: dato, error: null }) };
            return b;
        },
    };
    const p = { schoolId: 's', tipo: 'child' as const, sid: 'c', evaluacionId: 'e', secciones: ['progreso', 'posicion', 'contacto'] as any, verMedia: true };
    beforeEach(() => { h.armados = []; h.ficha = fichaSucia(); });

    it('arma con nivel familia (lista blanca), el periodo de la evaluación y el club desescapado; no lleva fecha de nacimiento completa', async () => {
        const snap = await S.armarSnapshot(db, p);
        expect(h.armados[0]).toMatchObject({ nivel: 'familia', periodoId: 'p-1', subjectId: 'c', schoolId: 's' });
        expect(snap?.club.nombre).toBe('Club & Ejemplo');
        expect(snap?.deportista.nacimiento).toEqual({ mes: 5, anio: 2013 });
        expect(JSON.stringify(snap)).not.toContain('2013-05-17');
        expect(snap?.contacto).toEqual(CONTACTO);
    });

    it('si la ficha ya no está firmada o no existe → null', async () => {
        h.ficha = fichaEjemplo({ modo: 'borrador' });
        expect(await S.armarSnapshot(db, p)).toBeNull();
        h.ficha = null;
        expect(await S.armarSnapshot(db, p)).toBeNull();
    });
});

describe('token, hashes y migración ausente', () => {
    it('token de 32 bytes en base64url; el hash es sha256 hex y distinto del token', () => {
        const t = S.nuevoToken();
        expect(t).toMatch(S.TOKEN_RE);
        expect(S.nuevoToken()).not.toBe(t);
        expect(S.hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
        expect(S.hashToken(t)).not.toContain(t);
    });

    it('IP y agente: hash con sal de 64 hex, estable, que no contiene el valor y cambia con la sal', () => {
        const ip = '203.0.113.9';
        const a = S.hashConSal(ip);
        expect(a).toMatch(/^[0-9a-f]{64}$/);
        expect(a).toBe(S.hashConSal(ip));
        expect(a).not.toContain('203');
        expect(S.hashConSal(ip, { SCOUTING_HASH_SALT: 'otra' } as any)).not.toBe(a);
        expect(() => S.hashConSal(ip, {} as any)).toThrow();
    });

    it('detecta función/tabla/columna ausente', () => {
        for (const code of ['42883', '42P01', '42703', 'PGRST202', 'PGRST205']) expect(S.esMigracionAusente({ code })).toBe(true);
        expect(S.esMigracionAusente({ code: '23505' })).toBe(false);
        expect(S.esMigracionAusente(null)).toBe(false);
    });
});

describe('PDF desde el snapshot', () => {
    it('una hoja, con el snapshot y sin leer nada vivo; la ficha no contiene datos prohibidos', async () => {
        const snap = S.snapshotDesdeFicha(fichaSucia(), { ...base, secciones: ['progreso', 'posicion', 'fisico', 'contacto'] });
        const pdf = await S.dibujarDesdeSnapshot(snap, { visitante: 'Ana Ojeadora', vence: '2027-01-30T00:00:00Z', urlQr: 'https://app.sportmaps.co' });
        expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
        expect(paginasDe(pdf)).toBe(1);
    });

    it('snapshotADatos no inventa lo que no se compartió', () => {
        const snap = S.snapshotDesdeFicha(fichaSucia(), { ...base, secciones: ['progreso'] });
        const d = S.snapshotADatos(snap, '2027-01-30T00:00:00Z', 'https://x');
        expect(d.ficha.observaciones_club).toBeNull();
        expect(d.contacto.correo).toBe('');
        expect(d.aporta).toMatch(/Sin información/);
    });
});

describe('snapshot: sin ids internos ni nombres de personal', () => {
    it('la serie no lleva periodo_id y las firmas solo cargo y fecha', () => {
        const snap = S.snapshotDesdeFicha(fichaSucia(), { ...base, secciones: ['progreso'] });
        expect(snap.progreso?.serie.every((p) => !('periodo_id' in p))).toBe(true);
        expect(snap.firmas).toEqual([{ cargo: 'Entrenador', firmado_en: '2026-10-01T10:00:00Z' }]);
        expect(JSON.stringify(snap)).not.toContain('Entrenador Ejemplo');
        expect(JSON.stringify(snap)).not.toMatch(/"p[012]"/);
    });
});

describe('logoSeguro', () => {
    it('solo https y el host de Supabase; otro host, http o URL rara → null sin hacer fetch', async () => {
        const f = vi.fn();
        vi.stubGlobal('fetch', f);
        for (const u of ['http://proj.supabase.co/x.png', 'https://evil.test/x.png', 'https://proj.supabase.co.evil.test/x.png', 'no-url', 'http://169.254.169.254/']) {
            expect(await S.logoSeguro(u)).toBeNull();
        }
        expect(await S.logoSeguro(null)).toBeNull();
        expect(f).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });

    it('host permitido: descarga con redirect:error; respuesta enorme o fallo → null', async () => {
        const f = vi.fn(async () => new Response(Buffer.from('PNGDATA'), { status: 200 }));
        vi.stubGlobal('fetch', f);
        const b = await S.logoSeguro('https://proj.supabase.co/storage/v1/object/public/logos/a.png');
        expect(b?.toString()).toBe('PNGDATA');
        expect((f.mock.calls[0] as any)[1]).toMatchObject({ redirect: 'error' });
        vi.stubGlobal('fetch', vi.fn(async () => new Response(Buffer.alloc(1_100_000), { status: 200 })));
        expect(await S.logoSeguro('https://proj.supabase.co/a.png')).toBeNull();
        vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('redirect'); }));
        expect(await S.logoSeguro('https://proj.supabase.co/a.png')).toBeNull();
        vi.unstubAllGlobals();
    });
});

describe('redactUrl', () => {
    it('el token del enlace y el nombre del visitante no se loguean', async () => {
        const { redactSecretsInUrl } = await import('../utils/redactUrl');
        const t = S.nuevoToken();
        expect(redactSecretsInUrl(`/api/v1/public/scouting/${t}/pdf?nombre=Ana%20Ojeadora`)).toBe('/api/v1/public/scouting/[REDACTED]/pdf?nombre=[REDACTED]');
        const rel = redactSecretsInUrl(`/${t}/pdf?nombre=Ana`);
        expect(rel).not.toContain(t);
        expect(rel).not.toContain('Ana');
    });
});

describe('resolverEscuela', () => {
    const mk = (tabla: string, filas: any[]) => ({
        from: (t: string) => {
            const b: any = { select: () => b, eq: () => b, maybeSingle: () => Promise.resolve({ data: filas[0] ?? null, error: null }), then: (ok: any, ko: any) => Promise.resolve({ data: t === tabla ? filas : [], error: null }).then(ok, ko) };
            return b;
        },
    }) as any;

    it('niño: la escuela es la de su ficha', async () => {
        expect(await S.resolverEscuela(mk('children', [{ school_id: 'sA' }]), 'child', 'x')).toBe('sA');
        expect(await S.resolverEscuela(mk('children', []), 'child', 'x')).toBeNull();
    });
    it('adulto: la preferida solo sirve si es una de sus inscripciones vigentes', async () => {
        const db = mk('enrollments', [{ school_id: 'sA', status: 'active', created_at: '2026-01-01' }, { school_id: 'sB', status: 'active', created_at: '2026-02-01' }, { school_id: 'sC', status: 'cancelled', created_at: '2026-03-01' }]);
        expect(await S.resolverEscuela(db, 'profile', 'x')).toBe('sB');
        expect(await S.resolverEscuela(db, 'profile', 'x', 'sA')).toBe('sA');
        expect(await S.resolverEscuela(db, 'profile', 'x', 'sC')).toBe('sB');
        expect(await S.resolverEscuela(db, 'profile', 'x', 'sZ')).toBe('sB');
    });
});
