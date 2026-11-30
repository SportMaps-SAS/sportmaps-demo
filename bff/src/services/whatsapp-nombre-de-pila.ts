/**
 * whatsapp-nombre-de-pila — LA regla para saber a quién nombra lo que escribió la familia, y si lo escrito se entiende.
 *
 * Decisión del coordinador (2026-11-30, auditoría 7, N1–N7): dejar de adivinar texto libre. Ante la duda se PREGUNTA
 * (preguntar nunca pone plata en el cobro equivocado). Antes había cuatro detectores distintos (`personasNombradas`,
 * `personaQueNombraSolo`, `hijoNombrado`, `porAtleta`) y todos aceptaban «una palabra propia del nombre» —apellidos
 * incluidos—: un hijo «Juan Bueno» se llevaba la plata con el texto «bueno gracias» (N1). Ahora hay UNA regla:
 *
 *   1. Una persona se nombra SOLO por su NOMBRE DE PILA (la primera palabra de su nombre), como palabra completa y sin
 *      tildes. Nunca por un apellido suelto.
 *   2. Si dos personas de la lista comparten el nombre de pila (Juan Ruiz y Juan David Ruiz), además hace falta una
 *      palabra de su nombre que el otro NO tiene (el segundo nombre o el apellido que los distingue). Si no la hay
 *      escrita, es DUDOSO.
 *   3. Si el nombre de pila es una palabra de uso común (`PALABRAS_COMUNES`: «bueno», «paz», «luz», «victoria»…) o un
 *      mes («Abril», «Julio»), escribirlo no nombra a nadie: es DUDOSO (no se sabe si es la palabra o la persona).
 *
 * `textoEntendido` es la otra mitad: un texto se entiende solo si TODAS sus palabras son del vocabulario de un pago
 * (saludo, cortesía, pago, mes, monto, parentesco, conectores) o del nombre de alguien de la familia. Lo demás —«no»,
 * «creo», «viene mañana», «tal vez»— no se entiende, y lo que no se entiende no decide nada: se pregunta.
 *
 * Todo puro.
 */

/** Sin tildes, minúsculas, solo letras y dígitos separados por un espacio. */
export const planoDeNombre = (s: string | null | undefined): string =>
    String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ').trim();

/** Palabras que nunca son parte identificadora de un nombre («María de los Ángeles», «San José»). */
const CONECTORES_DE_NOMBRE: ReadonlySet<string> = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'san', 'santa']);

const MESES_Y_ABREVIATURAS: ReadonlySet<string> = new Set([
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'setiembre', 'octubre',
    'noviembre', 'diciembre', 'ene', 'feb', 'mar', 'abr', 'jun', 'jul', 'ago', 'sep', 'sept', 'set', 'oct', 'nov', 'dic',
]);

/**
 * Nombres de pila que también son palabras de uso común en un chat (adjetivos, saludos, virtudes, flores, cosas,
 * días). Escribirlas NO nombra a nadie: «bueno», «que rico», «la paz», «victoria!», «gracias ángel». Si un deportista
 * se llama así, el texto que la trae es dudoso y se pregunta. La lista solo crece: un nombre que falte aquí y sea
 * común solo cuesta una pregunta de más si se agrega, y plata en el cobro equivocado si no.
 */
export const PALABRAS_COMUNES: ReadonlySet<string> = new Set([
    // Adjetivos y saludos
    'bueno', 'buena', 'rico', 'rica', 'franco', 'franca', 'claro', 'clara', 'blanco', 'blanca', 'lindo', 'linda',
    'bello', 'bella', 'bonito', 'bonita', 'hermoso', 'hermosa', 'feliz', 'dulce', 'leal', 'justo', 'justa', 'fiel',
    'amable', 'amado', 'amada', 'sereno', 'serena', 'pura', 'puro', 'divina', 'divino', 'santo', 'santos', 'celeste',
    'modesto', 'modesta', 'prudente', 'constante', 'clemente', 'inocente', 'benigno', 'severo', 'sincero', 'valiente',
    'cordial', 'grato', 'grata', 'mia', 'mio', 'leo',
    // Virtudes y advocaciones
    'paz', 'luz', 'fe', 'gloria', 'victoria', 'alegria', 'esperanza', 'consuelo', 'dolores', 'mercedes', 'caridad',
    'piedad', 'socorro', 'soledad', 'amparo', 'rosario', 'pilar', 'nieves', 'milagros', 'remedios', 'gracia',
    'felicidad', 'libertad', 'armonia', 'fortuna', 'ventura', 'salud', 'vida', 'alma', 'amor', 'trinidad', 'asuncion',
    'concepcion', 'encarnacion', 'natividad', 'purificacion', 'inmaculada', 'angel', 'angeles', 'salvador', 'cruz',
    'jesus', 'cristo', 'reyes', 'rey', 'reina', 'princesa', 'principe',
    // Naturaleza y cosas
    'sol', 'luna', 'mar', 'marina', 'marino', 'cielo', 'estrella', 'aurora', 'alba', 'rocio', 'nube', 'rio', 'flor',
    'rosa', 'rosas', 'margarita', 'violeta', 'azucena', 'dalia', 'jazmin', 'paloma', 'perla', 'rubi', 'esmeralda',
    'cristal', 'diamante', 'primavera', 'oliva', 'palma', 'leon', 'lobo', 'toro', 'gallo', 'cordero', 'delfin',
    'montes', 'monte', 'valle', 'campo', 'sierra', 'roca', 'prado', 'vega', 'mesa', 'pena', 'azul', 'verde',
    // Días y fiestas
    'domingo', 'pascual', 'navidad',
]);

