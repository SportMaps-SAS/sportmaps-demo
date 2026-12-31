/**
 * Scouting — ficha compartida con autorización del acudiente (docs/specs/scouting-ficha-compartida.md).
 *
 * Este servicio NO decide quién puede compartir (eso lo hacen las RPC de la base y la ruta); arma lo que
 * viaja y lo dibuja:
 *  - `armarSnapshot`: la copia congelada que se guarda en `scouting_enlaces.snapshot`. La arma SIEMPRE el
 *    BFF, nunca el cliente, a partir de `armarFicha` (lista blanca) y solo con las secciones elegidas.
 *  - `snapshotDesdeFicha`: parte pura (probada) que filtra. Nunca sale lesión, documento, salud, correo ni
 *    teléfono del deportista o su familia, ni la foto (iniciales). Menor de 10: palabras, no número.
 *  - `dibujarDesdeSnapshot`: el PDF se dibuja DESDE el snapshot, jamás de datos vivos, con el nombre del
 *    visitante como marca de agua y pie.
 *  - Token y hashes: el token en claro sale una sola vez; solo se guarda su sha256.
 */
import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { armarFicha, type FichaJugador } from './ficha-jugador.service';
import { resolveSchoolBranding } from '../utils/schoolBrandingResolver';
import { SUPABASE_URL } from '../config/supabase';
import { abrirDoc, cerrarDoc, texto, type MarcaFichaPdf } from '../utils/fichaPdf';
import { pintarScouting, type ScoutingDatos } from '../utils/fichaScouting';

export type TipoSujeto = 'child' | 'profile';
export const SECCIONES = ['progreso', 'posicion', 'fisico', 'video', 'contacto'] as const;
export type Seccion = typeof SECCIONES[number];
export const DIAS_VALIDOS = [7, 30, 90] as const;

/** Versión y texto de la autorización que acepta el acudiente. Un cambio de texto = nueva versión. */
export const POLICY_VERSION = 'scouting-2026-12-30';
export const TEXTO_AUTORIZACION =
    'Autorizo al club a compartir la ficha de scouting de la persona deportista a mi cargo, con el contenido que elegí en la vista previa, ' +
    'con la persona que reciba este enlace, por el tiempo indicado. Entiendo que puedo revocar el enlace en cualquier momento, que el contacto ' +
    'que se muestra es el del club y que quien lo abra queda registrado.';
export const TEXTO_SHA256 = crypto.createHash('sha256').update(TEXTO_AUTORIZACION).digest('hex');

// ---------------------------------------------------------------------------
// Errores de migración ausente
// ---------------------------------------------------------------------------

const CODIGOS_AUSENTE = new Set(['42883', '42P01', '42703', 'PGRST202', 'PGRST205']);
/** ¿El error dice que la función/tabla/columna de la migración de scouting todavía no existe? */
export function esMigracionAusente(err: any): boolean {
    return !!err && typeof err === 'object' && CODIGOS_AUSENTE.has(String(err.code ?? ''));
}

// ---------------------------------------------------------------------------
// Token y hashes
// ---------------------------------------------------------------------------

export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const nuevoToken = (): string => crypto.randomBytes(32).toString('base64url');
export const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');

function sal(env: NodeJS.ProcessEnv = process.env): string {
    if (env.SCOUTING_HASH_SALT) return env.SCOUTING_HASH_SALT;
    const base = env.SUPABASE_SERVICE_ROLE_KEY || '';
    if (!base) throw new Error('scouting: falta SCOUTING_HASH_SALT o SUPABASE_SERVICE_ROLE_KEY para la sal de los hashes');
    return crypto.createHmac('sha256', base).update('scouting-aperturas-v1').digest('hex');
}
/** IP y agente se guardan SOLO así (HMAC con sal, 64 hex); nunca en claro. */
export const hashConSal = (valor: string, env: NodeJS.ProcessEnv = process.env): string =>
    crypto.createHmac('sha256', sal(env)).update(valor).digest('hex');

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export interface PerfilScouting {
    posicion_secundaria: string | null; aporta: string | null; mirar: string | null; disponibilidad: string | null; situacion: string | null;
}
export interface ContactoClub { nombre: string; cargo: string | null; correo: string | null; telefono: string | null }
export interface ClubSnapshot { nombre: string; logo_url: string | null; color_primario: string; color_secundario: string }

