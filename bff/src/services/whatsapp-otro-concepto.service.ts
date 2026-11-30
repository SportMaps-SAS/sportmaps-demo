/**
 * whatsapp-otro-concepto — el comprobante dice que NO es la mensualidad.
 *
 * Caso real (Dynasty, 2026-10-06, `bd8bd4d3` y `0a55af2d`): una foto con el pie
 * «Clase perfeccionamiento …» y otra anunciada con «mira aquí lo de los
 * uniformes», pagadas al Nequi de la profe, se aplicaron a «Mensualidad
 * $180.000». La escuela las rechazó (3 rechazos por familia) y la familia
 * recibió «no se pudo validar tu pago» por plata que sí había mandado.
 *
 * La regla: si el pie, la descripción del comprobante o lo que la familia
 * escribió alrededor de la foto nombra OTRO concepto (perfeccionamiento,
 * uniforme, torneo, viaje, rifa, inscripción, vacacional…), no se aplica a la
 * mensualidad. Si la familia tiene un cobro pendiente de ESE concepto y el
 * monto cuadra, va a ese; si no, lo registra la escuela («otro_concepto»).
 *
 * Todo lo de acá es puro (se prueba sin base) salvo `textosAlrededor`.
 */

// La base se importa al usarla (`textosAlrededor`): las reglas puras de este módulo las usan wa-cola-reglas y
// whatsapp-destino-seguro, que se prueban sin la configuración de Supabase.
import { normalizarFrase } from './whatsapp-reglas-turno';
import { resolverPago, type PagoPendiente } from './whatsapp-receipt-matching.service';
import { mesDePago, mesesDelTexto } from './whatsapp-eleccion-de-pago.service';
import { MOTIVO, type Motivo } from './motivos-de-cobro';

export type OtroConcepto =
    | 'clase_extra'
    | 'uniforme'
    | 'torneo'
    | 'viaje'
    | 'rifa'
    | 'inscripcion'
    | 'seguro'
    | 'vacacional'
    | 'clase_prueba';

/** Cómo se nombra cada concepto en el mensaje a la familia y en el motivo. */
export const NOMBRE_OTRO_CONCEPTO: Record<OtroConcepto, string> = {
    clase_extra: 'clase de perfeccionamiento',
    uniforme: 'uniforme',
    torneo: 'torneo',
    viaje: 'viaje',
    rifa: 'rifa',
    inscripcion: 'inscripción',
    seguro: 'seguro de accidentes',
    vacacional: 'vacacionales',
    clase_prueba: 'clase de prueba',
};

/** El motivo de cobro (`payment_category`) de cada concepto. La rifa no tiene categoría propia. */
export const MOTIVO_DE_OTRO_CONCEPTO: Record<OtroConcepto, Motivo | null> = {
    clase_extra: 'clase_extra',
    uniforme: 'articulos',
    torneo: 'torneo',
    viaje: 'viaje',
    rifa: null,
    inscripcion: 'inscripcion',
    seguro: 'seguro',
    vacacional: 'vacacional',
    clase_prueba: 'clase_prueba',
};

const palabras = (m: Motivo): RegExp => MOTIVO[m].palabrasClave as RegExp;

/**
 * Sobre texto ya normalizado (`normalizarFrase`: sin tildes, minúsculas, solo
 * letras y números). El orden importa: el primero que coincide gana. Las
 * palabras viven en el catálogo único (motivos-de-cobro.ts); desde 2026-10-30
 * se reconocen «clase de prueba / de cortesía» y «clínica» (clase_extra) en
 * todas las escuelas (decisión del plan B4).
 */
const PATRONES: [OtroConcepto, RegExp][] = [
    ['clase_prueba', palabras('clase_prueba')],
    ['vacacional', palabras('vacacional')],
    ['clase_extra', palabras('clase_extra')],
    ['uniforme', palabras('articulos')],
    ['torneo', palabras('torneo')],
    ['viaje', palabras('viaje')],
    ['rifa', /\b(rifas?|boletas?|bono(s)? (de la )?rifa)\b/],
    ['seguro', palabras('seguro')],
    ['inscripcion', palabras('inscripcion')],
];

/** Palabras que dicen «esto ES la mensualidad». */
const MENSUALIDAD = palabras('mensualidad');

/**
 * (I-2, 2026-11-27) «Inscripción» con un torneo, copa, liga, campeonato, festival o convocatoria en el mismo texto es la
 * inscripción AL TORNEO: un solo concepto (torneo), nunca la matrícula. «inscripción Copa Navidad Sofía» se leía como
 * `torneo + inscripcion` (mixto) y el pago exacto del torneo dejó de aplicarse solo en plena Copa Navidad.
 */
