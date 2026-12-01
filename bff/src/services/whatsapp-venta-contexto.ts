/**
 * whatsapp-venta-contexto — ¿esta conversación es la VENTA de un servicio?
 *
 * Por qué existe (Monster, clínica de armadores, 2026-11-08): ~130 interesados en
 * la clínica, 1 sola venta registrada. El bot trataba cada mensaje por separado:
 * un «Hola», un «Ok» o un «ese día tengo torneo» de alguien que estaba comprando
 * la clínica caía en el embudo de la CLASE DE PRUEBA («Elige la sede», 5
 * preguntas) y los seguimientos le ofrecían la clase de prueba. Un comprador
 * terminó pagando una clase de prueba que no pidió.
 *
 * La regla (decisión del usuario 2026-11-08): «si la clínica es de ventas no
 * podemos meter nada del club, solo es una venta». Mientras la conversación esté
 * en la venta de un servicio del catálogo (`school_tournament_items`: clínica,
 * torneo, vacacional, campamento, lo que la escuela tenga), todo lo que conteste
 * el bot es de ESE servicio. Solo sale de la venta si la persona pide el club de
 * forma explícita (clase de prueba, mensualidad, entrenar en el club…).
 *
 * Este módulo es PURO (se prueba sin base): recibe los mensajes de la
 * conversación (hasta `DIAS_CONTEXTO_VENTA` días) y el catálogo vigente. Lo usan
 * el bot (para no abrir embudos del club), la cola de comprobantes (para crear el
 * cobro del servicio y no buscar «¿de qué deportista?») y la lista de seguimiento
 * de conversaciones (para el tema de cada una).
 *
 * Señales de venta, de la más fuerte a la más débil:
 *   · un saliente marcado con el servicio (`payload.venta_servicio_id`,
 *     `payload.servicio_id`, o el destino de anuncio `servicio`);
 *   · un saliente de la ESCUELA o de una campaña con el texto del servicio (la
 *     escuela pega a mano la ficha de la clínica; la respuesta al «Sí» de la
 *     campaña es ese mismo texto);
 *   · un entrante que nombra el servicio («info de la clínica de armadores»);
 *   · el lead del teléfono guardado con ese servicio.
 */

import { normalizarFrase, type FilaReciente } from './whatsapp-reglas-turno';
import { tokensDistintivos } from './whatsapp-venta-servicios.service';
import { inferirServicio, ventaCerradaDeItem, type ItemConFicha } from './whatsapp-anuncio-destino';

/** Cuántos días hacia atrás cuenta una señal de venta. */
export const DIAS_CONTEXTO_VENTA = 7;
/** (Caso 14) Horas sin actividad de la venta tras las que, en el turno del bot, ya no retiene mensajes. */
export const HORAS_VENTA_VIVA = 72;

/** Marca que TODO saliente de la venta de un servicio lleva en el payload (id del ítem). */
export const MARCA_VENTA = 'venta_servicio_id';

export type OrigenVenta = 'marca' | 'texto_saliente' | 'nombrado' | 'lead';

/**
 * Pasos del bot que son una DERIVACIÓN, no información del servicio: «Eso te lo confirma la escuela», «Le aviso a la
 * escuela», «¿Te ayudo con algo de la clínica?». Llevan la marca de venta, pero no prueban que la persona esté
 * comprando: si sostuvieran la venta, se auto-alimentarían (Monster 2026-11-15, Marco: su «ACTIVAR» del 9 de nov fue
 * contestado por la ruta de venta y esa marca mantuvo «la clínica» 6 días; su pago de $10.000 de mensualidad
 * terminó como «No coincide con el valor de la Clínica»). Literales a propósito: importar PASO_VENTA crearía un ciclo.
 */
export const PASOS_DERIVADOS_DE_VENTA: ReadonlySet<string> = new Set([
    'venta_servicio_a_la_escuela', 'venta_servicio_humano', 'venta_servicio_saludo',
]);

export interface VentaActiva {
    item: ItemConFicha;
    origen: OrigenVenta;
    /** ISO del mensaje que la sostiene (null si viene del lead). */
    desde: string | null;
}

