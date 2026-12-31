/**
 * Ficha del deportista — PDF (plan docs/specs/ficha-y-progreso-unificado.md, U5).
 *
 *   GET /api/v1/fichas/:subjectType/:subjectId/pdf?school_id=<uuid>&periodo=<uuid>   (staff)
 *   GET /api/v1/fichas/:subjectType/:subjectId/envio?school_id=<uuid>                 (¿puede recibirla?)
 *   POST /api/v1/fichas/:subjectType/:subjectId/enviar?school_id=<uuid>               (la familia la pide por correo)
 *   GET /api/v1/public/ficha-pdf/:token                                               (público: enlace del correo)
 *   GET /api/v1/fichas/periodo/:periodoId/categoria/pdf?school_id=<uuid>             (administración)
 *
 * Misma autorización que la lectura JSON (routes/ficha-jugador.routes.ts), con la identidad del
 * USUARIO y nunca con service_role; solo después de autorizar se lee con service_role.
 *
 * Quién obtiene qué (decisión del 2026-12-30):
 *  - FAMILIA: VE la ficha en la app (lectura JSON), pero NO descarga el PDF. Lo recibe por correo
 *    o WhatsApp, y solo si está al día (misma regla del paz y salvo). Esta ruta le responde 403
 *    `descarga_por_envio`; `/envio` le dice si puede recibirla y, si no, por qué.
 *    `/enviar` manda a SU correo de la cuenta (nunca a uno que escriba) un ENLACE que vence a los 7 días,
 *    no el PDF adjunto. Al abrir el enlace se vuelve a comprobar que siga firmada y al día.
 *    WhatsApp: pendiente de la plantilla aprobada por Meta (responde 501 canal_no_disponible).
 *  - ENTRENADOR / ADMINISTRACIÓN: bajan la ficha (borrador con marca de agua).
 *  - RESUMEN POR CATEGORÍA: SOLO la administración del club. Alfabético, nunca por nota.
 * Nunca salen lesiones, documento ni datos de salud (lista blanca del armador).
 * La foto NO se incluye hasta que exista la autorización de imagen en la base: iniciales.
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { supabase } from '../config/supabase';
import { userClient } from '../utils/userClient';
import { armarFicha, type NivelFicha, type SubjectType } from '../services/ficha-jugador.service';
import { armarTablero } from '../services/ficha-tablero.service';
import { categoriaDesdeTablero } from '../services/ficha-categoria.service';
import { cobrosVencidos } from '../services/ficha-al-dia.service';
import { enviarConReserva, fechaColombia } from '../services/avisos-correo.service';
import { dibujarFicha, dibujarCategoria } from '../utils/fichaPdf';
import { crearToken, enmascararCorreo, leerToken, VIGENCIA_ENLACE_DIAS } from '../utils/fichaEnlace';
import { archivo, marcaDe, requireSesion } from './bateria.routes';

const router = Router();

const Id = z.string().uuid();
const Tipo = z.enum(['child', 'profile', 'unregistered']);

const noEncontrado = (res: Response, error = 'no_encontrado') => res.status(404).json({ error });

function enviarPdf(res: Response, nombre: string, buffer: Buffer) {
    // Sin caché: lo firmado se puede anular y un borrador cambia.
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombre}.pdf"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.end(buffer);
}

interface Autorizado { tipo: SubjectType; sid: string; school: string; periodoId: string | null; nivel: NivelFicha; verMedia: boolean }

/** Valida parámetros, nivel (RPC con la sesión del usuario), flag del club y regla de la media. Ya respondió si devuelve null. */
async function autorizar(req: Request, res: Response): Promise<Autorizado | null> {
    const tipo = Tipo.safeParse(req.params.subjectType);
    const sid = Id.safeParse(req.params.subjectId);
    const school = Id.safeParse(req.query.school_id);
    if (!tipo.success || !sid.success) { noEncontrado(res); return null; }
    if (!school.success) { res.status(400).json({ error: 'school_id_requerido' }); return null; }
    let periodoId: string | null = null;
    if (req.query.periodo !== undefined) {
        const p = Id.safeParse(req.query.periodo);
        if (!p.success) { res.status(400).json({ error: 'periodo_invalido' }); return null; }
        periodoId = p.data;
    }

    const uc = userClient(req);
    const { data: nivel, error: errNivel } = await uc.rpc('ficha_jugador_puede_ver', {
        p_subject_type: tipo.data, p_subject_id: sid.data, p_school_id: school.data,
    });
    if (errNivel) {
        req.log?.error({ err: errNivel }, 'ficha_jugador_puede_ver falló');
        res.status(500).json({ error: 'no_se_pudo_autorizar' });
        return null;
    }
    if (nivel !== 'admin' && nivel !== 'coach' && nivel !== 'familia') { noEncontrado(res); return null; }

    const { data: ajustes } = await uc.from('school_settings')
        .select('ficha_tecnica_enabled').eq('school_id', school.data).maybeSingle();
    if (!(ajustes as any)?.ficha_tecnica_enabled) { noEncontrado(res, 'ficha_no_habilitada'); return null; }

    let verMedia = true;
    if (nivel === 'familia') {
        const { data: ok, error: errMedia } = await uc.rpc('ficha_jugador_familia_ve_media', {
            p_school: school.data, p_st: tipo.data, p_sid: sid.data,
        });
        if (errMedia) {
            req.log?.error({ err: errMedia }, 'ficha_jugador_familia_ve_media falló');
            res.status(500).json({ error: 'no_se_pudo_autorizar' });
            return null;
        }
        verMedia = ok === true;
    }
    return { tipo: tipo.data as SubjectType, sid: sid.data, school: school.data, periodoId, nivel: nivel as NivelFicha, verMedia };
}

