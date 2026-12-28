/**
 * Crear el cobro que falta a partir del comprobante (plan B4 §3 y §5). Las
 * decisiones son puras; las lecturas, contra tablas en memoria. Precios con la
 * forma de Monster (2026-10-30): clase de prueba $15.000, matrícula $310.000,
 * uniformes $60.000, cuota $180.000.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

// `leadPorTelefono` carga en frío el servicio de leads (import dinámico).
vi.setConfig({ testTimeout: 30_000 });

const h = vi.hoisted(() => {
    const state = {
        tablas: {} as Record<string, any[]>,
        errores: {} as Record<string, any>,
        updates: [] as { table: string; v: any }[],
        rpc: { data: null as any, error: null as any },
        rpcLlamadas: [] as any[],
    };
    function builder(table: string) {
        const filtros: ((f: any) => boolean)[] = [];
        let update: any = null;
        const b: any = {};
        b.select = () => b;
        b.eq = (c: string, v: any) => { filtros.push((f) => f[c] === v); return b; };
        b.neq = (c: string, v: any) => { filtros.push((f) => f[c] !== v); return b; };
        b.in = (c: string, vs: any[]) => { filtros.push((f) => vs.includes(f[c])); return b; };
        b.is = (c: string, v: any) => { filtros.push((f) => (f[c] ?? null) === v); return b; };
        b.order = () => b;
        b.limit = () => b;
        b.gte = (c: string, v: any) => { filtros.push((f) => String(f[c] ?? '') >= String(v)); return b; };
        b.update = (v: any) => { update = v; state.updates.push({ table, v }); return b; };
        const correr = () => {
            if (state.errores[table]) return { data: null, error: state.errores[table] };
            const filas = (state.tablas[table] ?? []).filter((f) => filtros.every((p) => p(f)));
            if (update) { for (const f of filas) Object.assign(f, update); return { data: filas.map((f) => ({ id: f.id })), error: null }; }
            return { data: filas, error: null };
        };
        b.maybeSingle = () => { const r = correr(); return Promise.resolve({ ...r, data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data }); };
        b.then = (res: any, rej: any) => Promise.resolve(correr()).then(res, rej);
        return b;
    }
    return {
        state,
        supabase: {
            from: (t: string) => builder(t),
            rpc: vi.fn(async (nombre: string, args: any) => { state.rpcLlamadas.push({ nombre, args }); return state.rpc; }),
        },
    };
});

vi.mock('../config/supabase', () => ({ supabase: h.supabase }));
vi.mock('./receipt-context.service', () => ({
    buildVerdictContext: vi.fn(async () => ({ registeredAccounts: ['3194505150'], restrictedAccounts: [{ value: '3204298969', onlyFor: ['inscripcion'] }], cuentasFueraDeSportmaps: [] })),
}));

import {
    motivoPorMonto, decidirConEsperado, opcionesDeMotivo, clasificarDestino, destinoExactoDelComprobante,
    crearCobroDesdeComprobante, anularCobroCreado, cobroDesdeComprobanteActivo, preciosDeMotivos, pendientesDelLead,
    textoDeCantidad,
    decidirMontoDeVenta, montoEsDeCobrosAbiertos, cobroAbiertoEquivalente, type ItemDeServicio,
    leadPorTelefono, conceptoDelCobroCreado, esValorMotivoElegido, preciosDeServicios, sePuedeCrearSoloPorMonto,
    type PrecioDeMotivo,
} from './wa-cobro-desde-comprobante.service';
import type { PagoPendiente } from './whatsapp-receipt-matching.service';

const PRUEBA: PrecioDeMotivo = { motivo: 'clase_prueba', monto: 15000, fuente: 'trial_price', fuenteId: null, etiqueta: 'Clase de prueba' };
const MATRICULA: PrecioDeMotivo = { motivo: 'inscripcion', monto: 310000, fuente: 'registration_fee', fuenteId: 'plan-1', etiqueta: 'Inscripción' };
const UNIFORMES: PrecioDeMotivo = { motivo: 'articulos', monto: 60000, fuente: 'merchandise_item', fuenteId: 'art-1', etiqueta: 'Uniformes' };
const CLINICA: PrecioDeMotivo = { motivo: 'clase_extra', monto: 300000, fuente: 'tournament_item', fuenteId: 'it-1', etiqueta: 'Clínica de armadores' };
const SEGURO_TORNEO: PrecioDeMotivo = { motivo: 'torneo', monto: 60000, fuente: 'tournament_item', fuenteId: 'it-2', etiqueta: 'Torneo relámpago' };

beforeEach(() => {
    h.state.tablas = {};
    h.state.errores = {};
    h.state.updates = [];
    h.state.rpc = { data: null, error: null };
    h.state.rpcLlamadas = [];
});

// Monster 2026-11-13: el vacacional tiene 4 opciones del MISMO ítem (1–4 semanas).
const VAC_3: PrecioDeMotivo = { motivo: 'vacacional', monto: 170000, fuente: 'tournament_item', fuenteId: 'vac-1', etiqueta: 'Vacacional — 3 semanas', opcion: '3' };
const VAC_4: PrecioDeMotivo = { motivo: 'vacacional', monto: 200000, fuente: 'tournament_item', fuenteId: 'vac-1', etiqueta: 'Vacacional — 4 semanas', opcion: '4' };

describe('motivoPorMonto: opciones del mismo servicio', () => {
    it('3 + 4 semanas del vacacional NO explican $370.000 (son alternativas del mismo ítem)', () => {
        expect(motivoPorMonto(370000, [PRUEBA, VAC_3, VAC_4, CLINICA])).toEqual({ tipo: 'ninguno' });
    });

    it('con la matrícula y los uniformes cargados, $370.000 sigue siendo matrícula + uniformes', () => {
        const r = motivoPorMonto(370000, [PRUEBA, VAC_3, VAC_4, MATRICULA, UNIFORMES]);
        expect(r.tipo).toBe('varios');
        expect((r as any).precios.map((p: PrecioDeMotivo) => p.motivo).sort()).toEqual(['articulos', 'inscripcion']);
    });

    it('servicios DISTINTOS sí pueden sumarse (vacacional + clínica)', () => {
        expect(motivoPorMonto(470000, [VAC_3, CLINICA])).toMatchObject({ tipo: 'varios' });
    });
});

describe('sePuedeCrearSoloPorMonto', () => {
    it('matrícula, uniformes y clase de prueba sí', () => {
        expect(sePuedeCrearSoloPorMonto([MATRICULA, UNIFORMES])).toBe(true);
        expect(sePuedeCrearSoloPorMonto([PRUEBA])).toBe(true);
    });

    it('un servicio nunca (vacacional, clínica, torneo), ni mezclado con otros', () => {
        expect(sePuedeCrearSoloPorMonto([VAC_3])).toBe(false);
        expect(sePuedeCrearSoloPorMonto([CLINICA])).toBe(false);
        expect(sePuedeCrearSoloPorMonto([SEGURO_TORNEO])).toBe(false);
        expect(sePuedeCrearSoloPorMonto([MATRICULA, VAC_3])).toBe(false);
    });

    it('vacío: no', () => {
        expect(sePuedeCrearSoloPorMonto([])).toBe(false);
    });
});

describe('motivoPorMonto (pura)', () => {
    const precios = [PRUEBA, MATRICULA, UNIFORMES, CLINICA];

    it('un solo precio con ese monto (±$1)', () => {
        expect(motivoPorMonto(310000, precios)).toEqual({ tipo: 'uno', precio: MATRICULA });
        expect(motivoPorMonto(60000.4, precios)).toEqual({ tipo: 'uno', precio: UNIFORMES });
        expect(motivoPorMonto(15001, precios)).toEqual({ tipo: 'uno', precio: PRUEBA });
    });

    it('370.000 = matrícula + uniformes (única combinación)', () => {
        const r = motivoPorMonto(370000, precios);
        expect(r.tipo).toBe('varios');
        expect((r as any).precios.map((p: PrecioDeMotivo) => p.motivo).sort()).toEqual(['articulos', 'inscripcion']);
    });

    it('hasta 3 precios; con 4 no se busca', () => {
        expect(motivoPorMonto(385000, precios)).toMatchObject({ tipo: 'varios' }); // 310 + 60 + 15
        expect(motivoPorMonto(685000, precios)).toEqual({ tipo: 'ninguno' }); // los 4
    });

    it('ambiguo: dos precios iguales, o dos sumas distintas', () => {
        expect(motivoPorMonto(60000, [...precios, SEGURO_TORNEO])).toMatchObject({ tipo: 'ambiguo' });
        expect(motivoPorMonto(75000, [PRUEBA, UNIFORMES, SEGURO_TORNEO])).toMatchObject({ tipo: 'ambiguo' });
    });

    it('nunca propone si el monto es una cuota de la familia', () => {
        expect(motivoPorMonto(180000, [...precios, { ...UNIFORMES, monto: 180000 }], { cuotas: [180000] })).toEqual({ tipo: 'es_cuota' });
    });

    it('sin monto, monto que no calza, o abonos en una suma: ninguno', () => {
        expect(motivoPorMonto(null, precios)).toEqual({ tipo: 'ninguno' });
        expect(motivoPorMonto(55000, precios)).toEqual({ tipo: 'ninguno' });
        const abono: PrecioDeMotivo = { ...CLINICA, monto: 150000, esAbono: true };
        expect(motivoPorMonto(150000, [abono])).toEqual({ tipo: 'uno', precio: abono });
        expect(motivoPorMonto(165000, [abono, PRUEBA])).toEqual({ tipo: 'ninguno' });
    });
});

// 2026-11-16: «matrícula + 2 camisetas» o «3 camisetas» en un solo comprobante. La base no admite
// dos cobros del mismo artículo con un comprobante, así que NO se crea: va a la escuela con la propuesta.
describe('motivoPorMonto: N × un mismo artículo (con_cantidad)', () => {
    const CAMISETA: PrecioDeMotivo = { motivo: 'articulos', monto: 30000, fuente: 'merchandise_item', fuenteId: 'art-2', etiqueta: 'Camiseta de entrenamiento' };
    const precios = [PRUEBA, MATRICULA, CAMISETA, CLINICA];

    it('matrícula + 2 × camiseta → con_cantidad, con la propuesta escrita', () => {
        const r = motivoPorMonto(370000, precios);
        expect(r).toEqual({ tipo: 'con_cantidad', base: MATRICULA, articulo: CAMISETA, cantidad: 2 });
        expect(textoDeCantidad(r as any)).toBe('matrícula ($310.000) + 2 × Camiseta de entrenamiento ($30.000 c/u)');
    });

    it('N × un artículo sin matrícula, de 2 a 4; 5 ya no', () => {
        expect(motivoPorMonto(60000, precios)).toEqual({ tipo: 'con_cantidad', base: null, articulo: CAMISETA, cantidad: 2 });
        expect(motivoPorMonto(120000, precios)).toMatchObject({ tipo: 'con_cantidad', base: null, cantidad: 4 });
        expect(textoDeCantidad(motivoPorMonto(90000, precios) as any)).toBe('3 × Camiseta de entrenamiento ($30.000 c/u)');
        expect(motivoPorMonto(150000, precios)).toEqual({ tipo: 'ninguno' });
        expect(motivoPorMonto(460000, precios)).toEqual({ tipo: 'ninguno' }); // matrícula + 5
    });

    it('no cambia lo que ya se resolvía: un precio, una suma de precios distintos, una cuota', () => {
        expect(motivoPorMonto(30000, precios)).toEqual({ tipo: 'uno', precio: CAMISETA });
        expect(motivoPorMonto(340000, precios)).toMatchObject({ tipo: 'varios' }); // matrícula + 1 camiseta
        // $60.000 es el precio de los uniformes: gana el precio exacto, no «2 × camiseta».
        expect(motivoPorMonto(60000, [...precios, UNIFORMES])).toEqual({ tipo: 'uno', precio: UNIFORMES });
        expect(motivoPorMonto(60000, precios, { cuotas: [60000] })).toEqual({ tipo: 'es_cuota' });
    });

    it('solo artículos: un servicio o la clase de prueba nunca se multiplican', () => {
        expect(motivoPorMonto(600000, [CLINICA, MATRICULA])).toEqual({ tipo: 'ninguno' });
        expect(motivoPorMonto(30000, [PRUEBA, MATRICULA])).toEqual({ tipo: 'ninguno' });
    });

    it('dos artículos del mismo precio no dicen cuál es: ninguno (sigue el camino de hoy)', () => {
        const PANTALONETA: PrecioDeMotivo = { ...CAMISETA, fuenteId: 'art-3', etiqueta: 'Pantaloneta' };
        expect(motivoPorMonto(90000, [MATRICULA, CAMISETA, PANTALONETA])).toEqual({ tipo: 'ninguno' });
    });
});

describe('decidirConEsperado (pura)', () => {
    const lead = { motivo: 'clase_prueba' as const, monto: 15000, leadId: 'lead-1', childId: null };
    const PEND: PagoPendiente = { id: 'p-cp', amount: 15000, concept: 'Clase de prueba — Mariana', due_date: null, child_id: null, atleta: null, categoria: 'clase_prueba' };

    it('prospecto: monto y destino exacto → crear', () => {
        expect(decidirConEsperado(lead, 15000, 'exacta', [])).toEqual({ tipo: 'crear' });
    });

    it('prospecto: monto distinto → a la escuela, sin crear', () => {
        expect(decidirConEsperado(lead, 20000, 'exacta', [])).toEqual({ tipo: 'a_la_escuela', razon: 'monto' });
        expect(decidirConEsperado(lead, null, 'exacta', [])).toEqual({ tipo: 'a_la_escuela', razon: 'monto' });
    });

    it('prospecto: destino sin leer, sin cuentas, enmascarado, restringido o ajeno → a la escuela', () => {
        for (const d of [null, 'enmascarada', 'restringida', 'ajena', 'fuera'] as const) {
            expect(decidirConEsperado(lead, 15000, d, [])).toEqual({ tipo: 'a_la_escuela', razon: 'destino' });
        }
    });

    it('prospecto con el cobro ya creado (pendiente): se aplica a ese', () => {
        expect(decidirConEsperado(lead, 15000, 'exacta', [PEND])).toEqual({ tipo: 'aplicar_existente', pago: PEND });
        expect(decidirConEsperado(lead, 20000, 'exacta', [{ ...PEND, amount: 20000 }]))
            .toMatchObject({ tipo: 'aplicar_existente' });
        expect(decidirConEsperado(lead, 15000, 'exacta', [{ ...PEND, amount: 18000 }]))
            .toEqual({ tipo: 'a_la_escuela', razon: 'cobro_distinto' });
    });

    it('familia: si no calza, sigue (puede ser la mensualidad)', () => {
        const fam = { motivo: 'inscripcion' as const, monto: 310000, leadId: null, childId: 'c1' };
        expect(decidirConEsperado(fam, 310000, null, [])).toEqual({ tipo: 'crear' });
        expect(decidirConEsperado(fam, 180000, 'exacta', [])).toEqual({ tipo: 'seguir' });
        const insc: PagoPendiente = { id: 'p-i', amount: 310000, concept: 'Inscripción', due_date: null, child_id: 'c1', atleta: 'Laura', categoria: 'inscripcion' };
        expect(decidirConEsperado(fam, 310000, 'ajena', [insc])).toEqual({ tipo: 'aplicar_existente', pago: insc });
    });
});

describe('opcionesDeMotivo y valores (puras)', () => {
    it('los 2 motivos más cercanos al monto + «Otro»', () => {
        const o = opcionesDeMotivo([PRUEBA, MATRICULA, UNIFORMES, CLINICA], 55000);
        expect(o.map((x) => x.etiqueta)).toEqual(['Uniformes', 'Clase de prueba', 'Otro']);
        expect(o[0].valor).toMatchObject({ motivo: 'articulos', fuente: 'merchandise_item', fuenteId: 'art-1', monto: 60000 });
        expect(o[2]).toEqual({ n: 3, etiqueta: 'Otro', valor: 'otro' });
        expect(esValorMotivoElegido(o[0].valor)).toBe(true);
        expect(esValorMotivoElegido('inscripcion')).toBe(false);
        expect(opcionesDeMotivo([])).toEqual([]);
    });

    it('concepto del cobro creado', () => {
        expect(conceptoDelCobroCreado(PRUEBA, 'Mariana Ruiz')).toBe('Clase de prueba — Mariana Ruiz');
        expect(conceptoDelCobroCreado(CLINICA, null)).toBe('Clínica de armadores');
    });
});

describe('destino', () => {
    it('clasificarDestino (pura): exacta, enmascarada, restringida, ajena, sin cuentas', () => {
        const c = { generales: ['3194505150', '478170006942'], restringidas: ['3204298969'], fuera: [] };
        expect(clasificarDestino('3194505150', c)).toBe('exacta');
        expect(clasificarDestino('****6942', c)).toBe('enmascarada');
        expect(clasificarDestino('3204298969', c)).toBe('restringida');
        expect(clasificarDestino('3001112222', c)).toBe('ajena');
        expect(clasificarDestino(null, c)).toBeNull();
        expect(clasificarDestino('3194505150', { generales: [], restringidas: [], fuera: [] })).toBeNull();
    });

    it('con el contexto de la escuela, y «+57 …» cuenta como exacto', async () => {
        expect(await destinoExactoDelComprobante('school-1', { destination: '+57 319 450 5150' })).toBe('exacta');
        expect(await destinoExactoDelComprobante('school-1', { destination: null })).toBeNull();
    });
});

describe('lecturas y la RPC', () => {
    it('interruptor: true solo si la columna lo dice; sin columna, false', async () => {
        h.state.tablas.school_settings = [{ school_id: 's1', wa_cobro_desde_comprobante: true }];
        expect(await cobroDesdeComprobanteActivo('s1')).toBe(true);
        expect(await cobroDesdeComprobanteActivo('s2')).toBe(false);
        h.state.errores.school_settings = { code: '42703', message: 'column does not exist' };
        expect(await cobroDesdeComprobanteActivo('s1')).toBe(false);
    });

    it('precios: clase de prueba solo para un prospecto, inscripción del plan, artículos y servicios vigentes', async () => {
        h.state.tablas = {
            school_trial_class_settings: [{ school_id: 's1', trial_price: 15000 }],
            offering_plans: [
                { id: 'plan-1', school_id: 's1', is_active: true, registration_fee: 310000 },
                { id: 'plan-2', school_id: 's1', is_active: true, registration_fee: 310000 },
            ],
            school_merchandise_items: [{ id: 'art-1', school_id: 's1', active: true, name: 'Uniformes', price: 60000, price_by_size: { S: 55000, M: 60000 } }],
            school_tournament_items: [
                { id: 'it-1', school_id: 's1', active: true, event_id: null, name: 'Clínica de armadores', kind: 'clase_extra', price: 300000, starts_at: '2099-11-21T13:00:00Z' },
                { id: 'it-viejo', school_id: 's1', active: true, event_id: null, name: 'Torneo pasado', kind: 'torneo', price: 50000, starts_at: '2020-01-01T00:00:00Z' },
            ],
        };
        const prospecto = await preciosDeMotivos('s1', { leadId: 'lead-1' });
        expect(prospecto.map((p) => `${p.motivo}:${p.monto}`).sort()).toEqual([
            'articulos:55000', 'articulos:60000', 'clase_extra:300000', 'clase_prueba:15000', 'inscripcion:310000',
        ]);
        const familia = await preciosDeMotivos('s1', { childId: 'c1' }, { motivos: ['inscripcion', 'clase_prueba'] });
        expect(familia).toEqual([{ motivo: 'inscripcion', monto: 310000, fuente: 'registration_fee', fuenteId: 'plan-1', etiqueta: 'Inscripción' }]);
    });

    it('convocatorias (solo de la escuela): no entran a los precios; $145.000 de una familia no se cruza con ellas', async () => {
        const op = (clave: string, precio: number) => ({ clave, etiqueta: clave, precio, solo_escuela: true });
        h.state.tablas = {
            school_tournament_items: [
                { id: 'conv-suba', school_id: 's1', active: true, event_id: null, name: 'Convocatoria Sede Suba', kind: 'otro', price: 145000,
                    ends_at: '2099-01-31T00:00:00Z', opciones: [op('pago_completo', 145000), op('cyber_lunes', 130500)] },
                { id: 'it-1', school_id: 's1', active: true, event_id: null, name: 'Clínica', kind: 'clase_extra', price: 300000, starts_at: '2099-11-21T13:00:00Z' },
            ],
        };
        const precios = await preciosDeMotivos('s1', { childId: 'c1' });
        expect(precios.map((p) => p.fuenteId)).toEqual(['it-1']);
        expect(motivoPorMonto(145000, precios)).toEqual({ tipo: 'ninguno' });
        expect(motivoPorMonto(130500, precios)).toEqual({ tipo: 'ninguno' });
    });

    it('inscripción: si los planes tienen valores distintos y el deportista no tiene plan, no se adivina', async () => {
        h.state.tablas.offering_plans = [
            { id: 'p1', school_id: 's1', is_active: true, registration_fee: 310000 },
            { id: 'p2', school_id: 's1', is_active: true, registration_fee: 250000 },
        ];
        expect(await preciosDeMotivos('s1', { leadId: 'l' }, { motivos: ['inscripcion'] })).toEqual([]);
        h.state.tablas.enrollments = [{ school_id: 's1', status: 'active', child_id: 'c1', offering_plan_id: 'p2' }];
        expect((await preciosDeMotivos('s1', { childId: 'c1' }, { motivos: ['inscripcion'] })).map((p) => p.fuenteId)).toEqual(['p2']);
    });

    it('servicios: pasados o de un evento no se ofrecen (pura)', () => {
        const r = preciosDeServicios([
            { id: 'a', name: 'Vacacional', kind: 'vacacional', price: 100000, ends_at: '2099-12-10T00:00:00Z' },
            { id: 'b', name: 'Evento', kind: 'torneo', price: 80000, event_id: 'ev-1' },
            { id: 'c', name: 'Raro', kind: 'desconocido', price: 10000 },
        ], { ahora: Date.parse('2026-10-30T12:00:00Z') });
        expect(r.map((p) => `${p.fuenteId}:${p.motivo}`)).toEqual(['a:vacacional', 'c:otro']);
    });

    it('crear: manda el contrato exacto de la RPC y lee su respuesta', async () => {
        h.state.rpc = { data: { ok: true, payment_id: 'pay-1', precio: 15000, es_abono: false, ya_existia: false, concepto: 'Clase de prueba — Mariana' }, error: null };
        const r = await crearCobroDesdeComprobante({
            schoolId: 's1', queueId: 'q1', categoria: 'clase_prueba', monto: 15000, fuente: 'trial_price', fuenteId: null,
            leadId: 'lead-1', concepto: 'Clase de prueba — Mariana', conceptoEsperadoId: 'e1', telefono: '573194505150',
        });
        expect(r).toEqual({ ok: true, paymentId: 'pay-1', precio: 15000, esAbono: false, yaExistia: false, concepto: 'Clase de prueba — Mariana' });
        expect(h.state.rpcLlamadas[0]).toEqual({
            nombre: 'wa_crear_cobro_desde_comprobante',
            args: {
                p_school_id: 's1', p_queue_id: 'q1', p_categoria: 'clase_prueba', p_monto: 15000, p_fuente: 'trial_price',
                p_fuente_id: null, p_child_id: null, p_unregistered_id: null, p_signup_lead_id: 'lead-1',
                p_concepto: 'Clase de prueba — Mariana', p_concepto_esperado_id: 'e1', p_opcion: null, p_telefono: '573194505150',
            },
        });
    });

    it('crear: código de la base, RPC sin aplicar o dos dueños → ok:false, nunca lanza', async () => {
        h.state.rpc = { data: { ok: false, codigo: 'ya_tiene_cobro', payment_id: 'pay-0' }, error: null };
        const base = { schoolId: 's1', queueId: 'q1', categoria: 'clase_prueba' as const, monto: 15000, fuente: 'trial_price' as const, fuenteId: null, concepto: 'x' };
        expect(await crearCobroDesdeComprobante({ ...base, leadId: 'l' })).toEqual({ ok: false, codigo: 'ya_tiene_cobro', paymentId: 'pay-0' });
        h.state.rpc = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
        expect(await crearCobroDesdeComprobante({ ...base, leadId: 'l' })).toEqual({ ok: false, codigo: 'migracion_pendiente' });
        expect(await crearCobroDesdeComprobante({ ...base, leadId: 'l', childId: 'c' })).toEqual({ ok: false, codigo: 'datos_invalidos' });
    });

    it('anular: solo un cobro que creó el asistente y sigue pendiente', async () => {
        h.state.tablas.wa_cobros_desde_comprobante = [{ payment_id: 'pay-1' }];
        h.state.tablas.payments = [{ id: 'pay-1', status: 'pending' }, { id: 'pay-2', status: 'pending' }];
        expect(await anularCobroCreado('pay-2')).toBe(false);
        expect(await anularCobroCreado('pay-1')).toBe(true);
        expect(h.state.tablas.payments[0].status).toBe('cancelled');
        expect(h.state.tablas.payments[1].status).toBe('pending');
    });

    it('prospecto: sus cobros pendientes y el lead por teléfono', async () => {
        h.state.tablas.payments = [
            { id: 'p1', school_id: 's1', signup_lead_id: 'lead-1', status: 'pending', amount: 15000, concept: 'Clase de prueba — Mariana', payment_category: 'clase_prueba' },
            { id: 'p2', school_id: 's1', signup_lead_id: 'lead-1', status: 'paid', amount: 15000 },
        ];
        expect(await pendientesDelLead('s1', 'lead-1')).toEqual([
            { id: 'p1', amount: 15000, concept: 'Clase de prueba — Mariana', due_date: null, child_id: null, atleta: null, categoria: 'clase_prueba' },
        ]);
        h.state.tablas.school_signup_leads = [
            { id: 'lead-x', school_id: 's1', phone: '3194505150', status: 'discarded', full_name: 'Descartada' },
            { id: 'lead-1', school_id: 's1', phone: '3194505150', status: 'contacted', full_name: 'Mariana Ruiz' },
        ];
        expect(await leadPorTelefono('s1', '573194505150')).toEqual({ id: 'lead-1', nombre: 'Mariana Ruiz', status: 'contacted' });
        expect(await leadPorTelefono('s1', '573000000000')).toBeNull();
    });
});

// ─── Auditoría Monster 19-20 nov 2026 (nombres inventados) ──────────────────

describe('un pago de lo de siempre no se toma por un servicio ni duplica cobros', () => {
    const CLINICA_ITEM: ItemDeServicio = {
        id: 'it-1', name: 'Clínica de armadores', kind: 'clase_extra', price: 350000, allow_installments: true, abono_minimo_pct: 40,
    };
    const AHORA_T = Date.parse('2026-11-12T15:00:00Z');
    const MENSUALIDAD = { amount: 145000 };

    it('un abono válido de la clínica por el MISMO valor de la mensualidad abierta NO crea el cobro de la clínica', () => {
        // Sin saber de los cobros abiertos, 145.000 es un abono válido (40 % de 350.000 = 140.000).
        expect(decidirMontoDeVenta(145000, CLINICA_ITEM, { ahora: AHORA_T }).tipo).toBe('abono');
        const d = decidirMontoDeVenta(145000, CLINICA_ITEM, { ahora: AHORA_T, abiertos: [MENSUALIDAD] });
        expect(d.tipo).toBe('no_cuadra');
        expect((d as any).esDeCobroAbierto).toBe(true);
    });

    it('el precio COMPLETO del servicio se respeta aunque coincida con algún cobro abierto', () => {
        expect(decidirMontoDeVenta(350000, CLINICA_ITEM, { ahora: AHORA_T, abiertos: [{ amount: 350000 }] }).tipo).toBe('completo');
    });

    it('montoEsDeCobrosAbiertos: uno, con pronto pago, o la suma de 2–3 cobros', () => {
        expect(montoEsDeCobrosAbiertos(145000, [MENSUALIDAD])).toBe(true);
        expect(montoEsDeCobrosAbiertos(137750, [{ amount: 145000, descuento: 7250 }])).toBe(true);
        expect(montoEsDeCobrosAbiertos(250000, [{ amount: 85000 }, { amount: 165000 }])).toBe(true);
        expect(montoEsDeCobrosAbiertos(250000, [{ amount: 85000 }, { amount: 100000 }])).toBe(false);
        expect(montoEsDeCobrosAbiertos(null, [MENSUALIDAD])).toBe(false);
        expect(montoEsDeCobrosAbiertos(145000, [])).toBe(false);
    });

    it('decidirConEsperado: con un esperado de clínica y un monto que es la mensualidad abierta, NO crea: sigue el camino de familia', () => {
        const esperado = { motivo: 'clase_extra' as const, monto: 250000, leadId: null, childId: 'c1' };
        const mensualidad: PagoPendiente = { id: 'p1', amount: 250000, concept: 'Mensualidad 11/2026 - Ana Prueba', due_date: '2026-11-05', child_id: 'c1', atleta: 'Ana Prueba', categoria: 'mensualidad' };
        // Antes: montoOk y ningún cobro de la clínica → 'crear' (cobro falso de $250.000).
        expect(decidirConEsperado(esperado, 250000, 'exacta', [mensualidad]).tipo).toBe('seguir');
        expect(decidirConEsperado(esperado, 250000, 'exacta', []).tipo).toBe('crear');
    });

    it('decidirConEsperado: la suma de torneo + mensualidad abiertos tampoco crea una clínica', () => {
        const esperado = { motivo: 'clase_extra' as const, monto: 250000, leadId: null, childId: 'c1' };
        const abiertos: PagoPendiente[] = [
            { id: 'a', amount: 85000, concept: 'Torneo Copa Ficticia', due_date: '2026-11-05', child_id: 'c1', atleta: 'Ana Prueba', categoria: 'torneo' },
            { id: 'b', amount: 165000, concept: 'Mensualidad 11/2026 - Ana Prueba', due_date: '2026-11-05', child_id: 'c1', atleta: 'Ana Prueba', categoria: 'mensualidad' },
        ];
        expect(decidirConEsperado(esperado, 250000, 'exacta', abiertos).tipo).toBe('seguir');
    });

    it('crear: ya hay un cobro abierto equivalente del mismo dueño y servicio → ya_tiene_cobro, sin llamar a la RPC', async () => {
        h.state.tablas.payments = [
            { id: 'dup-1', school_id: 's1', payment_category: 'torneo', status: 'pending', amount: 85000, amount_paid: 0, child_id: 'c1', created_at: new Date().toISOString() },
        ];
        const r = await crearCobroDesdeComprobante({
            schoolId: 's1', queueId: 'q9', categoria: 'torneo', monto: 85000, fuente: 'tournament_item', fuenteId: 'it-2',
            childId: 'c1', concepto: 'Torneo Copa Ficticia — Ana Prueba',
        });
        expect(r).toEqual({ ok: false, codigo: 'ya_tiene_cobro', paymentId: 'dup-1' });
        expect(h.state.rpcLlamadas).toHaveLength(0);
    });

    it('crear: otro torneo del mismo precio (otra fuente), o el cobro que creó esta misma fila, sí pasan a la RPC', async () => {
        h.state.tablas.payments = [
            { id: 'otro', school_id: 's1', payment_category: 'torneo', status: 'pending', amount: 85000, amount_paid: 0, child_id: 'c1', created_at: new Date().toISOString() },
        ];
        h.state.tablas.wa_cobros_desde_comprobante = [{ payment_id: 'otro', queue_id: 'q-viejo', fuente: 'tournament_item', fuente_id: 'it-OTRO' }];
        h.state.rpc = { data: { ok: true, payment_id: 'nuevo', precio: 85000, es_abono: false, ya_existia: false }, error: null };
        const base = { schoolId: 's1', categoria: 'torneo' as const, monto: 85000, fuente: 'tournament_item' as const, childId: 'c1', concepto: null };
        expect((await crearCobroDesdeComprobante({ ...base, queueId: 'q10', fuenteId: 'it-2' })).ok).toBe(true);
        // El cobro ya lo creó ESTA fila: responde la RPC (idempotente), no el guard.
        h.state.tablas.wa_cobros_desde_comprobante = [{ payment_id: 'otro', queue_id: 'q10', fuente: 'tournament_item', fuente_id: 'it-2' }];
        expect(await cobroAbiertoEquivalente({ ...base, queueId: 'q10', fuenteId: 'it-2' })).toBeNull();
    });

    it('crear: un cobro ya pagado o de otro dueño no bloquea (la renovación y otros hijos pasan)', async () => {
        h.state.tablas.payments = [
            { id: 'pagado', school_id: 's1', payment_category: 'torneo', status: 'paid', amount: 85000, amount_paid: 85000, child_id: 'c1', created_at: new Date().toISOString() },
            { id: 'hermano', school_id: 's1', payment_category: 'torneo', status: 'pending', amount: 85000, amount_paid: 0, child_id: 'c2', created_at: new Date().toISOString() },
        ];
        expect(await cobroAbiertoEquivalente({
            schoolId: 's1', queueId: 'q11', categoria: 'torneo', monto: 85000, fuente: 'tournament_item', fuenteId: 'it-2', childId: 'c1', concepto: null,
        })).toBeNull();
    });
});
