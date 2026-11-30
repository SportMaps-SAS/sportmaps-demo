/**
 * Claude como segundo lector de la aprobación automática (2026-11-09).
 *
 * Caso real de Monster: comprobante verde de $165.000 que cuadraba exacto, tope
 * de $400.000, y quedó «Por validar» porque producción solo tenía un proveedor
 * de OCR en la doble lectura (Gemini). Aquí el `ocr.service` es el REAL: decide
 * los proveedores con las variables de entorno de producción, Gemini responde
 * por un `fetch` falso y Claude por un SDK falso. El veredicto y la evidencia
 * de auto-aprobación también son los reales: lo único simulado es la red, la
 * base y el contexto de la escuela.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { baseVacia, supabaseFalso, type BaseFalsa } from '../jobs/base-falsa.test-helpers';
import { normalizeDestination } from './receipt-verdict';

const h = vi.hoisted(() => ({
    db: null as any,
    claude: vi.fn(),
    glosas: [] as any[][],
    /** (base v3) El contexto no trae el valor esperado: el veredicto no compara el monto (para probar el tope del BFF). */
    sinEsperado: false,
    /** (M48) El correo de aprobación: lo que recibió la plantilla. */
    correo: vi.fn(async (_d: any) => ({ subject: 's', html: 'h' })),
}));

vi.mock('../config/supabase', () => ({
    supabase: {
        from: (...a: any[]) => h.db.from(...a),
        rpc: (...a: any[]) => h.db.rpc(...a),
        storage: { from: (...a: any[]) => h.db.storage.from(...a) },
    },
}));
vi.mock('@anthropic-ai/sdk', () => {
    class Anthropic { messages = { create: h.claude }; }
    return { default: Anthropic };
});
vi.mock('./llm-usage.service', () => ({
    registrarUsoLlm: () => Promise.resolve(),
    tokensDeRespuesta: () => null,
}));
vi.mock('./receipt-context.service', () => ({
    buildVerdictContext: async (_school: string, args: any) => ({
        expectedAmount: h.sinEsperado ? null : args.expectedAmount,
        registeredAccounts: [normalizeDestination('3194505150')!],
        restrictedAccounts: [],
        dateWindowDays: 5,
        today: '2026-11-09',
        referenceAlreadyUsed: false,
        imageHashDuplicate: false,
    }),
}));
// (base v3) Con `sinEsperado` la evidencia se da por buena: así la prueba llega al tope propio del BFF (el comprobante
// tiene que cubrir el saldo) aunque las demás defensas no lo frenaran.
vi.mock('./receipt-verdict', async (orig) => {
    const real = await orig<typeof import('./receipt-verdict')>();
    return {
        ...real,
        evaluarEvidenciaAutoAprobacion: (...a: Parameters<typeof real.evaluarEvidenciaAutoAprobacion>) =>
            (h.sinEsperado ? { ok: true, faltas: [] } as any : real.evaluarEvidenciaAutoAprobacion(...a)),
    };
});
vi.mock('./glosa.service', () => ({
    autoCreateGlosaFromReasons: async (_id: string, _s: string, reasons: any[]) => { h.glosas.push(reasons); return 'glosa1'; },
    maybeAutoCreateGlosa: async () => null,
}));
vi.mock('../utils/emailClient', () => ({ emailClient: { send: async () => ({ success: true }) } }));
vi.mock('../utils/emailTemplates', () => ({
    BrandedEmailTemplates: { paymentConfirmation: (d: any) => h.correo(d) },
}));

import { evaluatePaymentReceipt } from './receipt-approval.service';

/** Lo que el comprobante muestra, en el formato del prompt común. */
const COMPROBANTE = {
    amount: 165000,
    currency: 'COP',
    date: '2026-11-08',
    time: '10:15',
    bank: 'Nequi',
    reference: 'M48217730',
    destination: '319 450 5150',
    destination_name: 'Monsters Volley Club',
    origin_name: 'Carolina Pérez',
    description: 'Mensualidad noviembre',
    is_receipt: true,
    is_transaction_list: false,
    missing_fields: [],
    raw_text: 'Nequi Envío realizado Para Monsters Volley Club 319 450 5150 $ 165.000 8 nov 2026 10:15 a.m. Referencia M48217730',
    suspicious_instructions: false,
};

/** JPEG de verdad en los primeros bytes: Claude recibe el tipo real. */
const IMAGEN = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x07]);

function leeGemini(json: Record<string, unknown>) {
    const fetchFalso = vi.fn(async (url: string) => {
        if (!String(url).includes('generativelanguage.googleapis.com')) throw new Error(`red inesperada: ${url}`);
        return new Response(JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] } }],
            modelVersion: 'gemini-flash-latest',
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchFalso);
    return fetchFalso;
}

