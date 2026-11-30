/**
 * Auditoría 6 (2026-11-27): el recordatorio al que responde la familia. Mismo andamiaje que
 * whatsapp-queue-ronda3-2026-11-27.test.ts (corre `runWhatsAppQueue` entero); datos inventados.
 *   · D-A1: con dos recordatorios válidos de cobros distintos (el job de vencimientos manda uno POR cobro: dos
 *     hermanos) se pregunta entre ellos; nunca gana el más reciente en silencio.
 *   · D-A2/D-A7: lo escrito («es de Juan», «el de Juan», «Juan», el pie «pago de Juan») manda sobre el recordatorio.
 *   · N01/N05/N06: los huecos de mutación de la regla 4.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = {
    conv: { data: { id: 'conv-1', parent_id: null, identified: false } as any },
    rpcIdentifyByPhone: { data: { estado: 'identificado', parent_id: 'parent-1' } as any },
    atencion: { atender: true, tipo: 'familia', botEncendido: true } as any,
    claim: [] as any[],
    textos: [] as any[],
    /** ¿Ya salió la pregunta del deportista en las últimas 24 h? */
    yaPreguntado: false,
    /** Cuentas generales de la escuela (destino del comprobante). */
    cuentas: ['3001112222'] as string[],
    /** Cuentas «por fuera de SportMaps» (2026-10-13). */
    fuera: [] as string[],
    /** Pago de la familia con la misma imagen (dedup por hash). */
    mismaImagen: null as any,
    filaEsperando: null as any,
    /** (H9) el cobro dejó de estar pendiente entre la búsqueda y el estampado. */
    cobroCambio: false,
    fichasSinCuenta: [] as any[],
    perfiles: null as any,
    /** Salientes del chat (recordatorios por plantilla: `payload.step = 'cobro_*'`). */
    salientes: [] as any[],
    /** `school_settings` (allow_installments). */
    ajustes: {} as any,
    venta: null as any,
    decisionVenta: { tipo: 'seguir' } as any,
    /** (N38) Un pago `paid` de la escuela con esta referencia (normalizada). */
    pagadoConReferencia: null as null | { ref: string; fila: any },
    /** (M5, auditoría 9) La consulta de payments con `.or(…)` (la referencia normalizada) falla. */
    falloOr: false,
};

const updatesCola: any[] = [];
const updatesPagos: any[] = [];

function makeChain(result: any, table?: string) {
    const chain: any = {
        select: () => chain, eq: () => chain, in: () => chain, or: () => chain, gte: () => chain,
        lte: () => chain, ilike: () => chain, limit: () => chain, order: () => chain, neq: () => chain, is: () => chain,
        insert: () => chain, upsert: () => chain,
        update: (v: any) => { if (table === 'whatsapp_inbound_queue') updatesCola.push(v); return chain; },
        maybeSingle: () => Promise.resolve(result),
        single: () => Promise.resolve(result),
        then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
    };
    // (2026-11-27, H9) El estampado verifica que la escritura tocó el cobro: el `update … select('id')` de
    // payments devuelve la fila estampada (en la base real, [] si el cobro ya no estaba pendiente).
    if (table === 'payments') {
        const upd = chain.update;
        chain.update = (v: any) => {
            upd(v);
            chain.then = (res: any, rej: any) => Promise.resolve({ data: [{ id: 'estampado' }], error: null }).then(res, rej);
            return chain;
        };
    }
    return chain;
}

const FILA = (id: string, extra: Record<string, unknown> = {}) => ({
    id, integration_id: 'int-1', school_id: 'school-1', wa_phone_number: '573005550101',
    wa_message_id: `wamid.${id}`, media_id: `media-${id}`, media_mime_type: 'image/jpeg',
    storage_path: null, retries: 0, created_at: new Date().toISOString(), ...extra,
});

const rpcMock = vi.fn((name: string) => {
    if (name === 'wa_queue_claim') return Promise.resolve({ data: state.claim, error: null });
    if (name === 'wa_identify_staff_admin_by_phone') return Promise.resolve({ data: { estado: 'desconocido' } });
    if (name === 'wa_identify_by_phone') return Promise.resolve(state.rpcIdentifyByPhone);
    return Promise.resolve({ data: null, error: null });
});

