/**
 * Dorsales por pool (spec docs/specs/numeros-de-dorsal.md §5 y §6).
 * Migración 20261229125223_numeros_de_dorsal_por_pool.
 *
 *   GET    /api/v1/jersey-numbers/teams/:teamId/available?kind=&athleteId=   cuadrícula del pool (sin nombres)
 *   POST   /api/v1/jersey-numbers/claim                                      { teamId, kind, athleteId, number }
 *   POST   /api/v1/jersey-numbers/release                                    { teamId, kind, athleteId }
 *   GET    /api/v1/jersey-numbers/pools?schoolId=                            pools, grupos y conteos (staff)
 *   POST   /api/v1/jersey-numbers/pools                                      crea/actualiza un pool (admin)
 *   POST   /api/v1/jersey-numbers/pools/:id/lock                             { locked } (admin)
 *   DELETE /api/v1/jersey-numbers/pools/:id/numbers/:number                  libera un número (admin)
 *   POST   /api/v1/jersey-numbers/import/plan                                sugiere pools desde el Excel (solo lectura)
 *   POST   /api/v1/jersey-numbers/import/apply                               crea pools y marca los números como reservados (admin)
 *
 * AUTORIZACIÓN: todo con la identidad del USUARIO (userClient). Las RPC validan adentro
 * el alcance sobre ESE deportista / ESA escuela con auth.uid(); con service_role darían
 * 42501 porque no habría caller. Este router NO decide permisos: traduce errores.
 * Sesión: basta un token válido (un acudiente puede no tener membresía en school_members).
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { optionalAuth } from '../middlewares/authMiddleware';
import { userClient } from '../utils/userClient';
import { planearImportacion } from '../services/jersey-import.service';

const router = Router();

const Id = z.string().uuid();
const Kind = z.enum(['child', 'member', 'unregistered']);
const Numero = z.coerce.number().int().min(0).max(999);

function requireSesion(req: Request, res: Response, next: NextFunction) {
    optionalAuth(req, res, () => {
        if (!(req as any).user?.id) return res.status(401).json({ error: 'Token de autorización requerido.' });
        next();
    });
}

interface ErrorPg {
    code?: string;
    message?: string;
}

/** Texto sin el prefijo técnico («DORSAL_TOMADO: el número…» → «el número…»). */
const limpio = (m: string) => m.replace(/^[A-Z_]{4,}:\s*/, '');

/** Traduce el error de la RPC a HTTP. Solo se devuelve el mensaje que la RPC escribió para la persona. */
export function traducirError(e: ErrorPg): { status: number; body: { error: string; message?: string } } {
    const m = e.message ?? '';
    if (m.startsWith('DORSAL_TOMADO')) return { status: 409, body: { error: 'dorsal_tomado', message: limpio(m) } };
    if (m.startsWith('DORSAL_RESERVADO')) return { status: 409, body: { error: 'dorsal_reservado', message: limpio(m) } };
    if (m.startsWith('POOL_BLOQUEADO')) return { status: 403, body: { error: 'pool_bloqueado', message: limpio(m) } };
    if (e.code === '42501') return { status: 403, body: { error: 'sin_permiso' } };
    if (e.code === 'P0002') return { status: 404, body: { error: 'no_encontrado', message: m } };
    if (e.code === '22023') return { status: 400, body: { error: 'dato_invalido', message: m } };
    return { status: 500, body: { error: 'error_interno' } };
}

function fallo(req: Request, res: Response, e: ErrorPg, ctx: string) {
    const t = traducirError(e);
    if (t.status >= 500) req.log?.error({ err: e, ctx }, 'jersey-numbers: error no esperado');
    return res.status(t.status).json(t.body);
}

// ---------------------------------------------------------------- familia / entrenador / deportista

const QueryDisponible = z.object({ kind: Kind.optional(), athleteId: Id.optional() })
    .refine((q) => (q.kind === undefined) === (q.athleteId === undefined), { message: 'kind y athleteId van juntos' });

