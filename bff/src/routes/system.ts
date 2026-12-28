import { Router, Request, Response } from 'express';
import { supabase } from '../config/supabase';
import { requireAuth } from '../middlewares/authMiddleware';
import { requirePlatformAdmin } from '../middlewares/requirePlatformAdmin';

const router = Router();

/**
 * Endpoint manual para disparar la limpieza de sesiones.
 * Solo admin de plataforma (platform_admins). Antes era
 * requireRole('admin','super_admin'), que por PRIVILEGED_ROLES dejaba pasar a
 * cualquier dueño o admin de escuela y le permitía cerrar las sesiones de TODAS.
 */
router.post('/cleanup', requireAuth, requirePlatformAdmin, async (req: Request, res: Response) => {
    req.log?.info('Ejecutando limpieza manual de sesiones...');
    
    try {
        const { data: finalizeData, error: finalizeError } = await supabase
            .rpc('auto_finalize_stale_sessions');
        
        if (finalizeError) throw finalizeError;

        const { error: refreshError } = await supabase
            .rpc('refresh_session_health');
        
        if (refreshError) throw refreshError;

        return res.json({
            ok: true,
            summary: finalizeData?.[0] || { sessions_finalized: 0, school_count: 0 },
            message: 'Limpieza y refresco de vista completados exitosamente.'
        });
    } catch (err: any) {
        req.log?.error({ err }, 'Error en cleanup manual');
        return res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

export default router;