vi.mock('../config/supabase', () => ({
    supabase: {
        from: vi.fn((table: string) => {
            if (table === 'school_whatsapp_integrations') {
                return makeChain({ data: { id: 'int-1', school_id: 'school-1', access_token: 'tok', phone_number_id: 'pn-1' } }, table);
            }
            if (table === 'whatsapp_conversations') return makeChain(state.conv, table);
            if (table === 'payments') {
                const chain = makeChain({ data: state.mismaImagen ? [state.mismaImagen] : [], error: null }, table);
                // (N38) Un pago ya registrado con ESA referencia: solo lo devuelve la consulta que filtra por la referencia
                // (`pagoYaRegistrado` real), no las demás lecturas de payments.
                let porReferencia = false;
                chain.eq = (col: string, val: any) => {
                    if ((col === 'ocr_reference' || col === 'receipt_reference_norm') && state.pagadoConReferencia
                        && String(val).toUpperCase().replace(/[^A-Z0-9]/g, '') === state.pagadoConReferencia.ref) porReferencia = true;
                    return chain;
                };
                chain.in = (col: string, vals: any[]) => {
                    if (col === 'receipt_reference_norm' && state.pagadoConReferencia
                        && vals.some((v) => String(v).toUpperCase().replace(/[^A-Z0-9]/g, '') === state.pagadoConReferencia!.ref)) porReferencia = true;
                    return chain;
                };
                // (E4, auditoría 8) La norm guardada va por `.or(filtroDeReferenciaGuardada)` (aquí, `col.eq.<ref>`).
                let conOr = false;
                chain.or = (f: string) => {
                    conOr = true;
                    const m = /^receipt_reference_norm\.eq\.(.*)$/.exec(String(f));
                    if (m && state.pagadoConReferencia && m[1].toUpperCase().replace(/[^A-Z0-9]/g, '') === state.pagadoConReferencia.ref) porReferencia = true;
                    return chain;
                };
                chain.then = (res: any, rej: any) => Promise.resolve(state.falloOr && conOr && !porReferencia
                    ? { data: null, error: { message: 'boom' } }
                    : porReferencia
                    ? { data: [state.pagadoConReferencia.fila], error: null }
                    : { data: state.mismaImagen ? [state.mismaImagen] : [], error: null }).then(res, rej);
                chain.update = (v: any) => {
                    updatesPagos.push(v);
                    chain.then = (res: any, rej: any) => Promise.resolve({ data: state.cobroCambio ? [] : [{ id: 'x' }], error: null }).then(res, rej);
                    return chain;
                };
                return chain;
            }
            if (table === 'unregistered_athletes') return makeChain({ data: state.fichasSinCuenta, error: null }, table);
            if (table === 'school_settings') return makeChain({ data: state.ajustes, error: null }, table);
            if (table === 'profiles') return makeChain({ data: state.perfiles, error: null }, table);
            if (table === 'whatsapp_inbound_queue') {
                const chain = makeChain({ data: [], error: null }, table);
                const update = chain.update;
                chain.update = (v: any) => {
                    update(v);
                    // aplicarComprobanteDeFicha toma la fila que esperaba.
                    if (v.status === 'processing' && state.filaEsperando) {
                        chain.select = () => Promise.resolve({ data: [state.filaEsperando], error: null });
                    }
                    return chain;
                };
                return chain;
            }
            if (table === 'whatsapp_messages') {
                // (D6) Respeta la ventana real: `gte`/`lte` sobre created_at filtran los entrantes.
                let dir: string | null = null;
                let paso: string | null = null;
                let desde: string | null = null;
                let hasta: string | null = null;
                const chain = makeChain({ data: [], error: null }, table);
                // Los salientes de cobro solo se devuelven a la lectura de recordatorios (sin filtro de texto ni de paso):
                // si no, el «anti-repetición» (`text_body`) los vería como la misma pregunta ya enviada.
                let otroFiltro = false;
                chain.eq = (col: string, val: any) => {
                    if (col === 'direction') dir = val;
                    if (col === 'payload->>step') paso = val;
                    if (col === 'text_body' || col === 'payload->>queue_id') otroFiltro = true;
                    return chain;
                };
                chain.in = () => { otroFiltro = true; return chain; };
                chain.gte = (col: string, val: any) => { if (col === 'created_at') desde = val; return chain; };
                chain.lte = (col: string, val: any) => { if (col === 'created_at') hasta = val; return chain; };
                const datos = () => {
                    if (dir === 'outbound') return paso === 'ask_deportista' ? (state.yaPreguntado ? [{ id: 'm-prev' }] : []) : (paso || otroFiltro ? [] : state.salientes);
                    if (dir === 'inbound') {
                        return state.textos.filter((t: any) => (!desde || !t.created_at || t.created_at >= desde) && (!hasta || !t.created_at || t.created_at <= hasta));
                    }
                    return [];
                };
                chain.then = (res: any, rej: any) => Promise.resolve({ data: datos(), error: null }).then(res, rej);
                chain.maybeSingle = () => Promise.resolve({ data: datos()[0] ?? null, error: null });
                return chain;
            }
            return makeChain({ data: null, error: null }, table);
        }),
        rpc: (...args: any[]) => (rpcMock as any)(...args),
        storage: {
            from: () => ({
                download: vi.fn(() => Promise.resolve({ data: new Blob(['fake']), error: null })),
                upload: vi.fn(() => Promise.resolve({ data: {}, error: null })),
            }),
        },
    },
}));

