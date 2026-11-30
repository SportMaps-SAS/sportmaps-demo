/**
 * Auditoría 6 (2026-11-27): la respuesta a «¿a cuál de tus cobros aplico el comprobante?» de punta a punta contra la
 * fila `waiting_user` (`resolverRespuestaDeCobro`). Datos inventados: dos hermanos con la mensualidad de noviembre del
 * mismo valor ($145.000) y un comprobante de $145.000.
 *   · D-A3: «no es de Sofía» aplicaba a Sofía.
 *   · D-A4: «el de este mes» / «el pendiente» entre hermanos del mismo mes elegían por el orden.
 *   · D-A5: la repregunta listaba a Juan bajo «Sofía tiene más de un cobro» y no sumaba `retries`.
 *   · D-A6: «ninguno de los dos», «todo bien gracias» y «los dos no, solo el de juan» se leían como «todos».
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => {
    const state = { fila: null as any, updates: [] as any[] };
    function builder(table: string) {
        const ops: [string, any[]][] = [];
        const b: any = {};
        for (const m of ['select', 'eq', 'in', 'gt', 'gte', 'lt', 'lte', 'order', 'limit', 'is', 'not', 'or', 'neq']) {
            b[m] = (...a: any[]) => { ops.push([m, a]); return b; };
        }
        b.update = (row: any) => {
            ops.push(['update', [row]]);
            state.updates.push({ table, row });
            if (table === 'whatsapp_inbound_queue' && state.fila) state.fila = { ...state.fila, ...row };
            return b;
        };
        const resolver = () => {
            if (ops.some(([m]) => m === 'update')) return { data: null, error: null };
            if (table === 'whatsapp_inbound_queue') {
                const f = state.fila && state.fila.status === 'waiting_user' ? { ...state.fila } : null;
                return { data: f, error: null };
            }
            return { data: null, error: null };
        };
        b.maybeSingle = () => Promise.resolve(resolver());
        b.single = b.maybeSingle;
        b.then = (res: any, rej: any) => Promise.resolve(resolver()).then(res, rej);
        return b;
    }
    return {
        state,
        supabase: { from: (t: string) => builder(t), rpc: vi.fn(async () => ({ data: null, error: null })) },
        aplicarComprobante: vi.fn(async () => undefined),
    };
});

vi.mock('../config/supabase', () => ({ supabase: h.supabase }));
vi.mock('../jobs/whatsapp-queue.job', () => ({
    aplicarComprobante: h.aplicarComprobante,
    aplicarComprobanteDeFicha: vi.fn(),
}));

import { resolverRespuestaDeCobro, mensajeMesDelDeportista } from './whatsapp-respuesta-de-cobro.service';
import type { PagoPendiente } from './whatsapp-receipt-matching.service';

const men = (id: string, mes: number, atleta: string, child: string, amount = 145000): PagoPendiente => ({
    id, amount, concept: `Mensualidad ${String(mes).padStart(2, '0')}/2026 - ${atleta}`,
    due_date: `2026-${String(mes).padStart(2, '0')}-05`, child_id: child, atleta,
} as any);
const SNOV = men('sofNov', 11, 'Sofia Ruiz', 'c1');
const JNOV = men('juanNov', 11, 'Juan Ruiz', 'c2');
const SOCT = men('sofOct', 10, 'Sofia Ruiz', 'c1');
const JOCT = men('juanOct', 10, 'Juan Ruiz', 'c2');
const INTEGRATION = { id: 'int-1', school_id: 'school-1' } as any;

let salidas: { texto: string; paso: string }[];
const responder = async (texto: string, paso: string) => { salidas.push({ texto, paso }); };
const pasar = async () => undefined;
const contestar = (texto: string) => resolverRespuestaDeCobro(INTEGRATION, '573001112233', texto, responder, pasar);
const preparar = (opts: PagoPendiente[], amount: number, retries = 0) => {
    h.state.fila = {
        id: 'q-1', status: 'waiting_user', school_id: 'school-1', retries,
        pregunta_at: new Date(Date.now() - 2 * 60_000).toISOString(), pregunta_opciones: opts,
        pregunta_ocr: { ocr: { amount }, sha: 'abc', storagePath: 'x/y.jpg', parentId: 'parent-1' },
    };
};
const aplicado = () => (h.aplicarComprobante.mock.calls[0] as any)?.[1]?.id ?? null;
const opcionesAhora = () => (h.state.fila.pregunta_opciones ?? []).map((p: any) => p.id).sort();

beforeEach(() => { vi.clearAllMocks(); salidas = []; h.state.updates = []; });

describe('(D-A3 → regla 3, auditoría 7) negaciones e incertidumbre en la respuesta: NUNCA se infiere, se repregunta', () => {
    const repregunta = async (opts: PagoPendiente[], t: string) => {
        preparar(opts, 145000);
        await contestar(t);
        expect(aplicado(), t).toBeNull();
        expect(h.state.fila.status, t).toBe('waiting_user');
        expect(h.state.fila.retries, t).toBe(1);
        expect(salidas.map((s) => s.paso), t).toEqual(['ask_cual_pago_reintento']);
        // La lista completa otra vez (no se acota por lo negado).
        expect(opcionesAhora(), t).toEqual(opts.map((o) => o.id).sort());
    };
    for (const t of ['no es de sofia', 'no es de Sofía, es de Juan', 'no es de sofia es de juan', 'el de juan no, el de sofia',
        'no, el otro', 'es el de noviembre, pero no el de sofia', 'es de Juan no de Sofía',
        // N4 (preexistente)
        'ese no es de sofia', 'eso no es de sofia', 'creo que no es de sofia',
        // N2 (incertidumbre)
        'no se creo que de juan', 'no sé creo que es de Juan', 'no se pero creo que es juan', 'no recuerdo si es de juan',
        'no estoy segura si es de juan', 'no me acuerdo creo que sofia', 'tal vez el de juan', 'puede ser el de sofia',
        // N7
        'ninguno, es de juan', 'es de juan ninguno de los otros']) {
        it(`«${t}» → se repregunta con la lista completa`, async () => { await repregunta([SNOV, JNOV], t); });
    }

    it('«no es de Sofía» con oct y nov de cada uno → se repregunta entre los cuatro (no se aplica)', async () => {
        await repregunta([SOCT, SNOV, JOCT, JNOV], 'no es de Sofía');
    });

    it('la negación repetida pasado el tope → a la escuela (el bucle termina)', async () => {
        preparar([SNOV, JNOV], 145000, 2);
        await contestar('no es de sofia');
        expect(aplicado()).toBeNull();
        expect(h.state.fila.status).toBe('failed');
        expect(salidas[0].paso).toBe('eleccion_a_la_escuela');
    });

    it('la acotada («octubre ya lo pagué») suma `retries` y pregunta solo entre lo que queda', async () => {
        preparar([SOCT, SNOV, JNOV], 145000);
        await contestar('octubre ya lo pagué');
        expect(aplicado()).toBeNull();
        expect(h.state.fila.retries).toBe(1);
        expect(opcionesAhora()).toEqual(['juanNov', 'sofNov']);
        expect(salidas[0].paso).toBe('ask_cual_pago_acotado');
    });

    it('la acotada pasado el tope → a la escuela (no se acota para siempre)', async () => {
        preparar([SOCT, SNOV, JNOV], 145000, 2);
        await contestar('octubre ya lo pagué');
        expect(aplicado()).toBeNull();
        expect(h.state.fila.status).toBe('failed');
        expect(salidas[0].paso).toBe('eleccion_a_la_escuela');
    });

    it('control: la respuesta afirmativa clara sí se aplica («el de juan», también con retries = 2)', async () => {
        preparar([SNOV, JNOV], 145000, 2);
        await contestar('el de juan');
        expect(aplicado()).toBe('juanNov');
    });
});

describe('(D-A4) empate entre hermanos con «el de este mes» / «el pendiente» / «el atrasado»', () => {
    for (const r of ['el de este mes', 'el pendiente', 'el atrasado']) {
        it(`«${r}» con Sofía y Juan del mismo mes → se repregunta (no decide el orden)`, async () => {
            preparar([SNOV, JNOV], 145000);
            await contestar(r);
            expect(aplicado()).toBeNull();
            expect(h.state.fila.status).toBe('waiting_user');
            expect(h.state.fila.retries).toBe(1);
        });
    }

    it('«el de este mes» con oct y nov de los dos → se pregunta solo entre los de noviembre', async () => {
        preparar([SOCT, JOCT, SNOV, JNOV], 145000);
        await contestar('el de este mes');
        expect(aplicado()).toBeNull();
        expect(opcionesAhora()).toEqual(['juanNov', 'sofNov']);
    });

    it('«el atrasado» con oct y nov de UN deportista → octubre (sin empate, como siempre)', async () => {
        preparar([SOCT, SNOV], 145000);
        await contestar('el atrasado');
        expect(aplicado()).toBe('sofOct');
    });
});

describe('(D-A5) la repregunta dice la verdad y suma `retries`', () => {
    it('mensajeMesDelDeportista: con cobros de dos deportistas no los atribuye a uno', () => {
        expect(mensajeMesDelDeportista([SNOV, JNOV])).not.toMatch(/\*Sofia\* tiene/);
        expect(mensajeMesDelDeportista([SNOV, JNOV])).toMatch(/^Hay más de un cobro abierto/);
        expect(mensajeMesDelDeportista([SOCT, SNOV])).toMatch(/^\*Sofia\* tiene más de un cobro abierto/);
    });

    it('«es de Sofía» con dos cobros suyos: repregunta entre los suyos y suma `retries`', async () => {
        preparar([SOCT, SNOV, JNOV], 145000);
        await contestar('es de Sofía');
        expect(aplicado()).toBeNull();
        expect(opcionesAhora()).toEqual(['sofNov', 'sofOct']);
        expect(h.state.fila.retries).toBe(1);
        expect(salidas[0].texto).toMatch(/\*Sofia\* tiene más de un cobro abierto/);
    });

    it('«es de Sofía» repetido pasado el tope → a la escuela (el bucle termina)', async () => {
        preparar([SOCT, SNOV], 145000, 2);
        await contestar('es de Sofía');
        expect(aplicado()).toBeNull();
        expect(h.state.fila.status).toBe('failed');
        expect(salidas[0].paso).toBe('eleccion_a_la_escuela');
    });

    it('una acotada pasado el tope → a la escuela', async () => {
        preparar([SOCT, SNOV, JOCT, JNOV], 145000, 2);
        await contestar('no es de Sofía');
        expect(h.state.fila.status).toBe('failed');
        expect(salidas[0].paso).toBe('eleccion_a_la_escuela');
    });
});

describe('(D-A6) «todos» no captura lo que no es «todos»', () => {
    it('«ninguno de los dos» → no se aplica; a la escuela como acción, a la familia «recibido»', async () => {
        preparar([SNOV, JNOV], 145000);
        await contestar('ninguno de los dos');
        expect(aplicado()).toBeNull();
        expect(h.state.fila).toMatchObject({ status: 'ignored', result_type: 'escalated' });
        expect(String(h.state.fila.error_message)).toMatch(/^ninguno_de_los_cobros/);
        expect(salidas[0].texto).not.toMatch(/suma de esos cobros|Listo|apliqu/i);
    });

    it('(regla 3) «los dos no, solo el de juan» trae una negación → se repregunta (no se aplica)', async () => {
        preparar([SNOV, JNOV], 145000);
        await contestar('los dos no, solo el de juan');
        expect(aplicado()).toBeNull();
        expect(salidas[0].paso).toBe('ask_cual_pago_reintento');
    });

    it('«todo bien gracias» (10 min después) no es «todos»: ni «varios cobros» ni aplicado', async () => {
        preparar([SNOV, JNOV], 145000);
        h.state.fila.pregunta_at = new Date(Date.now() - 10 * 60_000).toISOString();
        await contestar('todo bien gracias');
        expect(aplicado()).toBeNull();
        expect(salidas.map((s) => s.paso)).not.toContain('varios_cobros_no_cuadra');
        expect(String(h.state.fila.error_message ?? '')).not.toMatch(/varios_cobros/);
    });

    it('«pagué completo el de sofia» y «todo lo de sofia» → Sofía', async () => {
        preparar([SNOV, JNOV], 145000);
        await contestar('pagué completo el de sofia');
        expect(aplicado()).toBe('sofNov');
        vi.clearAllMocks();
        preparar([SNOV, JNOV], 145000);
        await contestar('todo lo de sofia');
        expect(aplicado()).toBe('sofNov');
    });

    it('«los dos» sigue siendo los dos (y con un monto que no es la suma, a la escuela)', async () => {
        preparar([SNOV, JNOV], 145000);
        await contestar('los dos');
        expect(aplicado()).toBeNull();
        expect(salidas[0].paso).toBe('varios_cobros_no_cuadra');
    });
});
