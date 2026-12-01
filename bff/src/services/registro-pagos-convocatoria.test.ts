/**
 * Registro de pagos de convocatoria ya confirmados (script registrar-pagos-convocatoria): la simulación no escribe,
 * la doble ejecución no duplica, el monto debe ser el de la opción y el prospecto nuevo nace como inscripción.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../config/supabase', () => ({ supabase: {} }));

import {
    procesarPagosConvocatoria, itemDeEntrada, llaveDePago, normalizarReferencia, type DepsRegistro,
    type EntradaPagoConvocatoria, type ItemConvocatoria,
} from './registro-pagos-convocatoria';

const opciones = (completo: number, cyber: number) => [
    { clave: 'pago_completo', etiqueta: 'Pago completo', precio: completo },
    { clave: 'cyber_lunes', etiqueta: 'Cyber Lunes 10 %', precio: cyber },
];
const ITEMS: ItemConvocatoria[] = [
    { id: 'aaaaaaaa-0001', name: 'Convocatoria Sede Suba', active: true, opciones: opciones(145000, 130500) },
    { id: 'aaaaaaaa-0002', name: 'Convocatoria Sede Norte', active: true, opciones: opciones(200000, 180000) },
    { id: 'aaaaaaaa-0003', name: 'Convocatoria Mayores', active: true, opciones: opciones(145000, 130500) },
];
const ANA: EntradaPagoConvocatoria = {
    telefono: '3001234567', nombre: 'Ana Pérez', anio: 2011, item: 'suba', opcion: 'cyber_lunes',
    fecha: '2026-12-01', referencia: 'M 123-456', monto: 130500,
};

/** Base en memoria: leads, movimientos por llave y pagos por referencia; cuenta las escrituras. */
function baseFalsa(leads: { id: string; status: string; full_name: string; phone: string }[] = []) {
    const movimientos = new Map<string, string>();
    const escrituras: string[] = [];
    let n = 0;
    const deps: DepsRegistro = {
        leadsPorTelefono: async (v) => leads.filter((l) => v.includes(l.phone)),
        movimientoPorLlave: async (k) => (movimientos.has(k) ? { payment_id: movimientos.get(k)! } : null),
        pagoPorReferencia: async () => null,
        crearLead: vi.fn(async (fila) => { escrituras.push('lead'); const id = `lead-${++n}`; leads.push({ id, status: 'new', full_name: String(fila.full_name), phone: String(fila.phone) }); return id; }),
        registrar: vi.fn(async (p) => {
            escrituras.push('pago');
            if (movimientos.has(p.llave)) return { ok: true, idempotente: true, payment_id: movimientos.get(p.llave) };
            const id = `pay-${++n}`; movimientos.set(p.llave, id);
            return { ok: true, idempotente: false, creado: true, payment_id: id, estado: 'paid' };
        }),
        auditar: vi.fn(async () => { escrituras.push('audit'); }),
    };
    return { deps, escrituras, leads };
}
const ctx = (aplicar: boolean) => ({ schoolId: 's1', slug: 'monster', items: ITEMS, hoy: '2026-12-01', ahora: '2026-12-01T15:00:00Z', aplicar });

describe('itemDeEntrada / llaves', () => {
    it('resuelve por clave o por nombre; nada ambiguo', () => {
        expect(itemDeEntrada('suba', ITEMS)?.name).toBe('Convocatoria Sede Suba');
        expect(itemDeEntrada('Convocatoria Mayores', ITEMS)?.name).toBe('Convocatoria Mayores');
        expect(itemDeEntrada('norte', ITEMS)?.id).toBe('aaaaaaaa-0002');
        expect(itemDeEntrada('vacacional', ITEMS)).toBeNull();
        expect(itemDeEntrada('suba', [...ITEMS, { ...ITEMS[0], id: 'dup' }])).toBeNull();
    });
    it('llave por referencia normalizada; sin referencia, teléfono + ítem + fecha', () => {
        expect(normalizarReferencia(' m 12-3 ')).toBe('M123');
        expect(llaveDePago(ANA, ITEMS[0])).toBe('convocatoria-M123456');
        expect(llaveDePago({ ...ANA, referencia: null }, ITEMS[0])).toBe('convocatoria-3001234567-aaaaaaaa-2026-12-01');
    });
});

