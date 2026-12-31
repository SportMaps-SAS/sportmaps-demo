/**
 * Ficha del deportista — lectura (plan docs/specs/ficha-y-progreso-unificado.md, U3).
 *
 *   GET /api/v1/fichas/:subjectType/:subjectId?school_id=<uuid>&periodo=<uuid>
 *
 * AUTORIZACIÓN con la identidad del USUARIO (userClient), nunca con service_role:
 *   1. `ficha_jugador_puede_ver` decide el nivel ('admin' | 'coach' | 'familia' | 'ninguno').
 *      'ninguno' → 404 (no se revela que existe).
 *   2. Flag `school_settings.ficha_tecnica_enabled` apagado → 404 `ficha_no_habilitada`
 *      (se lee con la RLS del usuario; si no la puede leer, se trata como apagada).
 *   3. La familia además pregunta `ficha_jugador_familia_ve_media` (menores de 10 años).
 * Solo DESPUÉS de autorizar se lee con service_role, y solo la lista blanca del armador
 * (services/ficha-jugador.service.ts). Nunca salen lesiones, documento ni datos de salud.
 *
 * Sesión: basta un token válido (no se exige membresía en school_members): quien decide
 * es la base. Un acudiente puede no tener membresía en la escuela del hijo.
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { supabase } from '../config/supabase';
import { optionalAuth } from '../middlewares/authMiddleware';
import { userClient } from '../utils/userClient';
import { armarFicha, type NivelFicha, type SubjectType } from '../services/ficha-jugador.service';
import { armarTablero } from '../services/ficha-tablero.service';
import { armarPendientes } from '../services/ficha-pendientes.service';

const router = Router();

const Id = z.string().uuid();
const Tipo = z.enum(['child', 'profile', 'unregistered']);

function requireSesion(req: Request, res: Response, next: NextFunction) {
    optionalAuth(req, res, () => {
        if (!(req as any).user?.id) return res.status(401).json({ error: 'Token de autorización requerido.' });
        next();
    });
}

const noEncontrado = (res: Response, error = 'no_encontrado') => res.status(404).json({ error });

/**
 * U4 — Tablero del periodo para el entrenador:
 *   GET /api/v1/fichas/periodo/:periodoId/tablero?school_id=<uuid>
 * Autoriza leyendo el periodo con la RLS del USUARIO (solo lo ven el admin de la escuela y los
 * entrenadores del equipo): sin fila = 404. Después lee con service_role. Solo lectura: guardar y
 * firmar van por las RPC con la sesión del navegador.
 */
router.get('/periodo/:periodoId/tablero', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const periodo = Id.safeParse(req.params.periodoId);
        const school = Id.safeParse(req.query.school_id);
        if (!periodo.success) return noEncontrado(res);
        if (!school.success) return res.status(400).json({ error: 'school_id_requerido' });

        const uc = userClient(req);
        const { data: fila, error: errPeriodo } = await uc.from('ficha_jugador_periodos')
            .select('id, school_id, team_id, nombre, tipo, inicio, fin, ventana_abre, ventana_cierra, califica, estado, attr_keys')
            .eq('id', periodo.data).eq('school_id', school.data).maybeSingle();
        if (errPeriodo) {
            req.log?.error({ err: errPeriodo }, 'lectura del periodo falló');
            return res.status(500).json({ error: 'no_se_pudo_autorizar' });
        }
        if (!fila) return noEncontrado(res);

        const { data: ajustes } = await uc.from('school_settings')
            .select('ficha_tecnica_enabled').eq('school_id', school.data).maybeSingle();
        if (!(ajustes as any)?.ficha_tecnica_enabled) return noEncontrado(res, 'ficha_no_habilitada');

        const tablero = await armarTablero(supabase, { schoolId: school.data, periodo: fila as any });
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.json(tablero);
    } catch (err) {
        next(err);
    }
});

