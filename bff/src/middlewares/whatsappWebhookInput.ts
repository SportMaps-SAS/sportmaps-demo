// Guarda de entrada del webhook de WhatsApp (auditoría MCP/Mapi 2026-12-28, hallazgo H-19).
//
// Antes, el router de /api/v1/webhooks/whatsapp dependía del parser global de 5 MB
// montado en index.ts, SIN límite de tasa propio: cualquiera podía mandar peticiones
// sin firma de hasta 5 MB, sin tope, y el servidor pagaba el costo de parsear el JSON
// completo ANTES de que el router comprobara la firma HMAC (X-Hub-Signature-256).
// Medido en el gemelo: 8 POST concurrentes de ~5 MB sin firma subieron la mediana de
// /health de 5-13 ms a ~1,9 s.
//
// Mismo patrón que reservationsInput.ts: se monta en index.ts ANTES del express.json()
// global (body-parser salta el reparseo si `req._body` ya quedó en true), con un cuerpo
// bastante más chico que el real (los mensajes de WhatsApp son JSON pequeño; los adjuntos
// viajan como media_id, nunca como bytes) y un límite de peticiones por IP.
import express, { Request, Response, NextFunction, RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';

export const WHATSAPP_WEBHOOK_BODY_LIMIT_BYTES = 256 * 1024;

/**
 * Antes de la firma: generoso para no bloquear entregas legítimas de Meta (reintentos,
 * varias escuelas compartiendo el mismo webhook), pero corta un flood de peticiones sin
 * firma válida antes de que lleguen a parsear el cuerpo.
 */
export const limitadorWebhookWhatsapp: RequestHandler = rateLimit({
    windowMs: 60_000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Demasiadas peticiones al webhook de WhatsApp.' },
});

export function whatsappWebhookJsonBody(limitBytes = WHATSAPP_WEBHOOK_BODY_LIMIT_BYTES): RequestHandler {
    const parser = express.json({
        limit: limitBytes,
        verify: (req, _res, buf) => { (req as any).rawBody = buf; },
    });
    return (req: Request, res: Response, next: NextFunction) => {
        if ((req as any)._body === true) return next(); // ya parseado por un guarda anterior
        const len = Number(req.headers['content-length'] ?? 0);
        if (len > limitBytes) {
            return res.status(413).json({ error: 'El cuerpo de la petición es demasiado grande.', code: 'PAYLOAD_TOO_LARGE', max_bytes: limitBytes });
        }
        parser(req, res, (err?: any) => {
            if (!err) return next();
            const type = String(err?.type ?? '');
            if (type === 'entity.too.large') {
                return res.status(413).json({ error: 'El cuerpo de la petición es demasiado grande.', code: 'PAYLOAD_TOO_LARGE', max_bytes: limitBytes });
            }
            // JSON mal formado u otro error de parseo: la firma de la ruta también fallaría
            // (el rawBody no coincide), así que un 401 no da más pistas que un 400 y es
            // consistente con "firma inválida" de cara a quien no tenga el secreto.
            return res.status(401).json({ error: 'Invalid signature' });
        });
    };
}