function leeClaude(json: Record<string, unknown>) {
    h.claude.mockResolvedValue({
        model: 'claude-haiku-5-5',
        stop_reason: 'end_turn',
        content: [
            { type: 'thinking', thinking: '', signature: 'sig' },
            { type: 'text', text: JSON.stringify(json) },
        ],
        usage: { input_tokens: 1500, output_tokens: 300 },
    });
}

function escenario(): BaseFalsa {
    const base = baseVacia({
        payments: [{
            id: 'pay1', school_id: 's1', status: 'awaiting_approval', amount: 165000, amount_paid: 0,
            early_payment_discount_applied: null, receipt_url: 'padre1/1762600000_abc.jpg', receipt_image_sha256: null,
            parent_id: 'padre1', child_id: 'hijo1', team_id: null, concept: 'Mensualidad noviembre 2026',
            ocr_reference: 'M48217730', receipt_verdict: 'verde', receipt_verdict_reasons: [], amount_source: 'servidor',
        }],
        school_settings: [{ school_id: 's1', auto_approve_enabled: true, auto_approve_max_amount: 400000 }],
        profiles: [{ id: 'padre1', full_name: 'Carolina Pérez', email: 'c@x.co' }],
    });
    base.archivos['padre1/1762600000_abc.jpg'] = IMAGEN;
    base.rpc.auto_approve_payment = () => ({ data: true });
    return base;
}

const VARS = ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'GROQ_API_KEY', 'GROQ_OCR_MODEL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_OCR_MODEL', 'CLAUDE_OCR_MODEL'];
let guardado: Record<string, string | undefined> = {};
const logFalso = () => ({ info: vi.fn(), warn: vi.fn() });

beforeEach(() => {
    guardado = Object.fromEntries(VARS.map((v) => [v, process.env[v]]));
    for (const v of VARS) delete process.env[v];
    // Las variables de producción del 2026-11-09: sin OpenAI y sin modelo de visión en Groq.
    process.env.GEMINI_API_KEY = 'g';
    process.env.GROQ_API_KEY = 'q';
    process.env.ANTHROPIC_API_KEY = 'a';
    h.claude.mockReset();
    h.glosas = [];
});
afterEach(() => {
    delete process.env.GLOSAS_HABILITADAS;
    vi.unstubAllGlobals();
    for (const v of VARS) {
        if (guardado[v] === undefined) delete process.env[v];
        else process.env[v] = guardado[v];
    }
});

const aprobo = (base: BaseFalsa) => base.llamadasRpc.some((c) => c.nombre === 'auto_approve_payment');

