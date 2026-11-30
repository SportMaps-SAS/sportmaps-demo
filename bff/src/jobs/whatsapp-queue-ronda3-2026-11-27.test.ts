/**
 * Ronda 3 (2026-11-27): pruebas de punta a punta del worker que pidieron las auditorías y el modo sombra. Mismo
 * andamiaje que whatsapp-queue-caso-monster-2026-11-18.test.ts; datos inventados con los patrones reales.
 *   · Decisión del usuario: nunca «el más antiguo» en silencio; al día → aplica; 2+ meses → pregunta; el mes dicho
 *     manda; el recordatorio al que responde manda; lo organizado («mensualidad noviembre 145000 / Star vivo 110.000 /
 *     Mensualidad 125.000») se reparte.
 *   · H11, H5, H16, H13, H2, C16, C29, I-2 y la ventana real de tiempo (D6/H3).
 *   · Sombra #189 (sin monto), #333 (monto menor sin texto con varios deportistas).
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

// ─── Decisión del usuario: el cobro se elige por lo escrito, el recordatorio, y si no, se pregunta ─────────────

describe('decisión 2026-11-27: nunca «el más antiguo» en silencio', () => {
    const OCT = men('p-oct', 150000, 10, 'Laura Peña', 'c1');
    const NOV = men('p-nov', 150000, 11, 'Laura Peña', 'c1');

    it('(1) al día (UNA mensualidad abierta) + «pago mensualidad» y el monto cuadra → se aplica', async () => {
        pagosPendientesDeMock.mockResolvedValue([NOV]);
        state.claim = [FILA('f1', { media_caption: 'pago mensualidad' })];
        extractReceiptMock.mockResolvedValue(comprobante(150000));
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-nov', undefined);
    });

    it('(2) octubre y noviembre abiertos (mismo valor) + «pago mensualidad» → se PREGUNTA de qué mes, con botones', async () => {
        pagosPendientesDeMock.mockResolvedValue([OCT, NOV]);
        state.claim = [FILA('f1', { media_caption: 'pago mensualidad' })];
        extractReceiptMock.mockResolvedValue(comprobante(150000));
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(estampados()).toHaveLength(0);
        expect(preguntoConBotones()).toBe(true);
        expect(opcionesPreguntadas()).toEqual(['p-nov', 'p-oct']);
    });

    it('(2·bis) dos meses abiertos de valor DISTINTO y el monto es el de uno, sin decir el mes → no está al día: se pregunta', async () => {
        pagosPendientesDeMock.mockResolvedValue([OCT, { ...NOV, amount: 180000 }]);
        state.claim = [FILA('f1', { media_caption: 'pago mensualidad' })];
        extractReceiptMock.mockResolvedValue(comprobante(180000));
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(preguntoConBotones()).toBe(true);
    });

    it('(4) «pago de octubre» y el monto es el de octubre → octubre, aunque noviembre también esté abierto', async () => {
        pagosPendientesDeMock.mockResolvedValue([OCT, NOV]);
        state.claim = [FILA('f1', { media_caption: 'pago de octubre' })];
        extractReceiptMock.mockResolvedValue(comprobante(150000));
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-oct', undefined);
        expect(sendInteractiveButtonsMock).not.toHaveBeenCalled();
    });

    it('sin nada que lo aclare (sin texto, sin recordatorio) → pregunta; nunca al más antiguo', async () => {
        pagosPendientesDeMock.mockResolvedValue([OCT, NOV]);
        await runWhatsAppQueue();
        // Ni al más antiguo ni a ningún otro: no se evalúa nada hasta que la familia conteste.
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(estampados()).toHaveLength(0);
        expect(preguntoConBotones()).toBe(true);
        expect(opcionesPreguntadas()).toEqual(['p-nov', 'p-oct']);
    });

    it('(M08) CON abonos: monto MAYOR que los dos meses posibles y sin recordatorio → se pregunta, no se aplica', async () => {
        state.ajustes = { allow_installments: true };
        pagosPendientesDeMock.mockResolvedValue([OCT, NOV]);
        extractReceiptMock.mockResolvedValue(comprobante(160000));
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(estampados()).toHaveLength(0);
        expect(preguntoConBotones()).toBe(true);
        expect(opcionesPreguntadas()).toEqual(['p-nov', 'p-oct']);
    });

    it('(M11) ráfaga de 7 palabras sin palabra de pago que nombra al deportista y el mes → ese mes', async () => {
        pagosPendientesDeMock.mockResolvedValue([OCT, NOV]);
        state.textos = [{ text_body: 'Laura Peña categoría menores del club noviembre', created_at: hace(30_000) }];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-nov', undefined);
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledTimes(1);
    });

    it('(sombra #169) «PagoNov 2026 …» pegado se lee como noviembre', async () => {
        pagosPendientesDeMock.mockResolvedValue([OCT, NOV]);
        state.claim = [FILA('f1', { media_caption: 'PagoNov 2026 Laura Peña Menores' })];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-nov', undefined);
    });

    it('(sombra #186) «Laura Peña - menores noviembre» en la ráfaga (sin palabra de pago) cuenta: noviembre', async () => {
        pagosPendientesDeMock.mockResolvedValue([OCT, NOV]);
        state.textos = [{ text_body: 'Laura Peña - menores noviembre', created_at: en(60_000) }];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-nov', undefined);
    });

    it('(sombra #228) un texto de 20 min ANTES de la foto que dice el mes cuenta (ventana de 30 min)', async () => {
        pagosPendientesDeMock.mockResolvedValue([OCT, NOV]);
        state.textos = [{ text_body: 'les envío el comprobante de pago correspondiente al mes de noviembre', created_at: hace(20 * 60_000) }];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-nov', undefined);
    });
});

describe('decisión 2026-11-27: el recordatorio al que responde (caso Lina, Monster 2026-11-26)', () => {
    const COPA_MJ = { id: 'p-copa-mj', amount: 85000, concept: 'Copa Navidad Cuervos — María José Ruiz', due_date: '2026-12-01', child_id: 'c-mj', atleta: 'María José Ruiz', categoria: 'torneo' };
    const COPA_HNA = { id: 'p-copa-sofi', amount: 85000, concept: 'Copa Navidad Cuervos — Sofía Ruiz', due_date: '2026-12-01', child_id: 'c-sofi', atleta: 'Sofía Ruiz', categoria: 'torneo' };

    it('comprobante exacto que responde al recordatorio de «Copa Navidad … María José» → a ESE cobro', async () => {
        pagosPendientesDeMock.mockResolvedValue([COPA_MJ, COPA_HNA]);
        extractReceiptMock.mockResolvedValue(comprobante(85000));
        state.salientes = [{ payload: { step: 'cobro_cobro_unico_nuevo', payment_id: 'p-copa-mj', payment_ids: ['p-copa-mj'], monto_cobrado: 85000 }, created_at: hace(20 * 3600_000) }];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-copa-mj', undefined);
        expect(sendInteractiveButtonsMock).not.toHaveBeenCalled();
    });

    it('(D1, auditoría 5) el recordatorio era de la FAMILIA (cubría las dos copas, líder María José) → se pregunta', async () => {
        pagosPendientesDeMock.mockResolvedValue([COPA_MJ, COPA_HNA]);
        extractReceiptMock.mockResolvedValue(comprobante(85000));
        state.salientes = [{ payload: { step: 'cobro_cobro_unico_nuevo', payment_id: 'p-copa-mj', payment_ids: ['p-copa-mj', 'p-copa-sofi'], monto_cobrado: 170000 }, created_at: hace(20 * 3600_000) }];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(preguntoConBotones()).toBe(true);
    });

    it('(D1) un saliente viejo sin `payment_ids` (no se sabe si cubría uno o varios) no decide → se pregunta', async () => {
        pagosPendientesDeMock.mockResolvedValue([COPA_MJ, COPA_HNA]);
        extractReceiptMock.mockResolvedValue(comprobante(85000));
        state.salientes = [{ payload: { step: 'cobro_cobro_unico_nuevo', payment_id: 'p-copa-mj' }, created_at: hace(20 * 3600_000) }];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(preguntoConBotones()).toBe(true);
    });

    it('(D1) el recordatorio de UN cobro pero por OTRO valor (no es lo que trae el comprobante) → se pregunta', async () => {
        pagosPendientesDeMock.mockResolvedValue([COPA_MJ, COPA_HNA]);
        extractReceiptMock.mockResolvedValue(comprobante(85000));
        state.salientes = [{ payload: { step: 'cobro_cobro_unico_nuevo', payment_id: 'p-copa-mj', payment_ids: ['p-copa-mj'], monto_cobrado: 95000 }, created_at: hace(20 * 3600_000) }];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(preguntoConBotones()).toBe(true);
    });

    it('sin recordatorio de ninguno de los dos → se pregunta', async () => {
        pagosPendientesDeMock.mockResolvedValue([COPA_MJ, COPA_HNA]);
        extractReceiptMock.mockResolvedValue(comprobante(85000));
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(preguntoConBotones()).toBe(true);
    });
});

describe('decisión 2026-11-27: lo organizado se reparte (caso Luciana Reyes, Monster 2026-11-27 12:06)', () => {
    const MEN_LU = men('p-men-lu', 145000, 11, 'Luciana Reyes', 'c-lu');
    const STAR = { id: 'p-star', amount: 110000, concept: 'Star vivo — Luciana Reyes', due_date: '2026-11-20', child_id: 'c-lu', atleta: 'Luciana Reyes', categoria: 'otro' };
    const MEN_HNO = men('p-men-tomas', 125000, 11, 'Tomás Reyes', 'c-tomas');

    it('(3) «Mensualidad noviembre 145000 / Star vivo 110.000 / Mensualidad 125.000» por $380.000 → reparto en los 3, en revisión', async () => {
        pagosPendientesDeMock.mockResolvedValue([MEN_LU, STAR, MEN_HNO]);
        state.claim = [FILA('f1', { media_caption: 'Mensualidad noviembre 145000\nStar vivo 110.000\nMensualidad 125.000' })];
        extractReceiptMock.mockResolvedValue(comprobante(380000));
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(1);
        const cubrir = rpcMock.mock.calls.find((c) => c[0] === 'wa_cubrir_cobros_con_comprobante') as any[] | undefined;
        expect(cubrir).toBeTruthy();
        const todos = [cubrir![1].p_principal_id, ...cubrir![1].p_cobros].sort();
        expect(todos).toEqual(['p-men-lu', 'p-men-tomas', 'p-star']);
        expect(enviados().join(' ')).not.toMatch(PROHIBIDO);
    });

    it('(D8, auditoría 5) el reparto FALLA → a la familia solo lo que de verdad quedó con el comprobante; a la escuela, acción', async () => {
        pagosPendientesDeMock.mockResolvedValue([MEN_LU, STAR, MEN_HNO]);
        state.claim = [FILA('f1', { media_caption: ['Mensualidad noviembre 145000', 'Star vivo 110.000', 'Mensualidad 125.000'].join('\n') })];
        extractReceiptMock.mockResolvedValue(comprobante(380000));
        const previa = rpcMock.getMockImplementation()!;
        rpcMock.mockImplementation((name: string) => {
            if (name === 'wa_queue_claim') return Promise.resolve({ data: state.claim, error: null });
            if (name === 'wa_identify_staff_admin_by_phone') return Promise.resolve({ data: { estado: 'desconocido' } });
            if (name === 'wa_identify_by_phone') return Promise.resolve(state.rpcIdentifyByPhone);
            if (name === 'wa_cubrir_cobros_con_comprobante') return Promise.resolve({ data: null, error: { message: 'cobro_cambio' } });
            return Promise.resolve({ data: null, error: null });
        });
        try { await runWhatsAppQueue(); } finally { rpcMock.mockImplementation(previa); }
        expect(estampados()).toHaveLength(1);
        // El comprobante entero quedó en UN cobro: no se evalúa para aprobar (lo reparte la escuela).
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        const texto = enviados().join(' ');
        expect(texto).not.toMatch(/ y \*Star vivo|Star vivo.* y \*|cubre varios/);
        expect(texto).not.toMatch(PROHIBIDO);
        const c = cierre();
        expect(c).toMatchObject({ status: 'ignored', result_type: 'payment_receipt' });
        expect(String(c.error_message)).toContain('reparto_fallido');
    });

    it('si un concepto nombrado no tiene cobro (la suma no cuadra) → a la escuela, no se reparte', async () => {
        pagosPendientesDeMock.mockResolvedValue([MEN_LU, MEN_HNO]);
        state.claim = [FILA('f1', { media_caption: 'Mensualidad noviembre 145000\nStar vivo 110.000\nMensualidad 125.000' })];
        extractReceiptMock.mockResolvedValue(comprobante(380000));
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
    });
});

// ─── Sombra: plata ───────────────────────────────────────────────────────────

describe('modo sombra: errores de plata', () => {
    it('(#189) PDF sin monto leído con UN cobro abierto → nunca se aplica; a la escuela', async () => {
        pagosPendientesDeMock.mockResolvedValue([men('p-nov', 210000, 11, 'Salomé Olarte', 'c1')]);
        extractReceiptMock.mockResolvedValue(comprobante(null as any, { amount: null }));
        state.claim = [FILA('f1', { media_mime_type: 'application/pdf' })];
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        const c = cierre();
        expect(c).toMatchObject({ status: 'ignored', result_type: 'escalated' });
        expect(c.error_message).toMatch(new RegExp(`^${CODIGO_MONTO_SIN_LEER}: `));
        expect(enviados()[0]).toContain('Recibí tu comprobante');
    });

    it('(#333·bis) $20.000 sin otro deportista a la vista: menos del 20 % de la mensualidad → a la escuela, nunca abono', async () => {
        state.ajustes = { allow_installments: true };
        pagosPendientesDeMock.mockResolvedValue([men('p-abril', 145000, 11, 'Abril Sofía Mosquera', 'c-abril')]);
        extractReceiptMock.mockResolvedValue(comprobante(20000));
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        expect(cierre().error_message).toMatch(/^destino_dudoso: varias_personas: .*menos del 20 %/);
        expect(enviados().join(' ')).not.toMatch(/Quedan/);
    });

    it('(#333) $20.000 sin texto, un solo cobro abierto (Abril) y la hermana en el teléfono → a la escuela, nunca abono', async () => {
        state.ajustes = { allow_installments: true };
        pagosPendientesDeMock.mockResolvedValue([men('p-abril', 145000, 11, 'Abril Sofía Mosquera', 'c-abril')]);
        fichasPorTelefonoMock.mockResolvedValue({ childIds: [], unregisteredIds: ['u-yary'] });
        state.fichasSinCuenta = [{ id: 'u-yary', full_name: 'Yary Valentina Estepa Báez' }];
        extractReceiptMock.mockResolvedValue(comprobante(20000));
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        const c = cierre();
        expect(c).toMatchObject({ status: 'ignored', result_type: 'escalated' });
        expect(c.error_message).toMatch(/^destino_dudoso: varias_personas: /);
        expect(enviados().join(' ')).not.toMatch(/Quedan/);
    });
});

// ─── Auditoría de pruebas §6 ────────────────────────────────────────────────

describe('H16: único pendiente y monto MENOR con abonos', () => {
    beforeEach(() => { state.ajustes = { allow_installments: true }; });

    it('un solo deportista: queda en revisión como abono, «Quedan $80.000», sin «Listo» y sin aprobación automática', async () => {
        pagosPendientesDeMock.mockResolvedValue([men('p-oct', 180000, 10, 'Laura Peña', 'c1')]);
        extractReceiptMock.mockResolvedValue(comprobante(100000));
        await runWhatsAppQueue();
        expect(updatesPagos[0]?.status).toBe('awaiting_approval');
        expect(cierre().error_message).toMatch(/abono_en_revision: .*único cobro pendiente; monto menor/);
        expect(enviados()[0]).toMatch(/Quedan \*\$\s?80\.000\*/);
        expect(enviados()[0]).not.toMatch(/Listo/);
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
    });

    it('variante: otro deportista en el teléfono (sin cobro abierto) y sin texto → destino_dudoso, nunca abono', async () => {
        pagosPendientesDeMock.mockResolvedValue([men('p-oct', 180000, 10, 'Laura Peña', 'c1')]);
        fichasPorTelefonoMock.mockResolvedValue({ childIds: [], unregisteredIds: ['u-otra'] });
        state.fichasSinCuenta = [{ id: 'u-otra', full_name: 'Ana Gil Peña' }];
        extractReceiptMock.mockResolvedValue(comprobante(100000));
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        expect(cierre().error_message).toMatch(/^destino_dudoso: /);
    });
});