const sendTextMessageMock = vi.fn((..._a: any[]) => Promise.resolve({ ok: true, waMessageId: 'wamid.out' }));
const sendInteractiveButtonsMock = vi.fn((..._a: any[]) => Promise.resolve({ ok: true, waMessageId: 'wamid.btn' }));
const downloadMediaMock = vi.fn((..._a: any[]) => Promise.resolve({ ok: true, base64: 'ZmFrZQ==', mimeType: 'image/jpeg' }));
vi.mock('../services/whatsapp.service', () => ({
    downloadMedia: (...a: any[]) => downloadMediaMock(...a),
    sendTextMessage: (...a: any[]) => sendTextMessageMock(...a),
    sendInteractiveButtons: (...a: any[]) => sendInteractiveButtonsMock(...a),
    aFormatoWhatsApp: (t: string) => t,
}));
vi.mock('../services/whatsapp-optin.service', () => ({
    estaDadoDeBaja: vi.fn(() => Promise.resolve(false)),
    AVISO_DADO_DE_BAJA: '',
}));
vi.mock('../services/whatsapp-atencion.service', () => ({
    debeAtender: vi.fn(() => Promise.resolve(state.atencion)),
}));
vi.mock('../services/whatsapp-invitacion-vigente.service', () => ({
    invitacionPendienteVigente: vi.fn(() => Promise.resolve({ invitacion: { invite_id: 'inv-1' }, atletaInactivo: false })),
}));
vi.mock('../services/whatsapp-bot.service', () => ({
    abrirConsultaParaLaEscuela: vi.fn(() => Promise.resolve()),
    acusarAdjunto: vi.fn(() => Promise.resolve('acusado')),
    conPresentacionSiEsPrimera: vi.fn(async (_w: any, _c: string, t: string) => t),
    anexoDeConsentimiento: vi.fn(async () => null),
}));

const extractReceiptMock = vi.fn();
vi.mock('../services/ocr.service', () => ({ extractReceipt: (...a: any[]) => extractReceiptMock(...a) }));
vi.mock('../services/enrollment-ocr.service', () => ({ extractEnrollmentForm: vi.fn() }));
vi.mock('../services/receipt-context.service', () => ({
    buildVerdictContext: vi.fn(() => Promise.resolve({
        registeredAccounts: state.cuentas, restrictedAccounts: [], cuentasFueraDeSportmaps: state.fuera,
    })),
}));
vi.mock('../services/receipt-verdict', () => ({
    normalizeDestination: (d: any) => d,
    normalizeReference: (r: any) => r,
    formasGuardadasDeReferencia: (r: any) => (r ? [r] : []),
    filtroDeReferenciaGuardada: (r: any, col = 'receipt_reference_norm') => (r ? `${col}.eq.${r}` : null),
    mismaReferencia: (a: any, b: any) => !!a && a === b,
    destinationMatchesRegistered: (d: any, a: any[]) => a.includes(d),
    evaluateVerdict: vi.fn(() => ({ verdict: 'YELLOW', reasons: [] })),
}));
const evaluatePaymentReceiptMock = vi.fn((..._a: any[]) => Promise.resolve({ action: 'manual_review' }));
vi.mock('../services/receipt-approval.service', () => ({
    evaluatePaymentReceipt: (...a: any[]) => evaluatePaymentReceiptMock(...a),
    redRejectionMessage: vi.fn(() => ''),
}));
vi.mock('../services/whatsapp-venta-servicios.service', () => ({
    ventaAbiertaDeContacto: vi.fn(() => Promise.resolve(state.venta)),
    decidirComprobanteDeVenta: vi.fn(() => state.decisionVenta),
}));

const pagosPendientesDeMock = vi.fn((..._a: any[]) => Promise.resolve([] as any[]));
vi.mock('../services/whatsapp-receipt-matching.service', async () => {
    const real = await vi.importActual<any>('../services/whatsapp-receipt-matching.service');
    return { ...real, pagosPendientesDe: (...a: any[]) => pagosPendientesDeMock(...a) };
});

const fichasPorTelefonoMock = vi.fn((..._a: any[]) => Promise.resolve({ childIds: [] as string[], unregisteredIds: [] as string[] }));
const deportistaPorNombreMock = vi.fn((..._a: any[]) => Promise.resolve(null as any));
const pendientesPorLlavesMock = vi.fn((..._a: any[]) => Promise.resolve([] as any[]));
const pagoYaRegistradoMock = vi.fn((..._a: any[]) => Promise.resolve(null as any));
vi.mock('../services/whatsapp-comprobante-de-ficha.service', async () => {
    const real = await vi.importActual<any>('../services/whatsapp-comprobante-de-ficha.service');
    return {
        ...real,
        fichasPorTelefono: (...a: any[]) => fichasPorTelefonoMock(...a),
        deportistaPorNombre: (...a: any[]) => deportistaPorNombreMock(...a),
        pendientesPorLlaves: (...a: any[]) => pendientesPorLlavesMock(...a),
        pagoYaRegistrado: (...a: any[]) => pagoYaRegistradoMock(...a),
    };
});

const { runWhatsAppQueue, esperaDelAcuse, TEXTOS_AUTO_APROBACION, esVentaDeCupo, CODIGO_MONTO_SIN_LEER } = await import('./whatsapp-queue.job');
const { TEXTO_RECLAMO_RECIBIDO } = await import('../services/wa-cola-reglas');

