import { beforeEach, describe, expect, it, vi } from 'vitest';

const bloqueada = vi.fn();
vi.mock('../middlewares/moraSaas', () => ({ escuelaBloqueadaPorMora: (...a: any[]) => bloqueada(...a) }));
vi.mock('../config/supabase', () => ({ supabase: {} }));

import { sendRawPayload, type WhatsAppIntegration } from './whatsapp.service';

// Sin token: si el mensaje pasa el control de mora, falla después con integration_without_token
// (sin red). Así se distingue «lo cortó la mora» de «siguió su camino».
const integ = { id: 'i', school_id: 'esc-1', phone_number_id: 'p', waba_id: null, display_phone_number: null,
    access_token_encrypted: null, verify_token: null, status: 'active' } as WhatsAppIntegration;

beforeEach(() => bloqueada.mockReset());

describe('WhatsApp con la escuela bloqueada por mora', () => {
    it('una plantilla (la escuela inicia) NO sale', async () => {
        bloqueada.mockResolvedValue(true);
        const r = await sendRawPayload(integ, { type: 'template', to: '57300', template: { name: 'x' } });
        expect(r).toEqual({ ok: false, error: 'escuela_bloqueada_por_mora' });
        expect(bloqueada).toHaveBeenCalledWith('esc-1');
    });
    it('texto libre (responde a quien escribió) NO se corta', async () => {
        bloqueada.mockResolvedValue(true);
        const r = await sendRawPayload(integ, { type: 'text', to: '57300', text: { body: 'hola' } });
        expect(r.error).toBe('integration_without_token');
        expect(bloqueada).not.toHaveBeenCalled();
    });
    it('escuela al día: la plantilla sigue su camino', async () => {
        bloqueada.mockResolvedValue(false);
        const r = await sendRawPayload(integ, { type: 'template', to: '57300', template: { name: 'x' } });
        expect(r.error).toBe('integration_without_token');
    });
});
