/**
 * whatsapp-puerta-desconocido — La puerta única del contacto que el teléfono NO
 * reconoce (conversación v2, Dynasty 2026-10-24; spec
 * docs/specs/whatsapp-conversacion-v2-dynasty.md §3.1 y §3.2).
 *
 * El bot decidía «¿es de la escuela?» con cientos de expresiones regulares y, si
 * no sabía, asumía que era familia: «Si eres familia de un atleta… escríbeme el
 * correo». Una persona nueva («papá de Sofía para información») recibía eso. Ahora
 * el comodín es UNA pregunta con tres botones:
 *
 *     Hola 👋 Soy el asistente de *Dynasty*. ¿Qué necesitas?
 *     [Ya soy del club] [Quiero información] [Otro tema]
 *
 *  - Ya soy del club → pide el NOMBRE del deportista (no el correo; el OTP por
 *    correo sigue como camino alterno) y deja la conversación en el buzón con ese
 *    dato. Nunca se muestra nada de la ficha antes de verificar.
 *  - Quiero información → mini-registro: máximo 4 respuestas, una por mensaje
 *    (deportista, edad, acudiente, qué quiere). Al final el lead queda COMPLETO
 *    y la persona recibe el grupo, los valores y el enlace de inscripción.
 *  - Otro tema → buzón con aviso a la escuela, sin más preguntas.
 *
 * El estado viaja en el payload del último saliente del bot (igual que la clase
 * de cortesía): `flujo` / `paso_puerta` / `datos_puerta`. Un mensaje terminal no
 * lleva `flujo`, y con eso el flujo queda cerrado.
 *
 * El motor no habla con la base ni con Meta: todo entra por `CtxPuerta`
 * (inyectable en pruebas). Las lecturas de texto son puras.
 *
 * Ofertas y clase de prueba por fecha (bot-ofertas, Monster 2026-11-25): si hoy
 * no hay clase de prueba, «¿Qué quieres hacer?» no muestra «Clase de cortesía»;
 * si hay ofertas vigentes (convocatorias…) muestra su botón, que responde con
 * `textoOfertasParaPersona` y pregunta a cuál fecha quiere ir; con la respuesta,
 * la escuela recibe el aviso y la conversación queda pendiente de ella. Con la
 * clase disponible, los botones de siempre.
 *
 * Convocatoria guiada (Monster 2026-11-25, flujo oficial de la escuela): si la
 * escuela configuró `preguntasOfertas`, el bot pregunta UNA cosa a la vez con
 * botones o lista (género, año, trayectoria, sede: `siguientePreguntaOferta`),
 * muestra SOLO la oferta que le aplica y ofrece [Quiero inscribirme] [Cómo es la
 * evaluación] [Hablar con alguien]; la inscripción pide el nombre y la fecha (lista)
 * y queda pendiente de la escuela (`iniciarConvocatoria`, paso 'oferta').
 * Sin preguntas configuradas, todo sigue como antes.
 */

import type { BotonInteractivo } from './whatsapp.service';
import { supabase } from '../config/supabase';
import { leerEdad, nombreValido, normalizar } from './whatsapp-clase-cortesia.service';
import {
    estadoDeOfertas, textoOfertasParaPersona, textoDeOfertas, filtrarPorGenero,
    introDeOfertas, siguientePreguntaOferta, aplicarRespuestaOferta, opcionesDeFechas, fechaLegible, rangoLegible,
    ID_OFERTA, DATOS_OFERTA_VACIOS, precioConPromo, lineaDeValor, finDePromoLegible,
    datosDeTextoLibre, sedesDeOfertas, mensajeSinOfertaPorEdad, ofertaTraeComoPagar, variosDeportistas, anioConOferta,
    bloqueComoPagar, CIERRE_COMO_PAGAR, anioPorEdad, bloqueQueIncluye,
    type EstadoOfertas, type TipoOferta, type OfertaBot, type DatosOferta, type PasoOferta, type OpcionOferta,
} from './bot-ofertas.service';
import { etiquetaDeOfertas } from './whatsapp-bienvenida';
import type { ConvocatoriaDeLead } from './whatsapp-prospecto-lead.service';

export const FLUJO_PUERTA = 'puerta_desconocido';

/** Vigencia del flujo: pasado este tiempo la persona vuelve a empezar. */
export const VIGENCIA_FLUJO_PUERTA_MS = 24 * 60 * 60 * 1000;

/**
 * step de la pregunta con botones. Se conserva el nombre histórico del comodín
 * («ask_email») a propósito: lo leen la retoma, las métricas del buzón, el freno de
 * 24 h y las pruebas; la pregunta nueva ocupa el mismo lugar de la vieja.
 */
export const PASO_PUERTA_MENU = 'ask_email';

export const BOTON_PUERTA = {
    CLUB: 'sm_pd_club',
    INFO: 'sm_pd_info',
    OTRO: 'sm_pd_otro',
    SOY: 'sm_pd_soy',
    OTRO_NOMBRE: 'sm_pd_otro_nombre',
    CORTESIA: 'sm_pd_cortesia',
    INSCRIBIRME: 'sm_pd_inscribirme',
    PRECIOS: 'sm_pd_precios',
    /** Las ofertas vigentes (convocatorias…), en lugar de la clase cuando hoy no hay. */
    OFERTAS: 'sm_pd_ofertas',
} as const;

export function esBotonPuerta(id: string | null | undefined): boolean {
    return !!id && id.startsWith('sm_pd_');
}

/** Botones y filas de la convocatoria guiada (bot-ofertas: todos empiezan con `of_`). */
export function esBotonOferta(id: string | null | undefined): boolean {
    return !!id && id.startsWith('of_');
}

/** Títulos ≤ 20 caracteres (límite de Meta). */
export const BOTONES_PUERTA: BotonInteractivo[] = [
    { id: BOTON_PUERTA.CLUB, title: 'Ya soy del club' },
    { id: BOTON_PUERTA.INFO, title: 'Quiero información' },
    { id: BOTON_PUERTA.OTRO, title: 'Otro tema' },
];
const BOTONES_QUIERE: BotonInteractivo[] = [
    { id: BOTON_PUERTA.CORTESIA, title: 'Clase de cortesía' },
    { id: BOTON_PUERTA.INSCRIBIRME, title: 'Inscribirme' },
    { id: BOTON_PUERTA.PRECIOS, title: 'Solo precios' },
];

export const ENTEXTO_PUERTA = 'Responde *Ya soy del club*, *Quiero información* u *Otro tema*.';
const ENTEXTO_QUIERE = 'Responde *Clase de cortesía*, *Inscribirme* o *Solo precios*.';

/** Lo que la puerta usa de bot-ofertas (`estadoDeOfertas`). */
export type OfertasDePuerta = EstadoOfertas;

/**
 * Los botones de «¿Qué quieres hacer?». Con la clase de prueba disponible (o sin
 * estado), los de siempre. Sin clase hoy: el botón de las ofertas vigentes (por su
 * tipo: «Convocatorias») si hay, «Inscribirme» y «Solo precios». Pura.
 */
export function botonesQueQuiere(ofertas?: OfertasDePuerta | null): { botones: BotonInteractivo[]; enTexto: string } {
    if (!ofertas || ofertas.claseDePrueba.disponible) return { botones: BOTONES_QUIERE, enTexto: ENTEXTO_QUIERE };
    const etiqueta = etiquetaDeOfertas(ofertas.ofertas);
    const botones: BotonInteractivo[] = [
        ...(etiqueta ? [{ id: BOTON_PUERTA.OFERTAS, title: etiqueta.boton.slice(0, 20) }] : []),
        { id: BOTON_PUERTA.INSCRIBIRME, title: 'Inscribirme' },
        { id: BOTON_PUERTA.PRECIOS, title: 'Solo precios' },
    ];
    const enTexto = `Responde ${botones.map((b) => `*${b.title}*`).join(', ').replace(/, ([^,]*)$/, ' o $1')}.`;
    return { botones, enTexto };
}

export type PasoPuerta = 'menu' | 'club_nombre' | 'info_nombre' | 'info_edad' | 'info_acudiente' | 'info_quiere'
    /** Ya vio las ofertas: falta a cuál fecha quiere ir. */
    | 'info_oferta'
    /** Convocatoria guiada: una pregunta a la vez con botones (`datos.ultimoPaso` dice cuál). */
    | 'oferta';
/** En qué va la convocatoria guiada: una pregunta de bot-ofertas, o los pasos de la inscripción. */
export type PasoConvocatoria = PasoOferta | 'accion' | 'elegir_oferta' | 'nombre' | 'fecha'
    /** (Auditoría 2) «¿El deportista se llama *X*?» [Sí] [No, corregir]: solo con el Sí se inscribe. */
    | 'confirmar_nombre'
    /** (Auditoría 2) Tras la lista, un año nuevo: «¿Corrijo a nacida en X?» / «¿…para tu otro deportista?» [Sí] [No]. */
    | 'confirmar_anio'
    /** (Auditoría 2) Dos años en la respuesta al año: «¿Con cuál seguimos primero?». */
    | 'cual_primero';
export type QueQuiere = 'cortesia' | 'inscribirme' | 'precios' | 'ofertas';

export interface DatosPuerta {
    deportista?: string;
    edad?: number;
    fechaNacimiento?: string | null;
    acudiente?: string;
    /** Nombre del perfil de WhatsApp: el botón «Soy {nombre}» lo usa. */
    nombrePerfil?: string | null;
    /** Pidió escribir otro nombre de acudiente. */
    otroAcudiente?: boolean;
    grupoSugerido?: string | null;
    quiere?: QueQuiere;
    intentos?: number;
    /** Convocatoria guiada: lo que va respondiendo (bot-ofertas). */
    oferta?: DatosOferta;
    /** La última pregunta que se le hizo en la convocatoria guiada. */
    ultimoPaso?: PasoConvocatoria;
    /** Cómo eligió su año («2013 a 2014»), para el aviso a la escuela. */
    anioTexto?: string | null;
    /** Las ofertas que se le mostraron (ids) y la que eligió para inscribirse. */
    mostradas?: string[];
    ofertaId?: string | null;
    /** (2026-11-30) Habló de dos o más deportistas: tras la lista se le ofrece ver la del otro sin perderlo. */
    variosDeportistas?: boolean;
    /** (Auditoría 2) El año del otro deportista (dijo dos años): se le ofrece después de la lista del primero. */
    otroAnio?: number | null;
    /** (Auditoría 2) Los dos años entre los que elige con cuál seguir primero. */
    aniosPorElegir?: number[];
    /** (Auditoría 2) El año nuevo que se le preguntó si corrige (o si es de otro deportista). */
    anioPorConfirmar?: { anio: number; otro: boolean; genero?: DatosOferta['genero'] } | null;
    /** (Auditoría 2) El nombre que se le preguntó si es el del deportista (todavía sin su Sí). */
    nombrePropuesto?: string | null;
    /** (Auditoría 2) `oferta.nombre` lo confirmó con el Sí (o lo escribió en la pregunta del nombre y dijo Sí). */
    nombreConfirmado?: boolean;
    /**
     * (2026-11-30, B3) Las ofertas cuyo texto SÍ se le envió en esta conversación (con su «Cómo pagar»). `mostradas`
     * puede cambiar sin enviarlas (inscribirse en otra sede): el cierre solo dice «los datos que te envié arriba» de
     * estas. Estados viejos sin el campo: cuentan las `mostradas`.
     */
    vistas?: string[];
}

export interface EstadoPuerta { paso: PasoPuerta; datos: DatosPuerta }

/** Lo que queda en `school_signup_leads` al terminar el mini-registro. */
export interface LeadCompleto {
    deportista: string;
    fechaNacimiento: string | null;
    edad: number | null;
    acudiente: string | null;
    grupoSugerido: string | null;
    /** Con las ofertas, su tipo («convocatoria»; «oferta» si son de varios tipos). */
    quiere: Exclude<QueQuiere, 'ofertas'> | TipoOferta | 'oferta' | null;
    /** Inscripción a una convocatoria: sus datos estructurados (`source_detail.convocatoria`). */
    convocatoria?: ConvocatoriaDeLead | null;
}

export interface GrupoSugerido { linea: string | null; nombre: string | null }

export interface CtxPuerta {
    conversationId: string;
    schoolId: string;
    contactWaId: string;
    /** Envía un mensaje. `estado` null = terminal (cierra el flujo). */
    enviar: (texto: string, step: string, estado: EstadoPuerta | null,
        botones?: BotonInteractivo[], enTexto?: string, contexto?: Record<string, unknown>,
        /** `textoLista`: el botón que abre la lista (más de 3 opciones). */
        opciones?: { textoLista?: string }) => Promise<void>;
    /** Deja la conversación en el buzón y avisa a la escuela (push + correo con freno). */
    avisarEscuela: (motivo: 'club' | 'otro' | 'prospecto_sin_enlace', detalle: string | null) => Promise<void>;
    /** Nombre del perfil de WhatsApp (botón «Soy {nombre}»). */
    nombrePerfil?: () => Promise<string | null>;
    /** Edad dicha en mensajes anteriores (7 días): no se vuelve a preguntar. */
    edadPrevia?: () => Promise<number | null>;
    guardarLead: (lead: LeadCompleto) => Promise<void>;
    grupoPara: (edad: number) => Promise<GrupoSugerido>;
    precios: (edad: number | null) => Promise<string | null>;
    enlace: () => Promise<string | null>;
    /** Clase de cortesía: arranca el flujo existente con lo que ya se sabe. */
    cortesia: (datos: DatosPuerta, encabezado: string) => Promise<void>;
    /**
     * Qué se puede ofrecer hoy (bot-ofertas). Sin él se lee `estadoDeOfertas(schoolId)`
     * (caché de 60 s, falla cerrado para la clase de prueba). Pruebas: se inyecta.
     */
    ofertas?: () => Promise<OfertasDePuerta>;
    leerEstado?: (conversationId: string) => Promise<EstadoPuerta | null>;
    /**
     * Estado de la convocatoria guiada aunque el bot haya contestado otra cosa después
     * (una pregunta a mitad del flujo): con él, un botón `of_…` tocado más tarde sigue valiendo.
     */
    leerEstadoDeOferta?: (conversationId: string, opts?: { ignorarHumano?: boolean }) => Promise<EstadoPuerta | null>;
    ahora?: () => Date;
    /** (2026-11-30) Lo que escribió en estos días (año exacto, sede…): no se le vuelve a preguntar. */
    textosPrevios?: () => Promise<string[]>;
}

/**
 * El estado de ofertas del turno. Nunca lanza: `estadoDeOfertas` falla cerrado (sin
 * clase de prueba) si no puede leer; null solo si la función inyectada lanza.
 */
async function ofertasDePuerta(ctx: CtxPuerta): Promise<OfertasDePuerta | null> {
    return seguro(() => (ctx.ofertas ? ctx.ofertas() : estadoDeOfertas(ctx.schoolId)));
}

// ─── Textos ─────────────────────────────────────────────────────────────────

/** La pregunta de la puerta. `saludo`: la presentación de 24 h (vacío si ya se presentó). */
export function mensajeDePuerta(saludo: string): { texto: string; botones: BotonInteractivo[]; enTexto: string } {
    return {
        texto: (saludo ? `${saludo}\n\n` : '') + '¿Qué necesitas?',
        botones: BOTONES_PUERTA,
        enTexto: ENTEXTO_PUERTA,
    };
}

const primerNombre = (n: string) => n.trim().split(/\s+/)[0] ?? n;
const titulo = (n: string) => n.toLocaleLowerCase('es-CO').replace(/(^|\s)\S/g, (c) => c.toLocaleUpperCase('es-CO'));

// ─── Lectura de respuestas (pura) ───────────────────────────────────────────

export type OpcionDePuerta = 'club' | 'info' | 'otro';

/**
 * ¿Eligió una opción de la puerta? Por id, o escribiendo el título tal cual (el
 * modo asistido manda el texto sin botones). Comparación contra el mensaje
 * COMPLETO: «quiero información sobre el torneo» no es el botón. Pura.
 */
