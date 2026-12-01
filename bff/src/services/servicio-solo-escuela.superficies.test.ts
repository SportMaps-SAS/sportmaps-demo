/**
 * Las convocatorias de Monster (ítems «solo de la escuela», 2026-12-01) no aparecen en NINGUNA superficie de venta
 * del bot: cotizar/reconocer por monto, anuncios, venta guiada, campañas, torneos, carril B. Nombres inventados.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
    const state = { items: [] as any[], rpc: null as any };
    function builder(table: string) {
        const filtros: ((f: any) => boolean)[] = [];
        const b: any = {};
        for (const m of ['select', 'order', 'limit', 'is', 'gte', 'lte', 'not', 'or', 'ilike', 'neq', 'filter', 'range']) b[m] = () => b;
        b.eq = (c: string, v: any) => { filtros.push((f) => f[c] === undefined || f[c] === v); return b; };
        b.in = (c: string, vs: any[]) => { filtros.push((f) => vs.includes(f[c])); return b; };
        const correr = () => {
            const filas = table === 'school_tournament_items' ? state.items.filter((f) => filtros.every((p) => p(f))) : [];
            return { data: filas, error: null, count: filas.length };
        };
        b.maybeSingle = () => Promise.resolve({ data: correr().data[0] ?? null, error: null });
        b.single = b.maybeSingle;
        b.then = (res: any, rej: any) => Promise.resolve(correr()).then(res, rej);
        return b;
    }
    return {
        state,
        supabase: { from: (t: string) => builder(t), rpc: vi.fn(async () => ({ data: state.rpc, error: null })) },
    };
});
vi.mock('../config/supabase', () => ({ supabase: h.supabase, SUPABASE_URL: 'http://x', SUPABASE_ANON_KEY: 'x' }));

import { itemsDeServicio, preciosDeMotivos, motivoPorMonto } from './wa-cobro-desde-comprobante.service';
import { serviciosDeAnuncio, servicioDeAnuncioPorId } from './whatsapp-anuncio-destino';
import { serviciosDeEscuela } from './whatsapp-anuncios.service';
import { serviciosParaCampana } from './whatsapp-campanas.service';
import { cargarItemsDeTorneo } from './whatsapp-torneos-pago.service';
import { catalogoServicios } from './ventas-servicios.service';

const ESC = 'esc-1';
const marca = (clave: string, precio: number) => ({ clave, etiqueta: clave, precio, solo_escuela: true });
const CONV = {
    id: '11111111-1111-4111-8111-111111111111', school_id: ESC, name: 'Convocatoria Sede Suba', kind: 'otro', price: 145000, active: true, event_id: null,
    starts_at: null, ends_at: '2099-01-31T04:59:00Z', allow_installments: false, opciones: [marca('pago_completo', 145000), marca('cyber_lunes', 130500)],
};
const VAC = {
    id: '22222222-2222-4222-8222-222222222222', school_id: ESC, name: 'Vacacional', kind: 'vacacional', price: 400000, active: true, event_id: null,
    starts_at: '2099-12-01T05:00:00Z', ends_at: '2099-12-20T04:59:59Z', allow_installments: false, opciones: null,
};

beforeEach(() => { h.state.items = [CONV, VAC]; h.state.rpc = null; });

describe('el bot no ve las convocatorias como servicio en venta', () => {
    it('cotizar / reconocer por el monto', async () => {
        expect((await itemsDeServicio(ESC)).map((i) => i.id)).toEqual(['22222222-2222-4222-8222-222222222222']);
        const precios = await preciosDeMotivos(ESC, { leadId: 'l1' }, { motivos: ['otro', 'vacacional'] });
        expect(precios.map((p) => p.fuenteId)).toEqual(['22222222-2222-4222-8222-222222222222']);
        expect(motivoPorMonto(145000, precios)).toEqual({ tipo: 'ninguno' });
    });
    it('anuncios, venta guiada y seguimiento (serviciosDeAnuncio / por id)', async () => {
        expect((await serviciosDeAnuncio(ESC)).map((i) => i.id)).toEqual(['22222222-2222-4222-8222-222222222222']);
        expect((await serviciosDeAnuncio(ESC, Date.now(), { ventaAbierta: true })).map((i) => i.id)).toEqual(['22222222-2222-4222-8222-222222222222']);
        expect(await servicioDeAnuncioPorId(ESC, '11111111-1111-4111-8111-111111111111')).toBeNull();
        expect((await servicioDeAnuncioPorId(ESC, '22222222-2222-4222-8222-222222222222'))?.id).toBe('22222222-2222-4222-8222-222222222222');
    });
    it('destinos de anuncio, campañas y torneos', async () => {
        expect((await serviciosDeEscuela(ESC)).map((s) => s.id)).toEqual(['22222222-2222-4222-8222-222222222222']);
        expect((await serviciosParaCampana(ESC)).map((s) => s.id)).toEqual(['22222222-2222-4222-8222-222222222222']);
        expect((await cargarItemsDeTorneo(ESC)).map((s) => s.id)).toEqual(['22222222-2222-4222-8222-222222222222']);
    });
    it('carril B (wa_catalogo_servicios no trae las opciones: se releen solo esos ids)', async () => {
        h.state.rpc = { habilitado: true, items: [
            { id: '11111111-1111-4111-8111-111111111111', nombre: 'Convocatoria Sede Suba', tipo: 'otro', precio: 145000 },
            { id: '22222222-2222-4222-8222-222222222222', nombre: 'Vacacional', tipo: 'vacacional', precio: 400000 },
        ] };
        const r = await catalogoServicios(ESC, { limite: 10 });
        expect(r.ok && r.items.map((i) => i.id)).toEqual(['22222222-2222-4222-8222-222222222222']);
    });
});
