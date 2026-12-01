/**
 * registrar-pagos-convocatoria — registra en Cobros los pagos de convocatoria de Monster's Volley que la escuela YA
 * confirmó (2026-12-01). Cada uno queda como cobro PAGADO del ítem «Convocatoria Sede Suba / Sede Norte / Mayores»
 * (migración 20261201122203), a nombre del prospecto de ese teléfono. SIMULA por defecto.
 *
 *   cd bff
 *   npx tsx scripts/registrar-pagos-convocatoria.ts pagos.json                                  # simulación (NO escribe)
 *   npx tsx scripts/registrar-pagos-convocatoria.ts pagos.json --aplicar --actor <profile_id>   # escribe
 *
 * Entrada (JSON, arreglo):
 *   [{ "telefono": "3001234567", "nombre": "Ana Pérez", "anio": 2011, "item": "suba",
 *      "opcion": "cyber_lunes", "fecha": "2026-12-01", "referencia": "M12345678", "monto": 130500, "metodo": "transfer" }]
 *   item: suba | norte | mayores (o el nombre del ítem). opcion: pago_completo | cyber_lunes. monto/metodo opcionales.
 *
 * Camino: `registrar_pago_servicio_manual` (20261111151130), la misma RPC de «Registrar pago» en Cobros. Esa RPC
 * exige sesión de un admin de la escuela (auth.uid()): con --aplicar el script abre una sesión de --actor
 * (generateLink + verifyOtp, sin enviar correo) y llama la RPC con ella; el cobro queda creado/aprobado por esa persona.
 * Si el teléfono no tiene prospecto, se crea como inscripción a convocatoria (`source_detail.quiere='convocatoria'`).
 * NO cambia el estado de la inscripción, NO avisa a nadie (no importa ningún envío). Idempotente: ver
 * src/services/registro-pagos-convocatoria.ts. Cada escritura deja ANTES su fila en audit_logs.
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import {
    procesarPagosConvocatoria, type DepsRegistro, type EntradaPagoConvocatoria, type ItemConvocatoria,
} from '../src/services/registro-pagos-convocatoria';

const ESCUELA = 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
const ACCION_AUDIT = 'registrar_pagos_convocatoria';

function arg(nombre: string): string | null {
    const i = process.argv.indexOf(nombre);
    return i >= 0 ? process.argv[i + 1] ?? null : null;
}
const APLICAR = process.argv.includes('--aplicar');
const ACTOR = arg('--actor');
const ARCHIVO = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--actor');

const cop = (n: number | null) => (n == null ? '—' : `$${Math.round(n).toLocaleString('es-CO').replace(/,/g, '.')}`);

/** Sesión del admin para la RPC (que exige auth.uid()). No envía correo: el enlace se canjea aquí. */
async function clienteDelActor(sb: any, actor: string): Promise<any> {
    const { data: u, error } = await sb.auth.admin.getUserById(actor);
    if (error || !u?.user?.email) throw new Error(`--actor ${actor}: no es un usuario con correo`);
    const { data: link, error: eLink } = await sb.auth.admin.generateLink({ type: 'magiclink', email: u.user.email });
    if (eLink || !link?.properties?.hashed_token) throw new Error(`generateLink: ${eLink?.message ?? 'sin token'}`);
    const anon = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: ses, error: eOtp } = await anon.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token });
    if (eOtp || !ses?.session) throw new Error(`verifyOtp: ${eOtp?.message ?? 'sin sesión'}`);
    return anon;
}