export function leerOpcionDePuerta(texto: string | null | undefined, botonId: string | null = null): OpcionDePuerta | null {
    if (botonId === BOTON_PUERTA.CLUB) return 'club';
    if (botonId === BOTON_PUERTA.INFO) return 'info';
    if (botonId === BOTON_PUERTA.OTRO) return 'otro';
    const n = normalizar(texto);
    if (!n) return null;
    if (/^(ya )?soy (del |de la |parte del |parte de la )?(club|escuela|academia|familia)$|^ya (soy|estoy) (inscrit[oa]|del club|en el club)$/.test(n)) return 'club';
    if (/^(quiero )?(mas )?(informacion|info)$|^quiero (mas )?info(rmacion)?$/.test(n)) return 'info';
    if (/^otro( tema)?$|^otra cosa$/.test(n)) return 'otro';
    return null;
}

/**
 * ¿Qué quiere hacer? Por botón o por palabra. `o.etiqueta`: el título del botón de
 * ofertas (el modo asistido lo manda como texto); con `o.hayOfertas`, «convocatoria»
 * escrito también es 'ofertas'. Pura.
 */
export function leerQueQuiere(
    texto: string | null | undefined, botonId: string | null = null,
    o: { hayOfertas?: boolean; etiqueta?: string | null } = {},
): QueQuiere | null {
    if (botonId === BOTON_PUERTA.CORTESIA) return 'cortesia';
    if (botonId === BOTON_PUERTA.INSCRIBIRME) return 'inscribirme';
    if (botonId === BOTON_PUERTA.PRECIOS) return 'precios';
    if (botonId === BOTON_PUERTA.OFERTAS) return 'ofertas';
    const n = normalizar(texto);
    if (!n) return null;
    if (/\bsolo (los )?(precios?|valores?)\b/.test(n)) return 'precios';
    if (o.hayOfertas && ((o.etiqueta && n === normalizar(o.etiqueta))
        || /\b(convocatorias?|pruebas? (para|de) (entrar|ingreso|ingresar|seleccion)|tryouts?|proximas fechas)\b/.test(n))) return 'ofertas';
    if (/\b(cortesia|prueba|probar|conocer|gratis)\b/.test(n)) return 'cortesia';
    if (/\b(inscrib\w*|matricul\w*|inscripcion)\b/.test(n)) return 'inscribirme';
    if (/\b(precios?|valores?|costos?|cuanto|tarifas?|solo precios)\b/.test(n)) return 'precios';
    return null;
}

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const EVASIVA = /^(no|ni|ya|nada|luego|despues|ahora|mas tarde|ok|okey|gracias|mmm+|jaja+|aja|bueno|vale|dale)\b|\b(no se|ni idea|no recuerdo|ya le digo|ya te digo|no tengo)\b/;
const PREFIJOS_DE_NOMBRE = /^(?:(?:mi|el|la|su)\s+(?:hij[oa]|nin[oa]|sobrin[oa]|nieto|nieta|deportista|atleta)\s+)?(?:(?:se llama|se llaman|es|se chama)\s+)?/i;

/**
 * Nombre del deportista (y, si lo dijo en el mismo mensaje, su edad o fecha de
 * nacimiento): «Sofía Gómez Uribe», «mi hija se llama Sofía, tiene 9 años»,
 * «Sofía Gómez 15/03/2014». Máximo 5 palabras de nombre: una frase no es un
 * nombre. null si no hay un nombre válido. Pura.
 */
export function leerNombreDeDeportista(
    texto: string | null | undefined, ahora: Date = new Date(),
): { nombre: string; edad?: number; fechaNacimiento?: string | null } | null {
    let t = String(texto ?? '').replace(/\s+/g, ' ').trim();
    if (!t || EMAIL.test(t)) return null;
    let edad: number | undefined;
    let fechaNacimiento: string | null | undefined;
    const fecha = t.match(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b|\b\d{4}[/.-]\d{1,2}[/.-]\d{1,2}\b/);
    const anos = t.match(/\b(?:tiene |de |con )?(\d{1,2})\s*(?:años|anos|año|ano)\b/i);
    if (fecha) {
        const e = leerEdad(fecha[0], ahora);
        if (e) { edad = e.edad; fechaNacimiento = e.fechaNacimiento; }
        t = t.replace(fecha[0], ' ');
    } else if (anos) {
        const e = Number(anos[1]);
        if (e >= 3 && e <= 90) edad = e;
        t = t.replace(anos[0], ' ');
    }
    t = t.replace(/[,;]+/g, ' ').replace(/\b(y|con|de|tiene|tengo|edad)\s*$/i, ' ').replace(/\s+/g, ' ').trim();
    t = t.replace(PREFIJOS_DE_NOMBRE, '').trim();
    if (t.split(' ').length > 5) return null;
    // «no sé», «ya le digo», «mmm», «luego»: una evasiva no es un nombre.
    if (EVASIVA.test(normalizar(t))) return null;
    const nombre = nombreValido(t);
    return nombre ? { nombre, ...(edad != null ? { edad, fechaNacimiento: fechaNacimiento ?? null } : {}) } : null;
}

/**
 * Dos (o más) deportistas en UN mensaje: «Valeria Pardo Rojas y Camila Pardo Rojas».
 * Cada uno con nombre y apellido (2+ palabras): «Juan y Pedro Gómez» no cuenta, porque «Juan»
 * solo no es un nombre completo. null si no son varios. Pura. Monster 2026-11-09: el embudo
 * contestó «no alcancé a leer el nombre» y después tomó solo a la primera.
 */
export function leerVariosDeportistas(texto: string | null | undefined): string[] | null {
    const t = String(texto ?? '').replace(/\s+/g, ' ').trim();
    if (!t || EMAIL.test(t) || /[0-9?¿]/.test(t)) return null;
    const partes = t.split(/\s+(?:y|e)\s+|\s*[&+/;]\s*/i).map((s) => s.trim()).filter(Boolean);
    if (partes.length < 2 || partes.length > 4) return null;
    const nombres = partes.map((p) => leerNombreDeDeportista(p)?.nombre ?? null);
    if (nombres.some((n) => !n || n.split(' ').length < 2)) return null;
    return nombres as string[];
}

// ─── Motor ──────────────────────────────────────────────────────────────────

/** Máximo de veces que se repite una pregunta que no se entendió. */
const MAX_INTENTOS = 2;

/** Arranca la puerta: UNA pregunta con tres botones. `saludo`: presentación de 24 h o ''. */
export async function iniciarPuerta(ctx: CtxPuerta, saludo: string): Promise<void> {
    const m = mensajeDePuerta(saludo);
    await ctx.enviar(m.texto, PASO_PUERTA_MENU, { paso: 'menu', datos: {} }, m.botones, m.enTexto);
}

/**
 * Turno de la puerta. true = lo resolvió este módulo. false = no era para acá:
 * sin flujo abierto, o texto libre en la pregunta de los botones (se aplican las
 * reglas de siempre), o un correo (arranca el OTP, camino alterno).
 */
export async function atenderTurnoPuerta(ctx: CtxPuerta, textoCrudo: string, botonId: string | null): Promise<boolean> {
    const texto = (textoCrudo || '').trim();
    let estado = await (ctx.leerEstado ?? leerEstadoDePuertaDeSupabase)(ctx.conversationId);
    // Un botón de la convocatoria guiada tocado después de que el bot contestó otra cosa: el estado de la convocatoria.
    if (esBotonOferta(botonId) && estado?.paso !== 'oferta') {
        // (2026-12-03) Tocar un botón de la convocatoria es una elección explícita: vale aunque una persona de la escuela
        // haya escrito en medio («Quedamos atentos»). Antes el bot olvidaba el paso y el interesado se quedaba sin respuesta.
        estado = await (ctx.leerEstadoDeOferta ?? leerEstadoDeOfertaDeSupabase)(ctx.conversationId, { ignorarHumano: true }) ?? estado;
    }
    if (estado?.paso === 'oferta') {
        // Con la convocatoria abierta, sus botones van a ella; los de otro flujo se sueltan.
        if (botonId && !esBotonOferta(botonId) && !esBotonPuerta(botonId)) return false;
        if (!esBotonOferta(botonId) && leerOpcionDePuerta(texto, botonId)) return elegirOpcion(ctx, leerOpcionDePuerta(texto, botonId)!);
        if (!botonId && /\b(asesor|una persona|hablar con (alguien|una persona|la escuela)|humano)\b/.test(normalizar(texto))) return false;
        if (!botonId && EMAIL.test(texto)) return false;
        return pasoConvocatoria(ctx, estado, texto, botonId);
    }
    const opcion = leerOpcionDePuerta(texto, botonId);

    // Botón de otro mensaje (la pregunta de arriba sigue en pantalla): vale igual.
    if (opcion && (botonId || estado?.paso === 'menu')) return elegirOpcion(ctx, opcion);
    if (!estado) {
        // Un botón viejo de «Quiero información» sin estado vigente: se atiende.
        if (esBotonPuerta(botonId)) return continuarSinEstado(ctx, botonId!);
        return false;
    }
    // Con flujo abierto, un botón de OTRA cosa es una elección explícita: se suelta.
    if (botonId && !esBotonPuerta(botonId)) return false;
    // «Necesito hablar con alguien»: lo atiende el bot general (escalación).
    if (!botonId && /\b(asesor|una persona|hablar con (alguien|una persona|la escuela)|humano)\b/.test(normalizar(texto))) return false;
    if (!botonId && EMAIL.test(texto)) return false;

    switch (estado.paso) {
        case 'menu': return false; // texto libre: reglas de siempre
        case 'club_nombre': return pasoClubNombre(ctx, estado, texto);
        case 'info_nombre': return pasoInfoNombre(ctx, estado, texto);
        case 'info_edad': return pasoInfoEdad(ctx, estado, texto);
        case 'info_acudiente': return pasoInfoAcudiente(ctx, estado, texto, botonId);
        case 'info_quiere': return pasoInfoQuiere(ctx, estado, texto, botonId);
        case 'info_oferta': return pasoInfoOferta(ctx, estado, texto, botonId);
        default: return false;
    }
}

async function continuarSinEstado(ctx: CtxPuerta, botonId: string): Promise<boolean> {
    if (botonId === BOTON_PUERTA.CLUB) return elegirOpcion(ctx, 'club');
    if (botonId === BOTON_PUERTA.INFO) return elegirOpcion(ctx, 'info');
    if (botonId === BOTON_PUERTA.OTRO) return elegirOpcion(ctx, 'otro');
    // El botón de ofertas de un mensaje viejo (flujo vencido): las ofertas de HOY, sin el registro.
    if (botonId === BOTON_PUERTA.OFERTAS) return mostrarOfertas(ctx, {}, await ofertasDePuerta(ctx), []);
    return false;
}

async function elegirOpcion(ctx: CtxPuerta, opcion: OpcionDePuerta): Promise<boolean> {
    if (opcion === 'club') {
        await ctx.enviar(
            'Perfecto 🙌 Para ubicarte: *¿cuál es el nombre completo del deportista?* (nombre y apellido)\n\n' +
            'Si prefieres verificarte ya, también puedes escribirme el *correo* con el que está registrado y te envío un código.',
            'puerta_club_pregunta', { paso: 'club_nombre', datos: {} });
        return true;
    }
    if (opcion === 'otro') {
        await ctx.enviar(
            'Entendido 🙌 Ya le avisé a la escuela. Cuéntanos por aquí qué necesitas y alguien te responde.',
            'puerta_otro_tema', null);
        await ctx.avisarEscuela('otro', null);
        return true;
    }
    // info: mini-registro. Si ya dijo la edad antes, no se le vuelve a preguntar.
    const perfil = await seguro(() => ctx.nombrePerfil?.());
    await ctx.enviar(
        '¡Con gusto! 🙌 Para decirte el grupo y los valores necesito unos datos cortos.\n\n' +
        '*¿Cómo se llama el deportista?* (nombre y apellido)',
        'puerta_info_nombre', { paso: 'info_nombre', datos: { nombrePerfil: perfil ?? null } });
    return true;
}

async function seguro<T>(f: () => Promise<T> | T | undefined): Promise<T | null> {
    try { return ((await f()) as T) ?? null; } catch { return null; }
}

// ── «Ya soy del club» ───────────────────────────────────────────────────────

async function pasoClubNombre(ctx: CtxPuerta, estado: EstadoPuerta, texto: string): Promise<boolean> {
    const leido = leerNombreDeDeportista(texto);
    if (!leido) {
        const intentos = (estado.datos.intentos ?? 0) + 1;
        if (intentos >= MAX_INTENTOS) {
            await ctx.enviar('Listo, ya pasé tu mensaje a la escuela y alguien te responde por aquí para ubicar tu ficha. 🙌',
                'puerta_club_recibido', null);
            await ctx.avisarEscuela('club', null);
            return true;
        }
        await ctx.enviar('No alcancé a leer el nombre. Escríbeme el *nombre y apellido* del deportista (por ejemplo: Sofía Gómez).',
            'puerta_club_pregunta', { paso: 'club_nombre', datos: { ...estado.datos, intentos } });
        return true;
    }
    await ctx.enviar(
        `¡Gracias! Le pasé a la escuela el nombre de *${leido.nombre}* y alguien te responde por aquí para ubicar tu ficha. 🙌\n\n` +
        'Por privacidad no te muestro datos hasta verificar que eres tú; si quieres hacerlo ya, escríbeme el *correo* ' +
        'con el que está registrado y te envío un código.',
        'puerta_club_recibido', null, undefined, undefined, { deportista_declarado: leido.nombre });
    await ctx.avisarEscuela('club', `Dice ser del club. Deportista: ${leido.nombre}.`);
    return true;
}

// ── «Quiero información»: mini-registro ─────────────────────────────────────

async function pasoInfoNombre(ctx: CtxPuerta, estado: EstadoPuerta, texto: string): Promise<boolean> {
    const ahora = (ctx.ahora ?? (() => new Date()))();
    const leido = leerNombreDeDeportista(texto, ahora);
    if (!leido) {
        const intentos = (estado.datos.intentos ?? 0) + 1;
        if (intentos >= MAX_INTENTOS) return cerrarSinDatos(ctx, estado.datos);
        await ctx.enviar('No alcancé a leer el nombre. Escríbeme el *nombre y apellido* del deportista (por ejemplo: Sofía Gómez).',
            'puerta_info_nombre', { paso: 'info_nombre', datos: { ...estado.datos, intentos } });
        return true;
    }
    const datos: DatosPuerta = { ...estado.datos, deportista: leido.nombre, intentos: 0 };
    // La edad pudo venir en el mismo mensaje o en uno anterior: no se repite.
    const edad = leido.edad ?? (await seguro(() => ctx.edadPrevia?.())) ?? undefined;
    if (edad != null) {
        datos.edad = edad;
        datos.fechaNacimiento = leido.fechaNacimiento ?? null;
        return pedirAcudiente(ctx, datos);
    }
    await ctx.enviar(`¿Qué *edad* tiene ${primerNombre(leido.nombre)}? (o su fecha de nacimiento, por ejemplo 15/03/2014)`,
        'puerta_info_edad', { paso: 'info_edad', datos });
    return true;
}

async function pasoInfoEdad(ctx: CtxPuerta, estado: EstadoPuerta, texto: string): Promise<boolean> {
    const ahora = (ctx.ahora ?? (() => new Date()))();
    const e = leerEdad(texto, ahora);
    if (!e) {
        const intentos = (estado.datos.intentos ?? 0) + 1;
        if (intentos >= MAX_INTENTOS) return cerrarSinDatos(ctx, estado.datos);
        await ctx.enviar('Necesito la *edad* en números (por ejemplo: 9) o la fecha de nacimiento (15/03/2014).',
            'puerta_info_edad', { paso: 'info_edad', datos: { ...estado.datos, intentos } });
        return true;
    }
    return pedirAcudiente(ctx, { ...estado.datos, edad: e.edad, fechaNacimiento: e.fechaNacimiento, intentos: 0 });
}

