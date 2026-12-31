/**
 * Scouting — ficha compartida con autorización del acudiente (docs/specs/scouting-ficha-compartida.md).
 *
 * PRIVADO (sesión), montado en /api/v1/scouting:
 *   GET    /:tipo/:id/estado           qué puede hacer quien pregunta + perfil, contacto y enlaces propios
 *   POST   /:tipo/:id/vista-previa     lo que vería el ojeador (nada se crea)
 *   POST   /:tipo/:id/enlaces          crea el enlace (token en claro UNA vez)
 *   PUT    /:tipo/:id/perfil           perfil de scouting (administración o entrenador)
 *   DELETE /enlaces/:id                revoca
 *   GET    /enlaces/:id/aperturas      quién abrió (solo el creador)
 *   GET|PUT /contacto?school_id=       contacto del club (administración)
 *
 * PÚBLICO (sin sesión), montado en /api/v1/public/scouting ANTES del reviewsRouter de /api/v1:
 *   POST /:token/entrar   identificación + condiciones -> snapshot
 *   GET  /:token/pdf      PDF desde el snapshot con el nombre del visitante
 *
 * Reglas: el actor de las RPC de service_role es SIEMPRE req.user.id; las RPC `authenticated` se llaman con
 * el cliente del usuario (auth.uid()); el snapshot lo arma el BFF; si la migración no está aplicada se
 * responde 503 scouting_no_disponible sin detalles.
 */
