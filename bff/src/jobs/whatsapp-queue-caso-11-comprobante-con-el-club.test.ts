/**
 * Caso 11 (Monster, 2026-12-01, fila 7cfd0618): comprobante PERDIDO. Iván (club) le escribió a la mamá a las 09:54:18
 * («no tenemos soporte…»), ella mandó la foto de un Bre-B de $118.750 a las 09:55:16 y a las 09:57:34 el BOT soltó
 * «¿a cuál cobro?» con 3 botones encima del club (Monster tiene `wa_modo_discreto='no'`, y el silencio de 12 h del
 * worker solo corría en modo discreto). Ahora: con el club en el chat (12 h) el bot NO habla, y como nadie va a
 * contestar «¿a cuál cobro?», el comprobante pasa YA a «Por clasificar». Datos inventados con la forma del caso real.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Mocks ───────────────────────────────────────────────────────────────────

const state = {
    conv: { data: { id: 'conv-1', parent_id: null, identified: false } as any },
    rpcStaffAdmin: { data: { estado: 'desconocido' } as any },
    rpcIdentifyByPhone: { data: { estado: 'desconocido' } as any },
    rpcInvitacion: { data: null as any },
    atencion: { atender: true, tipo: 'familia', botEncendido: true } as any,
    /** Mensajes entrantes de la familia alrededor del adjunto. */
    mensajes: [] as { text_body: string | null }[],
    /** Lo que devuelve invitacionPendienteVigente. */
    vigente: { invitacion: null, atletaInactivo: false } as any,
    /** Campos extra de la fila que devuelve el claim (pie, etc.). */
    filaExtra: {} as Record<string, unknown>,
};

/** Cada UPDATE a la cola queda acá, para ver cómo se cerró la fila. */
const updatesCola: any[] = [];

function makeChain(result: any, table?: string) {
    const chain: any = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        or: () => chain,
        gte: () => chain,
        lte: () => chain,
        ilike: () => chain,
        limit: () => chain,
        order: () => chain,
        insert: () => chain,
        update: (v: any) => { if (table === 'whatsapp_inbound_queue') updatesCola.push(v); return chain; },
        upsert: () => chain,
        maybeSingle: () => Promise.resolve(result),
        single: () => Promise.resolve(result),
        then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
    };
    return chain;
}

const FILA_BASE = {
    id: 'fila-1',
    integration_id: 'int-1',
    school_id: 'school-1',
    wa_phone_number: '573001234567',
    wa_message_id: 'wamid.abc',
    media_id: 'media-1',
    media_mime_type: 'image/jpeg',
    storage_path: null,
    retries: 0,
};

const rpcMock = vi.fn((name: string) => {
    if (name === 'wa_queue_claim') return Promise.resolve({ data: [{ ...FILA_BASE, ...state.filaExtra }], error: null });
    if (name === 'wa_identify_staff_admin_by_phone') return Promise.resolve(state.rpcStaffAdmin);
    if (name === 'wa_identify_by_phone') return Promise.resolve(state.rpcIdentifyByPhone);
    if (name === 'wa_invitacion_pendiente_por_telefono') return Promise.resolve(state.rpcInvitacion);
    if (name === 'wa_crear_comprobante_por_clasificar') return Promise.resolve({ data: { ok: true, id: 'pc-1', ya_existia: false }, error: null });
    return Promise.resolve({ data: null, error: null });
});