async function pedirAcudiente(ctx: CtxPuerta, datos: DatosPuerta): Promise<boolean> {
    const grupo = datos.edad != null ? await seguro(() => ctx.grupoPara(datos.edad!)) : null;
    const siguiente: DatosPuerta = { ...datos, grupoSugerido: grupo?.nombre ?? datos.grupoSugerido ?? null };
    const perfil = siguiente.nombrePerfil ?? (await seguro(() => ctx.nombrePerfil?.()));
    siguiente.nombrePerfil = perfil ?? null;
    if (perfil && nombreValido(perfil)) {
        await ctx.enviar('¿A nombre de quién dejo el registro?', 'puerta_info_acudiente',
            { paso: 'info_acudiente', datos: siguiente },
            [{ id: BOTON_PUERTA.SOY, title: `Soy ${primerNombre(perfil)}`.slice(0, 20) },
                { id: BOTON_PUERTA.OTRO_NOMBRE, title: 'Otro nombre' }],
            `Responde con el *nombre del acudiente* (por ejemplo: ${titulo(perfil)}).`);
        return true;
    }
    await ctx.enviar('¿A nombre de quién dejo el registro? Escríbeme el *nombre del acudiente*.',
        'puerta_info_acudiente', { paso: 'info_acudiente', datos: siguiente });
    return true;
}

async function pasoInfoAcudiente(ctx: CtxPuerta, estado: EstadoPuerta, texto: string, botonId: string | null): Promise<boolean> {
    const d = estado.datos;
    if (botonId === BOTON_PUERTA.SOY && d.nombrePerfil) return pedirQueQuiere(ctx, { ...d, acudiente: titulo(d.nombrePerfil), intentos: 0 });
    if (botonId === BOTON_PUERTA.OTRO_NOMBRE) {
        await ctx.enviar('Escríbeme el *nombre del acudiente*.', 'puerta_info_acudiente',
            { paso: 'info_acudiente', datos: { ...d, otroAcudiente: true } });
        return true;
    }
    const nombre = nombreValido(texto);
    if (!nombre || nombre.split(' ').length > 6) {
        const intentos = (d.intentos ?? 0) + 1;
        // Sin nombre de acudiente el lead sirve igual: se sigue con lo que hay.
        if (intentos >= MAX_INTENTOS) return pedirQueQuiere(ctx, { ...d, intentos: 0 });
        await ctx.enviar('Escríbeme el *nombre del acudiente* (nombre y apellido).', 'puerta_info_acudiente',
            { paso: 'info_acudiente', datos: { ...d, intentos } });
        return true;
    }
    return pedirQueQuiere(ctx, { ...d, acudiente: nombre, intentos: 0 });
}

async function pedirQueQuiere(ctx: CtxPuerta, datos: DatosPuerta): Promise<boolean> {
    const para = datos.deportista ? ` para *${primerNombre(datos.deportista)}*` : '';
    const { botones, enTexto } = botonesQueQuiere(await ofertasDePuerta(ctx));
    await ctx.enviar(`¿Qué quieres hacer${para}?`, 'puerta_info_quiere',
        { paso: 'info_quiere', datos }, botones, enTexto);
    return true;
}

async function pasoInfoQuiere(ctx: CtxPuerta, estado: EstadoPuerta, texto: string, botonId: string | null): Promise<boolean> {
    const ofertas = await ofertasDePuerta(ctx);
    const quiere = leerQueQuiere(texto, botonId, {
        hayOfertas: !!ofertas?.ofertas.length, etiqueta: ofertas ? etiquetaDeOfertas(ofertas.ofertas)?.boton : null,
    });
    if (!quiere) {
        const intentos = (estado.datos.intentos ?? 0) + 1;
        // No eligió: se cierra con lo que pidió por defecto (los valores) y la escuela lo ve.
        if (intentos >= MAX_INTENTOS) return cerrarMiniRegistro(ctx, { ...estado.datos, quiere: 'precios' }, ofertas);
        const { botones, enTexto } = botonesQueQuiere(ofertas);
        await ctx.enviar('Elige una opción para seguir:', 'puerta_info_quiere',
            { paso: 'info_quiere', datos: { ...estado.datos, intentos } }, botones, enTexto);
        return true;
    }
    return cerrarMiniRegistro(ctx, { ...estado.datos, quiere }, ofertas);
}

/** «convocatoria» si todas las ofertas son de un tipo; «oferta» si son de varios. Pura. */
function interesDe(ofertas: OfertasDePuerta): TipoOferta | 'oferta' {
    const tipos = [...new Set(ofertas.ofertas.map((o) => o.tipo))];
    return tipos.length === 1 ? tipos[0] : 'oferta';
}

/** Lo que se le dice a quien pide la clase de prueba un día sin clase. */
export const SIN_CLASE_DE_PRUEBA_HOY = 'Por ahora no estamos agendando clases de prueba.';

/**
 * Cierre con los datos completos: lead COMPLETO, el grupo, los valores y el
 * enlace de inscripción. Con «Clase de cortesía» sigue el flujo de cortesía ya
 * sabiendo nombre, edad y acudiente (va directo al resumen al elegir horario).
 * Sin clase de prueba hoy (`ofertas`), la clase nunca arranca: con ofertas
 * vigentes se muestran ellas; sin ofertas, los valores y el enlace.
 */
async function cerrarMiniRegistro(ctx: CtxPuerta, datos: DatosPuerta, ofertas?: OfertasDePuerta | null): Promise<boolean> {
    const sinClase = !!ofertas && !ofertas.claseDePrueba.disponible;
    const hayOfertas = !!ofertas?.ofertas.length;
    // «Clase de cortesía» (botón de un mensaje viejo o escrito) un día sin clase: no se arranca.
    const aviso = datos.quiere === 'cortesia' && sinClase ? SIN_CLASE_DE_PRUEBA_HOY : '';
    if (aviso) datos = { ...datos, quiere: hayOfertas ? 'ofertas' : 'precios' };
    if (datos.quiere === 'ofertas') {
        if (hayOfertas) return mostrarOfertas(ctx, datos, ofertas!, [aviso]);
        datos = { ...datos, quiere: 'precios' }; // las ofertas vencieron entre el botón y el toque
    }
    const deportista = datos.deportista ?? '';
    const edad = datos.edad ?? null;
    await seguro(() => ctx.guardarLead({
        deportista, fechaNacimiento: datos.fechaNacimiento ?? null, edad,
        acudiente: datos.acudiente ?? null, grupoSugerido: datos.grupoSugerido ?? null,
        quiere: (datos.quiere as LeadCompleto['quiere']) ?? null,
    }));
    const grupo = edad != null ? await seguro(() => ctx.grupoPara(edad)) : null;
    const precios = await seguro(() => ctx.precios(edad));
    const enlace = await seguro(() => ctx.enlace());
    const registrado = `Listo${datos.acudiente ? `, ${primerNombre(datos.acudiente)}` : ''}: registré a *${deportista}*` +
        (edad != null ? ` (${edad} años)` : '') + '. 🙌';
    const cuerpo = [
        registrado,
        aviso,
        grupo?.linea ?? '',
        precios ?? '',
        enlace && datos.quiere !== 'precios'
            ? `Aquí puedes ${datos.quiere === 'inscribirme' ? 'hacer la inscripción' : 'ver los grupos y los valores, e inscribirte'}: ${enlace}`
            : enlace ? `Si quieres inscribirte, este es el enlace: ${enlace}` : '',
    ].filter(Boolean).join('\n\n');

    if (datos.quiere === 'cortesia') {
        await ctx.cortesia(datos, cuerpo);
        return true;
    }
    if (!enlace) {
        await ctx.enviar(`${cuerpo}\n\nYa le avisé a la escuela con tus datos y alguien te responde por aquí con la información de inscripción.`,
            'puerta_info_listo', null);
        await ctx.avisarEscuela('prospecto_sin_enlace', null);
        return true;
    }
    await ctx.enviar(`${cuerpo}\n\nSi te queda alguna duda, escríbela por aquí y la escuela te responde.`, 'puerta_info_listo', null);
    return true;
}

// ── Ofertas vigentes (convocatorias…) ───────────────────────────────────────

/**
 * Las ofertas de hoy (`textoOfertasParaPersona`: títulos, fechas, lugares y «cómo
 * inscribirse» salen de la base) y la pregunta de a cuál fecha quiere ir. El lead
 * queda con `quiere` = el tipo de la oferta. false si no hay ofertas (sigue lo de siempre).
 * Si la escuela tiene preguntas antes de las ofertas (`preguntasOfertas`), la
 * convocatoria guiada (una pregunta a la vez; lo que el registro ya sabe no se pregunta).
 */
async function mostrarOfertas(ctx: CtxPuerta, datos: DatosPuerta, ofertas: OfertasDePuerta | null, previos: string[]): Promise<boolean> {
    const texto = ofertas ? textoOfertasParaPersona(ofertas) : null;
    if (!ofertas || !texto) return false;
    const edad = datos.edad ?? null;
    if (datos.deportista) {
        await seguro(() => ctx.guardarLead({
            deportista: datos.deportista!, fechaNacimiento: datos.fechaNacimiento ?? null, edad,
            acudiente: datos.acudiente ?? null, grupoSugerido: datos.grupoSugerido ?? null, quiere: interesDe(ofertas),
        }));
    }
    const registrado = datos.deportista
        ? `Listo${datos.acudiente ? `, ${primerNombre(datos.acudiente)}` : ''}: registré a *${datos.deportista}*`
            + (edad != null ? ` (${edad} años)` : '') + '. 🙌'
        : '';
    if (ofertas.preguntasOfertas) {
        const encabezado = [registrado, ...previos].filter(Boolean).join('\n\n');
        const anio = anioDelRegistro(datos, ofertas.hoy);
        return iniciarConvocatoria(ctx, { ...(anio != null ? { anio } : {}), ...(datos.deportista ? { nombre: datos.deportista } : {}) },
            { encabezado, ofertas, datos });
    }
    // (Monster 2026-11-26) La inscripción a una convocatoria es a TODAS sus fechas, en orden: nunca se elige una.
    const pregunta = datos.deportista ? `¿Inscribo a *${primerNombre(datos.deportista)}* a la convocatoria? Es a *todas sus fechas*, en orden. Respóndeme *sí* y se lo paso a la escuela 🙌`
        : '¿Te inscribo a la convocatoria? Es a *todas sus fechas*, en orden. Respóndeme *sí* y se lo paso a la escuela 🙌';
    await ctx.enviar([registrado, ...previos, texto, pregunta].filter(Boolean).join('\n\n'), 'puerta_info_ofertas',
        { paso: 'info_oferta', datos: { ...datos, quiere: 'ofertas', intentos: 0 } });
    return true;
}

const SOLO_CORTESIA = /^(ok|okey|okay|oki|gracias|muchas gracias|mil gracias|listo|dale|vale|bueno|perfecto|genial|super|si|claro|de acuerdo|entendido|ya)( (gracias|muchas gracias))?$/;

/**
 * La fecha que eligió (como la escriba: «la del sábado 5 a las 7»): la escuela recibe el
 * aviso con los datos del registro y la conversación queda pendiente de ella. Sin cobros.
 * Una pregunta o un «gracias» no es la elección: lo atiende el bot de siempre.
 */
async function pasoInfoOferta(ctx: CtxPuerta, estado: EstadoPuerta, texto: string, botonId: string | null): Promise<boolean> {
    if (botonId === BOTON_PUERTA.OFERTAS) return mostrarOfertas(ctx, estado.datos, await ofertasDePuerta(ctx), []);
    if (botonId) return false;
    const n = normalizar(texto);
    if (!n || texto.includes('?') || SOLO_CORTESIA.test(n) || n.split(' ').length > 40) return false;
    const d = estado.datos;
    const eleccion = texto.replace(/\s+/g, ' ').trim().slice(0, 200);
    const quien = d.deportista ? ` a *${primerNombre(d.deportista)}*` : '';
    await ctx.enviar(`¡Listo! 🙌 Le pasé a la escuela que quieres inscribir${quien} en: «${eleccion}». La escuela te confirma el cupo por aquí.`,
        'puerta_info_listo', null, undefined, undefined, { pendiente_escuela: `inscripción: ${eleccion}`.slice(0, 300) });
    const ofertas = await ofertasDePuerta(ctx);
    const que = (ofertas ? etiquetaDeOfertas(ofertas.ofertas)?.boton : null) ?? 'Oferta';
    await ctx.avisarEscuela('otro', [
        `Inscripción (${que.toLocaleLowerCase('es-CO')}): «${eleccion}».`,
        d.deportista ? `Deportista: ${d.deportista}${d.edad != null ? ` (${d.edad} años)` : ''}.` : '',
        d.fechaNacimiento ? `Nacimiento: ${d.fechaNacimiento}.` : '',
        d.acudiente ? `Acudiente: ${d.acudiente}.` : '',
    ].filter(Boolean).join(' '));
    return true;
}

// ── Convocatoria guiada: una pregunta a la vez (Monster 2026-11-25) ─────────
//
// QUÉ preguntar y con qué opciones lo decide bot-ofertas (`siguientePreguntaOferta`,
// `aplicarRespuestaOferta`); aquí solo la conversación: botones (2–3 opciones) o
// lista (más de 3, botón «Elegir»), el estado en el payload y la inscripción.

/** step de las preguntas de la convocatoria guiada cuando quien llama no da otro. */
export const PASO_PUERTA_OFERTA = 'puerta_oferta';
/** step de los mensajes con las ofertas elegidas y la promo (sin estado: el estado va en los botones de después). */
export const PASO_PUERTA_OFERTA_LISTA = 'puerta_oferta_lista';

/** Tope por mensaje: WhatsApp admite 4096 caracteres; el margen es para la coletilla de baja. */
export const LARGO_MAX_MENSAJE_OFERTAS = 3900;
/** Cuerpo máximo de un mensaje con botones (límite de Meta). */
const LARGO_MAX_CUERPO_BOTONES = 1024;
const TEXTO_LISTA = 'Elegir';
const PREGUNTA_ACCION = '¿Qué quieres hacer? 👇';
const A_LA_ESCUELA = 'Listo, la escuela te escribe por aquí 🙌';

/** Opciones de bot-ofertas como botones (≤ 3) o filas de lista (más). */
function botonesDe(opciones: OpcionOferta[], seccion?: string): BotonInteractivo[] {
    return opciones.map((o) => ({
        id: o.id, title: o.titulo, ...(o.descripcion ? { descripcion: o.descripcion } : {}), ...(seccion ? { seccion } : {}),
    }));
}

/** Respaldo en texto de las opciones (modo asistido o si Meta rechaza los botones). */
function enTextoDe(botones: BotonInteractivo[]): string | undefined {
    if (!botones.length) return undefined;
    const t = botones.map((b) => `*${b.title}*`);
    return `Responde ${t.length > 1 ? `${t.slice(0, -1).join(', ')} o ${t[t.length - 1]}` : t[0]}.`;
}

/** Envía una pregunta del flujo con su estado (botones o lista según cuántas opciones). */
async function preguntarConvocatoria(
    ctx: CtxPuerta, texto: string, datos: DatosPuerta, paso: PasoConvocatoria, botones: BotonInteractivo[],
    op: { step?: string; contexto?: Record<string, unknown>; intentos?: number } = {},
): Promise<void> {
    await ctx.enviar(texto, op.step ?? PASO_PUERTA_OFERTA,
        { paso: 'oferta', datos: { ...datos, quiere: 'ofertas', ultimoPaso: paso, intentos: op.intentos ?? 0 } },
        botones.length ? botones : undefined, enTextoDe(botones), op.contexto,
        botones.length > 3 || botones.some((b) => b.seccion) ? { textoLista: TEXTO_LISTA } : undefined);
}

/**
 * Arranca la convocatoria guiada: la presentación de la escuela (`introDeOfertas`) y
 * la primera pregunta (lo que ya se sabe en `prefill` no se pregunta). false si la
 * escuela no tiene preguntas configuradas o no hay ofertas vigentes: quien llama
 * sigue con lo de siempre.
 *   - `encabezado`: va antes (saludo, «no tenemos clases de prueba…»).
 *   - `ofertas`: el estado ya leído en el turno (sin él, se lee).
 *   - `step` / `contexto`: los del primer mensaje (el bot pasa el de su freno).
 *   - `datos`: lo que la puerta ya sabe (mini-registro).
 */
