/**
 * glosas.routes — API del ciclo de glosas (Fase 3). Montado en /api/v1/payments/glosas.
 *
 * El BFF es el único caller de los RPCs (service_role). Autoriza al usuario y pasa
 * su id como p_actor; el RPC hace la autorización fina. Endpoints admin usan
 * requireAuth; endpoints de acudiente usan validación JWT liviana (los padres no
 * son school_members, como en /extract-receipt).
 */

import { Router, Response } from 'express';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { requireAuth, AuthenticatedRequest } from '../middlewares/authMiddleware';
import {
    createGlosa, respondGlosa, conciliateGlosa, resolveGlosa, reopenGlosa, estadoDelCobroDeGlosa,
    listGlosasBySchool, listGlosasForParent,
    sendGlosaCreatedEmail, sendGlosaRespondedEmail, sendGlosaResolvedEmail,
    GlosaRpcError,
} from '../services/glosa.service';
import { sellarComprobante, respuestaDelSellado, limiteSellado } from '../services/comprobante-sellado.service';
import { glosasHabilitadas, MENSAJE_GLOSAS_APAGADAS } from '../services/glosas-bandera';

const router = Router();

// Cliente anon solo para validar JWTs de acudientes (sin membership de escuela).
const supabaseAnonClient = createClient(
    process.env.SUPABASE_URL || '',
    process.env.SUPABASE_ANON_KEY || '',
    { auth: { autoRefreshToken: false, persistSession: false } },
);

const REASONS = [
    'MONTO_DIFIERE', 'FECHA_FUERA_VENTANA', 'REFERENCIA_DUPLICADA', 'DESTINO_NO_COINCIDE',
    'CAMPOS_ILEGIBLES', 'LECTURA_INCONSISTENTE', 'NO_APARECE_EN_BANCO', 'OTRO',
] as const;

// Mapea el código Postgres del RPC a un HTTP status con mensaje claro.
function sendGlosaError(err: unknown, res: Response) {
    const code = err instanceof GlosaRpcError ? err.code : undefined;
    // (2026-11-27, base v3) Errores de negocio del núcleo de aprobación (P0001): texto claro, nunca un éxito.
    const msg = String((err as Error)?.message ?? '');
    // (Base v5) `supera_comprobante` del trigger llega con mensaje legible y el código en `details`.
    const detalle = String((err as GlosaRpcError)?.details ?? '');
    // (Base 20261127130504/…509) `comprobante_ya_aplicado` pasó a `comprobante_ya_acreditado` («en este u otros cobros»);
    // se leen los dos para que el BFF funcione con y sin la migración.
    if (/^comprobante_ya_(aplicado|acreditado)/.test(msg)) {
        return res.status(409).json({ error: 'No se aceptó: ese comprobante ya se acreditó (en este u otros cobros). Ratifica la aclaración o mueve el comprobante; si la familia pagó más, registra el abono con su comprobante.', code: 'comprobante_ya_acreditado' });
    }
    if (/^glosa_sin_comprobante/.test(msg)) {
        return res.status(409).json({ error: 'No se aceptó: el cobro ya no está en aclaración con su comprobante. Resuélvelo desde Pagos o ratifica la aclaración.', code: 'glosa_sin_comprobante' });
    }
    if (/^glosa_no_reabrible/.test(msg)) {
        return res.status(409).json({ error: 'No se puede reabrir: el comprobante ya se soltó del cobro o el cobro ya no está abierto. Pide a la familia que lo envíe de nuevo.', code: 'glosa_no_reabrible' });
    }
    if (/^comprobante_otra_familia/.test(msg)) {
        return res.status(409).json({ error: 'No se aceptó: ese comprobante ya pagó un cobro de otra familia.', code: 'comprobante_otra_familia' });
    }
    if (/^supera_comprobante/.test(msg) || /^supera_comprobante\b/.test(detalle) || /^El comprobante trae /.test(msg)) {
        return res.status(409).json({ error: 'No se aceptó: el comprobante trae menos de lo que se iba a registrar.', code: 'supera_comprobante' });
    }
    if (/^nivel_3: el comprobante no cubre el cobro y la escuela no recibe abonos/.test(msg)) {
        return res.status(409).json({ error: 'No se aceptó: el comprobante no cubre el cobro y la escuela no recibe abonos. Ratifica la aclaración o pide el resto.', code: 'nivel_3' });
    }
    if (/^cobro_cambio/.test(msg)) {
        return res.status(409).json({ error: 'El cobro cambió mientras tanto. Actualiza la pantalla y vuelve a intentarlo.', code: 'cobro_cambio' });
    }
    if (/^sin_comprobante/.test(msg)) {
        return res.status(409).json({ error: 'El cobro ya no tiene un comprobante en revisión.', code: 'sin_comprobante' });
    }
    switch (code) {
        case '23505':
            return res.status(409).json({ error: 'Este pago ya tiene una aclaración en curso.' });
        case '42501':
            return res.status(403).json({ error: 'No estás autorizado para esta acción.' });
        case '02000':
            return res.status(404).json({ error: 'No encontrado.' });
        case '22023':
            return res.status(400).json({ error: (err as Error).message });
        default:
            return res.status(500).json({ error: 'No se pudo procesar la glosa.' });
    }
}