const comprobante = (amount: number, extra: Record<string, unknown> = {}) => ({
    isReceipt: true, isTransactionList: false, amount, destination: '3001112222',
    reference: 'REF-EJEMPLO-1', bank: 'Nequi', date: '2026-10-06', provider: 'gemini',
    originName: 'Pedro Gómez', description: null, ...extra,
});
const SEP = { id: 'p-sep', amount: 150000, concept: 'Mensualidad 09/2026', due_date: '2026-09-10', child_id: 'c1', atleta: 'Laura Peña' };
const OCT = { id: 'p-oct', amount: 150000, concept: 'Mensualidad 10/2026', due_date: '2026-10-10', child_id: 'c1', atleta: 'Laura Peña' };

const enviados = () => [
    ...sendTextMessageMock.mock.calls.map((c) => c[2] as string),
    ...sendInteractiveButtonsMock.mock.calls.map((c) => c[2] as string),
];
const cierre = () => [...updatesCola].reverse().find((u) => u.status && u.status !== 'processing');

beforeEach(() => {
    vi.clearAllMocks();
    updatesCola.length = 0;
    updatesPagos.length = 0;
    state.cobroCambio = false;
    state.fichasSinCuenta = [];
    state.perfiles = null;
    state.conv = { data: { id: 'conv-1', parent_id: null, identified: false } };
    state.rpcIdentifyByPhone = { data: { estado: 'identificado', parent_id: 'parent-1' } };
    state.atencion = { atender: true, tipo: 'familia', botEncendido: true };
    state.claim = [FILA('f1')];
    state.textos = [];
    state.yaPreguntado = false;
    state.cuentas = ['3001112222'];
    state.fuera = [];
    state.mismaImagen = null;
    state.filaEsperando = null;
    extractReceiptMock.mockResolvedValue(comprobante(150000));
    fichasPorTelefonoMock.mockResolvedValue({ childIds: [], unregisteredIds: [] });
    deportistaPorNombreMock.mockResolvedValue(null);
    pendientesPorLlavesMock.mockResolvedValue([]);
    pagoYaRegistradoMock.mockResolvedValue(null);
    pagosPendientesDeMock.mockResolvedValue([]);
    state.salientes = [];
    state.ajustes = {};
    state.venta = null;
    state.decisionVenta = { tipo: 'seguir' };
    state.pagadoConReferencia = null;
    state.falloOr = false;
    evaluatePaymentReceiptMock.mockResolvedValue({ action: 'manual_review' });
});



// ─── Datos ────────────────────────────────────────────────────────────────────

const men = (id: string, amount: number, mes: number, atleta: string, child: string, extra: Record<string, unknown> = {}) => ({
    id, amount, concept: `Mensualidad ${String(mes).padStart(2, '0')}/2026 - ${atleta}`, due_date: `2026-${String(mes).padStart(2, '0')}-05`,
    child_id: child, atleta, categoria: 'mensualidad', ...extra,
});
const estampados = () => updatesPagos.filter((u) => u.status === 'awaiting_approval');
const PROHIBIDO = /Listo|saldo a favor|apliqu|al día|aprobad/i;
const preguntoConBotones = () => sendInteractiveButtonsMock.mock.calls.length === 1 && !!updatesCola.find((u) => u.status === 'waiting_user');
const opcionesPreguntadas = () => (updatesCola.find((u) => u.status === 'waiting_user')?.pregunta_opciones ?? []).map((o: any) => o.id).sort();
const hace = (ms: number) => new Date(Date.now() - ms).toISOString();
const en = (ms: number) => new Date(Date.now() + ms).toISOString();

// ─── (Auditoría 6) El recordatorio: uno solo decide, y lo escrito manda ─────────────────────────────────────────

const SNOV = men('sofNov', 145000, 11, 'Sofia Ruiz', 'c1');
const JNOV = men('juanNov', 145000, 11, 'Juan Ruiz', 'c2');
/** Un saliente de cobro de UN cobro (`payment_ids` = [id]) por `monto`, hace `horas`. */
const sal = (id: string, monto: number, horas: number, ids: string[] = [id]) => ({
    payload: { step: 'cobro_recordatorio_previo', payment_id: id, payment_ids: ids, monto_cobrado: monto },
    created_at: hace(horas * 3600_000),
});

