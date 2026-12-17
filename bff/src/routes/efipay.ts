/**
 * Efipay — webhook de PRUEBAS (fase E0 de docs/specs/pasarela-efipay.md).
 *
 * Solo sirve para capturar eventos reales del ambiente de pruebas y cerrar los
 * [VERIFICAR] del spec. NO toca la base ni marca pagos: verifica la firma,
 * re-consulta el cobro y deja un resumen en el log (ids y estados, nunca el
 * cuerpo ni las llaves).
 *
 * Apagado por defecto: sin EFIPAY_SANDBOX_WEBHOOK_TOKEN responde 404.
 *   EFIPAY_SANDBOX_WEBHOOK_TOKEN  token de webhooks del comercio (verifica la firma)
 *   EFIPAY_SANDBOX_TOKEN          token de API DE PRUEBA (re-consulta); opcional
 *
 * Efipay no registra la URL en un panel: va en cada cobro, en
 * advanced_options.result_urls.webhook (ver scripts/efipay-sandbox.ts).
 * El webhook real por escuela (E3) es otra ruta y otro handler.
 */
import { Router, Request, Response } from 'express';
import { parseEfipayWebhook, verifyEfipaySignature } from '../services/efipay.webhook';
import { consultarEstadoCobro } from '../services/efipay.service';

const router = Router();

const claves = (o: unknown): string[] => (o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o as object).sort() : []);

router.post('/sandbox', async (req: Request, res: Response) => {
    const webhookToken = process.env.EFIPAY_SANDBOX_WEBHOOK_TOKEN;
    if (!webhookToken) return res.status(404).json({ error: 'not_found' });

    const rawBody: Buffer | undefined = (req as any).rawBody;
    if (!verifyEfipaySignature({ rawBody, signatureHeader: req.headers['signature'], webhookToken })) {
        return res.status(401).json({ error: 'invalid_signature' });
    }
    const ev = parseEfipayWebhook(rawBody as Buffer);
    if (!ev) return res.status(400).json({ error: 'invalid_body' });

    const log = (req as any).log ?? console;
    const body: any = req.body ?? {};
    // Esta ruta es de pruebas: un evento de produccion se acusa (para que Efipay no reintente) y se ignora.
    if (body?.transaction?.production === true) {
        log.warn({ efipay: { eventId: ev.eventId } }, '[efipay:sandbox] evento de PRODUCCION ignorado');
        return res.status(200).json({ status: 'ignored_production' });
    }

    // Efipay corta a los 3 s: se responde ya y la re-consulta va despues.
    res.status(200).json({ status: 'received' });

    const resumen: Record<string, unknown> = {
        eventId: ev.eventId, eventType: ev.eventType, dedupKey: ev.dedupKey,
        transactionId: ev.transactionId, paymentGatewayId: ev.paymentGatewayId,
        statusKey: ev.statusKey, internalStatus: ev.internalStatus,
        amount: ev.amount, paymentMethod: ev.paymentMethod, references: ev.references,
        // Solo NOMBRES de campos: sirven para confirmar la forma real sin loguear datos del pagador.
        forma: { raiz: claves(body), transaction: claves(body.transaction), checkout: claves(body.checkout), meta: claves(body.meta) },
    };
    const apiToken = process.env.EFIPAY_SANDBOX_TOKEN;
    if (apiToken && ev.paymentGatewayId) {
        const r = await consultarEstadoCobro({ token: apiToken }, ev.paymentGatewayId);
        resumen.reconsulta = r.ok
            ? { statusKey: r.data.statusKey, internalStatus: r.data.internalStatus, amount: r.data.amount, coincide: r.data.internalStatus === ev.internalStatus && r.data.amount === ev.amount }
            : { error: r.error };
    }
    log.info({ efipay: resumen }, '[efipay:sandbox] evento recibido');
});

export default router;
