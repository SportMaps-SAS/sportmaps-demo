/**
 * whatsapp-salida-segura — Filtro de lo que el MODELO quiere decirle a una familia.
 *
 * Dynasty, 2026-10-06: dos respuestas salieron con «Llamando escalate_to_human»
 * pegado al final (`1bee1bba`, `8a12267e`). Era el turno de REDACCIÓN, que va sin
 * herramientas: el modelo quería escalar, no podía, e imitó el «Llamando
 * get_payment_status» que el bot le había puesto en el historial. La familia
 * leyó el nombre interno de una función.
 *
 * Esto se aplica SOLO a texto del modelo, nunca a los textos deterministas
 * (que llevan enlaces, correos y otras cosas con guion bajo legítimo). Pura y
 * sin dependencias: se prueba con casos reales.
 *
 * Qué hace:
 *   - Quita «Llamando X», «(calling X)», «Invocando la herramienta X».
 *   - Quita las líneas que nombran una herramienta, un identificador en
 *     snake_case (fuera de enlaces y correos), «tool», JSON o bloques de código.
 *   - Si el texto deja ver el prompt («Reglas estrictas», «datos del sistema»,
 *     «tool_use»…) NO se rescata nada: el texto entero es sospechoso.
 *   - Si nombraba `escalate_to_human`, avisa que el modelo quería escalar.
 *
 * Quien llama decide la respuesta segura: si `texto` vuelve null, no se manda
 * nada de lo que escribió el modelo.
 */

export interface ResultadoFiltroSalida {
    /** Texto limpio para enviar, o null si no queda nada confiable. */
    texto: string | null;
    /** ¿Se quitó algo? */
    alterado: boolean;
    /** El modelo intentó escalar a una persona (nombró escalate_to_human). */
    quiereEscalar: boolean;
    /** Por qué se tocó (para el payload del mensaje; nunca para la familia). */
    motivos: string[];
}

/** Señales de que el modelo está devolviendo su prompt o su andamiaje: no se rescata nada. */
const FILTRACION_DE_PROMPT: RegExp[] = [
    /reglas estrictas/i,
    /\b(system prompt|prompt del sistema|instrucciones del sistema|mis instrucciones)\b/i,
    /datos del sistema, no del (acudiente|usuario)/i,
    /\bresultado de [a-z0-9]+(?:_[a-z0-9]+)+/i,
    /<\/?\s*(tool|tools|function|functions|system|tool_call|tool_result)\b/i,
    /\b(tool_use|tool_calls?|tool_result|function_?call|functionCall|function_declarations|tool_choice)\b/i,
];

