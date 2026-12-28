/**
 * Bandeja de comprobantes y dinero de WhatsApp (informe 2026-10-13, §5 y §6).
 * Datos inventados.
 *
 *  1. Huellas en las filas de la recuperación + enlace por referencia alternativa.
 *  2. «El más antiguo»: la MISMA función en el worker y en la recuperación.
 *  3. Excedente: recargo del link = pago completo; suma exacta = varios cobros;
 *     de más = saldo a favor; de menos = como antes.
 *  4. Cuentas «por fuera de SportMaps»: no se ofrecen y quedan informativas.
 *  5. Atleta adulto con su número: identificado.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mock de supabase: tablas configurables y registro de filtros ────────────
const tablas: Record<string, any[]> = {};
const filtros: { table: string; op: string; args: any[] }[] = [];
const rpcs: { name: string; args: any }[] = [];
let rpcRespuesta: Record<string, any> = {};

function chain(table: string) {
    const c: any = {};
    const anota = (op: string) => (...args: any[]) => { filtros.push({ table, op, args }); return c; };
    for (const op of ['select', 'eq', 'in', 'or', 'is', 'not', 'gte', 'lte', 'neq', 'limit', 'order', 'update']) c[op] = anota(op);
    const res = () => ({ data: tablas[table] ?? [], error: null });
    c.maybeSingle = () => Promise.resolve({ data: (tablas[table] ?? [])[0] ?? null, error: null });
    c.single = c.maybeSingle;
    c.then = (ok: any, ko: any) => Promise.resolve(res()).then(ok, ko);
    return c;
}

vi.mock('../config/supabase', () => ({
    supabase: {
        from: (t: string) => chain(t),
        rpc: (name: string, args: any) => {
            rpcs.push({ name, args });
            return Promise.resolve(rpcRespuesta[name] ?? { data: null, error: null });
        },
    },
}));

import {
    decidirCobroPorTexto, leerTextosDelComprobante, elMasAntiguoDelMismoDeportista, montosConRecargo,
} from './whatsapp-cobro-por-texto.service';
import {
    referenciasDelComprobante, huellasDelComprobante, montoEsperado, textoExcedente, cargarRecargos,
    cubrirCobrosConComprobante, ordenarDelMasAntiguo,
} from './whatsapp-excedente.service';
import {
    decidirRecuperacion, cierreDeFila, filtroDeFamilia, identificarFamilia, type PagoRegistrado,
} from './whatsapp-recuperacion.service';
import {
    huellasDeFila, filasParaAutocierrePorDecision, clasificarFila, type FilaConEnlace, type PagoDecidible,
} from './whatsapp-bandeja.service';
import { parseCuentasDePago, linkDePago } from './payment-accounts';
import { pagosPendientesDe, type PagoPendiente } from './whatsapp-receipt-matching.service';

beforeEach(() => {
    for (const k of Object.keys(tablas)) delete tablas[k];
    filtros.length = 0;
    rpcs.length = 0;
    rpcRespuesta = {};
});

const OCR = {
    amount: 150000, currency: 'COP', date: '2026-10-04', time: '10:00', bank: 'Nequi', reference: 'M7654321',
    destination: '3001112222', destinationName: null, originName: null, isReceipt: true, isTransactionList: false,
    missingFields: [], provider: 'test', rawText: 'Nequi\nRecibo M7654321\nAprob. 998877\nValor $150.000',
};
const P = (id: string, amount: number, due: string, child = 'child-1'): PagoPendiente => ({
    id, amount, concept: `Mensualidad ${due.slice(5, 7)}/2026`, due_date: due, child_id: child, atleta: null,
});
const base = {
    familia: { tipo: 'identificado', parentId: 'parent-1' } as const,
    ocr: OCR, destinoDeLaEscuela: true, yaUsadoEn: null, pagadosQueCubren: [] as PagoRegistrado[],
};

// ─── 1. Huellas ──────────────────────────────────────────────────────────────

describe('1. huellas de la recuperación y referencias alternativas', () => {
    it('referenciasDelComprobante: la del OCR y las etiquetadas («Recibo», «Aprob.»), cruda y normalizada', () => {
        const refs = referenciasDelComprobante({ reference: 'M76-54321', rawText: 'Recibo M7654321 · Aprob. 998877 · OK' });
        expect(refs).toEqual(expect.arrayContaining(['M76-54321', 'M7654321', '998877']));
        expect(refs).not.toContain('OK');
    });

    it('no toma palabras sin dígitos ni números cortos', () => {
        expect(referenciasDelComprobante({ reference: 'Nequi', rawText: 'Aprobación: 123 · Referencia: ABCDEF' })).toEqual([]);
    });

    it('cierreDeFila guarda pregunta_ocr con sha, monto, referencia y referencias (también al buzón)', () => {
        const ahora = '2026-10-13T12:00:00Z';
        const enRevision = cierreDeFila({ decision: 'en_revision', motivo: 'x', ocr: OCR as any, sha: 'sha-1', pago: P('a', 150000, '2026-10-05') }, ahora)!;
        expect(enRevision.pregunta_ocr).toMatchObject({
            sha: 'sha-1', ocr: { amount: 150000, reference: 'M7654321', destination: '3001112222' },
        });
        expect((enRevision.pregunta_ocr as any).referencias).toEqual(expect.arrayContaining(['M7654321', '998877']));
        // Sin el texto crudo del comprobante.
        expect(JSON.stringify(enRevision.pregunta_ocr)).not.toContain('Valor $150.000');

        const buzon = cierreDeFila({ decision: 'varios_cobros', motivo: 'x', ocr: OCR as any, sha: 'sha-2' }, ahora)!;
        expect(buzon).toMatchObject({ status: 'ignored', result_type: 'escalated' });
        expect((buzon.pregunta_ocr as any).sha).toBe('sha-2');

        const sinLectura = cierreDeFila({ decision: 'archivo_no_disponible', motivo: 'x', ocr: null }, ahora)!;
        expect(sinLectura.pregunta_ocr).toBeUndefined();
    });

    it('autocierre: enlaza por la referencia ALTERNATIVA del comprobante, solo por igualdad exacta', () => {
        const fila: FilaConEnlace = {
            id: 'f1', status: 'ignored', error_message: 'recuperado: varios_cobros — x', created_at: '2026-10-10T10:00:00Z',
            pregunta_ocr: huellasDelComprobante({ sha: null, ocr: OCR as any }),
        };
        expect(huellasDeFila(fila).referencias).toContain('998877');
        const pago = (ref: string): PagoDecidible => ({
            id: `p-${ref}`, school_id: 's1', status: 'paid', concept: 'Oct', ocr_reference: ref,
            approved_at: '2026-10-11T10:00:00Z',
        });
        expect(filasParaAutocierrePorDecision('s1', [fila], [pago('998877')])).toHaveLength(1);
        expect(filasParaAutocierrePorDecision('s1', [fila], [pago('99887')])).toHaveLength(0);
        expect(filasParaAutocierrePorDecision('s1', [fila], [pago('9988770')])).toHaveLength(0);
    });

    it('(auditoría 7) autocierre: la norm guardada con la normalización VIEJA (puntos, barras) también enlaza; ambos lados normalizados', () => {
        const fila: FilaConEnlace = {
            id: 'f2', status: 'ignored', error_message: 'recuperado: varios_cobros — x', created_at: '2026-10-10T10:00:00Z',
            pregunta_ocr: { sha: null, ocr: { reference: 'A71REF445566' }, referencias: ['A71REF445566'] },
        };
        const conNorm = (norm: string): PagoDecidible => ({
            id: `n-${norm}`, school_id: 's1', status: 'paid', concept: 'Oct', ocr_reference: null, receipt_reference_norm: norm,
            approved_at: '2026-10-11T10:00:00Z',
        } as PagoDecidible);
        expect(filasParaAutocierrePorDecision('s1', [fila], [conNorm('A71.REF/445566')])).toHaveLength(1);
        expect(filasParaAutocierrePorDecision('s1', [fila], [conNorm('A71REF445567')])).toHaveLength(0);
        // Referencias de menos de 6 caracteres no enlazan nada.
        const corta: FilaConEnlace = { ...fila, id: 'f3', pregunta_ocr: { sha: null, ocr: { reference: 'AB-12' }, referencias: ['AB-12'] } };
        expect(filasParaAutocierrePorDecision('s1', [corta], [conNorm('AB12')])).toHaveLength(0);
    });

    it('huellasDeFila conserva la referencia principal y suma las alternativas sin repetir', () => {
        const h = huellasDeFila({ id: 'x', status: 'failed', error_message: null, pregunta_ocr: { sha: 's', ocr: { reference: 'R111111' }, referencias: ['R111111', 'A222222', 7] } });
        expect(h).toEqual({ sha: 's', referencia: 'R111111', referencias: ['R111111', 'A222222'] });
    });
});

// ─── 2. El más antiguo ───────────────────────────────────────────────────────

describe('2. «el más antiguo»: una sola regla para el worker y la recuperación', () => {
    const sep = P('sep', 150000, '2026-09-05');
    const oct = P('oct', 150000, '2026-10-05');

    it('elMasAntiguoDelMismoDeportista: el de vencimiento más viejo; de deportistas distintos, null', () => {
        expect(elMasAntiguoDelMismoDeportista([oct, sep])?.id).toBe('sep');
        expect(elMasAntiguoDelMismoDeportista([oct, P('x', 150000, '2026-09-05', 'child-2')])).toBeNull();
        expect(elMasAntiguoDelMismoDeportista([])).toBeNull();
    });

    it('(2026-11-27) ninguno elige «el más antiguo» en silencio: el worker pregunta y la recuperación va al buzón', () => {
        const rec = decidirRecuperacion({ ...base, pendientes: [oct, sep] });
        const worker = decidirCobroPorTexto({
            pendientes: [sep, oct], parciales: [], monto: 150000,
            lectura: leerTextosDelComprobante(null, [], [sep, oct]), permiteAbonos: false,
        });
        expect(rec).toMatchObject({ decision: 'varios_cobros' });
        expect(worker).toMatchObject({ tipo: 'preguntar' });
    });
});

// ─── 3. Excedente ────────────────────────────────────────────────────────────

describe('3. excedente', () => {
    const oct = P('oct', 150000, '2026-10-05');
    const nov = P('nov', 150000, '2026-11-05');
    const decidir = (pendientes: PagoPendiente[], monto: number | null, recargos?: Map<string, number[]>, permiteAbonos = false) =>
        decidirCobroPorTexto({
            pendientes, parciales: [], monto, recargos, permiteAbonos,
            lectura: leerTextosDelComprobante(null, [], pendientes),
        });

    it('montosConRecargo: gross del enlace y cobro × (1 + fee del ENLACE); nunca el cobro mismo', () => {
        expect(montosConRecargo(150000, [{ gross_amount: 157500, base_amount: 150000, fee_pct: 5 }])).toEqual([157500]);
        // Hoy la escuela cobra 0 %, pero el enlace viejo se firmó al 5 %.
        expect(montosConRecargo(150000, [{ gross_amount: 150000, base_amount: 150000, fee_pct: 0 }])).toEqual([]);
        expect(montosConRecargo(150000, [{ gross_amount: null, fee_pct: 3 }])).toEqual([154500]);
    });

    it('mora (2026-10-14): un enlace de ANTES de la mora no vuelve pago completo el monto viejo', () => {
        // Cobro de 150.000 + 10.000 de mora = 160.000; el enlace se creó con base 150.000 al 5 %.
        const viejo = { gross_amount: 157500, base_amount: 150000, fee_pct: 5 };
        // Solo vale el cobro ACTUAL × (1 + fee del enlace); ni 157.500 ni base × fee.
        expect(montosConRecargo(160000, [viejo])).toEqual([168000]);
        // Enlace vigente (base = monto actual, tolerancia 1): sí vale su gross.
        expect(montosConRecargo(160000, [{ gross_amount: 168000, base_amount: 160000.4, fee_pct: 5 }])).toEqual([168000]);
        // Gross mayor al cobro pero de base vieja (mora chica): no cuenta.
        expect(montosConRecargo(152000, [viejo])).toEqual([159600]);
        // Con abonos: la base vigente es el saldo (amount − amount_paid).
        expect(montosConRecargo(160000, [{ gross_amount: 105000, base_amount: 100000, fee_pct: 5 }], 60000)).toEqual([105000, 168000]);
        // Enlace sin fee y base vieja: nada.
        expect(montosConRecargo(160000, [{ gross_amount: 165000, base_amount: 150000, fee_pct: 0 }])).toEqual([]);
    });

    it('mora: comprobante por el valor VIEJO del enlace → no es pago completo (MONTO_DIFIERE / abono)', async () => {
        const conMora = P('oct', 152000, '2026-10-05');
        tablas.payment_links = [{ payment_id: 'oct', gross_amount: 157500, base_amount: 150000, fee_pct: 5 }];
        tablas.payments = [{ id: 'oct', amount: 160000, amount_paid: 0 }];
        // cargarRecargos relee el monto ACTUAL del cobro (160.000): el enlace es viejo.
        const m = await cargarRecargos('s1', [conMora]);
        expect(m.get('oct')).toEqual([168000]);
        expect(m.get('oct')).not.toContain(157500);
        // Lo esperado para el veredicto es el cobro, no el monto viejo del enlace.
        const cobro = P('oct', 160000, '2026-10-05');
        expect(montoEsperado(cobro, 157500, m)).toBe(160000);
        // El worker no lo toma como «recargo» (pago completo).
        expect(decidir([cobro], 157500, m)).not.toMatchObject({ motivo: 'recargo' });
        // La recuperación: abono en revisión, no pago completo.
        const d = decidirRecuperacion({ ...base, ocr: { ...OCR, amount: 157500 }, pendientes: [cobro], recargos: m });
        expect(d.decision).toBe('abono_en_revision');
        // Descuento por pronto pago: la base vigente es amount − descuento.
        tablas.payment_links = [{ payment_id: 'oct', gross_amount: 141750, base_amount: 135000, fee_pct: 5 }];
        tablas.payments = [{ id: 'oct', amount: 150000, amount_paid: 0, early_payment_discount_applied: 15000 }];
        expect((await cargarRecargos('s1', [P('oct', 150000, '2026-10-05')])).get('oct')).toContain(141750);
        // Y con el valor actual + recargo del enlace sí es pago completo.
        expect(montoEsperado(cobro, 168000, m)).toBe(168000);
    });

    it('a. monto = el del enlace de pago → pago COMPLETO de ese cobro (no excedente)', () => {
        const recargos = new Map([['nov', [157500]]]);
        expect(decidir([oct, nov], 157500, recargos)).toEqual({ tipo: 'aplicar', pago: nov, motivo: 'recargo' });
        expect(montoEsperado(nov, 157500, recargos)).toBe(157500);
        expect(montoEsperado(oct, 150000, recargos)).toBe(150000);
        // La recuperación igual: en revisión con lo esperado = monto con recargo.
        const d = decidirRecuperacion({ ...base, ocr: { ...OCR, amount: 157500 }, pendientes: [oct], recargos: new Map([['oct', [157500]]]) });
        expect(d).toMatchObject({ decision: 'en_revision', pago: { id: 'oct' }, esperado: 157500 });
        expect(d.excedente).toBeUndefined();
    });

    it('b. suma exacta de varios cobros → a todos, el más antiguo lleva el comprobante', () => {
        const d = decidirRecuperacion({ ...base, ocr: { ...OCR, amount: 300000 }, pendientes: [nov, P('ins', 150000, '2026-09-20', 'child-2')] });
        expect(d.decision).toBe('en_revision');
        expect(d.pago?.id).toBe('ins');
        expect(d.pagosCubiertos?.map((p) => p.id)).toEqual(['nov']);
        expect(d.esperado).toBe(300000);
        expect(ordenarDelMasAntiguo([nov, oct]).map((p) => p.id)).toEqual(['oct', 'nov']);
    });

    // (H1/H7, 2026-11-27) INVERTIDO en lo que se le dice a la familia: un sobrante pequeño (< 50 % del cobro) y sin
    // texto que lo contradiga se sigue tomando, pero el bot ya NO promete saldo a favor (la base puede no
    // registrarlo y la diferencia puede ser de otra persona). Ver el caso Monster abajo.
    it('c. de más (poco) → se aplica al cobro y la escuela revisa la diferencia (worker y recuperación)', () => {
        expect(decidir([oct], 180000)).toEqual({ tipo: 'aplicar', pago: oct, motivo: 'excedente', excedente: 30000 });
        // (2026-11-27) Varios del mismo deportista y nada dice el mes: se PREGUNTA (antes, al más antiguo; #35 del modo
        // sombra: $180.000 sobre agosto, y era octubre).
        expect(decidir([nov, oct].sort((a, b) => a.due_date!.localeCompare(b.due_date!)), 180000))
            .toMatchObject({ tipo: 'preguntar' });
        // Con abonos prendidos, igual.
        expect(decidir([oct], 180000, undefined, true)).toMatchObject({ motivo: 'excedente' });
        const d = decidirRecuperacion({ ...base, ocr: { ...OCR, amount: 180000 }, pendientes: [oct] });
        expect(d).toMatchObject({ decision: 'en_revision', pago: { id: 'oct' }, excedente: 30000 });
        expect(textoExcedente(30000)).toContain('$30.000');
        expect(textoExcedente(30000)).not.toContain('saldo a favor');
        expect(textoExcedente(30000)).toContain('la escuela revisa la diferencia');
    });

    it('c·bis (Monster 2026-11-18) de más con un único pendiente de OTRA persona y un texto que nombra a la hija y otros conceptos → a la escuela, nunca excedente', () => {
        const torneo = { id: 'torneo', amount: 85000, concept: 'Copa Monster — María Paula Plazas Llanos', due_date: '2026-11-20', child_id: null, atleta: 'María Paula Plazas Llanos', categoria: 'torneo', persona: 'p:mama' } as any;
        const lectura = leerTextosDelComprobante(null, ['Sara Valentina Plazas mensualidad y camisetas']);
        const d = decidirCobroPorTexto({
            pendientes: [torneo], parciales: [], monto: 205000, lectura, permiteAbonos: false,
            textos: [null, null, 'Sara Valentina Plazas mensualidad y camisetas'],
            personasExtra: [{ clave: 'u:sara', nombre: 'Sara Valentina Plazas Velásquez' }, { clave: 'p:mama', nombre: 'María Paula Plazas Llanos' }],
        });
        expect(d).toMatchObject({ tipo: 'a_la_escuela', codigo: 'destino_dudoso', pagoId: 'torneo' });
        if (d?.tipo !== 'a_la_escuela') return;
        expect(d.resumen).toMatch(/^otra_persona: .*Sara Valentina/);
        expect(d.mensaje).toBe('Recibí tu comprobante de *$205.000* 📄 Se lo paso a la escuela para que lo revise con lo que me escribiste y te confirme por aquí.');
        expect(d.mensaje).not.toMatch(/Listo|torneo|saldo a favor|de más/);
        // Sin texto (la foto sola): igual a la escuela, porque sobra más de la mitad del cobro.
        const sinTexto = decidirCobroPorTexto({ pendientes: [torneo], parciales: [], monto: 205000, lectura: leerTextosDelComprobante(null, []), permiteAbonos: false, textos: [] });
        expect(sinTexto).toMatchObject({ tipo: 'a_la_escuela', codigo: 'destino_dudoso' });
        if (sinTexto?.tipo === 'a_la_escuela') expect(sinTexto.resumen).toMatch(/^excedente: /);
    });

    it('c·ter (D3) de más con cobros de DOS personas y el texto solo dice el mes → se PREGUNTA a la familia (botones), nunca se aplica', () => {
        const a = { id: 'a', amount: 180000, concept: 'Mensualidad 10/2026', due_date: '2026-10-05', child_id: 'h1', atleta: 'Juan Pérez' } as any;
        const b = { id: 'b', amount: 180000, concept: 'Mensualidad 10/2026', due_date: '2026-10-05', child_id: 'h2', atleta: 'Ana Pérez' } as any;
        const d = decidirCobroPorTexto({
            pendientes: [a, b], parciales: [], monto: 190000, lectura: leerTextosDelComprobante('octubre', [], [a, b]), permiteAbonos: false, textos: ['octubre'],
        });
        // Antes la prueba solo decía «no aplicar» y pasaba igual con develop. El comportamiento real (y el mismo de
        // develop) es preguntar entre los dos cobros de octubre: con dos hermanos el sobrante no se resuelve solo.
        expect(d).toMatchObject({ tipo: 'preguntar' });
        if (d?.tipo === 'preguntar') expect(d.opciones.map((o: any) => o.id).sort()).toEqual(['a', 'b']);
    });

    it('c·quater concepto distinto: pie «mensualidad de Sara» y el único pendiente es un torneo → a la escuela', () => {
        const torneo = { id: 't', amount: 85000, concept: 'Torneo relámpago', due_date: '2026-11-01', child_id: 'h1', atleta: 'Sara Gómez', categoria: 'torneo' } as any;
        const d = decidirCobroPorTexto({
            pendientes: [torneo], parciales: [], monto: 100000, lectura: leerTextosDelComprobante('mensualidad de Sara', []), permiteAbonos: false,
            textos: ['mensualidad de Sara'],
        });
        expect(d).toMatchObject({ tipo: 'a_la_escuela', codigo: 'destino_dudoso' });
        if (d?.tipo === 'a_la_escuela') expect(d.resumen).toMatch(/^otro_concepto: /);
    });

    it('c. de más con deportistas distintos y sin pista → no se adivina', () => {
        const otro = P('otro', 150000, '2026-10-05', 'child-2');
        expect(decidir([oct, otro], 180000)).toMatchObject({ tipo: 'preguntar' });
        expect(decidirRecuperacion({ ...base, ocr: { ...OCR, amount: 180000 }, pendientes: [oct, otro] }).decision).toBe('varios_cobros');
    });

    it('d. de MENOS sigue igual: sin abonos, a la escuela', () => {
        expect(decidir([oct], 90000)).toMatchObject({ tipo: 'a_la_escuela', codigo: 'monto_no_cuadra' });
    });

    it('cargarRecargos lee los enlaces de los cobros; cubrirCobrosConComprobante llama la RPC', async () => {
        tablas.payment_links = [{ payment_id: 'oct', gross_amount: 157500, base_amount: 150000, fee_pct: 5 }];
        const m = await cargarRecargos('s1', [oct, nov]);
        expect(m.get('oct')).toEqual([157500]);
        expect(m.has('nov')).toBe(false);

        rpcRespuesta.wa_cubrir_cobros_con_comprobante = { data: 1, error: null };
        expect(await cubrirCobrosConComprobante('s1', 'oct', ['nov'])).toEqual({ ok: true, cubiertos: 1 });
        expect(rpcs.at(-1)).toEqual({ name: 'wa_cubrir_cobros_con_comprobante', args: { p_school_id: 's1', p_principal_id: 'oct', p_cobros: ['nov'] } });
        rpcRespuesta.wa_cubrir_cobros_con_comprobante = { data: null, error: { message: 'COBRO_CAMBIO' } };
        expect(await cubrirCobrosConComprobante('s1', 'oct', ['nov'])).toMatchObject({ ok: false, error: 'COBRO_CAMBIO' });
        expect(await cubrirCobrosConComprobante('s1', 'oct', [])).toEqual({ ok: true, cubiertos: 0 });
    });
});

// ─── 4. Cuentas por fuera de SportMaps ───────────────────────────────────────

describe('4. cuentas aceptadas «por fuera de SportMaps»', () => {
    const raw = [
        { id: 'a', type: 'nequi', label: 'Club', value: '3001112222' },
        { id: 'b', type: 'nequi', label: 'Entrenador (torneos)', value: '3009998888', fuera_de_sportmaps: true },
        { id: 'c', type: 'payment_link', label: 'Link', value: 'https://checkout.wompi.co/l/abc', fuera_de_sportmaps: true },
    ];

    it('parseCuentasDePago marca la cuenta; el link «por fuera» no se ofrece', () => {
        const cuentas = parseCuentasDePago(raw);
        expect(cuentas.find((c) => c.id === 'a')?.fueraDeSportmaps).toBe(false);
        expect(cuentas.find((c) => c.id === 'b')?.fueraDeSportmaps).toBe(true);
        expect(linkDePago(raw, null)).toBeNull();
    });

    it('la recuperación lo deja informativo (no «destino ajeno»)', () => {
        const d = decidirRecuperacion({ ...base, destinoDeLaEscuela: false, fueraDeSportmaps: true, pendientes: [P('a', 150000, '2026-10-05')] });
        expect(d.decision).toBe('fuera_de_sportmaps');
        const cierre = cierreDeFila({ ...d, ocr: OCR as any, sha: 's' }, '2026-10-13T12:00:00Z')!;
        expect(cierre).toMatchObject({ status: 'ignored', result_type: 'none' });
        expect(clasificarFila({ id: 'x', status: 'ignored', error_message: String(cierre.error_message) }))
            .toMatchObject({ grupo: 'informativo', motivo: 'fuera_de_sportmaps', etiqueta: 'Pago por fuera de SportMaps' });
    });

    it('el worker lo cierra con un motivo que la bandeja lee como informativo', () => {
        expect(clasificarFila({ id: 'x', status: 'ignored', error_message: 'pago por fuera de SportMaps' }))
            .toMatchObject({ grupo: 'informativo', motivo: 'fuera_de_sportmaps' });
        // El destino ajeno de verdad sigue en acción.
        expect(clasificarFila({ id: 'x', status: 'ignored', error_message: 'destino no es de la escuela' }).grupo).toBe('accion');
    });
});

// ─── 5. Atleta adulto con su número ──────────────────────────────────────────

describe('5. atleta adulto con su número en la ficha', () => {
    it('modo simulación (espejo de wa_identify_by_phone): sin acudiente con ese número, el adulto queda identificado', async () => {
        tablas.children = [];
        tablas.school_members = [{ profile_id: 'adulto-1' }];
        tablas.profiles = [{ id: 'adulto-1', phone: '+57 301 555 0000' }];
        tablas.unregistered_athletes = [];
        rpcRespuesta.wa_identify_staff_admin_by_phone = { data: { estado: 'no_es_staff_admin' }, error: null };
        const f = await identificarFamilia('int-1', 's1', '573015550000', { soloLectura: true, cache: {} });
        expect(f).toEqual({ tipo: 'identificado', parentId: 'adulto-1' });
    });

    it('los cobros del adulto se buscan también por user_id', async () => {
        expect(filtroDeFamilia({ parentId: 'adulto-1' })).toBe('parent_id.eq.adulto-1,user_id.eq.adulto-1');
        tablas.payments = [];
        await pagosPendientesDe('adulto-1', 's1');
        expect(filtros.find((f) => f.table === 'payments' && f.op === 'or')?.args[0]).toBe('parent_id.eq.adulto-1,user_id.eq.adulto-1');
    });
});