/** Misma lista de administración que `user_admin_school_ids()` (la RPC la evalúa para el usuario). */
async function esAdministracion(userId: string, schoolId: string): Promise<boolean> {
    const { data, error } = await supabase.rpc('autopay_admin_school_ids_for', { p_user: userId });
    if (error) throw new Error(`autopay_admin_school_ids_for: ${error.message}`);
    return Array.isArray(data) && (data as string[]).includes(schoolId);
}

router.get('/periodo/:periodoId/categoria/pdf', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const periodo = Id.safeParse(req.params.periodoId);
        const school = Id.safeParse(req.query.school_id);
        if (!periodo.success) return noEncontrado(res);
        if (!school.success) return res.status(400).json({ error: 'school_id_requerido' });

        // Solo la administración: ni el entrenador ni la familia bajan el resumen del equipo.
        if (!(await esAdministracion((req as any).user.id, school.data))) return noEncontrado(res);

        const uc = userClient(req);
        const { data: fila, error: errPeriodo } = await uc.from('ficha_jugador_periodos')
            .select('id, school_id, team_id, nombre, tipo, inicio, fin, ventana_abre, ventana_cierra, califica, estado, attr_keys')
            .eq('id', periodo.data).eq('school_id', school.data).maybeSingle();
        if (errPeriodo) {
            req.log?.error({ err: errPeriodo }, 'lectura del periodo falló');
            return res.status(500).json({ error: 'no_se_pudo_autorizar' });
        }
        if (!fila) return noEncontrado(res);

        const { data: ajustes } = await uc.from('school_settings')
            .select('ficha_tecnica_enabled').eq('school_id', school.data).maybeSingle();
        if (!(ajustes as any)?.ficha_tecnica_enabled) return noEncontrado(res, 'ficha_no_habilitada');

        const tablero = await armarTablero(supabase, { schoolId: school.data, periodo: fila as any });
        const marca = await marcaDe(school.data);
        const buffer = await dibujarCategoria(categoriaDesdeTablero(tablero), marca);
        enviarPdf(res, archivo('resumen', tablero.equipo.name, tablero.periodo.nombre), buffer);
    } catch (err) {
        next(err);
    }
});

/** ¿Puede la familia recibir su ficha? Al día = sin cobros vencidos (regla del paz y salvo). */
router.get('/:subjectType/:subjectId/envio', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const a = await autorizar(req, res);
        if (!a) return;
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        if (a.nivel !== 'familia') return res.json({ aplica: false, puede_recibir: true, motivo: null });
        const vencidos = await cobrosVencidos(supabase, { schoolId: a.school, subjectType: a.tipo, subjectId: a.sid });
        res.json({ aplica: true, puede_recibir: vencidos === 0, motivo: vencidos === 0 ? null : 'cobros_vencidos', cobros_vencidos: vencidos });
    } catch (err) {
        next(err);
    }
});

const BodyEnvio = z.object({ canal: z.enum(['correo', 'whatsapp']).default('correo') });

