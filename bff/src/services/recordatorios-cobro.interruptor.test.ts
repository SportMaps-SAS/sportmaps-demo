/**
 * R13 / B-1 (2026-11-27): contrato de `runRecordatoriosCobro` con el interruptor del asistente.
 *
 * El interruptor (`whatsapp_settings.ai_enabled`) calla SOLO WhatsApp. Con el asistente apagado (o sin fila de
 * ajustes, o sin integración) el WhatsApp no aplica y la familia recibe la cadencia por CORREO si la escuela tiene
 * ese canal, con la lógica de siempre. Nunca un WhatsApp, y nunca una reserva en `collection_notices` que no termine
 * en un envío.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
    responder: (_c: any): any => undefined,
    enviar: vi.fn(),
    correo: vi.fn(),
}));

vi.mock('../config/supabase', async () => {
    const { crearSupabaseFalso } = await import('./mapi-agente/supabase-falso.test-helper');
    const falso = crearSupabaseFalso((c) => h.responder(c));
    (globalThis as any).__consultasRecordatorios = falso.consultas;
    return { supabase: falso.supabase };
});
vi.mock('./whatsapp-plantillas.service', async (orig) => {
    const real: any = await orig();
    return { ...real, enviarCobroPorPlantilla: h.enviar, plantillaAprobada: vi.fn(async () => ({ aprobada: true })) };
});
vi.mock('./estado-de-cuenta.service', async (orig) => {
    const real: any = await orig();
    return {
        ...real,
        escuelasConEstadoPendiente: vi.fn(async () => new Set<string>()),
        contactosConEstadoDeCuentaHoy: vi.fn(async () => new Set<string>()),
    };
});
vi.mock('./cobro-enlace-publico.service', () => ({ emitirTokenCobro: vi.fn(async () => 'tok') }));
vi.mock('./duplicatePayerGuard.service', () => ({ findDuplicatePaymentIds: vi.fn(async () => new Set()) }));
vi.mock('../utils/emailClient', () => ({ emailClient: { send: h.correo } }));
vi.mock('../utils/emailTemplates', () => ({
    BrandedEmailTemplates: { recordatorioCobro: vi.fn(async (p: any) => ({ subject: `s:${p.concepto}`, html: 'h' })) },
}));

import { runRecordatoriosCobro } from './recordatorios-cobro.service';

const ESCUELA = '11111111-1111-1111-1111-111111111111';
// Martes 24 de noviembre de 2026, 8:00 de Bogotá: hora de la cadencia.
const AHORA = new Date('2026-11-24T13:00:00Z');
const consultas = () => (globalThis as any).__consultasRecordatorios as any[];
const inserts = (tabla: string) => consultas().filter((c) => c.tabla === tabla && c.op === 'insert');

let esc: { integracion: boolean; ajustes: { ai_enabled: boolean } | null; correo: boolean; whatsapp: boolean };

function responder(c: any) {
    switch (c.tabla) {
        case 'school_settings':
            if (String(c.columnas).startsWith('school_id')) {
                return { data: [{
                    school_id: ESCUELA, whatsapp_collection_reminders_enabled: esc.whatsapp,
                    email_collection_reminders_enabled: esc.correo, collection_pre_due_enabled: true, overdue_notices_enabled: true,
                }] };
            }
            return { data: [{ billing_cycle_type: 'fixed_calendar', payment_cutoff_day: 5, collection_policy_notice: null }] };
        case 'schools': return { data: [{ name: 'Dynasty' }] };
        case 'school_whatsapp_integrations':
            return { data: esc.integracion ? [{ id: 'integ', waba_id: 'w', access_token_encrypted: 'x' }] : [] };
        case 'whatsapp_settings': return { data: esc.ajustes ? [esc.ajustes] : [] };
        case 'whatsapp_optins': return { data: [{ contact_wa_id: '573001110001' }] };
        case 'payments':
            if (c.op !== 'select') return { data: null };
            if (String(c.columnas).includes('charge_batch_id')) return { data: [] };
            return { data: [{
                id: 'pa1', school_id: ESCUELA, parent_id: 'perfil-a', user_id: null, child_id: 'hijo-a1', unregistered_athlete_id: null,
                concept: 'Mensualidad noviembre', amount: 150000, amount_paid: 0, early_payment_discount_applied: 0, late_fee_amount: 0,
                status: 'overdue', due_date: '2026-11-19', payment_type: 'subscription', payment_category: 'mensualidad',
                period_year: 2026, period_month: 11, charge_notice_sent_at: '2026-11-01T13:00:00Z', overdue_notice_sent_at: null,
                requires_review: false,
            }] };
        case 'profiles': return { data: [{ id: 'perfil-a', full_name: 'Carolina Pérez', email: 'carolina@ejemplo.co', phone: '3001110001' }] };
        case 'children': return { data: [{ id: 'hijo-a1', is_active: true, full_name: 'Samuel Rodríguez' }] };
        case 'collection_notices':
            if (c.op === 'insert') return { data: [{ id: 'n' }] };
            return { data: [] };
        default: return { data: [] };
    }
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AHORA);
    consultas().length = 0;
    h.enviar.mockReset().mockImplementation(async () => ({ enviado: true, waMessageId: 'wamid', plantilla: 'tpl' }));
    h.correo.mockReset().mockImplementation(async () => ({ success: true }));
    h.responder = responder;
    delete process.env.DISABLE_RECORDATORIOS_COBRO_WHATSAPP;
    esc = { integracion: true, ajustes: { ai_enabled: true }, correo: false, whatsapp: true };
});
afterEach(() => { vi.useRealTimers(); });

describe('runRecordatoriosCobro con el interruptor del asistente (R13 / B-1)', () => {
    it('control: asistente encendido y opt-in → sale por WhatsApp', async () => {
        await runRecordatoriosCobro(AHORA);
        expect(h.enviar).toHaveBeenCalledTimes(1);
        expect(h.correo).not.toHaveBeenCalled();
    });

    it('ai_enabled=false y la escuela sin correo: ni WhatsApp, ni correo, ni reserva en collection_notices', async () => {
        esc.ajustes = { ai_enabled: false };
        const r: any = await runRecordatoriosCobro(AHORA);
        expect(h.enviar).not.toHaveBeenCalled();
        expect(h.correo).not.toHaveBeenCalled();
        expect(inserts('collection_notices')).toHaveLength(0);
        expect(r[ESCUELA]).toMatchObject({ contactos: 0, enviados: 0 });
        // El interruptor se lee una vez por escuela (M-13), no por familia.
        expect(consultas().filter((c) => c.tabla === 'whatsapp_settings')).toHaveLength(1);
    });

    it('ai_enabled=false y la escuela CON correo: la familia con opt-in recibe la cadencia por correo, nunca por WhatsApp', async () => {
        esc.ajustes = { ai_enabled: false };
        esc.correo = true;
        await runRecordatoriosCobro(AHORA);
        expect(h.enviar).not.toHaveBeenCalled();
        expect(h.correo).toHaveBeenCalledTimes(1);
        expect(h.correo.mock.calls[0][0]).toMatchObject({ to: 'carolina@ejemplo.co' });
        expect(inserts('collection_notices')[0].datos).toMatchObject({ channel: 'email', family_key: 'carolina@ejemplo.co' });
    });

    it('sin fila de ajustes (asistente nunca configurado) y con correo: sale el correo', async () => {
        esc.ajustes = null;
        esc.correo = true;
        await runRecordatoriosCobro(AHORA);
        expect(h.enviar).not.toHaveBeenCalled();
        expect(h.correo).toHaveBeenCalledTimes(1);
    });

    it('escuela SIN integración con los avisos de cobro prendidos (WhatsApp y correo): el correo sale', async () => {
        esc.integracion = false;
        esc.correo = true;
        await runRecordatoriosCobro(AHORA);
        expect(h.enviar).not.toHaveBeenCalled();
        expect(h.correo).toHaveBeenCalledTimes(1);
        // Sin integración no hay interruptor que leer.
        expect(consultas().filter((c) => c.tabla === 'whatsapp_settings')).toHaveLength(0);
    });
});
