/**
 * Comprobantes «Por clasificar» — lo que el bot no pudo aplicar solo y la escuela decide desde Cobros.
 *
 *   GET   /api/v1/whatsapp/:schoolId/por-clasificar                     → abiertos + catálogo de servicios
 *   GET   /api/v1/whatsapp/:schoolId/por-clasificar/duenos?q=           → deportistas / prospectos para asignar
 *   GET   /api/v1/whatsapp/:schoolId/por-clasificar/cobros-abiertos?q=  → cobros donde aplicarlo
 *   POST  /api/v1/whatsapp/:schoolId/por-clasificar/:id/aplicar         { payment_id } | { payment_ids: [2..8] }
 *   POST  /api/v1/whatsapp/:schoolId/por-clasificar/:id/repartir        { allocations:[{payment_id,monto}] } (suma ≤ comprobante; el sobrante queda a favor)
 *   POST  /api/v1/whatsapp/:schoolId/por-clasificar/:id/crear-servicio  { item_id, opcion?, dueno:{tipo,id} }
 *   GET   /api/v1/whatsapp/:schoolId/por-clasificar/sin-soporte         → descartados «ya lo registré» cuyo archivo no está en ningún pago
 *   GET   /api/v1/whatsapp/:schoolId/por-clasificar/pagos-registrados?q=&monto= → pagos ya registrados donde poner el soporte
 *   POST  /api/v1/whatsapp/:schoolId/por-clasificar/:id/vincular-soporte { payment_ids:[1..8], forzar? }
 *
 * Descartar NO pasa por acá: lo hace el frontend con la RPC `wa_comprobante_por_clasificar_descartar`
 * (gate adentro, con la sesión de la persona).
 *
 * Spec: docs/specs/whatsapp-comprobantes-nunca-en-la-bandeja.md (fases 2 y 3). Migración 20261118124124.
 *
 * Reglas:
 *  · Solo administración de ESA escuela (`administraEstaEscuela`); la fila y el cobro son de esa escuela.
 *  · NADA se aprueba: el comprobante queda en el cobro «En revisión» (`estamparComprobante`, el mismo
 *    camino del bot: veredicto, antiduplicado) y la escuela lo aprueba en Pagos como cualquier otro.
 *  · No se le escribe a la familia.
 *  · «Crear desde aquí» (servicio nuevo): el cobro lo crea la base con el precio del catálogo
 *    (`wa_crear_cobro_desde_comprobante`); si el monto no cuadra, no crea nada y se explica por qué.
 */

import { Router, Response } from 'express';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { supabase } from '../config/supabase';
import { requireAuth, type AuthenticatedRequest } from '../middlewares/authMiddleware';
import { administraEstaEscuela } from './whatsapp-admin.routes';
import { estamparComprobante } from '../jobs/whatsapp-queue.job';
import { anularCobroCreado, crearCobroDesdeComprobante } from '../services/wa-cobro-desde-comprobante.service';
import type { PagoPendiente } from '../services/whatsapp-receipt-matching.service';
import { cerrarPorClasificar, lecturaComoOcr } from '../services/wa-comprobante-por-clasificar.service';
import { cubrirCobrosConComprobante, ordenarDelMasAntiguo } from '../services/whatsapp-excedente.service';

const router = Router();

const BUCKET_COMPROBANTES = 'payment-receipts';
const TTL_MINIATURA_SEG = 15 * 60;
const UUID = z.string().uuid();

const esTablaInexistente = (e: { code?: string; message?: string } | null | undefined) =>
    !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache/i.test(e.message ?? ''));