/** Valida el JWT y devuelve el user, o responde 401. Para endpoints de acudiente. */
async function getJwtUser(req: AuthenticatedRequest, res: Response) {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Token de autorización requerido.' });
        return null;
    }
    const token = authHeader.split(' ')[1];
    const { data: { user }, error } = await supabaseAnonClient.auth.getUser(token);
    if (error || !user) {
        res.status(401).json({ error: 'Token inválido o expirado.' });
        return null;
    }
    return user;
}

// ── Admin ───────────────────────────────────────────────────────────────────

const CreateSchema = z.object({
    paymentId: z.string().uuid(),
    reason: z.enum(REASONS),
    reasonDetail: z.unknown().optional(),
    respondsBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

router.post('/', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    // Glosas apagadas (2026-11-27): no se abren nuevas; ver y resolver las que existen sigue igual.
    if (!glosasHabilitadas()) return res.status(409).json({ error: MENSAJE_GLOSAS_APAGADAS, code: 'GLOSAS_DESACTIVADAS' });
    const parsed = CreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.issues });
    try {
        const id = await createGlosa(
            req.user.id, parsed.data.paymentId, parsed.data.reason,
            parsed.data.reasonDetail ?? null, parsed.data.respondsBy,
        );
        void sendGlosaCreatedEmail(id, req.log);
        return res.status(201).json({ id });
    } catch (err) {
        req.log?.warn({ err }, '[glosa] create falló');
        return sendGlosaError(err, res);
    }
});

router.post('/:id/conciliate', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
        await conciliateGlosa(req.user.id, String(req.params.id));
        return res.json({ ok: true });
    } catch (err) {
        return sendGlosaError(err, res);
    }
});

const ResolveSchema = z.object({
    outcome: z.enum(['ACEPTADA', 'RATIFICADA']),
    resolutionNote: z.string().trim().min(1, 'La nota es obligatoria'),
});

router.post('/:id/resolve', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    // (Auditoría H2, atacante) Con las glosas apagadas tampoco se resuelven por la API: ACEPTADA aprobaba el cobro con
    // el comprobante de la glosa por un camino que la pantalla ya no ofrece. Las que vencen las ratifica el cron.
    if (!glosasHabilitadas()) return res.status(409).json({ error: MENSAJE_GLOSAS_APAGADAS, code: 'GLOSAS_DESACTIVADAS' });
    const parsed = ResolveSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.issues });
    try {
        await resolveGlosa(req.user.id, String(req.params.id), parsed.data.outcome, parsed.data.resolutionNote);
        void sendGlosaResolvedEmail(String(req.params.id), parsed.data.outcome, req.log);
        // (2026-11-27, base v3) ACEPTADA puede dejar el cobro `partial` (abono) sin lanzar: se relee y se devuelve el
        // estado real para que la pantalla no diga «aprobado» de un abono.
        const cobro = await estadoDelCobroDeGlosa(String(req.params.id));
        return res.json({
            ok: true, estado: cobro?.estado ?? null, es_abono: cobro?.esAbono ?? false,
            // (Base v5) Quedó pagado pero con revisión (el comprobante también acreditó en otra identidad): se muestra.
            ...(cobro?.revisar ? { revisar: cobro.revisar } : {}),
        });
    } catch (err) {
        req.log?.warn({ err }, '[glosa] resolve falló');
        return sendGlosaError(err, res);
    }
});

