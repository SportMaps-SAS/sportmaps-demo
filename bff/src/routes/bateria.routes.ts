/**
 * Batería de pruebas técnicas y físicas — F4: PDFs (spec docs/specs/bateria-de-pruebas.md §8.1 y §8.2).
 *
 *   GET /api/v1/bateria/resultados/:id/pdf        informe individual (1 página carta)
 *   GET /api/v1/bateria/jornadas/:id/resumen.pdf  resumen de la jornada (horizontal, 60 por PDF, ?pagina=N)
 *
 * AUTORIZACIÓN con la identidad del USUARIO (userClient), nunca con service_role:
 *   - Individual: el resultado se lee primero con la RLS del usuario (si no lo ve → 404)
 *     y luego `bateria_puede_ver` decide el nivel. 'ninguno' → 404 (no se revela que existe).
 *     'familia' → solo 'cerrado' y solo si la batería es visible_familia; si no, 404.
 *     Staff ('admin' | 'metodologo' | 'coach') → también el borrador, con marca de agua.
 *   - Resumen: la jornada se lee con la RLS del usuario (solo staff de esa escuela; si no
 *     la ve → 404) y los resultados también: el entrenador ve solo los de sus grupos.
 * Solo DESPUÉS de autorizar se lee con service_role, y solo la lista blanca del armador
 * (services/bateria-informe.service.ts).
 *
 * Sesión: basta un token válido (no se exige membresía en school_members como en
 * requireAuth): quien decide es la base con bateria_puede_ver / RLS, y un acudiente
 * puede no tener membresía en la escuela del hijo.
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { supabase } from '../config/supabase';
import { optionalAuth } from '../middlewares/authMiddleware';
import { userClient } from '../utils/userClient';
import { resolveSchoolBranding } from '../utils/schoolBrandingResolver';
import { fetchSchoolLogo } from '../utils/reportPdfHelpers';
import { crearDocBateria, dibujarInformeIndividual, dibujarResumenJornada, type MarcaBateriaPdf } from '../utils/bateriaPdf';
import {
    armarInformeResultado, armarResumenJornada, type JornadaVisible, type ResultadoVisible,
} from '../services/bateria-informe.service';

const router = Router();

const NIVELES_STAFF = new Set(['admin', 'metodologo', 'coach']);
const Id = z.string().uuid();
const Pagina = z.coerce.number().int().min(1).max(1000);

/** Sesión válida o 401. */
export function requireSesion(req: Request, res: Response, next: NextFunction) {
    optionalAuth(req, res, () => {
        if (!(req as any).user?.id) return res.status(401).json({ error: 'Token de autorización requerido.' });
        next();
    });
}

const noEncontrado = (res: Response) => res.status(404).json({ error: 'no_encontrado' });

/** Nombre de archivo ASCII (sin tildes ni símbolos) para Content-Disposition. */
export function archivo(...partes: string[]): string {
    return partes.join('-').normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'informe';
}

export async function marcaDe(schoolId: string): Promise<MarcaBateriaPdf> {
    const b = await resolveSchoolBranding(schoolId);
    return {
        // resolveSchoolBranding lo escapa para HTML; en el PDF va el texto tal cual.
        clubName: b.schoolName.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"),
        primaryColor: b.primaryColor,
        secondaryColor: b.secondaryColor,
        logo: await fetchSchoolLogo(b.logoUrl),
    };
}

function enviarPdf(res: Response, nombre: string, dibujar: (doc: PDFKit.PDFDocument) => void, horizontal = false) {
    const doc = crearDocBateria(horizontal);
    // Sin caché: un borrador cambia y la familia tiene que ver siempre lo último cerrado.
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombre}.pdf"`);
    doc.pipe(res);
    dibujar(doc);
    doc.end();
}

