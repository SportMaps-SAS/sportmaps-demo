/**
 * Servicios adicionales mensuales por deportista (p. ej. «Coreografía»).
 * Migración 20261211153226. La deportista conserva su plan y su banco de horas;
 * el servicio es un cobro mensual APARTE (payment_category 'clase_extra').
 *
 * Autorización: requireAuth + gate de finanzas de la escuela (`req.schoolId`):
 * GET = dueño/admin/contador; POST/PATCH = dueño/admin. Nunca coach/acudiente/atleta.
 *
 * ── GET   /api/v1/enrollment-addons?enrollment_id=<uuid>
 *   200 { items: [{ id, enrollment_id, name, monthly_amount, start_month, end_month,
 *                   status, merchandise_item_id, ultimo_cobro: {period_year, period_month, payment_id}|null }] }
 * ── POST  /api/v1/enrollment-addons
 *   body { enrollment_id, name, monthly_amount, merchandise_item_id?, start_month? 'YYYY-MM' (def. mes actual), end_month? 'YYYY-MM' }
 *   201 { item, cobro_emitido: boolean }   — si empieza este mes, el cobro sale ya.
 * ── PATCH /api/v1/enrollment-addons/:id
 *   body { monthly_amount?, status?: 'active'|'paused'|'ended', end_month?: 'YYYY-MM'|null }
 *   El valor nuevo aplica desde el PRÓXIMO cobro; los ya emitidos no se tocan.
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../middlewares/authMiddleware';
import { assertSchoolFinanceAdmin, assertSchoolFinanceReader } from '../middlewares/assertSchoolFinanceAdmin';
import { supabase } from '../config/supabase';
import { todayInZone } from '../utils/businessDate';

const router = Router();

const mes = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mes con formato AAAA-MM');
const uuid = z.string().uuid();

const nuevoSchema = z.object({
    enrollment_id: uuid,
    name: z.string().trim().min(2).max(80),
    monthly_amount: z.number().positive().max(100_000_000),
    merchandise_item_id: uuid.nullish(),
    start_month: mes.optional(),
    end_month: mes.nullish(),
});

const cambioSchema = z.object({
    monthly_amount: z.number().positive().max(100_000_000).optional(),
    status: z.enum(['active', 'paused', 'ended']).optional(),
    end_month: mes.nullable().optional(),
}).refine((v) => Object.keys(v).length > 0, 'Nada que cambiar');

const primeroDeMes = (m: string) => `${m}-01`;
const mesActual = () => todayInZone().slice(0, 7);

async function emitirDelMes(schoolId: string, addonId: string): Promise<boolean> {
    const [y, m] = mesActual().split('-').map(Number);
    const { data, error } = await supabase.rpc('emit_addon_charges', {
        p_school_id: schoolId, p_year: y, p_month: m, p_addon_id: addonId,
    });
    if (error) throw new Error(error.message);
    return Number(data ?? 0) > 0;
}

router.get('/', requireAuth, assertSchoolFinanceReader, async (req: Request, res: Response) => {
    try {
        const schoolId = (req as AuthenticatedRequest).schoolId;
        const enrollmentId = uuid.safeParse(req.query.enrollment_id);
        if (!enrollmentId.success) return res.status(400).json({ error: 'enrollment_id inválido' });
        const { data, error } = await supabase
            .from('enrollment_addons')
            .select('id, enrollment_id, name, monthly_amount, start_month, end_month, status, merchandise_item_id, enrollment_addon_charges(period_year, period_month, payment_id)')
            .eq('school_id', schoolId)
            .eq('enrollment_id', enrollmentId.data)
            .neq('status', 'ended')
            .order('created_at', { ascending: true });
        if (error) throw new Error(error.message);
        const items = (data ?? []).map((a: any) => {
            const cobros = [...(a.enrollment_addon_charges ?? [])]
                .sort((x: any, y: any) => (y.period_year - x.period_year) || (y.period_month - x.period_month));
            const { enrollment_addon_charges: _omit, ...resto } = a;
            return { ...resto, ultimo_cobro: cobros[0] ?? null };
        });
        return res.json({ items });
    } catch (err: any) {
        return res.status(500).json({ error: 'Error al listar los servicios adicionales' });
    }
});

router.post('/', requireAuth, assertSchoolFinanceAdmin, async (req: Request, res: Response) => {
    try {
        const { schoolId, user } = req as AuthenticatedRequest;
        const p = nuevoSchema.safeParse(req.body);
        if (!p.success) return res.status(400).json({ error: p.error.issues[0]?.message ?? 'Datos inválidos' });
        const b = p.data;
        const inicio = b.start_month ?? mesActual();
        if (b.end_month && b.end_month < inicio) {
            return res.status(400).json({ error: 'El mes final no puede ser anterior al inicial' });
        }

        const { data: insc } = await supabase
            .from('enrollments').select('id, status').eq('id', b.enrollment_id).eq('school_id', schoolId).maybeSingle();
        if (!insc) return res.status(404).json({ error: 'Inscripción no encontrada' });
        if (insc.status !== 'active') return res.status(409).json({ error: 'La inscripción no está activa' });

        if (b.merchandise_item_id) {
            const { data: item } = await supabase
                .from('school_merchandise_items').select('id').eq('id', b.merchandise_item_id).eq('school_id', schoolId).maybeSingle();
            if (!item) return res.status(404).json({ error: 'Artículo no encontrado' });
        }

        const { data: creado, error } = await supabase
            .from('enrollment_addons')
            .insert({
                school_id: schoolId,
                enrollment_id: b.enrollment_id,
                name: b.name,
                monthly_amount: b.monthly_amount,
                merchandise_item_id: b.merchandise_item_id ?? null,
                start_month: primeroDeMes(inicio),
                end_month: b.end_month ? primeroDeMes(b.end_month) : null,
                created_by: user.id,
            })
            .select('id, enrollment_id, name, monthly_amount, start_month, end_month, status, merchandise_item_id')
            .single();
        if (error) {
            if ((error as any).code === '23505') {
                return res.status(409).json({ error: 'Esta deportista ya tiene un servicio con ese nombre' });
            }
            throw new Error(error.message);
        }

        const cobroEmitido = inicio <= mesActual() ? await emitirDelMes(schoolId, creado.id) : false;
        return res.status(201).json({ item: creado, cobro_emitido: cobroEmitido });
    } catch (err: any) {
        return res.status(500).json({ error: 'Error al crear el servicio adicional' });
    }
});

router.patch('/:id', requireAuth, assertSchoolFinanceAdmin, async (req: Request, res: Response) => {
    try {
        const schoolId = (req as AuthenticatedRequest).schoolId;
        const id = uuid.safeParse(req.params.id);
        const p = cambioSchema.safeParse(req.body);
        if (!id.success || !p.success) {
            return res.status(400).json({ error: p.success ? 'Id inválido' : (p.error.issues[0]?.message ?? 'Datos inválidos') });
        }
        const { data: actual } = await supabase
            .from('enrollment_addons').select('id, status, start_month').eq('id', id.data).eq('school_id', schoolId).maybeSingle();
        if (!actual) return res.status(404).json({ error: 'Servicio no encontrado' });
        if (actual.status === 'ended') return res.status(409).json({ error: 'El servicio ya terminó' });

        const cambios: Record<string, unknown> = {};
        if (p.data.monthly_amount !== undefined) cambios.monthly_amount = p.data.monthly_amount;
        if (p.data.status !== undefined) cambios.status = p.data.status;
        if (p.data.end_month !== undefined) {
            if (p.data.end_month && primeroDeMes(p.data.end_month) < actual.start_month) {
                return res.status(400).json({ error: 'El mes final no puede ser anterior al inicial' });
            }
            cambios.end_month = p.data.end_month ? primeroDeMes(p.data.end_month) : null;
        }

        const { data: nuevo, error } = await supabase
            .from('enrollment_addons').update(cambios).eq('id', id.data).eq('school_id', schoolId)
            .select('id, enrollment_id, name, monthly_amount, start_month, end_month, status, merchandise_item_id').single();
        if (error) throw new Error(error.message);

        // Al reactivar un servicio pausado, el mes en curso se cobra si aún no salió.
        const cobroEmitido = p.data.status === 'active' && actual.status === 'paused'
            ? await emitirDelMes(schoolId, id.data) : false;
        return res.json({ item: nuevo, cobro_emitido: cobroEmitido });
    } catch (err: any) {
        return res.status(500).json({ error: 'Error al actualizar el servicio adicional' });
    }
});

export default router;