const CONTEXTO_DE_TORNEO = /\b(torneos?|copas?|ligas?|campeonatos?|convocatorias?|festival(es)?)\b/;
const INSCRIPCION = /\b(inscripcion(es)?|inscribir|inscrita|inscrito)\b/;
const esInscripcionAlTorneo = (t: string) => INSCRIPCION.test(t) && CONTEXTO_DE_TORNEO.test(t);

/**
 * (Sombra #166, 2026-11-27) «este mes nos vamos de viaje» explica (por qué paga menos, por qué falta), no es el
 * concepto «viaje»: sin un pago del viaje escrito («pago del viaje», «abono a los tiquetes»), no cuenta.
 */
const VIAJE_DE_CONTEXTO = /\b(de viaje|viajamos|viajo|viaja|nos vamos|me voy|se va|estaremos fuera|salimos)\b/;
const PAGO_DEL_VIAJE = /\b(pago|pague|abono|cuota|valor|saldo)( de| del| para el| para los| a los| al)? (viajes?|vuelos?|tiquetes?|pasajes?|hotel|hospedaje|transporte|excursion)\b/;
const viajeDeContexto = (t: string) => VIAJE_DE_CONTEXTO.test(t) && !PAGO_DEL_VIAJE.test(t);

/** El concepto (distinto de la mensualidad) que nombra un texto, o null. */
export function conceptoNombrado(texto: string | null | undefined): OtroConcepto | null {
    const t = normalizarFrase(texto);
    if (!t) return null;
    if (esInscripcionAlTorneo(t)) return 'torneo';
    const sinViaje = viajeDeContexto(t);
    for (const [c, re] of PATRONES) if (re.test(t) && !(c === 'viaje' && sinViaje)) return c;
    return null;
}

/**
 * TODOS los conceptos (distintos de la mensualidad) que nombra un texto, en el orden del catálogo. (H10,
 * 2026-11-27: «Sara Valentina mensualidad y camisetas» se leía solo como mensualidad.) Pura.
 */
export function conceptosNombrados(texto: string | null | undefined): OtroConcepto[] {
    const t = normalizarFrase(texto);
    if (!t) return [];
    const sinViaje = viajeDeContexto(t);
    const todos = PATRONES.filter(([c, re]) => re.test(t) && !(c === 'viaje' && sinViaje)).map(([c]) => c);
    // (I-2) La inscripción al torneo es UN concepto: torneo (y la palabra «inscripción» no cuenta dos veces).
    if (esInscripcionAlTorneo(t)) {
        const sinMatricula = todos.filter((c) => c !== 'inscripcion');
        return sinMatricula.includes('torneo') ? sinMatricula : ['torneo', ...sinMatricula];
    }
    return todos;
}

/** ¿El texto nombra la mensualidad? */
export function nombraMensualidad(texto: string | null | undefined): boolean {
    return MENSUALIDAD.test(normalizarFrase(texto));
}

/** De qué concepto es un cobro, por su texto. null = mensualidad u otro sin clasificar. */
export function conceptoDelCobro(concept: string | null | undefined): OtroConcepto | null {
    if (nombraMensualidad(concept)) return null;
    return conceptoNombrado(concept);
}

/** `payments.payment_category` → el concepto que la familia nombra. Las demás categorías no tienen palabra propia. */
const CONCEPTO_DE_CATEGORIA: Record<string, OtroConcepto | null> = {
    mensualidad: null,
    inscripcion: 'inscripcion',
    seguro: 'seguro',
    articulos: 'uniforme',
    torneo: 'torneo',
    clase_extra: 'clase_extra',
    viaje: 'viaje',
    vacacional: 'vacacional',
    clase_prueba: 'clase_prueba',
};

/**
 * De qué concepto es un cobro pendiente. La categoría manda cuando se conoce
 * (2026-10-10): «Inscripción — PLAN RM MENSUAL — …» dice «mensual» en el
 * nombre del plan, y por el texto se leía como mensualidad. Sin categoría (o
 * 'otro', o una nueva sin palabra propia), por el texto como siempre.
 */
export function conceptoDePago(p: Pick<PagoPendiente, 'concept'> & { categoria?: string | null }): OtroConcepto | null {
    const cat = p.categoria ?? null;
    if (cat && cat !== 'otro' && cat in CONCEPTO_DE_CATEGORIA) return CONCEPTO_DE_CATEGORIA[cat];
    return conceptoDelCobro(p.concept);
}