const momento = (f: FilaReciente) => new Date(f.wa_timestamp || f.created_at || 0).getTime();
const textoDe = (f: FilaReciente): string =>
    String(f.text_body ?? f.payload?.caption ?? f.payload?.text?.body ?? '').trim();

/**
 * ¿El texto nombra UN ítem del catálogo? Primero por la palabra de evento
 * («clínica», «torneo», «vacacional», «campamento») + nombre; si el nombre del
 * ítem no tiene palabra de evento («Copa Relámpago»), por TODAS sus palabras
 * distintivas (mínimo 2) o el nombre completo. Pura.
 */
export function itemNombradoEn(texto: string | null | undefined, items: ItemConFicha[]): ItemConFicha | null {
    const t = normalizarFrase(texto);
    if (!t || !items.length) return null;
    const inf = inferirServicio([t], items);
    if (inf.tipo === 'uno') return inf.item;
    const palabras = new Set(t.split(' '));
    const porNombre = items.filter((it) => {
        const nombre = normalizarFrase(it.name);
        if (nombre.length >= 6 && ` ${t} `.includes(` ${nombre} `)) return true;
        const tokens = tokensDistintivos(it.name);
        return tokens.length >= 2 && tokens.every((k) => palabras.has(k));
    });
    if (porNombre.length === 1) return porNombre[0];
    // Varios por evento y uno solo por nombre completo: ese.
    if (inf.tipo === 'varios') {
        const exacto = inf.items.filter((it) => porNombre.includes(it));
        if (exacto.length === 1) return exacto[0];
    }
    return null;
}

/**
 * ¿El ítem salió solo de la palabra «campamento» (que la familia usa para la clínica) y no de
 * su propio nombre? Entonces la señal es débil. Pura.
 */
export function nombradoSoloPorPalabraGenerica(texto: string | null | undefined, it: ItemConFicha): boolean {
    const t = normalizarFrase(texto);
    if (!/\bcampamentos?\b/.test(t)) return false;
    return !/\bcampamentos?\b/.test(normalizarFrase(it.name));
}

/** El ítem que marca un saliente en su payload (bot o flujo con la marca). Pura. */
export function itemMarcadoEn(f: FilaReciente, items: ItemConFicha[]): ItemConFicha | null {
    const p = f.payload ?? {};
    const ids = [p[MARCA_VENTA], p.servicio_id, p.servicio?.id].filter((x) => typeof x === 'string' && x);
    for (const id of ids) {
        const it = items.find((x) => x.id === id);
        if (it) return it;
    }
    return null;
}

/**
 * Pedido EXPLÍCITO del club (no del servicio): con esto la persona sale de la venta
 * y el bot vuelve a sus flujos de siempre. Conservador a propósito: «entreno» o
 * «sede» sueltos aparecen en preguntas de la clínica («¿cuánto dura cada
 * entreno?», «¿en qué sede es?») y NO sacan de la venta. Pura.
 */
export function pideElClub(texto: string | null | undefined): boolean {
    const t = normalizarFrase(texto);
    if (!t) return false;
    return /\b(clases? de (prueba|cortesia)|clase gratis|mensualidad(es)?|matricula(r|rme|rla|rlo)?|plan(es)? (mensual(es)?|del club)|inscribir(me|la|lo|los|las)? (al|en el) club|inscribir(me|la|lo|los|las)? (a|en) la escuela|(entrar|unirme|unirse|hacer parte) (al|del) club|entrenar (con ustedes|en el club|en la escuela|todo el ano|regularmente)|horarios? de (los )?entrenamientos? (del club|regulares)|categorias? del club)\b/.test(t);
}

/**
 * Botones de los flujos del CLUB: el embudo de la clase de prueba (`sm_em_*`:
 * sede, opciones de las preguntas, franjas, recordatorio), la clase de cortesía
 * (`sm_cc_*`) y las opciones de la puerta que ofrecen el club (información,
 * cortesía, inscribirse, precios). Los ids son el contrato con el webhook
 * (BOTON_EMBUDO, BOTON_CC, BOTON_PUERTA; una prueba vigila que coincidan).
 * «Ya soy del club» (`sm_pd_club`) NO está: es identificarse, y al afiliado le
 * toca su precio en la venta. Pura.
 */
