/**
 * POST /bridge/device-users — lista de usuarios del lector, sincronizada sola por el bridge.
 * El interruptor de la escuela (school_settings.access_roster_enabled) decide si SportMaps guarda
 * los nombres: apagado => 403 ROSTER_DISABLED y NO se escribe nada.
 */
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const LLAVE = 'k'.repeat(64);
const ESCUELA = '57ba9352-2c11-4b5b-aa5b-e5ec6f526cbe';

const estado = vi.hoisted(() => ({
    device: { id: 'dev-1' } as any,
    rosterActivo: true,
    escrituras: [] as string[],
}));

vi.mock('../config/supabase', () => {
    function cadena(tabla: string) {
        let escribe = false;
        const api: any = new Proxy({}, {
            get: (_t, prop) => {
                if (prop === 'then') {
                    return (ok: any, ko: any) => {
                        if (escribe) estado.escrituras.push(tabla);
                        return Promise.resolve({ data: [], error: null }).then(ok, ko);
                    };
                }
                if (prop === 'maybeSingle' || prop === 'single') {
                    return () => Promise.resolve({
                        data: tabla === 'turnstile_devices' ? estado.device
                            : tabla === 'school_settings' ? { access_roster_enabled: estado.rosterActivo }
                            : null,
                        error: null,
                    });
                }
                if (prop === 'upsert' || prop === 'insert' || prop === 'update' || prop === 'delete') {
                    return () => { escribe = true; return api; };
                }
                return () => api;
            },
        });
        return api;
    }
    return { supabase: { from: (t: string) => cadena(t), rpc: () => Promise.resolve({ data: null, error: null }) } };
});

const entorno = { ...process.env };
process.env.BRIDGE_API_KEY = LLAVE;

let servidor: import('http').Server;
let base = '';

beforeAll(async () => {
    const express = (await import('express')).default;
    const router = (await import('./bridge.routes')).default;
    const app = express();
    app.use(express.json());
    app.use('/bridge', router);
    await new Promise<void>((r) => { servidor = app.listen(0, '127.0.0.1', () => r()); });
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterAll(() => { servidor?.close(); process.env = entorno; });
beforeEach(() => { estado.device = { id: 'dev-1' }; estado.rosterActivo = true; estado.escrituras = []; });

const enviar = (cuerpo: object, llave: string | null = LLAVE) => fetch(`${base}/bridge/device-users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(llave ? { 'X-Bridge-Api-Key': llave } : {}) },
    body: JSON.stringify(cuerpo),
});
const usuarios = [{ pin: 4, name: 'Ana', has_password: false, has_fingerprint: true, has_face: null, privilege: 0 }];
const cuerpo = { school_id: ESCUELA, device_serial: 'ABC123', users: usuarios };

describe('POST /bridge/device-users', () => {
    it('interruptor APAGADO: 403 ROSTER_DISABLED y no escribe nada', async () => {
        estado.rosterActivo = false;
        const r = await enviar(cuerpo);
        expect(r.status).toBe(403);
        expect((await r.json()).code).toBe('ROSTER_DISABLED');
        expect(estado.escrituras).toEqual([]);
    });

    it('interruptor ENCENDIDO: 200 y escribe la lista', async () => {
        const r = await enviar(cuerpo);
        expect(r.status).toBe(200);
        expect(estado.escrituras).toContain('access_device_users');
    });

    it('sin llave del bridge: 401 y no consulta nada', async () => {
        const r = await enviar(cuerpo, null);
        expect(r.status).toBe(401);
        expect(estado.escrituras).toEqual([]);
    });

    it('lector que no es de la escuela: 403 DEVICE_NOT_IN_SCHOOL (antes que el interruptor)', async () => {
        estado.device = null;
        const r = await enviar(cuerpo);
        expect(r.status).toBe(403);
        expect((await r.json()).code).toBe('DEVICE_NOT_IN_SCHOOL');
    });
});