export async function iniciarConvocatoria(
    ctx: CtxPuerta, prefill: Partial<DatosOferta> = {},
    opciones: {
        encabezado?: string; ofertas?: OfertasDePuerta | null; step?: string; contexto?: Record<string, unknown>; datos?: DatosPuerta;
    } = {},
): Promise<boolean> {
    const ofertas = opciones.ofertas !== undefined ? opciones.ofertas : await ofertasDePuerta(ctx);
    if (!ofertas?.ofertas.length || !ofertas.preguntasOfertas) return false;
    const datos: DatosPuerta = {
        ...(opciones.datos ?? {}),
        oferta: { ...DATOS_OFERTA_VACIOS, ...prefill },
        mostradas: undefined, ofertaId: null,
    };
    const previos = [opciones.encabezado, introDeOfertas(ofertas)];
    return siguientePaso(ctx, ofertas, datos, previos, { step: opciones.step, contexto: opciones.contexto });
}

/** La pregunta que sigue, o las ofertas si ya se sabe lo necesario. */
async function siguientePaso(
    ctx: CtxPuerta, ofertas: OfertasDePuerta, datos: DatosPuerta, previos: (string | null | undefined)[],
    op: { step?: string; contexto?: Record<string, unknown>; intentos?: number } = {},
): Promise<boolean> {
    const p = siguientePreguntaOferta(ofertas, datos.oferta ?? DATOS_OFERTA_VACIOS);
    if (p.paso === 'lista') return mostrarElegidas(ctx, ofertas, datos, p.ofertas, previos, op);
    const texto = [...previos, p.texto].map((x) => (x ?? '').trim()).filter(Boolean).join('\n\n');
    await preguntarConvocatoria(ctx, texto, datos, p.paso, botonesDe(p.opciones), op);
    return true;
}

/** Las ofertas en mensajes: todas en uno si caben; si no, una por mensaje. Pura. */
export function mensajesDeOfertas(
    ofertas: OfertaBot[], estado: Pick<EstadoOfertas, 'hoy' | 'notaOfertas' | 'descuentoPromo'>, encabezado = '',
    largoMax = LARGO_MAX_MENSAJE_OFERTAS,
    /** El momento para la promo de la escuela (por defecto, ahora). */
    ahora?: Date | number,
): string[] {
    const junta = (...xs: (string | null | undefined)[]) => xs.map((x) => (x ?? '').trim()).filter(Boolean).join('\n\n');
    if (!ofertas.length) return [];
    const todo = junta(encabezado, textoDeOfertas(ofertas, estado, { ahora }));
    if (todo.length <= largoMax) return [todo];
    return ofertas.map((o, i) => junta(i === 0 ? encabezado : '', textoDeOfertas([o], estado, { ahora })).slice(0, largoMax));
}

/**
 * Botones del final (máx. 3 de WhatsApp): inscribirse, UNO del medio y una persona. (2026-12-01) El del medio es
 * [Cómo pagar] si la convocatoria que vio trae su bloque «Cómo pagar» (66 de 90 que recibieron el precio nunca
 * llegaron a ver cómo pagar); si no, la evaluación (si la escuela tiene la nota). «Cómo es la evaluación» sigue
 * disponible escrita, y como botón tras la respuesta de [Cómo pagar]. `op`: qué del medio se permite.
 */
function botonesDeAccion(
    ofertas: OfertasDePuerta, d: DatosPuerta, op: { evaluacion?: boolean; comoPagar?: boolean } = {},
): BotonInteractivo[] {
    const conPagar = op.comoPagar !== false && ofertasMostradas(ofertas, d).some((o) => !!bloqueComoPagar(o));
    const conEvaluacion = op.evaluacion !== false && !!ofertas.notaOfertas;
    return [
        { id: ID_OFERTA.INSCRIBIRME, title: 'Quiero inscribirme' },
        ...(conPagar ? [{ id: ID_OFERTA.COMO_PAGAR, title: 'Cómo pagar' }]
            : conEvaluacion ? [{ id: ID_OFERTA.EVALUACION, title: 'Cómo es la evaluación' }] : []),
        { id: ID_OFERTA.PERSONA, title: 'Hablar con alguien' },
    ];
}

/** step de los recordatorios dentro de la ventana de 24 h a quien recibió la convocatoria y no contestó. */
export const PASO_SEGUIMIENTO_CONVOCATORIA_2H = 'convocatoria_seguimiento_2h';
export const PASO_SEGUIMIENTO_CONVOCATORIA_20H = 'convocatoria_seguimiento_20h';

/**
 * (2026-12-01) Recordatorio a quien recibió su convocatoria y no contestó (lo llama el cron de
 * `whatsapp-convocatoria-seguimiento.service`, a las ~2 h y a las ~20 h). Reenvía la pregunta de la acción con los
 * mismos botones y el MISMO estado (lo que toque después sigue el flujo). Solo si el estado sigue en la acción y la
 * convocatoria que vio sigue vigente en los datos; el texto no trae valores ni promete cupo. false = no aplica.
 */
export async function recordarConvocatoria(ctx: CtxPuerta, etapa: '2h' | '20h'): Promise<boolean> {
    const estado = await (ctx.leerEstadoDeOferta ?? leerEstadoDeOfertaDeSupabase)(ctx.conversationId);
    if (!estado || estado.paso !== 'oferta' || estado.datos.ultimoPaso !== 'accion') return false;
    const ofertas = await ofertasDePuerta(ctx);
    if (!ofertas?.ofertas.length || !ofertasMostradas(ofertas, estado.datos).length) return false;
    const nombre = estado.datos.oferta?.nombre ?? estado.datos.deportista ?? null;
    const texto = etapa === '2h'
        ? '¿Pudiste revisar la convocatoria que te compartí? 🙌 Si tienes dudas de la evaluación o de cómo pagar, te ayudo por aquí.'
        : `Hola 👋 Te escribo una última vez: la convocatoria que te compartí sigue vigente. ¿Te ayudo a separar el cupo${nombre ? ` de *${nombre}*` : ''} hoy?`;
    await preguntarConvocatoria(ctx, texto, estado.datos, 'accion', botonesDeAccion(ofertas, estado.datos), {
        step: etapa === '2h' ? PASO_SEGUIMIENTO_CONVOCATORIA_2H : PASO_SEGUIMIENTO_CONVOCATORIA_20H,
    });
    return true;
}

/**
 * (2026-12-01) La respuesta a [Cómo pagar]: el bloque «Cómo pagar» de la convocatoria que vio, TAL CUAL de los datos
 * (el mismo de `respuestaDeDineroDesdeDatos`; nunca texto de dinero inventado), el pedido del comprobante y el cierre
 * «¿Te ayudo a separar el cupo…?». Con varias convocatorias que traen bloques distintos, cada uno con su título.
 * null si ninguna trae el bloque. Nunca dice «aprobado». Pura.
 */
export function textoComoPagarDeConvocatoria(mostradas: OfertaBot[], nombre: string | null): string | null {
    const con = mostradas.map((o) => ({ o, bloque: bloqueComoPagar(o) })).filter((x) => !!x.bloque);
    if (!con.length) return null;
    const unicos = [...new Set(con.map((x) => x.bloque!))];
    const cuerpo = unicos.length === 1
        ? unicos[0]
        : con.map((x) => `*${x.o.titulo}*\n${x.bloque}`).join('\n\n');
    return `${cuerpo}\n\n${CIERRE_COMO_PAGAR}\n\n¿Te ayudo a separar el cupo${nombre ? ` de *${nombre}*` : ''} hoy?`;
}

/**
 * La(s) oferta(s) que le aplican con el texto de la escuela (sin la nota), la promo
 * vigente si hay, y aparte «¿Qué quieres hacer? 👇» con los botones del final (el
 * texto largo va solo: un mensaje con botones admite 1024 caracteres).
 */
async function mostrarElegidas(
    ctx: CtxPuerta, ofertas: OfertasDePuerta, datos: DatosPuerta, elegidas: OfertaBot[], previos: (string | null | undefined)[],
    op: { step?: string; contexto?: Record<string, unknown> } = {},
): Promise<boolean> {
    const encabezado = previos.map((x) => (x ?? '').trim()).filter(Boolean).join('\n\n');
    // (2026-11-30) Con su año conocido y ninguna oferta para él (fuera de 4–50 o de los rangos): mensaje claro y la
    // escuela lo ve. Nunca se le muestran las convocatorias de otros años.
    if (!elegidas.length && datos.oferta?.anio != null) {
        // (Auditoría 2) Si su año SÍ tiene convocatoria pero no de su género, se le dice eso (nunca «por su edad»).
        const anio = datos.oferta.anio;
        const g = datos.oferta.genero;
        const porGenero = !!g && anioConOferta(ofertas.ofertas, anio, ofertas.hoy, ofertas.edadesOfertas ?? null);
        const mensaje = porGenero
            ? `Por ahora no tenemos una convocatoria ${g === 'femenino' ? 'femenina' : 'masculina'} para ${g === 'femenino' ? 'nacidas' : 'nacidos'} en ${anio} 🙏\n\nLe pasé tu mensaje a la escuela para que te cuente si hay otra opción.`
            : mensajeSinOfertaPorEdad(ofertas, anio);
        await ctx.enviar([encabezado, mensaje].filter(Boolean).join('\n\n'),
            'puerta_info_listo', null, undefined, undefined,
            { pendiente_escuela: porGenero ? 'convocatoria: sin oferta para su género' : 'convocatoria: sin oferta para su edad', ...(op.contexto ?? {}) });
        await ctx.avisarEscuela('otro', `${resumenDeConvocatoria(datos)} ${porGenero ? 'Ninguna convocatoria de su género le aplica.' : 'Ninguna convocatoria le aplica por su edad.'}`);
        return true;
    }
    let lista = elegidas.length ? elegidas : filtrarPorGenero(ofertas.ofertas, datos.oferta?.genero ?? null);
    if (!lista.length) lista = [];
    if (!lista.length) {
        // Nada de su perfil: no se le manda lo que no le sirve; la escuela le escribe.
        await ctx.enviar([encabezado, A_LA_ESCUELA].filter(Boolean).join('\n\n'), 'puerta_info_listo', null, undefined, undefined,
            { pendiente_escuela: 'convocatoria: sin oferta para su perfil', ...(op.contexto ?? {}) });
        await ctx.avisarEscuela('otro', `${resumenDeConvocatoria(datos)} Ninguna oferta vigente le aplica.`);
        return true;
    }
    // Con el género elegido, una nota de sesión que solo reparte por género («Una cancha femenino y otra masculino») sobra.
    if (datos.oferta?.genero) lista = lista.map((o) => ({ ...o, sesiones: o.sesiones.map((x) => (notaDeGenero(x.notas) ? { ...x, notas: null } : x)) }));
    const mensajes = mensajesDeOfertas(lista, ofertas, encabezado, undefined, ctx.ahora?.());
    for (let i = 0; i < mensajes.length; i++) {
        await ctx.enviar(mensajes[i], i === 0 && op.step ? op.step : PASO_PUERTA_OFERTA_LISTA, null, undefined, undefined,
            i === 0 ? op.contexto : undefined);
    }
    const promo = (ofertas.promoOfertas ?? '').trim();
    if (promo) await ctx.enviar(promo, PASO_PUERTA_OFERTA_LISTA, null);
    // (2026-11-30) Dos hijos: el otro no se pierde (si ya dijo su año, se le recuerda).
    const otro = datos.otroAnio != null
        ? `Cuando quieras te muestro la de tu otro deportista (nacido en ${datos.otroAnio}): escríbeme *el otro* 🙌\n\n`
        : datos.variosDeportistas
            ? 'Cuando quieras, escríbeme el año de nacimiento de tu otro deportista y te muestro la suya 🙌\n\n' : '';
    const ids = lista.map((o) => o.id);
    // (Auditoría 2) `vistas` solo cuenta lo que se le ENVIÓ; un estado viejo sin el campo: nada visto.
    const vistas = [...new Set([...(datos.vistas ?? []), ...ids])];
    const conLista: DatosPuerta = { ...datos, mostradas: ids, vistas };
    await preguntarConvocatoria(ctx, `${otro}${PREGUNTA_ACCION}`, conLista, 'accion', botonesDeAccion(ofertas, conLista));
    return true;
}

/** ¿Pregunta si puede / si aplica («mi hija nació en 2015, ¿puede?»)? */
const PREGUNTA_PERMISO = /\b(puede|pueden|podria|podrian|aplica|aplican|sirve|recibe|reciben|acepta|aceptan|hay para|edad|edades)\b/;
/** ¿Pregunta por horario o fechas («¿y en la sede Norte a qué hora?»)? */
const PREGUNTA_HORARIO = /\b(a que hora|hora|horas|horario|horarios|cuando|que dias|fechas?|dias)\b/;
const PASOS_TRAS_LISTA: ReadonlySet<string> = new Set(['accion', 'elegir_oferta', 'nombre', 'fecha', 'confirmar_nombre', 'confirmar_anio']);
const mismaSedeTexto = (a: string | null | undefined, b: string | null | undefined) =>
    !!a && !!b && normalizar(a) === normalizar(b);
/**
 * (Auditoría 2, d) Después de la lista, un año nuevo SOLO se considera si va pegado a «nació / es del / perdón / me
 * equivoqué / corrijo» (y el mensaje no habla de torneo, categoría, temporada…): aun así NO cambia nada; se pregunta.
 */
const ANCLA_CORRECCION = /(?:\bnac(?:i|io|ida|ido)\b|\bes(?:\s+del?)?|\bera(?:\s+del?)?|\bperdon|\bme equivoque|\bcorrijo|\bmejor dicho|\ben realidad)\s*[:,-]?\s*(?:(?:el|en|del?|ano)\s+)*$/;
const CONTEXTO_SIN_NACIMIENTO = /\b(torneo\w*|campeonato\w*|categoria\w*|temporada\w*|convocatorias? (para|de|del)|(juega|juegan|jugo|jugaba|entrena|entrenan|entreno|entrenaba) con|liga\w*|copa|festival\w*|intercolegiad\w*|desde|hace)\b/;
/** Señales de OTRO deportista («el otro», «mi otro hijo», «también», «la hermana», «la mamá», «yo»). */
const OTRO_DEPORTISTA = /\b(otr[oa]s?|tambien|herman[oa]s?|hermanit[oa]s?|mama|papa|yo|para mi)\b/;
/** «Sí» / «No» escritos a una pregunta de confirmación. */
const ES_SI = /^(si+|sip|correcto|exacto|asi es|eso|eso es|si senor|si senora|si es|si correcto|ok si|claro|claro que si|dale|confirmo|afirmativo)$/;
const ES_NO = /^(no|nop|no es|no senor|no senora|no gracias|negativo)\b/;

/** El año nuevo (≠ `actual`) que el texto da pegado a «nació / es del / perdón…», si es uno solo. Pura. */
function anioDeCorreccion(texto: string, hoy: string, actual: number | null): number | null {
    const t = normalizar(texto);
    if (CONTEXTO_SIN_NACIMIENTO.test(t)) return null;
    const anioHoy = Number(hoy.slice(0, 4));
    const encontrados = new Set<number>();
    for (const m of t.matchAll(/(\bno\s+(?:es\s+)?(?:el\s+|del\s+)?)?\b(19[4-9]\d|20\d\d)\b/g)) {
        const a = Number(m[2]);
        if (m[1] || a < 1940 || a > anioHoy || a === actual) continue;
        const ini = (m.index ?? 0) + m[0].length - m[2].length;
        if (ANCLA_CORRECCION.test(t.slice(Math.max(0, ini - 30), ini))) encontrados.add(a);
    }
    return encontrados.size === 1 ? [...encontrados][0] : null;
}

/** «nacido» / «nacida» según el género que se sabe. */
const nacidoA = (g: DatosOferta['genero'] | undefined) => (g === 'femenino' ? 'nacida' : 'nacido');

/**
 * Arranca la convocatoria del OTRO deportista con el año que ya se sabe (nada se infiere: lo dijo o lo confirmó).
 * (2026-11-30, A2) El nombre del primero (`deportista`) NO pasa al otro: se le pregunta el suyo. El género solo si
 * lo dijo («mi otra hija» → femenino).
 */