const PREFIJOS_BOTON_CLUB = ['sm_em_', 'sm_cc_'];
const BOTONES_PUERTA_CLUB = new Set(['sm_pd_info', 'sm_pd_cortesia', 'sm_pd_inscribirme', 'sm_pd_precios']);

export function esBotonDelClub(botonId: string | null | undefined): boolean {
    const id = String(botonId ?? '');
    return !!id && (PREFIJOS_BOTON_CLUB.some((p) => id.startsWith(p)) || BOTONES_PUERTA_CLUB.has(id));
}

/**
 * ¿La persona pidió el club con un texto SUYO (no un botón) en estos mensajes o en
 * `extra` (la ráfaga)? Un botón viejo del embudo tocado en plena venta NO es pedir
 * el club (Monster 2026-11-08, Nicolás: pagó la clínica, tocó «Sede Suba» de un
 * mensaje anterior y terminó con una clase de prueba de $15.000 que nunca pidió).
 * Pura.
 */
export function pidioElClubConTexto(mensajes: FilaReciente[], extra: (string | null | undefined)[] = []): boolean {
    if (extra.some((t) => pideElClub(t))) return true;
    return mensajes.some((f) => f.direction === 'inbound' && (f.type ?? 'text') === 'text' && pideElClub(textoDe(f)));
}

/**
 * ¿Este botón, tocado en plena venta, se queda quieto? Los de los flujos del club
 * (`esBotonDelClub`) salvo «Hablar con una persona» del embudo (`sm_em_persona`):
 * pedir una persona vale siempre. Pura.
 */
export function botonDelClubQuietoEnVenta(botonId: string | null | undefined): boolean {
    return esBotonDelClub(botonId) && botonId !== 'sm_em_persona';
}

/**
 * La venta que había ANTES de que la persona pidiera el club por texto: la misma
 * lectura de `ventaActiva` sin contar los entrantes que piden el club. Con esto el
 * bot sabe de qué servicio aclarar «el club va aparte» justo cuando lo piden (con
 * el pedido contado, `ventaActiva` ya da null). Pura.
 */
export function ventaAntesDelPedidoDelClub(
    mensajes: FilaReciente[],
    items: ItemConFicha[],
    o: { ahora?: number; leadServicioId?: string | null; dias?: number } = {},
): VentaActiva | null {
    return ventaActiva(mensajes.filter((f) => !(f.direction === 'inbound' && pideElClub(textoDe(f)))), items, o);
}

/**
 * La venta activa de la conversación, o null. Pura.
 *
 * `mensajes`: los de la conversación (cualquier orden; idealmente hasta
 * `DIAS_CONTEXTO_VENTA` días). `items`: el catálogo VIGENTE (un servicio que ya
 * terminó no sostiene una venta). `leadServicioId`: el servicio guardado en el
 * lead del teléfono, si lo hay.
 *
 * Si después de la última señal de venta la persona pidió el club de forma
 * explícita, la venta se cierra (null): está preguntando otra cosa.
 */