describe('aprobación automática con Gemini (A) y Claude (B)', () => {
    it('(base v3) auto_approve_payment acredita COMPLETO: con un comprobante menor que el saldo NO se llama, aunque el veredicto salga verde', async () => {
        h.sinEsperado = true;
        try {
            const base = escenario();
            h.db = supabaseFalso(base);
            leeGemini({ ...COMPROBANTE, amount: 100000 });
            leeClaude({ ...COMPROBANTE, amount: 100000 });
            const log = logFalso();
            const r = await evaluatePaymentReceipt('pay1', log as any);
            expect(r.action).toBe('none');
            expect(aprobo(base)).toBe(false);
            expect(log.info).toHaveBeenCalledWith(expect.objectContaining({ leido: 100000, esperado: 165000 }), '[auto-approve] el comprobante no cubre el saldo → manual');
        } finally {
            h.sinEsperado = false;
        }
    });

    it('las dos lecturas coinciden → llama a auto_approve_payment y aprueba', async () => {
        const base = escenario();
        h.db = supabaseFalso(base);
        const fetchGemini = leeGemini(COMPROBANTE);
        leeClaude(COMPROBANTE);
        const log = logFalso();

        const r = await evaluatePaymentReceipt('pay1', log as any);

        expect(r.action).toBe('approved');
        expect(base.llamadasRpc.filter((c) => c.nombre === 'auto_approve_payment')).toEqual([
            { nombre: 'auto_approve_payment', args: { p_payment_id: 'pay1' } },
        ]);
        expect(fetchGemini).toHaveBeenCalledTimes(1);
        expect(h.claude).toHaveBeenCalledTimes(1);
        expect(h.claude.mock.calls[0][0].messages[0].content[0].source.media_type).toBe('image/jpeg');
        expect(log.info).toHaveBeenCalledWith(
            expect.objectContaining({ paymentId: 'pay1', providerA: 'gemini', providerB: 'claude' }),
            '[auto-approve] aprobado',
        );
        expect(h.glosas).toHaveLength(0);
    });

    it('(2026-11-27) glosas apagadas: Claude lee otro monto → NO aprueba y NO abre glosa (revisión manual)', async () => {
        const base = escenario();
        h.db = supabaseFalso(base);
        leeGemini(COMPROBANTE);
        leeClaude({ ...COMPROBANTE, amount: 156000 });

        const r = await evaluatePaymentReceipt('pay1', logFalso() as any);

        expect(r.action).toBe('none');
        expect(aprobo(base)).toBe(false);
        expect(h.glosas).toHaveLength(0);
    });

    it('Claude lee otro monto → NO aprueba (lectura inconsistente, glosa; con GLOSAS_HABILITADAS)', async () => {
        process.env.GLOSAS_HABILITADAS = 'true';
        const base = escenario();
        h.db = supabaseFalso(base);
        leeGemini(COMPROBANTE);
        leeClaude({ ...COMPROBANTE, amount: 156000 });

        const r = await evaluatePaymentReceipt('pay1', logFalso() as any);

        expect(r.action).not.toBe('approved');
        expect(aprobo(base)).toBe(false);
        expect(h.glosas.flat().map((x: any) => x.code)).toContain('LECTURA_INCONSISTENTE');
    });

    it('Claude lee otra referencia con el mismo monto → NO aprueba', async () => {
        const base = escenario();
        h.db = supabaseFalso(base);
        leeGemini(COMPROBANTE);
        leeClaude({ ...COMPROBANTE, reference: 'M48217739' });

        const r = await evaluatePaymentReceipt('pay1', logFalso() as any);

        expect(r.action).not.toBe('approved');
        expect(aprobo(base)).toBe(false);
    });

    it('Claude caído → sin lectura B no se aprueba (queda para revisión manual)', async () => {
        const base = escenario();
        h.db = supabaseFalso(base);
        leeGemini(COMPROBANTE);
        h.claude.mockRejectedValue(new Error('529 overloaded'));

        const r = await evaluatePaymentReceipt('pay1', logFalso() as any);

        expect(r.action).toBe('none');
        expect(aprobo(base)).toBe(false);
    });

    it('control (producción antes del arreglo): sin ANTHROPIC_API_KEY no hay segundo lector y no se aprueba nada', async () => {
        delete process.env.ANTHROPIC_API_KEY;
        const base = escenario();
        h.db = supabaseFalso(base);
        leeGemini(COMPROBANTE);
        leeClaude(COMPROBANTE);

        const r = await evaluatePaymentReceipt('pay1', logFalso() as any);

        expect(r.action).toBe('none');
        expect(aprobo(base)).toBe(false);
        expect(h.claude).not.toHaveBeenCalled();
    });
});

