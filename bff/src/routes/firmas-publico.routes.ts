/**
 * firmas-publico.routes — la página de firma, sin sesión: el token es la credencial
 * (spec docs/specs/documentos-y-firmas.md §9.2 a §9.4).
 *
 * Montaje: app.use('/api/v1/public/firma', firmasPublicoRouter)   (límites propios, aquí)
 *
 *   GET  /:token                documento y firmante (contactos enmascarados)
 *   POST /:token/codigo         { canal }           envía el código
 *   POST /:token/verificar      { codigo }          → { sesion } válida 15 minutos
 *   POST /:token/firmar         cabecera X-Firma-Sesion + { acepta, firma, … }
 *   POST /:token/rechazar       cabecera X-Firma-Sesion + { motivo? }
 *   GET  /copia/:token          canjea el enlace de copia por una URL corta
 *   POST /verificar-huella      { huella }          ¿coincide con un PDF sellado?
 *
 * Reglas:
 *   · Respuestas GENÉRICAS: un enlace inexistente, vencido, usado, cancelado o
 *     revocado responde lo mismo; un código errado, vencido o agotado, también.
 *   · La sesión viaja en una cabecera (no en cookie): una página ajena no puede
 *     hacer firmar a nadie, así que no hay petición cruzada que proteger.
 *   · Los límites de fondo (5 intentos, 3 códigos por hora, 15 minutos) los
 *     impone la base. Los de aquí son por IP y frenan el barrido.
 *   · Nunca se registra el token ni el código: los logs llevan solo la ruta genérica.
 */
import { Router, Request, Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { clientIp } from '../utils/clientIp';
import {
    abrirEnlace, enviarCodigoDeFirma, firmar, rechazar, urlDeCopia, verificarCodigoDeFirma, verificarHuella,
} from '../services/firmas/firmas.service';
import { esCodigo, esToken } from '../services/firmas/firmas.puro';

const router = Router();

const limite = (nombre: string, max: number, minutos: number) => rateLimit({
    windowMs: minutos * 60_000, max, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `firma-${nombre}-${ipKeyGenerator(clientIp(req))}`,
    message: { error: 'Demasiados intentos. Espera unos minutos.' },
});
const limiteLectura = limite('leer', 120, 15);
const limiteCodigo = limite('codigo', 12, 15);
const limiteVerificar = limite('verificar', 40, 15);
const limiteFirmar = limite('firmar', 30, 15);
const limiteHuella = limite('huella', 30, 15);

const NO_DISPONIBLE = { error: 'Este enlace ya no está disponible. Pídele a la escuela que te envíe uno nuevo.' };

const origen = (req: Request) => ({ ip: clientIp(req) || null, ua: String(req.headers['user-agent'] ?? '').slice(0, 400) || null });

function sinCache(res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex');
}

/** Error sin el token: `req.url` lo trae, así que no se registra la petición. */
function error500(req: Request, res: Response, err: unknown, donde: string) {
    const e = err as { message?: string; code?: string };
    req.log?.error({ donde, code: e?.code, msg: String(e?.message ?? '').slice(0, 200) }, 'firma pública');
    return res.status(500).json({ error: 'Error interno del servidor.' });
}

// Estas dos van ANTES de '/:token' para que no se confundan con un token.
router.post('/verificar-huella', limiteHuella, async (req: Request, res: Response) => {
    const huella = String(req.body?.huella ?? '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(huella)) return res.status(400).json({ error: 'Huella inválida.' });
    try {
        sinCache(res);
        const r = await verificarHuella(huella);
        // Solo esto: ni escuela, ni nombres, ni rutas.
        return res.json(r.coincide ? { coincide: true, sellado_en: r.sellado_en } : { coincide: false });
    } catch (err) { return error500(req, res, err, 'verificar-huella'); }
});

router.get('/copia/:token', limiteLectura, async (req: Request, res: Response) => {
    sinCache(res);
    if (!esToken(req.params.token)) return res.status(404).json(NO_DISPONIBLE);
    try {
        const url = await urlDeCopia(req.params.token);
        return url ? res.json({ url }) : res.status(404).json(NO_DISPONIBLE);
    } catch (err) { return error500(req, res, err, 'copia'); }
});

router.get('/:token', limiteLectura, async (req: Request, res: Response) => {
    sinCache(res);
    if (!esToken(req.params.token)) return res.status(404).json(NO_DISPONIBLE);
    try {
        const d = await abrirEnlace(req.params.token, origen(req));
        return d ? res.json(d) : res.status(404).json(NO_DISPONIBLE);
    } catch (err) { return error500(req, res, err, 'abrir'); }
});

router.post('/:token/codigo', limiteCodigo, async (req: Request, res: Response) => {
    sinCache(res);
    if (!esToken(req.params.token)) return res.status(404).json(NO_DISPONIBLE);
    const canal = req.body?.canal;
    if (canal !== 'whatsapp' && canal !== 'email') return res.status(400).json({ error: 'Elige por dónde recibir el código.' });
    try {
        const r = await enviarCodigoDeFirma(req.params.token, canal, origen(req));
        if (!r.ok) return res.status(r.status).json(r.status === 404 ? NO_DISPONIBLE : { error: r.error });
        return res.json({ enviado: true, destino: r.destino });
    } catch (err) { return error500(req, res, err, 'codigo'); }
});

router.post('/:token/verificar', limiteVerificar, async (req: Request, res: Response) => {
    sinCache(res);
    const mal = { error: 'Ese código no sirve. Revisa los 6 dígitos o pide uno nuevo.' };
    if (!esToken(req.params.token) || !esCodigo(req.body?.codigo)) return res.status(400).json(mal);
    try {
        const sesion = await verificarCodigoDeFirma(req.params.token, req.body.codigo, origen(req));
        return sesion ? res.json({ sesion, minutos: 15 }) : res.status(400).json(mal);
    } catch (err) { return error500(req, res, err, 'verificar'); }
});

router.post('/:token/firmar', limiteFirmar, async (req: Request, res: Response) => {
    sinCache(res);
    if (!esToken(req.params.token)) return res.status(404).json(NO_DISPONIBLE);
    try {
        const b = req.body ?? {};
        const r = await firmar(req.params.token, {
            sesion: req.headers['x-firma-sesion'], acepta: b.acepta, firmaPng: b.firma, firmaDelMenorPng: b.firma_del_menor,
            tipoDocumento: b.tipo_documento, numeroDocumento: b.numero_documento,
        }, origen(req));
        if (!r.ok) return res.status(r.status).json(r.status === 404 ? NO_DISPONIBLE : { error: r.error });
        return res.json({ firmado: true, completa: r.completa, faltan: r.faltan, url_copia: r.url_copia });
    } catch (err) { return error500(req, res, err, 'firmar'); }
});

router.post('/:token/rechazar', limiteFirmar, async (req: Request, res: Response) => {
    sinCache(res);
    if (!esToken(req.params.token)) return res.status(404).json(NO_DISPONIBLE);
    const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo.slice(0, 500) : null;
    try {
        const r = await rechazar(req.params.token, req.headers['x-firma-sesion'], motivo, origen(req));
        if (!r.ok) return res.status(r.status).json(r.status === 404 ? NO_DISPONIBLE : { error: r.error });
        return res.json({ rechazado: true });
    } catch (err) { return error500(req, res, err, 'rechazar'); }
});

export default router;