describe('H13: auto-aprobación', () => {
    it('approved → «quedó registrado en *X* ✅ (la escuela lo validó).», sin «Queda al día / Listo / Apliqué»', async () => {
        pagosPendientesDeMock.mockResolvedValue([men('p-nov', 150000, 11, 'Laura Peña', 'c1')]);
        evaluatePaymentReceiptMock.mockResolvedValue({ action: 'approved' } as any);
        await runWhatsAppQueue();
        expect(enviados()[0]).toMatch(/quedó registrado en \*.*\* ✅ \(la escuela lo validó\)\./);
        expect(enviados()[0]).not.toMatch(/Queda al día|Listo|Apliqué/);
    });

    it('approved con estadoFinal partial → «como *abono*» y «Todavía queda saldo»', async () => {
        pagosPendientesDeMock.mockResolvedValue([men('p-nov', 150000, 11, 'Laura Peña', 'c1')]);
        evaluatePaymentReceiptMock.mockResolvedValue({ action: 'approved', estadoFinal: 'partial' } as any);
        await runWhatsAppQueue();
        expect(enviados()[0]).toContain('como *abono*');
        expect(enviados()[0]).toContain('Todavía queda saldo');
    });

    it('(I-8) los textos de auto-aprobación están en UNA constante; «Tu cupo está confirmado» solo para cupos', () => {
        expect(TEXTOS_AUTO_APROBACION.cobro('', '*X*')).toBe('Recibí tu comprobante y quedó registrado en *X* ✅ (la escuela lo validó).');
        expect(TEXTOS_AUTO_APROBACION.venta('', 'para la *Clínica*', true)).toContain('Tu cupo está confirmado.');
        expect(TEXTOS_AUTO_APROBACION.venta('', 'de *Uniformes*', false)).not.toContain('cupo');
        expect(esVentaDeCupo('Clínica de armadores')).toBe(true);
        expect(esVentaDeCupo('Uniforme de competencia')).toBe(false);
    });
});

