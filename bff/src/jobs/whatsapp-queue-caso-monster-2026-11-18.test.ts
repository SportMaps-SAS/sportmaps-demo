/**
 * Caso real Monster 2026-11-18 de punta a punta (H1/H2/H3/H7/H9/H10, 2026-11-27). Una mamá con el teléfono de DOS
 * perfiles (ella deportista adulta + acudiente; su hija Sara Valentina sin cuenta, en unregistered_athletes) mandó
 * una foto de $205.000 SIN pie y un minuto después «Sara Valentina … mensualidad y camisetas». El bot respondió en
 * el mismo segundo «Listo: comprobante de $205.000 para torneo… Pagaste $120.000 de más: … saldo a favor» y dejó el
 * comprobante en el torneo de la mamá. Mismo andamiaje que whatsapp-queue-pagos-unicos.test.ts; datos inventados.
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
                const result: any = { data: [], error: null };
                const chain = makeChain(result, table);
                let saliente = false;
                chain.eq = (col: string, val: any) => {
                    if (col === 'direction' && val === 'outbound') saliente = true;
                    if (col === 'direction' && val === 'inbound') result.data = state.textos;
                    if (saliente && col === 'payload->>step' && val === 'ask_deportista' && state.yaPreguntado) result.data = [{ id: 'm-prev' }];
                    return chain;
                };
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
    ventaAbiertaDeContacto: vi.fn(() => Promise.resolve(null)),
    decidirComprobanteDeVenta: vi.fn(() => ({ tipo: 'seguir' })),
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

const { runWhatsAppQueue, aplicarComprobanteDeFicha } = await import('./whatsapp-queue.job');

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
});


const TORNEO_MAMA = { id: 'p-torneo', amount: 85000, concept: 'Copa Monster Sub-18 — María Paula Plazas Llanos', due_date: '2026-11-20', child_id: null, atleta: null, categoria: 'torneo' };
const MEN_SARA = { id: 'p-men-sara', amount: 145000, concept: 'Mensualidad 11/2026 - Sara Valentina Plazas Velásquez', due_date: '2026-11-05', child_id: null, atleta: 'Sara Valentina Plazas Velásquez', categoria: 'mensualidad', persona: 'u:u-sara' };
const CAM_SARA = { id: 'p-cam-sara', amount: 60000, concept: 'Camisetas — Sara Valentina Plazas Velásquez', due_date: '2026-11-10', child_id: null, atleta: 'Sara Valentina Plazas Velásquez', categoria: 'articulos', persona: 'u:u-sara' };
const TEXTO_SARA = { text_body: 'Sara Valentina Plazas mensualidad y camisetas', created_at: new Date(Date.now() + 60_000).toISOString() };

const estampados = () => updatesPagos.filter((u) => u.status === 'awaiting_approval');
const PROHIBIDO = /Listo|saldo a favor|de más|para \*?torneo|apliqu|al día/i;

describe('Monster 2026-11-18 de punta a punta', () => {
    beforeEach(() => {
        state.rpcIdentifyByPhone = { data: { estado: 'identificado', parent_id: 'mama' } };
        extractReceiptMock.mockResolvedValue(comprobante(205000));
        pagosPendientesDeMock.mockResolvedValue([TORNEO_MAMA]);
    });

    it('foto SIN pie + el texto de un minuto después + la ficha de Sara en el teléfono: NUNCA en el torneo de la mamá; (decisión 2026-11-27) se REPARTE en la mensualidad y las camisetas de Sara, en revisión', async () => {
        state.textos = [TEXTO_SARA];
        fichasPorTelefonoMock.mockResolvedValue({ childIds: [], unregisteredIds: ['u-sara'] });
        state.fichasSinCuenta = [{ id: 'u-sara', full_name: 'Sara Valentina Plazas Velásquez' }];
        pendientesPorLlavesMock.mockImplementation(async (_s: string, k: any) =>
            ((k?.unregisteredIds ?? []).includes('u-sara') ? [MEN_SARA, CAM_SARA] : []));
        await runWhatsAppQueue();
        // H2: se buscaron los cobros de la ficha del teléfono además de los del perfil.
        expect(pendientesPorLlavesMock).toHaveBeenCalledWith('school-1', expect.objectContaining({ unregisteredIds: ['u-sara'] }), expect.any(Map));
        // El principal (la mensualidad, la más antigua del reparto) lleva el comprobante; las camisetas quedan cubiertas.
        expect(estampados()).toHaveLength(1);
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalledWith('p-torneo', expect.anything());
        expect(rpcMock).toHaveBeenCalledWith('wa_cubrir_cobros_con_comprobante', expect.objectContaining({ p_principal_id: 'p-men-sara', p_cobros: ['p-cam-sara'] }));
        expect(enviados()).toHaveLength(1);
        expect(enviados()[0]).toContain('Recibí tu comprobante');
        expect(enviados()[0]).not.toMatch(PROHIBIDO);
    });

    it('si Sara debe DOS mensualidades y el texto no dice el mes: a la escuela con la repartición, solo «recibido»', async () => {
        state.textos = [TEXTO_SARA];
        fichasPorTelefonoMock.mockResolvedValue({ childIds: [], unregisteredIds: ['u-sara'] });
        state.fichasSinCuenta = [{ id: 'u-sara', full_name: 'Sara Valentina Plazas Velásquez' }];
        const MEN_SARA_OCT = { ...MEN_SARA, id: 'p-men-sara-oct', concept: 'Mensualidad 10/2026 - Sara Valentina Plazas Velásquez', due_date: '2026-10-05' };
        pendientesPorLlavesMock.mockImplementation(async (_s: string, k: any) =>
            ((k?.unregisteredIds ?? []).includes('u-sara') ? [MEN_SARA_OCT, MEN_SARA, CAM_SARA] : []));
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        const c = cierre();
        expect(c).toMatchObject({ status: 'ignored', result_type: 'escalated', matched_parent_id: 'mama' });
        expect(c.error_message).toMatch(/^otro_concepto: varios conceptos: mensualidad \+ uniforme/);
        expect(enviados()[0]).toContain('Recibí tu comprobante');
        expect(enviados()[0]).not.toMatch(PROHIBIDO);
    });

    it('sin ver la ficha de Sara (solo el torneo de la mamá): igual NO se estampa ni se promete nada', async () => {
        state.textos = [TEXTO_SARA];
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        expect(cierre()).toMatchObject({ status: 'ignored', result_type: 'escalated' });
        expect(enviados()[0]).not.toMatch(PROHIBIDO);
    });

    it('el texto solo nombra a Sara (sin conceptos): H1 2a → destino_dudoso: otra_persona, no excedente', async () => {
        state.textos = [{ text_body: 'ese pago es de Sara Valentina' }];
        fichasPorTelefonoMock.mockResolvedValue({ childIds: [], unregisteredIds: ['u-sara'] });
        state.fichasSinCuenta = [{ id: 'u-sara', full_name: 'Sara Valentina Plazas Velásquez' }];
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        const c = cierre();
        expect(c).toMatchObject({ status: 'ignored', result_type: 'escalated' });
        expect(c.error_message).toMatch(/^destino_dudoso: otra_persona: /);
        expect(c.pregunta_ocr).toBeTruthy();
        expect(enviados()[0]).toBe('Recibí tu comprobante de *$205.000* 📄 Se lo paso a la escuela para que lo revise con lo que me escribiste y te confirme por aquí.');
    });

    it('la foto sola, sin ningún texto: $205.000 sobre un torneo de $85.000 sobra más de la mitad → a la escuela (nunca «saldo a favor»)', async () => {
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        expect(cierre().error_message).toMatch(/^destino_dudoso: excedente: /);
        expect(enviados()[0]).not.toMatch(PROHIBIDO);
    });

    it('H2: con cobros de la mamá y de Sara y un monto exacto que no nombra a nadie, los botones incluyen los de las dos', async () => {
        fichasPorTelefonoMock.mockResolvedValue({ childIds: [], unregisteredIds: ['u-sara'] });
        pendientesPorLlavesMock.mockResolvedValue([MEN_SARA]);
        pagosPendientesDeMock.mockResolvedValue([{ ...TORNEO_MAMA, amount: 145000 }]);
        extractReceiptMock.mockResolvedValue(comprobante(145000));
        await runWhatsAppQueue();
        expect(estampados()).toHaveLength(0);
        const botones = sendInteractiveButtonsMock.mock.calls[0]?.[3] as any[];
        expect(botones?.length).toBe(2);
        // (D4) Que sean los de las DOS personas, no dos botones cualesquiera: las opciones guardadas con la pregunta
        // (a las que apuntan sm_cobro_1 / sm_cobro_2) son el torneo de la mamá y la mensualidad de Sara.
        const opciones = updatesCola.find((u) => u.status === 'waiting_user')?.pregunta_opciones ?? [];
        expect(opciones.map((o: any) => o.id).sort()).toEqual(['p-men-sara', 'p-torneo']);
        expect(botones.map((b: any) => b.id)).toEqual(['sm_cobro_1', 'sm_cobro_2']);
        expect(updatesCola.find((u) => u.status === 'waiting_user')).toBeTruthy();
    });
});

describe('H9: el cobro cambió entre la búsqueda y el estampado', () => {
    it('actualizado:false → nada de «recibido en tal cobro»; la fila queda en la bandeja (cobro_cambio) con las huellas', async () => {
        state.rpcIdentifyByPhone = { data: { estado: 'identificado', parent_id: 'parent-1' } };
        pagosPendientesDeMock.mockResolvedValue([{ id: 'p-oct', amount: 150000, concept: 'Mensualidad 10/2026', due_date: '2026-10-10', child_id: 'c1', atleta: 'Laura Peña', categoria: 'mensualidad' }]);
        extractReceiptMock.mockResolvedValue(comprobante(150000));
        state.cobroCambio = true;
        await runWhatsAppQueue();
        expect(evaluatePaymentReceiptMock).not.toHaveBeenCalled();
        const c = cierre();
        expect(c).toMatchObject({ status: 'ignored', result_type: 'escalated' });
        expect(c.error_message).toMatch(/^cobro_cambio: /);
        expect(c.pregunta_ocr).toBeTruthy();
        expect(enviados()[0]).toBe('Recibí tu comprobante de *$150.000* 📄 Se lo paso a la escuela para que lo revise y te confirme por aquí.');
    });
});