/**
 * U4 — «Qué me falta calificar» (tarjetas del Hoy del entrenador):
 *   GET /api/v1/fichas/pendientes?school_id=<uuid>
 * Los periodos se leen con la RLS del USUARIO (el entrenador solo ve los de sus equipos; la
 * administración, los de la escuela). Devuelve solo conteos por equipo y periodo.
 */
router.get('/pendientes', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const school = Id.safeParse(req.query.school_id);
        if (!school.success) return res.status(400).json({ error: 'school_id_requerido' });

        const uc = userClient(req);
        const { data: ajustes } = await uc.from('school_settings')
            .select('ficha_tecnica_enabled').eq('school_id', school.data).maybeSingle();
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        if (!(ajustes as any)?.ficha_tecnica_enabled) return res.json({ pendientes: [] });

        const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        const { data: periodos, error } = await uc.from('ficha_jugador_periodos')
            .select('id, school_id, team_id, nombre, ventana_abre, ventana_cierra')
            .eq('school_id', school.data).eq('califica', true).eq('estado', 'abierto')
            .lte('ventana_abre', hoy).order('ventana_cierra', { ascending: true }).limit(24);
        if (error) {
            req.log?.error({ err: error }, 'lectura de periodos pendientes falló');
            return res.status(500).json({ error: 'no_se_pudo_autorizar' });
        }
        const pendientes = await armarPendientes(supabase, { schoolId: school.data, periodos: (periodos ?? []) as any[], hoy });
        res.json({ pendientes });
    } catch (err) {
        next(err);
    }
});

router.get('/:subjectType/:subjectId', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const tipo = Tipo.safeParse(req.params.subjectType);
        const sid = Id.safeParse(req.params.subjectId);
        const school = Id.safeParse(req.query.school_id);
        if (!tipo.success || !sid.success) return noEncontrado(res);
        if (!school.success) return res.status(400).json({ error: 'school_id_requerido' });
        let periodoId: string | null = null;
        if (req.query.periodo !== undefined) {
            const p = Id.safeParse(req.query.periodo);
            if (!p.success) return res.status(400).json({ error: 'periodo_invalido' });
            periodoId = p.data;
        }

        const uc = userClient(req);
        const { data: nivel, error: errNivel } = await uc.rpc('ficha_jugador_puede_ver', {
            p_subject_type: tipo.data, p_subject_id: sid.data, p_school_id: school.data,
        });
        if (errNivel) {
            req.log?.error({ err: errNivel }, 'ficha_jugador_puede_ver falló');
            return res.status(500).json({ error: 'no_se_pudo_autorizar' });
        }
        if (nivel !== 'admin' && nivel !== 'coach' && nivel !== 'familia') return noEncontrado(res);

        // Flag del club (con la RLS del usuario; sin lectura = apagada).
        const { data: ajustes } = await uc.from('school_settings')
            .select('ficha_tecnica_enabled').eq('school_id', school.data).maybeSingle();
        if (!(ajustes as any)?.ficha_tecnica_enabled) return noEncontrado(res, 'ficha_no_habilitada');

        // La media se oculta a la familia de menores de 10 (o si el club la apagó).
        let verMedia = true;
        if (nivel === 'familia') {
            const { data: ok, error: errMedia } = await uc.rpc('ficha_jugador_familia_ve_media', {
                p_school: school.data, p_st: tipo.data, p_sid: sid.data,
            });
            if (errMedia) {
                req.log?.error({ err: errMedia }, 'ficha_jugador_familia_ve_media falló');
                return res.status(500).json({ error: 'no_se_pudo_autorizar' });
            }
            verMedia = ok === true;
        }

        const ficha = await armarFicha(supabase, {
            schoolId: school.data,
            subjectType: tipo.data as SubjectType,
            subjectId: sid.data,
            nivel: nivel as NivelFicha,
            verMedia,
            periodoId,
        });
        if (!ficha) return noEncontrado(res);

        // Sin caché: lo firmado se puede anular y la familia debe ver siempre lo último.
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.json(ficha);
    } catch (err) {
        next(err);
    }
});

export default router;