describe('H5: una venta abierta cede ante el monto de un cobro de la familia', () => {
    it('clínica de $60.000 abierta y un comprobante de $180.000 = la mensualidad → a la mensualidad, nunca a la clínica', async () => {
        const CLINICA = { id: 'p-clinica', amount: 60000, concept: 'Clínica de armadores — Laura Peña', due_date: '2026-11-20', child_id: 'c1', atleta: 'Laura Peña', categoria: 'clase_extra' };
        state.venta = { item: { id: 'it-clinica', name: 'Clínica de armadores' }, pago: CLINICA };
        state.decisionVenta = { tipo: 'aplicar', pago: CLINICA };
        pagosPendientesDeMock.mockResolvedValue([men('p-men', 180000, 11, 'Laura Peña', 'c1')]);
        extractReceiptMock.mockResolvedValue(comprobante(180000));
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-men', undefined);
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalledWith('p-clinica', expect.anything());
        expect(enviados().join(' ')).not.toMatch(/clínica/i);
    });
});

describe('H2: la RPC trae las identidades del teléfono', () => {
    it('`identidades.llaves.unregistered_ids` → se buscan los cobros de esa ficha aunque fichasPorTelefono no la vea', async () => {
        state.rpcIdentifyByPhone = { data: {
            estado: 'identificado', parent_id: 'mama',
            identidades: { fichas: [{ id: 'u-sara', nombre: 'Sara Valentina Plazas Velásquez' }], llaves: { parent_ids: ['mama'], child_ids: [], unregistered_ids: ['u-sara'] } },
        } };
        pagosPendientesDeMock.mockResolvedValue([{ id: 'p-torneo', amount: 85000, concept: 'Copa Monster — María Paula', due_date: '2026-11-20', child_id: null, atleta: null, categoria: 'torneo' }]);
        await runWhatsAppQueue();
        expect(pendientesPorLlavesMock).toHaveBeenCalledWith('school-1', expect.objectContaining({ unregisteredIds: ['u-sara'] }), expect.any(Map));
    });

    it('(efecto) los cobros de la ficha que trae la RPC entran en la decisión: un comprobante de su valor exacto va a ESA mensualidad', async () => {
        state.rpcIdentifyByPhone = { data: {
            estado: 'identificado', parent_id: 'mama',
            identidades: { fichas: [{ id: 'u-sara', nombre: 'Sara Valentina Plazas Velásquez' }], llaves: { parent_ids: ['mama'], child_ids: [], unregistered_ids: ['u-sara'] } },
        } };
        const TORNEO = { id: 'p-torneo', amount: 85000, concept: 'Copa Monster — María Paula', due_date: '2026-11-20', child_id: null, atleta: null, categoria: 'torneo' };
        const MEN_SARA = { id: 'p-men-sara', amount: 145000, concept: 'Mensualidad 11/2026 - Sara Valentina Plazas Velásquez', due_date: '2026-11-05', child_id: null, atleta: 'Sara Valentina Plazas Velásquez', categoria: 'mensualidad', persona: 'u:u-sara' };
        pagosPendientesDeMock.mockResolvedValue([TORNEO]);
        pendientesPorLlavesMock.mockResolvedValue([MEN_SARA]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        await runWhatsAppQueue();
        // Sin la RPC solo estaba el torneo de $85.000 y el comprobante de $145.000 no cuadraba con nada.
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-men-sara', undefined);
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalledWith('p-torneo', expect.anything());
    });
});

describe('C16 y C29 en el worker', () => {
    it('C16: pie «uniforme» + $180.000 y solo la mensualidad de $145.000 → otro_concepto, sin estampar', async () => {
        pagosPendientesDeMock.mockResolvedValue([men('p-men', 145000, 11, 'Laura Peña', 'c1')]);
        state.claim = [FILA('f1', { media_caption: 'uniforme' })];
        extractReceiptMock.mockResolvedValue(comprobante(180000));
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        expect(cierre()).toMatchObject({ status: 'ignored', result_type: 'escalated' });
        expect(cierre().error_message).toMatch(/^otro_concepto/);
    });

    it('C29: un cobro de $145.000 y un comprobante de $435.000 sin texto → destino_dudoso: excedente, sin «saldo a favor»', async () => {
        pagosPendientesDeMock.mockResolvedValue([men('p-men', 145000, 11, 'Laura Peña', 'c1')]);
        extractReceiptMock.mockResolvedValue(comprobante(435000));
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        expect(cierre().error_message).toMatch(/^destino_dudoso: excedente: /);
        expect(enviados().join(' ')).not.toMatch(/saldo a favor/);
    });
});

describe('I-2 en el worker: inscripción a la copa = torneo', () => {
    it('pie «inscripción copa navidad Sofía» y el monto exacto del torneo → se aplica al torneo', async () => {
        const TORNEO = { id: 'p-copa', amount: 85000, concept: 'Torneo Copa Navidad — Sofía Pérez', due_date: '2026-12-01', child_id: 'c1', atleta: 'Sofía Pérez', categoria: 'torneo' };
        pagosPendientesDeMock.mockResolvedValue([men('p-men', 145000, 11, 'Sofía Pérez', 'c1'), TORNEO]);
        state.claim = [FILA('f1', { media_caption: 'inscripción copa navidad Sofía' })];
        extractReceiptMock.mockResolvedValue(comprobante(85000));
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-copa', undefined);
    });
});

describe('H11 en el worker: la MISMA foto reenviada con un pie que corrige', () => {
    it('la imagen ya está en el torneo y el pie dice «Sara Valentina mensualidad y camisetas» → reclamo, nunca «ya lo había recibido»', async () => {
        state.mismaImagen = { id: 'p-torneo', concept: 'Copa Monster', status: 'awaiting_approval', payment_category: 'torneo', due_date: '2026-11-20' };
        state.claim = [FILA('f1', { media_caption: 'Sara Valentina mensualidad y camisetas' })];
        await runWhatsAppQueue();
        expect(enviados()).toEqual([TEXTO_RECLAMO_RECIBIDO]);
        const c = cierre();
        expect(c).toMatchObject({ status: 'ignored', result_type: 'escalated', result_ref_id: 'p-torneo' });
        expect(c.error_message).toMatch(/reclamo/);
        expect(c.error_message).toContain('la misma imagen ya está en Copa Monster');
    });

    it('negativa (I-4): la imagen está en la mensualidad de noviembre y el pie dice «mensualidad noviembre» → «ya lo había recibido»', async () => {
        state.mismaImagen = { id: 'p-nov', concept: 'Mensualidad 11/2026', status: 'awaiting_approval', payment_category: 'mensualidad', due_date: '2026-11-05' };
        state.claim = [FILA('f1', { media_caption: 'mensualidad noviembre' })];
        await runWhatsAppQueue();
        expect(enviados().join(' ')).not.toContain(TEXTO_RECLAMO_RECIBIDO);
        expect(cierre().error_message).not.toMatch(/reclamo/);
        // Lo que promete el título: le dice que YA lo tenía, y la fila queda con el cobro donde está.
        expect(enviados().join(' ')).toMatch(/ya lo había recibido/i);
        expect(cierre().result_ref_id).toBe('p-nov');
    });
});

describe('D6 / H3: ventana real de tiempo y espera del acuse', () => {
    const NOV = men('p-nov', 150000, 11, 'Laura Peña', 'c1');

    it('un texto a +60 s de la foto entra (y cambia la decisión); uno a +6 min no', async () => {
        pagosPendientesDeMock.mockResolvedValue([NOV]);
        state.claim = [FILA('f1', { created_at: hace(100_000) })];
        state.textos = [{ text_body: 'ese pago era de diciembre', created_at: new Date(Date.now() - 100_000 + 6 * 60_000).toISOString() }];
        await runWhatsAppQueue();
        // +6 min: fuera de la ventana; se aplica a noviembre.
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-nov', undefined);

        vi.clearAllMocks(); updatesCola.length = 0; updatesPagos.length = 0;
        pagosPendientesDeMock.mockResolvedValue([NOV]);
        extractReceiptMock.mockResolvedValue(comprobante(150000));
        evaluatePaymentReceiptMock.mockResolvedValue({ action: 'manual_review' });
        fichasPorTelefonoMock.mockResolvedValue({ childIds: [], unregisteredIds: [] });
        pendientesPorLlavesMock.mockResolvedValue([]);
        state.claim = [FILA('f2', { created_at: hace(100_000) })];
        state.textos = [{ text_body: 'ese pago era de diciembre', created_at: new Date(Date.now() - 100_000 + 60_000).toISOString() }];
        await runWhatsAppQueue();
        // +60 s: dentro; nombra otro mes → a la escuela, sin estampar.
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        expect(cierre().error_message).toMatch(/^destino_dudoso: otro_mes: /);
    });

    it('acuse (valores de producción): una foto SIN pie llegada hace 100 s todavía no se acusa; a los 90+90+1 s sí', () => {
        const ahora = Date.parse('2026-11-27T20:20:00Z');
        const fila = (msAtras: number, pie: string | null = null) => ({ created_at: new Date(ahora - msAtras).toISOString(), media_caption: pie });
        expect(esperaDelAcuse(fila(100_000), ahora, { acuseMs: 90_000, rafagaMs: 90_000 })).toBe(80_000);
        expect(esperaDelAcuse(fila(181_000), ahora, { acuseMs: 90_000, rafagaMs: 90_000 })).toBe(0);
        // Con pie no hay espera de ráfaga: a los 90 s.
        expect(esperaDelAcuse(fila(91_000, 'mensualidad noviembre'), ahora, { acuseMs: 90_000, rafagaMs: 90_000 })).toBe(0);
    });
});

describe('modo sombra: el pie del comprobante manda sobre la ráfaga (#229/#151)', () => {
    it('pie «Pago mensualidad mes noviembre Isabella Montañez» y un texto de OTRO comprobante sobre torneos → se aplica a noviembre', async () => {
        const NOV = men('p-nov', 180000, 11, 'Isabella Montañez', 'c-isa');
        const TORNEO = { id: 'p-torneo', amount: 90000, concept: 'Torneo relámpago — Isabella Montañez', due_date: '2026-11-20', child_id: 'c-isa', atleta: 'Isabella Montañez', categoria: 'torneo' };
        pagosPendientesDeMock.mockResolvedValue([NOV, TORNEO]);
        state.claim = [FILA('f1', { media_caption: 'Pago mensualidad mes noviembre Isabella Montañez' })];
        state.textos = [{ text_body: 'y este otro es el pago de los dos torneos', created_at: en(30_000) }];
        extractReceiptMock.mockResolvedValue(comprobante(180000));
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-nov', undefined);
    });

    it('(#151) «Pago octubre Salome Prieto» y «Remito pagos de noviembre» de la foto siguiente → octubre', async () => {
        const OCT = men('p-oct', 150000, 10, 'Salome Prieto', 'c-sal');
        const NOV = men('p-nov', 150000, 11, 'Salome Prieto', 'c-sal');
        pagosPendientesDeMock.mockResolvedValue([OCT, NOV]);
        state.claim = [FILA('f1', { media_caption: 'Pago octubre Salome Prieto' })];
        state.textos = [{ text_body: 'Remito pagos de noviembre', created_at: en(40_000) }];
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).toHaveBeenCalledWith('p-oct', undefined);
    });
});
