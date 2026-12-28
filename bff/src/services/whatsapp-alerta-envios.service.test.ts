/** (2026-11-27) Alerta de envíos rechazados por Meta por un problema de la cuenta (#131042 y similares). */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ correos: [] as any[], t: {} as Record<string, any[]> }));

vi.mock('../config/supabase', () => {
    function builder(tabla: string) {
        let filas = [...(h.t[tabla] ?? [])];
        const api: any = {
            select: () => api,
            eq: (c: string, v: any) => { filas = filas.filter((f) => f[c] === v); return api; },
            maybeSingle: () => Promise.resolve({ data: filas[0] ?? null, error: null }),
        };
        return api;
    }
    return { supabase: { from: (t: string) => builder(t) } };
});
vi.mock('./avisos-correo.service', () => ({
    correosDeSoporte: () => ['soporte@sportmaps.co'],
    fechaColombia: () => '2026-11-27',
    enviarConReserva: vi.fn(async (p: any) => {
        if (h.correos.some((c) => c.clave === p.clave)) return 'duplicado';
        h.correos.push(p);
        return 'enviado';
    }),
}));

const { alertarEnvioFallidoDeCuenta, esFalloDeCuenta, _olvidarAlertas } = await import('./whatsapp-alerta-envios.service');

beforeEach(() => {
    _olvidarAlertas();
    h.correos = [];
    h.t = { school_whatsapp_integrations: [{ id: 'int-1', school_id: 'school-1', phone_number_id: 'pn-1' }], schools: [{ id: 'school-1', name: 'Dynasty' }] };
});

describe('alerta de envíos fallidos por la cuenta', () => {
    it('#131042 (medio de pago de la WABA) → un correo a soporte; el segundo del mismo día no', async () => {
        expect(await alertarEnvioFallidoDeCuenta({ phoneNumberId: 'pn-1', codigo: 131042, detalle: 'Business eligibility payment issue' })).toBe('enviado');
        expect(await alertarEnvioFallidoDeCuenta({ phoneNumberId: 'pn-1', codigo: 131042, detalle: 'otra vez' })).toBe('duplicado');
        expect(h.correos).toHaveLength(1);
        expect(h.correos[0]).toMatchObject({ tipo: 'wa_envio_fallido_cuenta', schoolId: 'school-1', destinos: ['soporte@sportmaps.co'] });
        expect(h.correos[0].respaldo.subject).toContain('#131042');
        expect(h.correos[0].respaldo.subject).toContain('Dynasty');
    });

    it('un fallo de UN contacto (#131026, #131047 ventana) no alerta', async () => {
        expect(esFalloDeCuenta(131026)).toBe(false);
        expect(esFalloDeCuenta(131047)).toBe(false);
        expect(await alertarEnvioFallidoDeCuenta({ phoneNumberId: 'pn-1', codigo: 131047 })).toBe('no_aplica');
        expect(h.correos).toHaveLength(0);
    });

    it('número que no es de ninguna escuela: no aplica', async () => {
        expect(await alertarEnvioFallidoDeCuenta({ phoneNumberId: 'pn-x', codigo: 131042 })).toBe('no_aplica');
    });
});

describe('(M-6) dedup en memoria antes de leer', () => {
    it('200 estados fallidos del mismo número, código y día: UNA lectura de la integración y UNA reserva', async () => {
        const { supabase } = await import('../config/supabase');
        const from = vi.spyOn(supabase, 'from');
        const reservas = (await import('./avisos-correo.service')).enviarConReserva as any;
        reservas.mockClear();
        for (let i = 0; i < 200; i++) await alertarEnvioFallidoDeCuenta({ phoneNumberId: 'pn-1', codigo: 131042, detalle: `#${i}` });
        expect(from.mock.calls.filter((c) => c[0] === 'school_whatsapp_integrations')).toHaveLength(1);
        expect(reservas).toHaveBeenCalledTimes(1);
        from.mockRestore();
    });
});