vi.mock('../config/supabase', () => ({
    supabase: {
        from: vi.fn((table: string) => {
            if (table === 'school_whatsapp_integrations') {
                return makeChain({ data: { id: 'int-1', school_id: 'school-1', access_token: 'tok', phone_number_id: 'pn-1' } }, table);
            }
            if (table === 'whatsapp_conversations') return makeChain(state.conv, table);
            if (table === 'whatsapp_messages') {
                // Entrantes = los textos de la familia; salientes (anti-repetición) = nada.
                const result = { data: state.mensajes as any[], error: null };
                const chain = makeChain(result, table);
                chain.eq = (col: string, val: any) => {
                    if (col === 'direction' && val === 'outbound') result.data = [];
                    return chain;
                };
                return chain;
            }
            return makeChain({ data: null, error: null }, table);
        }),
        rpc: (...args: any[]) => (rpcMock as any)(...args),
        storage: {
            from: () => ({
                download: vi.fn(() => Promise.resolve({ data: null, error: null })),
                upload: vi.fn(() => Promise.resolve({ data: {}, error: null })),
            }),
        },
    },
}));

const sendTextMessageMock = vi.fn((..._args: any[]) => Promise.resolve({ ok: true, waMessageId: 'wamid.out' }));
const downloadMediaMock = vi.fn((..._args: any[]) => Promise.resolve({ ok: true, base64: 'ZmFrZQ==', mimeType: 'image/jpeg' }));
vi.mock('../services/whatsapp.service', () => ({
    sendInteractiveButtons: (...a: any[]) => sendTextMessageMock(...a),
    downloadMedia: (...a: any[]) => downloadMediaMock(...a),
    sendTextMessage: (...a: any[]) => sendTextMessageMock(...a),
    aFormatoWhatsApp: (t: string) => t,
}));
vi.mock('../services/whatsapp-optin.service', () => ({
    estaDadoDeBaja: vi.fn(() => Promise.resolve(false)),
    AVISO_DADO_DE_BAJA: '',
    leerOptinsDeContactos: vi.fn(async () => []),
}));

const debeAtenderMock = vi.fn((..._args: any[]) => Promise.resolve(state.atencion));
vi.mock('../services/whatsapp-atencion.service', () => ({
    debeAtender: (...a: any[]) => debeAtenderMock(...a),
}));

const invitacionPendienteVigenteMock = vi.fn((..._a: any[]) => Promise.resolve(state.vigente));
vi.mock('../services/whatsapp-invitacion-vigente.service', () => ({
    invitacionPendienteVigente: (...a: any[]) => invitacionPendienteVigenteMock(...a),
}));

const abrirConsultaMock = vi.fn((..._a: any[]) => Promise.resolve());
vi.mock('../services/whatsapp-bot.service', () => ({
    abrirConsultaParaLaEscuela: (...a: any[]) => abrirConsultaMock(...a),
    ofrecerConsentimientoSiFalta: vi.fn(() => Promise.resolve()),
}));