router.get('/teams/:teamId/available', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const teamId = Id.safeParse(req.params.teamId);
        const q = QueryDisponible.safeParse(req.query);
        if (!teamId.success || !q.success) return res.status(400).json({ error: 'dato_invalido' });

        const { data, error } = await userClient(req).rpc('jersey_available', {
            p_team_id: teamId.data,
            p_athlete_kind: q.data.kind ?? null,
            p_athlete_id: q.data.athleteId ?? null,
        });
        if (error) return fallo(req, res, error, 'available');
        res.setHeader('Cache-Control', 'no-store');
        res.json(data);
    } catch (err) {
        next(err);
    }
});

const BodyClaim = z.object({ teamId: Id, kind: Kind, athleteId: Id, number: Numero }).strict();

router.post('/claim', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const b = BodyClaim.safeParse(req.body);
        if (!b.success) return res.status(400).json({ error: 'dato_invalido' });
        const { data, error } = await userClient(req).rpc('claim_jersey_number', {
            p_team_id: b.data.teamId,
            p_athlete_kind: b.data.kind,
            p_athlete_id: b.data.athleteId,
            p_number: b.data.number,
        });
        if (error) return fallo(req, res, error, 'claim');
        res.json(data);
    } catch (err) {
        next(err);
    }
});

const BodyRelease = z.object({ teamId: Id, kind: Kind, athleteId: Id }).strict();

router.post('/release', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const b = BodyRelease.safeParse(req.body);
        if (!b.success) return res.status(400).json({ error: 'dato_invalido' });
        const { data, error } = await userClient(req).rpc('release_jersey_number', {
            p_team_id: b.data.teamId,
            p_athlete_kind: b.data.kind,
            p_athlete_id: b.data.athleteId,
        });
        if (error) return fallo(req, res, error, 'release');
        res.json(data);
    } catch (err) {
        next(err);
    }
});

// ---------------------------------------------------------------- escuela

/** Pools de la escuela con sus grupos y conteos. Lectura con la RLS del usuario (staff). */
router.get('/pools', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const schoolId = Id.safeParse(req.query.schoolId);
        if (!schoolId.success) return res.status(400).json({ error: 'dato_invalido' });
        const uc = userClient(req);

        const { data: pools, error: e1 } = await uc.from('jersey_number_pools')
            .select('id, name, season, min_number, max_number, locked')
            .eq('school_id', schoolId.data).order('name');
        if (e1) return fallo(req, res, e1, 'pools');
        const ids = (pools ?? []).map((p: any) => p.id);
        if (ids.length === 0) return res.json({ pools: [] });

        const [{ data: equipos, error: e2 }, { data: numeros, error: e3 }] = await Promise.all([
            uc.from('jersey_number_pool_teams').select('pool_id, team_id').in('pool_id', ids),
            uc.from('jersey_numbers').select('pool_id, athlete_id').in('pool_id', ids),
        ]);
        if (e2 || e3) return fallo(req, res, (e2 ?? e3) as ErrorPg, 'pools-detalle');

        res.json({
            pools: (pools ?? []).map((p: any) => {
                const nums = (numeros ?? []).filter((n: any) => n.pool_id === p.id);
                return {
                    ...p,
                    team_ids: (equipos ?? []).filter((t: any) => t.pool_id === p.id).map((t: any) => t.team_id),
                    ocupados: nums.length,
                    reservados: nums.filter((n: any) => n.athlete_id === null).length,
                };
            }),
        });
    } catch (err) {
        next(err);
    }
});

const BodyPool = z.object({
    schoolId: Id,
    name: z.string().trim().min(1).max(120),
    season: z.string().trim().max(20).default(''),
    teamIds: z.array(Id).max(60),
    min: z.number().int().min(0).max(999).default(0),
    max: z.number().int().min(0).max(999).default(99),
}).strict();

router.post('/pools', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const b = BodyPool.safeParse(req.body);
        if (!b.success) return res.status(400).json({ error: 'dato_invalido' });
        const { data, error } = await userClient(req).rpc('admin_set_jersey_pool', {
            p_school_id: b.data.schoolId,
            p_name: b.data.name,
            p_season: b.data.season,
            p_team_ids: b.data.teamIds,
            p_min: b.data.min,
            p_max: b.data.max,
        });
        if (error) return fallo(req, res, error, 'set-pool');
        res.json({ poolId: data });
    } catch (err) {
        next(err);
    }
});