async function main(): Promise<void> {
    if (!ARCHIVO) { console.error('Uso: npx tsx scripts/registrar-pagos-convocatoria.ts <pagos.json> [--aplicar --actor <profile_id>]'); process.exit(1); }
    if (APLICAR && !ACTOR) { console.error('--aplicar necesita --actor <profile_id> (admin de la escuela; queda como quien registró).'); process.exit(1); }
    const entradas = JSON.parse(readFileSync(ARCHIVO, 'utf8')) as EntradaPagoConvocatoria[];
    if (!Array.isArray(entradas) || !entradas.length) throw new Error('El archivo debe ser un arreglo JSON no vacío');

    const { supabase: sb } = (await import('../src/config/supabase')) as { supabase: any };
    console.log(APLICAR ? '>>> MODO APLICAR. No aprueba inscripciones, no avisa a nadie.'
        : '>>> SIMULACIÓN: no escribe nada. Para escribir: --aplicar --actor <profile_id>');

    const { data: escuela } = await sb.from('schools').select('id, name, slug').eq('id', ESCUELA).maybeSingle();
    if (!escuela) throw new Error(`Escuela ${ESCUELA} no existe`);
    const { data: items, error: eItems } = await sb.from('school_tournament_items')
        .select('id, name, active, opciones').eq('school_id', ESCUELA).ilike('name', 'convocatoria%').is('event_id', null);
    if (eItems) throw new Error(eItems.message);
    if (!items?.length) throw new Error('Monster no tiene ítems «Convocatoria…»: falta aplicar 20261201122203_monster_convocatorias_como_servicio');
    console.log(`Escuela: ${escuela.name} · ítems: ${(items as ItemConvocatoria[]).map((i) => i.name).join(', ')}\n`);

    const usuario = APLICAR ? await clienteDelActor(sb, ACTOR!) : null;

    const deps: DepsRegistro = {
        async leadsPorTelefono(variantes) {
            if (!variantes.length) return [];
            const { data, error } = await sb.from('school_signup_leads').select('id, status, full_name')
                .eq('school_id', ESCUELA).in('phone', variantes).order('created_at', { ascending: false }).limit(5);
            if (error) throw new Error(error.message);
            return data ?? [];
        },
        async movimientoPorLlave(llave) {
            const { data, error } = await sb.from('cobros_servicio_movimientos').select('payment_id')
                .eq('school_id', ESCUELA).eq('idempotency_key', llave).limit(1);
            if (error) throw new Error(error.message);
            return data?.[0] ?? null;
        },
        async pagoPorReferencia(refNorm) {
            const { data, error } = await sb.from('payments').select('id, status')
                .eq('school_id', ESCUELA).eq('receipt_reference_norm', refNorm)
                .not('status', 'in', '(cancelled,rejected,failed)').limit(1);
            if (error) throw new Error(error.message);
            return data?.[0] ?? null;
        },
        async crearLead(fila) {
            const { data, error } = await sb.from('school_signup_leads').insert(fila).select('id').single();
            if (error) throw new Error(`crear prospecto: ${error.message}`);
            return data.id as string;
        },
        async registrar(p) {
            const { data, error } = await usuario.rpc('registrar_pago_servicio_manual', {
                p_school_id: ESCUELA, p_item_id: p.itemId, p_monto: p.monto, p_metodo: p.metodo,
                p_idempotency_key: p.llave, p_signup_lead_id: p.leadId, p_fecha_pago: p.fecha,
                p_referencia: p.referencia, p_opcion: p.opcion,
            });
            if (error) return { ok: false, codigo: `${error.code ?? ''} ${error.message}`.trim() };
            return data ?? { ok: false };
        },
        async auditar(llave, detalle) {
            const { error } = await sb.from('audit_logs').insert({
                school_id: ESCUELA, profile_id: ACTOR, table_name: 'payments', record_id: llave, action: ACCION_AUDIT,
                old_data: null, new_data: { _idempotency_key: llave, ...detalle },
            } as never);
            if (error) throw new Error(`audit_logs: ${error.message} (no se escribió el pago)`);
        },
    };

    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const res = await procesarPagosConvocatoria(entradas, {
        schoolId: ESCUELA, slug: escuela.slug ?? 'whatsapp', items: items as ItemConvocatoria[], hoy,
        ahora: new Date().toISOString(), aplicar: APLICAR,
    }, deps);

    const cuenta: Record<string, number> = {};
    for (const r of res) {
        cuenta[r.estado] = (cuenta[r.estado] ?? 0) + 1;
        const e = r.entrada;
        console.log(`${r.estado.toUpperCase().padEnd(10)} ${e.nombre} · …${String(e.telefono).slice(-4)} · ${r.item ?? e.item} · ${r.opcion ?? e.opcion} · ${cop(r.monto)} · ${e.fecha} · ${e.referencia ?? 'sin ref'}`
            + `${r.lead ? ` · prospecto ${r.lead.nuevo ? (r.lead.id ? `NUEVO ${r.lead.id.slice(0, 8)}` : 'NUEVO (se crearía)') : r.lead.id?.slice(0, 8)}` : ''}`
            + `${r.paymentId ? ` · pago ${r.paymentId.slice(0, 8)}` : ''}`);
        for (const m of r.motivos) console.log(`           ✗ ${m}`);
    }
    console.log(`\n${Object.entries(cuenta).map(([k, n]) => `${k}: ${n}`).join(' · ')}`);
    if (!APLICAR) console.log('Nada se escribió.');
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