export interface SenalOtroConcepto {
    concepto: OtroConcepto;
    /** De dónde salió: el pie y la descripción del comprobante son fuertes; el chat, débil. */
    fuente: 'pie' | 'descripcion' | 'chat';
    /** El texto que lo nombró, recortado (va al motivo que ve la escuela). */
    evidencia: string;
    /**
     * (H10, 2026-11-27) El texto nombra VARIOS conceptos («mensualidad y camisetas»): todos, con la mensualidad
     * si la dijo. Nunca se toma solo el primero: va a la escuela, con la repartición si el monto la da.
     */
    mixto?: ('mensualidad' | OtroConcepto)[];
}

/**
 * El texto sin las frases negadas («no es la clínica», «no era de Juliana», «no estamos pagando el torneo»): se
 * parte por comas, puntos, «sino» y «pero», y se quitan las partes que empiezan con una negación. Pura.
 */
export function sinLoNegado(texto: string): string {
    return String(texto ?? '')
        .split(/[,.;:!?\n]+|\b(?:sino|pero)\b/i)
        .filter((parte) => !/^\s*(no|tampoco|ni)\b/i.test(normalizarFrase(parte)))
        .join(', ');
}

/** Los conceptos de un texto (sin lo negado) con la mensualidad delante si la nombra. Pura. */
function todosLosConceptos(crudo: string): ('mensualidad' | OtroConcepto)[] {
    const texto = sinLoNegado(crudo);
    const otros = conceptosNombrados(texto);
    return nombraMensualidad(texto) ? ['mensualidad', ...otros] : otros;
}

/**
 * ¿El comprobante es de otro concepto? Pura.
 *
 *  1. El pie de la foto y la descripción que escribió quien pagó (OCR) mandan:
 *     si nombran la mensualidad, es la mensualidad; si nombran otro concepto
 *     (y no la mensualidad), es ese.
 *  2. Si ninguno dice nada, cuenta lo que la familia escribió alrededor —sin
 *     las preguntas: «¿cuánto valen los uniformes?» junto al comprobante de la
 *     mensualidad no lo convierte en uniforme— y solo si ningún texto nombra
 *     la mensualidad.
 */
export function detectarOtroConcepto(e: {
    pie?: string | null;
    descripcion?: string | null;
    chat?: (string | null | undefined)[];
}): SenalOtroConcepto | null {
    const recorte = (s: string) => s.trim().replace(/\s+/g, ' ').slice(0, 80);

    for (const [fuente, texto] of [['pie', e.pie], ['descripcion', e.descripcion]] as const) {
        if (!texto || !texto.trim()) continue;
        const todos = todosLosConceptos(texto);
        if (todos.length > 1) {
            const primero = todos.find((c): c is OtroConcepto => c !== 'mensualidad') as OtroConcepto;
            return { concepto: primero, fuente, evidencia: recorte(texto), mixto: todos };
        }
        if (nombraMensualidad(texto)) return null;
        const c = conceptoNombrado(texto);
        if (c) return { concepto: c, fuente, evidencia: recorte(texto) };
    }

    const chat = (e.chat ?? []).filter((t): t is string => !!t && !!t.trim() && !t.includes('?'));
    // «Sara Valentina … mensualidad y camisetas» un minuto después de la foto (Monster 2026-11-18): mixto.
    for (const t of chat) {
        const todos = todosLosConceptos(t).filter((c) => !(c === 'seguro' && normalizarFrase(t) === 'seguro'));
        if (todos.length > 1) {
            const primero = todos.find((c): c is OtroConcepto => c !== 'mensualidad') as OtroConcepto;
            return { concepto: primero, fuente: 'chat', evidencia: recorte(t), mixto: todos };
        }
    }
    if (chat.some(nombraMensualidad)) return null;
    for (const t of chat) {
        const c = conceptoNombrado(t);
        // «Seguro» solo, en el chat, es «claro que sí»; en el pie de la foto sí cuenta.
        if (c === 'seguro' && normalizarFrase(t) === 'seguro') continue;
        if (c) return { concepto: c, fuente: 'chat', evidencia: recorte(t) };
    }
    return null;
}

