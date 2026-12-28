/**
 * GET /api/v1/school/athletes/:subjectType/:subjectId/historial
 *
 * Histórico de un deportista: informes mensuales (con lo que dice cada uno) y
 * evaluaciones (mediciones por métrica). Lo usa la ficha del entrenador y la de
 * la administración.
 *
 * Gate (service role = sin RLS): la escuela es la de la sesión y, si quien llama
 * es entrenador, el deportista tiene que estar en uno de SUS equipos; los
 * informes además se limitan a los meses en que entrenó con él.
 */
import { Router, Response } from 'express';
import { requireAuth, requireRole, AuthenticatedRequest } from '../../middlewares/authMiddleware';
import { resolverDeportista, columnaDe, type TipoDeportista } from '../../services/mapi-agente/deportistas';
import { equiposDelCoach } from '../../services/mapi-agente/alcance';
import { RechazoHerramienta, type Alcance } from '../../services/mapi-agente/tipos';
import { fechaColombia } from '../../services/avisos-correo.service';
import {
    evaluacionesDelAtleta, informesDelAtleta, visibleParaCoach, type SujetoTipo,
} from '../../services/atleta-historial.service';

const router = Router();

const STAFF_ROLES = ['owner', 'super_admin', 'admin', 'school_admin', 'coach', 'staff'] as const;
const TIPO_DE_SUJETO: Record<string, TipoDeportista> = { child: 'child', profile: 'adult', unregistered: 'unregistered' };
const SUJETO_DE_TIPO: Record<TipoDeportista, SujetoTipo> = { child: 'child', adult: 'profile', unregistered: 'unregistered' };

router.get(
    '/athletes/:subjectType/:subjectId/historial',
    requireAuth,
    requireRole(...STAFF_ROLES),
    async (req: AuthenticatedRequest, res: Response) => {
        try {
            const { schoolId } = req;
            const tipo = TIPO_DE_SUJETO[String(req.params.subjectType)];
            if (!schoolId || !req.user?.id) return res.status(403).json({ error: 'Sin escuela activa.' });
            if (!tipo) return res.status(400).json({ error: 'Tipo de deportista no válido.' });

            const esCoach = req.role === 'coach';
            const alcance: Alcance = {
                schoolId,
                userId: req.user.id,
                rol: esCoach ? 'coach' : 'admin',
                teamIds: esCoach ? await equiposDelCoach(req.user.id, schoolId) : [],
                ajustes: { coachMapiAttendance: false, coachMapiNotices: false, coachHideFinancialInfo: false },
                hoy: fechaColombia(new Date()),
            };
            // Valida escuela y, para el coach, equipo. Otra escuela = «no existe».
            let d;
            try {
                d = await resolverDeportista(alcance, `${tipo}:${String(req.params.subjectId)}`);
            } catch (e) {
                if (e instanceof RechazoHerramienta) return res.status(404).json({ error: 'No encontramos a ese deportista en tus equipos.' });
                throw e;
            }

            const meses = Math.min(Math.max(parseInt(String(req.query.meses ?? '12'), 10) || 12, 1), 36);
            const desde = new Date(Date.now() - meses * 31 * 24 * 3600 * 1000).toISOString().slice(0, 10);
            const sujeto = SUJETO_DE_TIPO[d.tipo];
            const visible = esCoach ? await visibleParaCoach(schoolId, columnaDe(d.tipo), d.id, alcance.teamIds) : undefined;

            const [informes, evaluaciones] = await Promise.all([
                informesDelAtleta(schoolId, sujeto, d.id, { limite: Math.max(meses, 12), visible }),
                evaluacionesDelAtleta(schoolId, sujeto, d.id, { desde }),
            ]);

            res.json({
                deportista: { nombre: d.nombre, tipo: d.tipo, equipos: d.equipos.map((e) => e.nombre).filter(Boolean) },
                meses,
                informes,
                evaluaciones,
            });
        } catch (err: any) {
            req.log?.error({ err }, 'school/athletes historial unhandled error');
            res.status(500).json({ error: 'No pudimos cargar el historial.' });
        }
    },
);

export default router;
