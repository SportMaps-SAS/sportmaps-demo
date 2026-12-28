/**
 * Errores del LIBRO de comprobantes (migraciones 20261127130504 / …509, todavía sin aplicar cuando se escribió esto).
 *
 * Desde esas migraciones la base lleva la cuenta de cuánto acreditó cada comprobante y se niega (P0001) a acreditar
 * de más: `register_manual_payments_nucleo`, `aplicar_comprobante_a_cobro_abierto` y `_registrar_pago_en_cobro`
 * (dentro de `wa_crear_cobro_desde_comprobante`) pueden lanzar:
 *   - `comprobante_ya_acreditado`: ese comprobante ya acreditó lo que trae (reenvío del mismo pantallazo);
 *     antes se llamaba `comprobante_ya_aplicado` (se leen los dos);
 *   - `supera_comprobante` (o el texto del trigger «El comprobante trae $X y se intentó registrar $Y»): se quiere
 *     acreditar más de lo que le queda al comprobante;
 *   - `comprobante_otra_familia`: ese comprobante ya pagó a otra familia.
 * Ninguno se arregla reintentando: el comprobante va a la bandeja de la escuela con un texto claro. Puro.
 */

export type CodigoDelLibro = 'comprobante_ya_acreditado' | 'supera_comprobante' | 'comprobante_otra_familia';

/** El código del libro en un error de la base, o null si el error es otro. */
export function codigoDelLibro(error: { message?: string | null; details?: string | null } | null | undefined): CodigoDelLibro | null {
    const m = String(error?.message ?? '').trim();
    // (Base v5) El trigger manda un mensaje legible y el código en `details` (`supera_comprobante`); las RPC, con prefijo.
    const d = String(error?.details ?? '').trim();
    if (/^supera_comprobante\b/.test(d)) return 'supera_comprobante';
    if (/^comprobante_ya_(acreditado|aplicado)\b/.test(d)) return 'comprobante_ya_acreditado';
    if (/^comprobante_otra_familia\b/.test(d)) return 'comprobante_otra_familia';
    if (/^comprobante_ya_(acreditado|aplicado)\b/.test(m)) return 'comprobante_ya_acreditado';
    if (/^comprobante_otra_familia\b/.test(m)) return 'comprobante_otra_familia';
    if (/^supera_comprobante\b/.test(m) || /^El comprobante trae /.test(m)) return 'supera_comprobante';
    return null;
}

/** Lo que lee la escuela en la bandeja. */
export const TEXTO_DEL_LIBRO: Record<CodigoDelLibro, string> = {
    comprobante_ya_acreditado: 'la base no lo acreditó: ese comprobante ya se acreditó completo (en este u otros cobros). '
        + 'Revisen si es un reenvío; si la familia pagó más, regístrenlo con su comprobante nuevo',
    supera_comprobante: 'la base no lo acreditó: el comprobante trae menos de lo que se iba a registrar. '
        + 'Si el resto llegó por otro medio, confírmenlo con una nota desde Pagos',
    comprobante_otra_familia: 'la base no lo acreditó: ese comprobante ya pagó un cobro de OTRA familia. '
        + 'Si es de esta, muévanlo desde el cobro donde quedó',
};
