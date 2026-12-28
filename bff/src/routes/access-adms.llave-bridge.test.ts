/**
 * INF-16 — la llave del bridge (X-Bridge-Api-Key) como alternativa al filtro de IP en /iclock/*.
 *
 * Contexto: el 2026-12-02 la IP pública de Dreamers cambió, el filtro global de IP respondió 403 con
 * cuerpo vacío a todo /iclock/* y se perdieron 9 días de marcaciones sin que nada avisara.
 * Dos niveles de prueba: la decisión pura y el filtro real montado en un Express (sin supertest).
 */

import type { AddressInfo } from 'net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const LLAVE = 'k'.repeat(64);

const estado = vi.hoisted(() => ({ device: null as any }));

vi.mock('../config/supabase', () => {
    function cadena(tabla: string) {
        const api: any = new Proxy({}, {
            get: (_t, prop) => {
                if (prop === 'then') return (ok: any, ko: any) => Promise.resolve({ data: null, error: null }).then(ok, ko);
                if (prop === 'maybeSingle' || prop === 'single') {
                    return () => Promise.resolve({ data: tabla === 'turnstile_devices' ? estado.device : null, error: null });
                }
                return () => api;
            },
        });
        return api;
    }
    return {
        supabase: {
            from: (t: string) => cadena(t),
            rpc: () => Promise.resolve({ data: null, error: null }),
        },
    };
});
vi.mock('./attendance', () => ({ checkInPresenceFromEvent: vi.fn() }));

const entorno = { ...process.env };
process.env.BRIDGE_API_KEY = LLAVE;
process.env.ACCESS_DEVICE_IP_ALLOWLIST = '9.9.9.9'; // la IP del cliente de prueba (127.0.0.1) NO está
const { default: router, decidirAccesoIclock } = await import('./access-adms');
const { default: express } = await import('express');

const fila = (extra: Record<string, unknown> = {}) => ({
    id: 'dev-1', school_id: 'esc-1', direction: 'entry', ip_address: null, ip_check_mode: 'off', has_local_bridge: true, ...extra,
});

describe('decidirAccesoIclock (decisión pura)', () => {
    const base = { ip: '1.2.3.4', llaveValida: false, ipAllowlistGlobal: [] as string[] };
    const dev = (extra: any = {}) => ({ ipAddress: null, ipCheckMode: 'off' as const, hasLocalBridge: true, ...extra });

    it('llave válida + lector con bridge local → permite aunque la IP no esté en NINGUNA lista', () => {
        expect(decidirAccesoIclock({ ...base, llaveValida: true, device: dev({ ipCheckMode: 'enforce', ipAddress: '5.5.5.5' }), ipAllowlistGlobal: ['9.9.9.9'] }))
            .toEqual({ permitir: true, via: 'llave_bridge' });
    });

    it('llave válida pero el lector NO declara bridge local → la llave no sirve, manda la IP', () => {
        const r = decidirAccesoIclock({ ...base, llaveValida: true, device: dev({ hasLocalBridge: false }), ipAllowlistGlobal: ['9.9.9.9'] });
        expect(r).toMatchObject({ permitir: false, via: 'ip_global' });
    });

    it('llave válida sin lector conocido → la llave no sirve', () => {
        expect(decidirAccesoIclock({ ...base, llaveValida: true, device: null, ipAllowlistGlobal: ['9.9.9.9'] }))
            .toMatchObject({ permitir: false, via: 'ip_global' });
    });

    it('sin llave se comporta exactamente como antes: enforce, warn, global y sin filtro', () => {
        expect(decidirAccesoIclock({ ...base, device: dev({ ipCheckMode: 'enforce', ipAddress: '1.2.3.4' }) })).toEqual({ permitir: true, via: 'ip_dispositivo' });
        expect(decidirAccesoIclock({ ...base, device: dev({ ipCheckMode: 'enforce', ipAddress: '5.5.5.5' }) })).toMatchObject({ permitir: false, via: 'ip_dispositivo' });
        expect(decidirAccesoIclock({ ...base, device: dev({ ipCheckMode: 'warn', ipAddress: '5.5.5.5' }) })).toMatchObject({ permitir: true, via: 'ip_dispositivo_aviso' });
        expect(decidirAccesoIclock({ ...base, device: dev(), ipAllowlistGlobal: ['1.2.3.4'] })).toEqual({ permitir: true, via: 'ip_global' });
        expect(decidirAccesoIclock({ ...base, device: dev(), ipAllowlistGlobal: ['9.9.9.9'] })).toMatchObject({ permitir: false, via: 'ip_global' });
        expect(decidirAccesoIclock({ ...base, device: dev() })).toEqual({ permitir: true, via: 'sin_filtro' });
    });

    it('modo enforce SIN ip_address configurada cae al filtro global (igual que antes)', () => {
        expect(decidirAccesoIclock({ ...base, device: dev({ ipCheckMode: 'enforce', ipAddress: null }), ipAllowlistGlobal: ['9.9.9.9'] }))
            .toMatchObject({ permitir: false, via: 'ip_global' });
    });
});