import { Router, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { supabase } from '../config/supabase';
import { userClient } from '../utils/userClient';
import { clientIp } from '../utils/clientIp';
import { requireSesion } from './bateria.routes';
import {
    SECCIONES, POLICY_VERSION, TEXTO_SHA256, TOKEN_RE, snapshotSha256,
    armarSnapshot, dibujarDesdeSnapshot, esMigracionAusente, hashConSal, hashToken, nuevoToken, resolverEscuela,
    type SnapshotScouting, type TipoSujeto,
} from '../services/scouting.service';

const router = Router();

const Id = z.string().uuid();
const Tipo = z.enum(['child', 'profile']);
const Secciones = z.array(z.enum(SECCIONES)).min(1).max(SECCIONES.length)
    .transform((a) => [...new Set(a)]);

const noEncontrado = (res: Response, error = 'no_encontrado') => res.status(404).json({ error });
const noDisponible = (res: Response) => res.status(503).json({ error: 'scouting_no_disponible' });

/** Un error de la base: migración ausente -> 503 limpio; cualquier otro -> 500 sin detalles. */
function fallo(req: Request, res: Response, err: any, donde: string) {
    if (esMigracionAusente(err)) return noDisponible(res);
    req.log?.error({ err, donde }, 'scouting falló');
    return res.status(500).json({ error: 'error_interno' });
}

const userId = (req: Request): string => (req as any).user.id as string;

// ---------------------------------------------------------------------------
// Autorización común de las rutas por sujeto
// ---------------------------------------------------------------------------

interface Ctx { tipo: TipoSujeto; sid: string; school: string; nivel: 'admin' | 'coach' | 'familia' }

/** Valida parámetros, saca la escuela de la ficha del sujeto y exige un nivel de acceso (RPC con la sesión). */
async function contexto(req: Request, res: Response): Promise<Ctx | null> {
    const tipo = Tipo.safeParse(req.params.tipo);
    const sid = Id.safeParse(req.params.id);
    if (!tipo.success || !sid.success) { noEncontrado(res); return null; }
    const pref = Id.safeParse(req.query.school_id);
    try {
        const school = await resolverEscuela(supabase, tipo.data, sid.data, pref.success ? pref.data : null);
        if (!school) { noEncontrado(res); return null; }
        const { data: nivel, error } = await userClient(req).rpc('ficha_jugador_puede_ver', {
            p_subject_type: tipo.data, p_subject_id: sid.data, p_school_id: school,
        });
        if (error) { fallo(req, res, error, 'puede_ver'); return null; }
        if (nivel !== 'admin' && nivel !== 'coach' && nivel !== 'familia') { noEncontrado(res); return null; }
        return { tipo: tipo.data, sid: sid.data, school, nivel };
    } catch (err) {
        fallo(req, res, err, 'contexto');
        return null;
    }
}

const MOTIVO_403 = new Set(['no_habilitado', 'no_es_titular', 'menor_con_cuenta_propia', 'fuera_de_la_escuela']);

interface Estado { puede: boolean; motivo: string | null; evaluacion_id: string | null; edad_minima: number | null }

/** RPC solo-service_role. p_actor es SIEMPRE el usuario autenticado. */
async function estadoPara(req: Request, c: Ctx): Promise<{ estado?: Estado; error?: any }> {
    const { data, error } = await supabase.rpc('scouting_estado_para_compartir', {
        p_actor: userId(req), p_school: c.school, p_st: c.tipo, p_sid: c.sid,
    });
    if (error) return { error };
    const d = (data ?? {}) as any;
    return { estado: { puede: d.puede === true, motivo: d.motivo ?? null, evaluacion_id: d.evaluacion_id ?? null, edad_minima: d.edad_minima ?? null } };
}

/** Para vista previa y crear: exige poder compartir; si no, 403/409 con el motivo. Ya respondió si devuelve null. */
async function exigirCompartir(req: Request, res: Response, c: Ctx): Promise<(Estado & { evaluacion_id: string }) | null> {
    const { estado, error } = await estadoPara(req, c);
    if (error) { fallo(req, res, error, 'estado'); return null; }
    if (!estado!.puede || !estado!.evaluacion_id) {
        const motivo = estado!.motivo ?? 'no_puede';
        res.status(MOTIVO_403.has(motivo) ? 403 : 409).json({ error: motivo, ...(estado!.edad_minima ? { edad_minima: estado!.edad_minima } : {}) });
        return null;
    }
    return estado as Estado & { evaluacion_id: string };
}

/** ¿La familia ve la media? Misma decisión que la ficha (RPC con la sesión del usuario). */
async function familiaVeMedia(req: Request, c: Ctx): Promise<boolean> {
    const { data, error } = await userClient(req).rpc('ficha_jugador_familia_ve_media', { p_school: c.school, p_st: c.tipo, p_sid: c.sid });
    if (error) throw error;
    return data === true;
}

async function snapshotPara(req: Request, c: Ctx, evaluacionId: string, secciones: string[]): Promise<SnapshotScouting | null> {
    return armarSnapshot(supabase, {
        schoolId: c.school, tipo: c.tipo, sid: c.sid, evaluacionId, secciones: secciones as any, verMedia: await familiaVeMedia(req, c),
    });
}

async function scoutingActivo(school: string): Promise<boolean> {
    const { data, error } = await supabase.from('school_settings').select('scouting_enabled').eq('school_id', school).maybeSingle();
    if (error) throw error;
    return (data as any)?.scouting_enabled === true;
}

// ---------------------------------------------------------------------------
// Rutas privadas
// ---------------------------------------------------------------------------

router.get('/:tipo/:id/estado', requireSesion, async (req: Request, res: Response) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const c = await contexto(req, res);
        if (!c) return;
        const { estado, error } = await estadoPara(req, c);
        if (error) return fallo(req, res, error, 'estado');
        const habilitado = estado!.motivo !== 'no_habilitado';
        if (!habilitado) {
            return res.json({ habilitado: false, puede: false, motivo: 'no_habilitado', evaluacion_id: null, edad_minima: null, perfil: null, contacto: null, enlaces: [] });
        }

        const uc = userClient(req);
        const [perfilQ, contactoQ, enlacesQ] = await Promise.all([
            supabase.from('scouting_perfiles').select('posicion_secundaria, aporta, mirar, disponibilidad, situacion')
                .eq('school_id', c.school).eq('subject_type', c.tipo).eq('subject_id', c.sid).maybeSingle(),
            supabase.from('scouting_contactos').select('nombre, cargo, correo, telefono').eq('school_id', c.school).maybeSingle(),
            // RLS: solo los enlaces que creó quien pregunta. Sin snapshot ni huella del token.
            uc.from('scouting_enlaces').select('id, etiqueta, secciones, created_at, expira_en, revocado_en')
                .eq('school_id', c.school).eq('subject_type', c.tipo).eq('subject_id', c.sid).order('created_at', { ascending: false }).limit(50),
        ]);
        for (const q of [perfilQ, contactoQ, enlacesQ]) if (q.error) return fallo(req, res, q.error, 'estado.lecturas');

        const enlaces = (enlacesQ.data ?? []) as any[];
        const conteo = new Map<string, { n: number; ultima: string | null }>();
        if (enlaces.length) {
            const { data: aps, error: errAp } = await uc.from('scouting_aperturas').select('enlace_id, visto_en')
                .in('enlace_id', enlaces.map((e) => e.id)).order('visto_en', { ascending: false }).limit(5000);
            if (errAp) return fallo(req, res, errAp, 'estado.aperturas');
            for (const a of (aps ?? []) as any[]) {
                const x = conteo.get(a.enlace_id) ?? { n: 0, ultima: null };
                x.n += 1;
                if (!x.ultima || a.visto_en > x.ultima) x.ultima = a.visto_en;
                conteo.set(a.enlace_id, x);
            }
        }
        res.json({
            habilitado: true,
            puede: estado!.puede,
            motivo: estado!.motivo,
            evaluacion_id: estado!.evaluacion_id,
            edad_minima: estado!.edad_minima,
            perfil: perfilQ.data ?? null,
            contacto: contactoQ.data ?? null,
            enlaces: enlaces.map((e) => ({ ...e, aperturas: conteo.get(e.id)?.n ?? 0, ultima_apertura: conteo.get(e.id)?.ultima ?? null })),
        });
    } catch (err) {
        fallo(req, res, err, 'estado');
    }
});