export interface SnapshotScouting {
    version: 1;
    generado_en: string;
    secciones: Seccion[];
    club: ClubSnapshot;
    deportista: {
        nombre: string; edad: number | null; categoria: string | null; deporte: string | null;
        nacimiento: { mes: number; anio: number } | null;
    };
    periodo: { nombre: string; inicio: string; fin: string } | null;
    temporada: number;
    firmada_en: string | null;
    /** Solo cargo y fecha: nunca el nombre del personal. */
    firmas: Array<{ cargo: string; firmado_en: string }>;
    progreso: {
        atributos: Array<{ attr_key: string; nombre: string; peso: number; puntaje: number | null; banda: string | null }>;
        media: { valor: number; banda: string } | null;
        media_oculta: boolean;
        serie: Array<{ nombre: string; tipo: string; inicio: string; fin: string; media: number | null }>;
        avance: FichaJugador['avance'];
    } | null;
    posicion: {
        posicion: { key: string; sigla: string; nombre: string } | null;
        lado_habil: string | null;
        estadisticas: Array<{ key: string; nombre: string; valor: number | null; unidad: string | null }>;
        perfil: PerfilScouting | null;
    } | null;
    fisico: {
        medidas: { estatura_cm: number | null; peso_kg: number | null };
        pruebas: Array<{ metric_key: string; nombre: string; unidad: string | null; valor: number; fecha: string; nivel: string | null }>;
    } | null;
    video: Array<{ titulo: string; duracion: string }> | null;
    contacto: ContactoClub | null;
}

export interface OpcionesSnapshot {
    secciones: Seccion[];
    /** Decidido por ficha_jugador_familia_ve_media; además se oculta siempre bajo 10 años. */
    verMedia: boolean;
    perfil: PerfilScouting | null;
    contacto: ContactoClub | null;
    club: ClubSnapshot;
    nacimiento: { mes: number; anio: number } | null;
    ahora?: Date;
}

/** Parte pura: de la ficha (ya armada con lista blanca) al snapshot, con solo lo que se eligió. */
export function snapshotDesdeFicha(f: FichaJugador, o: OpcionesSnapshot): SnapshotScouting {
    const sec = new Set(o.secciones);
    const edad = f.deportista.edad;
    const ocultar = !o.verMedia || f.media_oculta || (edad !== null && edad < 10);
    const n = (v: number | null) => (ocultar ? null : v);

    return {
        version: 1,
        generado_en: (o.ahora ?? new Date()).toISOString(),
        secciones: [...o.secciones],
        club: o.club,
        deportista: {
            nombre: f.deportista.nombre,
            edad,
            categoria: f.deportista.categoria,
            deporte: f.deportista.deporte,
            nacimiento: o.nacimiento,
        },
        periodo: f.periodo ? { nombre: f.periodo.nombre, inicio: f.periodo.inicio, fin: f.periodo.fin } : null,
        temporada: f.temporada,
        firmada_en: f.firmada_en,
        firmas: f.firmas.map((q) => ({ cargo: q.cargo, firmado_en: q.firmado_en })),
        progreso: sec.has('progreso') ? {
            atributos: f.atributos.map((a) => ({ attr_key: a.attr_key, nombre: a.nombre, peso: a.peso, puntaje: n(a.puntaje), banda: a.banda })),
            media: ocultar || !f.media ? null : { valor: f.media.valor, banda: f.media.banda },
            media_oculta: ocultar,
            serie: f.serie.map((p) => ({ nombre: p.nombre, tipo: p.tipo, inicio: p.inicio, fin: p.fin, media: n(p.media) })),
            avance: f.avance ? {
                ...f.avance,
                // Sin ids internos: el nombre del periodo hace de identificador estable.
                anterior: f.avance.anterior ? { periodo_id: f.avance.anterior.nombre, nombre: f.avance.anterior.nombre } : null,
                inicio: f.avance.inicio ? { periodo_id: f.avance.inicio.nombre, nombre: f.avance.inicio.nombre } : null,
                media_vs_anterior: n(f.avance.media_vs_anterior),
                media_vs_inicio: n(f.avance.media_vs_inicio),
                cambios: f.avance.cambios.map((c) => ({ ...c, actual: n(c.actual), vs_anterior: n(c.vs_anterior), vs_inicio: n(c.vs_inicio) })),
            } : null,
        } : null,
        posicion: sec.has('posicion') ? {
            posicion: f.deportista.posicion ? { key: f.deportista.posicion.key, sigla: f.deportista.posicion.sigla, nombre: f.deportista.posicion.nombre } : null,
            lado_habil: f.deportista.lado_habil,
            estadisticas: f.estadisticas.map((e) => ({ key: e.key, nombre: e.nombre, valor: e.valor, unidad: e.unidad })),
            perfil: o.perfil,
        } : null,
        fisico: sec.has('fisico') ? {
            medidas: { estatura_cm: f.deportista.medidas.estatura_cm, peso_kg: f.deportista.medidas.peso_kg },
            pruebas: f.pruebas.map((p) => ({ metric_key: p.metric_key, nombre: p.nombre, unidad: p.unidad, valor: p.valor, fecha: p.fecha, nivel: p.nivel })),
        } : null,
        // F1: aún no hay clips elegibles; la sección viaja vacía y la hoja no muestra videos.
        video: sec.has('video') ? [] : null,
        contacto: sec.has('contacto') ? o.contacto : null,
    };
}