const ReopenSchema = z.object({ note: z.string().trim().min(1, 'La nota es obligatoria') });

router.post('/:id/reopen', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    // (Auditoría H2) Reabrir devuelve el comprobante al cobro: con las glosas apagadas, no.
    if (!glosasHabilitadas()) return res.status(409).json({ error: MENSAJE_GLOSAS_APAGADAS, code: 'GLOSAS_DESACTIVADAS' });
    const parsed = ReopenSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.issues });
    try {
        await reopenGlosa(req.user.id, String(req.params.id), parsed.data.note);
        return res.json({ ok: true });
    } catch (err) {
        return sendGlosaError(err, res);
    }
});

router.get('/', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const status = typeof req.query.status === 'string' ? req.query.status : undefined;
        const rows = await listGlosasBySchool(req.schoolId, status);
        return res.json(rows);
    } catch (err) {
        return sendGlosaError(err, res);
    }
});

// auto-evaluate (Fase 5). Desde 2026-11-25 DELEGA en el sellado
// (POST /api/v1/payments/:id/sellar-comprobante, spec seguridad-veredicto-comprobante
// §3.3): la PWA instalada vieja sigue llamando aquí después de escribir su propio
// veredicto, y el servidor lo pisa con la lectura del archivo guardado antes de
// decidir (auto-aprobar / glosa / rechazo). La autorización es la del sellado:
// familia del cobro (también el hijo con `parent_id` NULL, que antes daba 403) o
// administración de la escuela. Mismo cupo que el sellado.
router.post('/auto-evaluate', limiteSellado, async (req: AuthenticatedRequest, res: Response) => {
    const user = await getJwtUser(req, res);
    if (!user) return;
    const paymentId = typeof req.body?.paymentId === 'string' ? req.body.paymentId : null;
    if (!paymentId || !z.string().uuid().safeParse(paymentId).success) {
        return res.status(400).json({ error: 'paymentId requerido' });
    }
    const r = await sellarComprobante(paymentId, { uid: user.id }, req.log);
    const { status, body } = respuestaDelSellado(r);
    return res.status(status).json(body); // { verdict, action: 'approved'|'glosa'|'rejected'|'none', glosaId, duplicado }
});

// ── Acudiente (JWT liviano) ──────────────────────────────────────────────────

const RespondSchema = z.object({
    responseText: z.string().trim().min(1, 'Escribe tu aclaración'),
    responseFiles: z.unknown().optional(),
});

router.post('/:id/respond', async (req: AuthenticatedRequest, res: Response) => {
    const user = await getJwtUser(req, res);
    if (!user) return;
    const parsed = RespondSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.issues });
    try {
        await respondGlosa(user.id, String(req.params.id), parsed.data.responseText, parsed.data.responseFiles ?? null);
        void sendGlosaRespondedEmail(String(req.params.id), req.log);
        return res.json({ ok: true });
    } catch (err) {
        return sendGlosaError(err, res);
    }
});

router.get('/mine', async (req: AuthenticatedRequest, res: Response) => {
    const user = await getJwtUser(req, res);
    if (!user) return;
    try {
        const rows = await listGlosasForParent(user.id);
        return res.json(rows);
    } catch (err) {
        return sendGlosaError(err, res);
    }
});

export default router;