export type DecisionOtroConcepto =
    /** No hay señal de otro concepto (o es débil y el monto cuadra con un cobro): flujo normal. */
    | { tipo: 'seguir' }
    /** Hay un cobro pendiente de ESE concepto por ese monto: se aplica a ese. */
    | { tipo: 'aplicar'; pago: PagoPendiente; senal: SenalOtroConcepto }
    /** No hay a qué aplicarlo: lo registra la escuela. */
    | { tipo: 'a_la_escuela'; senal: SenalOtroConcepto; reparto?: PagoPendiente[] }
    /**
     * (Decisión 2026-11-27, «organizar») La familia nombró los conceptos («mensualidad y camisetas») y el monto es la
     * suma de UNA combinación de cobros abiertos de esos conceptos, cada mensualidad con su mes dicho o la única
     * abierta de su deportista: se reparte el comprobante en esos cobros (cada uno en revisión, mismo archivo).
     */
    | { tipo: 'repartir'; senal: SenalOtroConcepto; pagos: PagoPendiente[] };

/**
 * Qué hacer con un comprobante según el concepto que nombra. Pura.
 *
 * Una señal SOLO del chat (no del pie ni del comprobante) cede ante un monto
 * que coincide exacto con un cobro pendiente: en una ráfaga de dos fotos
 * («la mensualidad» y «lo de los uniformes») el texto puede ser de la otra
 * foto, y el monto exacto es mejor prueba que la cercanía de un mensaje.
 */
export function decidirOtroConcepto(
    senal: SenalOtroConcepto | null,
    pendientes: PagoPendiente[],
    monto: number | null,
): DecisionOtroConcepto {
    if (!senal) return { tipo: 'seguir' };
    // (H10) Varios conceptos: nunca se aplica solo. Si el monto es la suma de UNA combinación de cobros de esos
    // conceptos, esa repartición va como propuesta a la escuela.
    if (senal.mixto && senal.mixto.length > 1) {
        if (monto !== null) {
            const m = resolverPago(pendientes, monto);
            const delMixto = (p: PagoPendiente) => senal.mixto!.includes(conceptoDePago(p) ?? 'mensualidad');
            if (m.tipo === 'combinacion' && m.pagos.every(delMixto)) {
                const cubreTodos = senal.mixto.every((c) => m.pagos.some((p) => (conceptoDePago(p) ?? 'mensualidad') === c));
                const mesesDichos = mesesDelTexto(senal.evidencia, pendientes);
                const mensualidadClara = (p: PagoPendiente) => {
                    if (conceptoDePago(p) !== null) return true;
                    const mes = mesDePago(p);
                    if (mes !== null && mesesDichos.includes(mes)) return true;
                    // Al día: es la ÚNICA mensualidad abierta de ese deportista.
                    const quien = p.child_id ?? p.persona ?? p.atleta ?? '';
                    return !!quien && pendientes.filter((x) => conceptoDePago(x) === null && (x.child_id ?? x.persona ?? x.atleta ?? '') === quien).length === 1;
                };
                if (cubreTodos && m.pagos.every(mensualidadClara)) return { tipo: 'repartir', senal, pagos: m.pagos };
                return { tipo: 'a_la_escuela', senal, reparto: m.pagos };
            }
        }
        return { tipo: 'a_la_escuela', senal };
    }
    const delConcepto = pendientes.filter((p) => conceptoDePago(p) === senal.concepto);
    if (monto !== null) {
        const exactos = delConcepto.filter((p) => p.amount === monto);
        if (exactos.length === 1) return { tipo: 'aplicar', pago: exactos[0], senal };
        // Una transferencia por varios cobros que INCLUYE el nombrado (pie
        // «inscripción» y $515.000 = mensualidad + inscripción + seguro): no es
        // «otro concepto» sin cobro, es el pago de varios. Sigue el flujo normal,
        // que con una única combinación lo pasa a la escuela para repartirlo.
        if (delConcepto.length) {
            const m = resolverPago(pendientes, monto);
            if (m.tipo === 'combinacion' && m.pagos.some((p) => conceptoDePago(p) === senal.concepto)) {
                return { tipo: 'seguir' };
            }
        }
    }
    if (senal.fuente === 'chat' && monto !== null) {
        const cualquiera = pendientes.filter((p) => p.amount === monto);
        if (cualquiera.length > 0 && delConcepto.length === 0) return { tipo: 'seguir' };
        // (Sombra #329) Una mención débil del chat tampoco gana a una SUMA exacta de cobros abiertos (dos meses del mismo
        // deportista): sigue el flujo normal, que con varios meses va a la escuela con la propuesta de reparto.
        if (delConcepto.length === 0 && resolverPago(pendientes, monto).tipo === 'combinacion') return { tipo: 'seguir' };
    }
    return { tipo: 'a_la_escuela', senal };
}

