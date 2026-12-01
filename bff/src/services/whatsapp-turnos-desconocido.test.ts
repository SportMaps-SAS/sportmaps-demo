/**
 * Turnos de DESCONOCIDOS que se pierden en un reinicio (2026-12-01, auditoría del caso 16): el barrido
 * (`whatsapp-turnos-pendientes`) los relanza por la puerta del desconocido (`atenderDesconocido`), no por el bot de las
 * familias; y respeta las condiciones del webhook (bot encendido, no tomada, sin baja ni audio).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
    debeAtender: vi.fn(),
    runBotTurn: vi.fn(async () => undefined),
    atenderDesconocido: vi.fn(async () => 'ok'),
    rafagaDelDesconocido: vi.fn(async () => 'Hola\nQuiero información'),
}));

vi.mock('../config/supabase', () => ({ supabase: {} }));
vi.mock('./whatsapp-atencion.service', () => ({ debeAtender: h.debeAtender }));
vi.mock('./whatsapp-bot.service', () => ({
    runBotTurn: h.runBotTurn, atenderDesconocido: h.atenderDesconocido, rafagaDelDesconocido: h.rafagaDelDesconocido,
}));
vi.mock('./whatsapp-turno-agrupado.service', () => ({
    correrTurnoAgrupado: vi.fn(async (p: any) => { await p.correr(); return 'corrido'; }),
}));

import { barrerTurnosPendientes, type FilaPendiente } from './whatsapp-turnos-pendientes.service';

const AHORA = Date.parse('2026-12-01T15:00:00Z');
const fila = (p: Partial<FilaPendiente> = {}): FilaPendiente => ({
    wa_message_id: 'wamid.d1', conversation_id: 'c1', integration_id: 'i1', contact_wa_id: '573001112233',
    texto: 'Hola', opted_out: false, boton_id: null, origen: 'texto', intentos: 0,
    created_at: new Date(AHORA - 5 * 60_000).toISOString(), ...p,
});
const deps = (filas: FilaPendiente[]) => ({
    pendientes: async () => filas,
    yaRespondido: async () => false,
    integracion: async () => ({ id: 'i1', school_id: 's1' } as any),
    marcarIntento: async () => undefined,
    soltar: async () => undefined,
});

beforeEach(() => { vi.clearAllMocks(); });

describe('relanzar un turno perdido', () => {
    it('de un DESCONOCIDO: por la puerta del desconocido, con la ráfaga, y no por el bot de las familias', async () => {
        h.debeAtender.mockResolvedValue({ atender: false, tipo: 'desconocido', botEncendido: true });
        const r = await barrerTurnosPendientes({ ahora: AHORA, deps: deps([fila()]) });
        expect(r.relanzados).toBe(1);
        expect(h.atenderDesconocido).toHaveBeenCalledTimes(1);
        expect(h.atenderDesconocido.mock.calls[0]).toEqual([expect.anything(), 'c1', '573001112233', 'Hola', null, 'Hola\nQuiero información']);
        expect(h.runBotTurn).not.toHaveBeenCalled();
    });
    it('un botón no lleva ráfaga', async () => {
        h.debeAtender.mockResolvedValue({ atender: false, tipo: 'desconocido', botEncendido: true });
        await barrerTurnosPendientes({ ahora: AHORA, deps: deps([fila({ boton_id: 'of_g_femenino', texto: 'Femenino' })]) });
        expect(h.rafagaDelDesconocido).not.toHaveBeenCalled();
        expect(h.atenderDesconocido.mock.calls[0].slice(3)).toEqual(['Femenino', 'of_g_femenino', null]);
    });
    it('de un desconocido con el bot apagado, la conversación tomada, la baja pedida o un audio: callado, como el webhook', async () => {
        for (const [dec, f] of [
            [{ atender: false, tipo: 'desconocido', botEncendido: false }, fila()],
            [{ atender: false, tipo: 'desconocido', botEncendido: true, tomada: true }, fila()],
            [{ atender: false, tipo: 'desconocido', botEncendido: true }, fila({ opted_out: true })],
            [{ atender: false, tipo: 'desconocido', botEncendido: true }, fila({ origen: 'audio' })],
        ] as const) {
            h.debeAtender.mockResolvedValue(dec);
            await barrerTurnosPendientes({ ahora: AHORA, deps: deps([f as FilaPendiente]) });
        }
        expect(h.atenderDesconocido).not.toHaveBeenCalled();
        expect(h.runBotTurn).not.toHaveBeenCalled();
    });
    it('una FAMILIA sigue como siempre: el bot de las familias', async () => {
        h.debeAtender.mockResolvedValue({ atender: true, tipo: 'familia', botEncendido: true });
        await barrerTurnosPendientes({ ahora: AHORA, deps: deps([fila()]) });
        expect(h.runBotTurn).toHaveBeenCalledTimes(1);
        expect(h.atenderDesconocido).not.toHaveBeenCalled();
    });
    it('si la clasificación falla: el camino de siempre (no se rompe el barrido)', async () => {
        h.debeAtender.mockRejectedValue(new Error('base caída'));
        const r = await barrerTurnosPendientes({ ahora: AHORA, deps: deps([fila()]) });
        expect(r.relanzados).toBe(1);
        expect(h.runBotTurn).toHaveBeenCalledTimes(1);
    });
});
