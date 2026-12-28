import { describe, it, expect, vi } from 'vitest';
vi.mock('../config/supabase', () => ({ supabase: {} }));
import { mediosParaPlantilla } from './template-renderer';

// Caso Monster 2026-11-30: Bold desactivado, solo Nequi/Daviplata/llave.
const MONSTER = [
    { type: 'nequi', value: '3194505150', active: true },
    { type: 'daviplata', value: '3194505150', active: true },
    { type: 'breb', value: '@3194505150', active: true },
    { type: 'payment_link', value: 'https://checkout.bold.co/payment/LNK_X', active: false },
    { type: 'nequi', value: '3001112222', active: true, fuera_de_sportmaps: true },
];

describe('mediosParaPlantilla (plantillas de correo/WhatsApp)', () => {
    it('Bold apagado no sale; Nequi y llaves activas sí', () => {
        const m = mediosParaPlantilla(MONSTER, 'mensualidad');
        expect(m.nequi).toBe('3194505150');
        expect(m.banco).toContain('3194505150');
        expect(m.banco).toContain('@3194505150');
        expect(m.banco).not.toMatch(/bold/i);
    });
    it('cuenta por fuera de SportMaps nunca sale', () => {
        const m = mediosParaPlantilla(MONSTER, 'mensualidad');
        expect(m.banco).not.toContain('3001112222');
    });
    it('un link de pago (aunque esté activo) nunca entra en {{banco}}/{{nequi}}: {{link_pago}} es siempre /p/:token', () => {
        const raw = [{ type: 'payment_link', value: 'https://checkout.bold.co/payment/LNK_Y', active: true }];
        expect(mediosParaPlantilla(raw, 'mensualidad')).toEqual({ banco: '', nequi: '' });
        expect(Object.keys(mediosParaPlantilla(raw, 'mensualidad'))).not.toContain('link');
    });
    it('llave restringida a torneo no sale en una mensualidad', () => {
        const raw = [{ type: 'nequi', value: '3110000000', active: true, only_for: ['torneo'] }];
        expect(mediosParaPlantilla(raw, 'mensualidad')).toEqual({ banco: '', nequi: '' });
        expect(mediosParaPlantilla(raw, 'torneo').nequi).toBe('3110000000');
    });
    it('sin datos no revienta', () => {
        expect(mediosParaPlantilla(null, null)).toEqual({ banco: '', nequi: '' });
    });
});