const extractReceiptMock = vi.fn();
vi.mock('../services/ocr.service', () => ({
    extractReceipt: (...args: any[]) => extractReceiptMock(...args),
}));
const extractEnrollmentFormMock = vi.fn();
vi.mock('../services/enrollment-ocr.service', () => ({
    extractEnrollmentForm: (...args: any[]) => extractEnrollmentFormMock(...args),
}));
vi.mock('../services/receipt-context.service', () => ({
    buildVerdictContext: vi.fn(() => Promise.resolve({ registeredAccounts: [] })),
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
vi.mock('../services/receipt-approval.service', () => ({
    evaluatePaymentReceipt: vi.fn(() => Promise.resolve({ action: 'manual_review' })),
    redRejectionMessage: vi.fn(() => ''),
}));

const pagosPendientesDeMock = vi.fn();
const resolverPagoMock = vi.fn();
vi.mock('../services/whatsapp-receipt-matching.service', async () => ({
    ...(await vi.importActual<any>('../services/whatsapp-receipt-matching.service')),
    pagosPendientesDe: (...args: any[]) => pagosPendientesDeMock(...args),
    resolverPago: (...args: any[]) => resolverPagoMock(...args),
    describirPago: () => 'un pago',
    mensajeElegirPago: () => '¿A cuál de tus cobros va?',
}));

const { runWhatsAppQueue, motivoCualCobroConLaEscuela, textoComprobanteDeOferta, _paraPruebasH5 } = await import('./whatsapp-queue.job');

const COMPROBANTE = {
    isReceipt: true, isTransactionList: false, amount: 150000, destination: null,
    reference: 'REF9', bank: 'Bancolombia', date: '2026-10-03', provider: 'gemini',
};

/** El último cierre de la fila (status + result_type + error_message). */
const ultimoCierre = () => [...updatesCola].reverse().find((u) => u.status && u.status !== 'processing');
const textosEnviados = () => sendTextMessageMock.mock.calls.map((c) => c[2] as string);

beforeEach(() => {
    vi.clearAllMocks();
    updatesCola.length = 0;
    state.conv = { data: { id: 'conv-1', parent_id: null, identified: false } };
    state.rpcStaffAdmin = { data: { estado: 'desconocido' } };
    state.rpcIdentifyByPhone = { data: { estado: 'desconocido' } };
    state.rpcInvitacion = { data: null };
    state.mensajes = [];
    state.vigente = { invitacion: null, atletaInactivo: false };
    state.filaExtra = {};
    state.atencion = { atender: true, tipo: 'familia', botEncendido: true };
    extractReceiptMock.mockResolvedValue(COMPROBANTE);
    resolverPagoMock.mockReturnValue({ tipo: 'sin_pendientes' });
    pagosPendientesDeMock.mockResolvedValue([]);
});


const MIN = 60_000;
/** El eco de Iván desde el celular (sin `step`, sin `automatico`, ai_generated=false), hace `min` minutos. */
const ecoDelClub = (min: number) => ({
    direction: 'outbound', type: 'text', ai_generated: false, payload: { from: '573188682241' },
    text_body: 'Buen día, no tenemos soporte, ni en correo, ni en WhatsApp, ni en la app.',
    created_at: new Date(Date.now() - min * MIN).toISOString(), wa_timestamp: new Date(Date.now() - min * MIN).toISOString(),
});
const NOV = { id: 'p-nov', amount: 145000, concept: 'Mensualidad 11/2026 - Deportista Ejemplo', due_date: '2026-11-05', child_id: 'c-1' };
const DIC = { id: 'p-dic', amount: 145000, concept: 'Mensualidad 12/2026 - Deportista Ejemplo', due_date: '2026-12-05', child_id: 'c-1' };
const TORNEO = { id: 'p-tor', amount: 85000, concept: 'Torneo copa navidad - Deportista Ejemplo', due_date: '2026-12-05', child_id: 'c-1' };

describe('caso 11 — comprobante con el club en el chat (escuela con modo discreto apagado)', () => {
    beforeEach(() => {
        process.env.WHATSAPP_MODO_DISCRETO = 'false';
        process.env.WA_POR_CLASIFICAR_ESCUELAS = 'school-1';
        state.atencion = { atender: true, tipo: 'familia', botEncendido: true };
        state.rpcIdentifyByPhone = { data: { estado: 'identificado', parent_id: 'parent-1' } };
        state.conv = { data: { id: 'conv-1', parent_id: 'parent-1', identified: true } };
        extractReceiptMock.mockResolvedValue({ ...COMPROBANTE, amount: 118750, destination: null, bank: 'Bre-B' });
        pagosPendientesDeMock.mockResolvedValue([NOV, DIC, TORNEO]);
        resolverPagoMock.mockReturnValue({ tipo: 'preguntar', opciones: [NOV, DIC, TORNEO] });
    });
    afterEach(() => { delete process.env.WHATSAPP_MODO_DISCRETO; delete process.env.WA_POR_CLASIFICAR_ESCUELAS; });

    it('el club escribió hace 3 min: NO sale «¿a cuál cobro?»; la fila cierra al instante con el motivo de la escuela', async () => {
        state.mensajes = [ecoDelClub(3) as any];
        await runWhatsAppQueue();
        expect(sendTextMessageMock).not.toHaveBeenCalled();
        const c = ultimoCierre();
        expect(c).toMatchObject({ status: 'ignored', result_type: 'escalated' });
        expect(String(c.error_message)).toMatch(/^la escuela tomó la conversación — no se preguntó a qué cobro va/);
        expect(updatesCola.some((u) => u.status === 'waiting_user')).toBe(false);
    });

    it('…y queda registrado en «Por clasificar» (nunca solo en el chat)', async () => {
        state.mensajes = [ecoDelClub(3) as any];
        await runWhatsAppQueue();
        expect(rpcMock.mock.calls.some((c) => c[0] === 'wa_crear_comprobante_por_clasificar')).toBe(true);
    });

    it('el club escribió hace 11 h: sigue callado (ventana de 12 h)', async () => {
        state.mensajes = [ecoDelClub(11 * 60) as any];
        await runWhatsAppQueue();
        expect(sendTextMessageMock).not.toHaveBeenCalled();
    });

    it('sin el club en el chat: la pregunta sale como siempre', async () => {
        state.mensajes = [];
        await runWhatsAppQueue();
        expect(textosEnviados().join(' ')).toMatch(/A cuál de tus cobros/);
        expect(textosEnviados().join(' ')).not.toMatch(/aprobad/i);
    });

    it('el motivo nombra las opciones y la bandeja lo lee como «la escuela tomó» (→ Por clasificar)', async () => {
        const { motivoDeFila } = await import('../services/whatsapp-bandeja.service');
        const m = motivoCualCobroConLaEscuela([NOV, DIC, TORNEO] as any);
        expect(motivoDeFila({ id: 'x', status: 'ignored', error_message: m } as any).motivo).toBe('escuela_tomo');
    });
});

describe('caso 3 — comprobante de $130.500 de una convocatoria', () => {
    it('desempatada: nombra UNA oferta; nunca «aprobado»', () => {
        const t = textoComprobanteDeOferta(130500, ['Convocatorias equipos mayores de competencia — Superliga'], '');
        expect(t).toContain('para *Convocatorias equipos mayores de competencia — Superliga*');
        expect(t).not.toMatch(/ o |aprobad/i);
    });
    it('sigue ambigua: PREGUNTA para cuál es (no afirma «X o Y»)', () => {
        const t = textoComprobanteDeOferta(130500, ['Convocatorias equipos mayores', 'Convocatorias Sede Suba'], '');
        expect(t).toMatch(/¿Es para \*Convocatorias equipos mayores\* o para \*Convocatorias Sede Suba\*\?/);
        expect(t).not.toMatch(/aprobad/i);
    });
});

describe('H5 (auditoría) — cualquier pregunta silenciada (deportista, mes, nombre…) no deja la fila esperando', () => {
    it('silenciada: se cierra ya con el motivo de la escuela (→ «Por clasificar»), nunca waiting_user', async () => {
        _paraPruebasH5.marcarSilenciada('fila-h5');
        await _paraPruebasH5.esperarAlUsuario('fila-h5', {
            opciones: [], ocr: { amount: 118750 } as any, sha: 'x', storagePath: null, parentId: null, tipo: 'deportista',
        });
        expect(updatesCola.some((u) => u.status === 'waiting_user')).toBe(false);
        const c = ultimoCierre();
        expect(c).toMatchObject({ status: 'ignored', result_type: 'escalated' });
        expect(String(c.error_message)).toMatch(/^la escuela tomó la conversación — no se preguntó \(deportista\)/);
    });
    it('no silenciada: espera la respuesta como siempre', async () => {
        await _paraPruebasH5.esperarAlUsuario('fila-h5b', {
            opciones: [], ocr: { amount: 118750 } as any, sha: 'x', storagePath: null, parentId: null, tipo: 'deportista',
        });
        expect(updatesCola.some((u) => u.status === 'waiting_user')).toBe(true);
    });
});
