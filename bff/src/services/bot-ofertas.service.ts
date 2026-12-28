/**
 * bot-ofertas.service — QUÉ puede ofrecer hoy el bot de WhatsApp de una escuela.
 *
 * Único lugar que contesta dos preguntas que antes vivían repartidas (y fijas)
 * en el código del bot:
 *
 *   1. ¿Hoy se puede ofrecer la CLASE DE PRUEBA? (interruptor de la escuela
 *      `school_trial_class_settings.enabled/whatsapp_enabled` + bloqueos por
 *      fecha en `bot_oferta_bloqueos`). Y, para una fecha concreta, ¿se puede
 *      agendar ese día? (una franja del 5-dic no se ofrece si diciembre está
 *      bloqueado, aunque hoy sea 26-nov).
 *   2. ¿Qué OFERTAS hay vigentes? (`bot_ofertas` activas, dentro de su vigencia,
 *      con sus `bot_oferta_sesiones` que aún no pasaron, en America/Bogota).
 *
 * Origen: Monster's Volley, 2026-11-25. En diciembre y enero no hay clases de
 * prueba y llegaban personas por las CONVOCATORIAS a las que el bot les ofrecía
 * clase de prueba. El interruptor `whatsapp_enabled` solo escondía las franjas:
 * la oferta estaba escrita en ~15 sitios. Todos ellos preguntan aquí.
 *
 * Reglas:
 *   - Nada de contenido de ofertas en código: títulos, fechas, lugares y el
 *     «cómo inscribirse» salen de la base. Aquí solo hay andamiaje (formato y
 *     las reglas para el modelo).
 *   - Falla CERRADO para la clase de prueba: si no se puede leer la base y no hay
 *     una lectura previa en caché, no se ofrece (perder una oferta un minuto es
 *     menos grave que ofrecerla en plena pausa).
 *   - Nunca lanza.
 */

import { supabase } from '../config/supabase';

export const TIPOS_OFERTA = [
    'convocatoria', 'clase_prueba', 'clinica', 'vacacional', 'cambio_de_grupo', 'torneo', 'otro',
] as const;
export type TipoOferta = typeof TIPOS_OFERTA[number];
export type GeneroOferta = 'femenino' | 'masculino' | 'mixto';

export const ZONA_HORARIA = 'America/Bogota';

export interface SesionOferta {
    id: string;
    /** 'YYYY-MM-DD' */
    fecha: string;
    /** 'HH:MM' */
    horaInicio: string;
    horaFin: string | null;
    lugar: string | null;
    genero: GeneroOferta | null;
    publico: string | null;
    notas: string | null;
}

export interface OfertaBot {
    id: string;
    tipo: TipoOferta;
    titulo: string;
    descripcion: string | null;
    sede: string | null;
    publico: string | null;
    genero: GeneroOferta | null;
    prioridad: number;
    cupos: number | null;
    requiereInscripcion: boolean;
    requierePago: boolean;
    valor: number | null;
    cta: string | null;
    mensajeSinCupos: string | null;
    vigenteHasta: string | null;
    /** Rango de año de nacimiento de quien aplica (null = sin límite). Para elegir la oferta. */
    anioDesde: number | null;
    anioHasta: number | null;
    /** Solo para quien cuenta trayectoria; si califica, se le manda solo esta(s). */
    requiereTrayectoria: boolean;
    /** Solo las que no han pasado, ordenadas. */
    sesiones: SesionOferta[];
}

export interface BloqueoOferta {
    tipo: TipoOferta;
    desde: string;
    hasta: string;
    motivo: string | null;
}

export interface EstadoClaseDePrueba {
    /** ¿Se puede ofrecer HOY? */
    disponible: boolean;
    motivo: 'apagada' | 'bloqueo' | 'error' | null;
    /** Si está bloqueada hoy: último día del bloqueo ('YYYY-MM-DD'). */
    bloqueadaHasta: string | null;
    /** Si hoy está disponible pero viene un bloqueo: ese bloqueo. */
    proximoBloqueo: BloqueoOferta | null;
}

export interface EstadoOfertas {
    schoolId: string;
    /** 'YYYY-MM-DD' en America/Bogota. */
    hoy: string;
    ofertas: OfertaBot[];
    /** Bloqueos que no han terminado (hasta >= hoy). */
    bloqueos: BloqueoOferta[];
    claseDePrueba: EstadoClaseDePrueba;
    mensajeSinOfertas: string | null;
    /**
     * (2026-11-30, M4) Límite de edad de las convocatorias SOLO si la escuela lo configuró; sin él (lo normal),
     * mandan los rangos de año de cada oferta (`anio_nacimiento_desde/hasta`). Nunca un límite fijo para todas.
     */
    edadesOfertas?: { min: number | null; max: number | null } | null;
    /** Lo que el bot pregunta ANTES de mostrar ofertas (texto de la escuela). null = las muestra de una vez. */
    preguntasOfertas: string | null;
    /** Texto común que acompaña a las ofertas elegidas (texto de la escuela). */
    notaOfertas: string | null;
    /** Promoción de la escuela vigente HOY (ya filtrada por sus fechas); null si no hay. */
    promoOfertas: string | null;
    /**
     * Descuento de la promoción (`bot_ofertas_ajustes.promo_descuento_pct`) sobre el valor de las
     * ofertas con valor, para pagos con comprobante entre `desde` y `hasta` (ISO, timestamptz).
     * Es la configuración tal cual: si «ahora» o la fecha del comprobante cae en la ventana lo
     * dicen `promoAplicaEn` / `precioConPromo`. null (o ausente) = sin descuento, como siempre.
     */
    descuentoPromo?: DescuentoPromo | null;
}

/** El descuento de la promoción de la escuela (Monster's Black Friday, 2026-11-25). */
export interface DescuentoPromo {
    /** Porcentaje entero (1–90). */
    pct: number;
    /** Inicio y fin de la ventana de PAGO (ISO; el fin es inclusivo hasta su segundo). */
    desde: string;
    hasta: string;
    /** Nombre corto de la promoción sacado de su texto («Black Friday»); null si no se reconoce. */
    nombre: string | null;
}

// ─── Fechas (puras) ──────────────────────────────────────────────────────────

const FMT_FECHA = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA_HORARIA, year: 'numeric', month: '2-digit', day: '2-digit',
});
const FMT_HORA = new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONA_HORARIA, hour: '2-digit', minute: '2-digit', hour12: false,
});

/** 'YYYY-MM-DD' de hoy en Bogotá. */
export function hoyBogota(ahora: number = Date.now()): string {
    return FMT_FECHA.format(new Date(ahora));
}

/** 'HH:MM' de ahora en Bogotá. */
export function horaBogota(ahora: number = Date.now()): string {
    return FMT_HORA.format(new Date(ahora)).replace(/^24/, '00');
}