export function ventaActiva(
    mensajes: FilaReciente[],
    items: ItemConFicha[],
    o: {
        ahora?: number; leadServicioId?: string | null; dias?: number;
        /**
         * (2026-11-30, Monster R16) Para el turno del bot: si DESPUÉS de la última señal de venta el bot mostró una
         * convocatoria (su lista o una pregunta de la convocatoria guiada) o la persona pidió la convocatoria, la venta
         * queda cerrada: «¿cuánto cuesta?» es de la convocatoria, no del vacacional. La cola de comprobantes no lo usa.
         */
        cerrarConConvocatoria?: boolean;
        /**
         * (2026-12-01, Monster caso 14: venta del Vacacional del 19-nov que 12 días después retuvo «quiero que mi hijo
         * participe… mediados de enero») Para el turno del bot, la venta tiene que estar VIVA:
         *  · su última señal, de hace ≤ HORAS_VENTA_VIVA;
         *  · ningún mensaje de una PERSONA del club después de esa señal (el club cambió de tema), y
         *  · el respaldo del lead del teléfono no vale si el club le escribió en la ventana.
         * La cola de comprobantes no lo usa (un pago del servicio se reconoce aunque el club haya escrito).
         */
        turnoDelBot?: boolean;
    } = {},
): VentaActiva | null {
    if (!items.length) return null;
    const ahora = o.ahora ?? Date.now();
    const desde = ahora - (o.dias ?? DIAS_CONTEXTO_VENTA) * 24 * 3600_000;
    const orden = mensajes
        .filter((f) => {
            const m = momento(f);
            return Number.isFinite(m) && m >= desde && m <= ahora + 60_000;
        })
        .sort((a, b) => momento(b) - momento(a));

    let senal: VentaActiva | null = null;
    let debil: VentaActiva | null = null;
    let clubDespues = false;
    let clubEscribio = false;
    /** La señal la puso la escuela (ficha pegada, plantilla, campaña): vale los 7 días; la del bot o un nombre, 72 h. */
    let senalDeLaEscuela = false;
    for (const f of orden) {
        const texto = textoDe(f);
        if (o.cerrarConConvocatoria && !senal && !debil) {
            const p = f.payload ?? {};
            const deConvocatoria = f.direction === 'outbound'
                ? (p.step === 'puerta_oferta_lista' || (p.flujo === 'puerta_desconocido' && p.paso_puerta === 'oferta'))
                : /\bconvocatorias?\b/.test(normalizarFrase(texto)) && !itemNombradoEn(texto, items);
            if (deConvocatoria) return null;
        }
        if (f.direction === 'inbound') {
            if (!senal && pideElClub(texto)) clubDespues = true;
            const it = itemNombradoEn(texto, items);
            if (it && nombradoSoloPorPalabraGenerica(texto, it)) {
                // «campamento» lo dice la familia de la clínica (Monster 2026-11-10, Gabriela: el
                // comprobante de la clínica se comparó con el Vacacional). Una palabra genérica NO
                // pasa por encima de una ficha, una plantilla o una marca del bot: solo vale si no hay otra.
                debil ??= { item: it, origen: 'nombrado', desde: iso(f) };
                continue;
            }
            if (it) { senal = { item: it, origen: 'nombrado', desde: iso(f) }; break; }
            continue;
        }
        if (f.direction !== 'outbound') continue;
        // La escuela le habló del CLUB (mensualidad, matrícula, clase de prueba…) sin nombrar el servicio DESPUÉS de la
        // última señal: el tema cambió (Marco 11-nov: la escuela le escribió su deuda de mensualidad). Como cuando la
        // persona lo pide por texto, la venta se cierra. Solo mensajes de una persona: el bot nombra el club en sus
        // presentaciones sin que cambie el tema.
        const esPersona = f.ai_generated !== true && f.type !== 'template' && !f.payload?.campana_id && !f.payload?.[MARCA_VENTA];
        if (!senal && esPersona && pideElClub(texto) && !itemNombradoEn(texto, items)) { clubDespues = true; continue; }
        // (Caso 14) Turno del bot: CUALQUIER mensaje escrito por una persona del club después de la última señal (sin
        // nombrar el servicio) suelta la venta. Los automáticos de la app no cuentan.
        if (o.turnoDelBot && esPersona && f.payload?.automatico !== true && f.payload?.automatico !== 'true'
            && !f.payload?.step && texto.trim() && !itemNombradoEn(texto, items)) {
            clubEscribio = true;
            if (!senal) { clubDespues = true; continue; }
        }
        const marcado = itemMarcadoEn(f, items);
        if (marcado && PASOS_DERIVADOS_DE_VENTA.has(String(f.payload?.step ?? ''))) continue;
        if (marcado) { senal = { item: marcado, origen: 'marca', desde: iso(f) }; senalDeLaEscuela = f.ai_generated !== true; break; }
        // Salientes del bot SIN marca no cuentan por el texto: el bot nombra la clínica en
        // su presentación («tenemos la clínica y el vacacional») sin que sea una venta. Sí
        // cuentan la escuela (ficha pegada a mano), las plantillas y la respuesta de campaña.
        const deLaEscuelaOCampana = f.ai_generated !== true || f.type === 'template'
            || f.payload?.campana_id || f.payload?.step === 'campana_respuesta_si';
        if (deLaEscuelaOCampana && texto.length >= 60) {
            const it = itemNombradoEn(texto, items);
            if (it) { senal = { item: it, origen: 'texto_saliente', desde: iso(f) }; senalDeLaEscuela = true; break; }
        }
    }
    if (!senal && debil) senal = debil;
    // (Caso 14) Turno del bot: una venta sin actividad en HORAS_VENTA_VIVA ya no retiene mensajes.
    // Una ficha o campaña de la ESCUELA sigue valiendo sus 7 días (Nicolás, 308de503).
    if (senal && o.turnoDelBot && !senalDeLaEscuela && senal.desde
        && ahora - new Date(senal.desde).getTime() > HORAS_VENTA_VIVA * 3600_000) return null;
    if (senal) return clubDespues ? null : senal;
    if (clubDespues) return null;
    if (o.leadServicioId && !(o.turnoDelBot && clubEscribio)) {
        const it = items.find((x) => x.id === o.leadServicioId);
        if (it) return { item: it, origen: 'lead', desde: null };
    }
    return null;
}

