/**
 * factura-confirmar-avisos — UNA vez por pagador: «la escuela ya tiene tus
 * datos para la factura electrónica, revísalos» por WhatsApp (plantilla
 * UTILITY `factura_confirmar_datos`). Spec:
 * docs/specs/factura-electronica-precarga-y-confirmacion.md (P2).
 *
 * Lee solo filas 'por_confirmar' sin aviso (índice parcial) en lotes: nada de
 * N+1 (los perfiles y su escuela salen en dos consultas por lote). Marca cada
 * fila con el resultado:
 *   · enviado, sin_optin, telefono_invalido, sin_escuela → no se reintenta
 *     (para esos quedan la app, el correo y el bot al pagar);
 *   · plantilla sin aprobar / sin integración / bot apagado / fuera de horario
 *     → la fila queda pendiente y se corta la escuela en esta pasada.
 * Las respuestas («Revisar mi factura» / «No quiero factura») las atiende
 * whatsapp-factura.service como cualquier mensaje de la familia.
 */

import { supabase } from '../config/supabase';
import { enviarCobroPorPlantilla, dentroDeHorarioDeCobranza, type MotivoNoEnvio } from '../services/whatsapp-plantillas.service';

const LOTE = 40;
/** Motivos que no cambian reintentando: se marca y no se vuelve a intentar. */
const DEFINITIVOS = new Set<string>(['sin_optin', 'telefono_invalido', 'dato_faltante', 'variables_no_coinciden']);

export function primerNombre(n: string | null | undefined): string {
    const p = String(n ?? '').trim().split(/\s+/)[0] ?? '';
    return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : 'familia';
}

interface FilaAviso {
    id: string;
    profile_id: string | null;
    school_id: string | null;
    phone10: string | null;
    legal_name: string | null;
}

export async function enviarAvisosConfirmarFactura(opts?: {
    enviar?: typeof enviarCobroPorPlantilla;
    ahora?: Date;
}): Promise<{ leidas: number; enviados: number; descartados: number; pendientes: number }> {
    const enviar = opts?.enviar ?? enviarCobroPorPlantilla;
    const out = { leidas: 0, enviados: 0, descartados: 0, pendientes: 0 };
    // Mismo horario que la cobranza (lun–sáb, no festivos): a nadie se le escribe de madrugada.
    if (!dentroDeHorarioDeCobranza(opts?.ahora ?? new Date())) return out;

    const { data, error } = await supabase.from('payer_billing_profiles')
        .select('id, profile_id, school_id, phone10, legal_name')
        .eq('preference', 'por_confirmar').is('aviso_factura_at', null)
        .order('created_at', { ascending: true }).limit(LOTE);
    if (error || !data?.length) return out;      // sin migración o nada pendiente
    const filas = data as FilaAviso[];
    out.leidas = filas.length;

    // Perfiles: teléfono, nombre y la escuela de su cobro más reciente.
    const perfiles = filas.map((f) => f.profile_id).filter((x): x is string => !!x);
    const datosPerfil = new Map<string, { phone: string | null; full_name: string | null }>();
    const escuelaPerfil = new Map<string, string>();
    if (perfiles.length) {
        const { data: prs } = await supabase.from('profiles').select('id, phone, full_name').in('id', perfiles);
        for (const p of (prs ?? []) as any[]) datosPerfil.set(p.id, { phone: p.phone, full_name: p.full_name });
        const lista = perfiles.join(',');
        const { data: pagos } = await supabase.from('payments')
            .select('school_id, parent_id, user_id, created_at')
            .or(`parent_id.in.(${lista}),user_id.in.(${lista})`)
            .order('created_at', { ascending: false }).limit(1000);
        for (const p of (pagos ?? []) as any[]) {
            const dueno = p.parent_id && perfiles.includes(p.parent_id) ? p.parent_id : p.user_id;
            if (dueno && !escuelaPerfil.has(dueno) && p.school_id) escuelaPerfil.set(dueno, p.school_id);
        }
    }
    const nombresEscuela = new Map<string, string>();
    const escuelas = [...new Set([...filas.map((f) => f.school_id), ...escuelaPerfil.values()].filter(Boolean))] as string[];
    if (escuelas.length) {
        const { data: sch } = await supabase.from('schools').select('id, name').in('id', escuelas);
        for (const s of (sch ?? []) as any[]) nombresEscuela.set(s.id, s.name);
    }

    const cortadas = new Set<string>();
    const marcar = async (id: string, resultado: string) => {
        await supabase.from('payer_billing_profiles')
            .update({ aviso_factura_at: new Date().toISOString(), aviso_factura_resultado: resultado })
            .eq('id', id);
    };

    for (const f of filas) {
        const schoolId = f.school_id ?? (f.profile_id ? escuelaPerfil.get(f.profile_id) : undefined);
        if (!schoolId) { await marcar(f.id, 'sin_escuela'); out.descartados++; continue; }
        if (cortadas.has(schoolId)) { out.pendientes++; continue; }
        const perfil = f.profile_id ? datosPerfil.get(f.profile_id) : undefined;
        const telefono = f.phone10 ?? perfil?.phone ?? null;
        const r = await enviar({
            schoolId,
            concepto: 'factura_confirmar_datos',
            telefono,
            datos: {
                nombreContacto: primerNombre(perfil?.full_name ?? f.legal_name),
                nombreAtleta: '-',
                nombreEscuela: nombresEscuela.get(schoolId) ?? 'Tu escuela',
                monto: '-',
            },
            tokenBoton: null,
            parentId: f.profile_id,
            payloadExtra: { flujo: 'factura_electronica' },
            ahora: opts?.ahora,
        });
        if (r.enviado) { await marcar(f.id, 'enviado'); out.enviados++; continue; }
        const motivo = (r as { motivo?: MotivoNoEnvio }).motivo ?? 'desconocido';
        if (DEFINITIVOS.has(motivo)) { await marcar(f.id, motivo); out.descartados++; continue; }
        // Algo de la ESCUELA (plantilla sin aprobar, sin integración, bot apagado,
        // fuera de horario): no tiene sentido seguir con sus demás filas ahora.
        cortadas.add(schoolId);
        out.pendientes++;
    }
    return out;
}
