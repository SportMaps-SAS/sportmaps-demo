/**
 * whatsappWebhookInput — guarda de entrada del webhook de WhatsApp (auditoría
 * MCP/Mapi 2026-12-28, H-19). Mismo patrón que cobrosRateLimit.test.ts: express
 * en un puerto efímero, sin red externa.
 */
import { afterEach, describe, expect, it } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { WHATSAPP_WEBHOOK_BODY_LIMIT_BYTES, whatsappWebhookJsonBody, limitadorWebhookWhatsapp } from './whatsappWebhookInput';

let server: http.Server | null = null;

async function app() {
    const a = express();
    a.set('trust proxy', 1);
    a.use('/webhook', limitadorWebhookWhatsapp, whatsappWebhookJsonBody());
    a.post('/webhook', (req, res) => { res.json({ ok: true, body: req.body }); });
    server = await new Promise<http.Server>((resolve) => { const s = a.listen(0, () => resolve(s)); });
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
    if (server) await new Promise((r) => server!.close(r));
    server = null;
});

describe('whatsappWebhookJsonBody', () => {
    it('un cuerpo normal pasa y llega parseado', async () => {
        const base = await app();
        const r = await fetch(`${base}/webhook`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ object: 'whatsapp_business_account', entry: [] }),
        });
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ ok: true, body: { object: 'whatsapp_business_account', entry: [] } });
    });

    it('un Content-Length mayor al límite corta con 413 antes de leer el cuerpo', async () => {
        // fetch() recalcula Content-Length del cuerpo real y no deja mentirle (undici
        // revienta con "fetch failed"); para una cabecera falsa hay que ir por http crudo.
        const base = await app();
        const { hostname, port, pathname } = new URL(`${base}/webhook`);
        const status = await new Promise<number>((resolve, reject) => {
            const req = http.request({
                hostname, port, path: pathname, method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Content-Length': String(WHATSAPP_WEBHOOK_BODY_LIMIT_BYTES + 1) },
            }, (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => {
                    try {
                        expect(JSON.parse(Buffer.concat(chunks).toString()).code).toBe('PAYLOAD_TOO_LARGE');
                        resolve(res.statusCode!);
                    } catch (e) { reject(e); }
                });
            });
            req.on('error', reject);
            req.end('x'.repeat(10)); // el 413 se decide por la cabecera, no hace falta mandar el cuerpo real
        });
        expect(status).toBe(413);
    });

    it('un cuerpo que realmente supera el límite también corta con 413 (cabecera falsa o ausente)', async () => {
        const base = await app();
        const r = await fetch(`${base}/webhook`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ relleno: 'x'.repeat(WHATSAPP_WEBHOOK_BODY_LIMIT_BYTES) }),
        });
        expect(r.status).toBe(413);
    });

    it('JSON mal formado da 401 (no delata si el problema fue el formato o la firma)', async () => {
        const base = await app();
        const r = await fetch(`${base}/webhook`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: '{ json invalido',
        });
        expect(r.status).toBe(401);
    });
});

describe('limitadorWebhookWhatsapp', () => {
    it('corta por IP tras superar el tope en la ventana', async () => {
        const base = await app();
        let ultimo: Response | null = null;
        for (let i = 0; i < 301; i++) {
            ultimo = await fetch(`${base}/webhook`, {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9' },
                body: JSON.stringify({}),
            });
        }
        expect(ultimo!.status).toBe(429);
    }, 20_000);
});
