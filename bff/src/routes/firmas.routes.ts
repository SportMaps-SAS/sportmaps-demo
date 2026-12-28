/**
 * firmas.routes — panel de la escuela para la firma electrónica de documentos
 * (spec docs/specs/documentos-y-firmas.md §9).
 *
 * Montaje: app.use('/api/v1/firmas', generalLimiter, firmasRouter)
 *
 * Todas exigen sesión y ADMINISTRACIÓN de ESA escuela (`administraEstaEscuela`:
 * plataforma, dueño, owner/admin/school_admin activos). Coach, staff, padres y
 * personas de otra escuela reciben 403. Las tablas del módulo no se leen desde
 * el navegador: lo que sale de aquí ya viene enmascarado y nunca trae tokens.
 *
 *   GET  /:schoolId/plantillas
 *   POST /:schoolId/plantillas                         crea plantilla o versión nueva
 *   POST /:schoolId/plantillas/:id/archivar            { archivar: boolean }
 *   GET  /:schoolId/deportistas?q=                     buscador para la solicitud
 *   GET  /:schoolId/deportistas/:tipo/:id              datos para precargar
 *   GET  /:schoolId/solicitudes
 *   POST /:schoolId/solicitudes                        crea, congela y envía
 *   GET  /:schoolId/solicitudes/:id                    estado, evidencia y descargas
 *   POST /:schoolId/solicitudes/:id/cancelar
 *   POST /:schoolId/firmantes/:signerId/reenviar       enlace nuevo; el anterior muere
 */
import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../middlewares/authMiddleware';
import { administraEstaEscuela } from './whatsapp-admin.routes';
import {
    archivarPlantilla, buscarDeportistas, cancelarSolicitud, crearPlantilla, crearSolicitud, detalleDeSolicitud,
    fichaParaFirmar, listarPlantillas, listarSolicitudes, otpPorWhatsappDisponible, puedePedirDocumento, reenviarEnlace,
    type TipoSujeto,
} from '../services/firmas/firmas.service';
import { ETIQUETA_DE_VARIABLE, VARIABLES_PERMITIDAS } from '../services/firmas/firmas.puro';

const router = Router();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const esUuid = (s: unknown): s is string => typeof s === 'string' && UUID.test(s);
const TIPOS: TipoSujeto[] = ['child', 'profile', 'unregistered'];
/** Express 5 tipa los parámetros como string | string[]; aquí siempre son un segmento de la ruta. */
const par = (req: AuthenticatedRequest) => req.params as Record<string, string>;

/** Sesión + administración de la escuela de la URL. */
async function soloAdministracion(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const { schoolId } = par(req);
    if (!esUuid(schoolId)) return res.status(400).json({ error: 'id inválido' });
    try {
        if (!(await administraEstaEscuela(req.user.id, schoolId))) return res.status(403).json({ error: 'forbidden' });
        return next();
    } catch (err) {
        req.log?.error({ err }, 'firmas: no se pudo validar el acceso');
        return res.status(500).json({ error: 'Error interno del servidor.' });
    }
}

router.use('/:schoolId', requireAuth, soloAdministracion);

const error500 = (req: AuthenticatedRequest, res: Response, err: unknown, donde: string) => {
    req.log?.error({ err }, `firmas ${donde}`);
    return res.status(500).json({ error: 'Error interno del servidor.' });
};

// ─── Plantillas ──────────────────────────────────────────────────────────────

router.get('/:schoolId/plantillas', async (req: AuthenticatedRequest, res: Response) => {
    try {
        return res.json({
            plantillas: await listarPlantillas(par(req).schoolId),
            campos: VARIABLES_PERMITIDAS.map((v) => ({ campo: `{{${v}}}`, etiqueta: ETIQUETA_DE_VARIABLE[v] })),
            puede_pedir_documento: puedePedirDocumento(),
            codigo_por_whatsapp: otpPorWhatsappDisponible(),
        });
    } catch (err) { return error500(req, res, err, 'plantillas'); }
});

const PlantillaSchema = z.object({
    titulo: z.string().min(3).max(160),
    cuerpo: z.string().min(20).max(60000),
    declaracion: z.string().min(10).max(2000),
    quien_firma: z.enum(['guardian', 'athlete', 'both']),
    firma_dibujada: z.boolean().default(true),
    pide_documento: z.boolean().default(false),
    doc_key: z.string().max(40).nullish(),
});

router.post('/:schoolId/plantillas', async (req: AuthenticatedRequest, res: Response) => {
    const p = PlantillaSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Revisa el título, el texto y la frase de aceptación.' });
    try {
        const r = await crearPlantilla(par(req).schoolId, req.user.id, {
            titulo: p.data.titulo, cuerpo: p.data.cuerpo, declaracion: p.data.declaracion, quienFirma: p.data.quien_firma,
            firmaDibujada: p.data.firma_dibujada, pideDocumento: p.data.pide_documento, docKey: p.data.doc_key ?? null,
        });
        if (!r.ok) return res.status(r.status).json({ error: r.error });
        return res.status(201).json({ plantilla: r.plantilla });
    } catch (err) { return error500(req, res, err, 'crear plantilla'); }
});

