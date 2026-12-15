import { describe, it, expect, vi } from 'vitest';
vi.mock('../config/supabase', () => ({ supabase: {} }));
vi.mock('../services/avisos-correo.service', () => ({
    correosDeSoporte: () => ['contacto@sportmaps.co'],
    enviarConReserva: vi.fn(),
    escaparHtml: (s: string) => s,
    fechaColombia: () => '2026-12-09',
}));
import { clasificarErrorProveedor, agruparErrores, resumirPorEscuela, runCentinelaNegocio, centinelaNegocioActivo, evaluarUsoEscuelas, esLunesColombia, evaluarFallosWhatsapp, causaFalloWhatsapp } from './centinela-negocio.job';

const AHORA = Date.parse('2026-12-09T13:00:00Z');
const hace = (d: number) => new Date(AHORA - d * 86400_000).toISOString();
const vacio = async () => [] as any[];
const base = {
    asistencia90d: vacio,
    sinLectura: vacio,
    mensajesSalientes: vacio,
    erroresDeProveedor: vacio, solicitudesUnion: vacio, porClasificar: vacio, pagosPorValidar: vacio,
    nombresDeEscuelas: async () => new Map([['s1', 'Monster']]),
};

describe('centinela de negocio', () => {
    it('clasifica errores de proveedor', () => {
        expect(clasificarErrorProveedor('Your credit balance is too low')).toBe('Anthropic sin crédito');
        expect(clasificarErrorProveedor('Gemini 503')).toMatch(/503/);
        expect(clasificarErrorProveedor('otra cosa')).toBeNull();
        expect(agruparErrores(['credit balance', 'credit balance', null]).get('Anthropic sin crédito')).toBe(2);
    });
    it('resume por escuela con el más viejo', () => {
        const r = resumirPorEscuela([{ school_id: 's1', created_at: hace(5) }, { school_id: 's1', created_at: hace(2) }], new Map([['s1', 'Monster']]), AHORA);
        expect(r).toEqual(['Monster: 2 (la más vieja, 5 días)']);
    });
    it('sin hallazgos no envía', async () => {
        const enviar = vi.fn();
        const r = await runCentinelaNegocio({ ahora: AHORA, deps: { ...base, enviar } });
        expect(r).toEqual({ hallazgos: 0, resultado: 'nada' });
        expect(enviar).not.toHaveBeenCalled();
    });
    it('con hallazgos envía UN correo con clave del día', async () => {
        const enviar = vi.fn().mockResolvedValue('enviado');
        const r = await runCentinelaNegocio({ ahora: AHORA, deps: { ...base, enviar,
            erroresDeProveedor: async () => ['credit balance'],
            solicitudesUnion: async () => [{ school_id: 's1', created_at: hace(30) }] } });
        expect(r).toEqual({ hallazgos: 2, resultado: 'enviado' });
        expect(enviar).toHaveBeenCalledTimes(1);
        expect(enviar.mock.calls[0][0].clave).toBe('centinela-negocio:2026-12-09');
        expect(enviar.mock.calls[0][0].html).toContain('Monster');
    });
    it('solo activo en producción', () => {
        expect(centinelaNegocioActivo({ NODE_ENV: 'production' } as any)).toBe(true);
        expect(centinelaNegocioActivo({ NODE_ENV: 'development' } as any)).toBe(false);
        expect(centinelaNegocioActivo({ NODE_ENV: 'production', DISABLE_CENTINELA_NEGOCIO: 'true' } as any)).toBe(false);
    });
    it('detecta caída y parada de asistencia', () => {
        const mk = (id: string, dias: number, n: number) => Array.from({ length: n }, () => ({ school_id: id, created_at: hace(dias) }));
        const filas = [...mk('cae', 10, 40), ...mk('cae', 45, 200), ...mk('para', 50, 150), ...mk('sana', 5, 200), ...mk('sana', 40, 200), ...mk('chica', 50, 10)];
        const r = evaluarUsoEscuelas(filas, AHORA);
        expect(r.map((x) => x.schoolId).sort()).toEqual(['cae', 'para']);
        expect(r.find((x) => x.schoolId === 'para')!.motivo).toMatch(/sin asistencia hace 50/);
    });
    it('solo los lunes (hora Colombia) mira el uso', () => {
        expect(esLunesColombia(Date.parse('2026-12-07T15:00:00Z'))).toBe(true);
        expect(esLunesColombia(AHORA)).toBe(false);
    });
    it('las escuelas demo (fuera del mapa de reales) no generan hallazgos', async () => {
        const enviar = vi.fn();
        const r = await runCentinelaNegocio({ ahora: AHORA, deps: { ...base, enviar,
            nombresDeEscuelas: async () => new Map(),
            pagosPorValidar: async () => [{ school_id: 'demo', created_at: hace(160) }] } });
        expect(r).toEqual({ hallazgos: 0, resultado: 'nada' });
        expect(enviar).not.toHaveBeenCalled();
    });
    it('avisa los comprobantes sin lectura automática', async () => {
        const enviar = vi.fn().mockResolvedValue('enviado');
        const r = await runCentinelaNegocio({ ahora: AHORA, deps: { ...base, enviar,
            sinLectura: async () => [{ school_id: 's1', created_at: hace(1) }] } });
        expect(r.hallazgos).toBe(1);
        expect(enviar.mock.calls[0][0].html).toContain('sin lectura automática');
    });
    it('avisa si Meta rechaza muchos mensajes salientes (pago #131042)', async () => {
        const nombres = new Map([['s1', 'Monster']]);
        const mk = (n: number, status: string, err: string | null) => Array.from({ length: n }, () => ({ school_id: 's1', status, error_detail: err }));
        const filas = [...mk(6, 'failed', '(#131042) Business eligibility payment issue'), ...mk(20, 'sent', null)];
        const r = evaluarFallosWhatsapp(filas, nombres);
        expect(r).toHaveLength(1);
        expect(r[0]).toMatch(/Monster: 6 de 26/);
        expect(r[0]).toMatch(/problema de pago/);
        // pocos fallos o proporción baja: no avisa
        expect(evaluarFallosWhatsapp([...mk(3, 'failed', '(#131042)'), ...mk(5, 'sent', null)], nombres)).toEqual([]);
        expect(evaluarFallosWhatsapp([...mk(5, 'failed', '(#131042)'), ...mk(200, 'sent', null)], nombres)).toEqual([]);
        // escuela no real (fuera de nombres): ignorada
        expect(evaluarFallosWhatsapp(mk(10, 'failed', '(#131042)').map((x) => ({ ...x, school_id: 'demo' })), nombres)).toEqual([]);
        expect(causaFalloWhatsapp('(#131047) Re-engagement')).toMatch(/24 h/);
    });
    it('el correo del centinela incluye el hallazgo de WhatsApp', async () => {
        const enviar = vi.fn().mockResolvedValue('enviado');
        const salientes = [...Array.from({ length: 6 }, () => ({ school_id: 's1', status: 'failed', error_detail: '(#131042) x' })), ...Array.from({ length: 10 }, () => ({ school_id: 's1', status: 'sent', error_detail: null }))];
        const r = await runCentinelaNegocio({ ahora: AHORA, deps: { ...base, enviar, mensajesSalientes: async () => salientes } });
        expect(r.hallazgos).toBe(1);
        expect(enviar.mock.calls[0][0].html).toContain('rechazados por Meta');
    });
});