/**
 * El nombre de la señal: la clínica es `clase_extra`, pero a la familia que
 * escribió «clínica» no se le dice «clase de perfeccionamiento». Pura.
 */
export function nombreDeSenal(s: Pick<SenalOtroConcepto, 'concepto' | 'evidencia'>): string {
    if (s.concepto === 'clase_extra' && /\bclinicas?\b/.test(normalizarFrase(s.evidencia))) return 'clínica';
    return NOMBRE_OTRO_CONCEPTO[s.concepto];
}

/** Motivo que queda en `error_message` (la pantalla «Comprobantes sin resolver» lo muestra). */
export function motivoOtroConcepto(s: SenalOtroConcepto, reparto?: PagoPendiente[]): string {
    if (s.mixto && s.mixto.length > 1) {
        const nombres = s.mixto.map((c) => (c === 'mensualidad' ? 'mensualidad' : c === s.concepto ? nombreDeSenal(s) : NOMBRE_OTRO_CONCEPTO[c]));
        const prop = reparto?.length
            ? ` | Propuesta → repartir entre ${reparto.map((p) => `${p.concept ?? 'cobro'} (${p.amount})`).join(' + ')}`
            : ' | Propuesta → revisar los cobros de esos conceptos (no se aplicó a ninguno)';
        return `otro_concepto: varios conceptos: ${nombres.join(' + ')} (${s.fuente}: «${s.evidencia}»)${prop}`.slice(0, 500);
    }
    return `otro_concepto: ${nombreDeSenal(s)} (${s.fuente}: «${s.evidencia}»)`.slice(0, 500);
}

/** Lo que se le dice a la familia: honesto, sin prometer aplicarlo a nada. */
export function mensajeOtroConcepto(s: SenalOtroConcepto, monto: number | null = null): string {
    if (s.mixto && s.mixto.length > 1) {
        const nombres = s.mixto.map((c) => (c === 'mensualidad' ? 'mensualidad' : c === s.concepto ? nombreDeSenal(s) : NOMBRE_OTRO_CONCEPTO[c]));
        return `Recibí tu comprobante de *${nombres.join(' y ')}* 📄 Se lo paso a la escuela para que lo reparta y te confirme por aquí.`;
    }
    // (Sombra, 2026-11-27) Sin «apliqué» (ni en negativo): solo «recibido» y que la escuela lo registra.
    const valor = monto !== null && monto > 0 ? ` de *$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(monto)}*` : '';
    return `Recibí tu comprobante${valor} por *${nombreDeSenal(s)}* 📄 ` +
        'Se lo paso a la escuela para que lo registre y te confirme por aquí.';
}

/**
 * (Sombra #228, 2026-11-27) Minutos ANTES de la foto en los que lo escrito cuenta («comprobante de pago
 * correspondiente al mes de noviembre» se escribió 20 min antes de mandarlo). Eran 15.
 */
export const MINUTOS_TEXTO_ANTES_DE_LA_FOTO = 30;

/**
 * Lo que la familia escribió alrededor de la foto (entrantes de −15 a +5 min,
 * la misma ventana que la pista del cobro del worker). Sin el pie: ese va
 * aparte porque pesa más. Si falla, lista vacía.
 */
export async function textosAlrededor(fila: {
    integration_id: string; wa_phone_number: string; created_at?: string | null;
}): Promise<string[]> {
    try {
        const { supabase } = await import('../config/supabase');
        const { data: conv } = await supabase.from('whatsapp_conversations')
            .select('id').eq('integration_id', fila.integration_id).eq('contact_wa_id', fila.wa_phone_number)
            .maybeSingle();
        const convId = (conv as any)?.id;
        if (!convId) return [];
        const base = fila.created_at ? new Date(fila.created_at).getTime() : Date.now();
        const { data } = await supabase.from('whatsapp_messages')
            .select('text_body, created_at')
            .eq('conversation_id', convId)
            .eq('direction', 'inbound')
            .gte('created_at', new Date(base - MINUTOS_TEXTO_ANTES_DE_LA_FOTO * 60_000).toISOString())
            .lte('created_at', new Date(base + 5 * 60_000).toISOString())
            .limit(30);
        return ((Array.isArray(data) ? data : []) as any[])
            .map((m) => m?.text_body).filter((t): t is string => typeof t === 'string' && !!t.trim());
    } catch {
        return [];
    }
}