const desescapar = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

export interface ParamsSnapshot {
    schoolId: string; tipo: TipoSujeto; sid: string; evaluacionId: string; secciones: Seccion[]; verMedia: boolean;
}

/** Arma el snapshot con service_role, DESPUÉS de que la ruta autorizó. null = la ficha firmada ya no existe. */
export async function armarSnapshot(db: SupabaseClient, p: ParamsSnapshot): Promise<SnapshotScouting | null> {
    const { data: ev, error: errEv } = await db.from('ficha_jugador_evaluaciones').select('periodo_id')
        .eq('id', p.evaluacionId).eq('school_id', p.schoolId).eq('subject_type', p.tipo).eq('subject_id', p.sid).maybeSingle();
    if (errEv) throw errEv;
    const periodoId = (ev as any)?.periodo_id ?? null;

    const ficha = await armarFicha(db, {
        schoolId: p.schoolId, subjectType: p.tipo, subjectId: p.sid, nivel: 'familia', verMedia: p.verMedia, periodoId,
    });
    if (!ficha || ficha.modo !== 'firmada') return null;

    let perfil: PerfilScouting | null = null;
    if (p.secciones.includes('posicion')) {
        const { data, error } = await db.from('scouting_perfiles')
            .select('posicion_secundaria, aporta, mirar, disponibilidad, situacion')
            .eq('school_id', p.schoolId).eq('subject_type', p.tipo).eq('subject_id', p.sid).maybeSingle();
        if (error) throw error;
        perfil = (data as PerfilScouting | null) ?? null;
    }
    let contacto: ContactoClub | null = null;
    if (p.secciones.includes('contacto')) {
        const { data, error } = await db.from('scouting_contactos').select('nombre, cargo, correo, telefono').eq('school_id', p.schoolId).maybeSingle();
        if (error) throw error;
        contacto = (data as ContactoClub | null) ?? null;
    }

    // Solo mes y año de nacimiento; la fecha completa no se guarda ni sale.
    const { data: nac } = await db.from(p.tipo === 'child' ? 'children' : 'profiles').select('date_of_birth').eq('id', p.sid).maybeSingle();
    const dob = (nac as any)?.date_of_birth ? new Date(`${String((nac as any).date_of_birth).slice(0, 10)}T00:00:00Z`) : null;
    const nacimiento = dob && !Number.isNaN(dob.getTime()) ? { mes: dob.getUTCMonth() + 1, anio: dob.getUTCFullYear() } : null;

    const b = await resolveSchoolBranding(p.schoolId);
    const club: ClubSnapshot = { nombre: desescapar(b.schoolName), logo_url: b.logoUrl ?? null, color_primario: b.primaryColor, color_secundario: b.secondaryColor };

    return snapshotDesdeFicha(ficha, { secciones: p.secciones, verMedia: p.verMedia, perfil, contacto, club, nacimiento });
}

// ---------------------------------------------------------------------------
// PDF desde el snapshot
// ---------------------------------------------------------------------------

const SIN_DATO = 'Sin información registrada por el club.';