const BodyVista = z.object({ secciones: Secciones });

router.post('/:tipo/:id/vista-previa', requireSesion, async (req: Request, res: Response) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const body = BodyVista.safeParse(req.body ?? {});
        if (!body.success) return res.status(400).json({ error: 'secciones_invalidas' });
        const c = await contexto(req, res);
        if (!c) return;
        const e = await exigirCompartir(req, res, c);
        if (!e) return;
        const snapshot = await snapshotPara(req, c, e.evaluacion_id, body.data.secciones);
        if (!snapshot) return res.status(409).json({ error: 'sin_evaluacion_firmada' });
        // La huella liga lo que vio quien autoriza con lo que se congela al crear el enlace.
        res.json({ snapshot, snapshot_sha256: snapshotSha256(snapshot), texto_sha256: TEXTO_SHA256, policy_version: POLICY_VERSION });
    } catch (err) {
        fallo(req, res, err, 'vista-previa');
    }
});

const BodyEnlace = z.object({
    secciones: Secciones,
    dias: z.union([z.literal(7), z.literal(30), z.literal(90)]),
    etiqueta: z.string().trim().max(80).optional(),
    acepto: z.literal(true),
    texto_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    snapshot_sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

router.post('/:tipo/:id/enlaces', requireSesion, async (req: Request, res: Response) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const body = BodyEnlace.safeParse(req.body ?? {});
        if (!body.success) return res.status(400).json({ error: 'datos_invalidos' });
        const base = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
        if (!base) return res.status(503).json({ error: 'enlace_no_configurado' });

        const c = await contexto(req, res);
        if (!c) return;
        const e = await exigirCompartir(req, res, c);
        if (!e) return;
        const snapshot = await snapshotPara(req, c, e.evaluacion_id, body.data.secciones);
        if (!snapshot) return res.status(409).json({ error: 'sin_evaluacion_firmada' });

        // Lo que se congela tiene que ser EXACTAMENTE lo que se mostró y se aceptó.
        if (body.data.texto_sha256 !== TEXTO_SHA256 || body.data.snapshot_sha256 !== snapshotSha256(snapshot)) {
            return res.status(409).json({ error: 'vista_previa_desactualizada' });
        }

        const token = nuevoToken();
        const { data, error } = await supabase.rpc('scouting_crear_enlace', {
            p_actor: userId(req), // siempre el usuario autenticado; nunca un id del body
            p_school: c.school, p_st: c.tipo, p_sid: c.sid, p_evaluacion: e.evaluacion_id,
            p_secciones: body.data.secciones, p_dias: body.data.dias, p_etiqueta: body.data.etiqueta ?? null,
            p_policy_version: POLICY_VERSION, p_texto_sha256: TEXTO_SHA256, p_token_hash: hashToken(token), p_snapshot: snapshot,
        });
        if (error) return fallo(req, res, error, 'crear_enlace');
        const r = (data ?? {}) as any;
        if (!r.ok) {
            const motivo = String(r.error ?? 'no_puede');
            const status = motivo === 'demasiados_enlaces' ? 429 : MOTIVO_403.has(motivo) ? 403 : 409;
            return res.status(status).json({ error: motivo });
        }
        res.status(201).json({ id: r.id, url: `${base}/scouting/${token}`, token, expira_en: r.expira_en });
    } catch (err) {
        fallo(req, res, err, 'crear');
    }
});