describe('filtro de /iclock montado en Express', () => {
    let servidor: import('http').Server;
    let base: string;
    let n = 0;

    beforeAll(async () => {
        const app = express();
        app.use(router);
        await new Promise<void>(ok => { servidor = app.listen(0, '127.0.0.1', ok); });
        base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    });
    afterAll(() => { servidor?.close(); Object.assign(process.env, entorno); });
    beforeEach(() => { estado.device = fila(); });

    // Serial distinto por caso: getDeviceBySerial cachea 5 min por serial.
    const pedir = (headers: Record<string, string> = {}, extra: Record<string, unknown> = {}, metodo: 'GET' | 'POST' = 'GET') => {
        estado.device = fila(extra);
        const sn = `SN-${++n}`;
        const url = metodo === 'GET' ? `${base}/iclock/cdata?SN=${sn}` : `${base}/iclock/cdata?SN=${sn}&table=ATTLOG`;
        return fetch(url, { method: metodo, headers: metodo === 'POST' ? { 'Content-Type': 'text/plain', ...headers } : headers, body: metodo === 'POST' ? ' ' : undefined });
    };

    it('sin llave y con la IP fuera del filtro global → 403 con cuerpo vacío (el incidente)', async () => {
        const r = await pedir();
        expect(r.status).toBe(403);
        expect(await r.text()).toBe('');
    });

    it('con la llave correcta → pasa el filtro aunque la IP siga fuera de la lista (GET y POST)', async () => {
        const get = await pedir({ 'X-Bridge-Api-Key': LLAVE });
        expect(get.status).toBe(200);
        expect(await get.text()).toContain('GET OPTION FROM');
        const post = await pedir({ 'X-Bridge-Api-Key': LLAVE }, {}, 'POST');
        expect(post.status).toBe(200);
    });

    it('con una llave equivocada (misma o distinta longitud) → 403', async () => {
        expect((await pedir({ 'X-Bridge-Api-Key': 'x'.repeat(64) })).status).toBe(403);
        expect((await pedir({ 'X-Bridge-Api-Key': 'corta' })).status).toBe(403);
    });

    it('llave correcta pero el lector no declara bridge local → 403', async () => {
        expect((await pedir({ 'X-Bridge-Api-Key': LLAVE }, { has_local_bridge: false })).status).toBe(403);
    });

    it('con la llave correcta ignora también un enforce con IP vieja (el caso Dreamers tras otro cambio de IP)', async () => {
        const r = await pedir({ 'X-Bridge-Api-Key': LLAVE }, { ip_check_mode: 'enforce', ip_address: '186.113.249.202' });
        expect(r.status).toBe(200);
    });

    it('sin llave, enforce con IP vieja sigue dando 403', async () => {
        expect((await pedir({}, { ip_check_mode: 'enforce', ip_address: '186.113.249.202' })).status).toBe(403);
    });
});

describe('apiKeyMatches (fail-closed)', () => {
    it('sin BRIDGE_API_KEY en el entorno no acepta nada, ni siquiera la cadena vacía', async () => {
        const { apiKeyMatches } = await import('../utils/bridgeApiKey');
        const guardada = process.env.BRIDGE_API_KEY;
        delete process.env.BRIDGE_API_KEY;
        expect(apiKeyMatches(LLAVE)).toBe(false);
        expect(apiKeyMatches('')).toBe(false);
        expect(apiKeyMatches(undefined)).toBe(false);
        process.env.BRIDGE_API_KEY = guardada;
        expect(apiKeyMatches(LLAVE)).toBe(true);
        expect(apiKeyMatches(undefined)).toBe(false);
    });
});
