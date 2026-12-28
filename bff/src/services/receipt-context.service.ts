/**
 * receipt-context.service — Resuelve el contexto de BD que las reglas de veredicto
 * necesitan (cuentas registradas de la escuela, dedup de referencia/hash, ventana de
 * fecha configurada). Mantiene `evaluateVerdict` puro: aquí ocurre todo el I/O.
 *
 * Usa el cliente service-role (bypass RLS) porque corre server-side en el BFF, igual
 * que el resto de services (config/supabase).
 */

import { supabase } from '../config/supabase';
import { normalizeDestination, filtroDeReferenciaGuardada, type VerdictContext } from './receipt-verdict';
import { categoriaDeCobro, cuentaAplicaA, parseCuentasDePago, type CategoriaCobro } from './payment-accounts';

/** Hoy en Bogotá como ISO yyyy-mm-dd (en-CA formatea así). */
function todayIsoBogota(): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Bogota',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date());
}

export interface BuildContextArgs {
    referenceNorm: string | null;
    /**
     * (Auditoría 7) La referencia CRUDA, si se tiene. (E4, auditoría 8) El dedup ya no la necesita: compara la norma
     * contra lo guardado normalizado en cualquier forma (`filtroDeReferenciaGuardada`). Se conserva por compatibilidad.
     */
    reference?: string | null;
    imageSha256: string | null;
    expectedAmount?: number | null;
    /** En el flujo de update: el pago que se está editando, para excluirlo del dedup. */
    paymentId?: string | null;
    /**
     * Categoría del cobro (`payments.payment_category`) y/o su concepto, para
     * decidir qué llaves restringidas (`only_for`) valen. Si no vienen y hay
     * `paymentId`, se leen del pago. Sin ninguno, la categoría queda
     * desconocida y las llaves restringidas dan AMARILLO, nunca verde.
     */
    paymentCategory?: string | null;
    concept?: string | null;
}

/** Categoría del cobro: la que pasó el caller, o la del pago en BD. */
async function resolverCategoria(args: BuildContextArgs): Promise<CategoriaCobro | null> {
    if (args.paymentCategory || args.concept) return categoriaDeCobro(args.paymentCategory, args.concept);
    if (!args.paymentId) return null;
    try {
        const { data } = await supabase
            .from('payments')
            .select('payment_category, concept')
            .eq('id', args.paymentId)
            .maybeSingle();
        return data ? categoriaDeCobro((data as any).payment_category, (data as any).concept) : null;
    } catch {
        return null;
    }
}

/**
 * Arma el VerdictContext para una escuela. Resiliente: si una query falla, degrada
 * (no marca dedup/cuentas) en vez de romper la extracción — el veredicto peca de
 * permisivo, nunca bloquea por un error de infra.
 */