function datosDelOtro(d: DatosPuerta, anio: number | null, genero: DatosOferta['genero'] = null): DatosPuerta {
    return {
        ...d, oferta: { ...DATOS_OFERTA_VACIOS, anio, genero: genero ?? null }, mostradas: undefined, ofertaId: null, intentos: 0,
        // Ya va con el otro: al final de SU lista no se vuelve a ofrecer «tu otro deportista».
        anioTexto: anio != null ? String(anio) : undefined, variosDeportistas: undefined, otroAnio: null, anioPorConfirmar: null,
        nombrePropuesto: null, nombreConfirmado: false, deportista: undefined,
    };
}

/**
 * (2026-11-30, M1) La convocatoria del primero ya se cerró (inscripción pasada a la escuela, «la escuela te escribe»)
 * y quedó OTRO deportista (`otroAnio` o `variosDeportistas`): «el otro», «mi otra hija», o el año del otro, arranca
 * la convocatoria del otro (sin el nombre del primero). false = no lo pide (sigue lo de siempre). Nunca inventa.
 */
export async function continuarConElOtroDeportista(ctx: CtxPuerta, datos: DatosPuerta, texto: string): Promise<boolean> {
    if (!texto.trim() || (datos.otroAnio == null && !datos.variosDeportistas)) return false;
    const ofertas = await ofertasDePuerta(ctx);
    if (!ofertas?.ofertas.length || !ofertas.preguntasOfertas) return false;
    const n = normalizar(texto);
    const pideOtro = /\b(el|la) otr[oa]\b|\bdel otr[oa]\b|\b(de )?(mi )?otr[oa]s? (hij|nin|deport|chic|nen)/.test(n);
    if (datos.otroAnio != null && (pideOtro || new RegExp(`\\b${datos.otroAnio}\\b`).test(n))) {
        return siguientePaso(ctx, ofertas, datosDelOtro(datos, datos.otroAnio, generoDelOtro(n)),
            [`¡Claro! 🙌 Vamos con tu otro deportista (nacido en ${datos.otroAnio}).`]);
    }
    if (datos.variosDeportistas && pideOtro) {
        const anio = datosDeTextoLibre(texto, ofertas.hoy).anio ?? null;
        return siguientePaso(ctx, ofertas, datosDelOtro(datos, anio, generoDelOtro(n)), ['¡Claro! 🙌 Vamos con tu otro deportista.']);
    }
    return false;
}

/** «mi otra hija» → femenino; «mi otro hijo» → masculino; si no lo dice, null (se le pregunta). `n` normalizado. Pura. */
function generoDelOtro(n: string): DatosOferta['genero'] {
    if (/\botras? (hija|hijas|nina|ninas|chica|chicas|nena|nenas)\b/.test(n)) return 'femenino';
    if (/\botros? (hijo|nino|chico|nene)\b/.test(n)) return 'masculino';
    return null;
}

/**
 * (2026-11-30; auditoría 2: ANTE LA DUDA, PREGUNTAR) Texto libre con la convocatoria guiada abierta que no es la
 * respuesta exacta a la pregunta:
 *  - a mitad del flujo: lo que dice con certeza (año pegado a «nació», género, trayectoria, sede) se toma y sigue el
 *    flujo; una edad solo si queda claramente fuera de todas las ofertas (mensaje claro); otra edad o dos edades:
 *    se le pide el año exacto. «Para mi hija y para mí»: dos deportistas, uno a la vez.
 *  - después de la lista: un año nuevo NUNCA cambia la oferta por sí solo: pegado a «nació / es del / perdón / me
 *    equivoqué / corrijo» se PREGUNTA («¿Corrijo a nacida en X?» o «¿…para tu otro deportista?»); si no, contesta el
 *    modelo sin tocar el estado. «El otro» (si ya dijo el año del otro) muestra la del otro. La sede escrita
 *    («mejor en la sede Norte») sí se recalcula.
 * true = lo contestó; false = no trae datos nuevos (lo contesta el modelo con la ficha). Nunca inventa ofertas.
 */
export async function continuarConvocatoriaConTexto(ctx: CtxPuerta, estado: EstadoPuerta, texto: string): Promise<boolean> {
    if (estado.paso !== 'oferta' || !texto.trim()) return false;
    const ofertas = await ofertasDePuerta(ctx);
    if (!ofertas?.ofertas.length || !ofertas.preguntasOfertas) return false;
    const d = estado.datos;
    const actual: DatosOferta = { ...DATOS_OFERTA_VACIOS, ...(d.oferta ?? {}) };
    const paso = d.ultimoPaso ?? 'genero';
    const n = normalizar(texto);
    const esPregunta = texto.includes('?') || PREGUNTA_SUELTA.test(n);
    const preguntaHorario = PREGUNTA_HORARIO.test(n);
    const leido = datosDeTextoLibre(texto, ofertas.hoy, sedesDeOfertas(ofertas.ofertas));
    // «¿Cuál queda más cerca a Suba Rincón?» no elige la sede; «¿y en la Norte a qué hora?» sí.
    if (esPregunta && !preguntaHorario) delete leido.sede;
    if (esPregunta) { delete leido.trayectoria; delete leido.detalle; }
    const varios = variosDeportistas(texto, ofertas.hoy);

    if (!PASOS_TRAS_LISTA.has(paso)) {
        const nuevo: DatosOferta = { ...actual };
        let cambio = false;
        for (const k of ['genero', 'anio', 'trayectoria', 'detalle', 'sede'] as const) {
            if (varios && (k === 'anio' || k === 'genero')) continue;
            if (nuevo[k] == null && leido[k] != null) { (nuevo as any)[k] = leido[k]; cambio = true; }
        }
        // (c) Una edad: solo si queda claramente fuera de TODAS las ofertas (3 o 60 años en Monster).
        const porEdad = !varios && nuevo.anio == null ? anioPorEdad(ofertas, leido.edad) : null;
        if (porEdad != null) { nuevo.anio = porEdad; cambio = true; }
        // Habló de una edad (o de dos: «tengo 30 años y mi hijo 9») sin el año: se le pide el año exacto.
        const hablaDeEdad = nuevo.anio == null && /\b\d{1,2}\s*(anos?|anitos?)\b|\btiene \d{1,2}\b/.test(n);
        if (!cambio && !varios && !hablaDeEdad) {
            if (!QUIERE_INSCRIBIRSE.test(n)) return false;
            // «¿Cómo hago para inscribirla?» a mitad del flujo: la inscripción va después de ver su convocatoria.
            return siguientePaso(ctx, ofertas, { ...d, intentos: 0 },
                ['¡Claro! 🙌 Para la inscripción primero te muestro la convocatoria que le corresponde.']);
        }
        // «Nació en 2015, ¿puede?»: con su año (dicho con certeza) y una oferta para él, «¡Sí!» primero.
        const permiso = esPregunta && PREGUNTA_PERMISO.test(n) && nuevo.anio != null && leido.anio != null
            && anioConOferta(filtrarPorGenero(ofertas.ofertas, nuevo.genero), nuevo.anio, ofertas.hoy)
            ? `¡Sí! 🙌 Hay convocatoria para nacidos en ${nuevo.anio}.` : '';
        const encabezado = varios && !d.variosDeportistas
            ? 'Vamos con un deportista a la vez 🙌 Empecemos con el primero; después te muestro la del otro.'
            : hablaDeEdad && nuevo.anio == null
                ? 'Para decirte cuál le corresponde necesito su *año de nacimiento* exacto (por ejemplo: 2015) 🙌' : permiso;
        return siguientePaso(ctx, ofertas, {
            ...d, oferta: nuevo, intentos: 0, variosDeportistas: d.variosDeportistas || varios || undefined,
            anioTexto: actual.anio == null && nuevo.anio != null ? String(nuevo.anio) : d.anioTexto,
        }, [encabezado]);
    }

    // Ya vio la lista.
    // «El otro» cuando ya dijo el año del otro deportista: se le muestra la suya.
    if (d.otroAnio != null && (/\b(el|la) otr[oa]\b|\bdel otr[oa]\b|\botr[oa] (hij|nin|deport)/.test(n) || new RegExp(`\\b${d.otroAnio}\\b`).test(n))) {
        return siguientePaso(ctx, ofertas, datosDelOtro(d, d.otroAnio, generoDelOtro(n)),
            [`¡Claro! 🙌 Vamos con tu otro deportista (nacido en ${d.otroAnio}).`]);
    }
    // (d) Un año nuevo pegado a «nació / es del / perdón…»: se pregunta, nunca se cambia solo.
    const anio = anioDeCorreccion(texto, ofertas.hoy, actual.anio);
    if (anio != null) {
        const otro = varios || OTRO_DEPORTISTA.test(n) || (!!leido.genero && !!actual.genero && leido.genero !== actual.genero);
        const pregunta = otro
            ? `¿Te muestro también la convocatoria para nacidos en ${anio}?`
            : `¿Corrijo a ${nacidoA(actual.genero)} en ${anio}?`;
        await preguntarConvocatoria(ctx, pregunta, { ...d, anioPorConfirmar: { anio, otro, genero: otro ? generoDelOtro(n) : null } }, 'confirmar_anio', [
            { id: ID_CONFIRMA_SI, title: 'Sí' }, { id: ID_CONFIRMA_NO, title: 'No' },
        ]);
        return true;
    }
    // La sede escrita («mejor en la sede Norte», «¿y en la Norte a qué hora?»): se recalcula con lo que ya se sabe.
    if (!leido.sede || mismaSedeTexto(leido.sede, actual.sede)) return false;
    const nuevo: DatosOferta = { ...actual, sede: leido.sede };
    const sigue = siguientePreguntaOferta(ofertas, nuevo);
    if (sigue.paso === 'lista' && !sigue.fueraDeRango && !sigue.ofertas.some((o) => mismaSedeTexto(o.sede, leido.sede))) {
        // En esa sede no hay para su año: se le dice, y lo de arriba sigue valiendo.
        const quien = nuevo.anio != null ? `nacidos en ${nuevo.anio}` : 'su perfil';
        await preguntarConvocatoria(ctx,
            `En la *${leido.sede}* no hay convocatoria para ${quien}; la que le corresponde es la que te mostré 🙌\n\n${PREGUNTA_ACCION}`,
            d, 'accion', botonesDeAccion(ofertas, d));
        return true;
    }
    return siguientePaso(ctx, ofertas, {
        ...d, oferta: nuevo, mostradas: undefined, ofertaId: null, intentos: 0,
    }, [esPregunta ? '' : '¡Listo! 🙌']);
}

/** Botones de las preguntas de confirmación (empiezan con `of_`: van al estado de la convocatoria). */
const ID_CONFIRMA_SI = 'of_c_si';
const ID_CONFIRMA_NO = 'of_c_no';
const ID_NOMBRE_SI = 'of_n_si';
const ID_NOMBRE_NO = 'of_n_no';

/** [Sí] / [No] a «¿Corrijo a nacida en X?» o «¿…para tu otro deportista?». */
async function pasoConfirmarAnio(ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta, texto: string, botonId: string | null): Promise<boolean> {
    const n = normalizar(texto);
    const si = botonId === ID_CONFIRMA_SI || (!botonId && ES_SI.test(n));
    const no = botonId === ID_CONFIRMA_NO || (!botonId && ES_NO.test(n));
    const p = d.anioPorConfirmar;
    const sinPregunta: DatosPuerta = { ...d, anioPorConfirmar: null };
    if (!p || (!si && !no)) {
        // Otra cosa («quiero inscribirme», un botón de antes): como en la pregunta de la acción.
        return pasoAccion(ctx, ofertas, { ...sinPregunta, ultimoPaso: 'accion' }, texto, botonId);
    }
    if (no) {
        await preguntarConvocatoria(ctx, `Listo, sigo con lo que te mostré 🙌\n\n${PREGUNTA_ACCION}`, sinPregunta, 'accion', botonesDeAccion(ofertas, sinPregunta));
        return true;
    }
    if (p.otro) {
        return siguientePaso(ctx, ofertas, datosDelOtro(sinPregunta, p.anio, p.genero ?? null),
            [`¡Claro! 🙌 Vamos con tu otro deportista (nacido en ${p.anio}).`]);
    }
    const actual: DatosOferta = { ...DATOS_OFERTA_VACIOS, ...(d.oferta ?? {}) };
    return siguientePaso(ctx, ofertas, {
        ...sinPregunta, oferta: { ...actual, anio: p.anio }, mostradas: undefined, ofertaId: null, intentos: 0,
        anioTexto: String(p.anio),
    }, ['¡Listo, lo corrijo! 🙌']);
}

/** «¿Con cuál seguimos primero?» (dijo dos años): el elegido sigue, el otro queda para después de su lista. */
async function pasoCualPrimero(ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta, texto: string, botonId: string | null): Promise<boolean> {
    const opciones = d.aniosPorElegir ?? [];
    let elegido: number | null = null;
    const b = botonId?.match(/^of_y_(\d{4})$/);
    if (b) elegido = Number(b[1]);
    else if (!botonId) {
        if (noEsRespuesta(texto)) return false;
        const nombrados = opciones.filter((a) => new RegExp(`\\b${a}\\b`).test(texto));
        if (nombrados.length === 1) elegido = nombrados[0];
    }
    if (elegido == null || !opciones.includes(elegido)) {
        if (botonId && !b) return pasoPregunta(ctx, ofertas, { ...d, ultimoPaso: 'anio' }, texto, botonId);
        return noEntendio(ctx, ofertas, d, 'cual_primero', botonesCualPrimero(d.oferta?.genero ?? null, opciones), '¿Con cuál seguimos primero?');
    }
    const otro = opciones.find((a) => a !== elegido) ?? null;
    return siguientePaso(ctx, ofertas, {
        ...d, oferta: { ...DATOS_OFERTA_VACIOS, ...(d.oferta ?? {}), anio: elegido }, anioTexto: String(elegido),
        aniosPorElegir: undefined, otroAnio: otro, variosDeportistas: true, intentos: 0,
    }, []);
}

function botonesCualPrimero(genero: DatosOferta['genero'], anios: number[]): BotonInteractivo[] {
    void genero;
    return anios.slice(0, 3).map((a) => ({ id: `of_y_${a}`, title: `Nacido(a) en ${a}` }));
}

/**
 * (2026-11-30) «Quiero hablar con una persona» ESCRITO con la convocatoria abierta: lo mismo que el botón
 * [Hablar con alguien] (mensaje y aviso a la escuela con lo que contó). Sin estado, el aviso va con el texto.
 */
export async function pasarConvocatoriaALaPersona(ctx: CtxPuerta, estado: EstadoPuerta | null, texto: string): Promise<boolean> {
    const ofertas = estado ? await ofertasDePuerta(ctx) : null;
    const d = estado?.datos ?? {};
    const titulo = ofertas?.ofertas.length ? tituloDeMostradas(ofertas, d) : '';
    await ctx.enviar(A_LA_ESCUELA, 'puerta_info_listo', null, undefined, undefined,
        { pendiente_escuela: `convocatoria: pidió hablar con alguien${titulo ? ` (${titulo})` : ''}`.slice(0, 300) });
    await ctx.avisarEscuela('otro', `${resumenDeConvocatoria(d, ofertas?.ofertas.length ? ofertas : undefined)} Pidió hablar con alguien: «${texto.slice(0, 200)}».`);
    return true;
}

/** ¿La nota de la sesión solo reparte por género (nombra femenino y masculino)? Pura. */
function notaDeGenero(nota: string | null | undefined): boolean {
    const n = normalizar(nota);
    return !!n && /femenin/.test(n) && /masculin/.test(n);
}

/** «¿Y cuánto cuesta?», «dónde queda»: una pregunta, no la respuesta. */
const PREGUNTA_SUELTA = /^(cuant[oa]s?|cuando|donde|como|cual(es)?|que|quien|hay|tienen|puedo|se puede|me pueden?|necesito|quisiera|y)\b/;

/** ¿Lo escrito es otra cosa (una pregunta, un «gracias», una frase larga) y no la respuesta? */
function noEsRespuesta(texto: string): boolean {
    const n = normalizar(texto);
    return !n || texto.includes('?') || SOLO_CORTESIA.test(n);
}

/**
 * Turno de la convocatoria guiada. false (lo contesta el bot de siempre) con una
 * pregunta, un «gracias» o un texto que no tiene que ver; el estado queda en el
 * último mensaje del flujo, así que un botón tocado después sigue valiendo.
 */
