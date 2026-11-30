/**
 * Base v5 (20261127130504 / …509, sin aplicar): errores del libro de comprobantes, el reintento único ante deadlock /
 * lock_timeout y la nota de revisión de una glosa aceptada. El BFF funciona con y sin las migraciones. Datos inventados.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
    rpc: vi.fn(),
    glosaFila: null as any,
}));
vi.mock('../config/supabase', () => ({
    supabase: {
        rpc: (...a: any[]) => h.rpc(...a),
        from: () => {
            const c: any = { select: () => c, eq: () => c, maybeSingle: () => Promise.resolve({ data: h.glosaFila, error: null }) };
            return c;
        },
    },
}));

import { codigoDelLibro, TEXTO_DEL_LIBRO } from './libro-comprobantes-errores';
import { resolveGlosa, reopenGlosa, estadoDelCobroDeGlosa, GlosaRpcError } from './glosa.service';
import { crearCobroDesdeComprobante } from './wa-cobro-desde-comprobante.service';
import { aplicarComprobanteACobroAbierto } from './wa-cobro-abierto.service';
import { rpcPor } from './mapi-agente/rpc-por';

beforeEach(() => { h.rpc.mockReset(); h.glosaFila = null; });

describe('codigoDelLibro', () => {
    it.each([
        [{ message: 'comprobante_ya_acreditado: el comprobante ($145.000) ya acreditó $145.000' }, 'comprobante_ya_acreditado'],
        [{ message: 'comprobante_ya_aplicado: el comprobante (M1) ya se acreditó en otros cobros' }, 'comprobante_ya_acreditado'],
        [{ message: 'comprobante_otra_familia: este comprobante ya pagó $85.000 a otra familia' }, 'comprobante_otra_familia'],
        [{ message: 'supera_comprobante: el comprobante trae $100.000 (le quedan $100.000) y se registran $145.000' }, 'supera_comprobante'],
        // v5: el trigger manda un mensaje legible y el código en `details`.
        [{ message: 'El comprobante trae $100.000 y se intentó registrar $145.000. No se registró: …', details: 'supera_comprobante' }, 'supera_comprobante'],
        [{ message: 'Algo legible que no empieza con el código', details: 'supera_comprobante' }, 'supera_comprobante'],
        [{ message: 'cobro_cambio: el cobro cambió' }, null],
        [{ message: 'duplicate key', details: 'Key (x)=(y) already exists.' }, null],
        [null, null],
    ] as const)('%j → %s', (err, esperado) => {
        expect(codigoDelLibro(err as any)).toBe(esperado);
    });

    it('cada código tiene un texto claro para la bandeja (sin «aprobado» ni «listo»)', () => {
        for (const t of Object.values(TEXTO_DEL_LIBRO)) {
            expect(t).toMatch(/no lo acreditó/);
            expect(t).not.toMatch(/aprobad|listo/i);
        }
    });
});

describe('RPC que crean / aplican el cobro: un error del libro NO se reintenta y vuelve con su código', () => {
    const base = { schoolId: 's1', queueId: 'q1', categoria: 'torneo', monto: 85000, fuente: 'tournament_item', fuenteId: 'it1', childId: 'c1' } as any;

    it('wa_crear_cobro_desde_comprobante → comprobante_otra_familia (una sola llamada)', async () => {
        h.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'comprobante_otra_familia: este comprobante ya pagó $85.000 a otra familia' } });
        const r = await crearCobroDesdeComprobante(base);
        expect(r).toEqual({ ok: false, codigo: 'comprobante_otra_familia' });
        expect(h.rpc.mock.calls.filter((c) => c[0] === 'wa_crear_cobro_desde_comprobante')).toHaveLength(1);
    });

    it('aplicar_comprobante_a_cobro_abierto → supera_comprobante (código en details)', async () => {
        h.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'El comprobante trae $50.000 y se intentó registrar $85.000.', details: 'supera_comprobante' } });
        const r = await aplicarComprobanteACobroAbierto({ schoolId: 's1', queueId: 'q1', monto: 85000, itemId: null, dueno: { childId: 'c1' } as any });
        expect(r).toEqual({ ok: false, codigo: 'supera_comprobante' });
        expect(h.rpc).toHaveBeenCalledTimes(1);
    });

    it('control: sin la migración (función no encontrada) sigue diciendo migracion_pendiente', async () => {
        h.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.aplicar_comprobante_a_cobro_abierto' } });
        const r = await aplicarComprobanteACobroAbierto({ schoolId: 's1', queueId: 'q1', monto: 85000, itemId: null, dueno: { childId: 'c1' } as any });
        expect(r).toEqual({ ok: false, codigo: 'migracion_pendiente' });
    });
});

describe('glosas: reintento único ante deadlock / lock_timeout, y el código en details', () => {
    it.each(['40P01', '55P03'])('%s la primera vez → reintenta UNA vez y sale bien', async (code) => {
        h.rpc.mockResolvedValueOnce({ data: null, error: { code, message: 'deadlock detected' } })
            .mockResolvedValueOnce({ data: null, error: null });
        await expect(resolveGlosa('U1', 'g1', 'ACEPTADA', 'ok')).resolves.toBeNull();
        expect(h.rpc).toHaveBeenCalledTimes(2);
    });

    it('dos bloqueos seguidos → no insiste más (lanza)', async () => {
        h.rpc.mockResolvedValue({ data: null, error: { code: '40P01', message: 'deadlock detected' } });
        await expect(reopenGlosa('U1', 'g1', 'x')).rejects.toBeInstanceOf(GlosaRpcError);
        expect(h.rpc).toHaveBeenCalledTimes(2);
    });

    it('un error de negocio (P0001) no se reintenta y conserva `details`', async () => {
        h.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'El comprobante trae $1 y …', details: 'supera_comprobante' } });
        const e = await resolveGlosa('U1', 'g1', 'ACEPTADA', 'ok').catch((x) => x);
        expect(e).toBeInstanceOf(GlosaRpcError);
        expect(e.details).toBe('supera_comprobante');
        expect(h.rpc).toHaveBeenCalledTimes(1);
    });

    it('ACEPTADA dejó el cobro pagado CON revisión → se devuelve la nota «Revisar: …»', async () => {
        h.glosaFila = { payments: { status: 'paid', requires_review: true, notes: 'Revisar: este comprobante también acreditó $85.000 en un cobro de otra identidad de la escuela · nota vieja' } };
        expect(await estadoDelCobroDeGlosa('g1')).toEqual({
            estado: 'paid', esAbono: false,
            revisar: 'Revisar: este comprobante también acreditó $85.000 en un cobro de otra identidad de la escuela',
        });
        h.glosaFila = { payments: { status: 'paid', requires_review: false, notes: null } };
        expect(await estadoDelCobroDeGlosa('g1')).toEqual({ estado: 'paid', esAbono: false, revisar: null });
    });
});

describe('Mapi (_por): reintento único ante deadlock', () => {
    const a = { userId: 'u1', schoolId: 's1' } as any;
    it('55P03 → reintenta una vez', async () => {
        h.rpc.mockResolvedValueOnce({ data: null, error: { code: '55P03', message: 'lock timeout' } })
            .mockResolvedValueOnce({ data: { estado: 'paid' }, error: null });
        expect(await rpcPor(a, 'aprobar_comprobante', { p_payment_id: 'p1' })).toEqual({ data: { estado: 'paid' }, error: null });
        expect(h.rpc).toHaveBeenCalledTimes(2);
        expect(h.rpc.mock.calls[0][0]).toBe('aprobar_comprobante_por');
    });
    it('P0001 → no reintenta', async () => {
        h.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'comprobante_ya_acreditado: …' } });
        const r = await rpcPor(a, 'register_manual_payments', {});
        expect(r.error?.message).toMatch(/^comprobante_ya_acreditado/);
        expect(h.rpc).toHaveBeenCalledTimes(1);
    });
});