export async function buildVerdictContext(
    schoolId: string,
    args: BuildContextArgs,
): Promise<VerdictContext> {
    const today = todayIsoBogota();

    // 1) school_settings: ventana de fecha + cuentas destino registradas.
    //    Solo columnas garantizadas por migración (payment_accounts y las llaves
    //    sueltas van aparte, ver 1.b).
    let dateWindowDays = 5;
    let registeredAccounts: string[] = [];
    let restrictedAccounts: { value: string; onlyFor: string[] }[] = [];
    let fueraDeSportmaps: string[] = [];
    const paymentCategory = await resolverCategoria(args);
    try {
        const { data: settings } = await supabase
            .from('school_settings')
            .select('receipt_date_window_days, bank_account_number, nequi_number, breb_key')
            .eq('school_id', schoolId)
            .single();
        if (settings) {
            if (typeof settings.receipt_date_window_days === 'number') {
                dateWindowDays = settings.receipt_date_window_days;
            }
            registeredAccounts = [settings.bank_account_number, settings.nequi_number, settings.breb_key]
                .map((a) => normalizeDestination(a))
                .filter((a): a is string => a !== null);
        }
    } catch {
        // Sin settings legibles: ventana default, sin cuentas → check 4 se salta.
    }

    // 1.b) payment_accounts: la lista que la escuela edita en el panel y que el
    //      acudiente ve en su modal. Es la fuente real de destinos válidos —
    //      cualquier llave que la escuela agregue ahí tiene que ser aceptada acá,
    //      o el comprobante de un pago legítimo sale ROJO por DESTINO_NO_COINCIDE.
    //
    //      Se lee en un select APARTE a propósito (igual que las columnas legacy
    //      que acompaña): si se mezclara con el de arriba y una columna faltara en
    //      el esquema, PostgREST falla la query entera, `registeredAccounts` queda
    //      vacío y el check 4 se salta por completo — dejaríamos de detectar
    //      destinos ajenos por un problema de esquema.
    //
    //      Las columnas sueltas siguen leyéndose como respaldo: espejan la primera
    //      llave de cada tipo y cubren a las escuelas que aún no guardaron la lista.
    try {
        const { data: extraCols } = await supabase
            .from('school_settings')
            .select('payment_accounts, transfer_key, breb_number, daviplata_number')
            .eq('school_id', schoolId)
            .single();
        if (extraCols) {
            //      Se toman TODAS las llaves, incluidas las apagadas: `active`
            //      decide qué se le muestra al acudiente, no de quién es la cuenta.
            //      El check 4 pregunta "¿el dinero salió hacia un tercero?", así que
            //      apagar una llave no puede rechazar retroactivamente el comprobante
            //      de quien ya pagó a ella. Para dejar de aceptarla hay que borrarla.
            //
            //      Lo que SÍ separa es `only_for`: una llave restringida a otra
            //      categoría (Nequi de inscripciones de Dynasty) no cuenta como
            //      destino válido de ESTE cobro; va aparte, para que el veredicto
            //      la marque amarillo en vez de verde o rojo.
            //      Las «por fuera de SportMaps» no son destino de la escuela para
            //      NINGÚN cobro: van aparte (cuentasFueraDeSportmaps) y tampoco
            //      se cuelan por las columnas sueltas.
            const todas = parseCuentasDePago(extraCols.payment_accounts);
            const cuentas = todas.filter((c) => !c.fueraDeSportmaps);
            fueraDeSportmaps = todas.filter((c) => c.fueraDeSportmaps)
                .map((c) => normalizeDestination(c.value))
                .filter((v): v is string => v !== null);
            const restringidas = cuentas
                .filter((c) => !cuentaAplicaA(c, paymentCategory))
                .map((c) => ({ value: normalizeDestination(c.value), onlyFor: c.onlyFor ?? [] }))
                .filter((c): c is { value: string; onlyFor: CategoriaCobro[] } => c.value !== null);
            const valoresRestringidos = new Set(restringidas.map((r) => r.value));
            const extra = [
                ...cuentas.filter((c) => cuentaAplicaA(c, paymentCategory)).map((c) => c.value),
                extraCols.transfer_key,
                extraCols.breb_number,
                extraCols.daviplata_number,
            ]
                .map((a) => normalizeDestination(a))
                .filter((a): a is string => a !== null);
            // Una columna suelta que espeje una llave restringida no la vuelve general.
            const valoresFuera = new Set(fueraDeSportmaps);
            registeredAccounts = Array.from(new Set([...registeredAccounts, ...extra]))
                .filter((a) => !valoresRestringidos.has(a) && !valoresFuera.has(a));
            restrictedAccounts = restringidas;
        }
    } catch {
        // Columnas ausentes en este esquema: se comparan solo las garantizadas.
    }

    // 2) Dedup de referencia normalizada en la escuela. El valor crudo (ocr_reference) sigue
    //    protegido por el índice único vivo uq_payments_school_ocr_reference al
    //    insertar, así que no perdemos cobertura de dedup.
    let referenceAlreadyUsed = false;
    let referenceCheckFailed = false;
    if (args.referenceNorm) {
        // (E4, auditoría 8) Ambos lados normalizados DE VERDAD: lo guardado en cualquier forma (libro, vieja con puntos y
        // barras, la de la app) coincide si normalizado da la misma norma. El filtro va por `.or` pero solo lleva letras
        // y dígitos de la norma y la sintaxis fija de la expresión, entre comillas: nada de la referencia cruda (comas,
        // paréntesis) llega al filtro PostgREST.
        const filtro = filtroDeReferenciaGuardada(args.referenceNorm);
        // (M5, auditoría 9) Si la consulta falla no se asume «no usada» en silencio: `referenceCheckFailed` → amarillo.
        if (filtro) {
            const usada = await existsPayment(schoolId, args.paymentId, (q) => q.or(filtro));
            referenceAlreadyUsed = usada === true;
            referenceCheckFailed = usada === null;
        }
    }

    // 3) Dedup de hash de imagen. Solo cuenta contra pagos NO rechazados/cancelados/fallidos
    //    (espeja el índice único parcial: un rechazo libera el comprobante para reintento).
    let imageHashDuplicate = false;
    if (args.imageSha256) {
        imageHashDuplicate = (await existsPayment(schoolId, args.paymentId, (q) =>
            q
                .eq('receipt_image_sha256', args.imageSha256!)
                .not('status', 'in', '(rejected,cancelled,failed)'),
        )) === true;
    }

    return {
        expectedAmount: args.expectedAmount ?? null,
        registeredAccounts,
        restrictedAccounts,
        cuentasFueraDeSportmaps: fueraDeSportmaps,
        paymentCategory,
        dateWindowDays,
        today,
        referenceAlreadyUsed,
        ...(referenceCheckFailed ? { referenceCheckFailed: true } : {}),
        imageHashDuplicate,
    };
}

/**
 * ¿Existe algún pago de la escuela que matchee el filtro (excluyendo paymentId)?
 * null si la query falla (quien llama decide: la imagen degrada a «no»; la referencia, a «no verificada»).
 */
async function existsPayment(
    schoolId: string,
    excludePaymentId: string | null | undefined,
    applyFilter: (q: any) => any,
): Promise<boolean | null> {
    try {
        let q = supabase.from('payments').select('id').eq('school_id', schoolId);
        q = applyFilter(q);
        if (excludePaymentId) q = q.neq('id', excludePaymentId);
        const { data, error } = await q.limit(1);
        if (error) return null;
        return Array.isArray(data) && data.length > 0;
    } catch {
        return null;
    }
}