// ─── Spec seguridad-veredicto-comprobante §3.5 ───────────────────────────────
describe('lectura previa del sellado y fallback sin re-lectura', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const shaDe = (b: Uint8Array) => require('crypto').createHash('sha256').update(Buffer.from(b)).digest('hex');
    const LECTURA = {
        amount: 165000, currency: 'COP', date: '2026-11-08', time: '10:15', bank: 'Nequi', reference: 'M48217730',
        destination: '319 450 5150', destinationName: 'Monsters Volley Club', originName: 'Carolina Pérez',
        isReceipt: true, isTransactionList: false, missingFields: [], rawText: COMPROBANTE.raw_text, provider: 'gemini',
    };

    it('la lectura del sellado de ESTOS bytes vale como A: no se vuelve a leer con Gemini', async () => {
        const base = escenario();
        h.db = supabaseFalso(base);
        const fetchGemini = leeGemini(COMPROBANTE);
        leeClaude(COMPROBANTE);

        const r = await evaluatePaymentReceipt('pay1', logFalso() as any, {
            lecturaA: { provider: 'gemini', result: LECTURA as any, sha: shaDe(IMAGEN) },
        });

        expect(r.action).toBe('approved');
        expect(fetchGemini).not.toHaveBeenCalled();
        expect(h.claude).toHaveBeenCalledTimes(1);
    });

    it('una lectura previa de OTROS bytes no se usa: se lee de nuevo', async () => {
        const base = escenario();
        h.db = supabaseFalso(base);
        const fetchGemini = leeGemini(COMPROBANTE);
        leeClaude(COMPROBANTE);

        await evaluatePaymentReceipt('pay1', logFalso() as any, {
            lecturaA: { provider: 'gemini', result: LECTURA as any, sha: 'f'.repeat(64) },
        });

        expect(fetchGemini).toHaveBeenCalledTimes(1);
    });

    function sinAutoAprobacion(fila: Record<string, unknown>): BaseFalsa {
        const base = escenario();
        base.tablas.school_settings = [{ school_id: 's1', auto_approve_enabled: false, auto_approve_max_amount: 0 }];
        Object.assign(base.tablas.payments[0], fila);
        base.rpc.reject_payment_receipt = () => ({ data: { ok: true } });
        return base;
    }
    const rechazo = (base: BaseFalsa) => base.llamadasRpc.some((c) => c.nombre === 'reject_payment_receipt');

    it('rojo escrito por el navegador (sin server_verified) → no rechaza, queda manual', async () => {
        const base = sinAutoAprobacion({
            receipt_verdict: 'rojo', receipt_image_sha256_source: 'client_original',
            receipt_verdict_reasons: [{ code: 'DESTINO_NO_COINCIDE', level: 'rojo' }],
        });
        h.db = supabaseFalso(base);
        expect(await evaluatePaymentReceipt('pay1', logFalso() as any)).toEqual({ action: 'none' });
        expect(rechazo(base)).toBe(false);
    });

    it('rojo sellado por el servidor → rechazo automático, como siempre', async () => {
        const base = sinAutoAprobacion({
            receipt_verdict: 'rojo', receipt_image_sha256_source: 'server_verified',
            receipt_verdict_reasons: [{ code: 'DESTINO_NO_COINCIDE', level: 'rojo' }],
        });
        h.db = supabaseFalso(base);
        expect((await evaluatePaymentReceipt('pay1', logFalso() as any)).action).toBe('rejected');
        expect(rechazo(base)).toBe(true);
    });

    it('lectura fallida del servidor → sin glosa ni rechazo', async () => {
        const base = sinAutoAprobacion({
            receipt_verdict: 'amarillo', receipt_image_sha256_source: 'server_verified',
            receipt_verdict_reasons: [{ code: 'LECTURA_FALLIDA', level: 'amarillo' }],
        });
        h.db = supabaseFalso(base);
        expect(await evaluatePaymentReceipt('pay1', logFalso() as any)).toEqual({ action: 'none' });
        expect(rechazo(base)).toBe(false);
    });
});

// ─── (M48, auditoría 5 de pruebas) El estado FINAL tras aprobar: abono (`partial`) o pago completo ─────────────
describe('auto_approve_payment dejó el cobro `partial` → el correo dice «Abono a …» y se devuelve estadoFinal', () => {
    it('la relectura da `partial` → {action: approved, estadoFinal: partial} y el correo es de ABONO', async () => {
        const base = escenario();
        base.rpc.auto_approve_payment = () => { base.tablas.payments[0].status = 'partial'; return { data: true }; };
        h.db = supabaseFalso(base);
        h.correo.mockClear();
        leeGemini(COMPROBANTE);
        leeClaude(COMPROBANTE);
        const r = await evaluatePaymentReceipt('pay1', logFalso() as any);
        expect(r).toEqual({ action: 'approved', estadoFinal: 'partial' });
        expect(h.correo).toHaveBeenCalledTimes(1);
        expect(String(h.correo.mock.calls[0][0].concept)).toMatch(/^Abono a /);
        expect(h.correo.mock.calls[0][0].concept).toBe('Abono a Mensualidad noviembre 2026');
    });

    it('control: la relectura da `paid` → estadoFinal paid y el concepto original (pago completo)', async () => {
        const base = escenario();
        base.rpc.auto_approve_payment = () => { base.tablas.payments[0].status = 'paid'; return { data: true }; };
        h.db = supabaseFalso(base);
        h.correo.mockClear();
        leeGemini(COMPROBANTE);
        leeClaude(COMPROBANTE);
        const r = await evaluatePaymentReceipt('pay1', logFalso() as any);
        expect(r).toEqual({ action: 'approved', estadoFinal: 'paid' });
        expect(h.correo).toHaveBeenCalledTimes(1);
        expect(h.correo.mock.calls[0][0].concept).toBe('Mensualidad noviembre 2026');
        expect(h.correo.mock.calls[0][0].amount).toMatch(/165\.000/);
    });

    it('(base nueva) el LIBRO se niega (comprobante ya usado / de otra familia): auto_approve_payment → false → lo revisa una persona, sin correo', async () => {
        const base = escenario();
        base.rpc.auto_approve_payment = () => ({ data: false });
        h.db = supabaseFalso(base);
        h.correo.mockClear();
        leeGemini(COMPROBANTE);
        leeClaude(COMPROBANTE);
        const r = await evaluatePaymentReceipt('pay1', logFalso() as any);
        expect(r).toEqual({ action: 'none' });
        expect(h.correo).not.toHaveBeenCalled();
        expect(base.tablas.payments[0].status).toBe('awaiting_approval');
    });
});