const Texto = (max: number) => z.string().max(max).nullable().optional();
const BodyPerfil = z.object({
    posicion_secundaria: Texto(40), aporta: Texto(600), mirar: Texto(600), disponibilidad: Texto(200), situacion: Texto(300),
});

const ERROR_RPC_STATUS: Record<string, number> = { auth_required: 401, forbidden: 403, fuera_de_la_escuela: 404, no_encontrado: 404 };

router.put('/:tipo/:id/perfil', requireSesion, async (req: Request, res: Response) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const body = BodyPerfil.safeParse(req.body ?? {});
        if (!body.success) return res.status(400).json({ error: 'datos_invalidos' });
        const c = await contexto(req, res);
        if (!c) return;
        // Admin o entrenador; la familia no redacta el perfil del club.
        if (c.nivel === 'familia') return res.status(403).json({ error: 'forbidden' });
        if (!(await scoutingActivo(c.school))) return res.status(403).json({ error: 'no_habilitado' });
        const b = body.data;
        const { data, error } = await userClient(req).rpc('scouting_guardar_perfil', {
            p_school: c.school, p_st: c.tipo, p_sid: c.sid,
            p_posicion_secundaria: b.posicion_secundaria ?? null, p_aporta: b.aporta ?? null, p_mirar: b.mirar ?? null,
            p_disponibilidad: b.disponibilidad ?? null, p_situacion: b.situacion ?? null,
        });
        if (error) return fallo(req, res, error, 'guardar_perfil');
        const r = (data ?? {}) as any;
        if (!r.ok) return res.status(ERROR_RPC_STATUS[r.error] ?? 400).json({ error: r.error ?? 'no_se_pudo_guardar' });
        res.json({ ok: true });
    } catch (err) {
        fallo(req, res, err, 'perfil');
    }
});

router.delete('/enlaces/:id', requireSesion, async (req: Request, res: Response) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const id = Id.safeParse(req.params.id);
        if (!id.success) return noEncontrado(res);
        const { data, error } = await userClient(req).rpc('scouting_revocar_enlace', { p_enlace: id.data });
        if (error) return fallo(req, res, error, 'revocar');
        const r = (data ?? {}) as any;
        if (!r.ok) return res.status(ERROR_RPC_STATUS[r.error] ?? 404).json({ error: r.error ?? 'no_encontrado' });
        res.json({ ok: true });
    } catch (err) {
        fallo(req, res, err, 'revocar');
    }
});

router.get('/enlaces/:id/aperturas', requireSesion, async (req: Request, res: Response) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const id = Id.safeParse(req.params.id);
        if (!id.success) return noEncontrado(res);
        const uc = userClient(req); // RLS: solo el creador ve su enlace y sus aperturas
        const { data: enlace, error: errE } = await uc.from('scouting_enlaces').select('id').eq('id', id.data).maybeSingle();
        if (errE) return fallo(req, res, errE, 'aperturas.enlace');
        if (!enlace) return noEncontrado(res);
        const { data, error } = await uc.from('scouting_aperturas')
            .select('accion, visitante_nombre, visitante_org, visto_en').eq('enlace_id', id.data).order('visto_en', { ascending: false }).limit(500);
        if (error) return fallo(req, res, error, 'aperturas');
        res.json({
            aperturas: ((data ?? []) as any[]).map((a) => ({
                accion: a.accion, visitante_nombre: a.visitante_nombre, visitante_organizacion: a.visitante_org, created_at: a.visto_en,
            })),
        });
    } catch (err) {
        fallo(req, res, err, 'aperturas');
    }
});