describe('(D-A1, auditoría 6) dos recordatorios válidos de cobros distintos → se pregunta entre ellos', () => {
    it('Sofía y Juan, $145.000 cada uno, recordatorio de Juan hace 2 h y de Sofía hace 3 h, comprobante sin texto → pregunta', async () => {
        pagosPendientesDeMock.mockResolvedValue([SNOV, JNOV]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        state.salientes = [sal('juanNov', 145000, 2), sal('sofNov', 145000, 3)];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(estampados()).toHaveLength(0);
        expect(preguntoConBotones()).toBe(true);
        expect(opcionesPreguntadas()).toEqual(['juanNov', 'sofNov']);
        expect(enviados().join('\n')).not.toMatch(/en revisión con/i);
    });

    it('dos salientes del MISMO cobro (recordatorio y vencido de Sofía) cuentan como uno → Sofía', async () => {
        pagosPendientesDeMock.mockResolvedValue([SNOV, JNOV]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        state.salientes = [sal('sofNov', 145000, 2), { ...sal('sofNov', 145000, 30), payload: { ...sal('sofNov', 145000, 30).payload, step: 'cobro_vencido' } }];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('sofNov', undefined);
        expect(sendInteractiveButtonsMock).not.toHaveBeenCalled();
    });

    it('(N06) un saliente que cubría DOS cobros por el monto del comprobante (saldo parcial) no decide → pregunta', async () => {
        pagosPendientesDeMock.mockResolvedValue([SNOV, JNOV]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        state.salientes = [sal('sofNov', 145000, 2, ['sofNov', 'juanNov'])];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(preguntoConBotones()).toBe(true);
    });

    it('(N06) un saliente VIEJO sin `payment_ids` no cuenta, pero no anula al recordatorio válido de al lado → Sofía', async () => {
        pagosPendientesDeMock.mockResolvedValue([SNOV, JNOV]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        const viejo = { payload: { step: 'cobro_recordatorio_previo', payment_id: 'juanNov', monto_cobrado: 145000 }, created_at: hace(3600_000) };
        state.salientes = [viejo, sal('sofNov', 145000, 2)];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('sofNov', undefined);
    });

    it('(N01) `payment_ids` de UN cobro que no es el `payment_id` del saliente no decide → pregunta', async () => {
        pagosPendientesDeMock.mockResolvedValue([SNOV, JNOV]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        state.salientes = [sal('sofNov', 145000, 2, ['juanNov'])];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(preguntoConBotones()).toBe(true);
    });
});

describe('(D-A2/D-A7, auditoría 6) lo escrito manda sobre el recordatorio', () => {
    for (const texto of ['es de Juan', 'el de Juan', 'este es el de Juan', 'es el de Juan Ruiz', 'Juan', 'pago de Juan']) {
        it(`recordatorio de Sofía y la ráfaga dice «${texto}» → Juan (su cobro cuadra y es uno), nunca Sofía`, async () => {
            pagosPendientesDeMock.mockResolvedValue([SNOV, JNOV]);
            extractReceiptMock.mockResolvedValue(comprobante(145000));
            state.textos = [{ text_body: texto, created_at: hace(30_000) }];
            state.salientes = [sal('sofNov', 145000, 3)];
            await runWhatsAppQueue();
            expect(evaluatePaymentReceiptMock).not.toHaveBeenCalledWith('sofNov', undefined);
            expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('juanNov', undefined);
        });
    }

    for (const pie of ['pago de Juan', 'Juan Ruiz']) {
        it(`(D-A7) recordatorio de Sofía y el PIE «${pie}» → Juan (antes: destino_dudoso a la escuela)`, async () => {
            pagosPendientesDeMock.mockResolvedValue([SNOV, JNOV]);
            extractReceiptMock.mockResolvedValue(comprobante(145000));
            state.claim = [FILA('f1', { media_caption: pie })];
            state.salientes = [sal('sofNov', 145000, 3)];
            await runWhatsAppQueue();
            expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('juanNov', undefined);
            expect(String(cierre()?.error_message ?? '')).not.toMatch(/destino_dudoso/);
        });
    }

    it('(regla 4, auditoría 7) recordatorio de Sofía y la ráfaga dice «no es de Sofía» → se pregunta (ni Sofía ni Juan por descarte)', async () => {
        pagosPendientesDeMock.mockResolvedValue([SNOV, JNOV]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        state.textos = [{ text_body: 'no es de Sofía', created_at: hace(30_000) }];
        state.salientes = [sal('sofNov', 145000, 3)];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(preguntoConBotones()).toBe(true);
        expect(opcionesPreguntadas()).toEqual(['juanNov', 'sofNov']);
    });

    it('recordatorio de Sofía y la ráfaga dice «es de Sofía» → Sofía (lo escrito confirma el recordatorio)', async () => {
        pagosPendientesDeMock.mockResolvedValue([SNOV, JNOV]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        state.textos = [{ text_body: 'es de Sofía', created_at: hace(30_000) }];
        state.salientes = [sal('sofNov', 145000, 3)];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('sofNov', undefined);
    });

    it('recordatorio de Sofía, «es de Juan» y el cobro de Juan NO cuadra (otro valor) → se pregunta, nunca Sofía', async () => {
        const JNOV_CARO = { ...JNOV, amount: 180000 };
        const SOCT = men('sofOct', 145000, 10, 'Sofia Ruiz', 'c1');
        pagosPendientesDeMock.mockResolvedValue([SOCT, SNOV, JNOV_CARO]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        state.textos = [{ text_body: 'es de Juan', created_at: hace(30_000) }];
        state.salientes = [sal('sofNov', 145000, 3)];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(estampados()).toHaveLength(0);
    });

    it('(regla 4, auditoría 7) «mañana Juan no va» en la ventana: nombra a otro y no se entiende → se pregunta (ni el recordado ni Juan)', async () => {
        pagosPendientesDeMock.mockResolvedValue([SNOV, JNOV]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        state.textos = [{ text_body: 'mañana Juan no va al entreno', created_at: hace(30_000) }];
        state.salientes = [sal('sofNov', 145000, 3)];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(preguntoConBotones()).toBe(true);
    });
});

describe('(N05) 3c: un cobro cuadra y el deportista tiene otra mensualidad abierta', () => {
    const SOCT_130 = men('sofOct', 130000, 10, 'Sofia Ruiz', 'c1');

    it('el recordatorio es de ESE cobro (y es el único) → se aplica sin preguntar el mes', async () => {
        pagosPendientesDeMock.mockResolvedValue([SOCT_130, SNOV]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        state.salientes = [sal('sofNov', 145000, 3)];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('sofNov', undefined);
        expect(sendInteractiveButtonsMock).not.toHaveBeenCalled();
    });

    it('sin recordatorio → se pregunta de qué mes (oct y nov de Sofía)', async () => {
        pagosPendientesDeMock.mockResolvedValue([SOCT_130, SNOV]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(opcionesPreguntadas()).toEqual(['sofNov', 'sofOct']);
    });
});

describe('(N38/D6) «ya registrado» por el camino REAL de `pagoYaRegistrado` (sin mock de la decisión)', () => {
    const conPagoYaRegistradoReal = async () => {
        const real = await vi.importActual<any>('../services/whatsapp-comprobante-de-ficha.service');
        pagoYaRegistradoMock.mockImplementation((...a: any[]) => real.pagoYaRegistrado(...a));
        return real;
    };

    it('sin cobros abiertos y un pago `paid` con la MISMA referencia → «ya registrado», cerrado como informativo', async () => {
        const real = await conPagoYaRegistradoReal();
        extractReceiptMock.mockResolvedValue(comprobante(150000, { reference: 'M12345678' }));
        state.pagadoConReferencia = { ref: 'M12345678', fila: { id: 'pago-viejo', concept: 'Mensualidad 10/2026' } };
        await runWhatsAppQueue();
        expect(enviados()).toContain(real.TEXTO_YA_REGISTRADO);
        expect(cierre()).toMatchObject({ status: 'ignored', result_type: 'none', result_ref_id: 'pago-viejo' });
    });

    it('(M5, auditoría 9) la consulta de la referencia normalizada FALLA → a la escuela («no se pudo verificar»), nunca «no registrado» en silencio', async () => {
        const real = await conPagoYaRegistradoReal();
        extractReceiptMock.mockResolvedValue(comprobante(150000, { reference: 'M12345678' }));
        state.falloOr = true;
        await runWhatsAppQueue();
        expect(enviados()).not.toContain(real.TEXTO_YA_REGISTRADO);
        expect(cierre()).toMatchObject({ status: 'ignored', result_type: 'escalated' });
        expect(cierre()?.error_message).toMatch(/No se pudo verificar si esa referencia ya estaba registrada/);
        expect(estampados()).toHaveLength(0);
    });

    it('otra referencia: nunca «ya registrado» (puede ser un pago nuevo del mismo valor)', async () => {
        const real = await conPagoYaRegistradoReal();
        extractReceiptMock.mockResolvedValue(comprobante(150000, { reference: 'M99999999' }));
        state.pagadoConReferencia = { ref: 'M12345678', fila: { id: 'pago-viejo', concept: 'Mensualidad 10/2026' } };
        await runWhatsAppQueue();
        expect(enviados()).not.toContain(real.TEXTO_YA_REGISTRADO);
        expect(cierre()?.result_type).not.toBe('none');
    });
});

// ─── Auditoría 7: las sondas del worker como tests (N1, N3, N4) ─────────────────────────────────────────────────

describe('auditoría 7: runWhatsAppQueue con recordatorio de Sofía', () => {
    const JB = men('juanB', 145000, 11, 'Juan Bueno', 'c2');
    const correr = async (cobros: any[], textos: string[], pie: string | null = null) => {
        pagosPendientesDeMock.mockResolvedValue(cobros);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        if (pie) state.claim = [FILA('f1', { media_caption: pie })];
        state.textos = textos.map((t, i) => ({ text_body: t, created_at: hace(30_000 + i * 1000) }));
        state.salientes = [sal('sofNov', 145000, 3)];
        await runWhatsAppQueue();
    };

    for (const t of ['bueno', 'ok bueno', 'bueno gracias', 'listo gracias']) {
        it(`(N1) Sofía Ruiz / Juan Bueno y «${t}» → Sofía por el recordatorio (un apellido común no nombra a nadie)`, async () => {
            await correr([SNOV, JB], [t]);
            expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('sofNov', undefined);
            expect(evaluatePaymentReceiptMock).not.toHaveBeenCalledWith('juanB', undefined);
            expect(enviados().join(' ')).not.toMatch(/de \*Juan/);
        });
    }

    it('(N1) pie «Bueno gracias» → Sofía', async () => {
        await correr([SNOV, JB], [], 'Bueno gracias');
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('sofNov', undefined);
    });

    for (const t of ['es de Juan, gracias profe', 'buenas tardes es de juan', 'el de juan señora', 'el de juan porfavor', 'de juan bendiciones']) {
        it(`(N3) «${t}» → Juan (texto entendido, nombre de pila inequívoco, su cobro cuadra)`, async () => {
            await correr([SNOV, JNOV], [t]);
            expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('juanNov', undefined);
            expect(evaluatePaymentReceiptMock).not.toHaveBeenCalledWith('sofNov', undefined);
        });
    }

    for (const t of ['no es de sofia es de juan', 'es de Juan no de Sofía', 'ese no es de sofia', 'Sofía no', 'creo que es de juan']) {
        it(`(N3/N4) «${t}» → se pregunta, nunca Sofía en silencio`, async () => {
            await correr([SNOV, JNOV], [t]);
            expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
            expect(estampados()).toHaveLength(0);
            expect(preguntoConBotones()).toBe(true);
            expect(enviados().join(' ')).not.toMatch(PROHIBIDO);
        });
    }

    it('(sombra #215) ráfaga con dos comprobantes («1. ANA Nov $90.000» / «2. LUCIANA $90.000») → se pregunta, nunca Ana por el nombre', async () => {
        const ANA = men('ana', 90000, 11, 'ANA MARIA SALCEDO BORRERO', 'ca');
        const LU = men('lu', 90000, 11, 'LUCIANA SALCEDO BORRERO', 'cl');
        pagosPendientesDeMock.mockResolvedValue([ANA, LU]);
        extractReceiptMock.mockResolvedValue(comprobante(90000));
        state.textos = ['Hola buenas tardes, te envío el soporte de pago de las 2 niñas. Mil gracias', '1. ANA Nov $90.000', '2. LUCIANA $90.000']
            .map((t, i) => ({ text_body: t, created_at: hace(30_000 - i * 1000) }));
        state.salientes = [];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(preguntoConBotones()).toBe(true);
        expect(opcionesPreguntadas()).toEqual(['ana', 'lu']);
    });

    it('(base v7, punto 3) tras el rechazo AUTOMÁTICO, el BFF no vuelve a escribir receipt_reference_norm en ese cobro', async () => {
        let antes = -1;
        evaluatePaymentReceiptMock.mockImplementation(async () => { antes = updatesPagos.length; return { action: 'rejected', reason: 'No coincide la cuenta.' } as any; });
        await correr([SNOV, JNOV], []);
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('sofNov', undefined);
        expect(antes).toBeGreaterThan(0);
        expect(updatesPagos.slice(antes).filter((u) => 'receipt_reference_norm' in u || 'ocr_reference' in u)).toEqual([]);
    });
});

describe('auditoría 8 (R1/R2): runWhatsAppQueue — el recordatorio del hermano no gana sobre el segundo nombre ni el parentesco', () => {
    const MC = men('mcNov', 145000, 11, 'Maria Camila Ruiz', 'c1');
    const MC4 = men('mcNov', 145000, 11, 'Maria Camila Ruiz Lopez', 'c1');
    const JD = men('jdNov', 145000, 11, 'Juan David Ruiz', 'c2');
    const correr = async (cobros: any[], recordado: string, textos: string[], pie: string | null = null, nota: string | null = null) => {
        pagosPendientesDeMock.mockResolvedValue(cobros);
        extractReceiptMock.mockResolvedValue(comprobante(145000, nota ? { description: nota } : {}));
        if (pie) state.claim = [FILA('f1', { media_caption: pie })];
        state.textos = textos.map((t, i) => ({ text_body: t, created_at: hace(30_000 + i * 1000) }));
        state.salientes = [sal(recordado, 145000, 3)];
        await runWhatsAppQueue();
    };

    // (R9-1, auditoría 9) Con un nombre de 3 palabras la segunda suele ser el primer apellido: ya no nombra. Ante la duda
    // se pregunta (el recordatorio de Juan tampoco vale: «Camila» es de otra persona).
    for (const t of ['es de Camila', 'pago de camila gracias', 'el de camila', 'Camila Ruiz']) {
        it(`(R1/R9-1) María Camila Ruiz (3 palabras) / Juan, recordatorio de Juan, «${t}» → se pregunta, nunca Juan`, async () => {
            await correr([MC, JNOV], 'juanNov', [t]);
            expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
            expect(estampados()).toHaveLength(0);
            expect(preguntoConBotones()).toBe(true);
            expect(enviados().join(' ')).not.toMatch(/de \*Juan/);
        });
    }

    it('(R1) «es de Maria Camila» (nombre de pila) con el recordatorio de Juan → María Camila', async () => {
        await correr([MC, JNOV], 'juanNov', ['es de Maria Camila']);
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('mcNov', undefined);
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalledWith('juanNov', undefined);
    });

    it('(R9-1) con 4 palabras («María Camila Ruiz López») el segundo nombre sí nombra: «es de Camila» → María Camila', async () => {
        await correr([MC4, JNOV], 'juanNov', ['es de Camila']);
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('mcNov', undefined);
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalledWith('juanNov', undefined);
    });

    it('(R1/R9-1) pie «Camila» con el recordatorio de Juan → se pregunta, nunca Juan', async () => {
        await correr([MC, JNOV], 'juanNov', [], 'Camila');
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(preguntoConBotones()).toBe(true);
    });

    it('(auditoría 9) sin texto, nota del comprobante «Camila» con el recordatorio de Juan → se pregunta, nunca Juan', async () => {
        await correr([MC, JNOV], 'juanNov', [], null, 'Camila');
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(estampados()).toHaveLength(0);
        expect(preguntoConBotones()).toBe(true);
    });

    for (const t of ['es de David', 'pago de david']) {
        it(`(R1/R9-1) Sofía / Juan David Ruiz (3 palabras), recordatorio de Sofía, «${t}» → se pregunta, nunca Sofía`, async () => {
            await correr([SNOV, JD], 'sofNov', [t]);
            expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
            expect(preguntoConBotones()).toBe(true);
        });
    }

    // (R9-1, auditoría 9) Sondas: el apellido de un hermano en el texto o en la nota nunca le lleva la plata.
    const SPL = men('splNov', 145000, 11, 'Sofia Perez Lopez', 'c1');
    const nuncaElHermano = (hermano: string) => {
        const llamados = evaluatePaymentReceiptMock.mock.calls.map((c: any[]) => c[0]);
        expect(llamados).not.toContain(hermano);
        if (llamados.length) expect(llamados).toEqual(['splNov']);
        else expect(preguntoConBotones()).toBe(true);
        expect(enviados().join(' ')).not.toMatch(/de \*Juan/);
    };
    for (const [t, hermano] of [['pago con mora', 'Juan Mora Lopez'], ['le envío la plata', 'Juan Plata Lopez']] as const) {
        it(`(R9-1) «${t}» con ${hermano} y el recordatorio de Sofía → Sofía o se pregunta, nunca el hermano`, async () => {
            await correr([SPL, men('jxNov', 145000, 11, hermano, 'c2')], 'splNov', [t]);
            nuncaElHermano('jxNov');
        });
    }
    for (const textos of [[], ['pago mensualidad']]) {
        it(`(R9-1) nota del OCR «ANDRES RUIZ» (el titular) ${textos.length ? 'y «pago mensualidad»' : 'sin texto'} con Juan Ruiz López → Sofía o se pregunta, nunca Juan`, async () => {
            await correr([SPL, men('jrNov', 145000, 11, 'Juan Ruiz Lopez', 'c2')], 'splNov', textos, null, 'ANDRES RUIZ');
            nuncaElHermano('jrNov');
        });
    }

    for (const t of ['es de él', 'el de el', 'es de este', 'son 2 mensualidades', 'pago de 2 mensualidades']) {
        it(`(M1, auditoría 9) Sofía / Juan, recordatorio de Juan, «${t}» con el monto de UNA → se pregunta`, async () => {
            await correr([SNOV, JNOV], 'juanNov', [t]);
            expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
            expect(preguntoConBotones()).toBe(true);
        });
    }

    it('(R1) «Ruiz» (apellido de los dos) con el recordatorio de Juan → se pregunta', async () => {
        await correr([SNOV, JNOV], 'juanNov', ['Ruiz']);
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(estampados()).toHaveLength(0);
        expect(preguntoConBotones()).toBe(true);
    });

    for (const t of ['es de mi hija', 'pago de la niña', 'pago de la hermana', 'es del hermano', 'el del niño gracias', 'pago de mi hijo']) {
        it(`(R2) Sofía / Juan, recordatorio de Juan, «${t}» → se pregunta (el parentesco no dice cuál)`, async () => {
            await correr([SNOV, JNOV], 'juanNov', [t]);
            expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
            expect(estampados()).toHaveLength(0);
            expect(preguntoConBotones()).toBe(true);
            expect(opcionesPreguntadas()).toEqual(['juanNov', 'sofNov']);
            expect(enviados().join(' ')).not.toMatch(PROHIBIDO);
        });
    }

    it('(R2, control) un solo deportista con cobros: «es de mi hija» con su recordatorio → su cobro', async () => {
        await correr([SNOV], 'sofNov', ['es de mi hija']);
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('sofNov', undefined);
    });

    it('(N1 sigue cerrado) «bueno gracias» con Sofía / Juan Bueno y el recordatorio de Sofía → Sofía', async () => {
        await correr([SNOV, men('juanB', 145000, 11, 'Juan Bueno', 'c2')], 'sofNov', ['bueno gracias']);
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('sofNov', undefined);
    });
});