async function pasoConvocatoria(ctx: CtxPuerta, estado: EstadoPuerta, texto: string, botonId: string | null): Promise<boolean> {
    const d = estado.datos;
    const paso = d.ultimoPaso ?? 'genero';
    const ofertas = await ofertasDePuerta(ctx);
    if (!ofertas?.ofertas.length) {
        if (!botonId && noEsRespuesta(texto)) return false;
        // Las ofertas vencieron a mitad del flujo: la escuela le escribe.
        await ctx.enviar(`¡Gracias! 🙌 ${A_LA_ESCUELA}`, 'puerta_info_listo', null, undefined, undefined,
            { pendiente_escuela: 'convocatoria: ya no hay ofertas vigentes' });
        await ctx.avisarEscuela('otro', `${resumenDeConvocatoria(d)} Ya no hay ofertas vigentes.`);
        return true;
    }
    switch (paso) {
        case 'accion': return pasoAccion(ctx, ofertas, d, texto, botonId);
        case 'elegir_oferta': return pasoElegirOferta(ctx, ofertas, d, texto, botonId);
        case 'nombre': return pasoNombreConvocatoria(ctx, ofertas, d, texto, botonId);
        case 'confirmar_nombre': return pasoConfirmarNombre(ctx, ofertas, d, texto, botonId);
        case 'confirmar_anio': return pasoConfirmarAnio(ctx, ofertas, d, texto, botonId);
        case 'cual_primero': return pasoCualPrimero(ctx, ofertas, d, texto, botonId);
        case 'fecha': return pasoFecha(ctx, ofertas, d, texto, botonId);
        default: return pasoPregunta(ctx, ofertas, d, texto, botonId);
    }
}

/** Respuesta a una pregunta de bot-ofertas (género, año, trayectoria, detalle, sede). */
async function pasoPregunta(
    ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta, texto: string, botonId: string | null,
): Promise<boolean> {
    const datosOferta = d.oferta ?? DATOS_OFERTA_VACIOS;
    const pregunta = siguientePreguntaOferta(ofertas, datosOferta);
    if (!botonId && noEsRespuesta(texto)) return false;
    if (pregunta.paso === 'lista') return mostrarElegidas(ctx, ofertas, d, pregunta.ofertas, []);
    let nuevo = aplicarRespuestaOferta(pregunta, datosOferta, { botonId, texto }, ofertas.hoy);
    // (Auditoría 2, a/c) La respuesta escrita a «¿en qué año nació?» sin un año único:
    if (!nuevo && !botonId && pregunta.paso === 'anio') {
        const r = datosDeTextoLibre(texto, ofertas.hoy, [], { respuestaAlAnio: true });
        // Dos años distintos: dos deportistas. Se pregunta con cuál seguir y el otro queda para después.
        if (r.anios && r.anios.length >= 2) {
            const anios = r.anios.slice(0, 3);
            await preguntarConvocatoria(ctx, `Me escribiste ${anios.length === 2 ? 'dos' : 'varios'} años (${anios.join(' y ')}) 🙌 ¿Con cuál seguimos primero?`,
                { ...d, aniosPorElegir: anios, variosDeportistas: true, oferta: { ...datosOferta, genero: datosOferta.genero ?? r.genero ?? null } },
                'cual_primero', botonesCualPrimero(datosOferta.genero, anios));
            return true;
        }
        // Una edad: solo claramente fuera de todas las ofertas se usa (mensaje claro); si no, el año exacto.
        if (r.edad != null) {
            const porEdad = anioPorEdad(ofertas, r.edad);
            if (porEdad != null) return siguientePaso(ctx, ofertas, { ...d, oferta: { ...datosOferta, anio: porEdad }, anioTexto: `${r.edad} años` }, []);
            await preguntarConvocatoria(ctx, `Para darte la convocatoria exacta necesito su *año de nacimiento* (por ejemplo: 2015) 🎂`,
                d, 'anio', botonesDe(pregunta.opciones), { intentos: d.intentos ?? 0 });
            return true;
        }
    }
    // (2026-11-30) El botón abierto («2008 o antes»): el año exacto, si ya lo escribió; si no, se le pide. También si
    // escribió el título a mano sin tocar el botón (M5: «2008 o antes» escrito quedaba en 2008).
    const idAnio = pregunta.paso === 'anio'
        ? botonId ?? pregunta.opciones.find((o) => normalizar(o.titulo) === normalizar(texto))?.id ?? null : null;
    const abierto = idAnio ? idAnio.match(/^of_a_(\d+|x)_(\d+|x)$/) : null;
    const esAbierto = !!abierto && (abierto[1] === 'x' || abierto[2] === 'x');
    if (nuevo && abierto && esAbierto) {
        const desde = abierto[1] === 'x' ? -Infinity : Number(abierto[1]);
        const hasta = abierto[2] === 'x' ? Infinity : Number(abierto[2]);
        const previos = (await seguro(() => ctx.textosPrevios?.())) ?? [];
        // Los títulos de los botones de año («2008 o antes», «2013 a 2014») que quedaron como texto no son su año.
        const titulos = new Set(pregunta.opciones.map((o) => normalizar(o.titulo)));
        const exacto = [...previos].reverse().filter((t) => !titulos.has(normalizar(t)) && normalizar(t) !== normalizar(texto))
            .map((t) => datosDeTextoLibre(t, ofertas.hoy).anio)
            .find((a): a is number => a != null && a >= desde && a <= hasta);
        if (exacto != null) nuevo = { ...nuevo, anio: exacto };
        else {
            await preguntarConvocatoria(ctx, '¿En qué año *exactamente* nació? Escríbelo (por ejemplo: 1998) 🎂', d, 'anio', []);
            return true;
        }
    }
    if (!nuevo) {
        // Un texto que no tiene que ver (frase larga o una pregunta suelta): lo contesta el bot de siempre.
        if (!botonId && (PREGUNTA_SUELTA.test(normalizar(texto)) || texto.split(/\s+/).length > 8)) return false;
        // (2026-11-30) «Laura Gómez, 12/03/2015» a mitad del flujo (quiere inscribirla): se anota y se sigue.
        const conFecha = !botonId && /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b/.test(texto);
        const leido = conFecha ? leerNombreDeDeportista(texto.replace(/[,;]?\s*\d{1,2}[/.-]\d{1,2}[/.-]\d{4}.*$/, ''), (ctx.ahora ?? (() => new Date()))()) : null;
        if (leido && !datosOferta.nombre) {
            // (Auditoría 2) Queda SIN confirmar: antes de inscribir se le pregunta «¿El deportista se llama…?».
            await preguntarConvocatoria(ctx, `¡Gracias! Anoté a *${leido.nombre}* 🙌 Para terminar la inscripción me falta esto:\n\n${pregunta.texto}`,
                { ...d, oferta: { ...datosOferta, nombre: leido.nombre }, nombreConfirmado: false }, pregunta.paso, botonesDe(pregunta.opciones));
            return true;
        }
        return noEntendio(ctx, ofertas, d, pregunta.paso, botonesDe(pregunta.opciones), pregunta.texto);
    }
    // (2026-11-30, R8) Lo demás que dice el mismo texto («2005 / Force / Armador / Masculino»): no se le repregunta.
    if (!botonId) {
        const extra = datosDeTextoLibre(texto, ofertas.hoy, sedesDeOfertas(ofertas.ofertas));
        // (Auditoría 2) Solo lo seguro: el año, únicamente pegado a «nació» (texto libre); una edad no se usa aquí.
        for (const k of ['genero', 'anio', 'trayectoria', 'detalle', 'sede'] as const) {
            if (nuevo[k] == null && extra[k] != null) nuevo = { ...nuevo, [k]: extra[k] };
        }
    }
    const anioTexto = pregunta.paso === 'anio'
        ? (esAbierto ? String(nuevo.anio) : pregunta.opciones.find((o) => o.id === idAnio)?.titulo ?? (nuevo.anio != null ? String(nuevo.anio) : null))
        : d.anioTexto ?? (nuevo.anio != null && datosOferta.anio == null ? String(nuevo.anio) : null);
    // (2026-11-30) «Laura Gómez, 12/03/2015» a la pregunta del año: el año se toma Y el nombre queda PROPUESTO (se le
    // pregunta «¿El deportista se llama…?» antes de inscribir).
    if (!botonId && !nuevo.nombre && /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b/.test(texto)) {
        const antes = texto.replace(/[,;]?\s*\d{1,2}[/.-]\d{1,2}[/.-]\d{4}.*$/, '');
        const leido = antes.trim() ? leerNombreDeDeportista(antes, (ctx.ahora ?? (() => new Date()))()) : null;
        if (leido) return siguientePaso(ctx, ofertas, { ...d, oferta: { ...nuevo, nombre: leido.nombre }, anioTexto, nombreConfirmado: false }, []);
    }
    return siguientePaso(ctx, ofertas, { ...d, oferta: nuevo, anioTexto }, []);
}

/** No se entendió: se repite UNA vez; a la segunda, la conversación pasa a la escuela. */
async function noEntendio(
    ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta, paso: PasoConvocatoria, botones: BotonInteractivo[], pregunta: string,
): Promise<boolean> {
    const intentos = (d.intentos ?? 0) + 1;
    if (intentos >= MAX_INTENTOS) {
        await ctx.enviar(A_LA_ESCUELA, 'puerta_info_listo', null, undefined, undefined,
            { pendiente_escuela: 'convocatoria: no se entendió su respuesta' });
        await ctx.avisarEscuela('otro', `${resumenDeConvocatoria(d)} No se entendió su respuesta: sigue la escuela.`);
        return true;
    }
    const ayuda = botones.length ? 'Elige una opción 👇' : 'No alcancé a entenderte.';
    await preguntarConvocatoria(ctx, `${ayuda}\n\n${pregunta}`, d, paso, botones, { intentos });
    void ofertas;
    return true;
}

/** Las ofertas que se le mostraron (con las sesiones filtradas por lo que respondió). */
function ofertasMostradas(ofertas: OfertasDePuerta, d: DatosPuerta): OfertaBot[] {
    const filtradas = siguientePreguntaOferta(ofertas, d.oferta ?? DATOS_OFERTA_VACIOS).ofertas;
    const ids = d.mostradas ?? filtradas.map((o) => o.id);
    return ids.map((id) => filtradas.find((o) => o.id === id) ?? ofertas.ofertas.find((o) => o.id === id))
        .filter((o): o is OfertaBot => Boolean(o));
}

const QUIERE_INSCRIBIRSE = /\b(inscrib\w*|inscripcion|matricul\w*|quiero ir|me apunto|reservar?)\b/;

const MES_O_DIA = '(?:\\d{1,2}(?: de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre))?|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)';
const FECHAS_PARCIALES = new RegExp([
    `\\b(?:desde|a partir del?|hasta|solo|solamente|unicamente|empezar|comenzar|arrancar|iniciar)(?: (?:el|en|de|del|la|las))* ${MES_O_DIA}\\b`,
    `\\b\\d{1,2} de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\\b`,
    '\\b(?:otras?|algunas?|unas?) fechas?\\b',
    '\\bno (?:puedo|podemos|puede) (?:ir|asistir)? ?(?:en|el|los|las|a) (?:diciembre|enero|sabados?|domingos?|viernes|semana)',
].join('|'));

/**
 * (2026-12-01, Monster) «¿Puedo inscribirme para la clase del 15 de enero hasta el 31?»: pide FECHAS distintas a las de
 * la convocatoria (que es por el proceso completo). No se inscribe de una en todas las fechas. «Todas las fechas» no
 * cuenta. Pura.
 */
export function pideFechasParciales(texto: string | null | undefined): boolean {
    const t = normalizar(texto);
    if (!t || /\btodas las fechas\b|\bnaci\w*\b|\bcumple\w*\b/.test(t)) return false;
    return FECHAS_PARCIALES.test(t);
}

/** La respuesta a quien pide fechas parciales: el valor es por el proceso completo (lo que incluye) y la escuela decide. */
export function textoFechasParciales(vista: Pick<OfertaBot, 'cta' | 'descripcion'> | null): string {
    const incluye = bloqueQueIncluye(vista);
    return `El valor de la convocatoria es por el proceso completo, no por fechas sueltas${incluye ? `:\n\n${incluye}\n\n` : '. '}`
        + 'Inscribirse solo a algunas fechas lo define la escuela: ya le pasé tu pregunta y te responde por aquí 🙌';
}
const QUIERE_EVALUACION = /\b(evaluacion|evaluan|como (es|son|funciona))\b/;

/** [Quiero inscribirme] [Cómo es la evaluación] [Hablar con alguien], tocados o escritos. */
async function pasoAccion(ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta, texto: string, botonId: string | null): Promise<boolean> {
    const n = normalizar(texto);
    // (2026-12-01) Pide otras fechas («del 15 de enero hasta el 31»): no se inscribe en todas; se aclara que el valor es
    // por el proceso completo y la escuela decide. Las opciones siguen (puede inscribirse igual con el botón).
    if (!botonId && pideFechasParciales(texto)) {
        const vista = ofertasMostradas(ofertas, d)[0] ?? null;
        await preguntarConvocatoria(ctx, `${textoFechasParciales(vista)}\n\n${PREGUNTA_ACCION}`, d, 'accion', botonesDeAccion(ofertas, d));
        await ctx.avisarEscuela('otro', `${resumenDeConvocatoria(d, ofertas)} Pide fechas distintas: «${texto.slice(0, 300)}».`);
        return true;
    }
    // (2026-11-30) «Listo, quiero inscribirla en Suba» después de mirar otra sede: la sede que escribe.
    if (!botonId && QUIERE_INSCRIBIRSE.test(n)) {
        const sede = datosDeTextoLibre(texto, ofertas.hoy, sedesDeOfertas(ofertas.ofertas)).sede;
        if (sede && !mismaSedeTexto(sede, d.oferta?.sede)) {
            const nd: DatosOferta = { ...DATOS_OFERTA_VACIOS, ...(d.oferta ?? {}), sede };
            const p = siguientePreguntaOferta(ofertas, nd);
            const enSede = p.paso === 'lista' ? p.ofertas.filter((o) => mismaSedeTexto(o.sede, sede)) : [];
            if (enSede.length) d = { ...d, oferta: nd, mostradas: enSede.map((o) => o.id), ofertaId: null };
            else if (!ofertasMostradas(ofertas, d).some((o) => mismaSedeTexto(o.sede, sede))) {
                // (A3) En esa sede no hay convocatoria para su año: se le dice cuál le aplica y NO se avanza a pedir el
                // nombre (antes, «quiero inscribirla en Suba» con la lista de Norte la inscribía en Norte sin avisar).
                const o = d.oferta ?? DATOS_OFERTA_VACIOS;
                const quien = o.anio != null ? `${o.genero === 'femenino' ? 'nacidas' : 'nacidos'} en ${o.anio}` : 'su perfil';
                const titulos = ofertasMostradas(ofertas, d).map((x) => `*${x.titulo}*`).join(' o ');
                await preguntarConvocatoria(ctx,
                    `En la *${sede}* no hay convocatoria para ${quien}; la que te aplica es ${titulos || 'la que te mostré'} 🙌\n\n${PREGUNTA_ACCION}`,
                    d, 'accion', botonesDeAccion(ofertas, d));
                return true;
            }
        }
    }
    const accion = botonId === ID_OFERTA.INSCRIBIRME || (!botonId && QUIERE_INSCRIBIRSE.test(n)) ? 'inscribirme'
        : botonId === ID_OFERTA.EVALUACION || (!botonId && QUIERE_EVALUACION.test(n) && !!ofertas.notaOfertas) ? 'evaluacion'
            : botonId === ID_OFERTA.COMO_PAGAR ? 'como_pagar'
                : botonId === ID_OFERTA.PERSONA ? 'persona' : null;
    if (!accion) {
        if (!botonId) return false;   // otra cosa escrita: el bot de siempre (el estado sigue para un botón después)
        return pasoPregunta(ctx, ofertas, d, texto, botonId);   // un botón de una pregunta anterior
    }
    if (accion === 'evaluacion') {
        const nota = (ofertas.notaOfertas ?? '').trim();
        const botones = botonesDeAccion(ofertas, d, { evaluacion: false });
        const junto = `${nota}\n\n${PREGUNTA_ACCION}`;
        if (junto.length <= LARGO_MAX_CUERPO_BOTONES) {
            await preguntarConvocatoria(ctx, junto, d, 'accion', botones);
        } else {
            await ctx.enviar(nota, PASO_PUERTA_OFERTA_LISTA, null);
            await preguntarConvocatoria(ctx, PREGUNTA_ACCION, d, 'accion', botones);
        }
        return true;
    }
    if (accion === 'como_pagar') {
        const nombre = d.oferta?.nombre ?? d.deportista ?? null;
        const texto = textoComoPagarDeConvocatoria(ofertasMostradas(ofertas, d), nombre);
        // Sin bloque en los datos (la convocatoria cambió): no se inventa nada, la escuela se lo indica.
        if (!texto) {
            await ctx.enviar('La escuela te indica cómo pagar 🙌 Ya le pasé tu pregunta.', 'puerta_info_listo', null, undefined, undefined,
                { pendiente_escuela: `convocatoria: pregunta cómo pagar (${tituloDeMostradas(ofertas, d)})`.slice(0, 300) });
            await ctx.avisarEscuela('otro', `${resumenDeConvocatoria(d, ofertas)} Pregunta cómo pagar.`);
            return true;
        }
        const botones = botonesDeAccion(ofertas, d, { comoPagar: false });
        if (texto.length <= LARGO_MAX_CUERPO_BOTONES) {
            await preguntarConvocatoria(ctx, texto, d, 'accion', botones);
        } else {
            await ctx.enviar(texto, PASO_PUERTA_OFERTA_LISTA, null);
            await preguntarConvocatoria(ctx, PREGUNTA_ACCION, d, 'accion', botones);
        }
        return true;
    }
    if (accion === 'persona') {
        await ctx.enviar(A_LA_ESCUELA, 'puerta_info_listo', null, undefined, undefined,
            { pendiente_escuela: `convocatoria: pidió hablar con alguien (${tituloDeMostradas(ofertas, d)})`.slice(0, 300) });
        await ctx.avisarEscuela('otro', `${resumenDeConvocatoria(d, ofertas)} Pidió hablar con alguien.`);
        return true;
    }
    const mostradas = ofertasMostradas(ofertas, d);
    if (mostradas.length > 1) {
        const sedes = mostradas.map((o) => (o.sede ?? '').trim());
        const unicas = sedes.every((s, i) => s && sedes.indexOf(s) === i);
        const botones: BotonInteractivo[] = mostradas.map((o) => ({
            id: `of_o_${o.id}`, title: (unicas ? o.sede! : o.titulo),
            ...(unicas || mostradas.length > 3 ? { descripcion: o.titulo.slice(0, 72) } : {}),
        }));
        await preguntarConvocatoria(ctx, '¿A cuál convocatoria quieres inscribirte?', d, 'elegir_oferta', botones);
        return true;
    }
    return pedirNombreOFecha(ctx, ofertas, { ...d, ofertaId: mostradas[0]?.id ?? null });
}