router.post('/:schoolId/plantillas/:id/archivar', async (req: AuthenticatedRequest, res: Response) => {
    if (!esUuid(par(req).id)) return res.status(400).json({ error: 'id inválido' });
    try {
        const ok = await archivarPlantilla(par(req).schoolId, par(req).id, req.body?.archivar !== false);
        return ok ? res.json({ ok: true }) : res.status(404).json({ error: 'No encontramos esa plantilla.' });
    } catch (err) { return error500(req, res, err, 'archivar plantilla'); }
});

// ─── Deportistas ─────────────────────────────────────────────────────────────

router.get('/:schoolId/deportistas', async (req: AuthenticatedRequest, res: Response) => {
    try {
        return res.json({ deportistas: await buscarDeportistas(par(req).schoolId, String(req.query.q ?? '')) });
    } catch (err) { return error500(req, res, err, 'buscar deportistas'); }
});

router.get('/:schoolId/deportistas/:tipo/:id', async (req: AuthenticatedRequest, res: Response) => {
    const { tipo, id } = par(req);
    if (!TIPOS.includes(tipo as TipoSujeto) || !esUuid(id)) return res.status(400).json({ error: 'deportista inválido' });
    try {
        const f = await fichaParaFirmar(par(req).schoolId, { tipo: tipo as TipoSujeto, id });
        if (!f) return res.status(404).json({ error: 'No encontramos a ese deportista en esta escuela.' });
        // La administración ya ve estos contactos en la ficha: se devuelven completos para que los confirme.
        return res.json({
            nombre: f.nombre, es_menor: f.esMenor,
            deportista: { correo: f.deportista.correo, telefono: f.deportista.telefono },
            acudiente: { nombre: f.acudiente.nombre, correo: f.acudiente.correo, telefono: f.acudiente.telefono },
        });
    } catch (err) { return error500(req, res, err, 'ficha'); }
});

// ─── Solicitudes ─────────────────────────────────────────────────────────────

router.get('/:schoolId/solicitudes', async (req: AuthenticatedRequest, res: Response) => {
    try {
        return res.json({ solicitudes: await listarSolicitudes(par(req).schoolId) });
    } catch (err) { return error500(req, res, err, 'solicitudes'); }
});

const Contacto = z.object({
    nombre: z.string().max(200).nullish(),
    parentesco: z.string().max(60).nullish(),
    canal: z.enum(['whatsapp', 'email']).nullish(),
    correo: z.string().max(254).nullish(),
    telefono: z.string().max(25).nullish(),
}).nullish();

const SolicitudSchema = z.object({
    template_id: z.string().regex(UUID),
    sujeto: z.object({ tipo: z.enum(['child', 'profile', 'unregistered']), id: z.string().regex(UUID) }),
    es_menor: z.boolean().nullish(),
    acudiente: Contacto,
    deportista: Contacto,
});

router.post('/:schoolId/solicitudes', async (req: AuthenticatedRequest, res: Response) => {
    const p = SolicitudSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Elige la plantilla y el deportista.' });
    try {
        const r = await crearSolicitud(par(req).schoolId, req.user.id, {
            templateId: p.data.template_id, sujeto: p.data.sujeto, esMenor: p.data.es_menor ?? null,
            acudiente: p.data.acudiente ?? null, deportista: p.data.deportista ?? null,
        });
        if (!r.ok) return res.status(r.status).json({ error: r.error });
        // Los enlaces se devuelven UNA vez, para que la escuela pueda compartirlos si el envío no salió.
        res.setHeader('Cache-Control', 'no-store');
        return res.status(201).json({ id: r.id, enlaces: r.enlaces });
    } catch (err) { return error500(req, res, err, 'crear solicitud'); }
});

router.get('/:schoolId/solicitudes/:id', async (req: AuthenticatedRequest, res: Response) => {
    if (!esUuid(par(req).id)) return res.status(400).json({ error: 'id inválido' });
    try {
        const d = await detalleDeSolicitud(par(req).schoolId, par(req).id);
        if (!d) return res.status(404).json({ error: 'No encontramos esa solicitud.' });
        res.setHeader('Cache-Control', 'no-store');
        return res.json(d);
    } catch (err) { return error500(req, res, err, 'detalle'); }
});

router.post('/:schoolId/solicitudes/:id/cancelar', async (req: AuthenticatedRequest, res: Response) => {
    if (!esUuid(par(req).id)) return res.status(400).json({ error: 'id inválido' });
    const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo.slice(0, 500) : null;
    try {
        const r = await cancelarSolicitud(par(req).schoolId, par(req).id, req.user.id, motivo);
        return r.ok ? res.json({ ok: true }) : res.status(r.status).json({ error: r.error });
    } catch (err) { return error500(req, res, err, 'cancelar'); }
});

router.post('/:schoolId/firmantes/:signerId/reenviar', async (req: AuthenticatedRequest, res: Response) => {
    if (!esUuid(par(req).signerId)) return res.status(400).json({ error: 'id inválido' });
    try {
        const r = await reenviarEnlace(par(req).schoolId, par(req).signerId, req.user.id);
        if (!r.ok) return res.status(r.status).json({ error: r.error });
        res.setHeader('Cache-Control', 'no-store');
        return res.json({ enlace: r.enlace });
    } catch (err) { return error500(req, res, err, 'reenviar'); }
});

export default router;
