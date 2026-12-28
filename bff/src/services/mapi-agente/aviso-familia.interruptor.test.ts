/**
 * (2026-11-27) Interruptor único: el aviso de excusas de Mapi no sale por WhatsApp con el asistente apagado
 * (fuga F5: `sendTextMessage` directo, sin mirar `ai_enabled`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    t: {} as Record<string, any[]>,
    enviados: [] as string[],
    notificaciones: [] as any[],
}));

vi.mock('../../config/supabase', () => {
    function builder(tabla: string) {
        let filas = [...(h.t[tabla] ?? [])];
        const api: any = {
            select: () => api,
            eq: (c: string, v: any) => { filas = filas.filter((f) => f[c] === v); return api; },
            order: () => api,
            limit: () => api,
            maybeSingle: () => Promise.resolve({ data: filas[0] ?? null, error: null }),
            insert: (v: any) => { if (tabla === 'notifications') h.notificaciones.push(v); return Promise.resolve({ data: null, error: null }); },
            then: (ok: any, ko: any) => Promise.resolve({ data: filas, error: null }).then(ok, ko),
        };
        return api;
    }
    return { supabase: { from: (t: string) => builder(t) } };
});
vi.mock('../whatsapp.service', () => ({
    sendTextMessage: vi.fn(async (_i: any, _to: string, texto: string) => { h.enviados.push(texto); return { ok: true }; }),
}));
vi.mock('../../utils/emailClient', () => ({ emailClient: { send: vi.fn(async () => ({ success: true })) } }));
vi.mock('../../utils/emailLayout', () => ({ buildBrandedEmail: vi.fn() }));
vi.mock('../../utils/schoolBrandingResolver', () => ({ resolveSchoolBranding: vi.fn(), escapeHtml: (s: string) => s }));

const { enviarWhatsApp, avisarFamiliaExcusa } = await import('./aviso-familia');
const { emailClient } = await import('../../utils/emailClient');

const ESC = 'school-1';
beforeEach(() => {
    h.enviados = [];
    h.notificaciones = [];
    (emailClient.send as any).mockClear();
    h.t = {
        school_whatsapp_integrations: [{ id: 'int-1', school_id: ESC, waba_id: 'w', phone_number_id: 'p', access_token_encrypted: 'x', status: 'active' }],
        whatsapp_conversations: [{ integration_id: 'int-1', contact_wa_id: '573001112233', last_inbound_at: new Date().toISOString() }],
        whatsapp_settings: [{ integration_id: 'int-1', ai_enabled: true }],
    };
});

describe('aviso de excusa por WhatsApp — interruptor único', () => {
    it('asistente encendido y ventana abierta: sale', async () => {
        expect(await enviarWhatsApp(ESC, '3001112233', 'hola')).toBe('enviado');
        expect(h.enviados).toHaveLength(1);
    });

    it('asistente APAGADO: no sale nada por WhatsApp', async () => {
        h.t.whatsapp_settings[0].ai_enabled = false;
        expect(await enviarWhatsApp(ESC, '3001112233', 'hola')).toBe('asistente_apagado');
        expect(h.enviados).toHaveLength(0);
    });

    it('sin fila de ajustes = apagado', async () => {
        h.t.whatsapp_settings = [];
        expect(await enviarWhatsApp(ESC, '3001112233', 'hola')).toBe('asistente_apagado');
        expect(h.enviados).toHaveLength(0);
    });
});

describe('avisarFamiliaExcusa con el asistente APAGADO: calla WhatsApp, no la app ni el correo', () => {
    const DEP = { clave: 'child:h1', tipo: 'child', id: 'h1', nombre: 'Sofía Ruiz', equipos: [], parentId: 'padre-1' } as any;
    const conFamilia = () => {
        h.t.profiles = [{ id: 'padre-1', full_name: 'Carolina Ruiz', email: 'c@ejemplo.co', phone: '3001112233' }];
        h.t.schools = [{ id: ESC, name: 'Club Ejemplo' }];
    };

    it('ai_enabled=false → {whatsapp: asistente_apagado, correo: enviado, app: enviado}', async () => {
        conFamilia();
        h.t.whatsapp_settings[0].ai_enabled = false;
        const r = await avisarFamiliaExcusa({ schoolId: ESC, deportista: DEP, desde: '2026-11-28', hasta: '2026-11-30', motivo: 'viaje' });
        expect(r).toEqual({ whatsapp: 'asistente_apagado', correo: 'enviado', app: 'enviado' });
        expect(h.enviados).toHaveLength(0);
        expect(emailClient.send).toHaveBeenCalledTimes(1);
        expect((emailClient.send as any).mock.calls[0][0]).toMatchObject({ to: 'c@ejemplo.co' });
        expect(h.notificaciones).toHaveLength(1);
        expect(h.notificaciones[0]).toMatchObject({ user_id: 'padre-1', school_id: ESC });
    });

    it('control: encendido → también sale por WhatsApp', async () => {
        conFamilia();
        const r = await avisarFamiliaExcusa({ schoolId: ESC, deportista: DEP, desde: '2026-11-28', hasta: '2026-11-30', motivo: 'viaje' });
        expect(r).toEqual({ whatsapp: 'enviado', correo: 'enviado', app: 'enviado' });
        expect(h.enviados).toHaveLength(1);
    });
});