// ============================================================================
// GET /api/v1/bateria/resultados/:id/pdf
// ============================================================================
router.get('/resultados/:id/pdf', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const id = Id.safeParse(req.params.id);
        if (!id.success) return noEncontrado(res);

        const uc = userClient(req);
        // 1. ¿Lo ve el usuario? (RLS: staff con alcance, o la familia solo si está cerrado y es visible).
        const { data: visto, error: errVisto } = await uc.from('bateria_resultados')
            .select('id, school_id, subject_type, subject_id, estado')
            .eq('id', id.data).maybeSingle();
        if (errVisto || !visto || (visto as any).estado === 'anulado') return noEncontrado(res);
        const r = visto as { id: string; school_id: string; subject_type: string; subject_id: string; estado: string };

        // 2. Nivel de acceso con SU identidad.
        const { data: nivel, error: errNivel } = await uc.rpc('bateria_puede_ver', {
            p_subject_type: r.subject_type, p_subject_id: r.subject_id, p_school_id: r.school_id,
        });
        if (errNivel) {
            req.log?.error({ err: errNivel, resultado: r.id }, 'bateria_puede_ver falló');
            return res.status(500).json({ error: 'no_se_pudo_autorizar' });
        }
        const esStaff = NIVELES_STAFF.has(String(nivel));
        const esFamilia = nivel === 'familia';
        if (!esStaff && !esFamilia) return noEncontrado(res);
        if (esFamilia && r.estado !== 'cerrado') return noEncontrado(res);

        // 3. Autorizado: ahora sí, service_role y lista blanca.
        const informe = await armarInformeResultado(supabase, r.id, { soloVisibleFamilia: esFamilia });
        if (!informe) return noEncontrado(res);

        const marca = await marcaDe(r.school_id);
        enviarPdf(res, archivo('pruebas', informe.deportista.nombre, informe.jornada.fecha_prueba),
            (doc) => dibujarInformeIndividual(doc, informe, marca));
    } catch (err) {
        next(err);
    }
});

// ============================================================================
// GET /api/v1/bateria/jornadas/:id/resumen.pdf?pagina=N
// ============================================================================
router.get('/jornadas/:id/resumen.pdf', requireSesion, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const id = Id.safeParse(req.params.id);
        if (!id.success) return noEncontrado(res);
        const p = req.query.pagina === undefined ? { success: true as const, data: 1 } : Pagina.safeParse(req.query.pagina);
        if (!p.success) return res.status(400).json({ error: 'pagina_invalida' });
        const pagina = p.data;

        const uc = userClient(req);
        // La RLS de bateria_jornadas es staff de la escuela (sin padres ni atletas).
        const { data: j, error: errJ } = await uc.from('bateria_jornadas')
            .select('id, school_id, bateria_id, nombre, tipo, temporada, fecha_inicio, fecha_fin')
            .eq('id', id.data).maybeSingle();
        if (errJ || !j) return noEncontrado(res);

        // Los resultados también con la RLS del usuario: el entrenador ve solo los de sus grupos.
        const { data: filas, error: errR } = await uc.from('bateria_resultados')
            .select('id, subject_type, subject_id, posicion_key, edad, categoria, pct_tecnico, calif_tecnico, pct_fisico, calif_fisico, estado')
            .eq('jornada_id', id.data).neq('estado', 'anulado');
        if (errR) return next(errR);

        const resumen = await armarResumenJornada(supabase, j as JornadaVisible, (filas ?? []) as ResultadoVisible[], pagina);
        if (!resumen) return res.status(404).json({ error: 'pagina_fuera_de_rango' });

        const marca = await marcaDe((j as JornadaVisible).school_id);
        res.setHeader('X-Bateria-Pagina', String(resumen.pagina));
        res.setHeader('X-Bateria-Paginas', String(resumen.paginas));
        res.setHeader('X-Bateria-Total', String(resumen.total));
        res.setHeader('Access-Control-Expose-Headers', 'X-Bateria-Pagina, X-Bateria-Paginas, X-Bateria-Total, Content-Disposition');
        enviarPdf(res, archivo('resumen', resumen.jornada.nombre, resumen.paginas > 1 ? `parte-${resumen.pagina}` : ''),
            (doc) => dibujarResumenJornada(doc, resumen, marca), true);
    } catch (err) {
        next(err);
    }
});

export default router;