router.post('/pools/:id/lock', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const id = Id.safeParse(req.params.id);
        const b = z.object({ locked: z.boolean() }).strict().safeParse(req.body);
        if (!id.success || !b.success) return res.status(400).json({ error: 'dato_invalido' });
        const { error } = await userClient(req).rpc('admin_lock_jersey_pool', { p_pool_id: id.data, p_locked: b.data.locked });
        if (error) return fallo(req, res, error, 'lock');
        res.json({ ok: true });
    } catch (err) {
        next(err);
    }
});

router.delete('/pools/:id/numbers/:number', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const id = Id.safeParse(req.params.id);
        const n = Numero.safeParse(req.params.number);
        if (!id.success || !n.success) return res.status(400).json({ error: 'dato_invalido' });
        const { data, error } = await userClient(req).rpc('admin_clear_jersey', { p_pool_id: id.data, p_number: n.data });
        if (error) return fallo(req, res, error, 'clear');
        res.json(data);
    } catch (err) {
        next(err);
    }
});

// ---------------------------------------------------------------- importador del Excel

const Categoria = z.object({
    name: z.string().trim().min(1).max(160),
    numbers: z.array(z.number().int().min(0).max(999)).max(1000),
}).strict();

const BodyPlan = z.object({ schoolId: Id, categories: z.array(Categoria).min(1).max(40) }).strict();

/** Solo lectura: cruza las categorías del Excel con los grupos y sugiere los pools. No escribe nada. */
router.post('/import/plan', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const b = BodyPlan.safeParse(req.body);
        if (!b.success) return res.status(400).json({ error: 'dato_invalido' });
        const { data: equipos, error } = await userClient(req).from('teams')
            .select('id, name').eq('school_id', b.data.schoolId).eq('active', true).order('name');
        if (error) return fallo(req, res, error, 'plan-teams');
        res.json({
            teams: equipos ?? [],
            plan: planearImportacion(b.data.categories, (equipos ?? []) as Array<{ id: string; name: string }>),
        });
    } catch (err) {
        next(err);
    }
});

const BodyApply = z.object({
    schoolId: Id,
    season: z.string().trim().max(20).default(''),
    pools: z.array(z.object({
        name: z.string().trim().min(1).max(120),
        teamIds: z.array(Id).max(60),
        numbers: z.array(z.number().int().min(0).max(999)).max(1000),
    }).strict()).min(1).max(40),
}).strict();

/**
 * Aplica lo que la escuela aprobó en pantalla. Cada pool son DOS llamadas (crear + importar);
 * ambas son idempotentes (upsert del pool y ON CONFLICT DO NOTHING en los números), así que
 * si algo falla a medias se puede repetir sin duplicar. Si un pool falla, se informa cuál y
 * los anteriores quedan hechos.
 */
router.post('/import/apply', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const b = BodyApply.safeParse(req.body);
        if (!b.success) return res.status(400).json({ error: 'dato_invalido' });
        const uc = userClient(req);

        // Dos pools con el mismo grupo se pisarían: el segundo MOVERÍA el grupo del primero.
        const vistos = new Set<string>();
        for (const p of b.data.pools) {
            for (const t of p.teamIds) {
                if (vistos.has(t)) return res.status(400).json({ error: 'grupo_repetido', message: 'Un grupo solo puede estar en un pool.' });
                vistos.add(t);
            }
        }

        const hechos: Array<{ name: string; poolId: string; reservados: number }> = [];
        for (const p of b.data.pools) {
            const max = Math.max(99, ...p.numbers);
            const { data: poolId, error: e1 } = await uc.rpc('admin_set_jersey_pool', {
                p_school_id: b.data.schoolId, p_name: p.name, p_season: b.data.season,
                p_team_ids: p.teamIds, p_min: 0, p_max: max,
            });
            if (e1) return fallo(req, res, e1, `apply-pool:${p.name}`);
            const { data: nuevos, error: e2 } = await uc.rpc('import_jersey_taken', {
                p_pool_id: poolId, p_numbers: [...new Set(p.numbers)],
            });
            if (e2) return fallo(req, res, e2, `apply-import:${p.name}`);
            hechos.push({ name: p.name, poolId: poolId as string, reservados: Number(nuevos) });
        }
        res.json({ pools: hechos });
    } catch (err) {
        next(err);
    }
});

export default router;