/** La familia pide su ficha: sale un correo a SU cuenta con un enlace que vence. */
router.post('/:subjectType/:subjectId/enviar', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const body = BodyEnvio.safeParse(req.body ?? {});
        if (!body.success) return res.status(400).json({ error: 'canal_invalido' });
        if (body.data.canal === 'whatsapp') {
            return res.status(501).json({ error: 'canal_no_disponible', detalle: 'El envío por WhatsApp todavía no está disponible.' });
        }
        const a = await autorizar(req, res);
        if (!a) return;
        if (a.nivel !== 'familia') return res.status(400).json({ error: 'solo_familia', detalle: 'El personal del club descarga la ficha directamente.' });

        const user = (req as any).user as { id: string; email?: string };
        if (!user.email) return res.status(400).json({ error: 'sin_correo' });
        const base = (process.env.BFF_PUBLIC_URL || '').replace(/\/$/, '');
        if (!base) return res.status(503).json({ error: 'enlace_no_configurado' });

        const vencidos = await cobrosVencidos(supabase, { schoolId: a.school, subjectType: a.tipo, subjectId: a.sid });
        if (vencidos > 0) return res.status(409).json({ error: 'no_al_dia', cobros_vencidos: vencidos });

        const ficha = await armarFicha(supabase, {
            schoolId: a.school, subjectType: a.tipo, subjectId: a.sid, nivel: a.nivel, verMedia: a.verMedia, periodoId: a.periodoId,
        });
        if (!ficha || ficha.modo !== 'firmada') return noEncontrado(res);

        const periodoId = a.periodoId ?? ficha.periodo?.id ?? null;
        const { token, vence } = crearToken({ t: a.tipo, s: a.sid, e: a.school, p: periodoId, m: a.verMedia });
        const marca = await marcaDe(a.school);
        const venceTxt = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'long', year: 'numeric' }).format(vence);
        const resultado = await enviarConReserva({
            clave: `ficha-envio:${user.id}:${a.sid}:${periodoId ?? 'ultimo'}:${fechaColombia()}`,
            tipo: 'ficha_pdf_enlace', schoolId: a.school, refId: a.sid, destinos: [user.email], data: {}, plantilla: null,
            respaldo: {
                subject: `Ficha de progreso de ${ficha.deportista.nombre} · ${marca.clubName}`,
                titulo: 'Ficha de progreso',
                lineas: [
                    `${marca.clubName} te comparte la ficha de progreso de ${ficha.deportista.nombre}${ficha.periodo ? ` (${ficha.periodo.nombre})` : ''}.`,
                    `El enlace vence el ${venceTxt}. Solo funciona mientras la familia esté al día con el club.`,
                    'Si no la pediste tú, ignora este mensaje.',
                ],
                enlace: { url: `${base}/api/v1/public/ficha-pdf/${token}`, texto: 'Descargar la ficha' },
            },
        });
        if (resultado === 'duplicado') return res.status(429).json({ error: 'ya_enviado_hoy', detalle: 'Ya te la enviamos hoy. Revisa tu correo (y la carpeta de spam).' });
        if (resultado === 'fallo') return res.status(502).json({ error: 'no_se_pudo_enviar' });
        res.setHeader('Cache-Control', 'no-store');
        res.json({ enviado: true, canal: 'correo', destino: enmascararCorreo(user.email), vence_el: vence.toISOString(), vigencia_dias: VIGENCIA_ENLACE_DIAS });
    } catch (err) {
        next(err);
    }
});

/**
 * Pública (sin sesión), y la única que genera un PDF sin saber quién pregunta: límite estricto por IP.
 * Va en su PROPIO router, montado en `/api/v1/public/ficha-pdf` ANTES del reviewsRouter de `/api/v1`, que le
 * exige sesión a todo lo que pasa por él (index.ts). Montada bajo `/fichas` el enlace del correo daría 401.
 */
export const fichaDescargaPublicaRouter = Router();

const limiteDescarga = rateLimit({
    windowMs: 15 * 60 * 1000, max: process.env.NODE_ENV === 'production' ? 30 : 500,
    standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `ficha-descarga-${ipKeyGenerator(req.ip ?? '')}`,
    message: { error: 'Demasiadas peticiones. Intenta de nuevo en un rato.' },
});

/** Enlace del correo. Token malo, vencido o ficha que ya no aplica = el mismo 404. */
fichaDescargaPublicaRouter.get('/:token', limiteDescarga, async (req: Request, res: Response, next: NextFunction) => {
    try {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        res.setHeader('Referrer-Policy', 'no-referrer');
        const c = leerToken(String(req.params.token ?? ''));
        if (!c) return noEncontrado(res);

        // Lo que sirve el enlace nunca es más de lo que daría la app hoy: firmada y al día.
        const vencidos = await cobrosVencidos(supabase, { schoolId: c.e, subjectType: c.t, subjectId: c.s });
        if (vencidos > 0) return res.status(403).json({ error: 'no_al_dia', detalle: 'Para descargar la ficha hay que estar al día con el club.' });

        const ficha = await armarFicha(supabase, {
            schoolId: c.e, subjectType: c.t, subjectId: c.s, nivel: 'familia', verMedia: c.m, periodoId: c.p,
        });
        if (!ficha || ficha.modo !== 'firmada') return noEncontrado(res);

        const marca = await marcaDe(c.e);
        const buffer = await dibujarFicha(ficha, marca, { foto: null });
        enviarPdf(res, archivo('ficha', ficha.deportista.nombre, ficha.periodo?.nombre ?? 'actual'), buffer);
    } catch (err) {
        next(err);
    }
});

router.get('/:subjectType/:subjectId/pdf', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const a = await autorizar(req, res);
        if (!a) return;
        // La familia ve la ficha en la app; el PDF le llega por correo o WhatsApp si está al día.
        if (a.nivel === 'familia') {
            return res.status(403).json({ error: 'descarga_por_envio', detalle: 'La familia recibe el PDF por correo o WhatsApp; no se descarga directamente.' });
        }

        const ficha = await armarFicha(supabase, {
            schoolId: a.school, subjectType: a.tipo, subjectId: a.sid, nivel: a.nivel, verMedia: a.verMedia, periodoId: a.periodoId,
        });
        if (!ficha || ficha.modo === 'sin_evaluacion') return noEncontrado(res);

        const marca = await marcaDe(a.school);
        const buffer = await dibujarFicha(ficha, marca, { foto: null });
        enviarPdf(res, archivo('ficha', ficha.deportista.nombre, ficha.periodo?.nombre ?? 'actual'), buffer);
    } catch (err) {
        next(err);
    }
});

export default router;