/** Reconstruye lo que necesita la hoja a partir del snapshot (con lo que no hay, marcado como tal). */
export function snapshotADatos(s: SnapshotScouting, vence: string, urlQr: string): ScoutingDatos {
    const pr = s.progreso;
    const po = s.posicion;
    const fi = s.fisico;
    const edad = s.deportista.edad;
    const ficha = {
        nivel: 'familia', modo: 'firmada',
        deportista: {
            nombre: s.deportista.nombre, edad, foto_url: null, numero: null, categoria: s.deportista.categoria, deporte: s.deportista.deporte,
            posicion: po?.posicion ? { ...po.posicion, zona_texto: null } : null,
            lado_habil: po?.lado_habil ?? null,
            medidas: { estatura_cm: fi?.medidas.estatura_cm ?? null, peso_kg: fi?.medidas.peso_kg ?? null, envergadura_cm: null },
        },
        periodo: s.periodo ? { id: '', nombre: s.periodo.nombre, tipo: '', inicio: s.periodo.inicio, fin: s.periodo.fin, estado: 'cerrado', califica: true } : null,
        periodos: [],
        atributos: pr?.atributos ?? [],
        media: pr?.media ?? null,
        media_oculta: pr?.media_oculta ?? false,
        serie: (pr?.serie ?? []).map((p) => ({ ...p, periodo_id: p.nombre, borrador: false })),
        avance: pr?.avance ?? null,
        asistencia: { presentes: 0, tarde: 0, excusadas: 0, ausentes: 0, fuera_del_calculo: 0, total: 0, pct: 0 },
        estadisticas: po?.estadisticas ?? [],
        temporada: s.temporada,
        pruebas: fi?.pruebas ?? [],
        historial_manual: [],
        textos: null,
        observaciones_club: null,
        firmas: s.firmas.map((q) => ({ ...q, nombre: '' })),
        firmada_en: s.firmada_en,
    } as unknown as FichaJugador;

    const posTxt = po?.posicion?.nombre ?? null;
    const resumen = [
        `${s.deportista.nombre}${edad !== null ? `, ${edad} años` : ''}`,
        [s.deportista.categoria, s.deportista.deporte].filter(Boolean).join(' · '),
        posTxt ? `Posición: ${posTxt}.` : '',
    ].filter(Boolean).join('. ').replace(/\.\./g, '.');
    const perfil = po?.perfil ?? null;
    const c = s.contacto;

    return {
        ficha,
        nacimiento: s.deportista.nacimiento ?? { mes: 1, anio: new Date(s.generado_en).getUTCFullYear() },
        posicion_secundaria: perfil?.posicion_secundaria ?? null,
        perfil_pie: null,
        resumen,
        videos: [],
        video_url: urlQr,
        datos_posicion: {
            titulo: 'Datos de la posición', base: `Temporada ${s.temporada}`, previo: '', actual: 'Hoy',
            filas: (po?.estadisticas ?? []).map((e) => ({ nombre: e.nombre, previo: null, actual: e.valor, unidad: e.unidad ? ` ${e.unidad}` : '' })),
            nota: po ? undefined : 'Sección no compartida.',
        },
        comparacion: null,
        competencia: {
            torneo: '-', nivel: '-', categoria: s.deportista.categoria ?? '-', posicion_equipo: null,
            partidos: 0, posibles: 0, titular: 0, minutos: 0, goles: 0, asistencias: 0, rol: '',
            filas: [['Club', s.club.nombre, true], ['Categoría', s.deportista.categoria ?? '-'], ['Deporte', s.deportista.deporte ?? '-']],
        },
        curva_talla: [],
        aporta: perfil?.aporta ?? SIN_DATO,
        mirar: perfil?.mirar ?? SIN_DATO,
        situacion: { registrado_en: s.club.nombre, disponibilidad: perfil?.disponibilidad ?? '-', carta_salida: perfil?.situacion ?? '-' },
        contacto: { nombre: c?.nombre ?? 'A través del club', cargo: c?.cargo ?? '', correo: c?.correo ?? '' },
        compartida: { autorizada_por: 'el acudiente', autorizada_el: s.generado_en.slice(0, 10), vence: vence.slice(0, 10) },
    };
}

const FECHA = (d: Date) => new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'long', year: 'numeric' }).format(d);

