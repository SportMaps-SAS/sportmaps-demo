/** Allowlist de credentials.base_url (auditoría D) y clasificación de TypeError (J/K). */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { validarBaseUrlFactus, isRetryablePacError, pacJsonFetch, PacTransportError } from './types';
import { factusV2Adapter } from './factus-v2.adapter';

afterEach(() => { vi.unstubAllGlobals(); delete process.env.FACTUS_ALLOWED_HOSTS; });

describe('validarBaseUrlFactus', () => {
    it('acepta los hosts de Factus y normaliza la barra final', () => {
        expect(validarBaseUrlFactus('https://api.factus.com.co/')).toBe('https://api.factus.com.co');
        expect(validarBaseUrlFactus('https://api-sandbox.factus.com.co')).toBe('https://api-sandbox.factus.com.co');
    });
    it('rechaza hosts ajenos, http, credenciales embebidas y basura con error claro', () => {
        for (const malo of ['https://evil.example.com', 'http://api.factus.com.co', 'https://api.factus.com.co.evil.io',
            'https://user:pw@api.factus.com.co', 'https://api.factus.com.co:8443', 'http://169.254.169.254', 'no es url', '']) {
            expect(() => validarBaseUrlFactus(malo), malo).toThrow(/Factus: credentials\.base_url/);
        }
    });
    it('FACTUS_ALLOWED_HOSTS agrega hosts por entorno', () => {
        process.env.FACTUS_ALLOWED_HOSTS = 'factus.interno.local';
        expect(validarBaseUrlFactus('https://factus.interno.local')).toBe('https://factus.interno.local');
    });
});

describe('el adaptador no manda credenciales a un host no autorizado', () => {
    it('V2 emit con base_url ajena falla ANTES de hacer fetch', async () => {
        const f = vi.fn();
        vi.stubGlobal('fetch', f);
        const cfg: any = { provider: 'factus_v2', sandbox: true, credentials: { base_url: 'https://evil.example.com', client_id: 'a', client_secret: 'b', username: 'c', password: 'd' }, config: { numbering_range_id: 1 } };
        await expect(factusV2Adapter.fetchByReference!('SM-1', cfg)).rejects.toThrow(/base_url no permitida/);
        expect(f).not.toHaveBeenCalled();
    });
});

describe('isRetryablePacError: TypeError', () => {
    it('el de fetch sí es transporte', () => {
        expect(isRetryablePacError(new TypeError('fetch failed'))).toBe(true);
    });
    it('un TypeError de programación NO es transporte', () => {
        expect(isRetryablePacError(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(false);
    });
});

describe('pacJsonFetch: redirecciones', () => {
    it('no sigue un 3xx: error de transporte reintentable y fetch con redirect manual', async () => {
        const f = vi.fn(async () => new Response('', { status: 302, headers: { location: 'https://evil.example.com' } }));
        vi.stubGlobal('fetch', f);
        const err = await pacJsonFetch('Factus', 'https://api.factus.com.co/x', { method: 'GET' }, 1000).catch((e) => e);
        expect(err).toBeInstanceOf(PacTransportError);
        expect(String(err.message)).toMatch(/redirección/);
        expect((f.mock.calls[0] as any)[1].redirect).toBe('manual');
    });
});
