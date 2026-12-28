/**
 * Registro de aceptación de Términos y Política (tarea 0.2 del plan V2).
 * Ver docs/specs/legal-acceptances-plan.md §6.
 *
 * POST /api/legal/acceptances
 *
 * - Auth: `requireBasicAuth` (JWT válido, SIN exigir escuela: un atleta o acudiente
 *   recién registrado no tiene membresía y `requireAuth` le daría 403). Por eso el
 *   router se monta fuera de /api/v1, como favoritos.
 * - `user_id` sale SIEMPRE del token. Nunca del cuerpo.
 * - IP y user-agent salen SOLO del servidor. Nunca se devuelven.
 * - La versión declarada debe ser igual a la vigente (config/legal-versions.ts):
 *   no se guarda como aceptada una versión arbitraria del cliente.
 * - Un solo upsert idempotente (UNIQUE user_id+document+version): reintentos y doble
 *   clic no duplican, y la primera aceptación es la evidencia.
 * - Sin RPC a propósito: cada función nueva engorda el catálogo, que es lo que más
 *   quema Disk IO.
 */
import { Router, Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { supabase } from '../config/supabase';
import { requireBasicAuth } from '../middlewares/authMiddleware';
import { storeClientIp } from '../middlewares/storeRateLimit';
import { LEGAL_DOCS, LEGAL_VERSIONS, type LegalDoc } from '../config/legal-versions';

const router = Router();

const CHANNELS = ['signup', 'signup_google', 'reaccept_login', 'invitation'] as const;

const bodySchema = z
    .object({
        documents: z.array(z.enum(LEGAL_DOCS)).min(1).max(LEGAL_DOCS.length),
        versions: z
            .object({ terms: z.string().max(10).optional(), privacy: z.string().max(10).optional() })
            .strict(),
        channel: z.enum(CHANNELS),
        as_guardian: z.boolean().optional(),
        school_id: z.string().uuid().optional(),
        meta: z
            .object({ app: z.string().max(40).optional(), platform: z.string().max(40).optional() })
            .strict()
            .optional(),
    })
    .strict()
    .refine((b) => new Set(b.documents).size === b.documents.length, { message: 'documents repetidos' });

/** 10/min por TOKEN, no por IP: un colegio entero detrás de la misma IP no se bloquea entre sí. */
const limiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) =>
        `legal-acc-${createHash('sha256').update(String(req.headers.authorization ?? storeClientIp(req))).digest('hex').slice(0, 24)}`,
    validate: { keyGeneratorIpFallback: false },
});

const vigentes = () => ({ ...LEGAL_VERSIONS });

router.post('/acceptances', limiter, requireBasicAuth, async (req: Request, res: Response) => {
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'cuerpo_invalido' });
    const b = parsed.data;

    // 1. Quién es: del token, jamás del cuerpo.
    const token = (req as any).userToken as string;
    const { data: authData, error: authErr } = await supabase.auth.getUser(token);
    const user = authData?.user;
    if (authErr || !user) return res.status(401).json({ error: 'token_invalido' });

    // 2. Cada documento debe traer SU versión y debe ser la vigente. Versiones de documentos
    //    que no se piden no se aceptan (evita que viajen versiones "de más").
    for (const k of Object.keys(b.versions) as LegalDoc[]) {
        if (!b.documents.includes(k)) return res.status(400).json({ error: 'cuerpo_invalido' });
    }
    for (const doc of b.documents) {
        if (b.versions[doc] !== LEGAL_VERSIONS[doc]) {
            return res.status(409).json({ error: 'version_desactualizada', vigentes: vigentes() });
        }
    }

    // 3. 'signup_google' solo si la cuenta de verdad es de Google.
    if (b.channel === 'signup_google') {
        const proveedor = (user.app_metadata as any)?.provider;
        const identidades: string[] = Array.isArray(user.identities) ? user.identities.map((i: any) => i?.provider) : [];
        if (proveedor !== 'google' && !identidades.includes('google')) {
            return res.status(400).json({ error: 'canal_invalido' });
        }
    }

    // 4. school_id, si viene, debe ser una membresía ACTIVA de quien acepta.
    if (b.school_id) {
        const { data: m, error: mErr } = await supabase
            .from('school_members')
            .select('id')
            .eq('profile_id', user.id)
            .eq('school_id', b.school_id)
            .eq('status', 'active')
            .limit(1);
        if (mErr) return res.status(500).json({ error: 'error_interno' });
        if (!m || m.length === 0) return res.status(400).json({ error: 'school_id_invalido' });
    }

    // 5. Evidencia: IP y user-agent del servidor.
    const ipCruda = storeClientIp(req);
    const ip = isIP(ipCruda) ? ipCruda : null;
    const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 400) : null;

    const rows = b.documents.map((document) => ({
        user_id: user.id,
        document,
        version: LEGAL_VERSIONS[document],
        channel: b.channel,
        ip,
        user_agent: ua,
        school_id: b.school_id ?? null,
        as_guardian: b.as_guardian ?? false,
        meta: b.meta ?? {},
    }));

    // Una sola sentencia: ON CONFLICT DO NOTHING sobre (user_id, document, version).
    const { error } = await supabase
        .from('legal_acceptances')
        .upsert(rows, { onConflict: 'user_id,document,version', ignoreDuplicates: true });
    if (error) {
        console.error('[legal-acceptances] upsert', error.code, error.message);
        return res.status(500).json({ error: 'error_interno' });
    }

    return res.status(200).json({
        aceptadas: b.documents.map((document) => ({ document, version: LEGAL_VERSIONS[document] })),
        pendientes: [],
    });
});

export default router;