/** Una persona que la familia puede nombrar: su clave (c:<hijo>, p:<perfil>, u:<ficha>, n:<nombre>) y su nombre. */
export interface PersonaNombrable { clave: string; nombre: string | null | undefined }

export interface LecturaDeNombres {
    /** Las personas nombradas sin duda (por nombre de pila, o pila + la palabra que distingue a un homónimo). */
    nombradas: Set<string>;
    /**
     * Lo escrito trae un nombre de pila que no se puede atribuir: es palabra común o mes, o lo comparten varias
     * personas y no viene la palabra que las distingue. Con esto, nada de lo escrito decide: se pregunta.
     */
    dudoso: boolean;
}

/** Las palabras de un nombre, sin conectores, en orden. */
export function palabrasDelNombre(nombre: string | null | undefined): string[] {
    return planoDeNombre(nombre).split(' ').filter((w) => w && !CONECTORES_DE_NOMBRE.has(w));
}

/** ¿Esta palabra, como nombre de pila, se puede confundir con una palabra del chat? */
export function pilaAmbigua(w: string): boolean {
    return w.length < 3 || PALABRAS_COMUNES.has(w) || MESES_Y_ABREVIATURAS.has(w) || /^\d+$/.test(w);
}

/**
 * A quién nombran los textos, por la regla del nombre de pila (ver arriba). Pura.
 */
export function nombresDePila(textos: (string | null | undefined)[], personas: PersonaNombrable[]): LecturaDeNombres {
    const t = ` ${planoDeNombre(textos.filter(Boolean).join(' · '))} `;
    const out: LecturaDeNombres = { nombradas: new Set(), dudoso: false };
    if (!t.trim()) return out;
    const tiene = (w: string) => t.includes(` ${w} `);
    // Una persona por clave (la misma persona puede venir de varios cobros).
    const porClave = new Map<string, string[]>();
    for (const p of personas) {
        const ws = palabrasDelNombre(p.nombre);
        if (ws.length && !porClave.has(p.clave)) porClave.set(p.clave, ws);
    }
    const porPila = new Map<string, { clave: string; ws: string[] }[]>();
    for (const [clave, ws] of porClave) {
        if (!porPila.has(ws[0])) porPila.set(ws[0], []);
        porPila.get(ws[0])!.push({ clave, ws });
    }
    for (const [pila, grupo] of porPila) {
        if (!tiene(pila)) continue;
        if (pilaAmbigua(pila)) { out.dudoso = true; continue; }
        if (grupo.length === 1) { out.nombradas.add(grupo[0].clave); continue; }
        // Homónimos de pila: hace falta una palabra suya que ningún otro del grupo tenga.
        const distinguidos = grupo.filter((g) => g.ws.slice(1).some((w) => tiene(w)
            && !grupo.some((o) => o.clave !== g.clave && o.ws.includes(w))));
        if (distinguidos.length === 1) out.nombradas.add(distinguidos[0].clave);
        else out.dudoso = true;
    }
    return out;
}

/**
 * Vocabulario de un mensaje que acompaña un pago y no dice nada más: saludos, cortesía, el pago mismo, conectores,
 * parentesco, plata. Junto con los meses, los números y los nombres de la familia, es TODO lo que un texto puede traer
 * para «entenderse». La negación («no», «ni»), la duda («creo», «tal vez», «quizás») y cualquier otra cosa («viene
 * mañana», «el sábado hay torneo») quedan fuera A PROPÓSITO.
 */
