/**
 * (2026-11-27, base v3) resolve_glosa ACEPTADA puede dejar el cobro `partial` (abono) sin lanzar: el correo se arma
 * con el estado RELEÍDO del cobro y nunca dice «aprobado» de un abono.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
    glosa: null as any,
    enviar: vi.fn(async () => ({ success: true })),
    aceptada: vi.fn(async (_p: any) => ({ subject: 's-aceptada', html: 'h' })),
    ratificada: vi.fn(async (_p: any) => ({ subject: 's-ratificada', html: 'h' })),
}));

vi.mock('../config/supabase', () => ({
    supabase: {
        from: () => {
            const b: any = { select: () => b, eq: () => b, single: async () => ({ data: h.glosa, error: null }), maybeSingle: async () => ({ data: h.glosa, error: null }) };
            return b;
        },
    },
}));
vi.mock('../utils/emailClient', () => ({ emailClient: { send: h.enviar } }));
vi.mock('../utils/emailTemplates', () => ({
    BrandedEmailTemplates: { glosaAceptada: h.aceptada, glosaRatificada: h.ratificada },
}));

import { sendGlosaResolvedEmail, estadoDelCobroDeGlosa } from './glosa.service';

const cobro = (extra: Record<string, unknown>) => ({
    reason: 'MONTO_DIFIERE', responds_by: null,
    payments: {
        school_id: 's1', concept: 'Mensualidad noviembre', amount: 145000, amount_paid: 0, early_payment_discount_applied: 0,
        parent_id: 'p1', user_id: null, parent: { full_name: 'Carolina', email: 'c@ejemplo.co' }, owner: null, ...extra,
    },
});

beforeEach(() => { h.enviar.mockClear(); h.aceptada.mockClear(); h.ratificada.mockClear(); });

describe('correo de la glosa resuelta', () => {
    it('ACEPTADA y el cobro quedó paid → «aprobado» (sin abono)', async () => {
        h.glosa = cobro({ status: 'paid', amount_paid: 145000 });
        await sendGlosaResolvedEmail('g1', 'ACEPTADA');
        expect(h.aceptada).toHaveBeenCalledWith(expect.objectContaining({ abono: null }));
        expect(h.enviar).toHaveBeenCalledTimes(1);
    });

    it('ACEPTADA y el cobro quedó partial → el correo del ABONO con lo abonado y el saldo', async () => {
        h.glosa = cobro({ status: 'partial', amount_paid: 100000 });
        await sendGlosaResolvedEmail('g1', 'ACEPTADA');
        const p = h.aceptada.mock.calls[0][0];
        expect(p.abono).toBeTruthy();
        expect(p.abono.abonado.replace(/\D/g, '')).toBe('100000');
        expect(p.abono.saldo.replace(/\D/g, '')).toBe('45000');
    });

    it('ACEPTADA con un estado que no es paid ni partial: no sale ningún correo', async () => {
        h.glosa = cobro({ status: 'awaiting_approval' });
        await sendGlosaResolvedEmail('g1', 'ACEPTADA');
        expect(h.enviar).not.toHaveBeenCalled();
    });

    it('estadoDelCobroDeGlosa relee el estado', async () => {
        h.glosa = { payments: { status: 'partial' } };
        expect(await estadoDelCobroDeGlosa('g1')).toEqual({ estado: 'partial', esAbono: true, revisar: null });
        h.glosa = null;
        expect(await estadoDelCobroDeGlosa('g1')).toBeNull();
    });
});
