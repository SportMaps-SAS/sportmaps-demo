/**
 * (2026-11-27) Alerta de envíos rechazados por Meta por un problema de la CUENTA (no del contacto): #131042 (medio de
 * pago de la WABA), #131031 / #368 (cuenta bloqueada), #190 (permiso vencido), #133010 (número no registrado),
 * #131048 / #80007 (límite de envíos), #131005 / #10 (permiso negado).
 *
 * Antes quedaban solo en `whatsapp_messages.status = 'failed'` y en el informe SEMANAL de calidad del bot: con
 * #131042 TODO lo que sale (avisos de pago, recordatorios, respuestas) se pierde hasta que alguien lo note. Ahora el
 * primer fallo de ese tipo por integración, código y día manda un correo a soporte de SportMaps (`SUPPORT_ALERT_EMAIL`)
 * por el mecanismo de siempre (`enviarConReserva`: una reserva en `email_sends`, idempotente entre los tres BFF).
 * Queda además visible en `email_sends` (tipo `wa_envio_fallido_cuenta`).
 *
 * Nunca lanza: una alerta que falla no puede tumbar el webhook de estados.
 */

import { supabase } from '../config/supabase';
import { correosDeSoporte, enviarConReserva, fechaColombia } from './avisos-correo.service';
import { ERRORES_DE_META } from './whatsapp-errores-meta';

/** Códigos de Meta que dicen que el problema es de la cuenta / el número, no de un contacto. */
export const CODIGOS_FALLO_DE_CUENTA: ReadonlySet<number> = new Set([131042, 131031, 368, 190, 133010, 131048, 80007, 131005, 10]);

/** ¿Este fallo de envío es de la cuenta (afecta TODO lo que sale)? Pura. */
export function esFalloDeCuenta(codigo: number | string | null | undefined): boolean {
    const n = Number(codigo);
    return Number.isInteger(n) && CODIGOS_FALLO_DE_CUENTA.has(n);
}

/** Clave de la alerta: una por integración, código y día (Colombia). Pura. */
export function claveAlertaEnvioFallido(integrationId: string, codigo: number, ahora: number = Date.now()): string {
    return `wa_envio_fallido_cuenta:${integrationId}:${codigo}:${fechaColombia(ahora)}`;
}

/**
 * (M-6, 2026-11-27) Dedup en memoria, ANTES de leer nada: número de Meta + código + día. Con #131042 y una campaña de
 * 200 envíos, cada estado fallido hacía 2 lecturas y un intento de reserva (~600 consultas). La reserva en
 * `email_sends` sigue siendo la que vale entre los tres BFF; esto solo evita repetir el trabajo en este proceso.
 */
const yaAlertadas = new Map<string, number>();
const TOPE_DEDUP_EN_MEMORIA = 500;

/** Para las pruebas. */
export function _olvidarAlertas(): void { yaAlertadas.clear(); }

export async function alertarEnvioFallidoDeCuenta(p: {
    phoneNumberId: string | null | undefined; codigo: number | null | undefined; detalle?: string | null; ahora?: number;
}): Promise<'enviado' | 'duplicado' | 'fallo' | 'no_aplica'> {
    try {
        if (!esFalloDeCuenta(p.codigo) || !p.phoneNumberId) return 'no_aplica';
        const codigo = Number(p.codigo);
        const claveMemoria = `${p.phoneNumberId}:${codigo}:${fechaColombia(p.ahora ?? Date.now())}`;
        if (yaAlertadas.has(claveMemoria)) return 'duplicado';
        if (yaAlertadas.size >= TOPE_DEDUP_EN_MEMORIA) yaAlertadas.clear();
        yaAlertadas.set(claveMemoria, Date.now());
        const { data: integ } = await supabase.from('school_whatsapp_integrations')
            .select('id, school_id').eq('phone_number_id', p.phoneNumberId).maybeSingle();
        const i = integ as { id: string; school_id: string } | null;
        if (!i?.id) { yaAlertadas.delete(claveMemoria); return 'no_aplica'; }
        const { data: escuela } = await supabase.from('schools').select('name').eq('id', i.school_id).maybeSingle();
        const nombre = String((escuela as { name?: string } | null)?.name ?? i.school_id);
        const que = ERRORES_DE_META[codigo]?.texto ?? 'Meta rechazó los envíos por un problema de la cuenta';
        const r = await enviarConReserva({
            clave: claveAlertaEnvioFallido(i.id, codigo, p.ahora),
            tipo: 'wa_envio_fallido_cuenta',
            schoolId: i.school_id,
            refId: i.id,
            destinos: correosDeSoporte(),
            data: {},
            plantilla: null,
            respaldo: {
                subject: `WhatsApp de ${nombre}: Meta rechaza los envíos (#${codigo})`,
                titulo: `Envíos rechazados por Meta — ${nombre}`,
                lineas: [
                    `${que} (#${codigo}).`,
                    `Detalle de Meta: ${String(p.detalle ?? 'sin detalle').slice(0, 300)}`,
                    'Mientras no se resuelva, los avisos de pago, los recordatorios y las respuestas del asistente de esta escuela no llegan.',
                    'Esta alerta sale una vez por día y por código.',
                ],
            },
        });
        // Si el correo falló, otro estado fallido del mismo día lo vuelve a intentar.
        if (r === 'fallo') yaAlertadas.delete(claveMemoria);
        return r;
    } catch (err: any) {
        console.warn('[wa-alerta-envios] no se pudo alertar', { err: err?.message ?? err });
        return 'fallo';
    }
}