/**
 * ¿De qué servicio con la VENTA CERRADA habla la persona? (Monster 2026-11-20, la clínica.) Pura.
 *
 *  · Si lo que escribe (o la ráfaga) nombra un servicio del catálogo: ese. Cerrado → el servicio; abierto (el
 *    vacacional) → null, aunque más atrás de la conversación se hablara de la clínica.
 *  · Si nombra una palabra distintiva del nombre de un servicio cerrado («armadores»): ese.
 *  · Si no nombra nada (un «Hola», un «¿cuánto cuesta?»): el de la venta activa de la conversación, si está cerrado.
 *  · Pide el club de forma explícita (clase de prueba, mensualidad…): null, sigue el bot de siempre.
 *
 * `items`: TODOS los vigentes (también los cerrados). `cerradosPorEnv` se pasa tal cual a `ventaCerradaDeItem`.
 */
export function servicioCerradoQueSeConsulta(p: {
    items: ItemConFicha[]; textos: (string | null | undefined)[]; mensajes: FilaReciente[];
    ahora?: number; leadServicioId?: string | null; cerradosPorEnv?: string | string[];
}): ItemConFicha | null {
    const ahora = p.ahora ?? Date.now();
    const cerrado = (it: ItemConFicha) => ventaCerradaDeItem(it, ahora, p.cerradosPorEnv ?? process.env.WA_VENTAS_CERRADAS_ITEMS);
    const cerrados = p.items.filter(cerrado);
    if (!cerrados.length) return null;
    const textos = p.textos.filter((t): t is string => !!t && !!t.trim());
    if (textos.some((t) => pideElClub(t))) return null;
    for (const t of textos) {
        const nombrado = itemNombradoEn(t, p.items);
        if (nombrado) return cerrado(nombrado) ? nombrado : null;
    }
    const palabras = new Set(textos.flatMap((t) => normalizarFrase(t).split(' ')));
    const porPalabra = cerrados.filter((it) => tokensDistintivos(it.name).some((k) => k.length >= 5 && palabras.has(k)));
    if (porPalabra.length === 1) return porPalabra[0];
    const venta = ventaActiva(p.mensajes, p.items, { ahora, leadServicioId: p.leadServicioId ?? null });
    return venta && cerrado(venta.item) ? venta.item : null;
}

function iso(f: FilaReciente): string | null {
    const m = momento(f);
    return Number.isFinite(m) && m > 0 ? new Date(m).toISOString() : null;
}