/** Misma lista de administración que `user_admin_school_ids()`. */
async function esAdministracion(uid: string, school: string): Promise<boolean> {
    const { data, error } = await supabase.rpc('autopay_admin_school_ids_for', { p_user: uid });
    if (error) throw error;
    return Array.isArray(data) && (data as string[]).includes(school);
}

router.get('/contacto', requireSesion, async (req: Request, res: Response) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const school = Id.safeParse(req.query.school_id);
        if (!school.success) return res.status(400).json({ error: 'school_id_requerido' });
        if (!(await esAdministracion(userId(req), school.data))) return res.status(403).json({ error: 'forbidden' });
        const { data, error } = await supabase.from('scouting_contactos').select('nombre, cargo, correo, telefono').eq('school_id', school.data).maybeSingle();
        if (error) return fallo(req, res, error, 'contacto.get');
        res.json({ contacto: data ?? null });
    } catch (err) {
        fallo(req, res, err, 'contacto.get');
    }
});

const BodyContacto = z.object({
    nombre: z.string().trim().min(1).max(80),
    cargo: Texto(60), correo: z.string().trim().max(120).email().nullable().optional().or(z.literal('')), telefono: Texto(30),
});

router.put('/contacto', requireSesion, async (req: Request, res: Response) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const school = Id.safeParse(req.query.school_id);
        if (!school.success) return res.status(400).json({ error: 'school_id_requerido' });
        const body = BodyContacto.safeParse(req.body ?? {});
        if (!body.success) return res.status(400).json({ error: 'datos_invalidos' });
        if (!(await esAdministracion(userId(req), school.data))) return res.status(403).json({ error: 'forbidden' });
        if (!(await scoutingActivo(school.data))) return res.status(403).json({ error: 'no_habilitado' });
        const b = body.data;
        const { data, error } = await userClient(req).rpc('scouting_guardar_contacto', {
            p_school: school.data, p_nombre: b.nombre, p_cargo: b.cargo ?? null, p_correo: b.correo || null, p_telefono: b.telefono ?? null,
        });
        if (error) return fallo(req, res, error, 'guardar_contacto');
        const r = (data ?? {}) as any;
        if (!r.ok) return res.status(ERROR_RPC_STATUS[r.error] ?? 400).json({ error: r.error ?? 'no_se_pudo_guardar' });
        res.json({ ok: true });
    } catch (err) {
        fallo(req, res, err, 'contacto.put');
    }
});

// ---------------------------------------------------------------------------
// Público (sin sesión)
// ---------------------------------------------------------------------------

/**
 * Router propio, montado en `/api/v1/public/scouting` ANTES del reviewsRouter de `/api/v1` (index.ts), que le
 * exige sesión a todo lo que pasa por él. Token inválido, vencido o revocado = el MISMO 404.
 */
export const scoutingPublicoRouter = Router();

scoutingPublicoRouter.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
});

const limitePublico = rateLimit({
    windowMs: 15 * 60 * 1000, max: process.env.NODE_ENV === 'production' ? 20 : 500,
    standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `scouting-publico-${ipKeyGenerator(clientIp(req))}`,
    message: { error: 'Demasiadas peticiones. Intenta de nuevo en un rato.' },
});
scoutingPublicoRouter.use(limitePublico);

/** Segunda llave por token (primeros 8 caracteres), con tope más bajo: frena el ataque repartido en muchas IP. */
const limitePorToken = rateLimit({
    windowMs: 15 * 60 * 1000, max: process.env.NODE_ENV === 'production' ? 10 : 500,
    standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `scouting-token-${String(req.params.token ?? '').slice(0, 8)}`,
    message: { error: 'Demasiadas peticiones. Intenta de nuevo en un rato.' },
});

const uniforme404 = (res: Response) => res.status(404).json({ error: 'no_encontrado' });

interface EnlaceVigente { id: string; snapshot: SnapshotScouting; expira_en: string }