function tituloDeMostradas(ofertas: OfertasDePuerta, d: DatosPuerta): string {
    const o = d.ofertaId ? ofertas.ofertas.find((x) => x.id === d.ofertaId) : null;
    return o ? o.titulo : ofertasMostradas(ofertas, d).map((x) => x.titulo).join(' · ');
}

/** ¿A cuál convocatoria? (si se le mostró más de una). */
async function pasoElegirOferta(ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta, texto: string, botonId: string | null): Promise<boolean> {
    const mostradas = ofertasMostradas(ofertas, d);
    let elegida = botonId?.startsWith('of_o_') ? mostradas.find((o) => `of_o_${o.id}` === botonId) : undefined;
    if (!elegida && !botonId) {
        if (noEsRespuesta(texto)) return false;
        const n = normalizar(texto);
        elegida = mostradas.find((o) => [o.sede, o.titulo].some((x) => x && (n.includes(normalizar(x)) || normalizar(x).includes(n))));
    }
    if (!elegida) {
        if (botonId && !botonId.startsWith('of_o_')) return pasoAccion(ctx, ofertas, d, texto, botonId);
        if (!botonId && texto.split(/\s+/).length > 8) return false;
        const botones = mostradas.map((o) => ({ id: `of_o_${o.id}`, title: o.sede ?? o.titulo }));
        return noEntendio(ctx, ofertas, d, 'elegir_oferta', botones, '¿A cuál convocatoria quieres inscribirte?');
    }
    return pedirNombreOFecha(ctx, ofertas, { ...d, ofertaId: elegida.id, intentos: 0 });
}

/** El nombre del deportista (si no se sabe o no está confirmado) y luego la inscripción. */
async function pedirNombreOFecha(ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta): Promise<boolean> {
    // (Auditoría 2) Un nombre leído de texto libre a mitad del flujo («Andrés Prueba, 05/04/2005») se confirma antes.
    if (d.oferta?.nombre && !d.nombreConfirmado) return preguntarNombre(ctx, d, d.oferta.nombre);
    // (2026-11-30, A2) El nombre que se sabía de antes (`deportista`, p. ej. de la puerta o del primer deportista)
    // tampoco se da por hecho: «¿El deportista se llama X?» y solo con el Sí se inscribe.
    if (!d.oferta?.nombre && d.deportista && !d.nombreConfirmado) return preguntarNombre(ctx, d, d.deportista);
    if (!(d.oferta?.nombre ?? d.deportista)) {
        await preguntarConvocatoria(ctx, '¡Súper! 🙌 ¿Cuál es el *nombre completo* del deportista?', d, 'nombre', []);
        return true;
    }
    return pedirFecha(ctx, ofertas, d);
}

/** «¿El deportista se llama *X*?» [Sí] [No, corregir]. */
async function preguntarNombre(ctx: CtxPuerta, d: DatosPuerta, nombre: string, intentos = 0): Promise<boolean> {
    await preguntarConvocatoria(ctx, `¿El deportista se llama *${nombre}*?`, { ...d, nombrePropuesto: nombre }, 'confirmar_nombre', [
        { id: ID_NOMBRE_SI, title: 'Sí' }, { id: ID_NOMBRE_NO, title: 'No, corregir' },
    ], { intentos });
    return true;
}

/**
 * Palabras que solas no son un nombre: afirmaciones, cortesía, espera, pago, días, «ella», «mi hija», risas. Un mensaje
 * hecho SOLO de ellas («Listo ya pagué», «te aviso», «un momento», «ahí te va», «A nequi», «la verdad no sé»,
 * «jajaja») es una muletilla: se vuelve a pedir el nombre. Ninguna es un nombre de pila ni un apellido común (Paz,
 * Luz, Gracia, Victoria, Vale, Bueno, Claro, Pagán… NO están: una palabra suelta nunca descarta un nombre).
 */
const RELLENO = new Set(('listo lista ok okey okay oki si sii no ya dale gracias muchas mil espera esperame esperen momento momentico '
    + 'segundo un una uno te le les lo la el los las aviso avisamos digo decimos confirmo confirmamos ahi alla aca aqui va van '
    + 'pague pago pagamos pagado pagada pagar transferi transferimos consigne envie envio mande mando mandamos enviamos '
    + 'comprobante foto nequi daviplata efectivo por a al de del en con y o e ahorita ahora luego despues manana tarde mas '
    + 'hoy ayer bueno perfecto genial super hola buenas buenos dias tardes noches verdad se sabe ni idea nose eso asi es '
    + 'entonces pues porfa favor porfavor q que ella el mi mis hija hijo hijas hijos nina nino senor senora profe hecho '
    + 'sabado domingo lunes martes miercoles jueves viernes semana fin rato minuto minutos ya mismo enseguida ok ok '
    + 'claro vale listos todo bien super corregir corrijo '
    // (2026-11-30, M2) Más muletillas que se proponían como nombre: pago, cancelar, disculpas, querer, escribir luego,
    // género, sede (y nombres de sede frecuentes; los de la escuela se miran aparte, en `pasoNombreConvocatoria`).
    + 'hice hizo hicimos transferencia transferencias consignacion cancelar cancela cancelo cancelamos perdon perdona '
    + 'disculpa disculpe equivoque equivoco me quiero quiere queremos escribo escribe escribimos femenino masculino '
    + 'mixto mejor sede sedes suba norte sur centro occidente oriente busco buscar reviso pregunto inscribir '
    + 'inscribirla inscribirlo').split(/\s+/).filter(Boolean));
const RISA = /^(j[aeiou]){2,}j?$|^(h[ae]){2,}h?$|^m+$|^aja+$|^x+d+$|^lol$/;

function esRelleno(texto: string): boolean {
    const palabras = normalizar(texto).split(' ').filter(Boolean);
    return !palabras.length || palabras.every((w) => RELLENO.has(w) || RISA.test(w));
}

/** Saludos / afirmaciones al principio («Hola, es…», «Ok Laura», «Sí, se llama…»). Vale, Bueno, Claro no: son apellidos. */
const SALUDO_INICIAL = /^(?:(?:hola|holi|buenas(?: tardes| noches| dias)?|buenos dias|buen dia|ok|okey|okay|oki|listo|si|sí|perfecto|dale|claro que si)\b[\s,.:;!¡-]*)+/i;
/** «se llama», «es», «mi hija se llama», «el nombre es», «nombre:»… */
// (2026-11-30, A3) Después de «es / sería / se llama…» va un ESPACIO (o «:»): «Esteban», «Estefanía», «Esperanza»,
// «Estela», «Estiven» no pierden su «Es».
const PREFIJO_NOMBRE = /^(?:(?:mi|el|la|su)\s+(?:hij[oa]|nin[oa]|deportista|atleta|chic[oa]|nombre(?:\s+completo)?)\s+)?(?:(?:ella|el|él)\s+)?(?:(?:se llama|se llaman|es|seria|sería|se chama)\s+|:\s*)?/i;

/**
 * El nombre que propone el texto de la pregunta del nombre, sin saludos ni prefijos: «Hola, es Laura Gómez» →
 * «Laura Gómez»; «Sí, se llama Sofía» → «Sofía»; «Laura Gómez, ya pagué» → «Laura Gómez». 'relleno' si el mensaje
 * entero es una muletilla; null si no se lee un nombre (una frase larga, números, una consulta). Pura.
 */