const VOCABULARIO_DE_PAGO: ReadonlySet<string> = new Set([
    // Saludo y cortesía
    'hola', 'buenas', 'buenos', 'buen', 'dia', 'dias', 'tardes', 'noches', 'saludos', 'saludo', 'cordial', 'cordiales',
    'profe', 'profesor', 'profesora', 'senora', 'senor', 'senorita', 'don', 'dona', 'coach', 'entrenador', 'entrenadora',
    'querida', 'querido', 'estimada', 'estimado', 'estimados', 'muchas', 'mil', 'gracias', 'grs', 'bendiciones',
    'bendecido', 'bendecida', 'dios', 'bendiga', 'feliz', 'amable', 'atenta', 'atento', 'atentamente', 'porfa',
    'porfavor', 'favor', 'plis', 'please', 'ok', 'okey', 'oka', 'okis', 'vale', 'listo', 'lista', 'perfecto', 'dale',
    'bueno', 'buena', 'super', 'excelente', 'pendiente', 'quedo', 'quedamos', 'soy', 'habla', 'escribe', 'saluda',
    'si', 'claro', 'q', 'x', 'exitosa', 'exitoso',
    // El pago
    'pago', 'pagos', 'pague', 'pagamos', 'pagar', 'pagando', 'pagado', 'pagada', 'comprobante', 'comprobantes',
    'soporte', 'soportes', 'transferencia', 'transferencias', 'transferi', 'transferimos', 'consignacion', 'consigne',
    'consignamos', 'mensualidad', 'mensualidades', 'mes', 'mensual', 'cuota', 'cuotas', 'valor', 'envio', 'envie',
    'enviamos', 'enviado', 'enviada', 'mando', 'mande', 'mandamos', 'adjunto', 'adjunta', 'adjuntamos', 'anexo',
    'realizado', 'realizada', 'realice', 'realizamos', 'hice', 'hicimos', 'hecho', 'hecha', 'correspondiente',
    'corresponde', 'respectivo', 'respectiva', 'actual', 'presente', 'total', 'nequi', 'daviplata', 'bancolombia',
    'davivienda', 'transfiya', 'banco', 'cuenta', 'pesos', 'peso', 'cop', 'k',
    // Conectores y pronombres
    'el', 'la', 'los', 'las', 'lo', 'le', 'les', 'un', 'una', 'unos', 'unas', 'de', 'del', 'a', 'al', 'en', 'con',
    'para', 'por', 'y', 'e', 'o', 'u', 'que', 'su', 'sus', 'mi', 'mis', 'tu', 'tus', 'nuestro', 'nuestra', 'ya', 'hoy',
    'ayer', 'como', 'se', 'me', 'te', 'nos', 'acabo', 'acabe', 'ese', 'esa', 'eso', 'este', 'esta', 'esto', 'estos',
    'estas', 'aqui', 'ahi', 'alla', 'va', 'van', 'es', 'son', 'era', 'fue', 'queda', 'ano', 'solo', 'sola',
    // Parentesco
    'hijo', 'hija', 'hijos', 'hijas', 'nino', 'nina', 'ninos', 'ninas', 'nieto', 'nieta', 'sobrino', 'sobrina',
    'deportista', 'jugador', 'jugadora', 'atleta', 'estudiante', 'alumno', 'alumna', 'mama', 'papa', 'mami', 'papi',
    'abuela', 'abuelo', 'tia', 'tio', 'hermano', 'hermana',
]);

/**
 * ¿El texto se entiende? Todas sus palabras son del vocabulario de un pago, un mes, un número o una palabra del nombre
 * de alguien de la familia (`personas`). Un texto vacío se entiende (no dice nada). Pura.
 */
export function textoEntendido(texto: string | null | undefined, personas: PersonaNombrable[]): boolean {
    const ws = planoDeNombre(texto).split(' ').filter(Boolean);
    if (!ws.length) return true;
    const deLaFamilia = new Set(personas.flatMap((p) => palabrasDelNombre(p.nombre)));
    return ws.every((w) => VOCABULARIO_DE_PAGO.has(w) || MESES_Y_ABREVIATURAS.has(w) || /^\d+[k]?$/.test(w)
        || deLaFamilia.has(w) || CONECTORES_DE_NOMBRE.has(w));
}

/**
 * Negación o incertidumbre en una RESPUESTA a «¿a cuál cobro?» (regla 3): «no», «ni», «tampoco», «ese no», «no es»,
 * «no sé», «creo», «no me acuerdo», «no estoy segura», «tal vez», «puede ser», «quizás», «de pronto», «me parece»,
 * «supongo». Con eso no se infiere nada: se vuelve a preguntar. Pura.
 */
export function hayNegacionODuda(texto: string | null | undefined): boolean {
    const t = ` ${planoDeNombre(texto)} `;
    return /\s(no|ni|tampoco|creo|creeria|creemos|tal vez|talvez|quiza|quizas|puede ser|de pronto|me parece|parece|supongo|seguramente|probablemente|segun yo)\s/.test(t);
}