/** Suma días a una fecha 'YYYY-MM-DD' (sin zonas: aritmética de calendario). */
export function sumarDias(fecha: string, dias: number): string {
    const [y, m, d] = fecha.split('-').map(Number);
    const t = Date.UTC(y, m - 1, d) + dias * 86_400_000;
    return new Date(t).toISOString().slice(0, 10);
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'];

function partes(fecha: string): { y: number; m: number; d: number; dow: number } {
    const [y, m, d] = fecha.split('-').map(Number);
    return { y, m, d, dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

/** 'sábado 5 de diciembre' (con el año si no es el de `hoy`). */
export function fechaLegible(fecha: string, hoy?: string): string {
    const p = partes(fecha);
    const anio = hoy && Number(hoy.slice(0, 4)) !== p.y ? ` de ${p.y}` : '';
    return `${DIAS[p.dow]} ${p.d} de ${MESES[p.m - 1]}${anio}`;
}

/** 'sábado 5, domingo 6 y sábado 12 de diciembre' — agrupa por mes. */
export function fechasLegibles(fechas: string[], hoy?: string): string {
    const orden = [...new Set(fechas)].sort();
    const porMes: { clave: string; y: number; m: number; dias: string[] }[] = [];
    for (const f of orden) {
        const p = partes(f);
        const clave = `${p.y}-${p.m}`;
        let g = porMes.find((x) => x.clave === clave);
        if (!g) { g = { clave, y: p.y, m: p.m, dias: [] }; porMes.push(g); }
        g.dias.push(`${DIAS[p.dow]} ${p.d}`);
    }
    const tramos = porMes.map((g) => {
        const anio = hoy && Number(hoy.slice(0, 4)) !== g.y ? ` de ${g.y}` : '';
        return `${unirConY(g.dias)} de ${MESES[g.m - 1]}${anio}`;
    });
    return unirConY(tramos);
}

function unirConY(xs: string[]): string {
    if (xs.length <= 1) return xs[0] ?? '';
    return `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`;
}

/** '19:00' → '7:00 p. m.' */
export function horaLegible(hhmm: string): string {
    const [h, m] = hhmm.split(':').map(Number);
    const sufijo = h < 12 ? 'a. m.' : 'p. m.';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${String(m).padStart(2, '0')} ${sufijo}`;
}

/** '7:00 a 9:00 p. m.' / '7:00 a. m.' */
export function rangoLegible(inicio: string, fin: string | null): string {
    if (!fin) return horaLegible(inicio);
    const a = horaLegible(inicio);
    const b = horaLegible(fin);
    const mismoSufijo = a.slice(-5) === b.slice(-5);
    return mismoSufijo ? `${a.slice(0, -6)} a ${b}` : `${a} a ${b}`;
}

const hhmm = (t: unknown): string => String(t ?? '').slice(0, 5);

// ─── Armado del estado (puro) ────────────────────────────────────────────────

export interface FilasCrudas {
    ofertas: any[];
    sesiones: any[];
    bloqueos: any[];
    /** Fila de school_trial_class_settings (null = sin fila = prendida). */
    ajustesClasePrueba: { enabled?: boolean | null; whatsapp_enabled?: boolean | null } | null;
    mensajeSinOfertas: string | null;
    preguntasOfertas?: string | null;
    notaOfertas?: string | null;
    promo?: { texto: string | null; desde: string | null; hasta: string | null } | null;
    /** Descuento de la promoción (columnas `promo_descuento_pct`, `promo_pago_desde/hasta`). */
    descuento?: { pct: number | string | null; desde: string | null; hasta: string | null } | null;
}

// ─── Descuento de la promoción (puro) ────────────────────────────────────────

/** Eventos de descuento conocidos, para nombrar la promo desde su texto. */
const NOMBRES_DE_PROMO: [RegExp, string][] = [
    [/\bblack\s*friday\b/i, 'Black Friday'],
    [/\bcyber\s*monday\b/i, 'Cyber Monday'],
    [/\bd[ií]a\s+sin\s+iva\b/i, 'Día sin IVA'],
    [/\bhot\s*sale\b/i, 'Hot Sale'],
];

/**
 * El nombre corto de la promoción a partir del texto de la escuela: un evento conocido
 * («BLACK FRIDAY» → «Black Friday») o lo que va en negrilla tras «por nuestro/a» (≤ 30
 * caracteres). null si no se reconoce (el texto dice entonces «de descuento de la promoción»). Pura.
 */
export function nombreDePromo(texto: string | null | undefined): string | null {
    const t = String(texto ?? '');
    for (const [re, nombre] of NOMBRES_DE_PROMO) if (re.test(t)) return nombre;
    const m = t.match(/\bpor\s+(?:nuestr[oa]s?|el|la)\s+\*([^*\n]{3,30})\*/i);
    if (!m) return null;
    const crudo = m[1].trim();
    // TODO EN MAYÚSCULAS → «Tal Cual»; lo demás se respeta.
    return crudo === crudo.toLocaleUpperCase('es-CO')
        ? crudo.toLocaleLowerCase('es-CO').replace(/(^|\s)(\p{L})/gu, (_, a: string, b: string) => a + b.toLocaleUpperCase('es-CO'))
        : crudo;
}

/** El descuento configurado, o null si falta algo o es inválido (la base ya lo exige con CHECK). Pura. */
export function descuentoDeFilas(filas: Pick<FilasCrudas, 'descuento' | 'promo'>): DescuentoPromo | null {
    const d = filas.descuento;
    const pct = Number(d?.pct);
    if (!d || d.pct == null || !Number.isInteger(pct) || pct < 1 || pct > 90) return null;
    const desde = d.desde ? Date.parse(String(d.desde)) : NaN;
    const hasta = d.hasta ? Date.parse(String(d.hasta)) : NaN;
    if (!Number.isFinite(desde) || !Number.isFinite(hasta) || hasta <= desde) return null;
    return {
        pct, desde: new Date(desde).toISOString(), hasta: new Date(hasta).toISOString(),
        nombre: nombreDePromo(filas.promo?.texto),
    };
}

const msDe = (cuando: Date | number): number => (typeof cuando === 'number' ? cuando : cuando.getTime());

/** ¿`cuando` cae en la ventana de pago de la promoción? El fin cuenta hasta el final de su segundo (23:59:59.999). Pura. */
export function promoAplicaEn(estado: Pick<EstadoOfertas, 'descuentoPromo'> | null | undefined, cuando: Date | number): boolean {
    const d = estado?.descuentoPromo;
    if (!d) return false;
    const t = msDe(cuando);
    return Number.isFinite(t) && t >= Date.parse(d.desde) && t < Date.parse(d.hasta) + 1000;
}

/**
 * El valor con el descuento de la promoción si `cuando` está en su ventana (redondeado a
 * pesos enteros). Fuera de la ventana o sin promo: `conDescuento` y `pct` null. Pura.
 */
export function precioConPromo(
    valor: number, estado: Pick<EstadoOfertas, 'descuentoPromo'> | null | undefined, cuando: Date | number,
): { valor: number; conDescuento: number | null; pct: number | null } {
    const d = estado?.descuentoPromo;
    if (!d || !(valor > 0) || !promoAplicaEn(estado, cuando)) return { valor, conDescuento: null, pct: null };
    return { valor, conDescuento: Math.round(valor * (100 - d.pct) / 100), pct: d.pct };
}

const pesosCop = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`;

/** «viernes 27 de noviembre, 11:59 p. m.»: el fin de la ventana de pago en Bogotá. Pura. */
export function finDePromoLegible(d: Pick<DescuentoPromo, 'hasta'>, hoy?: string): string {
    const t = Date.parse(d.hasta);
    return `${fechaLegible(hoyBogota(t), hoy)}, ${horaLegible(horaBogota(t))}`;
}

/** «con el 10 % de Black Friday» / «con el 10 % de descuento de la promoción». Pura. */
export function frasePromo(d: Pick<DescuentoPromo, 'pct' | 'nombre'>): string {
    return d.nombre ? `con el ${d.pct} % de ${d.nombre}` : `con el ${d.pct} % de descuento de la promoción`;
}

/**
 * La línea del valor: dentro de la ventana, «Valor: ~$145.000~ → *$130.500* con el 10 % de
 * Black Friday (pagando hasta el viernes 27 de noviembre, 11:59 p. m.)»; fuera, «Valor: $145.000». Pura.
 */
export function lineaDeValor(
    valor: number, estado: (Pick<EstadoOfertas, 'descuentoPromo'> & { hoy?: string }) | null | undefined, cuando: Date | number,
): string {
    const p = precioConPromo(valor, estado, cuando);
    if (p.conDescuento == null || !estado?.descuentoPromo) return `Valor: ${pesosCop(valor)}`;
    return `Valor: ~${pesosCop(valor)}~ → *${pesosCop(p.conDescuento)}* ${frasePromo(estado.descuentoPromo)} `
        + `(pagando hasta el ${finDePromoLegible(estado.descuentoPromo, estado.hoy)})`;
}

/** Una oferta cuyo precio coincide con el monto de un comprobante. */
export interface OfertaPorMonto { oferta: OfertaBot; conPromo: boolean; pct: number | null; valor: number }

/**
 * Las ofertas con valor cuyo precio es `monto` (±$1) a la fecha de un comprobante: el valor
 * de lista siempre; el valor con descuento SOLO si `cuando` está en la ventana de la promo.
 * Solo reconoce (para no tomarlo por un monto equivocado); nunca aprueba nada. Pura.
 */
export function ofertasPorMonto(
    estado: Pick<EstadoOfertas, 'ofertas' | 'descuentoPromo'> | null | undefined, monto: number | null, cuando: Date | number,
): OfertaPorMonto[] {
    if (!estado || monto == null || !(monto > 0)) return [];
    const out: OfertaPorMonto[] = [];
    for (const o of estado.ofertas) {
        if (!o.requierePago || o.valor == null || !(o.valor > 0)) continue;
        const p = precioConPromo(o.valor, estado, cuando);
        if (Math.abs(o.valor - monto) <= 1) out.push({ oferta: o, conPromo: false, pct: null, valor: o.valor });
        else if (p.conDescuento != null && Math.abs(p.conDescuento - monto) <= 1) {
            out.push({ oferta: o, conPromo: true, pct: p.pct, valor: o.valor });
        }
    }
    return out;
}

/** Palabras de un título de oferta que no la distinguen de otra («Convocatorias», «grupos», «sede»…). */
const PALABRAS_COMUNES_DE_OFERTA = new Set(['convocatoria', 'convocatorias', 'grupos', 'grupo', 'equipos', 'equipo', 'sede',
    'parque', 'pinar', 'de', 'del', 'la', 'las', 'los', 'el', 'y', 'para', 'formacion', 'proyeccion']);

/** Palabras que distinguen el título de una oferta («mayores», «competencia», «superliga», «suba», «norte»). Pura. */
function palabrasDeLaOferta(o: Pick<OfertaBot, 'titulo' | 'sede'>): string[] {
    return [...new Set(sinTildes(`${o.titulo} ${o.sede ?? ''}`).split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4 && !PALABRAS_COMUNES_DE_OFERTA.has(w)))];
}

/**
 * (2026-12-01, Monster) Un comprobante cuyo monto coincide con VARIAS ofertas ($130.500 = Mayores o Suba con el 10 %):
 * se desempata con la conversación, en este orden, y solo si queda UNA:
 *  1. la oferta que se le mostró o eligió (`mostradas` / `ofertaId` del estado de la convocatoria, la más reciente);
 *  2. la que nombran sus mensajes («Convocatoria equipo mayores de competencia», «superliga», «suba»), si es una;
 *  3. su año de nacimiento («13-agosto-1996», «nací en 2011», «soy del 2009») dentro del rango de una sola.
 * Si sigue ambiguo, devuelve las mismas (quien llama PREGUNTA, no afirma «X o Y»). Pura.
 */
export function desempatarOfertasPorConversacion<T extends { oferta: OfertaBot }>(
    coincide: T[],
    conv: { entrantes: string[]; salientes: { payload?: Record<string, any> | null }[]; hoy: string },
): T[] {
    const ids = [...new Set(coincide.map((c) => c.oferta.id))];
    if (ids.length <= 1) return coincide;
    const de = (id: string) => coincide.filter((c) => c.oferta.id === id);
    // 1. Lo que se le mostró / eligió (salientes del más nuevo al más viejo).
    for (const f of conv.salientes) {
        const d = f.payload?.datos_puerta;
        if (!d) continue;
        const vistos = [d.ofertaId, ...(Array.isArray(d.mostradas) ? d.mostradas : [])].filter((x) => typeof x === 'string');
        const enJuego = ids.filter((id) => vistos.includes(id));
        if (enJuego.length === 1) return de(enJuego[0]);
        if (enJuego.length > 1) break;
    }
    // 2. Lo que nombran sus mensajes (palabras propias del título o la sede de UNA oferta).
    const texto = sinTildes(conv.entrantes.join(' \n '));
    const palabras = new Set(texto.split(/[^a-z0-9]+/));
    const nombradas = ids.filter((id) => {
        const o = coincide.find((c) => c.oferta.id === id)!.oferta;
        const propias = palabrasDeLaOferta(o).filter((w) => !ids.some((otro) => otro !== id
            && palabrasDeLaOferta(coincide.find((c) => c.oferta.id === otro)!.oferta).includes(w)));
        return propias.some((w) => palabras.has(w));
    });
    if (nombradas.length === 1) return de(nombradas[0]);
    // 3. El año de nacimiento (el de una fecha completa «13-agosto-1996», o pegado a «nací / soy del»).
    const anioHoy = Number(conv.hoy.slice(0, 4));
    const anios = new Set<number>();
    for (const t of conv.entrantes) {
        const st = sinTildes(t);
        for (const m of st.matchAll(/\b\d{1,2}\s*[-/. ]\s*(?:\d{1,2}|[a-z]{3,10})\s*[-/. ]\s*((?:19|20)\d\d)\b/g)) anios.add(Number(m[1]));
        for (const a of aniosDeNacimiento(t, conv.hoy)) anios.add(a);
    }
    const validos = [...anios].filter((a) => a >= 1940 && a <= anioHoy);
    if (validos.length === 1) {
        const anio = validos[0];
        const porAnio = ids.filter((id) => {
            const o = coincide.find((c) => c.oferta.id === id)!.oferta;
            return (o.anioDesde == null || anio >= o.anioDesde) && (o.anioHasta == null || anio <= o.anioHasta);
        });
        if (porAnio.length === 1) return de(porAnio[0]);
    }
    return coincide;
}

/**
 * El momento de un comprobante para la ventana de la promo: su fecha y hora (Bogotá) si el OCR
 * las leyó; solo la fecha → el mediodía de ese día (la ventana va por días completos); sin
 * fecha → la hora del mensaje (`respaldo`), o ahora. Pura.
 */
export function momentoDelComprobante(
    fecha: string | null | undefined, hora: string | null | undefined, respaldo?: string | number | null,
): number {
    if (fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
        const hm = hora && /^\d{1,2}:\d{2}/.test(hora.trim()) ? hora.trim().slice(0, hora.trim().indexOf(':') + 3).padStart(5, '0') : '12:00';
        const t = Date.parse(`${fecha}T${hm}:00-05:00`);
        if (Number.isFinite(t)) return t;
    }
    const r = typeof respaldo === 'number' ? respaldo : respaldo ? Date.parse(respaldo) : NaN;
    return Number.isFinite(r) ? r : Date.now();
}

/** El texto de la promoción si `hoy` está dentro de sus fechas (sin fecha = sin límite por ese lado). Pura. */
export function promoVigente(promo: FilasCrudas['promo'], hoy: string): string | null {
    const texto = (promo?.texto ?? '').trim();
    if (!texto) return null;
    if (promo?.desde && String(promo.desde) > hoy) return null;
    if (promo?.hasta && String(promo.hasta) < hoy) return null;
    return texto;
}

/** El bloqueo de `tipo` que cubre `fecha`, si hay. */
export function bloqueoEn(bloqueos: BloqueoOferta[], tipo: TipoOferta, fecha: string): BloqueoOferta | null {
    return bloqueos.find((b) => b.tipo === tipo && b.desde <= fecha && fecha <= b.hasta) ?? null;
}

/** Último día de un bloqueo contando los que lo continúan sin hueco (o se solapan). */
export function finEncadenado(bloqueos: BloqueoOferta[], tipo: TipoOferta, hasta: string): string {
    let fin = hasta;
    let cambio = true;
    while (cambio) {
        cambio = false;
        for (const b of bloqueos) {
            if (b.tipo === tipo && b.desde <= sumarDias(fin, 1) && b.hasta > fin) { fin = b.hasta; cambio = true; }
        }
    }
    return fin;
}

/** ¿Se puede agendar una clase de prueba ese día? (independiente de si hoy se ofrece). */
export function claseDePruebaPermitidaEn(estado: EstadoOfertas, fecha: string): boolean {
    return !bloqueoEn(estado.bloqueos, 'clase_prueba', fecha);
}

export function armarEstado(schoolId: string, filas: FilasCrudas, ahora: number = Date.now()): EstadoOfertas {
    const hoy = hoyBogota(ahora);
    const horaAhora = horaBogota(ahora);

    const bloqueos: BloqueoOferta[] = (filas.bloqueos ?? [])
        .filter((b) => b && TIPOS_OFERTA.includes(b.tipo) && String(b.hasta) >= hoy)
        .map((b) => ({ tipo: b.tipo, desde: String(b.desde), hasta: String(b.hasta), motivo: b.motivo ?? null }))
        .sort((a, b) => a.desde.localeCompare(b.desde));

    const sesionesPorOferta = new Map<string, SesionOferta[]>();
    for (const s of filas.sesiones ?? []) {
        const fecha = String(s.fecha);
        const ini = hhmm(s.hora_inicio);
        const fin = s.hora_fin ? hhmm(s.hora_fin) : null;
        // Pasada: fecha anterior a hoy, o de hoy y ya terminó (o empezó, si no tiene fin).
        if (fecha < hoy) continue;
        if (fecha === hoy && (fin ?? ini) <= horaAhora) continue;
        const lista = sesionesPorOferta.get(s.oferta_id) ?? [];
        lista.push({
            id: s.id, fecha, horaInicio: ini, horaFin: fin, lugar: s.lugar ?? null,
            genero: s.genero ?? null, publico: s.publico ?? null, notas: s.notas ?? null,
        });
        sesionesPorOferta.set(s.oferta_id, lista);
    }
    const conSesionesDefinidas = new Set((filas.sesiones ?? []).map((s) => s.oferta_id));

    const ofertas: OfertaBot[] = [];
    for (const o of filas.ofertas ?? []) {
        if (!o || o.estado !== 'activa' || !TIPOS_OFERTA.includes(o.tipo)) continue;
        if (o.vigente_desde && String(o.vigente_desde) > hoy) continue;
        if (o.vigente_hasta && String(o.vigente_hasta) < hoy) continue;
        if (bloqueoEn(bloqueos, o.tipo, hoy)) continue;
        const sesiones = (sesionesPorOferta.get(o.id) ?? [])
            .sort((a, b) => (a.fecha + a.horaInicio).localeCompare(b.fecha + b.horaInicio));
        // Una oferta que se definió por sesiones y ya no le queda ninguna, venció.
        if (conSesionesDefinidas.has(o.id) && sesiones.length === 0) continue;
        ofertas.push({
            id: o.id, tipo: o.tipo, titulo: o.titulo, descripcion: o.descripcion ?? null,
            sede: o.sede ?? null, publico: o.publico ?? null, genero: o.genero ?? null,
            prioridad: Number(o.prioridad ?? 0), cupos: o.cupos ?? null,
            requiereInscripcion: o.requiere_inscripcion !== false, requierePago: o.requiere_pago === true,
            valor: o.valor == null ? null : Number(o.valor), cta: o.cta ?? null,
            mensajeSinCupos: o.mensaje_sin_cupos ?? null, vigenteHasta: o.vigente_hasta ?? null,
            anioDesde: o.anio_nacimiento_desde == null ? null : Number(o.anio_nacimiento_desde),
            anioHasta: o.anio_nacimiento_hasta == null ? null : Number(o.anio_nacimiento_hasta),
            requiereTrayectoria: o.requiere_trayectoria === true,
            sesiones,
        });
    }
    ofertas.sort((a, b) => b.prioridad - a.prioridad
        || (a.sesiones[0]?.fecha ?? '9999').localeCompare(b.sesiones[0]?.fecha ?? '9999')
        || a.titulo.localeCompare(b.titulo));

    const aj = filas.ajustesClasePrueba;
    const prendida = !aj || (aj.enabled !== false && aj.whatsapp_enabled !== false);
    const bloqueoHoy = bloqueoEn(bloqueos, 'clase_prueba', hoy);
    const proximoCrudo = bloqueos.find((b) => b.tipo === 'clase_prueba' && b.desde > hoy) ?? null;
    // Bloqueos pegados (dic en una fila, ene en otra) cuentan como uno solo.
    const proximo = proximoCrudo
        ? { ...proximoCrudo, hasta: finEncadenado(bloqueos, 'clase_prueba', proximoCrudo.hasta) } : null;
    const claseDePrueba: EstadoClaseDePrueba = !prendida
        ? { disponible: false, motivo: 'apagada', bloqueadaHasta: null, proximoBloqueo: null }
        : bloqueoHoy
            ? { disponible: false, motivo: 'bloqueo', bloqueadaHasta: finEncadenado(bloqueos, 'clase_prueba', bloqueoHoy.hasta), proximoBloqueo: null }
            : { disponible: true, motivo: null, bloqueadaHasta: null, proximoBloqueo: proximo };

    const limpio = (t: string | null | undefined) => (t ?? '').trim() || null;
    return {
        schoolId, hoy, ofertas, bloqueos, claseDePrueba,
        mensajeSinOfertas: limpio(filas.mensajeSinOfertas),
        preguntasOfertas: limpio(filas.preguntasOfertas),
        notaOfertas: limpio(filas.notaOfertas),
        promoOfertas: promoVigente(filas.promo, hoy),
        descuentoPromo: descuentoDeFilas(filas),
    };
}

/** Estado vacío y cerrado para la clase de prueba (error de lectura sin caché). */
export function estadoCerrado(schoolId: string, ahora: number = Date.now()): EstadoOfertas {
    return {
        schoolId, hoy: hoyBogota(ahora), ofertas: [], bloqueos: [],
        claseDePrueba: { disponible: false, motivo: 'error', bloqueadaHasta: null, proximoBloqueo: null },
        mensajeSinOfertas: null, preguntasOfertas: null, notaOfertas: null, promoOfertas: null, descuentoPromo: null,
    };
}

// ─── Lectura con caché ───────────────────────────────────────────────────────

const TTL_MS = 60_000;
const cache = new Map<string, { estado: EstadoOfertas; vence: number; filas: FilasCrudas }>();

export function invalidarCacheOfertas(schoolId?: string): void {
    if (schoolId) cache.delete(schoolId);
    else cache.clear();
}

const COLUMNAS_AJUSTES = 'mensaje_sin_ofertas, preguntas_ofertas, nota_ofertas, promo_texto, promo_desde, promo_hasta';
const COLUMNAS_AJUSTES_DESCUENTO = `${COLUMNAS_AJUSTES}, promo_descuento_pct, promo_pago_desde, promo_pago_hasta`;

async function leerFilas(schoolId: string): Promise<FilasCrudas> {
    const leerAjustes = (cols: string) => supabase.from('bot_ofertas_ajustes')
        .select(cols).eq('school_id', schoolId).maybeSingle();
    // eslint-disable-next-line prefer-const
    let [ofertas, sesiones, bloqueos, trial, ajustes] = await Promise.all([
        supabase.from('bot_ofertas')
            .select('id, tipo, titulo, descripcion, sede, publico, genero, estado, vigente_desde, vigente_hasta, prioridad, cupos, requiere_inscripcion, requiere_pago, valor, cta, mensaje_sin_cupos, anio_nacimiento_desde, anio_nacimiento_hasta, requiere_trayectoria')
            .eq('school_id', schoolId).eq('estado', 'activa'),
        supabase.from('bot_oferta_sesiones')
            .select('id, oferta_id, fecha, hora_inicio, hora_fin, lugar, genero, publico, notas')
            .eq('school_id', schoolId),
        supabase.from('bot_oferta_bloqueos')
            .select('tipo, desde, hasta, motivo')
            .eq('school_id', schoolId),
        supabase.from('school_trial_class_settings')
            .select('enabled, whatsapp_enabled')
            .eq('school_id', schoolId).maybeSingle(),
        leerAjustes(COLUMNAS_AJUSTES_DESCUENTO),
    ]);
    // BFF nuevo con base sin la migración 20261125170908 (columnas del descuento): sin descuento, como antes.
    if (ajustes.error && (ajustes.error as any).code === '42703') ajustes = await leerAjustes(COLUMNAS_AJUSTES);
    // Las tablas de ofertas pueden no existir todavía (BFF nuevo con base vieja):
    // eso equivale a «sin ofertas ni bloqueos», no a un error.
    // Solo «la tabla no existe»: una columna faltante (42703) u otro error NO
    // equivale a «sin bloqueos» — eso dejaría ofrecer la clase en plena pausa.
    const faltaTabla = (e: any) => e && (e.code === '42P01' || e.code === 'PGRST205');
    for (const r of [ofertas, sesiones, bloqueos, ajustes]) {
        if (r.error && !faltaTabla(r.error)) throw r.error;
    }
    if (trial.error) throw trial.error;
    return {
        ofertas: ofertas.error ? [] : (ofertas.data ?? []),
        sesiones: sesiones.error ? [] : (sesiones.data ?? []),
        bloqueos: bloqueos.error ? [] : (bloqueos.data ?? []),
        ajustesClasePrueba: (trial.data as any) ?? null,
        mensajeSinOfertas: ajustes.error ? null : ((ajustes.data as any)?.mensaje_sin_ofertas ?? null),
        preguntasOfertas: ajustes.error ? null : ((ajustes.data as any)?.preguntas_ofertas ?? null),
        notaOfertas: ajustes.error ? null : ((ajustes.data as any)?.nota_ofertas ?? null),
        promo: ajustes.error ? null : {
            texto: (ajustes.data as any)?.promo_texto ?? null,
            desde: (ajustes.data as any)?.promo_desde ?? null,
            hasta: (ajustes.data as any)?.promo_hasta ?? null,
        },
        descuento: ajustes.error ? null : {
            pct: (ajustes.data as any)?.promo_descuento_pct ?? null,
            desde: (ajustes.data as any)?.promo_pago_desde ?? null,
            hasta: (ajustes.data as any)?.promo_pago_hasta ?? null,
        },
    };
}

/**
 * Estado de las ofertas de la escuela para «ahora». Caché de 60 s por escuela
 * (las filas; el filtrado por fecha/hora se rehace en cada llamada). Nunca lanza.
 */
export async function estadoDeOfertas(schoolId: string, ahora: number = Date.now()): Promise<EstadoOfertas> {
    const c = cache.get(schoolId);
    if (c && c.vence > Date.now()) return armarEstado(schoolId, c.filas, ahora);
    try {
        const filas = await leerFilas(schoolId);
        const estado = armarEstado(schoolId, filas, ahora);
        cache.set(schoolId, { estado, filas, vence: Date.now() + TTL_MS });
        return estado;
    } catch (err: any) {
        console.warn('[bot-ofertas] no se pudo leer la configuración de ofertas', { schoolId, err: err?.message ?? err });
        if (c) return armarEstado(schoolId, c.filas, ahora);
        return estadoCerrado(schoolId, ahora);
    }
}

/** ¿Se puede ofrecer la clase de prueba HOY? Nunca lanza (falla cerrado). */
export async function claseDePruebaDisponible(schoolId: string, ahora: number = Date.now()): Promise<boolean> {
    return (await estadoDeOfertas(schoolId, ahora)).claseDePrueba.disponible;
}

// ─── Filtros para lo que pide la persona (puros) ────────────────────────────

/** Género pedido en un texto libre ('convocatoria femenina de mayores' → femenino). */
export function detectarGenero(texto: string): Exclude<GeneroOferta, 'mixto'> | null {
    const t = texto.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
    // (2026-11-30) «mi hija» / «mi hijo» también dicen el género, pero SOLO si es el deportista («para mi hija», «mi
    // hija tiene 9 / nació / es de / quiere jugar»): «mi hija me recomendó» lo dice otra persona (B1, auditoría 2).
    const fem = /\b(femenin\w*|mujer(es)?|nina(s)?|chicas|damas|ellas)\b/.test(t) || hijoDeportista('a').test(t);
    const mas = /\b(masculin\w*|hombre(s)?|nino(s)?|chicos|varon(es)?|caballeros)\b/.test(t) || hijoDeportista('o').test(t);
    if (fem && !mas) return 'femenino';
    if (mas && !fem) return 'masculino';
    return null;
}

/**
 * (Auditoría 2) Solo frases donde el hijo o la hija ES el deportista: «para mi hija», «inscribir a mi hija», «mi hija
 * tiene / nació / es de / quiere jugar». «Mi hija me recomendó», «a mi hijo le dije que yo quiero jugar» o «hija de 9»
 * no dicen el género de quien va a jugar.
 */
function hijoDeportista(g: 'a' | 'o'): RegExp {
    const h = g === 'a' ? 'hija' : 'hijo';
    return new RegExp(`\\b(para|inscribir a|inscribirl[ao]s? a|matricular a) (mi|nuestr[oa]) ${h}\\b`
        + `|\\b(mi|nuestr[oa]) ${h} (tiene|nacio|es de|es del|quiere jugar|quiere entrenar|quiere entrar|quiere inscribirse)\\b`);
}

/** Deja solo las sesiones (y ofertas) que sirven para ese género. Mixto sirve a ambos. */
export function filtrarPorGenero(ofertas: OfertaBot[], genero: Exclude<GeneroOferta, 'mixto'> | null): OfertaBot[] {
    if (!genero) return ofertas;
    const sirve = (g: GeneroOferta | null) => !g || g === 'mixto' || g === genero;
    // Se decide ANTES de recortar sesiones: una oferta sin sesiones (opcionales)
    // y sin género, o mixta, también sirve.
    return ofertas
        .filter((o) => sirve(o.genero)
            && (o.sesiones.length === 0 || o.genero === genero || o.sesiones.some((s) => sirve(s.genero))))
        .map((o) => ({ ...o, sesiones: o.sesiones.filter((s) => sirve(s.genero)) }));
}

// ─── Textos (andamiaje; el contenido sale de la base) ───────────────────────

const ETIQUETA_GENERO: Record<GeneroOferta, string> = { femenino: 'femenino', masculino: 'masculino', mixto: 'mixto' };

/**
 * Líneas «• fechas, horas · lugar · género · público» agrupando sesiones iguales en distintas fechas.
 * `omitirLugar`: el lugar va una sola vez aparte (todas las sesiones son en el mismo sitio).
 */
export function lineasDeSesiones(sesiones: SesionOferta[], hoy?: string, op: { omitirLugar?: boolean } = {}): string[] {
    const grupos = new Map<string, { s: SesionOferta; fechas: string[] }>();
    for (const s0 of sesiones) {
        const s = op.omitirLugar ? { ...s0, lugar: null } : s0;
        const k = [s.horaInicio, s.horaFin, s.lugar, s.genero, s.publico, s.notas].join('|');
        const g = grupos.get(k);
        if (g) g.fechas.push(s.fecha);
        else grupos.set(k, { s, fechas: [s.fecha] });
    }
    return [...grupos.values()]
        .sort((a, b) => (a.fechas[0] + a.s.horaInicio).localeCompare(b.fechas[0] + b.s.horaInicio))
        .map(({ s, fechas }) => {
            const extras = [
                s.lugar,
                s.genero && s.genero !== 'mixto' ? ETIQUETA_GENERO[s.genero] : null,
                s.publico,
                s.notas,
            ].filter(Boolean);
            return `• ${fechasLegibles(fechas, hoy)}, ${rangoLegible(s.horaInicio, s.horaFin)}`
                + (extras.length ? ` · ${extras.join(' · ')}` : '');
        });
}

/**
 * (2026-12-04, club Monster) «Solo convocatorias»: mientras haya convocatorias con sesiones por venir, la respuesta a
 * «¿hay entreno hoy? / ¿cuál es el horario?» es SOLO el calendario de las convocatorias, nunca el horario semanal de
 * los equipos. Pura. null si no hay ninguna convocatoria con sesiones por venir (entonces manda el horario de siempre).
 */
export function textoHorariosSoloConvocatorias(estado: Pick<EstadoOfertas, 'hoy' | 'ofertas'>, nombreEscuela?: string | null): string | null {
    const conv = estado.ofertas.filter((o) => o.tipo === 'convocatoria' && o.sesiones.length > 0);
    if (!conv.length) return null;
    const deHoy = conv.flatMap((o) => o.sesiones.filter((s) => s.fecha === estado.hoy).map((s) => ({ o, s })));
    const lineasHoy = deHoy.map(({ o, s }) => `• ${o.titulo}: ${rangoLegible(s.horaInicio, s.horaFin)}${s.lugar ? ` · ${s.lugar}` : ''}`);
    const hoyTexto = lineasHoy.length ? `Hoy *${fechaLegible(estado.hoy, estado.hoy)}* hay convocatoria:\n${lineasHoy.join('\n')}` : '';
    const bloques = conv.map((o) => {
        const lugar = lugarComun(o.sesiones);
        const lineas = lineasDeSesiones(o.sesiones, estado.hoy, { omitirLugar: Boolean(lugar) });
        return [`*${o.titulo}*${lugar ? ` · ${lugar}` : ''}`, ...lineas].join('\n');
    });
    return [
        `Por ahora los únicos horarios son los de las *convocatorias${nombreEscuela ? ` de ${nombreEscuela}` : ''}*:`,
        hoyTexto,
        bloques.join('\n\n'),
        'Si hay un cambio de última hora, la escuela lo avisa por aquí.',
    ].filter(Boolean).join('\n\n');
}

/** El lugar si TODAS las sesiones son en el mismo sitio (y lo tienen); si no, null. */
function lugarComun(sesiones: SesionOferta[]): string | null {
    const lugares = new Set(sesiones.map((s) => (s.lugar ?? '').trim()));
    const unico = lugares.size === 1 ? [...lugares][0] : '';
    return unico || null;
}

/**
 * Bloque de UNA oferta para WhatsApp (formato con *negritas*).
 *   - Con `descripcion` (la escuela escribió su texto): descripción, «*Fechas y
 *     horarios:*» con las sesiones que no han pasado, «*Lugar:*» si es uno solo,
 *     y el cierre (`cta`) — el texto de la escuela tal cual, con fechas vivas.
 *   - Sin ella: título, sede · público y las sesiones (formato corto).
 */
export function textoDeOferta(
    o: OfertaBot, hoy?: string,
    /** Descuento de la promoción y el momento (por defecto, ahora): dentro de la ventana va la línea con el descuento. */
    op: { descuentoPromo?: DescuentoPromo | null; ahora?: Date | number } = {},
): string {
    const monto = o.requierePago && o.valor != null ? o.valor.toLocaleString('es-CO') : null;
    // Si el texto de la escuela ya dice el monto («$145.000»), no se repite la línea genérica.
    // Con bordes de dígito: «$145.000» no cuenta como «45.000».
    const reMonto = monto != null ? new RegExp(`(?<![\\d.])${monto.replace(/\./g, '\\.')}(?![.,]?\\d)`) : null;
    const montoEnTexto = reMonto != null && [o.descripcion, o.cta].some((t) => reMonto.test(t ?? ''));
    const promo = { descuentoPromo: op.descuentoPromo ?? null, hoy };
    const ahora = op.ahora ?? Date.now();
    // Con la promo en su ventana la línea va siempre (aunque el texto ya diga el valor de lista).
    const pago = monto != null && promoAplicaEn(promo, ahora) ? lineaDeValor(o.valor!, promo, ahora)
        : monto != null && !montoEnTexto ? `Valor: $${monto}` : '';
    if (o.descripcion?.trim()) {
        const lugar = lugarComun(o.sesiones);
        const lineas = lineasDeSesiones(o.sesiones, hoy, { omitirLugar: Boolean(lugar) });
        return [
            o.descripcion.trim(),
            lineas.length ? `*Fechas y horarios:*\n${lineas.join('\n')}` : '',
            lugar ? `*Lugar:* ${lugar}.` : '',
            pago,
            (o.cta ?? '').trim(),
        ].filter(Boolean).join('\n\n');
    }
    const cabecera = [`*${o.titulo}*`];
    const sub = [o.sede, o.publico].filter(Boolean).join(' · ');
    if (sub) cabecera.push(sub);
    const lineas = lineasDeSesiones(o.sesiones, hoy);
    return [...cabecera, ...lineas, ...(pago ? [pago] : [])].join('\n');
}

/**
 * Varias ofertas en un mensaje: cada bloque; los «cómo inscribirse» de las ofertas
 * en formato corto van una sola vez al final (las de texto propio traen su cierre),
 * y la nota común de la escuela si se pide. null si no hay ofertas.
 */
export function textoDeOfertas(
    ofertas: OfertaBot[], estado: Pick<EstadoOfertas, 'hoy' | 'notaOfertas' | 'descuentoPromo'>,
    op: { conNota?: boolean; ahora?: Date | number } = {},
): string | null {
    if (!ofertas.length) return null;
    const bloques = ofertas.map((o) => textoDeOferta(o, estado.hoy, { descuentoPromo: estado.descuentoPromo ?? null, ahora: op.ahora }));
    const ctas = [...new Set(ofertas.filter((o) => !o.descripcion?.trim()).map((o) => o.cta).filter(Boolean))] as string[];
    const nota = op.conNota && estado.notaOfertas ? [estado.notaOfertas] : [];
    return [bloques.join('\n\n'), ...ctas, ...nota].join('\n\n');
}

/**
 * Mensaje determinista con las ofertas vigentes (filtradas por tipo/género) para
 * mandarle a la persona. null si no queda ninguna.
 */
export function textoOfertasParaPersona(
    estado: EstadoOfertas,
    opciones: { tipo?: TipoOferta; genero?: Exclude<GeneroOferta, 'mixto'> | null; conNota?: boolean } = {},
): string | null {
    let ofertas = estado.ofertas;
    if (opciones.tipo) ofertas = ofertas.filter((o) => o.tipo === opciones.tipo);
    ofertas = filtrarPorGenero(ofertas, opciones.genero ?? null);
    return textoDeOfertas(ofertas, estado, { conNota: opciones.conNota });
}

// ─── Elegir la oferta por los datos de la persona (puro) ───────────────────

export interface DatosDePersona {
    /** Año de nacimiento (escrito, o calculado de «tengo 15 años»). */
    anio: number | null;
    genero: Exclude<GeneroOferta, 'mixto'> | null;
    /** true = contó clubes/torneos; false = dijo que no tiene; null = no dijo. */
    trayectoria: boolean | null;
}

const SIN_TRAYECTORIA = /\b(ningun[oa]?|nunca|no (he|ha|hemos) (jugado|entrenado|estado|participado)|sin experiencia|no tengo (experiencia|trayectoria)|principiante|desde cero|apenas (empiezo|empieza|voy a empezar)|no juego)\b/;
const CON_TRAYECTORIA = /\b(club(es)?|torneos?|ligas?|seleccion(es)?|campeonatos?|superliga|intercolegiad\w*|interclubes|departamental(es)?|nacional(es)?|juegos (nacionales|departamentales|intercolegiados|supérate|superate)|equipo de (la|el|mi) (universidad|colegio|empresa))\b/;

/** Año de nacimiento, género y trayectoria a partir de lo que respondió. Pura. */
export function datosDeRespuesta(texto: string, hoy: string): DatosDePersona {
    const t = String(texto ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
    const anioHoy = Number(hoy.slice(0, 4));
    // El año de nacimiento es el MÁS ANTIGUO plausible (los torneos suelen ser recientes).
    const anios = [...t.matchAll(/\b(19[4-9]\d|20\d\d)\b/g)].map((m) => Number(m[1]))
        .filter((a) => a >= 1940 && a <= anioHoy - 3);
    let anio: number | null = anios.length ? Math.min(...anios) : null;
    if (anio == null) {
        // «tengo 15 años» es edad; «llevo 4 años jugando» / «hace 6 años» no.
        const edad = t.match(/(?<!\b(?:hace|llev\w+|durante)\s+(?:mas de\s+)?)\b(\d{1,2})\s*anos?\b/);
        const n = edad ? Number(edad[1]) : NaN;
        if (n >= 3 && n <= 80) anio = anioHoy - n;
    }
    const trayectoria = SIN_TRAYECTORIA.test(t) ? false : CON_TRAYECTORIA.test(t) ? true : null;
    return { anio, genero: detectarGenero(String(texto ?? '')), trayectoria };
}

/** Rango [min, max] de años que nombra un texto («Nacidos en 2013 y 2014»); null si no nombra años. */
export function aniosEnTexto(texto: string | null | undefined): [number, number] | null {
    const anios = [...String(texto ?? '').matchAll(/\b(19\d\d|20\d\d)\b/g)].map((m) => Number(m[1]));
    return anios.length ? [Math.min(...anios), Math.max(...anios)] : null;
}

/**
 * La(s) oferta(s) que le aplican, con solo las sesiones de su género y de su año
 * (si la sesión nombra años). Reglas (criterios de cada oferta, de la base):
 *   1. género (mixto o sin género sirven a todos);
 *   2. año de nacimiento dentro de `anioDesde..anioHasta` (si se sabe el año);
 *   3. `requiereTrayectoria`: solo si contó trayectoria; si califica para alguna
 *      así, se le mandan SOLO esas («si por sus datos aplica a mayores»).
 * Si nada aplica, todas las de su género (que la escuela decida). Pura.
 */
export function elegirOfertas(
    estado: Pick<EstadoOfertas, 'ofertas'> & Partial<Pick<EstadoOfertas, 'edadesOfertas'>>, datos: DatosDePersona,
    /** Con `hoy` y el límite de edad que la escuela configuró (`edadesOfertas`), fuera de él no aplica ninguna. */
    hoy?: string,
): { ofertas: OfertaBot[]; porDatos: boolean } {
    const base = filtrarPorGenero(estado.ofertas, datos.genero);
    const anio = datos.anio;
    // (2026-11-30, Monster) Con el año conocido y ninguna oferta para él: NINGUNA (antes, todas las de su género:
    // a 1970, «tengo 51 años», 2023 o «tiene 3 años» se les mostraban las tres convocatorias). El límite de edad,
    // solo si la escuela lo configuró (M4); si no, los rangos de cada oferta (abajo).
    if (anio != null && hoy && fueraDeEdades(estado.edadesOfertas, anio, hoy)) return { ofertas: [], porDatos: true };
    const conAnio = base
        .filter((o) => anio == null
            || ((o.anioDesde == null || anio >= o.anioDesde) && (o.anioHasta == null || anio <= o.anioHasta)))
        .map((o) => {
            if (anio == null) return o;
            const sesiones = o.sesiones.filter((s) => {
                const r = aniosEnTexto(s.publico);
                return !r || (anio >= r[0] && anio <= r[1]);
            });
            return { ...o, sesiones };
        })
        .filter((o) => o.sesiones.length > 0 || !estado.ofertas.find((x) => x.id === o.id)?.sesiones.length);
    // Con el año conocido, primero las ofertas hechas para su edad (tienen rango) y después las generales.
    const porEdad = (xs: OfertaBot[]) => anio == null ? xs
        : [...xs].sort((a, b) => Number(b.anioDesde != null || b.anioHasta != null) - Number(a.anioDesde != null || a.anioHasta != null));
    const competitivas = conAnio.filter((o) => o.requiereTrayectoria && datos.trayectoria === true);
    if (competitivas.length) return { ofertas: porEdad(competitivas), porDatos: true };
    const resto = conAnio.filter((o) => !o.requiereTrayectoria);
    if (resto.length) return { ofertas: porEdad(resto), porDatos: true };
    if (anio != null && !conAnio.length && base.length) return { ofertas: [], porDatos: true };
    return { ofertas: base, porDatos: false };
}

// ─── Conversación guiada, una pregunta a la vez (puro) ──────────────────────
//
// La interfaz (botones, listas, estado) vive en quien conversa (la puerta del
// desconocido, el embudo); aquí solo QUÉ preguntar y con qué opciones, sacado de
// las ofertas de la escuela. Los textos de pregunta son andamiaje.

export type PasoOferta = 'genero' | 'anio' | 'trayectoria' | 'detalle' | 'sede' | 'lista';

export interface DatosOferta {
    genero: Exclude<GeneroOferta, 'mixto'> | null;
    /** Año de nacimiento representativo del rango elegido. */
    anio: number | null;
    trayectoria: boolean | null;
    /** Texto libre: clubes, torneos, posición (para la escuela). */
    detalle: string | null;
    sede: string | null;
    nombre?: string | null;
}

export interface OpcionOferta { id: string; titulo: string; descripcion?: string }

export interface PreguntaDeOferta {
    paso: PasoOferta;
    /**
     * (2026-11-30) 'lista' sin ofertas porque su año de nacimiento queda fuera de las edades de las convocatorias
     * (4–50 años) o de las de cada oferta: se le dice claro, nunca se le invita a una que no le aplica.
     */
    fueraDeRango?: boolean;
    /** La pregunta (vacía en 'lista'). */
    texto: string;
    /** Botones/filas; [] en 'detalle' (texto libre) y en 'lista'. */
    opciones: OpcionOferta[];
    /** Las ofertas que van quedando (las finales en 'lista'). */
    ofertas: OfertaBot[];
}

export const ID_OFERTA = {
    INSCRIBIRME: 'of_inscribirme',
    EVALUACION: 'of_evaluacion',
    PERSONA: 'of_persona',
    /** (2026-12-01) «Cómo pagar» a la vista en el cierre de la convocatoria. */
    COMO_PAGAR: 'of_como_pagar',
} as const;

export const DATOS_OFERTA_VACIOS: DatosOferta = { genero: null, anio: null, trayectoria: null, detalle: null, sede: null, nombre: null };

const slug = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);

/** Primer párrafo de las preguntas de la escuela, para abrir la conversación. */
export function introDeOfertas(estado: Pick<EstadoOfertas, 'preguntasOfertas'>): string | null {
    const p = (estado.preguntasOfertas ?? '').split(/\n\s*\n/)[0]?.trim();
    return p || null;
}

/** Rangos de año de nacimiento para elegir, sacados de las ofertas (sesiones y criterios). Del más joven al mayor. */
export function rangosDeAnio(ofertas: OfertaBot[], hoy: string): { desde: number | null; hasta: number | null }[] {
    const anioHoy = Number(hoy.slice(0, 4));
    const tramos = new Map<string, { desde: number | null; hasta: number | null }>();
    for (const o of ofertas) {
        for (const s of o.sesiones) {
            const r = aniosEnTexto(s.publico);
            if (r) tramos.set(`${r[0]}-${r[1]}`, { desde: r[0], hasta: r[1] });
        }
    }
    const cubiertos = [...tramos.values()];
    const minCub = cubiertos.length ? Math.min(...cubiertos.map((t) => t.desde!)) : null;
    const maxCub = cubiertos.length ? Math.max(...cubiertos.map((t) => t.hasta!)) : null;
    for (const o of ofertas) {
        // Criterio de la oferta que no está cubierto por las sesiones: un tramo abierto.
        if (o.anioHasta != null && (minCub == null || o.anioHasta < minCub)) tramos.set(`-${o.anioHasta}`, { desde: null, hasta: o.anioHasta });
        if (o.anioDesde != null && (maxCub == null || o.anioDesde > maxCub)) tramos.set(`${o.anioDesde}-`, { desde: o.anioDesde, hasta: null });
    }
    const sinTope = ofertas.some((o) => o.anioDesde == null && !o.sesiones.some((s) => aniosEnTexto(s.publico)));
    if (sinTope && minCub != null && ![...tramos.values()].some((t) => t.desde == null)) {
        tramos.set(`-${minCub - 1}`, { desde: null, hasta: minCub - 1 });
    }
    if (sinTope && maxCub != null && maxCub + 1 <= anioHoy - 4 && ![...tramos.values()].some((t) => t.hasta == null)) {
        tramos.set(`${maxCub + 1}-`, { desde: maxCub + 1, hasta: null });
    }
    // (Auditoría 3) Nunca dos «X o antes» (ni dos «X o después»): queda uno, el más amplio (el año abierto pide el
    // exacto después, y con él se filtran las ofertas).
    const abiertosAbajo = [...tramos.entries()].filter(([, t]) => t.desde == null);
    if (abiertosAbajo.length > 1) {
        const tope = Math.max(...abiertosAbajo.map(([, t]) => t.hasta!));
        for (const [k, t] of abiertosAbajo) if (t.hasta !== tope) tramos.delete(k);
    }
    const abiertosArriba = [...tramos.entries()].filter(([, t]) => t.hasta == null);
    if (abiertosArriba.length > 1) {
        const piso = Math.min(...abiertosArriba.map(([, t]) => t.desde!));
        for (const [k, t] of abiertosArriba) if (t.desde !== piso) tramos.delete(k);
    }
    return [...tramos.values()]
        .sort((a, b) => (b.hasta ?? 9999) - (a.hasta ?? 9999))
        .slice(0, 10);
}

function tituloDeRango(r: { desde: number | null; hasta: number | null }): string {
    if (r.desde == null) return `${r.hasta} o antes`;
    if (r.hasta == null) return `${r.desde} o después`;
    return r.desde === r.hasta ? String(r.desde) : `${r.desde} a ${r.hasta}`;
}

function idDeRango(r: { desde: number | null; hasta: number | null }): string {
    return `of_a_${r.desde ?? 'x'}_${r.hasta ?? 'x'}`;
}

/** Sedes distintas (no vacías) de unas ofertas. */
function sedesDe(ofertas: OfertaBot[]): string[] {
    return [...new Set(ofertas.map((o) => (o.sede ?? '').trim()).filter(Boolean))];
}

const mismaSede = (a: string, b: string) => slug(a) === slug(b) || slug(a).includes(slug(b)) || slug(b).includes(slug(a));

/**
 * Qué preguntar ahora, según lo que ya se sabe y lo que hace falta para llegar a
 * UNA oferta (o pocas). Orden: género → año → trayectoria (solo si una oferta que
 * la exige le puede aplicar) → detalle (si dijo que sí) → sede (si quedan ofertas
 * de sedes distintas) → 'lista'. Solo pregunta lo que distingue entre ofertas.
 */
export function siguientePreguntaOferta(
    estado: Pick<EstadoOfertas, 'ofertas' | 'hoy'> & Partial<Pick<EstadoOfertas, 'edadesOfertas'>>, datos: DatosOferta,
): PreguntaDeOferta {
    const todas = estado.ofertas;
    const edades = estado.edadesOfertas ?? null;
    // (2026-11-30) «Tengo 55 años»: si su año no tiene ninguna oferta (de ningún género), se le dice de una vez.
    if (datos.anio != null && !anioConOferta(todas, datos.anio, estado.hoy, edades)) {
        return { paso: 'lista', texto: '', opciones: [], ofertas: [], fueraDeRango: true };
    }
    const hayGenero = todas.some((o) => (o.genero && o.genero !== 'mixto') || o.sesiones.some((s) => s.genero && s.genero !== 'mixto'));
    if (datos.genero == null && hayGenero) {
        return {
            paso: 'genero', texto: '¿La convocatoria es para *femenino* o *masculino*?',
            opciones: [{ id: 'of_g_femenino', titulo: 'Femenino' }, { id: 'of_g_masculino', titulo: 'Masculino' }],
            ofertas: todas,
        };
    }
    const porGenero = filtrarPorGenero(todas, datos.genero);
    const hayAnios = porGenero.some((o) => o.anioDesde != null || o.anioHasta != null || o.sesiones.some((s) => aniosEnTexto(s.publico)));
    if (datos.anio == null && hayAnios) {
        return {
            paso: 'anio', texto: '¿En qué año nació el deportista? 🎂',
            opciones: rangosDeAnio(porGenero, estado.hoy).map((r) => ({ id: idDeRango(r), titulo: tituloDeRango(r) })),
            ofertas: porGenero,
        };
    }
    // (2026-11-30) Año fuera de los rangos de todas las ofertas de su género: no hay convocatoria para él.
    if (datos.anio != null && !anioConOferta(porGenero, datos.anio, estado.hoy, edades)) {
        return { paso: 'lista', texto: '', opciones: [], ofertas: [], fueraDeRango: true };
    }
    // ¿Alguna oferta que exige trayectoria le aplica por género y año?
    const conTrayectoria = elegirOfertas({ ofertas: porGenero }, { anio: datos.anio, genero: datos.genero, trayectoria: true })
        .ofertas.some((o) => o.requiereTrayectoria);
    if (datos.trayectoria == null && conTrayectoria) {
        return {
            paso: 'trayectoria', texto: '¿Ha entrenado en algún club o jugado torneos?',
            opciones: [{ id: 'of_t_si', titulo: 'Sí' }, { id: 'of_t_no', titulo: 'No' }],
            ofertas: porGenero,
        };
    }
    if (datos.trayectoria === true && conTrayectoria && datos.detalle == null) {
        return {
            paso: 'detalle', texto: '¡Genial! 🙌 Cuéntame en qué clubes o torneos ha jugado y en qué posición juega.',
            opciones: [], ofertas: porGenero,
        };
    }
    let elegidas = elegirOfertas({ ofertas: porGenero }, { anio: datos.anio, genero: datos.genero, trayectoria: datos.trayectoria }).ofertas;
    const sedes = sedesDe(elegidas);
    if (datos.sede) {
        const enSede = elegidas.filter((o) => o.sede && mismaSede(o.sede, datos.sede!));
        if (enSede.length) elegidas = enSede;
    } else if (elegidas.length > 1 && sedes.length > 1) {
        return {
            paso: 'sede', texto: '¿Qué sede te queda mejor? 📍',
            opciones: sedes.map((s) => ({ id: `of_s_${slug(s)}`, titulo: s.slice(0, 24) })),
            ofertas: elegidas,
        };
    }
    return { paso: 'lista', texto: '', opciones: [], ofertas: elegidas };
}

/**
 * Lo que respondió (botón o texto) aplicado a los datos. null = no se entendió
 * (la interfaz repregunta una vez y luego pasa a la escuela). Pura.
 */
export function aplicarRespuestaOferta(
    pregunta: PreguntaDeOferta, datos: DatosOferta, r: { botonId?: string | null; texto?: string | null }, hoy: string,
): DatosOferta | null {
    const id = r.botonId ?? '';
    const texto = String(r.texto ?? '').trim();
    const t = texto.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
    switch (pregunta.paso) {
        case 'genero': {
            if (id === 'of_g_femenino') return { ...datos, genero: 'femenino' };
            if (id === 'of_g_masculino') return { ...datos, genero: 'masculino' };
            const g = texto ? detectarGenero(texto) : null;
            return g ? { ...datos, genero: g } : null;
        }
        case 'anio': {
            const m = id.match(/^of_a_(\d+|x)_(\d+|x)$/);
            if (m) {
                const desde = m[1] === 'x' ? null : Number(m[1]);
                const hasta = m[2] === 'x' ? null : Number(m[2]);
                return { ...datos, anio: hasta ?? desde };
            }
            // También la fila elegida por su título («2013 a 2014») o un año/edad escrito.
            const fila = pregunta.opciones.find((o) => o.titulo.toLowerCase() === t);
            if (fila) return aplicarRespuestaOferta(pregunta, datos, { botonId: fila.id }, hoy);
            // (Auditoría 2) La respuesta directa a «¿en qué año nació?»: UN año («2015», «en el 2015», «nació en 2015»,
            // «del 15»). Dos años distintos o solo una edad: null (quien llama pregunta con cuál seguir o el año exacto).
            const d = texto ? datosDeTextoLibre(texto, hoy, [], { respuestaAlAnio: true }) : null;
            return d?.anio != null ? { ...datos, anio: d.anio, genero: datos.genero ?? d.genero ?? null } : null;
        }
        case 'trayectoria': {
            if (id === 'of_t_si') return { ...datos, trayectoria: true };
            if (id === 'of_t_no') return { ...datos, trayectoria: false };
            if (/^(si|sii+|claro|obvio|si señor|si senor|afirmativo)\b/.test(t)) return { ...datos, trayectoria: true };
            if (/^(no|nop|nunca|ninguno|ninguna)\b/.test(t)) return { ...datos, trayectoria: false };
            const d = texto ? datosDeRespuesta(texto, hoy) : null;
            if (d?.trayectoria != null) {
                // Si ya contó dónde jugó, eso es el detalle: no se le vuelve a preguntar.
                return { ...datos, trayectoria: d.trayectoria, detalle: d.trayectoria ? texto.slice(0, 300) : datos.detalle };
            }
            return null;
        }
        case 'detalle':
            return texto ? { ...datos, detalle: texto.slice(0, 300) } : null;
        case 'sede': {
            const op = pregunta.opciones.find((o) => o.id === id)
                ?? pregunta.opciones.find((o) => texto && (mismaSede(o.titulo, texto) || t.includes(slug(o.titulo).replace(/_/g, ' '))));
            if (!op) return null;
            const sede = sedesDe(pregunta.ofertas).find((s) => mismaSede(s, op.titulo)) ?? op.titulo;
            return { ...datos, sede };
        }
        default:
            return datos;
    }
}

// ─── Edades y datos dichos en texto libre (2026-11-30, Monster: el bot no era fluido) ─────

/** Edad (en años) que cumple en el año de `hoy` quien nació en `anio`. Pura. */
export function edadEnElAnio(anio: number, hoy: string): number {
    return Number(hoy.slice(0, 4)) - anio;
}

/**
 * ¿Queda fuera del límite de edad que la escuela configuró? Sin límite configurado, nunca (M4, 2026-11-30: antes
 * era 4–50 fijo para TODAS las escuelas; Monster lo tiene en los rangos de sus ofertas, 1976–2022). Pura.
 */
export function fueraDeEdades(
    edades: { min: number | null; max: number | null } | null | undefined, anio: number, hoy: string,
): boolean {
    if (!edades) return false;
    const edad = edadEnElAnio(anio, hoy);
    return (edades.min != null && edad < edades.min) || (edades.max != null && edad > edades.max);
}

/**
 * ¿Alguna oferta le sirve a quien nació en `anio`? Fuera del límite de edad de la escuela (si lo configuró), no.
 * Dentro, la oferta lo admite por su rango (`anioDesde..anioHasta`) y, si sus sesiones nombran años, alguna sesión
 * es para su año. Pura.
 */
export function anioConOferta(
    ofertas: OfertaBot[], anio: number, hoy: string, edades: EstadoOfertas['edadesOfertas'] = null,
): boolean {
    if (fueraDeEdades(edades, anio, hoy)) return false;
    return ofertas.some((o) => (o.anioDesde == null || anio >= o.anioDesde) && (o.anioHasta == null || anio <= o.anioHasta)
        && (!o.sesiones.length || o.sesiones.some((s) => {
            const r = aniosEnTexto(s.publico);
            return !r || (anio >= r[0] && anio <= r[1]);
        })));
}

/**
 * Mensaje claro para quien no tiene convocatoria por su año: el de la escuela si lo escribió; si configuró un
 * límite de edad y queda fuera, ese límite; si no, uno genérico SIN cifras (M4: nunca «4 a 50» si nadie lo
 * escribió). Pura.
 */
export function mensajeSinOfertaPorEdad(
    estado: Pick<EstadoOfertas, 'mensajeSinOfertas' | 'hoy'> & Partial<Pick<EstadoOfertas, 'edadesOfertas'>>, anio: number | null,
): string {
    const propio = (estado.mensajeSinOfertas ?? '').trim();
    if (propio) return propio;
    const e = estado.edadesOfertas;
    const fuera = anio != null && e?.min != null && e?.max != null && fueraDeEdades(e, anio, estado.hoy);
    return (fuera
        ? `Las convocatorias son para deportistas de ${e!.min} a ${e!.max} años, así que por ahora no hay una para nacidos en ${anio} 🙏`
        : `Por ahora no tenemos una convocatoria para nacidos en ${anio ?? 'ese año'} 🙏`)
        + '\n\nLe pasé tu mensaje a la escuela para que te cuente si hay otra opción.';
}

// ─── Año y edad dichos por la persona (2026-11-30, auditoría 2: ANTE LA DUDA, PREGUNTAR) ───────────────────────
//
// La primera versión infería el año de cualquier texto con anclas cada vez más finas («es del», «la niña de», «para
// los nacidos en»…) y cada auditoría encontró contraejemplos («el torneo 2025», «la categoría 2012», «¿hay
// convocatorias para 2026?», «tengo 30 años y mi hijo 9»). Ahora se infiere poco y se confirma:
//  - RESPUESTA DIRECTA a «¿en qué año nació?» (`respuestaAlAnio`): un único año de 4 dígitos (o «del 15», «2k15») se
//    toma; dos años distintos son DOS deportistas (quien llama pregunta con cuál seguir).
//  - TEXTO LIBRE: solo un año pegado a «nació / nacida / nacido / nací / año de nacimiento», y nunca si el mensaje
//    habla de torneo, categoría, temporada, «convocatoria(s) para», «juega con» o «entrena con».
//  - EDAD («tiene 9 años», «tengo 51 años»): se devuelve aparte (`edad`); quien llama solo la usa cuando queda
//    claramente fuera de TODAS las ofertas de la escuela (`anioPorEdad`). Si no, pregunta el año exacto.

const POSICIONES = /\b(armador(a)?|colocador(a)?|punta|puntas|central(es)?|libero|opuest[oa]|receptor(a)?|atacante|levantador(a)?)\b/;
const sinTildes = (t: string) => String(t ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** Palabra de nacimiento («nació», «nacida», «nací», «año de nacimiento»). */
const PALABRA_NACIMIENTO = /\b(naci|nacio|nacida|nacido|nacidas|nacidos|nacimiento)\b/g;
/** Contexto que hace que ningún año del mensaje sea de nacimiento (texto libre). */
const CONTEXTO_SIN_NACIMIENTO = /\b(torneo\w*|campeonato\w*|categoria\w*|temporada\w*|convocatorias? (para|de|del)|(juega|juegan|jugo|jugaba|entrena|entrenan|entreno|entrenaba) con|liga\w*|copa|festival\w*|intercolegiad\w*)\b/;
/** Corrección explícita: entre varios años, vale el último no negado. */
const MARCA_CORRECCION = /\b(perdon|corrijo|corrige|me equivoque|mejor dicho|en realidad|quise decir|digo)\b/;
/** Lo que va antes de un año y lo vuelve un año que NO es de nacimiento, aun en la respuesta directa. */
const ANTES_NO_NACIMIENTO = /(?:\bdesde|\bhasta|\bhace|\btorneo\w*|\bcampeonato\w*|\bliga\w*|\btemporada\w*|\bcategoria\w*|\bsub|\bcopa|\bfestival|\bintercolegiad\w*|\bconvocatorias?(?:\s+(?:de|del|para))?|\bpara(?:\s+(?:el|la|los|las))?)\s+(?:(?:el|del?|ano)\s+)?$/;
/** Una pregunta (cuándo, cuánto, dónde, hay, a qué hora…): en la respuesta directa, un año suelto ya no se toma. */
const ES_PREGUNTA = /\b(cuando|cuanto|cuanta|cuantos|donde|hay|horario|horarios|a que hora|que dia|que dias|puede|pueden|aplica)\b/;

interface AnioEnTexto { anio: number; inicio: number; negado: boolean; antes: string }

/** Los años (1940..hoy) de un texto ya sin tildes, con su posición y si van negados («no 2016», «no es 2016»). */
function aniosConPosicion(t: string, anioHoy: number): AnioEnTexto[] {
    const out: AnioEnTexto[] = [];
    for (const m of t.matchAll(/(\bno\s+(?:es\s+|era\s+|fue\s+)?(?:el\s+|del\s+|en\s+)?)?\b(19[4-9]\d|20\d\d)\b/g)) {
        const a = Number(m[2]);
        if (a < 1940 || a > anioHoy) continue;
        const inicio = (m.index ?? 0) + m[0].length - m[2].length;
        out.push({ anio: a, inicio, negado: !!m[1], antes: t.slice(Math.max(0, inicio - 40), inicio) });
    }
    return out;
}

/** ¿El año va pegado a una palabra de nacimiento (mismo tramo, sin otro año ni punto en medio, ≤ 30 caracteres)? */
function pegadoANacimiento(t: string, a: AnioEnTexto): boolean {
    const previo = t.slice(Math.max(0, a.inicio - 45), a.inicio);
    let ultimo = -1;
    for (const m of previo.matchAll(PALABRA_NACIMIENTO)) ultimo = (m.index ?? 0) + m[0].length;
    if (ultimo < 0) return false;
    const entre = previo.slice(ultimo);
    return entre.length <= 30 && !/[.!?;]|(19|20)\d\d/.test(entre.replace(/\d{1,2}[/.-]\d{1,2}[/.-]$/, ''));
}

/** «del 15», «el 15», «año 15», «2k15»: el año de 2 dígitos, si no es ambiguo (1940..hoy, un solo siglo posible). */
function anioDeDosDigitos(t: string, anioHoy: number): number | null {
    const m = t.match(/\b2k(\d{2})\b/) ?? t.match(/\b(?:del|el|ano|en el)\s+(\d{2})\b(?!\s*(?:de\s+[a-z]|[/.-]\d|anos?\b|anitos?\b))/);
    if (!m) return null;
    const yy = Number(m[1]);
    const opciones = [2000 + yy, 1900 + yy].filter((a) => a >= 1940 && a <= anioHoy);
    return opciones.length === 1 ? opciones[0] : null;
}

/**
 * Años de NACIMIENTO de un texto, sin repetir, en orden. Texto libre: solo los pegados a «nació / nacida / nací / año
 * de nacimiento», y ninguno si el mensaje habla de torneo, categoría, temporada, «convocatoria(s) para», «juega con»
 * o «entrena con». Respuesta directa (`respuestaAlAnio`): además cualquier año que no sea de trayectoria («desde
 * 2018», «el torneo 2025», «para 2026»), y «del 15» / «2k15»; si el mensaje es una pregunta, solo los pegados a
 * «nació». Con una corrección («perdón», «me equivoqué») vale el último. Los negados nunca. Pura.
 */
export function aniosDeNacimiento(texto: string | null | undefined, hoy: string, o: { respuestaAlAnio?: boolean } = {}): number[] {
    const t = sinTildes(String(texto ?? ''));
    if (!t.trim()) return [];
    const anioHoy = Number(hoy.slice(0, 4));
    const todos = aniosConPosicion(t, anioHoy).filter((a) => !a.negado);
    const unicos = (xs: number[]) => [...new Set(xs)];
    const corregir = (xs: number[]) => (xs.length > 1 && MARCA_CORRECCION.test(t) ? [xs[xs.length - 1]] : unicos(xs));
    // (2026-12-01, primera retoma en prod) «soy del año 2009, … he competido en interclubes y torneos»: «soy del (año)
    // 2009», en primera persona, es su año de nacimiento aunque hable de torneos («es del 2015» de un hijo sigue sin contar).
    const propio = [...t.matchAll(/\b(?:yo )?soy del (?:ano )?((?:19|20)\d\d)\b/gi)]
        .map((m) => Number(m[1])).filter((a) => a >= 1940 && a <= anioHoy);
    if (propio.length && !todos.some((a) => pegadoANacimiento(t, a) && !propio.includes(a.anio))) return corregir(propio);
    if (!o.respuestaAlAnio && CONTEXTO_SIN_NACIMIENTO.test(t)) return [];
    const pegados = todos.filter((a) => pegadoANacimiento(t, a)).map((a) => a.anio);
    // (Auditoría 4) «nació 2015, perdón 2016»: el año DESPUÉS de la corrección manda, aunque no vaya pegado a «nació».
    const marca = MARCA_CORRECCION.exec(t);
    if (marca && pegados.length) {
        const tras = todos.filter((a) => a.inicio > marca.index && !ANTES_NO_NACIMIENTO.test(a.antes));
        if (tras.length) return [tras[tras.length - 1].anio];
    }
    if (pegados.length || !o.respuestaAlAnio) return corregir(pegados);
    if (ES_PREGUNTA.test(t) || CONTEXTO_SIN_NACIMIENTO.test(t)) return [];
    const sueltos = todos.filter((a) => !ANTES_NO_NACIMIENTO.test(a.antes)).map((a) => a.anio);
    if (sueltos.length) return corregir(sueltos);
    if (todos.length) return [];
    const corto = anioDeDosDigitos(t, anioHoy);
    return corto != null ? [corto] : [];
}

/** «tengo / tiene / tenía / cumple / de N años»; «de experiencia», «jugando», «en el club», «llevo», «hace» no. */
const EDAD_DICHA = /(?<!\b(?:hace|llev\w+|durante|mas|experiencia|jugando|entrenando|juega|entrena|jugo|jugue|entreno)\s+)\b(?:tengo|tiene|tienen|tenia|cumple\w*|cumplir|de|con)\s+(\d{1,2})\s*(?:anos?|anitos?)\b(?!\s+(?:de\s+(?:experiencia|jugar|juego|entren\w*|practica\w*|trayectoria|carrera)|jugando|entrenando|practicando|en\s+(?:el|la|los|las|un|una)\b))/g;
/** En la respuesta directa basta «12 años» o «tiene 12»; «hace / llevo 3 años» o «3 años de experiencia» no. */
const EDAD_SUELTA = /(?<!\b(?:hace|llev\w+|durante|mas|experiencia|jugando|entrenando|juega|entrena|jugo|jugue|entreno)\s+)\b(?:(?:tiene|tengo|cumple\w*|cumplir)\s+(\d{1,2})\b(?!\s*(?:de\s+[a-z]|[/.-]))|(\d{1,2})\s*(?:anos?|anitos?)\b(?!\s+(?:de\s+(?:experiencia|jugar|juego|entren\w*|practica\w*|trayectoria|carrera)|jugando|entrenando|practicando|en\s+(?:el|la|los|las|un|una)\b)))/g;
/** Quien escribe habla de SU edad y de la de otro («tengo 30 años y mi hijo 9»): ninguna se usa. */
const OTRA_PERSONA = /\b(mi|mis|su|nuestr[oa]s?) (hij[oa]s?|nin[oa]s?|peques?|sobrin[oa]s?|niet[oa]s?|herman[oa]s?)\b|\b(el|la) (nin[oa]|peque)\b/;

/**
 * Edad que dice el texto («mi hijo tiene 9 años», «tengo 51 años»), o null. null también si habla de dos personas
 * («tengo 30 años y mi hijo 9», «para mi hija y para mí») o dice dos edades. Pura.
 */
export function edadDicha(texto: string | null | undefined, o: { respuestaAlAnio?: boolean } = {}): number | null {
    const t = sinTildes(String(texto ?? ''));
    if (!t.trim()) return null;
    const edades = [...t.matchAll(o.respuestaAlAnio ? EDAD_SUELTA : EDAD_DICHA)].map((m) => Number(m[1] ?? m[2]))
        .filter((n) => n >= 1 && n <= 90);
    if (edades.length !== 1) return null;
    // «tengo N años» + un hijo nombrado: la edad es del adulto, no del deportista (o no se sabe de quién).
    if (/\btengo\b/.test(t) && OTRA_PERSONA.test(t)) return null;
    if (/\b(\d{1,2})\b[^\d]{1,25}\b(\d{1,2})\b/.test(t.replace(/\b(19|20)\d\d\b/g, ' ')) && /\by (mi|el|la|su)\b/.test(t)) return null;
    if (variosDeportistas(texto, '2100-01-01')) return null;
    return edades[0];
}

/**
 * El año que corresponde a una edad SOLO si queda claramente fuera de todas las ofertas de la escuela (cualquier
 * género, sus rangos y los años de sus sesiones): «tiene 3 años» o «tengo 60 años» en Monster → 2023 / 1966 y el
 * mensaje claro sin ofertas. Dentro de algún rango, null: quien llama pregunta el año exacto. Pura.
 */
export function anioPorEdad(
    estado: Pick<EstadoOfertas, 'ofertas' | 'hoy'> & Partial<Pick<EstadoOfertas, 'edadesOfertas'>>, edad: number | null | undefined,
): number | null {
    if (edad == null || !estado.ofertas.length) return null;
    const anio = Number(estado.hoy.slice(0, 4)) - edad;
    return anioConOferta(estado.ofertas, anio, estado.hoy, estado.edadesOfertas ?? null) ? null : anio;
}

/**
 * (Auditoría 2, e) El año para arrancar la convocatoria con lo que escribió estos días: SOLO del ÚLTIMO mensaje que
 * traiga un año o una edad (texto libre: el año pegado a «nació»; la edad, solo claramente fuera de todas las
 * ofertas). Nunca el mínimo ni la unión de mensajes. null = se le pregunta. Pura.
 */
export function anioDeLosMensajes(
    textos: readonly string[], estado: Pick<EstadoOfertas, 'ofertas' | 'hoy'> & Partial<Pick<EstadoOfertas, 'edadesOfertas'>>,
): number | null {
    for (const t of [...textos].reverse()) {
        const l = datosDeTextoLibre(t, estado.hoy);
        if (l.anio != null) return l.anio;
        if (l.anios?.length) return null;
        if (l.edad != null) return anioPorEdad(estado, l.edad);
    }
    return null;
}

/**
 * (2026-12-01, primera retoma) La oferta que le aplica por su año, entre las que tienen RANGO de año: si exactamente
 * una lo contiene, esa (para contestar «qué incluye» con SU bloque); si no, null. Las ofertas sin rango no cuentan. Pura.
 */
export function ofertaPorAnio(ofertas: readonly OfertaBot[], anio: number | null): OfertaBot | null {
    if (anio == null) return null;
    const con = ofertas.filter((o) => (o.anioDesde != null || o.anioHasta != null)
        && (o.anioDesde == null || anio >= o.anioDesde) && (o.anioHasta == null || anio <= o.anioHasta));
    return con.length === 1 ? con[0] : null;
}

/** Lo que `datosDeTextoLibre` lee además de `DatosOferta`. */
export interface LecturaDeTexto extends Partial<DatosOferta> {
    /** Edad dicha (ver `edadDicha`): no se vuelve año aquí. */
    edad?: number;
    /** Respuesta directa con dos o más años distintos: son varios deportistas (se pregunta con cuál seguir). */
    anios?: number[];
}

/**
 * Lo que un texto dice de la persona para la convocatoria guiada: año de nacimiento (ver `aniosDeNacimiento`; si son
 * varios, `anios` y sin `anio`), edad aparte (`edad`), género, trayectoria (clubes, torneos o una posición) y sede (una
 * de `sedes` nombrada por su palabra distintiva: «Norte», «Suba»). Solo lo que dice; nada se adivina. Pura.
 */
export function datosDeTextoLibre(
    texto: string | null | undefined, hoy: string, sedes: string[] = [],
    /** `respuestaAlAnio`: el texto contesta «¿en qué año nació?». */
    o: { respuestaAlAnio?: boolean } = {},
): LecturaDeTexto {
    const crudo = String(texto ?? '');
    const t = sinTildes(crudo);
    if (!t.trim()) return {};
    const out: LecturaDeTexto = {};
    const anios = aniosDeNacimiento(crudo, hoy, o);
    if (anios.length === 1) out.anio = anios[0];
    else if (anios.length > 1) out.anios = anios;
    else {
        const edad = edadDicha(crudo, o);
        if (edad != null) out.edad = edad;
    }
    const g = detectarGenero(crudo);
    if (g) out.genero = g;
    if (SIN_TRAYECTORIA.test(t)) out.trayectoria = false;
    else if (CON_TRAYECTORIA.test(t) || POSICIONES.test(t)) {
        out.trayectoria = true;
        out.detalle = crudo.trim().slice(0, 300);
    }
    const palabras = new Set(t.split(/[^a-z0-9]+/).filter(Boolean));
    const nombradas = sedes.filter((s) => {
        const propias = sinTildes(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && w !== 'sede' && w !== 'sedes');
        return propias.length > 0 && propias.every((w) => palabras.has(w));
    });
    if (nombradas.length === 1) out.sede = nombradas[0];
    return out;
}

/**
 * ¿Habla de dos o más deportistas («tengo dos hijos», «un niño de 2012 y una niña de 2016», «para mi hija y para
 * mí»)? Solo marca que son varios (se va uno a la vez); nunca toma un año. Pura.
 */
export function variosDeportistas(texto: string | null | undefined, hoy: string): boolean {
    const t = sinTildes(String(texto ?? ''));
    if (!t.trim()) return false;
    if (/\b(dos|2|tres|3|mis) (hij[oa]s|nin[oa]s|chic[oa]s|peques|deportistas)\b/.test(t)) return true;
    // (Auditoría 4) «para mi hijo y mi hija»: dos deportistas de distinto género.
    if (/\b(un|el|mi) (nino|hijo)\b.*\b(una|la|mi) (nina|hija)\b|\b(una|la|mi) (nina|hija)\b.*\b(un|el|mi) (nino|hijo)\b/.test(t)) return true;
    // «para mi hija y para mí», «mi hijo y yo»: el adulto también juega.
    if (/\b(para )?(mi|mis) (hij[oa]s?|nin[oa]s?)\b[^.?!]{0,20}\b(y|e) (para )?(mi|yo)\b(?! (hij|nin|sobrin|niet|herman))/.test(t)) return true;
    // Dos años con «de / del / es / nació» delante de cada uno, sin corrección ni negación: dos deportistas.
    const anioHoy = Number(hoy.slice(0, 4));
    const ANCLA = /(?:\bnac\w*|\bes|\bera|\bde|\bdel|\ben)\s+(?:el\s+|del\s+)?$/;
    const anios = new Set(aniosConPosicion(t, anioHoy).filter((a) => !a.negado && ANCLA.test(a.antes)
        && !ANTES_NO_NACIMIENTO.test(a.antes) && a.anio <= anioHoy - 1).map((a) => a.anio));
    return anios.size >= 2 && !/\bno\s+(es\s+)?(el\s+)?(19|20)\d\d\b/.test(t) && !MARCA_CORRECCION.test(t)
        && !CONTEXTO_SIN_NACIMIENTO.test(t) && !/\b(desde|hace)\b/.test(t);
}

/** Sedes distintas de las ofertas (para leerlas de un texto). Pura. */
export function sedesDeOfertas(ofertas: OfertaBot[]): string[] {
    return sedesDe(ofertas);
}

/**
 * «Valores: Sede Suba $145.000 · Sede Norte $200.000 …» con la promo si está en su ventana, para contestar
 * «¿cuánto cuesta?» al arrancar la convocatoria guiada. null si ninguna oferta tiene valor. Pura.
 */
export function resumenDeValores(
    estado: Pick<EstadoOfertas, 'ofertas' | 'descuentoPromo' | 'hoy'>, ahora: Date | number = Date.now(),
): string | null {
    const lineas = new Map<string, string>();
    for (const o of estado.ofertas) {
        if (!o.requierePago || o.valor == null) continue;
        const nombre = (o.sede && estado.ofertas.filter((x) => x.sede === o.sede).length === 1 ? o.sede : o.titulo).trim();
        const promo = { descuentoPromo: estado.descuentoPromo ?? null, hoy: estado.hoy };
        const valor = promoAplicaEn(promo, ahora) ? lineaDeValor(o.valor, promo, ahora).replace(/^Valor:\s*/i, '') : pesosCop(o.valor);
        if (!lineas.has(nombre)) lineas.set(nombre, `• ${nombre}: ${valor}`);
    }
    return lineas.size ? `*Valores de las convocatorias:*\n${[...lineas.values()].join('\n')}` : null;
}

/** El bloque «*Cómo pagar*» del texto de una oferta (su `cta` o descripción), tal cual; null si no lo trae. Pura. */
export function bloqueComoPagar(o: Pick<OfertaBot, 'cta' | 'descripcion'> | null | undefined): string | null {
    for (const texto of [o?.cta, o?.descripcion]) {
        const m = String(texto ?? '').replace(/\r\n/g, '\n').match(/\*?c[oó]mo pagar\*?[ \t]*\n([\s\S]*?)(?:\n[ \t]*\n|$)/i);
        if (m && m[1].trim()) return `*Cómo pagar*\n${m[1].trim()}`;
    }
    return null;
}

/** Lo que va tras el bloque «Cómo pagar» (el mismo en el botón y en la respuesta de dinero). */
export const CIERRE_COMO_PAGAR = 'Cuando pagues, mándame por aquí la foto del comprobante y la escuela lo revisa 🙌';

/**
 * (Ronda 4) El bloque «*Qué incluye…*» del texto de una oferta (su `cta` o descripción), tal cual; null si no lo trae.
 * Con él, «¿enero también se paga?» se contesta con lo que la escuela escribió («enero, obsequio del club»). Pura.
 */
export function bloqueQueIncluye(o: Pick<OfertaBot, 'cta' | 'descripcion'> | null | undefined): string | null {
    for (const texto of [o?.cta, o?.descripcion]) {
        const m = String(texto ?? '').replace(/\r\n/g, '\n').match(/(\*?qu[eé] incluye[^\n*]*\*?)[ \t]*\n([\s\S]*?)(?:\n[ \t]*\n|$)/i);
        if (m && m[2].trim()) return `${m[1].trim()}\n${m[2].trim()}`;
    }
    return null;
}

/** ¿El texto de la oferta ya le dice cómo pagar (cuentas, Nequi, llave)? Pura. */
export function ofertaTraeComoPagar(o: Pick<OfertaBot, 'cta' | 'descripcion'> | null | undefined): boolean {
    const t = sinTildes([o?.cta, o?.descripcion].filter(Boolean).join('\n'));
    return /\bcomo pagar\b|\bnequi\b|\bdaviplata\b|\bllave\b|\bbre-?b\b|\bcuenta (de ahorros|corriente)\b/.test(t);
}

/** Filas para elegir la fecha (≤ 10): «Sáb 5 dic · 7:00 a. m.», con lugar y público en la descripción. */
export function opcionesDeFechas(oferta: OfertaBot, hoy?: string): OpcionOferta[] {
    const DIA = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    void hoy;
    return oferta.sesiones.slice(0, 10).map((s) => {
        const [y, m, d] = s.fecha.split('-').map(Number);
        const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
        const titulo = `${DIA[dow]} ${d} ${MES[m - 1]} · ${horaLegible(s.horaInicio)}`.slice(0, 24);
        const descripcion = [s.lugar, s.genero && s.genero !== 'mixto' ? ETIQUETA_GENERO[s.genero] : null, s.publico]
            .filter(Boolean).join(' · ').slice(0, 72);
        return { id: `of_f_${s.id}`, titulo, ...(descripcion ? { descripcion } : {}) };
    });
}

/** Bloque <ofertas_vigentes> para el prompt del modelo ('' si no hay). */
export function textoOfertasParaIa(estado: EstadoOfertas, ahora: Date | number = Date.now()): string {
    if (!estado.ofertas.length) return '';
    const cuerpo = estado.ofertas.map((o) => {
        const anios = o.anioDesde != null || o.anioHasta != null
            ? `Nacidos ${o.anioDesde != null && o.anioHasta != null ? `de ${o.anioDesde} a ${o.anioHasta}`
                : o.anioDesde != null ? `desde ${o.anioDesde}` : `hasta ${o.anioHasta}`}` : null;
        const cab = [`[${o.tipo}] ${o.titulo}`, o.sede, o.publico ? `Público: ${o.publico}` : null, anios,
            o.requiereTrayectoria ? 'Solo con trayectoria (clubes, torneos)' : null,
            o.genero && o.genero !== 'mixto' ? `Género: ${o.genero}` : null]
            .filter(Boolean).join(' · ');
        const extra = [
            o.descripcion,
            // Sin valor cargado NO es «gratis»: que el modelo no lo afirme (Monster solo dio el de mayores).
            o.requierePago && o.valor != null ? valorParaIa(o.valor, estado, ahora)
                : 'Valor: la escuela no lo indicó; si preguntan, di que la escuela lo confirma (nunca digas que es gratis)',
            o.cta ? `${o.descripcion?.trim() ? 'Cierre' : 'Cómo inscribirse'}: ${o.cta}` : null,
        ].filter(Boolean);
        return [cab, ...lineasDeSesiones(o.sesiones, estado.hoy).map((l) => `  ${l}`), ...extra.map((e) => `  ${e}`)].join('\n');
    }).join('\n\n');
    const preguntas = estado.preguntasOfertas
        ? `\n<preguntas_de_la_escuela>\n${estado.preguntasOfertas}\n</preguntas_de_la_escuela>` : '';
    const promo = estado.promoOfertas
        ? `\n<promocion_vigente_hoy>\n${estado.promoOfertas}\n</promocion_vigente_hoy>` : '';
    return `<ofertas_vigentes hoy="${fechaLegible(estado.hoy)}">\n${cuerpo}\n</ofertas_vigentes>${preguntas}${promo}`;
}

/** El valor para el prompt: con la promo en su ventana, el de lista y el que se paga con el descuento. Pura. */
function valorParaIa(valor: number, estado: EstadoOfertas, ahora: Date | number): string {
    const p = precioConPromo(valor, estado, ahora);
    if (p.conDescuento == null || !estado.descuentoPromo) return `Valor: ${pesosCop(valor)}`;
    return `Valor: ${pesosCop(valor)}; ${frasePromo(estado.descuentoPromo)} queda en ${pesosCop(p.conDescuento)} `
        + `pagando hasta el ${finDePromoLegible(estado.descuentoPromo, estado.hoy)} (el descuento ya está calculado: no hagas otras cuentas)`;
}

/**
 * Reglas para el modelo según el estado (instrucciones, no contenido): si hoy
 * no hay clase de prueba, que no la ofrezca aunque la ficha la mencione; si hay
 * ofertas, que conteste con ellas. Devuelve líneas que empiezan con «- ».
 */
export function reglasDeOfertasParaIa(estado: EstadoOfertas): string[] {
    const r: string[] = [];
    const cp = estado.claseDePrueba;
    const hayOfertas = estado.ofertas.length > 0;
    if (!cp.disponible) {
        const vuelve = cp.motivo === 'bloqueo' && cp.bloqueadaHasta
            ? ` Vuelven el ${fechaLegible(sumarDias(cp.bloqueadaHasta, 1), estado.hoy)}.` : '';
        r.push(`- HOY NO HAY CLASES DE PRUEBA.${vuelve} No las ofrezcas, no las agendes, no des sus horarios ni su valor, `
            + 'aunque la ficha, el catálogo o la conversación anterior las mencionen. Si alguien la pide, dile que por ahora no hay'
            + (hayOfertas ? ' y ofrécele lo de <ofertas_vigentes>.' : ' y que la escuela le escribe.'));
    } else if (cp.proximoBloqueo) {
        r.push(`- Del ${fechaLegible(cp.proximoBloqueo.desde, estado.hoy)} al ${fechaLegible(cp.proximoBloqueo.hasta, estado.hoy)} `
            + `NO hay clases de prueba (la última es el ${fechaLegible(sumarDias(cp.proximoBloqueo.desde, -1), estado.hoy)}). `
            + 'Nunca propongas ni aceptes una fecha dentro de ese rango.');
    }
    if (hayOfertas) {
        r.push('- Si preguntan por convocatorias, pruebas para entrar a un equipo, inscripciones o algo de <ofertas_vigentes>, '
            + 'contesta SOLO con esas fechas, horas y lugares, filtrando por lo que pidan (femenino/masculino, año de nacimiento, sede, '
            + 'equipo). Nunca inventes fechas ni des sesiones que no estén ahí. Para inscribirse, di exactamente lo de «Cómo inscribirse». '
            + 'A quien pregunte por una convocatoria NO le ofrezcas clase de prueba. '
            + 'La inscripción a una convocatoria es SIEMPRE a TODAS sus fechas: nunca dejes que elijan, agenden ni «aparten» una sola fecha; '
            + 'si preguntan si pueden ir solo un día, dile que los deportistas inscritos deben asistir a todas las fechas.');
        if (estado.preguntasOfertas) {
            r.push('- Antes de dar fechas de una oferta, si aún no sabes su año de nacimiento, su trayectoria (clubes, torneos) y si es '
                + 'femenino o masculino, pídeselos con las preguntas de la escuela (<preguntas_de_la_escuela>). Con esos datos, dale SOLO '
                + 'la oferta que le aplica según sus años, si exige trayectoria y el género; no le mandes todas.');
        }
    } else if (!cp.disponible) {
        r.push(`- No hay ofertas para nuevos deportistas en este momento.${estado.mensajeSinOfertas ? ` Di: «${estado.mensajeSinOfertas}».` : ' Di que la escuela le escribe para contarle las próximas fechas.'}`);
    }
    return r;
}