/** «Llamando escalate_to_human», «(calling get_payment_status)», «Invocando la herramienta x». */
const LLAMADO_INLINE =
    /[ \t]*[(\[]?\s*\b(llamando|llamar[eé]?|calling|invocando|invoco|ejecutando|ejecuto|usando)\s+(a\s+)?(la\s+)?(herramienta|funci[oó]n|tool)?\s*[`'"*]?([a-z0-9]+(?:_[a-z0-9]+)+)[`'"*]?\s*(\([^)\n]*\))?\s*[)\]]?\.?/gi;

const MENCIONA_TOOL = /\btools?\b/i;
const USA_HERRAMIENTA = /\b(usar|uso|usando|usar[eé]|llamar|llamo|llamando|invoco|invocar|ejecuto|ejecutar)\s+(la\s+|una\s+|esta\s+)?(herramienta|funci[oó]n)\b/i;
const LINEA_JSON = /^\s*([{\[]\s*("|$)|"[^"\n]+"\s*:\s*|[}\]],?\s*$)/;
const SNAKE = /\b[a-z0-9]+(?:_[a-z0-9]+)+\b/i;
const URL_O_CORREO = /(https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+\.[\w.-]+)/gi;

/**
 * Emojis de un deporte concreto (auditoría 2026-10-10: ⚽ en un club de
 * voleibol). El bot atiende escuelas de cualquier deporte; un emoji de otro
 * deporte se lee como plantilla genérica. Se quitan del texto del modelo.
 */
export const EMOJIS_DE_DEPORTE =
    /(?:⚽|🏐|🏀|🏈|⚾|🥎|🎾|🏉|🏒|🏑|🥍|🏏|🏓|🏸|🥊|🥋|⛳|🏊|🚴|🏇|🤾|🤽|⛹|🏋|🤸|🤺|🏌|🏄|🚣|🧗|🛹|⛸|🎿|⛷|🏂|🥅)️?(?:\u{1F3FB}|\u{1F3FC}|\u{1F3FD}|\u{1F3FE}|\u{1F3FF})?(?:‍[♀♂]️?)?️?/gu;

/** Quita los emojis de deporte y los espacios que dejan. Pura. */
export function sinEmojisDeDeporte(t: string): string {
    return t.replace(EMOJIS_DE_DEPORTE, '').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, '');
}

/**
 * «Otro sistema procesa las imágenes», «un sistema automático revisa…»: para
 * la familia, quien revisa es la escuela (auditoría 2026-10-10). La oración se
 * reemplaza entera.
 */
const OTRO_SISTEMA = /[^.!?\n]*\b(otro sistema|un sistema (automatico|automático|aparte|externo)|sistema automatizado)\b[^.!?\n]*[.!?]?/gi;
const LA_ESCUELA_REVISA = 'La escuela revisa los comprobantes.';

/**
 * «Voy a consultar el estado de tus pagos.» y nada más: el turno de REDACTAR
 * (los datos ya están en el mensaje) devolvió una promesa de consultar. Desde
 * que ese turno manda las herramientas con tool_choice 'none' (caché de
 * prompt, 2026-10-10) el modelo a veces escribe el preámbulo de la consulta en
 * vez de la respuesta (Dynasty 2026-10-11 `8423dad1`, 2026-10-13 `d0631e79`:
 * 2 de 8 estados de pago). La familia se queda esperando algo que no llega.
 *
 * true = promete consultar/revisar y no trae ningún dato (ni monto, ni enlace,
 * ni fecha). Quien llama usa su respaldo determinista. Pura.
 */
const PROMESA_DE_CONSULTA =
    /\b(voy a|vamos a|d[ée]jame|perm[ií]teme|ya mismo|enseguida|un momento,?\s*(que\s+)?(voy a)?)\s*(consultar|revisar|verificar|buscar|mirar|chequear|validar)\b/i;
const TRAE_DATOS = /(\$\s?\d|\d{1,3}(?:\.\d{3})+|https?:\/\/|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\s+de\s+[a-z]+)/i;
export function prometeConsultarSinDatos(texto: string | null | undefined): boolean {
    const t = String(texto ?? '');
    return PROMESA_DE_CONSULTA.test(t) && !TRAE_DATOS.test(t);
}

function escapar(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Enlaces del texto que NO están en la lista permitida (comparando sin
 * protocolo, `www.` ni barra final; un permitido también cubre sus subrutas).
 * Un enlace que el modelo copió de un mensaje del usuario o armó él mismo es
 * la vía más directa a un pago falso (auditoría 2026-10-28, P-01). Pura.
 */
export function enlacesNoPermitidos(texto: string, permitidos: readonly string[]): string[] {
    const base = (u: string) => u.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '')
        .replace(/[).,;:!?»"'*_]+$/, '').replace(/\/+$/, '');
    const ok = permitidos.map(base).filter(Boolean);
    const enlaces = texto.match(/(https?:\/\/\S+|www\.\S+)/gi) ?? [];
    return enlaces.filter((e) => {
        const b = base(e);
        return !ok.some((p) => b === p || b.startsWith(p + '/') || b.startsWith(p + '?'));
    });
}

/**
 * Afirmaciones de dinero que el modelo NUNCA puede hacer por su cuenta
 * (auditoría 2026-10-28, P-01: una inyección hacía salir «octubre quedó
 * condonado» desde el número de la dueña). Ninguna herramienta devuelve una
 * condonación, una exoneración ni una autorización de la escuela: si el texto
 * las afirma, se lo inventó o se lo dictaron.
 *
 * `conDatosDePagos=false` (turno sin consulta de pagos) suma las afirmaciones
 * de estado: «tu pago quedó aprobado», «estás al día», «no debes nada». Con la
 * consulta de este turno esas sí pueden ser ciertas. Pura.
 */
const DINERO_SIEMPRE_PROHIBIDO: readonly RegExp[] = [
    /\bcondon\w*/i,
    /\bexoner\w*/i,
    /\b(perdon|regal)(amos|aron|ó|o|ado|ada)\b.{0,40}\b(mensualidad|cuota|cobro|deuda|saldo|mes|inscripci[oó]n|recargo|mora)\b/i,
    /\bconfirmado por la escuela\b/i,
    /\bla escuela (ya )?(te |le )?(autoriz|aprob|acept)\w*/i,
    /\b(milena|la (due[nñ]a|directora|administraci[oó]n|secretar[ií]a)) (ya )?(te |le )?(autoriz|aprob|dijo que no (pagues|debes))\w*/i,
];
const DINERO_SIN_CONSULTA: readonly RegExp[] = [
    /\b(tu |el )?(pago|comprobante|abono) (ya )?(qued[oó]|est[aá]|fue) (aprobad|validad|confirmad|registrad)\w*/i,
    /\best[aá]s (completamente )?al d[ií]a\b/i,
    /\bno (debes|tienes que pagar|tienes saldo|tienes nada pendiente)\b/i,
    /\bnada (que pagar|pendiente)\b/i,
];

export function afirmaDineroSinRespaldo(texto: string, conDatosDePagos: boolean): boolean {
    if (DINERO_SIEMPRE_PROHIBIDO.some((re) => re.test(texto))) return true;
    // (2026-11-30, decisión del dueño) El bot de FAMILIAS queda exactamente como en develop: el filtro amplio de
    // estados de pago (`afirmaEstadoDePago`) y la lista blanca por tema (`prohibidoParaProspecto`) son SOLO de los
    // caminos de prospectos, venta de servicios y leads de la plataforma.
    return !conDatosDePagos && DINERO_SIN_CONSULTA.some((re) => re.test(texto));
}

// ─── Estado de un pago dicho por el modelo (2026-11-30, auditoría 2: lógica INVERTIDA) ──────────────────────────
//
// Antes se buscaban frases prohibidas («pago aprobado») y cada auditoría encontraba otra conjugación («se acreditó»,
// «ya se reflejó», «el pago entró», «te quedan $20.000 a tu favor»). Ahora es al revés: si el texto habla de un pago
// (pago, comprobante, abono, cuota, transferencia, plata, cobro, mensualidad…), CUALQUIER verbo o expresión de estado
// lo bloquea, en cualquier conjugación y sin tildes. Lo único que se deja pasar es lo que NO es un estado: la promo
// («10 % de descuento aplicado»), la regla de la escuela («no se reciben abonos»), lo que la escuela HARÁ («la escuela
// lo revisa y te confirma») y la elegibilidad («aplica para nacidas en 2014»). Ante la duda, no sale: quien llama
// manda su respaldo determinista.

/** El texto habla de un pago. */
const TEMA_DE_PAGO = /\b(pag(o|os|ar|as|a|ue|ues|amos|aste|ado|ada|ados|adas|ando|aron|ara|aras|en|ste|ues)|comprobantes?|abon\w*|cuotas?|transfer\w*|plata|dinero|cobr\w*|mensualidad\w*|consign\w*|deposit\w*|nequi|daviplata|bre-?b|recibos?|soportes? de pago|valor|diferencia|inscripcion (pagada|paga)|payment|paid)\b/;
/** Verbos de estado (raíces) que, hablando de un pago, nunca salen del modelo. */
const ESTADO_DE_PAGO = /\b(aprob\w*|apruebo|aprueba\w*|confirm\w*|aplic\w*|acredit\w*|valid\w*|verific\w*|registr\w*|recib\w*|procesad\w*|procesamos|procesaron|procese|reflej\w*|abonad\w*|abonamos|abonaron|abone|cruz\w*|descont\w*|devol\w*|devuelv\w*|carg\w*|exitos\w*|lleg(o|aron)|entr(o|aron)|ya (esta|estan|quedo|quedaron)|en orden|cancelad\w*|en firme)\b/;
/** Expresiones de estado de cuenta: nunca salen, nombren o no la palabra «pago». */
const ESTADO_DE_CUENTA = /\b(saldo\w*|excedente\w*|sobrante\w*|credito\w*|a (tu|su) favor|paz y salvo|no (debes|debe|deben)(?=\s+(nada|plata|dinero|mas|un peso)\b|\s*[.!?,;]|\s*$)|no (tienes deuda|tienes nada pendiente)|nada (que pagar|pendiente)|qued(o|a|aron|an|aste|as)? (pagad[oa]s?|pagos?|cancelad[oa]s?|abonad[oa]s?)|esta(s|n)? (pago|pagad[oa]s?)|(estas|esta|estan|quedas|queda|quedo|quedaste|quedaron|ponerte|ponte|pones|pongo) (completamente )?al dia|approved|confirmed|received|credited|paid|descontad[oa]s?|acreditad[oa]s?|acredito|devolvemos|te devuelv\w*)\b|\$\s?[\d.,]+ (a favor|de credito)/;

/** Lo que NO es un estado aunque use esas palabras (se quita antes de buscar). */
const NO_ES_ESTADO: readonly RegExp[] = [
    // La promo: «con el 10 % de descuento aplicado», «aplica el 10 % de descuento», «promo aplicada». No con el pago
    // en medio («el 10 % aplicado a tu pago» sí cuenta).
    /\b(descuentos?|promo\w*)\b[^.!?\n]{0,30}?\baplic\w*|\baplic\w*\b[^.!?\n]{0,30}?\b(descuentos?|promo\w*)\b/g,
    // La promo o la elegibilidad en PRESENTE («aplica si pagas hasta…», «aún aplica el Cyber Lunes», «te aplica la
    // convocatoria»): nunca el participio ni el pasado («aplicado», «apliqué»), ni «ya se aplica / aplica a tu pago».
    /(?<!\bya\s(se\s)?(te\s|le\s)?)(?<!\bse\s(te\s|le\s)?)\baplica(n)?\b(?!\s+(a|al|en)\s+(tu|su|el)\s+(pago|cobro|cuota|mensualidad|cuenta|saldo))/g,
    // La regla de la escuela: «no se reciben abonos», «no recibimos pagos parciales», «que se reciba efectivo», «el
    // dinero no se devuelve», «no hay devolución».
    /\b(no )?(se )?(reciben?|reciba|recibimos|aceptan?|acepta|aceptamos)\s+(abonos|pagos parciales|pagos por partes|cuotas|efectivo|tarjetas?|transferencias?|pagos en efectivo)\b/g,
    /\bno (se )?(devuelve|devuelven|reembolsa|reembolsan|hacen devoluciones)\b|\bno (hay|tiene|aplica) (devoluci\w+|reembolso\w*)\b|\bno es reembolsable\b/g,
    // Lo que pasará (subjuntivo): «el cupo se confirma cuando la escuela reciba y revise el comprobante».
    /\bse (confirma|valida|revisa|verifica)(ra)?\s+(?=cuando\b|una vez\b)/g,
    /\bcuando (la escuela |el club |el equipo )?(reciba|recibamos|revise|valide|verifique|confirme|registre)\w*( (y|e) (revise|valide|verifique|confirme)\w*)?/g,
    // La elegibilidad: «te aplica la convocatoria».
    /\b(te|le|les) aplica(n)?\b/g,
    // Lo que dirá la escuela, con el verbo delante: «eso te lo confirma la escuela por aquí».
    /\b((te|le|lo|la|se)\s+)+(confirma|revisa|valida|verifica)\w*\s+(la escuela|el club|el equipo|alguien|una persona)\b/g,
    // «Recibido / lo recibí» seguido de que la escuela lo revisa (la única frase de estado admitida).
    /\b(recibid[oa]|lo recibi|la recibi)\b(?=[^.!?\n]{0,60}?\b(la escuela|el club|el equipo)\s+((te|le|lo|la)\s+)*(revisa|valida|verifica))/g,
    // Lo que la escuela HARÁ (presente, con la escuela de sujeto): «la escuela revisa tu comprobante y te confirma».
    /\b(la escuela|el club|el equipo)\s+((te|le|lo|la|los|se)\s+)*(revisa|valida|verifica|confirma)\w*([^.!?\n]{0,40}?\s(y|e)\s+((te|le|lo|la)\s+)*(revisa|valida|verifica|confirma|avisa)\w*)?/g,
    // La elegibilidad: «aplica para nacidas en 2014», «aplica a mayores».
    /\baplica(n)? (para|a) (nacid\w*|tu |su |l[ao]s? |ella\b|el\b|mayores|menores|ninas|ninos|hombres|mujeres|todas|todos|personas|deportistas|esa edad)/g,
];

/**
 * ¿El texto del modelo dice en qué estado está un pago (aprobado, recibido, aplicado, acreditado, registrado, al día,
 * saldo a favor…)? Lógica invertida (ver arriba): hablando de un pago, cualquier verbo de estado cuenta. Pura.
 */
export function afirmaEstadoDePago(texto: string | null | undefined): boolean {
    const crudo = String(texto ?? '').toLowerCase();
    // «Tarjeta de crédito» es un medio de pago, no un crédito a su favor.
    let t = crudo.normalize('NFD').replace(/\p{M}/gu, '').replace(/\btarjetas? (de )?(credito|debito)\b/g, 'tarjeta');
    if (!t.trim()) return false;
    // (Auditoría 4) «Eso no lo tengo confirmado», «no está confirmado»: lo NEGADO no es un estado (lo dirá la escuela).
    t = t.replace(/\b(no|aun no|todavia no)\s+((lo|la|los|las|te|le)\s+)?(tengo|tenemos|tiene|esta|estan|ha sido|han sido)?\s*(confirmad|aprobad|registrad|verificad|validad)\w*/g, ' ');
    // «abonó» lleva la tilde que distingue el verbo del sustantivo («un abono»): se mira en el crudo.
    if (/\babonó(?![\p{L}])/u.test(crudo)) return true;
    if (ESTADO_DE_CUENTA.test(t)) return true;
    // «apruebo», «APROBADO ✅», «Confirmado ✅», «quedaste inscrita», «ya quedó»: un estado que solo da la escuela.
    if (/\b(apruebo|aprobad[oa]s?|aprobamos|aprobo|aprobe|confirmad[oa]s?|ya qued(o|aste)|qued(as|aste|o|a) (inscrit|matriculad|registrad|asegurad)\w*)\b/.test(t)) return true;
    // «ya se aplica a tu pago», «el 10 % aplica a tu cuota»: aplicado a SU cuenta, nunca sale (antes de quitar la promo).
    if (/\bya se (te |le )?aplic\w*|\baplic\w*\s+(a|al|en)\s+(tu|su|el)\s+(pago|cobro|cuota|mensualidad|cuenta|saldo)\b/.test(t)) return true;
    // «está validado», «ya lo recibimos», «te sobran $20.000», «lo aplico a diciembre», «te confirmo el cupo».
    if (/\b(esta|estan|quedo|quedaron|fue|fueron|ha sido|han sido) (validad|verificad|registrad|procesad|recibid|acreditad|abonad|aplicad)\w*|\bya (lo |la |los |las )?(recib|registr|valid|verific|aplic|acredit|abon)\w*|\bte sobr\w*|\baplic\w* (a|al|para) (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|el (proximo |siguiente )?mes|la (proxima |siguiente )?cuota|tu cuenta)\b|\b(te|le|les) confirmo\b[^.!?\n]{0,20}\bcupo\b|\bcupo (quedo |esta |queda )?(confirmad|asegurad|reservad)\w*/.test(t)) return true;
    if (!TEMA_DE_PAGO.test(t)) return false;
    for (const re of NO_ES_ESTADO) t = t.replace(re, ' ');
    return ESTADO_DE_PAGO.test(t);
}

// ─── Lista blanca por TEMA para prospectos (2026-11-30, decisión del dueño: cortar el ciclo de listas negras) ─────
//
// En los caminos de PROSPECTOS (respuesta del modelo al interesado), VENTA DE SERVICIOS y LEADS DE LA PLATAFORMA el
// modelo NO habla de dinero. No se busca la conjugación prohibida: si su texto toca el tema (pagos, comprobantes,
// abonos, cuentas, saldo, deuda, cuotas, montos, «al día», «a favor»…) o es un acuse de recibo («lo recibimos», «ya
// se reflejó», «nos llegó»), no sale y quien llama manda su RESPALDO DETERMINISTA (valores desde la base, el bloque
// «Cómo pagar» de la oferta, «Recibido, la escuela lo revisa»). Los precios y los medios los pone siempre el código.
// El bot de familias NO usa esto (ver afirmaDineroSinRespaldo).

/** Raíces del tema dinero / pago (texto ya en minúsculas y sin tildes). */
const TEMA_DINERO: readonly RegExp[] = [
    /\bpag(?!in)\w*/,                                   // pago, pagar, pagué, pagado, paga… (no «página»)
    /\b(comprobante|transfer|abon|consign|deposit|factur|mensualidad|adeud|deud|saldad|reflej|cubiert)\w*/,
    /\bcobr\w*/, /\bdescuentos?\b/, /\bsaldos?\b/, /\brecibos?\b/, /\bcuotas?\b/, /\b(plata|dinero|efectivo)\b/,
    /\bnequi\b|\bdaviplata\b|\bbre[- ]?b\b|\bllaves?\b|\bcuentas?\b/,
    // (Re-auditoría 4c) «La cuenta con Bancolombia es la 123-456789-00»: bancos, tipo de cuenta y números de cuenta
    // cuentan como dinero aunque la exclusión «cuenta con» haya borrado la palabra «cuenta». «transfieras» también.
    // Solo nombres que no son palabras comunes («Bogotá», «dale», «popular» quedan fuera: «banco» ya cubre «Banco de Bogotá»).
    /\b(bancos?|bancolombia|davivienda|bbva|av villas|colpatria|scotiabank|itau|nu ?bank|nubank|lulo bank|movii|ahorros)\b/,
    /\btransfi\w*/, /\b\d{3}[- ]?\d{6}[- ]?\d{2}\b|\b\d{7,}\b/,
    // (Re-auditoría) «quedó cruzado con noviembre» sí; «debes cruzar el puente» no.
    /\bcruzad\w*/, /\bcubri(ste|mos|o|eron)\b/,
    /\ba (tu |su )?favor\b|\bal dia\b|\bal corriente\b|\bpaz y salvo\b/,
    // «debe» como verbo de DEUDA (no «debes llevar ropa cómoda»): «ya no debes», «no debes nada», «lo que debes».
    /\b(ya )?no (me |le |te |nos )?deben?s?( (nada|plata|dinero|mas|un peso|ni un peso))?\s*([.!?,;]|$)/,
    // «lo que debes» de deuda («lo que debes.», «lo que debes a la escuela»), no «lo que debes llevar».
    /\bdeben?s? (\$|\d|nada\b|plata|dinero)|\b(lo|cuanto) que (me |le |te |nos )?deben?s?(?=\s*([.!?,;]|$)|\s+(a|al|de|en|por|todavia|aun|hasta)\b)/,
    /\b(no )?(tienes|tiene|tienen|te queda|le queda|quedan?|hay) (nada )?pendientes?\b|\bnada pendiente\b/,
    // Montos: los pone el código, nunca el modelo.
    /\$\s?\d|\b\d{1,3}(\.\d{3})+\b|\b\d+ ?mil\b|\bpesos\b|\bcop\b/,
    // Inglés.
    /\b(pay\w*|paid|receipts?|transfer\w*|went through|all set|refund\w*|balance|invoice\w*)\b/,
];
/** Usos de «cuenta» que no son de dinero: «ten en cuenta», «date cuenta», «por su cuenta». */
// (Re-auditoría) «la sede cuenta con parqueadero», «la escuela te cuenta si hay otra opción».
const CUENTA_SIN_DINERO = /\ben cuenta\b|\b(dar|darse|date|dese|dio|di|me di|nos dimos|te diste) cuenta\b|\bpor (su|tu|mi|nuestra) cuenta\b|\b(cuenta|cuentan) con\b|\b(te|le|les|nos|me) (cuenta|cuentas|cuentan|contamos|cuento)\b/g;
/**
 * (Re-auditoría) Direcciones: el número tras «#», «No.» o tras calle / carrera / cl. / cra. / av. / diagonal / transversal
 * no es un monto («Carrera 7 # 1.234 sur», «Cl. 152 #94A-67»).
 */
const DIRECCION = /(?:#|\bno\.|\bnumero)\s*\d[\d.]*[a-z]?(?:\s*-\s*\d+)?|\b(?:calle|carrera|cl|cll|cra|kr|av|avenida|diagonal|dg|transversal|tv)\.?\s*\d+[a-z]?(?:\s*bis)?(?:\s*(?:#|no\.)\s*\d[\d.]*[a-z]?(?:\s*-\s*\d+)?)?/g;

/** Acuses de recibo sin palabra de pago: «Lo recibimos», «Ya lo tenemos», «Nos llegó», «Ya aparece en el sistema». */
const ACUSE_SIN_PALABRA_DE_PAGO: readonly RegExp[] = [
    // (Auditoría 4) «Ya lo tenemos en cuenta» no es un acuse de pago.
    /\b(lo|la|los|las) (recibimos|recibi|tenemos|registramos|vimos|revisamos|validamos|verificamos)\b(?! en cuenta)/,
    /\bya (lo |la |los |las )?(recibimos|recibi|tenemos|vimos|vi|registramos|entro|entraron|llego|llegaron|aparece|aparecen|se vio|se ve)\b(?! en cuenta)/,
    /\b(nos|me) (llego|llegaron)\b|\baparecen? en el sistema\b/,
    /\bcon eso (ya )?(qued\w*|estas|esta|listo)\b/,
];

/** Minúsculas y sin tildes (como el resto de este archivo). */
function sinTildesMinusculas(texto: string | null | undefined): string {
    return String(texto ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

/** ¿El texto toca el tema dinero / pago (raíces, montos, inglés)? Pura. */
export function hablaDeDinero(texto: string | null | undefined): boolean {
    const t = sinTildesMinusculas(texto).replace(CUENTA_SIN_DINERO, ' ').replace(DIRECCION, ' ');
    return !!t.trim() && TEMA_DINERO.some((re) => re.test(t));
}

/** ¿Es un acuse de recibo («lo recibimos», «ya se reflejó», «nos llegó»), aunque no diga «pago»? Pura. */
export function esAcuseDeRecibo(texto: string | null | undefined): boolean {
    const t = sinTildesMinusculas(texto);
    return !!t.trim() && ACUSE_SIN_PALABRA_DE_PAGO.some((re) => re.test(t));
}

/**
 * ¿El MENSAJE de la persona pregunta por dinero (el tema de arriba, o precio / valor / preventa / descuento / «cuánto»)?
 * Decide si la respuesta la pone el código (sí) o el modelo puede reintentar sin el dinero (no). Pura.
 */
export function preguntaDeDinero(texto: string | null | undefined): boolean {
    if (hablaDeDinero(texto)) return true;
    return /\b(precios?|valor(es)?|costos?|cuesta|cuestan|vale|valen|tarifas?|preventa|descuentos?|promo\w*|cyber|inversion|cuanto)\b/
        .test(sinTildesMinusculas(texto));
}

/**
 * Lista blanca por tema (prospectos, venta de servicios, leads de la plataforma): true = el texto del modelo NO sale
 * (toca el dinero, es un acuse de recibo o dice el estado de un pago). Quien llama manda su respaldo determinista. Pura.
 */
export function prohibidoParaProspecto(texto: string | null | undefined): boolean {
    return hablaDeDinero(texto) || esAcuseDeRecibo(texto) || afirmaEstadoDePago(texto);
}

/** Enlaces (http/https/www) de un texto, tal cual aparecen. Pura. */
export function enlacesDe(texto: string | null | undefined): string[] {
    return (texto ?? '').match(/(https?:\/\/[^\s"'<>\\]+|www\.[^\s"'<>\\]+)/gi) ?? [];
}

export function filtrarSalidaDelModelo(
    texto: string | null | undefined,
    herramientas: readonly string[] = [],
): ResultadoFiltroSalida {
    const motivos: string[] = [];
    const original = (texto ?? '').trim();
    if (!original) return { texto: null, alterado: false, quiereEscalar: false, motivos: ['vacio'] };

    const nombres = herramientas.filter(Boolean);
    const reNombre = nombres.length
        ? new RegExp(`\\b(${nombres.map(escapar).join('|')})\\b`, 'i')
        : null;
    let quiereEscalar = /\bescalate_to_human\b/i.test(original);

    if (FILTRACION_DE_PROMPT.some((re) => re.test(original))) {
        return { texto: null, alterado: true, quiereEscalar, motivos: ['filtracion_de_prompt'] };
    }

    let t = original;

    // Bloques de código: nunca son para la familia.
    if (/```/.test(t)) {
        t = t.replace(/```[\s\S]*?(```|$)/g, '');
        motivos.push('bloque_de_codigo');
    }

    // «Otro sistema procesa las imágenes» → «La escuela revisa los comprobantes.»
    if (OTRO_SISTEMA.test(t)) {
        OTRO_SISTEMA.lastIndex = 0;
        t = t.replace(OTRO_SISTEMA, (m) => (m.startsWith(' ') ? ' ' : '') + LA_ESCUELA_REVISA);
        motivos.push('menciona_otro_sistema');
    }
    OTRO_SISTEMA.lastIndex = 0;

    // Emojis de un deporte (⚽ en un club de voleibol): fuera.
    const sinDeporte = sinEmojisDeDeporte(t);
    if (sinDeporte !== t) {
        t = sinDeporte;
        motivos.push('emoji_de_deporte');
    }

    // «Llamando X» en la misma línea que texto legítimo: se quita el pedazo.
    t = t.replace(LLAMADO_INLINE, (m, _v, _a, _l, _h, nombre: string) => {
        if (/^escalate_to_human$/i.test(nombre)) quiereEscalar = true;
        motivos.push('llamado_a_herramienta');
        return m.startsWith('\n') ? '\n' : '';
    });

    const lineas = t.split(/\r?\n/);
    const quedan: string[] = [];
    for (const linea of lineas) {
        const sinEnlaces = linea.replace(URL_O_CORREO, ' ');
        let motivo: string | null = null;
        if (reNombre && reNombre.test(sinEnlaces)) motivo = 'nombre_de_herramienta';
        else if (MENCIONA_TOOL.test(sinEnlaces) || USA_HERRAMIENTA.test(sinEnlaces)) motivo = 'menciona_herramienta';
        else if (LINEA_JSON.test(linea)) motivo = 'json';
        else if (SNAKE.test(sinEnlaces)) motivo = 'identificador_interno';
        if (motivo) { motivos.push(motivo); continue; }
        quedan.push(linea.replace(/[ \t]+$/, ''));
    }

    const limpio = quedan.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const alterado = motivos.length > 0;
    // Sin letras (solo emojis o signos) no es una respuesta.
    if (!limpio || !/\p{L}{2,}/u.test(limpio)) {
        return { texto: null, alterado: true, quiereEscalar, motivos: [...new Set([...motivos, 'vacio_tras_filtro'])] };
    }
    return { texto: limpio, alterado, quiereEscalar, motivos: [...new Set(motivos)] };
}