export function nombrePropuesto(texto: string | null | undefined): { nombre: string } | 'relleno' | null {
    let t = String(texto ?? '').replace(/\s+/g, ' ').trim();
    if (!t || esRelleno(t)) return 'relleno';
    if (EMAIL.test(t)) return null;
    t = t.replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b|\b\d{4}[/.-]\d{1,2}[/.-]\d{1,2}\b/g, ' ')
        .replace(/\b(?:tiene |de |con )?\d{1,2}\s*(?:años|anos|año|ano)\b/gi, ' ');
    const partes = t.split(/[,;.!¡\n]+|\s+-\s+/).map((s) => s.trim()).filter(Boolean).filter((s) => !esRelleno(s));
    if (!partes.length) return 'relleno';
    for (const parte of partes) {
        const limpio = parte.replace(SALUDO_INICIAL, '').replace(PREFIJO_NOMBRE, '')
            .replace(/[^\p{L}\s'-]+$/u, '').replace(/\s+/g, ' ').trim();
        if (!limpio || esRelleno(limpio)) continue;
        if (limpio.split(' ').length > 5) return null;
        const nombre = nombreValido(limpio);
        if (nombre) return { nombre };
        return null;
    }
    return 'relleno';
}

/**
 * La respuesta a «¿Cuál es el nombre completo del deportista?» (auditoría 2: nunca se inscribe desde texto libre).
 * Una muletilla («listo», «ya pagué», «te aviso», «jajaja») → se vuelve a pedir el nombre; cualquier otra cosa que
 * parezca un nombre → «¿El deportista se llama *X*?» [Sí] [No, corregir]; solo con el Sí se inscribe.
 */
async function pasoNombreConvocatoria(
    ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta, texto: string, botonId: string | null,
): Promise<boolean> {
    if (botonId) return pasoAccion(ctx, ofertas, d, texto, botonId);
    if (!texto.trim() || texto.includes('?')) return false;
    let leido = nombrePropuesto(texto);
    // (M2) «Mejor en Suba», «Sede Chicó»: palabras de las sedes de la escuela no son un nombre.
    if (leido && leido !== 'relleno') {
        const deSedes = new Set(sedesDeOfertas(ofertas.ofertas).flatMap((x) => normalizar(x).split(' ')).filter((w) => w.length > 2));
        const palabras = normalizar(leido.nombre).split(' ').filter(Boolean);
        if (palabras.length && palabras.every((w) => RELLENO.has(w) || deSedes.has(w))) leido = 'relleno';
    }
    if (leido && leido !== 'relleno') return preguntarNombre(ctx, { ...d, intentos: 0 }, leido.nombre);
    if (!leido && PREGUNTA_SUELTA.test(normalizar(texto))) return false;
    const intentos = (d.intentos ?? 0) + 1;
    if (intentos > MAX_INTENTOS) {
        // Sin nombre no se inscribe: la escuela sigue (con lo que contó).
        await ctx.enviar(A_LA_ESCUELA, 'puerta_info_listo', null, undefined, undefined,
            { pendiente_escuela: `convocatoria: quiere inscribirse y no dio el nombre (${tituloDeMostradas(ofertas, d)})`.slice(0, 300) });
        await ctx.avisarEscuela('otro', `${resumenDeConvocatoria(d, ofertas)} Quiere inscribirse; no se leyó el nombre del deportista.`);
        return true;
    }
    await preguntarConvocatoria(ctx, 'Para la inscripción me falta el *nombre y apellido* del deportista (por ejemplo: Sofía Gómez) 🙌', d, 'nombre', [], { intentos });
    return true;
}

/** [Sí] [No, corregir] a «¿El deportista se llama *X*?». */
async function pasoConfirmarNombre(
    ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta, texto: string, botonId: string | null,
): Promise<boolean> {
    const n = normalizar(texto);
    const propuesto = d.nombrePropuesto ?? d.oferta?.nombre ?? null;
    if (botonId === ID_NOMBRE_SI || (!botonId && propuesto && ES_SI.test(n))) {
        if (!propuesto) return pedirNombreOFecha(ctx, ofertas, { ...d, nombrePropuesto: null });
        return pedirFecha(ctx, ofertas, {
            ...d, oferta: { ...(d.oferta ?? DATOS_OFERTA_VACIOS), nombre: propuesto }, nombrePropuesto: null, nombreConfirmado: true, intentos: 0,
        });
    }
    const sinNombre: DatosPuerta = { ...d, oferta: { ...(d.oferta ?? DATOS_OFERTA_VACIOS), nombre: null }, nombrePropuesto: null, nombreConfirmado: false, deportista: undefined };
    if (botonId === ID_NOMBRE_NO || (!botonId && ES_NO.test(n))) {
        // «No, se llama Sofía Pérez»: se propone el que escribió.
        const resto = texto.replace(/^\s*no\b[\s,.:;!-]*/i, '');
        const otro = !botonId && resto.trim() ? nombrePropuesto(resto) : null;
        if (otro && otro !== 'relleno') return preguntarNombre(ctx, sinNombre, otro.nombre);
        await preguntarConvocatoria(ctx, '¡Claro! Escríbeme el *nombre y apellido* del deportista 🙌', sinNombre, 'nombre', []);
        return true;
    }
    if (botonId) return pasoAccion(ctx, ofertas, { ...d, ultimoPaso: 'accion' }, texto, botonId);
    // «ok», «listo», «👍»: no es un Sí claro. Se repite la pregunta UNA vez; después, se le pide el nombre de nuevo.
    if (propuesto && esRelleno(texto) && !(d.intentos ?? 0)) return preguntarNombre(ctx, d, propuesto, 1);
    // Escribió otra cosa: si es un nombre (la corrección directa), se le vuelve a preguntar por ESE nombre.
    return pasoNombreConvocatoria(ctx, ofertas, sinNombre, texto, null);
}

function ofertaElegida(ofertas: OfertasDePuerta, d: DatosPuerta): OfertaBot | null {
    const mostradas = ofertasMostradas(ofertas, d);
    return mostradas.find((o) => o.id === d.ofertaId) ?? mostradas[0] ?? null;
}

/**
 * (Monster 2026-11-26) Ya no se pregunta la fecha: la inscripción a una convocatoria es a TODAS sus fechas, en orden.
 * Se confirma con la lista completa. (El paso 'fecha' queda solo para conversaciones que ya lo tenían abierto.)
 */
async function pedirFecha(ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta, _intentos = 0): Promise<boolean> {
    const oferta = ofertaElegida(ofertas, d);
    return confirmarInscripcion(ctx, ofertas, d, oferta, null, null, { todas: true });
}

async function pasoFecha(ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta, texto: string, botonId: string | null): Promise<boolean> {
    const oferta = ofertaElegida(ofertas, d);
    if (!oferta) return confirmarInscripcion(ctx, ofertas, d, null, null);
    // (Monster 2026-12-03) Una convocatoria es a TODAS sus fechas: nunca se agenda una sola, ni en una conversación que
    // ya tenía abierto el paso viejo de «elige la fecha».
    if (oferta.tipo === 'convocatoria') return confirmarInscripcion(ctx, ofertas, d, oferta, null, null, { todas: true });
    let sesion = botonId?.startsWith('of_f_') ? oferta.sesiones.find((s) => `of_f_${s.id}` === botonId) : undefined;
    if (!sesion && botonId?.startsWith('of_f_')) {
        // Una fecha de otra oferta (o ya pasada): se busca entre todas las vigentes.
        sesion = ofertas.ofertas.flatMap((o) => o.sesiones).find((s) => `of_f_${s.id}` === botonId);
    }
    if (!sesion && !botonId) {
        if (noEsRespuesta(texto)) return false;
        const n = normalizar(texto);
        const fila = opcionesDeFechas(oferta, ofertas.hoy).find((f) => normalizar(f.titulo) === n);
        sesion = fila ? oferta.sesiones.find((s) => `of_f_${s.id}` === fila.id) : undefined;
        if (!sesion) {
            if (PREGUNTA_SUELTA.test(n) || texto.split(/\s+/).length > 12) return false;
            const intentos = (d.intentos ?? 0) + 1;
            // A la segunda, lo que escribió («el sábado temprano») va tal cual: la escuela confirma.
            if (intentos >= MAX_INTENTOS) return confirmarInscripcion(ctx, ofertas, d, oferta, null, texto.slice(0, 200));
            await ctx.enviar('Elige la fecha en la lista 👇', PASO_PUERTA_OFERTA, null);
            return pedirFecha(ctx, ofertas, d, intentos);
        }
    }
    if (!sesion) return pasoAccion(ctx, ofertas, d, texto, botonId);
    return confirmarInscripcion(ctx, ofertas, d, oferta, sesion);
}

/** Las sesiones de la oferta que aún no pasaron, por fecha y hora. Pura. */
function sesionesEnOrden(oferta: OfertaBot, hoy: string): OfertaBot['sesiones'] {
    return [...oferta.sesiones]
        .filter((s) => !hoy || s.fecha >= hoy)
        .sort((a, b) => (a.fecha + (a.horaInicio ?? '')).localeCompare(b.fecha + (b.horaInicio ?? '')));
}

/** «sábado 12 de diciembre, 7:00 a 9:00 a. m. · Locos por Pádel». */
function fechaDeSesion(s: OfertaBot['sesiones'][number], hoy: string): string {
    return `${fechaLegible(s.fecha, hoy)}, ${rangoLegible(s.horaInicio, s.horaFin)}${s.lugar ? ` · ${s.lugar}` : ''}`;
}

/**
 * Cierre: la inscripción queda pendiente de la escuela (ella confirma el cupo y,
 * si la oferta tiene valor, cómo pagar). La escuela recibe TODO lo que contó.
 *
 * Descuento de la promoción (bot_ofertas_ajustes.promo_descuento_pct, Monster's Black
 * Friday 2026-11-25): si «ahora» está en la ventana de pago, el valor va con el descuento
 * calculado por el bot (nadie hace la cuenta a mano) y el aviso dice «Promo aplicada».
 * Fuera de la ventana o sin promo, igual que siempre.
 */
async function confirmarInscripcion(
    ctx: CtxPuerta, ofertas: OfertasDePuerta, d: DatosPuerta, oferta: OfertaBot | null,
    sesion: OfertaBot['sesiones'][number] | null, fechaEscrita: string | null = null,
    o: { todas?: boolean } = {},
): Promise<boolean> {
    const nombre = d.oferta?.nombre ?? d.deportista ?? null;
    // Todas las fechas de la convocatoria, en orden (las que aún no pasaron).
    const fechas = o.todas && oferta ? sesionesEnOrden(oferta, ofertas.hoy).map((s) => `• ${fechaDeSesion(s, ofertas.hoy)}`) : [];
    const cuando = sesion ? fechaDeSesion(sesion, ofertas.hoy) : fechaEscrita ? `«${fechaEscrita}»`
        : o.todas && oferta ? 'todas las fechas' : null;
    const valor = oferta?.requierePago && oferta.valor != null ? `$${oferta.valor.toLocaleString('es-CO')}` : null;
    const ahora = ctx.ahora?.() ?? new Date();
    const promo = oferta?.requierePago && oferta.valor != null ? precioConPromo(oferta.valor, ofertas, ahora) : null;
    const conDescuento = promo?.conDescuento != null && ofertas.descuentoPromo ? promo.conDescuento : null;
    // (2026-11-30, R11) Si el texto de la oferta ya dio cómo pagar, no se dice «la escuela te indica cómo pagar».
    // (B3) «que te envié arriba» SOLO si ESA oferta se le envió en esta conversación; si no, va el bloque aquí.
    // Estados viejos sin `vistas`: nada se dio por visto (va el bloque «Cómo pagar» aquí).
    const yaLaVio = !!oferta && (d.vistas ?? []).includes(oferta.id);
    const bloque = ofertaTraeComoPagar(oferta) && !yaLaVio ? bloqueComoPagar(oferta) : null;
    const comoPagar = ofertaTraeComoPagar(oferta) && yaLaVio
        ? 'Para pagar, usa los datos de *Cómo pagar* que te envié arriba y mándame por aquí la foto o el PDF del comprobante 📄.'
        : bloque ? 'Para pagar, usa estos datos y mándame por aquí la foto o el PDF del comprobante 📄.'
            : 'La escuela te indica cómo pagar.';
    const lineaValor = conDescuento != null
        ? `${lineaDeValor(oferta!.valor!, ofertas, ahora)}. ${comoPagar}`
        : valor ? `Valor: *${valor}*. ${comoPagar}` : '';
    const texto = [
        `¡Listo! ✅ Le pasé a la escuela tu inscripción${nombre ? ` de *${nombre}*` : ''}`
            + `${oferta ? ` a *${oferta.titulo}*` : ''}${cuando ? `: ${cuando}` : ''}.`,
        fechas.length ? `*Fechas:*\n${fechas.join('\n')}` : '',
        lineaValor,
        lineaValor && bloque ? bloque : '',
        'La escuela te confirma el cupo por aquí 🙌',
    ].filter(Boolean).join('\n\n');
    await ctx.enviar(texto, 'puerta_info_listo', null, undefined, undefined, {
        pendiente_escuela: `inscripción: ${[oferta?.titulo, cuando].filter(Boolean).join(' · ')}`.slice(0, 300),
    });
    if (nombre) {
        const convocatoria = oferta?.tipo === 'convocatoria'
            ? datosDeInscripcion(ofertas, d, oferta, fechas.length
                ? fechas.map((f) => f.replace(/^• /, ''))
                : sesion ? [fechaDeSesion(sesion, ofertas.hoy)] : fechaEscrita ? [fechaEscrita] : [],
            conDescuento, conDescuento != null ? promo?.pct ?? null : null)
            : null;
        await seguro(() => ctx.guardarLead({
            deportista: nombre, fechaNacimiento: d.fechaNacimiento ?? null, edad: d.edad ?? null,
            acudiente: d.acudiente ?? null, grupoSugerido: oferta?.titulo ?? null, quiere: oferta?.tipo ?? 'oferta',
            ...(convocatoria ? { convocatoria } : {}),
        }));
    }
    await ctx.avisarEscuela('otro', [
        `Inscripción (${(etiquetaDeOfertas(ofertas.ofertas)?.boton ?? 'Oferta').toLocaleLowerCase('es-CO')}):`
            + ` ${oferta?.titulo ?? 'sin oferta elegida'}${cuando ? ` — ${cuando}` : ''}.`
            + (fechas.length ? ` Fechas: ${fechas.map((f) => f.replace(/^• /, '')).join('; ')}.` : ''),
        nombre ? `Deportista: ${nombre}.` : 'Sin nombre del deportista.',
        resumenDeConvocatoria(d),
        conDescuento != null
            ? `Valor: ${valor}. Promo aplicada: ${promo!.pct} % → $${conDescuento.toLocaleString('es-CO')}`
                + ` (si paga hasta el ${finDePromoLegible(ofertas.descuentoPromo!, ofertas.hoy)}; indicarle cómo pagar).`
            : valor ? `Valor: ${valor} (indicarle cómo pagar).` : '',
    ].filter(Boolean).join(' '));
    return true;
}

/**
 * Lo que queda en `source_detail.convocatoria` (la pantalla «Convocatorias» de la escuela):
 * la oferta elegida, lo que respondió en la convocatoria guiada, las fechas en orden y el
 * valor (con la promo si aplicó). Pura.
 */
export function datosDeInscripcion(
    ofertas: Pick<OfertasDePuerta, 'hoy'>, d: DatosPuerta, oferta: OfertaBot, fechas: string[],
    valorConDescuento: number | null, promoPct: number | null,
): ConvocatoriaDeLead {
    const o = d.oferta ?? DATOS_OFERTA_VACIOS;
    return {
        titulo: oferta.titulo,
        oferta_id: oferta.id,
        sede: oferta.sede ?? o.sede ?? null,
        genero: o.genero ?? (oferta.genero && oferta.genero !== 'mixto' ? oferta.genero : null),
        anio: o.anio ?? anioDelRegistro(d, ofertas.hoy),
        trayectoria: o.trayectoria ?? null,
        detalle: o.detalle ?? null,
        fechas,
        valor: oferta.requierePago && oferta.valor != null ? oferta.valor : null,
        valor_con_descuento: valorConDescuento,
        promo_pct: valorConDescuento != null ? promoPct : null,
    };
}

/** Lo que contó en la convocatoria guiada, para el aviso a la escuela. Pura. */
function resumenDeConvocatoria(d: DatosPuerta, ofertas?: OfertasDePuerta): string {
    const o = d.oferta ?? DATOS_OFERTA_VACIOS;
    return [
        o.genero ? `Género: ${o.genero}.` : '',
        d.anioTexto || o.anio != null ? `Año de nacimiento: ${d.anioTexto ?? o.anio}.` : '',
        o.trayectoria === true ? `Trayectoria: sí${o.detalle ? ` (${o.detalle})` : ''}.` : o.trayectoria === false ? 'Trayectoria: no.' : '',
        o.sede ? `Sede: ${o.sede}.` : '',
        ofertas ? `Ofertas que vio: ${tituloDeMostradas(ofertas, d)}.` : '',
        d.acudiente ? `Acudiente: ${d.acudiente}.` : '',
    ].filter(Boolean).join(' ') || 'Convocatorias.';
}

/** Año de nacimiento que ya dio en el mini-registro (su fecha, o la edad contra el año de `hoy`). Pura. */
function anioDelRegistro(d: DatosPuerta, hoy: string): number | null {
    const deFecha = d.fechaNacimiento ? Number(String(d.fechaNacimiento).slice(0, 4)) : NaN;
    if (Number.isFinite(deFecha) && deFecha > 1900) return deFecha;
    return d.edad != null ? Number(hoy.slice(0, 4)) - d.edad : null;
}

/** No entendió el nombre/edad dos veces: lo que haya queda en el buzón y la escuela lo ve. */
async function cerrarSinDatos(ctx: CtxPuerta, datos: DatosPuerta): Promise<boolean> {
    if (datos.deportista) {
        await seguro(() => ctx.guardarLead({
            deportista: datos.deportista!, fechaNacimiento: null, edad: datos.edad ?? null,
            acudiente: datos.acudiente ?? null, grupoSugerido: null, quiere: null,
        }));
    }
    await ctx.enviar('Listo, ya pasé tu consulta a la escuela y alguien te responde por aquí con la información. 🙌',
        'puerta_info_listo', null);
    await ctx.avisarEscuela('prospecto_sin_enlace', datos.deportista ? `Prospecto: ${datos.deportista}.` : null);
    return true;
}

// ─── Estado en Supabase (payload del último saliente) ────────────────────────

/** Estado = el payload del último saliente del bot (o del borrador pendiente). Nunca lanza. */
export async function leerEstadoDePuertaDeSupabase(conversationId: string): Promise<EstadoPuerta | null> {
    try {
        const desde = new Date(Date.now() - VIGENCIA_FLUJO_PUERTA_MS).toISOString();
        const [msg, borrador] = await Promise.all([
            supabase.from('whatsapp_messages')
                .select('payload, created_at')
                .eq('conversation_id', conversationId)
                .eq('direction', 'outbound')
                .gte('created_at', desde)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle(),
            supabase.from('whatsapp_message_drafts')
                .select('tool_context, created_at')
                .eq('conversation_id', conversationId)
                .eq('status', 'pending')
                .gte('created_at', desde)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle(),
        ]);
        const m = (msg as any)?.data;
        const b = (borrador as any)?.data;
        const ultimo = !m ? b?.tool_context
            : !b ? m.payload
            : (new Date(b.created_at) > new Date(m.created_at) ? b.tool_context : m.payload);
        if (!ultimo || ultimo.flujo !== FLUJO_PUERTA || !ultimo.paso_puerta) return null;
        return { paso: ultimo.paso_puerta, datos: ultimo.datos_puerta ?? {} };
    } catch {
        return null;
    }
}

/** Cuántos salientes hacia atrás se busca el estado de la convocatoria guiada. */
const SALIENTES_PARA_OFERTA = 8;

/**
 * El estado de la convocatoria guiada aunque el bot haya contestado otra cosa
 * después (una pregunta a mitad del flujo): el saliente más reciente del bot con
 * paso 'oferta' en la vigencia. Si una persona de la escuela escribió después, ya
 * no (la conversación es suya), salvo que `ignorarHumano` (el contacto tocó un botón
 * de la convocatoria: eligió a propósito). Nunca lanza.
 */
export async function leerEstadoDeOfertaDeSupabase(conversationId: string, opts: { ignorarHumano?: boolean } = {}): Promise<EstadoPuerta | null> {
    try {
        const desde = new Date(Date.now() - VIGENCIA_FLUJO_PUERTA_MS).toISOString();
        const [msgs, borradores] = await Promise.all([
            supabase.from('whatsapp_messages')
                .select('payload, created_at, ai_generated')
                .eq('conversation_id', conversationId)
                .eq('direction', 'outbound')
                .gte('created_at', desde)
                .order('created_at', { ascending: false })
                .limit(SALIENTES_PARA_OFERTA),
            supabase.from('whatsapp_message_drafts')
                .select('tool_context, created_at')
                .eq('conversation_id', conversationId)
                .eq('status', 'pending')
                .gte('created_at', desde)
                .order('created_at', { ascending: false })
                .limit(SALIENTES_PARA_OFERTA),
        ]);
        const comoLista = (d: any) => (Array.isArray(d) ? d : d ? [d] : []) as any[];
        const filas = [
            ...comoLista((msgs as any)?.data).map((m) => ({ p: m.payload, humano: m.ai_generated === false, en: m.created_at })),
            ...comoLista((borradores as any)?.data).map((b) => ({ p: b.tool_context, humano: false, en: b.created_at })),
        ].sort((a, b) => new Date(b.en).getTime() - new Date(a.en).getTime());
        for (const f of filas) {
            if (f.humano) { if (opts.ignorarHumano) continue; return null; }
            if (f.p?.flujo === FLUJO_PUERTA && f.p?.paso_puerta === 'oferta') return { paso: 'oferta', datos: f.p.datos_puerta ?? {} };
        }
        return null;
    } catch {
        return null;
    }
}