/** Escapa lo que va dentro de un `ilike` para que «%» o «_» del usuario no sean comodines. */
const paraIlike = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`).slice(0, 60);

/**
 * `estamparComprobante` puede LANZAR (una lectura con campos que faltan, la red…). Aquí se vuelve un fallo normal:
 * así `crear-servicio` anula el cobro recién creado en vez de dejarlo huérfano, y `aplicar` responde 500 limpio.
 */
async function estamparSeguro(f: () => ReturnType<typeof estamparComprobante>): ReturnType<typeof estamparComprobante> {
    try { return await f(); }
    catch (e: any) { return { ok: false, duplicado: false, error: String(e?.message ?? e) }; }
}

async function filaPorClasificar(schoolId: string, id: string) {
    const { data, error } = await supabase.from('wa_comprobantes_por_clasificar')
        .select('id, school_id, queue_id, monto, referencia, fecha_comprobante, storage_path, contacto, estado, etiqueta')
        .eq('id', id).eq('school_id', schoolId).maybeSingle();
    return { fila: (data ?? null) as any, error };
}

/** ¿La fila sigue abierta? Se relee justo antes de estampar: achica la ventana de la carrera entre dos administradores. */
async function sigueAbierta(schoolId: string, id: string): Promise<{ abierta: boolean; estado?: string }> {
    const { fila } = await filaPorClasificar(schoolId, id);
    return fila && fila.estado !== 'por_clasificar' ? { abierta: false, estado: fila.estado } : { abierta: !!fila };
}

/** Mensaje claro cuando el comprobante YA quedó en el cobro pero la fila no se pudo cerrar. */
const respuestaCierreFallido = (c: { codigo: string; http: number; estado?: string }, paymentId: string) => ({
    error: c.codigo === 'ya_cerrado' ? 'ya_cerrada_por_otro' : c.codigo,
    estado: c.estado ?? null,
    payment_id: paymentId,
    detalle: c.codigo === 'ya_cerrado'
        ? 'Otra persona cerró este comprobante mientras lo aplicabas: revisa en Pagos que no quedara en dos cobros.'
        : 'El comprobante quedó en el cobro «En revisión», pero la fila no se pudo cerrar. Vuelve a intentarlo: no se duplica.',
});

/** La lectura del OCR que la cola ya guardó (sha incluido): no se vuelve a leer nada. */
async function lecturaDeLaCola(queueId: string, schoolId: string) {
    const { data } = await supabase.from('whatsapp_inbound_queue')
        .select('pregunta_ocr, storage_path').eq('id', queueId).eq('school_id', schoolId).maybeSingle();
    const po = (data as any)?.pregunta_ocr as { ocr?: any; sha?: string; storagePath?: string } | null;
    if (!po?.ocr || typeof po.sha !== 'string') return null;
    return { ocr: po.ocr, sha: po.sha, storagePath: po.storagePath ?? (data as any)?.storage_path ?? null };
}

// ── GET — abiertos + servicios del catálogo ─────────────────────────────────
router.get('/:schoolId/por-clasificar', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { schoolId } = req.params as { schoolId: string };
    if (!(await administraEstaEscuela(req.user.id, schoolId))) return res.status(403).json({ error: 'forbidden' });

    const { data, error } = await supabase.from('wa_comprobantes_por_clasificar')
        .select('id, queue_id, contacto, contacto_nombre, monto, referencia, fecha_comprobante, banco, destino, storage_path, etiqueta, propuesta, motivo_bot, created_at')
        .eq('school_id', schoolId).eq('estado', 'por_clasificar')
        .order('created_at', { ascending: true }).limit(200);
    if (error) {
        // La migración aún no está aplicada: la pantalla no muestra nada en vez de romperse.
        if (esTablaInexistente(error)) return res.json({ filas: [], servicios: [], migracion_pendiente: true });
        return res.status(500).json({ error: error.message });
    }
    const filas = (data ?? []) as any[];

    const rutas = [...new Set(filas.map((f) => f.storage_path).filter(Boolean))] as string[];
    const urlPorRuta = new Map<string, string>();
    if (rutas.length) {
        try {
            const { data: firmadas } = await supabase.storage.from(BUCKET_COMPROBANTES).createSignedUrls(rutas, TTL_MINIATURA_SEG);
            for (const d of (firmadas ?? []) as any[]) if (d?.path && d?.signedUrl) urlPorRuta.set(d.path, d.signedUrl);
        } catch (err: any) {
            req.log?.warn({ schoolId, err: err?.message || err }, '[wa-por-clasificar] no se pudieron firmar las miniaturas');
        }
    }

    // Quién es el contacto. La fila casi nunca trae `contacto_nombre` (Monster, 2026-11-20: 20 de 21 sin nombre y
    // la tarjeta mostraba «Sin nombre · ···0145»): el nombre está en la conversación y en la ficha del prospecto.
    // Dos lecturas por lote, nunca una por fila.
    const contactos = [...new Set(filas.map((f) => String(f.contacto ?? '')).filter(Boolean))];
    const telefonos = contactos.filter((c) => /^\d{10,15}$/.test(c));
    const variantesDe = (t: string) => [...new Set([t, `+${t}`, t.startsWith('57') && t.length === 12 ? t.slice(2) : t])];
    const chatPorContacto = new Map<string, string>();
    const prospectoPorTelefono = new Map<string, { id: string; nombre: string }>();
    if (contactos.length) {
        try {
            const [chats, leads] = await Promise.all([
                supabase.from('whatsapp_conversations').select('contact_wa_id, contact_name')
                    .eq('school_id', schoolId).in('contact_wa_id', contactos),
                telefonos.length
                    ? supabase.from('school_signup_leads').select('id, full_name, phone, created_at')
                        .eq('school_id', schoolId).neq('status', 'discarded')
                        .in('phone', telefonos.flatMap(variantesDe)).order('created_at', { ascending: false })
                    : Promise.resolve({ data: [] as any[] }),
            ]);
            for (const c of (chats.data ?? []) as any[]) {
                if (c?.contact_wa_id && c?.contact_name) chatPorContacto.set(c.contact_wa_id, c.contact_name);
            }
            for (const l of (leads.data ?? []) as any[]) {
                const t = telefonos.find((x) => variantesDe(x).includes(String(l.phone ?? '')));
                if (t && l.full_name && !prospectoPorTelefono.has(t)) prospectoPorTelefono.set(t, { id: l.id, nombre: l.full_name });
            }
        } catch (err: any) {
            req.log?.warn({ schoolId, err: err?.message || err }, '[wa-por-clasificar] no se pudo leer el nombre de los contactos');
        }
    }

    // Servicios del catálogo donde se puede crear el cobro desde aquí (activos, sin evento, no vencidos).
    const { data: items } = await supabase.from('school_tournament_items')
        .select('id, name, kind, price, precio_afiliado, allow_installments, abono_minimo_pct, opciones, ends_at, starts_at')
        .eq('school_id', schoolId).eq('active', true).is('event_id', null).order('name');
    const ahora = Date.now();
    const servicios = ((items ?? []) as any[])
        .filter((i) => { const f = i.ends_at ?? i.starts_at; return !f || new Date(f).getTime() > ahora; })
        .map((i) => ({
            id: i.id, nombre: i.name, tipo: i.kind, precio: Number(i.price), precio_afiliado: i.precio_afiliado != null ? Number(i.precio_afiliado) : null,
            permite_abono: !!i.allow_installments, abono_minimo_pct: i.abono_minimo_pct ?? null,
            opciones: Array.isArray(i.opciones)
                ? i.opciones.map((o: any) => ({ clave: o.clave, etiqueta: o.etiqueta ?? o.clave, precio: Number(o.precio) }))
                : [],
        }));

    return res.json({
        filas: filas.map((f) => ({
            ...f,
            archivo_url: f.storage_path ? urlPorRuta.get(f.storage_path) ?? null : null,
            chat_nombre: f.contacto ? chatPorContacto.get(String(f.contacto)) ?? null : null,
            prospecto: f.contacto ? prospectoPorTelefono.get(String(f.contacto)) ?? null : null,
        })),
        servicios,
    });
});

// ── GET /servicios-resumen — por servicio del catálogo: quién se inscribió y cómo va el pago ──────────────
/**
 * Una tarjeta por servicio (convocatorias, clínicas, torneos…): precio y opciones, cuántos cobros hay por estado,
 * lo recaudado, la lista de inscritos y los comprobantes de «Por clasificar» cuyo monto cuadra con el servicio.
 * Solo lectura. El cobro se liga al servicio por el concepto («Convocatoria Sede Suba · Pago completo — Ana»).
 */
const TOPE_INSCRITOS = 300;
router.get('/:schoolId/servicios-resumen', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { schoolId } = req.params as { schoolId: string };
    if (!(await administraEstaEscuela(req.user.id, schoolId))) return res.status(403).json({ error: 'forbidden' });

    const { data: items, error } = await supabase.from('school_tournament_items')
        .select('id, name, kind, price, opciones, ends_at, starts_at, active')
        .eq('school_id', schoolId).eq('active', true).is('event_id', null).order('name');
    if (error) return res.status(500).json({ error: error.message });

    const { data: filas } = await supabase.from('wa_comprobantes_por_clasificar')
        .select('id, monto').eq('school_id', schoolId).eq('estado', 'por_clasificar').limit(500);
    const montosPorClasificar = ((filas ?? []) as any[]).map((f) => Number(f.monto));

    const servicios = await Promise.all(((items ?? []) as any[]).map(async (i) => {
        const opciones = Array.isArray(i.opciones)
            ? i.opciones.map((o: any) => ({ clave: o.clave, etiqueta: o.etiqueta ?? o.clave, precio: Number(o.precio), hasta: o.hasta ?? null }))
            : [];
        const { data: cobros } = await supabase.from('payments')
            .select('id, concept, amount, amount_paid, status, due_date, created_at')
            .eq('school_id', schoolId).ilike('concept', `${paraIlike(String(i.name))}%`)
            .neq('status', 'cancelled').order('created_at', { ascending: false }).limit(TOPE_INSCRITOS);
        const lista = (cobros ?? []) as any[];
        const porEstado: Record<string, number> = {};
        let recaudado = 0;
        for (const c of lista) {
            porEstado[c.status] = (porEstado[c.status] ?? 0) + 1;
            if (c.status === 'paid') recaudado += Number(c.amount_paid ?? c.amount ?? 0);
        }
        const precios = new Set<number>([Number(i.price), ...opciones.map((o: { precio: number }) => o.precio)]);
        return {
            id: i.id, nombre: i.name, tipo: i.kind, precio: Number(i.price), opciones,
            vence: i.ends_at ?? i.starts_at ?? null,
            cobros: { total: lista.length, por_estado: porEstado, recaudado },
            inscritos: lista.map((c) => ({
                id: c.id, nombre: String(c.concept).split(' — ').slice(1).join(' — ') || String(c.concept),
                detalle: String(c.concept).split(' — ')[0], estado: c.status, monto: Number(c.amount), creado: c.created_at,
            })),
            // Comprobantes sin clasificar cuyo monto es el de este servicio (puede repetirse en servicios del mismo precio).
            por_clasificar_posibles: montosPorClasificar.filter((m) => precios.has(m)).length,
        };
    }));
    return res.json({ servicios });
});

// ── GET /duenos?q= — a quién asignar el pago (servicio nuevo) ───────────────
router.get('/:schoolId/por-clasificar/duenos', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { schoolId } = req.params as { schoolId: string };
    if (!(await administraEstaEscuela(req.user.id, schoolId))) return res.status(403).json({ error: 'forbidden' });
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2) return res.json({ resultados: [] });
    const patron = `%${paraIlike(q)}%`;

    const [hijos, sinCuenta, leads] = await Promise.all([
        supabase.from('children').select('id, full_name').eq('school_id', schoolId).eq('is_active', true).ilike('full_name', patron).order('full_name').limit(8),
        supabase.from('unregistered_athletes').select('id, full_name').eq('school_id', schoolId).eq('is_active', true).ilike('full_name', patron).order('full_name').limit(8),
        supabase.from('school_signup_leads').select('id, full_name, status').eq('school_id', schoolId).neq('status', 'discarded').ilike('full_name', patron).order('full_name').limit(8),
    ]);
    const resultados = [
        ...((hijos.data ?? []) as any[]).map((r) => ({ tipo: 'child', id: r.id, nombre: r.full_name, detalle: 'Deportista' })),
        ...((sinCuenta.data ?? []) as any[]).map((r) => ({ tipo: 'unregistered', id: r.id, nombre: r.full_name, detalle: 'Deportista (sin cuenta)' })),
        ...((leads.data ?? []) as any[]).map((r) => ({ tipo: 'lead', id: r.id, nombre: r.full_name, detalle: 'Prospecto' })),
    ];
    return res.json({ resultados });
});

// ── GET /cobros-abiertos?q= — dónde aplicarlo ───────────────────────────────
router.get('/:schoolId/por-clasificar/cobros-abiertos', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { schoolId } = req.params as { schoolId: string };
    if (!(await administraEstaEscuela(req.user.id, schoolId))) return res.status(403).json({ error: 'forbidden' });
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2) return res.json({ resultados: [] });

    const { data, error } = await supabase.from('payments')
        .select('id, concept, amount, amount_paid, status, due_date, child_id, unregistered_athlete_id, user_id')
        .eq('school_id', schoolId).in('status', ['pending', 'overdue', 'partial'])
        .ilike('concept', `%${paraIlike(q)}%`).order('due_date', { ascending: true }).limit(15);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({
        resultados: ((data ?? []) as any[]).map((p) => ({
            id: p.id, concepto: p.concept, monto: Number(p.amount), estado: p.status, vence: p.due_date,
            // Lo que falta por pagar: es lo que suma un comprobante repartido en varios cobros.
            saldo: Math.max(Number(p.amount) - Number(p.amount_paid ?? 0), 0),
            dueno: p.child_id ? `child:${p.child_id}` : p.unregistered_athlete_id ? `unregistered:${p.unregistered_athlete_id}` : p.user_id ? `user:${p.user_id}` : null,
        })),
    });
});

// ── Soporte de pagos YA registrados a mano (Monster, 2026-12-08) ───────────────────────────────────
/**
 * La administración descartó ~66 comprobantes con «Ya lo registré en Pagos»: el pago quedó registrado pero SIN el
 * soporte ni la referencia (Shara: $515.000 en 4 cobros). El dinero se controla con el comprobante, así que «Ya lo
 * registré» ya no es un descarte: el comprobante se VINCULA al pago (o a los pagos) que cubre, con confirmación humana.
 * Nunca se adivina por monto o nombre: la persona elige el pago viendo la imagen.
 */
const MOTIVO_YA_REGISTRADO = 'Ya lo registré en Pagos';
const DIAS_SIN_SOPORTE = 90;

router.get('/:schoolId/por-clasificar/sin-soporte', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { schoolId } = req.params as { schoolId: string };
    if (!(await administraEstaEscuela(req.user.id, schoolId))) return res.status(403).json({ error: 'forbidden' });
    const desde = new Date(Date.now() - DIAS_SIN_SOPORTE * 86_400_000).toISOString();
    const { data, error } = await supabase.from('wa_comprobantes_por_clasificar')
        .select('id, contacto, contacto_nombre, monto, referencia, fecha_comprobante, banco, storage_path, nota, resuelto_at')
        .eq('school_id', schoolId).eq('estado', 'descartado').ilike('nota', `${MOTIVO_YA_REGISTRADO}%`)
        .not('storage_path', 'is', null).gte('created_at', desde)
        .order('resuelto_at', { ascending: false }).limit(200);
    if (error) {
        if (esTablaInexistente(error)) return res.json({ filas: [] });
        return res.status(500).json({ error: error.message });
    }
    const filas = (data ?? []) as any[];
    const rutas = [...new Set(filas.map((f) => f.storage_path as string))];
    if (!rutas.length) return res.json({ filas: [] });

    // Los que YA tienen su archivo en algún pago no se listan. Una sola lectura por lote.
    const { data: usados } = await supabase.from('payments').select('receipt_url')
        .eq('school_id', schoolId).in('receipt_url', rutas);
    const yaUsadas = new Set(((usados ?? []) as any[]).map((p) => p.receipt_url));
    const pendientes = filas.filter((f) => !yaUsadas.has(f.storage_path));

    const urlPorRuta = new Map<string, string>();
    const aFirmar = pendientes.map((f) => f.storage_path as string);
    if (aFirmar.length) {
        try {
            const { data: firmadas } = await supabase.storage.from(BUCKET_COMPROBANTES).createSignedUrls(aFirmar, TTL_MINIATURA_SEG);
            for (const d of (firmadas ?? []) as any[]) if (d?.path && d?.signedUrl) urlPorRuta.set(d.path, d.signedUrl);
        } catch (err: any) {
            req.log?.warn({ schoolId, err: err?.message || err }, '[wa-por-clasificar] no se pudieron firmar las miniaturas');
        }
    }
    return res.json({
        filas: pendientes.map((f) => ({
            id: f.id, contacto: f.contacto, contacto_nombre: f.contacto_nombre, monto: Number(f.monto),
            referencia: f.referencia, fecha_comprobante: f.fecha_comprobante, banco: f.banco, resuelto_at: f.resuelto_at,
            archivo_url: urlPorRuta.get(f.storage_path) ?? null,
        })),
    });
});

router.get('/:schoolId/por-clasificar/pagos-registrados', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { schoolId } = req.params as { schoolId: string };
    if (!(await administraEstaEscuela(req.user.id, schoolId))) return res.status(403).json({ error: 'forbidden' });
    const q = String(req.query.q ?? '').trim();
    const monto = Number(req.query.monto);
    if (q.length < 2 && !(monto > 0)) return res.json({ resultados: [] });

    const desde = new Date(Date.now() - DIAS_SIN_SOPORTE * 86_400_000).toISOString().slice(0, 10);
    let consulta = supabase.from('payments')
        .select('id, concept, amount, amount_paid, status, payment_date, receipt_url, child_id, unregistered_athlete_id, user_id')
        .eq('school_id', schoolId).in('status', ['paid', 'partial']).gte('payment_date', desde)
        .order('payment_date', { ascending: false }).limit(25);
    if (q.length >= 2) consulta = consulta.ilike('concept', `%${paraIlike(q)}%`);
    else consulta = consulta.eq('amount_paid', monto);
    const { data, error } = await consulta;
    if (error) return res.status(500).json({ error: error.message });
    return res.json({
        resultados: ((data ?? []) as any[]).map((p) => ({
            id: p.id, concepto: p.concept, monto: Number(p.amount), pagado: Number(p.amount_paid ?? 0), estado: p.status,
            fecha_pago: p.payment_date, tiene_soporte: !!p.receipt_url,
            dueno: p.child_id ? `child:${p.child_id}` : p.unregistered_athlete_id ? `unregistered:${p.unregistered_athlete_id}` : p.user_id ? `user:${p.user_id}` : null,
        })),
    });
});

const VincularSchema = z.object({ payment_ids: z.array(UUID).min(1).max(8), forzar: z.boolean().optional() });

router.post('/:schoolId/por-clasificar/:id/vincular-soporte', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { schoolId, id } = req.params as { schoolId: string; id: string };
    if (!(await administraEstaEscuela(req.user.id, schoolId))) return res.status(403).json({ error: 'forbidden' });
    const parsed = VincularSchema.safeParse(req.body);
    if (!parsed.success || !UUID.safeParse(id).success) return res.status(400).json({ error: 'datos_invalidos' });
    const ids = [...new Set(parsed.data.payment_ids)];

    const { fila, error: errFila } = await filaPorClasificar(schoolId, id);
    if (errFila) return res.status(500).json({ error: errFila.message });
    if (!fila) return res.status(404).json({ error: 'no_encontrada' });
    if (!fila.storage_path) return res.status(422).json({ error: 'sin_archivo', detalle: 'Este comprobante no tiene archivo guardado.' });
    if (!['por_clasificar', 'descartado'].includes(fila.estado)) {
        return res.status(409).json({ error: 'ya_cerrada', estado: fila.estado, detalle: 'Este comprobante ya quedó aplicado a un cobro.' });
    }

    const { data: pagos, error: errPagos } = await supabase.from('payments')
        .select('id, status, amount_paid, receipt_url, receipt_number, child_id, unregistered_athlete_id, user_id')
        .eq('school_id', schoolId).in('id', ids);
    if (errPagos) return res.status(500).json({ error: errPagos.message });
    const lista = (pagos ?? []) as any[];
    if (lista.length !== ids.length) return res.status(404).json({ error: 'pago_no_encontrado' });
    if (lista.some((p) => !['paid', 'partial'].includes(p.status))) {
        return res.status(422).json({ error: 'pago_no_registrado', detalle: 'Solo se vincula a pagos ya registrados. Para un cobro abierto usa «Aplicar a un cobro».' });
    }
    if (lista.some((p) => p.receipt_url)) {
        return res.status(409).json({ error: 'ya_tiene_soporte', detalle: 'Uno de los pagos ya tiene un soporte: no se reemplaza.' });
    }
    const duenos = new Set(lista.map((p) => p.child_id ?? p.unregistered_athlete_id ?? p.user_id ?? p.id));
    if (lista.length > 1 && duenos.size > 1) return res.status(422).json({ error: 'varios_duenos' });
    const suma = lista.reduce((s, p) => s + Number(p.amount_paid ?? 0), 0);
    const monto = Number(fila.monto ?? 0);
    if (Math.abs(suma - monto) > TOLERANCIA_SUMA && !parsed.data.forzar) {
        return res.status(422).json({ error: 'suma_no_cuadra', suma, monto, diferencia: monto - suma });
    }

    // Solo escribe donde sigue sin soporte: si alguien lo puso mientras tanto, no pisa nada.
    const { data: puestos, error: errUpd } = await supabase.from('payments')
        .update({ receipt_url: fila.storage_path })
        .eq('school_id', schoolId).in('id', ids).is('receipt_url', null).select('id, receipt_number');
    if (errUpd) {
        console.error('[wa-por-clasificar] vincular-soporte: no se pudo escribir el soporte', { schoolId, id, code: errUpd.code, message: errUpd.message });
        return res.status(500).json({ error: 'no_se_pudo_vincular' });
    }
    if ((puestos ?? []).length !== ids.length) {
        // Quita lo que sí alcanzó a escribir: todo o nada.
        const escritos = ((puestos ?? []) as any[]).map((p) => p.id);
        if (escritos.length) await supabase.from('payments').update({ receipt_url: null }).eq('school_id', schoolId).in('id', escritos).eq('receipt_url', fila.storage_path);
        return res.status(409).json({ error: 'pago_cambio', detalle: 'Un pago cambió mientras se vinculaba. No se guardó nada: reintenta.' });
    }
    // La referencia del banco, solo donde el pago no tiene una propia.
    if (fila.referencia) {
        const sinReferencia = lista.filter((p) => !p.receipt_number).map((p) => p.id);
        if (sinReferencia.length) await supabase.from('payments').update({ receipt_number: fila.referencia }).eq('school_id', schoolId).in('id', sinReferencia);
    }

    // Deja la fila como lo que es: el comprobante quedó en el pago. Abierta → se cierra por la RPC de siempre.
    if (fila.estado === 'por_clasificar') {
        const cierre = await cerrarPorClasificar({ id, paymentId: ids[0], resolucion: 'soporte_vinculado_a_pago_registrado', por: req.user.id });
        if (!cierre.ok) return res.status(cierre.http).json(respuestaCierreFallido(cierre, ids[0]));
    } else {
        await supabase.from('wa_comprobantes_por_clasificar')
            .update({ payment_id: ids[0], resolucion: 'soporte_vinculado_a_pago_registrado', updated_at: new Date().toISOString() })
            .eq('id', id).eq('school_id', schoolId);
    }
    return res.json({ ok: true, vinculados: ids.length, suma, monto });
});

// ── POST /:id/aplicar — a un cobro que ya existe ────────────────────────────
const AplicarSchema = z.union([
    z.object({ payment_id: UUID }),
    z.object({ payment_ids: z.array(UUID).min(2).max(8) }),
]);
const TOLERANCIA_SUMA = 1; // pesos

/**
 * Un comprobante que paga VARIOS cobros de la misma persona (Monster, 2026-12-08: $515.000 = mensualidad + restante
 * + dos torneos de Shara). Mismo camino del bot para una suma exacta (`whatsapp-queue.job`, `combinacion`):
 * el cobro más antiguo es el principal y lleva la referencia, el sha y el veredicto contra la SUMA; los demás quedan
 * en revisión con el mismo archivo (`wa_cubrir_cobros_con_comprobante`, una transacción). NADA se aprueba: la
 * escuela aprueba en Pagos como siempre. Si la suma de los saldos no es el monto del comprobante, no se aplica nada.
 */
async function aplicarAVarios(req: AuthenticatedRequest, res: Response, schoolId: string, id: string, ids: string[]) {
    const unicos = [...new Set(ids)];
    if (unicos.length !== ids.length) return res.status(400).json({ error: 'cobros_repetidos' });

    const { fila, error } = await filaPorClasificar(schoolId, id);
    if (error) return res.status(500).json({ error: error.message });
    if (!fila) return res.status(404).json({ error: 'no_encontrada' });
    if (fila.estado !== 'por_clasificar') return res.status(409).json({ error: 'ya_cerrada', estado: fila.estado });

    const { data: filas, error: errCobros } = await supabase.from('payments')
        .select('id, amount, amount_paid, early_payment_discount_applied, concept, due_date, child_id, unregistered_athlete_id, user_id, status, payment_category, receipt_url')
        .eq('school_id', schoolId).in('id', unicos);
    if (errCobros) return res.status(500).json({ error: errCobros.message });
    const cobros = (filas ?? []) as any[];
    if (cobros.length !== unicos.length) return res.status(404).json({ error: 'cobro_no_encontrado' });

    const cerrado = cobros.find((c) => !['pending', 'overdue', 'partial'].includes(c.status));
    if (cerrado) return res.status(409).json({ error: 'cobro_no_abierto', estado: cerrado.status, payment_id: cerrado.id });
    // Un cobro que ya guarda un comprobante lo perdería: va uno por uno, con su historial.
    const conArchivo = cobros.find((c) => !!c.receipt_url);
    if (conArchivo) return res.status(409).json({ error: 'cobro_con_comprobante', payment_id: conArchivo.id });

    // Todos de la MISMA persona: un comprobante no se reparte entre familias.
    const duenos = new Set(cobros.map((c) => (c.child_id ? `child:${c.child_id}` : c.unregistered_athlete_id ? `unregistered:${c.unregistered_athlete_id}` : c.user_id ? `user:${c.user_id}` : 'sin_dueno')));
    if (duenos.size !== 1 || duenos.has('sin_dueno')) return res.status(422).json({ error: 'varios_duenos', detalle: 'Los cobros tienen que ser de la misma persona.' });

    const saldo = (c: any) => Math.max(
        Number(c.amount) - Number(c.amount_paid ?? 0) - Math.max(Number(c.early_payment_discount_applied ?? 0) || 0, 0), 0,
    ) || Number(c.amount);
    const suma = cobros.reduce((s, c) => s + saldo(c), 0);
    const monto = Number(fila.monto);
    if (Math.abs(suma - monto) > TOLERANCIA_SUMA) {
        return res.status(422).json({ error: 'suma_no_cuadra', suma, monto, diferencia: monto - suma, detalle: 'Los cobros marcados no suman lo que dice el comprobante.' });
    }

    const lectura = await lecturaDeLaCola(fila.queue_id, schoolId);
    if (!lectura) return res.status(422).json({ error: 'sin_lectura', detalle: 'El comprobante no tiene lectura guardada: se aplica a mano en Pagos.' });
    const vigente = await sigueAbierta(schoolId, id);
    if (!vigente.abierta) return res.status(409).json({ error: 'ya_cerrada', estado: vigente.estado ?? null });

    const pendientes: PagoPendiente[] = cobros.map((c) => ({
        id: c.id, amount: Number(c.amount), concept: c.concept ?? null, due_date: c.due_date ?? null,
        child_id: c.child_id ?? null, atleta: null, categoria: c.payment_category ?? null,
    }));
    const [principal, ...otros] = ordenarDelMasAntiguo(pendientes);
    const nuevoArchivo = lectura.storagePath ?? fila.storage_path;

    const r = await estamparSeguro(() => estamparComprobante(
        { schoolId, storagePath: nuevoArchivo, sha: lectura.sha, ocr: lecturaComoOcr(lectura.ocr), log: req.log as any, queueId: fila.queue_id },
        principal, suma, { estados: ['pending', 'overdue', 'partial'], archivo: null },
    ));
    if (!r.ok) {
        if (r.duplicado) return res.status(409).json({ error: 'referencia_ya_usada', pago: r.yaAplicado ?? null });
        return res.status(500).json({ error: r.error });
    }
    if (!r.actualizado) {
        return res.status(409).json({ error: 'cobro_cambio', detalle: 'El cobro cambió mientras se aplicaba (ya no está abierto). El comprobante sigue en Por clasificar.' });
    }
    const cubiertos = await cubrirCobrosConComprobante(schoolId, principal.id, otros.map((o) => o.id));
    if (!cubiertos.ok || cubiertos.cubiertos !== otros.length) {
        // El principal ya lleva el comprobante (en revisión) y no se deshace solo: se avisa para que la escuela lo vea en Pagos.
        req.log?.error({ schoolId, id, principal: principal.id, otros: otros.map((o) => o.id), cubiertos }, '[wa-por-clasificar] aplicado al principal, pero no se cubrieron los demás cobros');
        return res.status(500).json({
            error: 'cubrir_incompleto', payment_id: principal.id, cubiertos: cubiertos.cubiertos,
            detalle: 'El comprobante quedó en el cobro más antiguo, pero no en todos los demás. Revísalo en Pagos antes de reintentar.',
        });
    }

    const cierre = await cerrarPorClasificar({ id, paymentId: principal.id, resolucion: 'aplicado_a_cobro_existente', por: req.user.id });
    if (!cierre.ok) {
        req.log?.error({ schoolId, id, paymentId: principal.id, por: req.user.id, cierre }, '[wa-por-clasificar] aplicado a varios cobros, pero la fila no se cerró');
        return res.status(cierre.http).json(respuestaCierreFallido(cierre, principal.id));
    }
    req.log?.info({ schoolId, id, principal: principal.id, cobros: unicos.length, suma, por: req.user.id }, '[wa-por-clasificar] aplicado a varios cobros');
    return res.json({ ok: true, payment_id: principal.id, payment_ids: unicos, veredicto: r.veredicto.verdict });
}

router.post('/:schoolId/por-clasificar/:id/aplicar', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { schoolId, id } = req.params as { schoolId: string; id: string };
    if (!(await administraEstaEscuela(req.user.id, schoolId))) return res.status(403).json({ error: 'forbidden' });
    const parsed = AplicarSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'datos_invalidos', details: parsed.error.issues });
    if ('payment_ids' in parsed.data) return aplicarAVarios(req, res, schoolId, id, parsed.data.payment_ids);
    const paymentId = parsed.data.payment_id;

    const { fila, error } = await filaPorClasificar(schoolId, id);
    if (error) return res.status(500).json({ error: error.message });
    if (!fila) return res.status(404).json({ error: 'no_encontrada' });
    if (fila.estado !== 'por_clasificar') return res.status(409).json({ error: 'ya_cerrada', estado: fila.estado });

    const { data: pago } = await supabase.from('payments')
        .select('id, amount, amount_paid, early_payment_discount_applied, concept, due_date, child_id, status, payment_category, receipt_url, receipt_storage_bucket')
        .eq('id', paymentId).eq('school_id', schoolId).maybeSingle();
    if (!pago) return res.status(404).json({ error: 'cobro_no_encontrado' });
    if (!['pending', 'overdue', 'partial'].includes((pago as any).status)) {
        return res.status(409).json({ error: 'cobro_no_abierto', estado: (pago as any).status });
    }

    const lectura = await lecturaDeLaCola(fila.queue_id, schoolId);
    if (!lectura) return res.status(422).json({ error: 'sin_lectura', detalle: 'El comprobante no tiene lectura guardada: se aplica a mano en Pagos.' });

    const pendiente: PagoPendiente = {
        id: (pago as any).id, amount: Number((pago as any).amount), concept: (pago as any).concept ?? null,
        due_date: (pago as any).due_date ?? null, child_id: (pago as any).child_id ?? null, atleta: null,
        categoria: (pago as any).payment_category ?? null,
    };
    // Carrera de dos administradores: se relee la fila justo antes de estampar (el cierre vuelve a validarla con FOR UPDATE).
    const vigente = await sigueAbierta(schoolId, id);
    if (!vigente.abierta) return res.status(409).json({ error: 'ya_cerrada', estado: vigente.estado ?? null });

    // (H17, 2026-11-27) Lo que el comprobante DEBE decir es el saldo del cobro elegido (valor − abonado − pronto pago),
    // no el monto del propio comprobante: con eso el veredicto salía siempre verde aunque el cobro valiera otra cosa.
    const saldoDelCobro = Math.max(
        Number((pago as any).amount) - Number((pago as any).amount_paid ?? 0) - Math.max(Number((pago as any).early_payment_discount_applied ?? 0) || 0, 0),
        0,
    ) || Number((pago as any).amount);
    // (D8, auditoría 5) Cobro ABONADO que ya guarda el comprobante del primer abono: un cobro guarda UN archivo y el
    // estampado lo reemplaza. La escritura es optimista: solo si el cobro SIGUE con ese archivo (si cambió en el medio,
    // `actualizado: false` → 409 cobro_cambio). Sin archivo previo también (`archivo: null` → solo si sigue SIN
    // comprobante): un comprobante que la familia sube por la app en ese instante no se pisa.
    const archivoPrevio = ((pago as any).receipt_url as string | null) ?? null;
    const nuevoArchivo = lectura.storagePath ?? fila.storage_path;
    // (N6, auditoría 7) La constancia del comprobante ANTERIOR va al historial ANTES de estampar, y si no se puede
    // guardar NO se aplica (500, sin estampar): la evidencia nunca queda solo en un log. Es idempotente (misma nota en
    // el mismo cobro = ya está), así que un reintento —también el que reanuda tras un cierre fallido— no la duplica.
    // (E5, auditoría 8) Antes de estampar la nota dice INTENTO («va a reemplazarlo»), no un hecho: si el estampado falla
    // (409/500) no queda en el historial un reemplazo que no ocurrió. El hecho («lo reemplazó») o el intento fallido se
    // anotan DESPUÉS, según lo que pasó.
    const reemplaza = !!archivoPrevio && archivoPrevio !== nuevoArchivo;
    const anotar = (que: string) => constanciaDelAnterior({
        paymentId: (pago as any).id, schoolId, estado: (pago as any).status, por: req.user.id,
        notas: (`comprobante anterior conservado (${(pago as any).receipt_storage_bucket ?? 'payment-receipts'}/${archivoPrevio}): `
            + `Por clasificar ${que} ${nuevoArchivo ?? 'sin ruta'}`).slice(0, 1000),
    });
    /** Después del estampado, la nota de lo que pasó. Nunca frena la respuesta (la constancia del anterior ya quedó). */
    const anotarDespues = async (que: string) => {
        if (!reemplaza) return;
        if (!(await anotar(que))) {
            req.log?.warn({ schoolId, id, paymentId: (pago as any).id, que }, '[wa-por-clasificar] no se pudo anotar el resultado en el historial');
        }
    };
    if (reemplaza) {
        const guardada = await anotar('va a reemplazarlo (intento) por');
        if (!guardada) {
            req.log?.error({ schoolId, id, paymentId: (pago as any).id, anterior: archivoPrevio }, '[wa-por-clasificar] no se pudo dejar el comprobante anterior en el historial: no se aplica');
            return res.status(500).json({
                error: 'historial_no_guardado',
                detalle: 'No se pudo anotar en el historial del cobro el comprobante del abono anterior, así que no se aplicó. Intenta de nuevo.',
            });
        }
    }
    const r = await estamparSeguro(() => estamparComprobante(
        { schoolId, storagePath: nuevoArchivo, sha: lectura.sha, ocr: lecturaComoOcr(lectura.ocr), log: req.log as any, queueId: fila.queue_id },
        pendiente, saldoDelCobro, { estados: ['pending', 'overdue', 'partial'], archivo: archivoPrevio },
    ));
    // Reintento tras un cierre fallido: el comprobante YA está en ESTE cobro → solo falta cerrar la fila.
    const reanuda = !r.ok && r.duplicado && r.yaAplicado?.id === (pago as any).id;
    if (!r.ok && !reanuda) {
        if (r.duplicado) {
            await anotarDespues('NO lo reemplazó (intento fallido: la referencia ya está en otro cobro); se intentó con');
            return res.status(409).json({ error: 'referencia_ya_usada', pago: r.yaAplicado ?? null });
        }
        // (M4, auditoría 9) Un error (timeout de red, 500) no dice que el UPDATE no quedó: no se afirma que no se reemplazó.
        await anotarDespues(`no se pudo confirmar el reemplazo (error: ${String(r.error ?? 'desconocido').slice(0, 200)}); se intentó con`);
        return res.status(500).json({ error: r.error });
    }
    // (H9, 2026-11-27) La escritura no tocó el cobro (dejó de estar abierto entre la lectura y el estampado): no se
    // cierra la fila como «aplicado»; sigue en Por clasificar y la pantalla lo dice.
    if (r.ok && !r.actualizado) {
        req.log?.warn({ schoolId, id, paymentId: (pago as any).id }, '[wa-por-clasificar] el cobro cambió: no se estampó');
        await anotarDespues('NO lo reemplazó (intento fallido: el cobro cambió); se intentó con');
        return res.status(409).json({ error: 'cobro_cambio', detalle: 'El cobro cambió mientras se aplicaba (ya no está abierto). El comprobante sigue en Por clasificar.' });
    }
    if (r.ok) await anotarDespues('lo reemplazó por');

    const cierre = await cerrarPorClasificar({ id, paymentId: (pago as any).id, resolucion: 'aplicado_a_cobro_existente', por: req.user.id });
    if (!cierre.ok) {
        // El comprobante queda estampado en el cobro (en revisión): no se deshace solo, lo ve la escuela en Pagos.
        req.log?.error({ schoolId, id, paymentId: (pago as any).id, por: req.user.id, cierre }, '[wa-por-clasificar] aplicado, pero la fila no se cerró');
        return res.status(cierre.http).json(respuestaCierreFallido(cierre, (pago as any).id));
    }
    req.log?.info({ schoolId, id, paymentId: (pago as any).id, por: req.user.id, cierre }, '[wa-por-clasificar] aplicado a un cobro');
    return res.json({ ok: true, payment_id: (pago as any).id, veredicto: r.ok ? r.veredicto.verdict : null });
});

/**
 * (N6, auditoría 7) Deja en `payment_audit_logs` la constancia del comprobante anterior de un cobro abonado, una sola
 * vez: si ya hay una con la misma nota en ese cobro, no inserta otra. Un intento más ante un error. true = quedó
 * (o ya estaba); false = no se pudo (quien llama NO aplica). Nunca lanza.
 */
async function constanciaDelAnterior(c: { paymentId: string; schoolId: string; estado: string; por: string; notas: string }): Promise<boolean> {
    for (let intento = 0; intento < 2; intento++) {
        try {
            const { data: ya, error: errLeer } = await supabase.from('payment_audit_logs').select('id')
                .eq('payment_id', c.paymentId).eq('notes', c.notas).limit(1);
            if (!errLeer && Array.isArray(ya) && ya.length) return true;
            const { error } = await supabase.from('payment_audit_logs').insert({
                payment_id: c.paymentId, school_id: c.schoolId, old_status: c.estado, new_status: c.estado,
                changed_by: c.por, notes: c.notas,
            });
            if (!error) return true;
        } catch { /* otro intento */ }
    }
    return false;
}

// ── POST /:id/crear-servicio — cobro nuevo de un servicio del catálogo ──────
const CrearServicioSchema = z.object({
    item_id: UUID,
    opcion: z.string().trim().min(1).max(30).optional(),
    dueno: z.object({ tipo: z.enum(['child', 'unregistered', 'lead', 'user']), id: UUID }),
});

router.post('/:schoolId/por-clasificar/:id/crear-servicio', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { schoolId, id } = req.params as { schoolId: string; id: string };
    if (!(await administraEstaEscuela(req.user.id, schoolId))) return res.status(403).json({ error: 'forbidden' });
    const parsed = CrearServicioSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'datos_invalidos', details: parsed.error.issues });
    const { item_id, opcion, dueno } = parsed.data;

    const { fila, error } = await filaPorClasificar(schoolId, id);
    if (error) return res.status(500).json({ error: error.message });
    if (!fila) return res.status(404).json({ error: 'no_encontrada' });
    if (fila.estado !== 'por_clasificar') return res.status(409).json({ error: 'ya_cerrada', estado: fila.estado });

    const { data: item } = await supabase.from('school_tournament_items')
        .select('id, kind, name').eq('id', item_id).eq('school_id', schoolId).maybeSingle();
    if (!item) return res.status(404).json({ error: 'servicio_no_encontrado' });

    const lectura = await lecturaDeLaCola(fila.queue_id, schoolId);
    if (!lectura) return res.status(422).json({ error: 'sin_lectura', detalle: 'El comprobante no tiene lectura guardada: se registra a mano en Pagos.' });

    // La base crea el cobro con el precio del catálogo (idempotente por fila de la cola). Si el monto no
    // cuadra, no crea nada y devolvemos lo que esperaba para que la escuela decida.
    const cobro = await crearCobroDesdeComprobante({
        schoolId, queueId: fila.queue_id, categoria: (item as any).kind, monto: Number(fila.monto),
        fuente: 'tournament_item', fuenteId: item_id, opcion: opcion ?? null, concepto: null, telefono: fila.contacto ?? null,
        ...(dueno.tipo === 'child' ? { childId: dueno.id }
            : dueno.tipo === 'unregistered' ? { unregisteredId: dueno.id }
            : dueno.tipo === 'lead' ? { leadId: dueno.id } : { userId: dueno.id }),
    });
    if (!cobro.ok) {
        const estado = ['monto_no_coincide', 'ya_tiene_cobro', 'sin_cupos', 'opcion_requerida', 'opcion_invalida', 'item_vencido'].includes(cobro.codigo) ? 422 : 400;
        return res.status(estado).json({ error: cobro.codigo, precio: cobro.precio ?? null, abono_minimo: cobro.abonoMinimo ?? null, payment_id: cobro.paymentId ?? null });
    }

    const pendiente: PagoPendiente = {
        id: cobro.paymentId, amount: cobro.precio, concept: cobro.concepto ?? (item as any).name, due_date: null,
        child_id: dueno.tipo === 'child' ? dueno.id : null, atleta: null, categoria: (item as any).kind,
    };
    const r = await estamparSeguro(() => estamparComprobante(
        { schoolId, storagePath: lectura.storagePath ?? fila.storage_path, sha: lectura.sha, ocr: lecturaComoOcr(lectura.ocr), log: req.log as any, queueId: fila.queue_id },
        pendiente, cobro.esAbono ? Number(fila.monto) : undefined,
    ));
    // Reintento tras un cierre fallido: el cobro ya existía (idempotente por la cola) y el comprobante ya está en él.
    const reanuda = !r.ok && r.duplicado && cobro.yaExistia && r.yaAplicado?.id === cobro.paymentId;
    if (!r.ok && !reanuda) {
        // Lo recién creado no se queda huérfano: se anula (solo si lo creó el asistente y nadie lo tocó).
        if (!cobro.yaExistia) await anularCobroCreado(cobro.paymentId);
        if (r.duplicado) return res.status(409).json({ error: 'referencia_ya_usada', pago: r.yaAplicado ?? null });
        return res.status(500).json({ error: r.error });
    }

    const cierre = await cerrarPorClasificar({ id, paymentId: cobro.paymentId, resolucion: 'cobro_de_servicio_creado', por: req.user.id });
    if (!cierre.ok) {
        // El cobro nuevo ya lleva el comprobante (en revisión): anularlo lo dejaría sin rastro. Se avisa y se deja consistente
        // para reintentar (el reintento reanuda y solo cierra la fila).
        req.log?.error({ schoolId, id, paymentId: cobro.paymentId, item: item_id, por: req.user.id, cierre }, '[wa-por-clasificar] cobro de servicio creado, pero la fila no se cerró');
        return res.status(cierre.http).json(respuestaCierreFallido(cierre, cobro.paymentId));
    }
    req.log?.info({ schoolId, id, paymentId: cobro.paymentId, item: item_id, abono: cobro.esAbono, por: req.user.id }, '[wa-por-clasificar] cobro de servicio creado');
    return res.json({ ok: true, payment_id: cobro.paymentId, es_abono: cobro.esAbono, veredicto: r.ok ? r.veredicto.verdict : null });
});

// ── POST /:id/repartir — un comprobante en varios cobros, sin exigir suma exacta ───────────────────────────────
const RepartirSchema = z.object({
    allocations: z.array(z.object({
        payment_id: UUID,
        monto: z.number().positive().finite().max(1e11),
    })).min(1).max(8),
});

/** codigo de la RPC `repartir_comprobante` → HTTP. */
const HTTP_REPARTO: Record<string, number> = {
    monto_invalido: 400, suma_excede: 400, varios_duenos: 400,
    sin_permiso: 403,
    no_encontrada: 404, cobro_no_encontrado: 404,
    cola_cerrada: 409, cobro_no_abierto: 409, pago_cambio: 409, sin_archivo: 409, referencia_ya_usada: 409,
};

/**
 * Reparte el comprobante entre cobros de la MISMA persona (suma ≤ monto del comprobante; el sobrante queda como saldo a favor).
 * Todo ocurre en la RPC `repartir_comprobante` (una transacción, FOR UPDATE sobre la fila, alcance de administración adentro),
 * llamada con la SESIÓN de quien la pide: la RPC lee `auth.uid()`, así que no puede ir con la llave de servicio.
 * NADA se aprueba: los cobros quedan «En revisión» y la escuela aprueba en Pagos como siempre.
 */
router.post('/:schoolId/por-clasificar/:id/repartir', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { schoolId, id } = req.params as { schoolId: string; id: string };
    if (!(await administraEstaEscuela(req.user.id, schoolId))) return res.status(403).json({ error: 'forbidden' });
    if (!UUID.safeParse(id).success) return res.status(400).json({ error: 'datos_invalidos' });
    const parsed = RepartirSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'datos_invalidos', details: parsed.error.issues });
    const unicos = new Set(parsed.data.allocations.map((a) => a.payment_id));
    if (unicos.size !== parsed.data.allocations.length) return res.status(400).json({ error: 'cobros_repetidos' });

    const token = req.headers.authorization?.split(' ')[1];
    const userClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
        global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data, error } = await userClient.rpc('repartir_comprobante', {
        p_school_id: schoolId, p_queue_id: id, p_allocations: parsed.data.allocations,
    });
    if (error) {
        req.log?.error({ schoolId, id, err: error.message }, '[wa-por-clasificar] repartir_comprobante falló');
        return res.status(500).json({ error: 'repartir_fallo', detalle: error.message });
    }
    const r = (data ?? {}) as Record<string, any>;
    if (r.ok !== true) {
        const codigo = String(r.codigo ?? 'repartir_fallo');
        const { ok: _ok, codigo: _c, ...resto } = r;
        return res.status(HTTP_REPARTO[codigo] ?? 500).json({ error: codigo, ...resto });
    }
    req.log?.info({ schoolId, id, cobros: parsed.data.allocations.length, sobrante: r.sobrante, por: req.user.id }, '[wa-por-clasificar] comprobante repartido');
    return res.json({ ok: true, aplicados: r.aplicados ?? [], sobrante: Number(r.sobrante ?? 0), payment_id: r.payment_id_principal ?? null });
});

export default router;