describe('procesarPagosConvocatoria', () => {
    it('simulación: no llama nada que escriba, aunque haya que crear el prospecto', async () => {
        const b = baseFalsa();
        const [r] = await procesarPagosConvocatoria([ANA], ctx(false), b.deps);
        expect(r).toMatchObject({ estado: 'se_haria', item: 'Convocatoria Sede Suba', opcion: 'cyber_lunes', monto: 130500, lead: { id: null, nuevo: true } });
        expect(b.escrituras).toEqual([]);
    });

    it('aplicar: crea el prospecto como inscripción a convocatoria y el pago con la RPC (sin tocar su estado)', async () => {
        const b = baseFalsa();
        const [r] = await procesarPagosConvocatoria([ANA], ctx(true), b.deps);
        expect(r.estado).toBe('registrado');
        expect(b.escrituras).toEqual(['audit', 'lead', 'pago']);
        const fila = (b.deps.crearLead as any).mock.calls[0][0];
        expect(fila).toMatchObject({ school_id: 's1', full_name: 'Ana Pérez', phone: '3001234567', status: 'new' });
        expect(fila.source_detail).toMatchObject({ quiere: 'convocatoria', convocatoria: { titulo: 'Convocatoria Sede Suba', anio: 2011, estado: 'pendiente' } });
        expect((b.deps.registrar as any).mock.calls[0][0]).toMatchObject({
            itemId: 'aaaaaaaa-0001', leadId: 'lead-1', monto: 130500, metodo: 'transfer', opcion: 'cyber_lunes',
            llave: 'convocatoria-M123456', fecha: '2026-12-01', referencia: 'M 123-456',
        });
    });

    it('doble ejecución: la segunda ve la llave y no escribe', async () => {
        const b = baseFalsa();
        await procesarPagosConvocatoria([ANA], ctx(true), b.deps);
        const antes = b.escrituras.length;
        const [r] = await procesarPagosConvocatoria([ANA], ctx(true), b.deps);
        expect(r).toMatchObject({ estado: 'ya_estaba', paymentId: 'pay-2' });
        expect(b.escrituras.length).toBe(antes);
        expect(b.leads).toHaveLength(1);
    });

    it('prospecto existente: se usa; descartado: se bloquea', async () => {
        const b = baseFalsa([{ id: 'l-ok', status: 'contacted', full_name: 'Ana', phone: '3001234567' }]);
        const [r] = await procesarPagosConvocatoria([ANA], ctx(true), b.deps);
        expect(r.lead).toEqual({ id: 'l-ok', nuevo: false });
        expect(b.escrituras).toEqual(['audit', 'pago']);
        const d = baseFalsa([{ id: 'l-x', status: 'discarded', full_name: 'Ana', phone: '3001234567' }]);
        const [x] = await procesarPagosConvocatoria([ANA], ctx(true), d.deps);
        expect(x.estado).toBe('bloqueado');
        expect(d.escrituras).toEqual([]);
    });

    it('monto distinto de la opción, opción inexistente, fecha futura o repetida en el archivo: bloqueado sin escribir', async () => {
        const b = baseFalsa();
        const r = await procesarPagosConvocatoria([
            { ...ANA, monto: 145000 },
            { ...ANA, referencia: 'R2', opcion: 'abono' },
            { ...ANA, referencia: 'R3', fecha: '2026-12-02' },
            { ...ANA, referencia: 'R4', item: 'norte', opcion: 'pago_completo', monto: 200000 },
            { ...ANA, referencia: 'R4', item: 'norte', opcion: 'pago_completo', monto: 200000 },
        ], ctx(true), b.deps);
        expect(r.map((x) => x.estado)).toEqual(['bloqueado', 'bloqueado', 'bloqueado', 'registrado', 'bloqueado']);
        expect(r[0].motivos[0]).toMatch(/monto 145000/);
        expect((b.deps.registrar as any).mock.calls).toHaveLength(1);
    });

    it('un error de la RPC (cobro sin ligar) queda bloqueado con el motivo', async () => {
        const b = baseFalsa([{ id: 'l-ok', status: 'new', full_name: 'Ana', phone: '3001234567' }]);
        b.deps.registrar = vi.fn(async () => ({ ok: false, codigo: 'cobro_sin_ligar', candidatos: [{ payment_id: 'p9' }] }));
        const [r] = await procesarPagosConvocatoria([ANA], ctx(true), b.deps);
        expect(r.estado).toBe('bloqueado');
        expect(r.motivos[0]).toMatch(/cobro_sin_ligar.*p9/);
    });
});