/** Busca por huella. null = no existe, vencido o revocado (no se distingue). Lanza si la base falla. */
async function enlaceVigente(token: string): Promise<EnlaceVigente | null> {
    if (!TOKEN_RE.test(token)) return null;
    const { data, error } = await supabase.from('scouting_enlaces')
        .select('id, school_id, snapshot, expira_en, revocado_en').eq('token_hash', hashToken(token)).maybeSingle();
    if (error) throw error;
    const e = data as any;
    if (!e || e.revocado_en || new Date(e.expira_en).getTime() <= Date.now()) return null;
    // Club con scouting apagado = todo inerte, y también un 404 uniforme.
    if (!(await scoutingActivo(e.school_id))) return null;
    return { id: e.id, snapshot: e.snapshot, expira_en: e.expira_en };
}

async function registrarApertura(req: Request, fila: Record<string, unknown>): Promise<void> {
    const { error } = await supabase.from('scouting_aperturas').insert({
        ...fila,
        ip_hash: hashConSal(clientIp(req)),
        ua_hash: hashConSal(String(req.headers['user-agent'] ?? '')),
    });
    if (error) throw error;
}

const BodyEntrar = z.object({
    nombre: z.string().trim().min(2).max(120),
    organizacion: z.string().trim().min(2).max(120),
    email: z.string().trim().max(160).email().optional().or(z.literal('')),
    acepto: z.literal(true),
});

scoutingPublicoRouter.post('/:token/entrar', limitePorToken, async (req: Request, res: Response) => {
    try {
        // Primero el cuerpo, igual para cualquier token: así el 400 no delata si el token existe.
        const body = BodyEntrar.safeParse(req.body ?? {});
        if (!body.success) return res.status(400).json({ error: 'datos_invalidos' });
        const e = await enlaceVigente(String(req.params.token ?? ''));
        if (!e) return uniforme404(res);

        // Sin registro no hay acceso: si no se puede anotar quién abrió, no se entrega.
        await registrarApertura(req, {
            enlace_id: e.id, accion: 'abrio', visitante_nombre: body.data.nombre, visitante_org: body.data.organizacion,
            visitante_correo: body.data.email || null, acepto_condiciones: true,
        });
        const token = String(req.params.token);
        const pdf = `${(process.env.BFF_PUBLIC_URL || '').replace(/\/$/, '')}/api/v1/public/scouting/${token}/pdf?nombre=${encodeURIComponent(body.data.nombre)}`;
        res.json({
            snapshot: e.snapshot,
            club: { nombre: e.snapshot.club.nombre, logo_url: e.snapshot.club.logo_url ?? null },
            expira_en: e.expira_en,
            pdf_url: pdf,
        });
    } catch (err) {
        fallo(req, res, err, 'entrar');
    }
});

scoutingPublicoRouter.get('/:token/pdf', limitePorToken, async (req: Request, res: Response) => {
    try {
        const nombre = z.string().trim().min(2).max(120).safeParse(req.query.nombre);
        if (!nombre.success) return res.status(400).json({ error: 'nombre_requerido' });
        const e = await enlaceVigente(String(req.params.token ?? ''));
        if (!e) return uniforme404(res);

        // Tiene que haberse identificado antes con ese nombre; si no, el mismo 404 (no se distingue).
        const { data: previa, error: errPrevia } = await supabase.from('scouting_aperturas').select('id')
            .eq('enlace_id', e.id).eq('accion', 'abrio').eq('visitante_nombre', nombre.data).limit(1);
        if (errPrevia) throw errPrevia;
        if (!previa || previa.length === 0) return uniforme404(res);

        const frontend = (process.env.FRONTEND_URL || 'https://app.sportmaps.co').replace(/\/$/, '');
        const buffer = await dibujarDesdeSnapshot(e.snapshot, { visitante: nombre.data, vence: e.expira_en, urlQr: frontend });
        await registrarApertura(req, { enlace_id: e.id, accion: 'pdf', visitante_nombre: nombre.data, acepto_condiciones: true });

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'inline; filename="ficha-scouting.pdf"');
        res.setHeader('Content-Length', String(buffer.length));
        res.end(buffer);
    } catch (err) {
        fallo(req, res, err, 'pdf');
    }
});

export default router;