/** PDF de una hoja desde el snapshot, con el nombre del visitante y la fecha como marca de agua y pie. */
export async function dibujarDesdeSnapshot(s: SnapshotScouting, o: { visitante: string; vence: string; ahora?: Date; urlQr: string }): Promise<Buffer> {
    const ahora = o.ahora ?? new Date();
    const marca: MarcaFichaPdf = {
        clubName: s.club.nombre, primaryColor: s.club.color_primario, secondaryColor: s.club.color_secundario,
        logo: await logoSeguro(s.club.logo_url),
    };
    const datos = snapshotADatos(s, o.vence, o.urlQr);
    const { doc, fin } = abrirDoc({ Title: `Ficha de scouting · ${s.deportista.nombre}`, Author: marca.clubName, Subject: s.periodo?.nombre });
    pintarScouting(doc, datos, marca, { foto: null, generadaEn: s.generado_en });

    const leyenda = `Compartido con ${o.visitante} el ${FECHA(ahora)}`;
    // Marca de agua diagonal suave + línea sobre el pie (disuade la redistribución).
    const W = doc.page.width;
    const H = doc.page.height;
    doc.save();
    doc.rotate(-30, { origin: [W / 2, H / 2] });
    doc.fillOpacity(0.07).fillColor('#374151').font('Helvetica-Bold').fontSize(30)
        .text(leyenda, -120, H / 2 - 15, { width: W + 240, align: 'center', lineBreak: false });
    doc.restore();
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    texto(doc, leyenda, 36, H - 46, { w: W - 72, size: 7.5, color: '#6b7280', align: 'center' });
    doc.page.margins.bottom = bottom;

    cerrarDoc(doc, marca, `Scouting de ${s.deportista.nombre}`, s.generado_en, { marcaDeAgua: null });
    return fin;
}

// ---------------------------------------------------------------------------
// Sujeto -> escuela
// ---------------------------------------------------------------------------

/**
 * La escuela sale de la ficha del sujeto (nunca del cliente). Un perfil adulto puede estar en varias:
 * `preferida` (query) solo sirve para elegir entre las suyas.
 */
export async function resolverEscuela(db: SupabaseClient, tipo: TipoSujeto, sid: string, preferida?: string | null): Promise<string | null> {
    if (tipo === 'child') {
        const { data, error } = await db.from('children').select('school_id').eq('id', sid).maybeSingle();
        if (error) throw error;
        return ((data as any)?.school_id as string | undefined) ?? null;
    }
    const { data, error } = await db.from('enrollments').select('school_id, status, created_at').eq('user_id', sid);
    if (error) throw error;
    const vigentes = ((data ?? []) as any[])
        .filter((e) => e.school_id && (e.status === null || e.status === 'active' || e.status === 'paused'))
        .sort((a, b) => (String(a.created_at) < String(b.created_at) ? 1 : -1))
        .map((e) => e.school_id as string);
    if (preferida && vigentes.includes(preferida)) return preferida;
    return vigentes[0] ?? null;
}

// ---------------------------------------------------------------------------
// Consentimiento: huella de lo que vio quien autorizó
// ---------------------------------------------------------------------------

function canonico(v: unknown): string {
    if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
    if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`).join(',')}}`;
    }
    return JSON.stringify(v ?? null);
}
/** sha256 del JSON canónico (claves ordenadas) SIN `generado_en`: la vista previa y la creación deben coincidir. */
export function snapshotSha256(s: SnapshotScouting): string {
    const { generado_en: _omitido, ...resto } = s;
    return crypto.createHash('sha256').update(canonico(resto)).digest('hex');
}

// ---------------------------------------------------------------------------
// Logo desde la ruta pública: solo https y el host de Supabase Storage
// ---------------------------------------------------------------------------

const LOGO_MAX_BYTES = 1_000_000;
export async function logoSeguro(url: string | null, env: NodeJS.ProcessEnv = process.env): Promise<Buffer | null> {
    if (!url) return null;
    try {
        const u = new URL(url);
        const permitido = new URL(SUPABASE_URL || env.SUPABASE_URL || '').host;
        if (u.protocol !== 'https:' || !permitido || u.host !== permitido) return null;
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 3000);
        try {
            const res = await fetch(u.toString(), { signal: ctl.signal, redirect: 'error' });
            if (!res.ok || !res.body) return null;
            if (Number(res.headers.get('content-length') ?? 0) > LOGO_MAX_BYTES) return null;
            const trozos: Buffer[] = [];
            let total = 0;
            for await (const c of res.body as any) {
                total += (c as Uint8Array).length;
                if (total > LOGO_MAX_BYTES) { ctl.abort(); return null; }
                trozos.push(Buffer.from(c));
            }
            return Buffer.concat(trozos);
        } finally { clearTimeout(t); }
    } catch {
        return null;
    }
}
