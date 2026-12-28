/**
 * whatsapp-queue.job — procesa los comprobantes que llegan por el chat.
 *
 * El webhook solo encola (ver whatsapp-queue.service). Acá se hace el trabajo
 * lento: bajar el archivo de Graph, guardarlo, leerlo y aplicarlo al pago que
 * corresponde.
 *
 * Dos reglas que mandan sobre todo lo demás:
 *
 *  1. **El archivo se guarda ANTES del OCR.** La URL de media de Meta expira en
 *     minutos; si se baja, se pasa al OCR y el OCR falla, un reintento veinte
 *     minutos después ya no puede bajar nada y el comprobante del padre se
 *     pierde sin dejar rastro.
 *
 *  2. **Un OCR caído nunca rechaza.** Si no se pudo leer, la fila espera y
 *     reintenta; jamás produce un veredicto. Confundir «no pude leer» con «no es
 *     válido» rechazaría pagos buenos en masa.
 *
 * Plan: docs/specs/whatsapp-cola-de-comprobantes-plan.md §4.3 y §4.4
 */

import {
    decidirPorClasificar, registrarPorClasificar, porClasificarActivoPara, lecturaComoOcr, type LecturaParaClasificar,
} from '../services/wa-comprobante-por-clasificar.service';
import crypto from 'node:crypto';
import { supabase } from '../config/supabase';
import { duenoDelCobro as duenoFacturaDelCobro } from '../services/factura-pagador.service';
import { ofertaTrasPago } from '../services/whatsapp-factura.service';
import { ESPERAR_RAFAGA_COMPROBANTE_MS } from '../services/whatsapp-cola-espera';
import {
    downloadMedia, sendTextMessage, sendInteractiveButtons, aFormatoWhatsApp, type WhatsAppIntegration,
} from '../services/whatsapp.service';
import { estaDadoDeBaja, AVISO_DADO_DE_BAJA } from '../services/whatsapp-optin.service';
import { acusarReciboDeComprobante, PASO_ACUSE_RECIBO } from '../services/whatsapp-acuse-recibo';
import { grupoDelServicio, textoGrupo } from '../services/whatsapp-grupo-servicio';
import { extractReceipt } from '../services/ocr.service';
import { conContextoLlm } from '../services/llm-usage.service';
import { extractEnrollmentForm, type EnrollmentFormResult } from '../services/enrollment-ocr.service';
import { buildVerdictContext } from '../services/receipt-context.service';
import { normalizeDestination, normalizeReference, filtroDeReferenciaGuardada, evaluateVerdict, destinationMatchesRegistered } from '../services/receipt-verdict';
import { evaluatePaymentReceipt, redRejectionMessage } from '../services/receipt-approval.service';
import { frenarSiExcedeLimite } from '../services/wa-limite-comprobantes.service';
import { revinculacionPendiente } from '../services/wa-revinculacion.service';
import { debeAtender, type TipoDeContacto } from '../services/whatsapp-atencion.service';
import { rolDePersonal } from '../services/whatsapp-personal-escuela.service';
import { esMarcaNoFamilia } from '../services/whatsapp-tipo-contacto';
import { esCerradaPorEscuela, MOTIVO_ESCUELA_TOMO_EN_BANDEJA } from '../services/whatsapp-bandeja.service';
import {
    anunciaComprobante, normalizarFrase, PASOS_SIN_CUENTA, humanoReciente, type ComprobanteAnunciado, type FilaReciente,
} from '../services/whatsapp-reglas-turno';
import {
    pagosPendientesDe, resolverPago, describirPago, mensajeElegirPago, montoCubreElCobro,
    type PagoPendiente,
} from '../services/whatsapp-receipt-matching.service';
import { identificarStaffPorTelefono, recibirPlanillaDeStaff } from '../services/whatsapp-asistencia-staff.service';
import { esErrorDeVentana } from '../services/whatsapp-plantillas.service';

// El mismo Logger que usa receipt-approval.service, para poder pasárselo tal cual
// a evaluatePaymentReceipt sin castear.
import type { Logger } from 'pino';
import {
    detectarOtroConcepto, decidirOtroConcepto, mensajeOtroConcepto, motivoOtroConcepto, textosAlrededor,
    type SenalOtroConcepto,
} from '../services/whatsapp-otro-concepto.service';
import { ventaAbiertaDeContacto, decidirComprobanteDeVenta } from '../services/whatsapp-venta-servicios.service';
import {
    fichasPorTelefono, pendientesPorLlaves, pagoYaRegistrado, botonesDeCobros,
    deportistaPorNombreSinVerificar, candidatosPorNombre, type FichaConNombre as FichaPorNombre,
    PREGUNTA_DEPORTISTA, PASO_PREGUNTA_DEPORTISTA, TEXTO_YA_REGISTRADO, type LlavesDeFicha,
    PASO_PREGUNTA_ASISTENTE, TEXTO_VENTA_REPETIDO, paraElServicio, nombreDeAsistenteEnTextos,
    PASO_CONFIRMAR_ASISTENTE, PASO_VENTA_INCOMPLETO, BOTONES_MISMO_ASISTENTE, preguntaMismoAsistente, preguntaDeDatosDeServicio,
    textoCapturaIncompleta, identidadesDelTelefono,
} from '../services/whatsapp-comprobante-de-ficha.service';
import {
    revisarDestino, textoRecibidoALaEscuela, conceptosDichos, type PersonaDeLaFamilia, type DestinoDudoso,
    cobroCreadoContradiceLoEscrito, sumarIdentidadesDeLaRpc, type IdentidadesRpc,
} from '../services/whatsapp-destino-seguro.service';
import type { DatosDeRegistro } from '../services/whatsapp-datos-de-registro';
import {
    SIN_REGISTRO, registroDeFicha, registroDeNota, registroDeChatPrevio, registroGuardado, textosDeLaVenta, faltantesDe,
    pedidoDeFaltantes, resumenDeAsistente, hayRegistro, mismaPersona,
} from '../services/wa-registro-de-venta.service';
import { unirDatosDeRegistro } from '../services/whatsapp-datos-de-registro';
import type { BotonInteractivo } from '../services/whatsapp.service';
import {
    leerTextosDelComprobante, decidirCobroPorTexto, nombraDeportista, textoCuentaParaElPago, type CobroParcial, type CobroRecordado,
} from '../services/whatsapp-cobro-por-texto.service';
import { mesesDelTexto } from '../services/whatsapp-eleccion-de-pago.service';
import {
    cargarRecargos, montoEsperado, textoExcedente, huellasDelComprobante, referenciasDelComprobante,
    ordenarDelMasAntiguo, cubrirCobrosConComprobante,
} from '../services/whatsapp-excedente.service';
import {
    calcularCandidatosDePago, textoPropuesta, motivoConPropuesta, type PropuestaDePago,
} from '../services/whatsapp-pago-esperado.service';
import { cargarItemsDeTorneo, cruzarTorneo, motivoTorneo } from '../services/whatsapp-torneos-pago.service';
import {
    botonesDeDeportistas, opcionesDeDeportistas, textoPreguntaDeportista,
    deportistasParaPreguntar, fichasDesdeDeportistas, guardarPreguntaGuiada, opcionesDeMeses, ultimosMeses,
    botonesDeOpciones, textoPreguntaMes, textoPreguntaConcepto, OPCIONES_CONCEPTO, PASO_PREGUNTA_MES,
    PASO_PREGUNTA_CONCEPTO, PASO_PREGUNTA_DEPORTISTA_BOTONES, textoCierreEnRevision, mesDeCobroEnTexto,
    PASO_RESUMEN_MOTIVOS, BOTON_MOTIVOS_OK, BOTON_MOTIVOS_CAMBIAR,
    type GuiaGuardada,
} from '../services/whatsapp-comprobante-guiado.service';
import { categoriaDelCobro, etiquetaDelCobro } from '../services/tipo-de-cobro';
import { modoDiscreto, escuelaActiva } from '../services/whatsapp-modo-discreto';
import { modoDiscretoEfectivo } from '../services/whatsapp-ajustes-escuela.service';
import type { Verdict } from '../services/receipt-verdict';
import type { Motivo } from '../services/motivos-de-cobro';
import { MOTIVO_DE_OTRO_CONCEPTO, conceptoNombrado, MINUTOS_TEXTO_ANTES_DE_LA_FOTO } from '../services/whatsapp-otro-concepto.service';
import {
    cobroDesdeComprobanteActivo, preciosDeMotivos, motivoPorMonto, decidirConEsperado, opcionesDeMotivo, sePuedeCrearSoloPorMonto,
    crearCobroDesdeComprobante, anularCobroCreado, pendientesDelLead, leadPorTelefono, destinoExactoDelComprobante,
    conceptoDelCobroCreado, valorDePrecio, yaTieneCobroDelMotivo, hoyBogota,
    type PrecioDeMotivo, type ValorMotivoElegido, type DuenoDelCobro, type DestinoExacto, type MotivoPorMonto,
    decidirMontoDeVenta, cobroPrevioDelServicio, cobroDeServicioPorId, leadDeVenta, asegurarLeadDeVenta, motivoDelItem,
    hayPrecioDeAfiliado, valorDeAfiliadoQueCoincide, abonoMinimo, type MontoDeVenta, type LeadDeVenta, guardarDatosDeRegistro,
    textoDeCantidad, type MotivoConCantidad, preciosDeServicios, opcionesDelItem, minimosEnFecha, saldoHastaDelItem, fechaDePagoParaPrecio, type CobroPrevioDeServicio,
} from '../services/wa-cobro-desde-comprobante.service';
import {
    cobroAbiertoDelAtleta, reconocerAtletaDelClub, corregirServicioPorMonto, duenoDelCobro, type CobroAbierto,
} from '../services/wa-cobro-abierto.service';
import { esAliasDeUsuario } from '../services/whatsapp-usuario-meta';
import { TEXTO_DEL_LIBRO, type CodigoDelLibro } from '../services/libro-comprobantes-errores';
import {
    conceptosEsperadosDe, elegirEsperado, consumirEsperado, type ConceptoEsperado,
} from '../services/wa-concepto-esperado.service';
import { esAfiliado } from '../services/wa-afiliado.service';
import {
    estadoDeOfertas, ofertasPorMonto, momentoDelComprobante, frasePromo, desempatarOfertasPorConversacion, type OfertaPorMonto,
} from '../services/bot-ofertas.service';
import { MOTIVOS_DE_SERVICIO } from '../services/motivos-de-cobro';
import { MARCA_VENTA } from '../services/whatsapp-venta-contexto';
import { contextoDeVenta } from '../services/whatsapp-venta-contexto.db';
import {
    serviciosDeAnuncio, servicioDeAnuncioPorId, servicioVigente, type ItemConFicha,
} from '../services/whatsapp-anuncio-destino';
import type { FichaConNombre, OpcionGuiada } from '../services/whatsapp-comprobante-guiado.service';
import { fichasDeLaEscuela, nombreDelMes } from '../services/whatsapp-comprobante-guiado.service';
import { aliasesDelServicio } from '../services/wa-cobro-abierto.service';
import {
    lecturaCompleta, motivoSinPendientesConPago, textoSinPendientesALaEscuela, TEXTO_ARCHIVO_NO_LEIDO, PASO_ARCHIVO_NO_LEIDO,
    hijoNombrado, mesNombrado, acotarCobrosPorLoEscrito, fichaPorNombreYApellido, propuestaNumeroFueraDeFicha,
    CODIGO_NUMERO_FUERA_DE_FICHA, senalDeTorneoOClub, motivoTorneoOClub, textoTorneoOClubRecibido, laVentaCede,
    pagoPartido, motivoPagoPartido, textoPagoPartido, VENTANA_PAGO_PARTIDO_MIN, CODIGO_PAGO_PARTIDO,
    difiereDelCobro, motivoMontoDistintoAplicado, textoMinimosEnFecha, sumaDeAbonosDeServicio, propuestaSumaDeAbonos,
    textoSumaDeAbonos, propuestaDeCobroPrevio, type PagoPrevioDeServicio,
    imagenConPlataSinRastro, textoDeCaptura, CODIGO_CAPTURA_SIN_CONTEXTO, PASOS_CON_DATOS_DE_PAGO, DIAS_DATOS_DE_PAGO,
    type DestinoDeCuenta, esCorreccionDeResultado, motivoReclamo, TEXTO_RECLAMO_RECIBIDO,
} from '../services/wa-cola-reglas';
import { nombresDeAsistentesEn, textoVariosAsistentes } from '../services/whatsapp-datos-de-registro';

const BUCKET = 'payment-receipts';
const LOTE = 10;
const LEASE_MIN = 5;
const MAX_REINTENTOS = 5;
/** Minutos en los que NO se repite un mensaje idéntico al mismo contacto. */
const VENTANA_ANTI_REPETICION_MIN = 10;

export interface FilaCola {
    id: string;
    integration_id: string;
    school_id: string;
    wa_phone_number: string;
    wa_message_id: string;
    media_id: string | null;
    media_mime_type: string | null;
    storage_path: string | null;
    retries: number;
    /** Vienen en el `q.*` del claim; opcionales para no romper llamadores viejos. */
    media_caption?: string | null;
    created_at?: string | null;
}

// ─── Pista del cobro anunciado (P3, análisis 2026-10-06) ────────────────────
//
// La familia suele ANUNCIAR el comprobante con texto antes o después de la
// foto («Hola, envío el comprobante de pago de Mensualidad 10/2026 - X (octubre
// 2026) de X. (ref. ABCD1234)», el texto precargado de /p/:token). Cuando el
// monto no desempata entre varios pendientes, esa pista decide en vez de
// preguntarle «¿a cuál de estos?».

export interface PistaDeCobro { ref: string | null; concepto: string | null }

/**
 * El cobro que la pista señala, o null. Por ref (prefijo del id) primero —es
 * exacta—; por concepto, solo si coincide con UNO.
 */
export function elegirPorPista(pendientes: PagoPendiente[], pista: PistaDeCobro | null): PagoPendiente | null {
    if (!pista) return null;
    if (pista.ref) {
        const ref = pista.ref.toLowerCase();
        const porRef = pendientes.filter((p) => String(p.id).replace(/-/g, '').toLowerCase().startsWith(ref));
        if (porRef.length === 1) return porRef[0];
    }
    if (pista.concepto) {
        const c = normalizarFrase(pista.concepto);
        const porConcepto = pendientes.filter((p) => normalizarFrase(p.concept) === c);
        if (porConcepto.length === 1) return porConcepto[0];
    }
    return null;
}

/** Junta la pista del pie de la foto y de los textos de la familia cerca de ella. */
export function pistaDesdeTextos(textos: (string | null | undefined)[]): PistaDeCobro | null {
    let mejor: ComprobanteAnunciado | null = null;
    for (const t of textos) {
        const a = anunciaComprobante(t);
        if (!a) continue;
        if (a.ref) return { ref: a.ref, concepto: a.concepto ?? null };
        if (a.concepto && !mejor?.concepto) mejor = a;
    }
    return mejor?.concepto ? { ref: null, concepto: mejor.concepto } : null;
}

// ─── Adjunto que NO es un comprobante (análisis 2026-10-06, Dynasty) ────────
//
// Caso real: una mamá SIN cuenta escribió «acabo de ver un correo», mandó la
// captura del correo de estado de cuenta y siguió con «llevo varios meses sin
// asistir» y «no entiendo porque me estan cobrando?». El camino de familia sin
// cuenta no leía la imagen ni el texto: respondió «Recibí tu comprobante 📄 …
// se lo paso a la escuela para que lo registre» y dejó la fila en el buzón de
// comprobantes (`escalated`) como si fuera un pago. Era un reclamo.

/**
 * ¿Lo que la familia escribe alrededor del adjunto es un reclamo o una
 * pregunta sobre un cobro? Entonces el adjunto acompaña una CONSULTA, no un
 * pago: lo atiende una persona, y no se le dice «Recibí tu comprobante».
 */
const SENALES_DE_CONSULTA: RegExp[] = [
    /\b(por ?que|porq|xq|pq)\b.*\bcobr/,                                   // ¿por qué me cobran?
    /\bno entiendo\b/,
    /\bcobr\w* (de mas|doble|dos veces|equivocad\w*|indebid\w*|errad\w*|mal)\b/,
    /\bsin asistir\b/,
    /\bno (he|ha|hemos|han) (ido|asistido|venido|vuelto)\b/,
    /\bno (asiste|asisto|asistio|asistimos|asisten)\b/,
    /\bno (le )?(debo|debemos)\b/,
    /\b(reclamo|queja)\b/,
    /\baclar\w*/,                                                          // «me puedes aclarar»
    /\bestado de cuenta\b/,
    /\b(vi|ver|veo|llego|llega|recibi|mandaron|enviaron|enviaste|mandaste) (un|el|este|ese|su|tu) correo\b/,
];

export function esConsultaSobreCobro(textos: (string | null | undefined)[]): boolean {
    return textos.some((t) => {
        const n = normalizarFrase(t);
        return !!n && SENALES_DE_CONSULTA.some((re) => re.test(n));
    });
}

/**
 * ¿La lectura muestra un comprobante de pago de verdad? Monto, y una prueba de
 * la transacción: la referencia, o la fecha con el banco. Un correo de cobro o
 * un estado de cuenta trae monto y fecha, pero ni referencia ni banco.
 */
export function pareceComprobanteDePago(ocr: Partial<Awaited<ReturnType<typeof extractReceipt>>> | null | undefined): boolean {
    if (!ocr || ocr.isReceipt === false || ocr.isTransactionList === true) return false;
    if (!(typeof ocr.amount === 'number' && ocr.amount > 0)) return false;
    if (ocr.reference && String(ocr.reference).trim()) return true;
    return !!ocr.date && !!ocr.bank && ocr.bank !== 'Otro';
}

/** Los textos de la familia alrededor del adjunto: el pie y lo que escribió cerca. */
async function textosCercanos(fila: FilaCola): Promise<(string | null | undefined)[]> {
    const textos: (string | null | undefined)[] = [fila.media_caption];
    try {
        const { data: conv } = await supabase.from('whatsapp_conversations')
            .select('id').eq('integration_id', fila.integration_id).eq('contact_wa_id', fila.wa_phone_number)
            .maybeSingle();
        if ((conv as any)?.id) {
            const base = fila.created_at ? new Date(fila.created_at).getTime() : Date.now();
            const { data } = await supabase.from('whatsapp_messages')
                .select('text_body, created_at')
                .eq('conversation_id', (conv as any).id)
                .eq('direction', 'inbound')
                .gte('created_at', new Date(base - MINUTOS_TEXTO_ANTES_DE_LA_FOTO * 60_000).toISOString())
                .lte('created_at', new Date(base + 5 * 60_000).toISOString())
                .limit(30);
            for (const m of (Array.isArray(data) ? data : []) as any[]) textos.push(m?.text_body);
        }
    } catch {
        // Sin textos se decide solo con el pie y la lectura.
    }
    return textos;
}

/** Días hacia atrás en los que un recordatorio de cobro cuenta como «el que está respondiendo». */
export const DIAS_RECORDATORIO_RESPONDIDO = 10;

/**
 * (2026-11-27, decisión del usuario) Los cobros que se le RECORDARON a este número en los últimos días: plantillas de
 * cobro (recordatorio, vencido, cobro creado, estado de cuenta; `payload.step = 'cobro_*'` con `payload.payment_id`),
 * del más reciente al más viejo. UNA lectura por fila (la conversación + sus salientes), solo cuando hay 2+ cobros
 * posibles. Nunca lanza: ante un error, [].
 */
export async function cobrosRecordadosAlContacto(fila: FilaCola): Promise<CobroRecordado[]> {
    try {
        const { data: conv } = await supabase.from('whatsapp_conversations')
            .select('id').eq('integration_id', fila.integration_id).eq('contact_wa_id', fila.wa_phone_number)
            .maybeSingle();
        if (!(conv as any)?.id) return [];
        const base = fila.created_at ? new Date(fila.created_at).getTime() : Date.now();
        const { data } = await supabase.from('whatsapp_messages')
            .select('payload, created_at')
            .eq('conversation_id', (conv as any).id)
            .eq('direction', 'outbound')
            .gte('created_at', new Date(base - DIAS_RECORDATORIO_RESPONDIDO * 86_400_000).toISOString())
            .lte('created_at', new Date(base).toISOString())
            .order('created_at', { ascending: false })
            .limit(40);
        const out: CobroRecordado[] = [];
        for (const m of (Array.isArray(data) ? data : []) as any[]) {
            const paso = String(m?.payload?.step ?? '');
            const id = m?.payload?.payment_id;
            if (!paso.startsWith('cobro_') || typeof id !== 'string' || !id || out.some((r) => r.id === id)) continue;
            // (D1, auditoría 5) Qué cobros cubría el mensaje y cuánto cobraba. Un saliente sin `payment_ids` (de antes
            // de este cambio) no dice si era de uno o de varios: queda con la lista vacía y no cuenta.
            const ids = Array.isArray(m?.payload?.payment_ids)
                ? (m.payload.payment_ids as unknown[]).filter((x): x is string => typeof x === 'string' && !!x)
                : [];
            const monto = Number(m?.payload?.monto_cobrado);
            out.push({ id, cobros: ids, monto: m?.payload?.monto_cobrado != null && Number.isFinite(monto) ? monto : null });
        }
        return out;
    } catch {
        return [];
    }
}

/** ¿Escribió una persona de la escuela en este chat en los últimos 15 min? Nunca lanza; ante el error, false. */
async function escuelaAtendiendoElChat(fila: FilaCola): Promise<boolean> {
    try {
        const { data: conv } = await supabase.from('whatsapp_conversations')
            .select('id').eq('integration_id', fila.integration_id).eq('contact_wa_id', fila.wa_phone_number)
            .maybeSingle();
        if (!(conv as any)?.id) return false;
        const { data } = await supabase.from('whatsapp_messages')
            .select('direction, type, text_body, payload, ai_generated, wa_timestamp, created_at')
            .eq('conversation_id', (conv as any).id)
            .gte('created_at', new Date(Date.now() - 15 * 60_000).toISOString())
            .limit(60);
        return humanoReciente((Array.isArray(data) ? data : []) as FilaReciente[], 15);
    } catch {
        return false;
    }
}

/**
 * (R8) Los comprobantes ANTERIORES del mismo contacto (últimos 10 min) que cerraron porque el monto no cuadraba:
 * las posibles partes de un pago partido, del más viejo al más nuevo. UNA lectura; nunca lanza.
 */
async function comprobantesRecientesSinAplicar(fila: FilaCola): Promise<{ id: string; monto: number }[]> {
    try {
        const base = fila.created_at ? new Date(fila.created_at).getTime() : Date.now();
        const { data } = await supabase.from('whatsapp_inbound_queue')
            .select('id, error_message, created_at, monto:pregunta_ocr->ocr->>amount')
            .eq('integration_id', fila.integration_id).eq('wa_phone_number', fila.wa_phone_number)
            .neq('id', fila.id).eq('status', 'ignored')
            .gte('created_at', new Date((Number.isFinite(base) ? base : Date.now()) - VENTANA_PAGO_PARTIDO_MIN * 60_000).toISOString())
            .order('created_at', { ascending: true })
            .limit(10);
        return ((Array.isArray(data) ? data : []) as any[])
            .filter((f) => String(f.error_message ?? '').startsWith('monto_no_cuadra'))
            .map((f) => ({ id: String(f.id), monto: Number(f.monto) }))
            .filter((f) => Number.isFinite(f.monto) && f.monto > 0);
    } catch {
        return [];
    }
}

async function pistaDeCobro(fila: FilaCola): Promise<PistaDeCobro | null> {
    try {
        return pistaDesdeTextos(await textosCercanos(fila));
    } catch {
        return null;
    }
}

/**
 * (H2, Monster 2026-11-18) Los cobros pendientes de TODAS las identidades del teléfono: los del perfil
 * identificado (`pagosPendientesDe`) y los de los otros perfiles con ese celular, sus hijos (aunque el cobro tenga
 * `parent_id` NULL) y las fichas por teléfono (la hija sin cuenta en `unregistered_athletes`). Antes solo se veían
 * los del perfil que eligió `wa_identify_by_phone` y el comprobante de la hija cayó en el torneo de la mamá.
 * `personasExtra`: las personas del teléfono con nombre (para leerlas en lo que escribe la familia).
 * Nunca lanza: ante un error, los del perfil.
 */
/** Las identidades que trajo la RPC, por fila (se sueltan al terminar la fila). */
const identidadesRpcDeFilas = new Map<string, IdentidadesRpc>();

async function pendientesDeTodoElTelefono(fila: FilaCola, parentId: string): Promise<{
    pendientes: PagoPendiente[]; personasExtra: PersonaDeLaFamilia[];
}> {
    const propios = (await pagosPendientesDe(parentId, fila.school_id))
        .map((p) => (p.persona || p.child_id ? p : { ...p, persona: `p:${parentId}` }));
    try {
        const fichas = await fichasPorTelefono(fila.school_id, fila.wa_phone_number)
            .catch(() => ({ childIds: [] as string[], unregisteredIds: [] as string[] }));
        const rpc = identidadesRpcDeFilas.get(fila.id);
        const ids = await identidadesDelTelefono(fila.school_id, fila.wa_phone_number, parentId, fichas ?? undefined,
            { rpcTraeLlaves: Array.isArray(rpc?.llaves?.parent_ids) });
        sumarIdentidadesDeLaRpc(ids, rpc, parentId);
        const personasExtra = [...ids.nombres.entries()].map(([clave, nombre]) => ({ clave, nombre }));
        const nombrar = (p: PagoPendiente): PagoPendiente =>
            (!p.atleta && p.persona && ids.nombres.has(p.persona) ? { ...p, atleta: ids.nombres.get(p.persona)! } : p);
        if (!ids.otrosPerfiles.length && !ids.childIds.length && !ids.unregisteredIds.length) {
            return { pendientes: propios.map(nombrar), personasExtra };
        }
        const sinRegistrar = new Map([...ids.nombres.entries()].filter(([k]) => k.startsWith('u:')).map(([k, v]) => [k.slice(2), v]));
        const otros = await pendientesPorLlaves(fila.school_id, {
            parentId: null, parentIds: ids.otrosPerfiles, childIds: ids.childIds, unregisteredIds: ids.unregisteredIds,
        }, sinRegistrar);
        const vistos = new Set(propios.map((p) => p.id));
        const todos = [...propios, ...(Array.isArray(otros) ? otros : []).filter((p) => !vistos.has(p.id))]
            .map(nombrar)
            .sort((a, b) => String(a.due_date ?? '9999').localeCompare(String(b.due_date ?? '9999')));
        return { pendientes: todos, personasExtra };
    } catch {
        return { pendientes: propios, personasExtra: [] };
    }
}

/**
 * Cobros abonados (`partial`) de la familia, con lo pagado: «envío el saldo»
 * se compara contra lo que les falta. Nunca lanza.
 */
async function cobrosParcialesDe(
    schoolId: string, parentId: string | null, llaves?: LlavesDeFicha,
): Promise<CobroParcial[]> {
    try {
        const r = await import('../services/whatsapp-recuperacion.service');
        const registrados = parentId && !llaves
            ? await r.pagosRegistradosDeLaFamilia(parentId, schoolId)
            : await r.pagosRegistradosDe(schoolId, { parentId, ...(llaves ?? {}) });
        return registrados.filter((p) => p.status === 'partial')
            .map((p) => ({ id: p.id, amount: p.amount, amount_paid: p.amount_paid, concept: p.concept }));
    } catch {
        return [];
    }
}

/**
 * ¿La escuela recibe abonos (`school_settings.allow_installments`)? Ante la
 * duda, no: el default de la columna es false y equivocarse diciendo «sí»
 * estampa en silencio un monto que no cuadra.
 */
async function escuelaRecibeAbonos(schoolId: string): Promise<boolean> {
    try {
        const { data } = await supabase.from('school_settings')
            .select('allow_installments').eq('school_id', schoolId).maybeSingle();
        return (data as any)?.allow_installments === true;
    } catch {
        return false;
    }
}

// ─── Mensajes al acudiente ───────────────────────────────────────────────────
// Todos siguen la misma forma: qué revisamos → qué encontró → qué necesitamos →
// cómo seguir. Nunca «contáctanos».

const M = {
    // Antes había acá un `noIdentificado` que pedía el correo para mandar un
    // código. Se eliminó el 2026-10-03: con el bot APAGADO le salió de verdad a
    // 17 familias de Dynasty, y a todas se las podía reconocer por el teléfono
    // (`wa_identify_by_phone`), que este worker no consultaba. Un comprobante
    // no es momento de pedir un trámite: o se sabe quién es, o lo ve la escuela.

    // (2026-11-16) Con un comprobante en la mano NO se habla de la cuenta: solo que llegó y que la escuela lo revisa.
    // El `error_message` de la fila sigue siendo `familia_sin_cuenta` (la bandeja lo compara exacto).
    sinCuenta:
        'Recibí tu comprobante 📄 La escuela lo revisa y te confirma por aquí.',

    numeroAmbiguo:
        'Recibí tu comprobante 📄 Tu número está en más de una cuenta de la escuela, ' +
        'así que se lo paso a la escuela para que lo registre a la que corresponde.',

    // Familia reconocida (por OTP) cuya conversación ya no tiene acudiente: no
    // debería pasar, pero si pasa no se le pide nada — lo resuelve un humano.
    escaladoSinAcudiente:
        'Recibí tu comprobante 📄 Se lo paso a la escuela para que lo registre.',

    sinPendientes:
        'Recibí tu comprobante, pero ahora mismo no tienes cobros pendientes ✅ ' +
        'Si crees que falta alguno, la escuela lo revisa y te confirma.',

    noEsComprobante:
        'Revisé el archivo que enviaste y *no es un comprobante de pago*.\n\n' +
        'Si es el código QR o la llave para pagar: eso es lo que usas para *hacer* ' +
        'la transferencia. Lo que necesito es la pantalla que te muestra el banco ' +
        '*después* de enviar el dinero, la que dice "Transferencia exitosa" con el ' +
        'valor, la fecha y el número de aprobación.\n\n' +
        'Cuando la tengas, mándala por acá y la valido en un minuto.',

    esListado:
        'Revisé el archivo y es un *listado de movimientos*, no el comprobante de ' +
        'un pago puntual. Mándame el comprobante de esa transferencia sola y lo ' +
        'valido enseguida.',

    noSePudoLeer:
        'Recibí tu comprobante pero no logré leerlo bien 😕 La escuela lo va a ' +
        'revisar a mano y te confirma.',

    // El adjunto acompaña una pregunta o un reclamo sobre un cobro (o no es un
    // comprobante y la familia no tiene cuenta): no se dice «comprobante», no se
    // promete aplicar nada y no se ofrece el registro — lo atiende una persona.
    consulta:
        'Recibí tu mensaje 🙏 Se lo paso a la escuela para que lo revise contigo ' +
        'y te responda por aquí.',
} as const;

const cop = (n: number) =>
    new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n);
/** «$310.000», sin el espacio del formato de moneda: el de los textos nuevos (plan B4), igual que el cierre guiado. */
const pesos = (n: number) => `$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(Math.round(n))}`;

/**
 * ¿Vale la pena reintentar este fallo de `downloadMedia`?
 *
 * Se decide por LISTA BLANCA de lo transitorio, no por lista negra de lo
 * permanente: los códigos llevan sufijo (`mime_no_soportado:image/gif`,
 * `archivo_muy_grande:9400000`), así que compararlos por igualdad falla en
 * silencio y termina reintentando cinco veces algo irrecuperable, contra un
 * proveedor que cobra.
 *
 * Transitorio: la red, el 429 y los 5xx. Todo lo demás —mime rechazado, archivo
 * muy grande, media que ya expiró (4xx)— no mejora reintentando.
 *
 * El token que no desencripta SÍ se reintenta: no depende del archivo sino de
 * QUÉ proceso tomó la fila. La cola es una sola para todos los BFF (una
 * Supabase compartida), y un consumidor con otra WHATSAPP_TOKEN_ENC_KEY —o sin
 * ella— la cerraba en `failed` sin bajar el archivo, aunque prod sí podía
 * (Dynasty 10-10/11: 4 comprobantes perdidos intercalados con éxitos). Falla
 * antes de llamar a Meta, así que reintentar no cuesta nada.
 */
export function esTransitorio(error: string): boolean {
    if (error === 'network_error' || error === '' || error === 'token_decrypt_failed') return true;
    const m = error.match(/_(\d{3})(?::|$)/);
    if (m) {
        const codigo = Number(m[1]);
        return codigo === 408 || codigo === 429 || codigo >= 500;
    }
    return false;
}

// ─── Cierres de fila ─────────────────────────────────────────────────────────

// (R1, auditoría 1–16 nov 2026) Guardar SIEMPRE lo leído. 247 filas cerraron `contacto_no_atendido`, «sin pagos
// pendientes», destino ajeno o «no es un comprobante» sin dejar el monto, la referencia, la fecha, el destino, quién
// pagó ni la nota: imposibles de auditar. Cada lectura del OCR se anota acá por fila y `cerrar` la persiste en
// `pregunta_ocr` (el formato de siempre) en TODO cierre que no traiga la suya. El `error_message` no cambia.
/** Filas cuya pregunta a la familia se calló porque la escuela está en el chat (H5): `esperarAlUsuario` las cierra. */
const preguntasSilenciadas = new Set<string>();
/** Solo para pruebas: la pregunta de esta fila se calló, y `esperarAlUsuario` tal cual. */
export const _paraPruebasH5 = {
    marcarSilenciada: (id: string) => { preguntasSilenciadas.add(id); },
    esperarAlUsuario: (...a: Parameters<typeof esperarAlUsuario>) => esperarAlUsuario(...a),
};
const lecturasDeFilas = new Map<string, { fila: FilaCola; ocr: Awaited<ReturnType<typeof extractReceipt>>; sha: string | null }>();

/** Anota lo que leyó el OCR de esta fila (y el sha del archivo, si se tiene). Nunca lanza. */
function anotarLectura(fila: FilaCola, ocr: Awaited<ReturnType<typeof extractReceipt>>, base64?: string | null): void {
    try {
        if (ocr) lecturasDeFilas.set(fila.id, { fila, ocr, sha: base64 ? shaDe(base64) : null });
    } catch { /* sin lectura anotada: el cierre sale como antes */ }
}

/** `pregunta_ocr` con las huellas de siempre MÁS quién pagó, la nota y el titular del destino (R1). */
const huellasConLectura = (e: Parameters<typeof huellasDelComprobante>[0]) => lecturaCompleta(huellasDelComprobante(e), e.ocr);

async function cerrar(
    id: string,
    status: 'done' | 'ignored' | 'failed',
    extra: Record<string, unknown> = {},
) {
    preguntasSilenciadas.delete(id);
    // (R1) La lectura anotada de esta fila, si el cierre no trae la suya. Un `done` ya la deja en el cobro.
    const leida = lecturasDeFilas.get(id);
    lecturasDeFilas.delete(id);
    const lectura = leida && status !== 'done' && !('pregunta_ocr' in extra)
        ? huellasConLectura({
            sha: leida.sha, ocr: leida.ocr, storagePath: leida.fila.storage_path ?? null,
            parentId: typeof extra.matched_parent_id === 'string' ? extra.matched_parent_id : null,
        })
        : null;
    const { error } = await supabase.from('whatsapp_inbound_queue')
        .update({ status, processed_at: new Date().toISOString(), locked_until: null, ...(lectura ? { pregunta_ocr: lectura } : {}), ...extra })
        .eq('id', id);
    // Un cierre que falla deja la fila en 'processing' y se reprocesa cuando
    // vence el lease. Que al menos quede en el log (así pasó con el
    // result_type 'enrollment_form', que el CHECK rechaza).
    if (error) console.error('[wa-queue] no se pudo cerrar la fila', { id, status, err: error.message });
    // Un comprobante con dinero real no se queda en la bandeja: pasa a «Por clasificar» en Cobros (spec 2026-11-18).
    // Nunca rompe el cierre: si algo falla, la fila queda en la bandeja como antes.
    else if (leida && status !== 'done' && typeof extra.error_message === 'string') {
        await pasarAPorClasificar(leida.fila, leida.ocr, extra.error_message).catch((e) =>
            console.warn('[wa-queue] por clasificar: no se pudo registrar', { id, err: e?.message }));
    }
}

/**
 * Si la fila cerrada trae plata (monto leído, comprobante real, destino de la escuela), la registra en
 * `wa_comprobantes_por_clasificar`. Misma decisión que el barrido (`decidirPorClasificar`). Con
 * solo corre en las escuelas de `WA_POR_CLASIFICAR_ESCUELAS` (y no con `WA_POR_CLASIFICAR_OFF=1`).
 */
async function pasarAPorClasificar(
    fila: FilaCola, ocr: Awaited<ReturnType<typeof extractReceipt>>, errorMessage: string,
): Promise<void> {
    if (!ocr || !porClasificarActivoPara(fila.school_id)) return;
    const decision = decidirPorClasificar({ errorMessage, ocr: ocr as LecturaParaClasificar, texto: fila.media_caption ?? null });
    if (!decision) return;
    // El dinero tiene que haber ido a una cuenta de la escuela (y no a una «por fuera de SportMaps»).
    if (!(await destinoEsDeLaEscuela(fila.school_id, ocr))) return;
    if (await destinoFueraDeSportmaps(fila.school_id, ocr)) return;
    const nombre = await nombreDePerfilDe(await conversacionDeLaFila(fila)).catch(() => null);
    const r = await registrarPorClasificar({
        schoolId: fila.school_id, queueId: fila.id, decision, storagePath: fila.storage_path ?? null,
        telefono: fila.wa_phone_number, nombre, motivoBot: errorMessage,
    });
    if (!r.ok && r.codigo !== 'migracion_pendiente') {
        console.warn('[wa-queue] por clasificar: no se registró', { queueId: fila.id, codigo: r.codigo });
    }
}

/**
 * (2026-12-01, Monster 7cfd0618: $118.750 cerrado `ignored` «la escuela tomó la conversación» sin quedar en ningún
 * lado) Una fila que se cerró FUERA del worker (la respuesta de la familia con la escuela en el chat) y trae la lectura
 * del comprobante en `pregunta_ocr.ocr`: pasa a «Por clasificar» con la misma decisión de siempre. Una lectura por id.
 * Nunca lanza.
 */
export async function pasarFilaCerradaAPorClasificar(filaId: string, errorMessage: string): Promise<void> {
    try {
        const { data } = await supabase.from('whatsapp_inbound_queue')
            .select('id, school_id, integration_id, wa_phone_number, storage_path, media_caption, ocr:pregunta_ocr->ocr, guardado:pregunta_ocr->>storagePath')
            .eq('id', filaId).maybeSingle();
        const f = data as any;
        if (!f?.school_id || !f.ocr) return;
        await pasarAPorClasificar(
            {
                id: f.id, school_id: f.school_id, integration_id: f.integration_id, wa_phone_number: f.wa_phone_number,
                storage_path: f.storage_path ?? f.guardado ?? null, media_caption: f.media_caption ?? null,
            } as unknown as FilaCola,
            lecturaComoOcr(f.ocr) as Awaited<ReturnType<typeof extractReceipt>>,
            errorMessage,
        );
    } catch (e: any) {
        console.warn('[wa-queue] fila cerrada: no pasó a «Por clasificar»', { filaId, err: e?.message });
    }
}

/**
 * Una fila `waiting_user` que pasó a «Por clasificar» (`error_message` con `cerrado_escuela:`) ya no espera a la
 * familia: si una respuesta la tomó (`processing`), se devuelve tal cual y NO se aplica nada. Devuelve true si la soltó.
 */
async function soltarSiCerradaPorEscuela(fila: { id: string; error_message?: string | null } | null): Promise<boolean> {
    if (!fila || !esCerradaPorEscuela(fila.error_message)) return false;
    await supabase.from('whatsapp_inbound_queue')
        .update({ status: 'waiting_user', updated_at: new Date().toISOString() })
        .eq('id', fila.id).eq('status', 'processing');
    return true;
}

/**
 * Deja la fila esperando la respuesta del acudiente, CON todo lo necesario
 * para aplicarla despues.
 *
 * Hasta el 2026-09-15 esto solo ponia el estado y nadie volvia a mirar la fila:
 * el bot preguntaba «respondeme con el numero», el padre contestaba, y ese
 * mensaje se iba al LLM —que no sabia que hubo una pregunta—. El comprobante
 * quedaba colgado y el padre creyendo que lo habiamos aplicado.
 */
async function esperarAlUsuario(id: string, pregunta: {
    opciones: PagoPendiente[];
    ocr: Awaited<ReturnType<typeof extractReceipt>>;
    sha: string;
    storagePath: string | null;
    /** null: familia sin cuenta (cobros por ficha) o número sin ficha. */
    parentId: string | null;
    /**
     * 'deportista': se preguntó de qué deportista es (número sin ficha).
     * 'asistente_servicio' (2026-11-08): venta de un servicio, se preguntó el nombre de quien asiste.
     */
    tipo?: 'cobro' | 'deportista' | 'asistente_servicio';
    /** (Venta de un servicio) el ítem y el esperado, para crear el cobro con la respuesta. */
    venta?: Record<string, unknown>;
    /** Opciones de los botones de deportista (2026-10-24): el «1», «2» de la respuesta apunta a ellas. */
    guia?: GuiaGuardada;
    /**
     * (Plan B4, 2026-10-30) La pregunta NO salió porque el contacto ya tiene otra
     * abierta: queda en fila (`pregunta_at` null) y sale cuando se resuelva la
     * anterior (`promoverSiguientePregunta`).
     */
    enFila?: PreguntaEnFila | null;
}) {
    // (Auditoría 2026-12-01, H5) La pregunta NO salió porque la escuela está en el chat (`responder` silenciado): nadie
    // va a contestar. En vez de esperar 24 h a `pregunta_vencida`, la fila se cierra ya y pasa a «Por clasificar».
    if (preguntasSilenciadas.delete(id)) {
        await cerrar(id, 'ignored', {
            result_type: 'escalated',
            error_message: `${MOTIVO_ESCUELA_TOMO_EN_BANDEJA} — no se preguntó (${pregunta.tipo ?? 'cobro'}); aplicarlo a mano`.slice(0, 500),
            ...(pregunta.parentId ? { matched_parent_id: pregunta.parentId } : {}),
        });
        return;
    }
    await supabase.from('whatsapp_inbound_queue')
        .update({
            status: 'waiting_user',
            locked_until: null,
            updated_at: new Date().toISOString(),
            pregunta_opciones: pregunta.opciones,
            pregunta_ocr: {
                ocr: pregunta.ocr,
                sha: pregunta.sha,
                storagePath: pregunta.storagePath,
                parentId: pregunta.parentId,
                // Para que la bandeja la cierre sola si la escuela decide el
                // pago por otro lado (referencia alternativa del comprobante).
                referencias: referenciasDelComprobante(pregunta.ocr),
                ...(pregunta.tipo === 'deportista' || pregunta.tipo === 'asistente_servicio' ? { tipo: pregunta.tipo } : {}),
                ...(pregunta.guia ? { guia: pregunta.guia } : {}),
                ...(pregunta.venta ? { venta: pregunta.venta } : {}),
                ...(pregunta.enFila ? { en_fila: { ...pregunta.enFila, monto: pregunta.enFila.monto ?? pregunta.ocr?.amount ?? null } } : {}),
            },
            pregunta_at: pregunta.enFila ? null : new Date().toISOString(),
        })
        .eq('id', id);
}

/**
 * Fallo TRANSITORIO: vuelve a 'pending' con backoff. Esto es lo que separa «no
 * pude leer» de «no es válido»: acá no hay veredicto, hay otra oportunidad.
 */
async function reintentar(fila: FilaCola, motivo: string, log?: Logger) {
    const intentos = fila.retries + 1;
    const esperaMin = Math.min(2 ** intentos, 60); // 2, 4, 8, 16, 32, tope 60
    log?.warn?.({ queueId: fila.id, intentos, motivo }, '[wa-queue] transitorio, reintenta');
    await supabase.from('whatsapp_inbound_queue')
        .update({
            status: 'pending',
            retries: intentos,
            error_message: motivo,
            locked_until: null,
            next_retry_at: new Date(Date.now() + esperaMin * 60_000).toISOString(),
        })
        .eq('id', fila.id);
}

// ─── El procesamiento de una fila ────────────────────────────────────────────

/**
 * Contexto para estampar un comprobante, sin depender de la fila de la cola.
 *
 * Existe porque el estampado tiene DOS entradas: el worker cuando el monto
 * desempata solo, y la respuesta del acudiente cuando hubo que preguntarle a
 * cuál cobro aplicarlo. Antes solo existía la primera y la pregunta quedaba en
 * 'waiting_user' para siempre — nadie leía la respuesta.
 */
export interface ContextoAplicacion {
    queueId: string;
    schoolId: string;
    /** null: familia sin cuenta, el cobro se encontró por la ficha. */
    parentId: string | null;
    storagePath: string | null;
    /** sha256 de la imagen. Es la llave del dedup: no se recalcula, se pasa. */
    sha: string;
    ocr: Awaited<ReturnType<typeof extractReceipt>>;
    /**
     * `linea` (plan B4): lo que el asistente decidió de este comprobante, para el resumen de la ráfaga.
     * `payload`: se mezcla en el del saliente (el estado del embudo tras agendar la clase de prueba).
     */
    responder: (texto: string, paso: string, botones?: BotonInteractivo[], linea?: LineaDeMotivo,
        payload?: Record<string, unknown>) => Promise<unknown>;
    /** Qué hacer ante un fallo transitorio. El worker reintenta; la respuesta no. */
    alFallar: (motivo: string) => Promise<void>;
    log?: Logger;
}

/** Lo que pasó al aplicar (los llamadores de siempre lo ignoran; B4 lo usa para anular o agendar). */
export type ResultadoAplicacion =
    | { ok: true; action: string; veredicto: Verdict }
    | { ok: false; duplicado: boolean };

/** Reemplaza la respuesta a la familia después de aplicar (B3: «Tu clase quedó el sábado…»). */
export type AlAplicar = (r: { action: string; veredicto: Verdict; pago: PagoPendiente }) =>
    Promise<{ texto: string; botones?: BotonInteractivo[]; paso?: string; payload?: Record<string, unknown> } | null>;

/**
 * Estampa el comprobante en UN pago, con su veredicto, y le cuenta al acudiente.
 *
 * `restantes` son los cobros que quedan vivos después de este. No es cosmético:
 * es la mitad de la regla de la escuela y lo único que evita que el padre crea
 * que quedó al día cuando solo pagó el atrasado.
 */
/** Resultado de estampar un comprobante en un cobro, sin hablar con nadie. */
export type ResultadoEstampado =
    | { ok: true; veredicto: ReturnType<typeof evaluateVerdict>; actualizado: boolean }
    /** 23505: esa referencia de banco ya está en otro pago de la escuela. */
    | { ok: false; duplicado: true; yaAplicado: { id: string; concept: string | null; amount: number; status: string } | null }
    | { ok: false; duplicado: false; error: string };

/** La respuesta cruda del modelo como JSON si lo es; si no, el texto tal cual (la columna es jsonb). Pura. */
function respuestaCruda(raw: string | null | undefined): unknown {
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return raw; }
}

/**
 * Columnas de lectura, veredicto y huella que escribe el servidor al estampar.
 *
 * (2026-11-25, spec seguridad-veredicto-comprobante §3.4) Se agregan
 * `ocr_currency`, `ocr_time`, `ocr_destination_name`, `ocr_raw_response` y
 * `receipt_reference_norm`, que antes solo escribía el navegador: con el guard
 * de la base, lo que mande la familia se ignora y, sin esto, quedarían en NULL
 * en las subidas de la app. También sirven al bot (`receipt_reference_norm`
 * alimenta el dedup de `buildVerdictContext`). Pura.
 */
export function columnasDeLectura(
    ocr: Awaited<ReturnType<typeof extractReceipt>>,
    veredicto: ReturnType<typeof evaluateVerdict>,
    sha: string,
): Record<string, unknown> {
    // (Base v7, punto 4) Archivo nuevo → huella, referencia y su normalizada DEL ARCHIVO NUEVO, o NULL. Nunca
    // `undefined`: PostgREST omite esas llaves y dejaba la lectura del comprobante ANTERIOR en el cobro.
    return {
        receipt_image_sha256: sha || null,
        receipt_image_sha256_source: sha ? 'server_verified' : null,
        ocr_amount: ocr.amount ?? null, ocr_currency: ocr.currency ?? null,
        ocr_date: ocr.date ?? null, ocr_time: ocr.time ?? null, ocr_bank: ocr.bank ?? null,
        ocr_reference: ocr.reference ?? null, ocr_destination: ocr.destination ?? null,
        ocr_destination_name: ocr.destinationName ?? null,
        ocr_provider: ocr.provider ?? null,
        // Quién hizo la transferencia (reporte «Torneos: quién pagó qué», 2026-10-24).
        ocr_origin_name: ocr.originName ?? null,
        ocr_raw_response: respuestaCruda(ocr.rawResponse),
        receipt_reference_norm: normalizeReference(ocr.reference),
        receipt_verdict: veredicto.verdict,
        receipt_verdict_reasons: veredicto.reasons,
        receipt_verdict_at: new Date().toISOString(),
    };
}

/**
 * Deja el comprobante en el cobro: archivo, lectura, veredicto y
 * `awaiting_approval`. NADA más — ni aprueba, ni responde, ni cierra la fila.
 *
 * Se separó de `aplicarComprobante` el 2026-10-05 para la recuperación en lote
 * (scripts/wa-recuperar-comprobantes.ts y el importador de chats exportados):
 * esos caminos tienen que dejar el comprobante EXACTAMENTE como lo deja el
 * worker —mismas columnas, mismo veredicto, misma defensa antiduplicado— pero
 * sin `evaluatePaymentReceipt` (que con auto-aprobación prendida aprobaría
 * solo) y sin escribirle al acudiente. Un solo estampado para los tres caminos
 * evita que diverjan en qué columnas llenan.
 */
/**
 * (N5, auditoría 7) Método y canal del cobro: cuáles están VACÍOS (NULL) y se pueden llenar con 'transfer' al estampar.
 * Un valor que ya está (efectivo, saldo a favor, pasarela, 'manual' por defecto de la tabla…) NUNCA se cambia. Ante la
 * duda (no se pudo leer), ninguno. Nunca lanza.
 */
export async function mediosVacios(paymentId: string): Promise<{ metodo: boolean; canal: boolean }> {
    try {
        const { data, error } = await supabase.from('payments')
            .select('payment_method, payment_channel').eq('id', paymentId).maybeSingle();
        if (error || !data || Array.isArray(data)) return { metodo: false, canal: false };
        return { metodo: (data as any).payment_method == null, canal: (data as any).payment_channel == null };
    } catch {
        return { metodo: false, canal: false };
    }
}

export async function estamparComprobante(
    ctx: Pick<ContextoAplicacion, 'schoolId' | 'storagePath' | 'sha' | 'ocr' | 'log' | 'queueId'>,
    pago: PagoPendiente,
    /**
     * Lo que el comprobante DEBE decir, si no es el valor del cobro: el monto
     * con el recargo del enlace de pago, o la suma de los cobros que cubre
     * (2026-10-13). Sin esto el veredicto marcaría MONTO_DIFIERE a un pago
     * completo.
     */
    esperado?: number,
    /**
     * Estados desde los que se estampa. Por defecto pending/overdue (el bot);
     * el enlace público /p/:token también acepta 'partial' (abono: el
     * comprobante es del saldo, que llega en `esperado`).
     *
     * `archivo` (sellado de la app, 2026-11-25): escritura optimista, solo si el
     * cobro SIGUE con ese `receipt_url`. Si la familia cambió el archivo entre la
     * lectura y la escritura, no se escribe nada (`actualizado: false`).
     *
     * `categoria`: la del cobro real (`payment_category` y `concept`) para las
     * llaves restringidas. Sin ella, `buildVerdictContext` la lee del pago.
     */
    opciones: {
        estados?: string[];
        /**
         * (D-A8, auditoría 6) `null`: escritura optimista igual, pero «sin archivo»: solo si el cobro SIGUE sin
         * comprobante (`receipt_url IS NULL`), también con `estados` propios. Así un comprobante que la familia sube por
         * la app en ese instante no se pisa sin historial.
         */
        archivo?: string | null;
        categoria?: { paymentCategory: string | null; concept: string | null };
    } = {},
): Promise<ResultadoEstampado> {
    /**
     * El veredicto se calcula ACÁ y se persiste. No es opcional.
     *
     * `evaluatePaymentReceipt` no lo computa cuando la escuela tiene el
     * auto-approve apagado: su comentario lo dice — «se decide con el veredicto
     * ya persistido, que lo computó el BFF en /extract-receipt». En la app ese
     * endpoint lo calcula al subir; el worker no pasa por ahí.
     *
     * Sin este bloque el comprobante quedaba en `awaiting_approval` con
     * `receipt_verdict` en null y la escuela lo revisaba a ciegas — exactamente
     * los 45 pagos sin veredicto que encontramos el 2026-09-11, reproducidos
     * por este código. Y `REFERENCIA_DUPLICADA` nunca se disparaba, que es la
     * defensa contra que el mismo comprobante se aplique dos veces.
     *
     * Se reconstruye el contexto porque el de §6 se armó sin referencia ni hash
     * —no se conocían todavía—, y son justo los que alimentan el dedup.
     */
    const ctxPago = await buildVerdictContext(ctx.schoolId, {
        referenceNorm: normalizeReference(ctx.ocr.reference),
        reference: ctx.ocr.reference ?? null,
        imageSha256: ctx.sha,
        expectedAmount: esperado ?? pago.amount,
        paymentId: pago.id,
        ...(opciones.categoria ?? {}),
    });
    const veredicto = evaluateVerdict(ctx.ocr, ctxPago);
    ctx.log?.info?.(
        { queueId: ctx.queueId, paymentId: pago.id, veredicto: veredicto.verdict, motivos: veredicto.reasons.map((r) => r.code) },
        '[wa-queue] veredicto',
    );

    // (N5, auditoría 7) Un comprobante que llega por WhatsApp es una TRANSFERENCIA, pero método y canal solo se llenan
    // con 'transfer' donde están VACÍOS (NULL); un valor que ya tienen —el efectivo de un abono anterior, saldo a favor,
    // la pasarela, el 'manual' por defecto— NUNCA se cambia (el libro y `auto_approve_payment` leen el canal de la
    // FILA, base 20261127130504: cambiarlo movía un abono de caja al libro de transferencias). La escritura exige que
    // sigan vacíos (`.is(…, null)`): si alguien los llenó entre la lectura y el update, no se estampa (actualizado:
    // false → bandeja) en vez de pisarlo. Nunca 'pse'/'card' (eso lo escribe solo la pasarela real).
    const vacios = await mediosVacios(pago.id);
    let estampar = supabase.from('payments').update({
        receipt_url: ctx.storagePath,
        receipt_storage_bucket: BUCKET,
        ...columnasDeLectura(ctx.ocr, veredicto, ctx.sha),
        ...(vacios.metodo ? { payment_method: 'transfer' } : {}),
        ...(vacios.canal ? { payment_channel: 'transfer' } : {}),
        status: 'awaiting_approval',
    }).eq('id', pago.id).in('status', opciones.estados ?? ['pending', 'overdue']);
    if (vacios.metodo) estampar = estampar.is('payment_method', null);
    if (vacios.canal) estampar = estampar.is('payment_channel', null);
    if (opciones.archivo) estampar = estampar.eq('receipt_url', opciones.archivo);
    // (2026-11-27, auditoría de 391 comprobantes) Un cobro guarda UN archivo: el segundo comprobante pisaba al
    // primero (receipt_url y ocr_amount; Inés Mariana: 5 comprobantes al mismo cobro). En el camino del bot
    // (pending/overdue) nunca se estampa sobre un cobro que ya tiene comprobante: `actualizado: false` y la fila
    // va a la bandeja. Los caminos con `estados` propios (saldo de un abono, enlace público) siguen como estaban,
    // salvo que pidan `archivo: null` (D-A8: Por clasificar sin archivo previo).
    else if (opciones.archivo === null || !opciones.estados) estampar = estampar.is('receipt_url', null);
    const { data: estampados, error: stampErr } = await estampar.select('id');

    if (stampErr) {
        // 23505 sobre `uq_payments_school_ocr_reference` NO es un fallo: es la
        // base diciendo que esa referencia de banco ya se usó en esta escuela.
        // Es la última defensa contra aplicar el mismo comprobante dos veces, y
        // hay que leerla como tal.
        //
        // Tratarla como transitorio —que es lo que hacía— dejaba al acudiente sin
        // ninguna respuesta y ponía la fila a reintentar cinco veces contra una
        // restricción que nunca va a ceder, pagando OCR en cada vuelta.
        if (stampErr.code === '23505') {
            let { data: yaAplicado } = await supabase
                .from('payments')
                .select('id, concept, amount, status')
                .eq('school_id', ctx.schoolId)
                .eq('ocr_reference', ctx.ocr.reference)
                .maybeSingle();
            // La otra única, `uq_payments_school_receipt_hash` (misma imagen): también es «ya recibido».
            if (!yaAplicado && ctx.sha) {
                ({ data: yaAplicado } = await supabase
                    .from('payments')
                    .select('id, concept, amount, status')
                    .eq('school_id', ctx.schoolId)
                    .eq('receipt_image_sha256', ctx.sha)
                    .not('status', 'in', '(rejected,cancelled,failed)')
                    .limit(1).maybeSingle());
            }
            return {
                ok: false,
                duplicado: true,
                yaAplicado: yaAplicado
                    ? { id: yaAplicado.id as string, concept: (yaAplicado.concept as string) ?? null,
                        amount: Number(yaAplicado.amount), status: yaAplicado.status as string }
                    : null,
            };
        }
        return { ok: false, duplicado: false, error: `no se pudo estampar el pago: ${stampErr.message}` };
    }
    // `actualizado` = false si el cobro dejó de estar pendiente entre la
    // búsqueda y el estampado (la escuela lo registró en el medio). El worker
    // no lo mira —conserva su comportamiento—; la recuperación sí, para no
    // reportar «en revisión» un comprobante que no quedó en ningún cobro.
    return { ok: true, veredicto, actualizado: Array.isArray(estampados) ? estampados.length > 0 : true };
}

export async function aplicarComprobante(
    ctx: ContextoAplicacion,
    pago: PagoPendiente,
    restantes: PagoPendiente[],
    /**
     * (2026-10-13) `esperado`: ver `estamparComprobante`. `cubre`: otros cobros
     * que paga el MISMO comprobante (suma exacta); quedan en revisión con el
     * mismo archivo ANTES de evaluar, para que la base no tome la suma como
     * saldo a favor. `nota`: una línea más para la familia (excedente).
     */
    extra: {
        esperado?: number; cubre?: PagoPendiente[]; nota?: string;
        /**
         * (2026-10-24) Abono: el comprobante es MENOR a la cuota. Queda en revisión y
         * NO pasa por `evaluatePaymentReceipt` (que con la auto-aprobación de la
         * escuela prendida podría aprobarlo): un abono lo aprueba una persona.
         * `motivo` queda en `error_message` de la fila (la propuesta armada).
         */
        soloRevision?: boolean; motivo?: string;
        /**
         * (Plan B4, 2026-10-30) `linea`: va con la respuesta al resumen de la
         * ráfaga. `para`: cómo se nombra el cobro en el cierre (el nombre del
         * servicio creado). `alAplicar`: reemplaza la respuesta (la agenda de la
         * clase de prueba).
         */
        linea?: LineaDeMotivo; para?: string; alAplicar?: AlAplicar;
        /**
         * (2026-11-08) Estados desde los que se estampa (por defecto pending/overdue).
         * El saldo de una venta va al MISMO cobro abonado: ['partial'].
         */
        estados?: string[];
    } = {},
): Promise<ResultadoAplicacion> {
    const estampado = await estamparComprobante(ctx, pago, extra.esperado, extra.estados ? { estados: extra.estados } : {});

    // (H9, 2026-11-27) La escritura no tocó ninguna fila: el cobro dejó de estar pendiente (la escuela lo registró,
    // la familia lo subió por la app, ya tenía comprobante) entre la búsqueda y el estampado. Nada de «recibido en
    // tal cobro»: la fila queda en la bandeja con el motivo y las huellas, y a la familia solo «recibido».
    if (estampado.ok && !estampado.actualizado) {
        await ctx.responder(
            `Recibí tu comprobante${ctx.ocr?.amount ? ` de *${pesos(Number(ctx.ocr.amount))}*` : ''} 📄 ` +
            'Se lo paso a la escuela para que lo revise y te confirme por aquí.',
            'comprobante_a_la_escuela',
        );
        await cerrar(ctx.queueId, 'ignored', {
            result_type: 'escalated',
            matched_parent_id: ctx.parentId,
            matched_child_id: pago.child_id,
            error_message: (`cobro_cambio: ${describirPago(pago)} ya no estaba pendiente o ya tenía un comprobante cuando se iba a estampar; `
                + 'el comprobante NO quedó en ningún cobro: aplíquenlo a mano').slice(0, 500),
            pregunta_ocr: huellasConLectura({ sha: ctx.sha, ocr: ctx.ocr, storagePath: ctx.storagePath, parentId: ctx.parentId }),
        });
        ctx.log?.warn?.({ queueId: ctx.queueId, paymentId: pago.id }, '[wa-queue] el estampado no tocó el cobro: a la bandeja');
        return { ok: false, duplicado: false };
    }

    if (!estampado.ok) {
        // 23505 sobre `uq_payments_school_ocr_reference` NO es un fallo: ver
        // el comentario en `estamparComprobante`.
        if (estampado.duplicado) {
            const yaAplicado = estampado.yaAplicado;
            const donde = yaAplicado
                ? ` Ya está aplicado a *${yaAplicado.concept}* por ${cop(Number(yaAplicado.amount))}.`
                : '';
            await ctx.responder(
                `Ese comprobante ya lo había recibido, así que no se registra de nuevo.${donde}\n\n` +
                'Si hiciste otra transferencia, mándame el comprobante de esa — el número de ' +
                'aprobación tiene que ser distinto.',
                'comprobante_repetido',
            );
            await cerrar(ctx.queueId, 'ignored', {
                result_type: 'none',
                // El pago que YA tiene esa referencia: la Bandeja cierra la fila
                // sola con él. `result_type` sigue 'none': el aviso de desenlace
                // (whatsapp-payment-outcome) no la toma.
                ...(yaAplicado?.id ? { result_ref_id: yaAplicado.id } : {}),
                error_message: `referencia ya usada: ${ctx.ocr.reference}`,
            });
            ctx.log?.info?.({ queueId: ctx.queueId, referencia: ctx.ocr.reference }, '[wa-queue] comprobante repetido');
            return { ok: false, duplicado: true };
        }
        await ctx.alFallar(estampado.error);
        return { ok: false, duplicado: false };
    }

    let cubre = extra.cubre ?? [];
    /** (D8, auditoría 5) El reparto falló: el principal quedó con el comprobante entero y los otros, sin él. */
    let repartoFallido = false;
    if (cubre.length) {
        const r = await cubrirCobrosConComprobante(ctx.schoolId, pago.id, cubre.map((c) => c.id));
        // Si falla, el principal queda con el comprobante entero (en revisión): la escuela lo reparte. No se pierde
        // plata; queda en el log y en la fila. A la familia se le nombra SOLO lo que de verdad quedó con el comprobante.
        if (!r.ok) {
            ctx.log?.warn?.({ queueId: ctx.queueId, paymentId: pago.id, err: r.error }, '[wa-queue] no se pudieron cubrir los otros cobros');
            repartoFallido = true;
            cubre = [];
            const otros = (extra.cubre ?? []).map((c) => describirPago(c)).join(' + ');
            extra = {
                ...extra,
                motivo: `reparto_fallido: el comprobante cubría también ${otros}, pero no se pudo repartir (quedó entero en ${describirPago(pago)}): `
                    + `repártanlo a mano. ${extra.motivo ?? ''}`.trim(),
            };
        }
    }

    const evaluado: { action: string; reason?: string | null; estadoFinal?: string | null } = extra.soloRevision || repartoFallido
        ? { action: 'manual_review' }
        : await evaluatePaymentReceipt(pago.id, ctx.log);
    // (2026-11-27) Aprobado pero el cobro quedó `partial` (abono): para la familia y para lo que sigue (agenda de la
    // clase de prueba, venta) NO es un pago aprobado. Se dice «abono» y no se activa nada.
    const resultado: { action: string; reason?: string | null } = evaluado.action === 'approved' && evaluado.estadoFinal === 'partial'
        ? { ...evaluado, action: 'approved_partial' }
        : evaluado;

    // 8. Contarle al acudiente qué pasó, nombrando el pago para que pueda corregir.
    let respuesta: string;
    const destino = cubre.length
        ? [pago, ...cubre].map((c) => `*${describirPago(c)}*`).join(' y ')
        : `*${describirPago(pago)}*`;
    if (resultado.action === 'approved_partial') {
        respuesta = TEXTOS_AUTO_APROBACION.abono(ctx.ocr?.amount ? ` de *${pesos(Number(ctx.ocr.amount))}*` : '', destino);
    } else if (resultado.action === 'approved') {
        // (H13, 2026-11-27) Lo aprobó la regla de auto-aprobación de la escuela: se puede decir que quedó
        // registrado, pero sin «Queda al día» (se calculaba con los pendientes de UN perfil del teléfono).
        respuesta = TEXTOS_AUTO_APROBACION.cobro(ctx.ocr?.amount ? ` de *${pesos(Number(ctx.ocr.amount))}*` : '', destino);
    } else if (resultado.action === 'rejected') {
        respuesta =
            `Revisé tu comprobante para ${destino} y no lo pude validar.\n\n` +
            `${resultado.reason ?? ''}\n\nSi crees que hay un error, mándame el comprobante correcto por acá.`;
    } else {
        // Cierre de UNA línea (spec 3.3): «Listo: comprobante de $150.000 de Sofía
        // para octubre. La escuela lo confirma.» El cobro se nombra por su mes
        // (mensualidad) o por su tipo (inscripción, seguro, torneo…).
        respuesta = cubre.length
            ? `Recibí tu comprobante 📄 Lo dejé en revisión con ${destino}.\n\nLa escuela lo revisa y te confirma por aquí.`
            : textoCierreEnRevision({
                monto: ctx.ocr?.amount ?? null,
                atleta: pago.atleta,
                para: extra.para ?? paraDelCobro(pago),
                abono: extra.soloRevision === true,
            });
    }
    if (extra.nota && resultado.action !== 'rejected') respuesta += `\n\n${extra.nota}`;

    // (Plan B4) Otra respuesta para la familia: la agenda de la clase de prueba.
    let paso = 'resultado_comprobante';
    let botones: BotonInteractivo[] | undefined;
    let payloadExtra: Record<string, unknown> | undefined;
    if (extra.alAplicar) {
        try {
            const otra = await extra.alAplicar({ action: resultado.action, veredicto: estampado.veredicto.verdict, pago });
            if (otra?.texto) {
                respuesta = otra.texto;
                paso = otra.paso ?? paso;
                botones = otra.botones?.length ? otra.botones : undefined;
                payloadExtra = otra.payload;
            }
        } catch (e: any) {
            ctx.log?.warn?.({ queueId: ctx.queueId, err: e?.message }, '[wa-queue] alAplicar falló: sale la respuesta de siempre');
        }
    }

    // Lo que SIGUE debiendo. Sin esto, el acudiente que paga «lo pendiente»
    // se va convencido de que quedó al día y la escuela se entera cuando le
    // vence el mes corriente. La regla la fijó la escuela el 2026-09-15: se
    // aplica al más antiguo y el del mes en curso queda vivo — y se dice.
    if (restantes.length) {
        respuesta += `\n\nTe queda${restantes.length > 1 ? 'n' : ''} pendiente${restantes.length > 1 ? 's' : ''}:\n`
            + restantes.map((r) => `• ${describirPago(r)}`).join('\n');
    }

    // (2026-12-04) Factura electrónica: si la escuela factura y el pagador no ha
    // confirmado sus datos, se le ofrece al recibir el comprobante (spec
    // factura-electronica-precarga-y-confirmacion §3.2). Solo si nadie más puso
    // botones y el texto cabe en un mensaje interactivo (1024 de Meta).
    if (!botones && resultado.action !== 'rejected') {
        try {
            const { data: pf } = await supabase.from('payments')
                .select('school_id, parent_id, user_id, child_id, unregistered_athlete_id')
                .eq('id', pago.id).maybeSingle();
            const dueno = pf?.school_id ? await duenoFacturaDelCobro(pf as any) : null;
            const oferta = dueno ? await ofertaTrasPago({ schoolId: (pf as any).school_id, dueno }) : null;
            if (oferta && respuesta.length + oferta.texto.length < 1000) {
                respuesta += `\n\n${oferta.texto}`;
                botones = oferta.botones;
            }
        } catch (e: any) {
            ctx.log?.warn?.({ queueId: ctx.queueId, err: e?.message }, '[wa-queue] oferta de factura falló: sale la respuesta de siempre');
        }
    }

    const salida = await ctx.responder(respuesta, paso, botones, extra.linea, payloadExtra) as { ok?: boolean; error?: string } | undefined;
    // En revisión y Meta rechazó el texto por ventana cerrada (cola atrasada
    // más de 24 h): `comprobante_en_revision` si está aprobada; si no, como antes.
    if (resultado.action !== 'approved' && resultado.action !== 'approved_partial' && resultado.action !== 'rejected'
        && salida?.ok === false && esErrorDeVentana(salida.error)) {
        await avisarRevisionTrasVentana(ctx, pago).catch(() => undefined);
    }

    // (R9, auditoría 1–16 nov 2026) El comprobante quedó en el cobro, pero por OTRO valor: $197.000 leídos contra una
    // mensualidad de $180.000 que sigue vencida; $708.000 sobre $180.000; $110.000 sobre $150.000. La fila figuraba
    // `done` (resuelta) y la bandeja solo lista failed/ignored/waiting_user: nadie lo veía. Ahora queda `ignored`
    // con `result_type = payment_receipt` y el cobro enlazado (el aviso de desenlace y el autocierre por decisión la
    // siguen tomando igual), para que la bandeja la muestre en ACCIÓN con los dos valores hasta que la escuela
    // decida el pago. El cobro NO cambia de estado. No aplica a un cobro que el asistente acaba de crear por ese
    // monto (abono de un servicio), ni a un comprobante rechazado.
    // (D8) Reparto fallido: el cobro tiene un comprobante por MÁS de su valor y la escuela lo tiene que ver (acción).
    const valorEsperado = repartoFallido ? Number(pago.amount) : (extra.esperado ?? Number(pago.amount));
    const montoDistinto = resultado.action !== 'rejected' && extra.linea?.nuevo !== true
        && difiereDelCobro(ctx.ocr?.amount ?? null, valorEsperado);
    await cerrar(ctx.queueId, montoDistinto ? 'ignored' : 'done', {
        result_type: 'payment_receipt',
        result_ref_id: pago.id,
        matched_parent_id: ctx.parentId,
        matched_child_id: pago.child_id,
        error_message: montoDistinto
            // El código y los dos valores primero; detrás, el motivo que ya traía (la propuesta del abono).
            ? motivoConPropuesta(motivoMontoDistintoAplicado({
                montoLeido: ctx.ocr.amount as number, valorCobro: valorEsperado,
                descripcion: cubre.length ? [pago, ...cubre].map((c) => describirPago(c)).join(' + ') : describirPago(pago),
            }), extra.motivo ?? null)
            : (extra.motivo ? extra.motivo.slice(0, 500) : null),
        ...(montoDistinto ? { pregunta_ocr: huellasConLectura({ sha: ctx.sha, ocr: ctx.ocr, storagePath: ctx.storagePath, parentId: ctx.parentId }) } : {}),
    });
    ctx.log?.info?.({ queueId: ctx.queueId, paymentId: pago.id, accion: resultado.action }, '[wa-queue] aplicado');
    return { ok: true, action: resultado.action, veredicto: estampado.veredicto.verdict };
}

/** A qué se refiere un cobro en el cierre de una línea: el mes (mensualidad) o su tipo (inscripción, seguro, torneo…). */
function paraDelCobro(p: PagoPendiente): string {
    const cat = categoriaDelCobro({ payment_category: p.categoria ?? null, concept: p.concept, due_date: p.due_date });
    if (cat === 'mensualidad') return mesDeCobroEnTexto({ due_date: p.due_date, concept: p.concept }) ?? 'la mensualidad';
    return etiquetaDelCobro({ payment_category: cat, concept: p.concept }).toLowerCase();
}

// ─── Pago esperado y preguntas guiadas (spec whatsapp-conversacion-v2-dynasty §3.3, §3.5, §3.6) ──

/**
 * El pago esperado de la familia contra el monto del comprobante, para el motivo
 * de la bandeja y para decidir el abono. `pagoAbono` es el ÚNICO cobro de
 * mensualidad del deportista al que se le puede abonar. Solo lectura; nunca lanza.
 */
async function pagoEsperadoDeLaFila(
    schoolId: string, parentId: string | null, llaves: LlavesDeFicha | undefined,
    monto: number | null, pendientes: PagoPendiente[],
): Promise<{ propuesta: PropuestaDePago; texto: string; pagoAbono: PagoPendiente | null } | null> {
    try {
        const r = await calcularCandidatosDePago({
            schoolId, monto,
            llaves: { parentId, childIds: llaves?.childIds, unregisteredIds: llaves?.unregisteredIds },
        });
        if (!r.deportistas.length) return null;
        let pagoAbono: PagoPendiente | null = null;
        if (r.propuesta.accion === 'abono_en_revision' && r.propuesta.candidato && monto !== null) {
            const dep = r.deportistas.find((d) => d.id === r.propuesta.candidato!.deportistaIds[0]);
            const delDeportista = pendientes.filter((p) => (p.child_id === dep?.id || (!!dep?.nombre && p.atleta === dep.nombre))
                && categoriaDelCobro({ payment_category: p.categoria ?? null, concept: p.concept }) === 'mensualidad'
                && p.amount > monto);
            pagoAbono = delDeportista.length === 1 ? delDeportista[0] : null;
        }
        return { propuesta: r.propuesta, texto: textoPropuesta(r.propuesta), pagoAbono };
    } catch {
        return null;
    }
}

/** El motivo de «otro concepto» con quién pagó, el deportista y —si es torneo— el cruce con el catálogo. */
async function motivoDeOtroConcepto(a: {
    senal: SenalOtroConcepto; fila: FilaCola; parentId: string | null; llaves?: LlavesDeFicha;
    ocr: Awaited<ReturnType<typeof extractReceipt>>;
}): Promise<string> {
    const base = motivoOtroConcepto(a.senal);
    try {
        const monto = a.ocr.amount ?? null;
        const ds = await deportistasParaPreguntar(a.fila.school_id, {
            parentId: a.parentId, childIds: a.llaves?.childIds, unregisteredIds: a.llaves?.unregisteredIds,
        });
        const nombres = ds.map((d) => d.nombre).filter(Boolean) as string[];
        const deportista = nombres.length === 1 ? nombres[0] : nombres.length > 1 ? `${nombres.join(' / ')} (¿cuál?)` : null;
        if (a.senal.concepto === 'torneo') {
            const items = await cargarItemsDeTorneo(a.fila.school_id);
            const cruce = cruzarTorneo({ textos: [a.fila.media_caption, a.ocr.description, a.senal.evidencia], monto, items });
            return motivoTorneo({ quienPago: a.ocr.originName, deportista, monto, cruce, evidencia: a.senal.evidencia });
        }
        return motivoConPropuesta(base,
            `Propuesta → pagó: ${a.ocr.originName ?? 'no se leyó'} · deportista: ${deportista ?? 'sin identificar'}`
            + `${monto ? ` · ${cop(monto)}` : ''} · registrar a mano como ${a.senal.concepto.replace('_', ' ')}`);
    } catch {
        return base;
    }
}

// ─── Reglas de la auditoría 1–16 nov 2026 (ver wa-cola-reglas) ───────────────

/** Lo que estas reglas necesitan de una fila ya leída. */
interface ArgsDeRegla {
    fila: FilaCola; responder: Responder; ocr: Awaited<ReturnType<typeof extractReceipt>>;
    sha: string; storagePath: string | null; parentId: string | null; log?: Logger;
}

/**
 * (R6) Pago de torneo o de un club: no se pregunta «¿de qué deportista?». A la bandeja como ACCIÓN con el monto y
 * lo que dijo, y a quien pagó, que llegó (clubes externos pagando $900.000: ~20 filas, > $2,2 M).
 */
async function torneoOClubALaEscuela(a: ArgsDeRegla & { dijo: string }): Promise<void> {
    const monto = montoDelOcr(a.ocr);
    const m = motivoTorneoOClub({ monto, dijo: a.dijo, quienPago: a.ocr.originName ?? null, fecha: a.ocr.date ?? null });
    await a.responder(textoTorneoOClubRecibido(monto), 'torneo_o_club');
    await cerrar(a.fila.id, 'ignored', {
        result_type: 'escalated', matched_parent_id: a.parentId,
        error_message: motivoConPropuesta(m.base, m.propuesta),
        pregunta_ocr: huellasConLectura({ sha: a.sha, ocr: a.ocr, storagePath: a.storagePath, parentId: a.parentId }),
    });
    a.log?.info?.({ queueId: a.fila.id }, '[wa-queue] pago de torneo o de club: a la bandeja como acción');
}

/**
 * (R5) El número no está en la ficha de ese deportista, pero el pie o los textos lo nombran (nombre + apellido,
 * coincidencia única). NUNCA se aplica solo —es dinero atribuido por nombre desde un número que no es el de su
 * ficha—: a la bandeja como ACCIÓN con la propuesta exacta («parece el pago de noviembre de X: $150.000; el número
 * no está en su ficha — aplicar y ligar el número») y a quien escribe, que llegó y que la escuela lo valida. No se
 * le dice ningún dato del deportista. Una lectura (los cobros abiertos de ESE deportista).
 */
async function comprobanteDeNumeroFueraDeLaFicha(a: ArgsDeRegla & { ficha: FichaPorNombre; escrito: string }): Promise<void> {
    const monto = montoDelOcr(a.ocr);
    const llaves: LlavesDeFicha = a.ficha.tipo === 'child'
        ? { childIds: [a.ficha.id], unregisteredIds: [] } : { childIds: [], unregisteredIds: [a.ficha.id] };
    const pendientes = await pendientesPorLlaves(a.fila.school_id, llaves);
    const delMonto = monto === null ? [] : pendientes.filter((p) => mismoMonto(Number(p.amount), monto));
    const p = propuestaNumeroFueraDeFicha({
        deportista: a.ficha.nombre, monto, cobro: delMonto.length === 1 ? delMonto[0] : null,
        abiertos: pendientes.length ? pendientes.slice(0, 4).map((x) => describirPago(x)).join(' / ') : 'sin cobros abiertos',
    });
    const escrito = a.escrito.replace(/\s+/g, ' ').replace(/\|/g, '/').trim().slice(0, 100);
    await a.responder(TEXTO_SIN_VERIFICAR_A_LA_ESCUELA, 'sin_verificar_a_la_escuela');
    await cerrar(a.fila.id, 'ignored', {
        result_type: 'escalated', matched_parent_id: a.parentId,
        ...(a.ficha.tipo === 'child' ? { matched_child_id: a.ficha.id } : {}),
        error_message: motivoConPropuesta(
            `sin_familia: ${CODIGO_NUMERO_FUERA_DE_FICHA} — ${p.detalle}${escrito ? ` · escribió «${escrito}»` : ''}`,
            `Propuesta → pagó: ${a.ocr.originName ?? 'no se leyó'}${a.ocr.date ? ` · ${a.ocr.date}` : ''} · ${p.propuesta}`),
        pregunta_ocr: huellasConLectura({ sha: a.sha, ocr: a.ocr, storagePath: a.storagePath, parentId: a.parentId }),
    });
    a.log?.info?.({ queueId: a.fila.id, conCobro: delMonto.length === 1 }, '[wa-queue] número fuera de la ficha: a la bandeja con la propuesta exacta');
}

const palabrasDeNombre = (n: string | null | undefined) => normalizarFrase(n).split(' ').filter((w) => w.length >= 3);

/**
 * (R4) La familia no tiene cobros abiertos por sus fichas, pero el pie o la nota nombran (nombre + apellido,
 * coincidencia única) a OTRO deportista activo de la escuela: la hermana que quedó en otra ficha («Mensualidad
 * Isabella Rodríguez Amórtegui» desde el número de la ficha de Juliana). Si comparte los dos apellidos con un
 * deportista de este contacto y tiene UN cobro abierto por ese monto (±$1), el comprobante se le aplica (queda
 * «Por validar», como todos). En cualquier otro caso no se aplica: a la bandeja con la propuesta (R5). true = la
 * fila quedó atendida. Sin nombre escrito no lee nada.
 */
async function deportistaNombradoFueraDeLaFicha(
    a: { fila: FilaCola; parentId: string | null; ocr: Awaited<ReturnType<typeof extractReceipt>>; sha: string; storagePath: string | null;
        responder: Responder; alFallar?: (motivo: string) => Promise<void>; log?: Logger },
    propios: { id: string; nombre: string | null }[], textos: (string | null | undefined)[],
): Promise<boolean> {
    const escrito = textos.filter((t) => t && String(t).trim()).join(' · ');
    // Hace falta al menos nombre + apellido escritos (dos palabras de 3+ letras): si no, ni se lee el padrón.
    if (palabrasDeNombre(escrito).length < 2 || !a.storagePath) return false;
    // Si lo escrito trae el nombre de pila de un deportista de ESTE contacto, es de él: no se busca a nadie más.
    const enTexto = ` ${normalizarFrase(escrito)} `;
    if (propios.some((d) => { const pila = palabrasDeNombre(d.nombre)[0]; return !!pila && enTexto.includes(` ${pila} `); })) return false;
    const idsPropios = new Set(propios.map((d) => d.id));
    const ficha = fichaPorNombreYApellido(textos, (await fichasDeLaEscuela(a.fila.school_id)).filter((f) => !idsPropios.has(f.id)));
    if (!ficha) return false;
    const monto = montoDelOcr(a.ocr);
    const deLaFicha = new Set(palabrasDeNombre(ficha.nombre));
    const esHermano = propios.some((d) => palabrasDeNombre(d.nombre).filter((w) => deLaFicha.has(w)).length >= 2);
    if (esHermano && monto !== null && a.alFallar) {
        const llaves: LlavesDeFicha = ficha.tipo === 'child' ? { childIds: [ficha.id], unregisteredIds: [] } : { childIds: [], unregisteredIds: [ficha.id] };
        const delMonto = (await pendientesPorLlaves(a.fila.school_id, llaves)).filter((p) => mismoMonto(Number(p.amount), monto));
        if (delMonto.length === 1) {
            a.log?.info?.({ queueId: a.fila.id, paymentId: delMonto[0].id }, '[wa-queue] el pie nombra a la hermana de otra ficha: se aplica a su cobro');
            await aplicarComprobante({
                queueId: a.fila.id, schoolId: a.fila.school_id, parentId: a.parentId, storagePath: a.storagePath, sha: a.sha, ocr: a.ocr,
                responder: a.responder, alFallar: a.alFallar, log: a.log,
            }, { ...delMonto[0], atleta: delMonto[0].atleta ?? ficha.nombre }, [], {
                motivo: `hermano_por_nombre: el pie nombra a ${ficha.nombre} (otra ficha de la misma familia) y el monto es el de su cobro`,
            });
            return true;
        }
    }
    await comprobanteDeNumeroFueraDeLaFicha({
        fila: a.fila, responder: a.responder, ocr: a.ocr, sha: a.sha, storagePath: a.storagePath, parentId: a.parentId, log: a.log,
        ficha, escrito: a.fila.media_caption ?? a.ocr.description ?? '',
    });
    return true;
}

/**
 * Pregunta con botones lo que falta cuando la familia no tiene cobros pendientes:
 * UN deportista → el mes (últimos 3 + «Otro mes»); 2-3 → de cuál. Devuelve true si
 * la pregunta salió y la fila quedó esperando; false si no se pudo (conversación
 * tomada, sin deportistas, más de 3…): quien llama sigue como antes.
 */
async function preguntarMesOQuien(a: {
    fila: FilaCola; parentId: string | null; llaves?: LlavesDeFicha;
    ocr: Awaited<ReturnType<typeof extractReceipt>>; sha: string; storagePath: string | null;
    responder: Responder;
    /** (R4) El pie, la nota del comprobante y los textos de la ráfaga: de ahí salen el hijo y el mes que nombró. */
    textos?: (string | null | undefined)[];
    /** (Auditoría 7) La ventana completa: veto de `hijoNombrado` si nombra a otro hijo. */
    ventana?: (string | null | undefined)[];
    alFallar?: (motivo: string) => Promise<void>; log?: Logger;
}): Promise<boolean> {
    try {
        const todos = await deportistasParaPreguntar(a.fila.school_id, {
            parentId: a.parentId, childIds: a.llaves?.childIds, unregisteredIds: a.llaves?.unregisteredIds,
        });
        const monto = a.ocr.amount ?? null;
        const quienPago = a.ocr.originName ?? null;
        const base = { ocr: a.ocr, sha: a.sha, storagePath: a.storagePath, parentId: a.parentId, referencias: referenciasDelComprobante(a.ocr) };
        // (R4, auditoría 1–16 nov 2026) Antes de preguntar el deportista o el mes: ¿ya lo dijo? «pago del mes de
        // noviembre de mi hija Antonella» recibió «¿De cuál deportista es?»; «Mensualidad Isabella Rodríguez
        // Amórtegui» recibió «¿de qué mes?» de Juliana, la hermana que sí está en la ficha de ese número.
        const textos = a.textos ?? [a.fila.media_caption, a.ocr.description];
        const nombrado = todos.length > 1 ? hijoNombrado(textos, todos, a.ventana) : null;
        if (!nombrado && await deportistaNombradoFueraDeLaFicha(a, todos, textos)) return true;
        const ds = nombrado ? [nombrado] : todos;
        if (ds.length === 1) {
            const d = ds[0];
            const mes = mesNombrado(textos, new Date(), todos.map((x) => x.nombre));
            if (mes) {
                // El mes ya lo dijo: no se pregunta. Como cuando lo elige con el botón, NO se crea ni se aplica
                // nada: a la bandeja con la propuesta, y a la familia el cierre de una línea.
                const sujeto = d.nombre ?? 'deportista sin identificar';
                const delMes = `${nombreDelMes(mes.mes).toLowerCase()} ${mes.anio}`;
                await a.responder(textoCierreEnRevision({ monto, atleta: d.nombre, para: nombreDelMes(mes.mes).toLowerCase(), sinCobro: true }), 'resultado_comprobante_guiado');
                await cerrar(a.fila.id, 'ignored', {
                    result_type: 'escalated', matched_parent_id: a.parentId, ...(d.tipo === 'child' ? { matched_child_id: d.id } : {}),
                    error_message: motivoConPropuesta(
                        `sin_pendientes: ${sujeto} no tiene cobro de ${delMes} · comprobante de ${monto ? pesos(monto) : 'monto no leído'}`
                        + `${quienPago ? ` · pagó: ${quienPago}` : ''} · el mes lo dijo en el pie o en el chat`,
                        `Propuesta → deportista: ${sujeto} · mes: ${delMes} · crear el cobro de ese mes${d.cuota ? ` por ${pesos(d.cuota)}` : ''} y aplicar este comprobante`),
                    pregunta_ocr: huellasConLectura({ sha: a.sha, ocr: a.ocr, storagePath: a.storagePath, parentId: a.parentId }),
                });
                return true;
            }
            const opciones = opcionesDeMeses(ultimosMeses(new Date()));
            const r = await a.responder(textoPreguntaMes({ monto, atleta: d.nombre }), PASO_PREGUNTA_MES, botonesDeOpciones(opciones)) as SalidaDePregunta;
            if (r?.silenciado) return false;
            await guardarPreguntaGuiada(a.fila.id, base, 'mes', {
                opciones, monto, quienPago, parentId: a.parentId,
                deportista: { id: d.id, tipo: d.tipo, nombre: d.nombre, cuota: d.cuota },
            }, { enFila: r?.enFila });
            return true;
        }
        if (ds.length > 1 && ds.length <= 3) {
            const fichas = fichasDesdeDeportistas(ds);
            const r = await a.responder(textoPreguntaDeportista(), PASO_PREGUNTA_DEPORTISTA_BOTONES, botonesDeDeportistas(fichas)) as SalidaDePregunta;
            if (r?.silenciado) return false;
            await esperarAlUsuario(a.fila.id, {
                opciones: [], ocr: a.ocr, sha: a.sha, storagePath: a.storagePath, parentId: a.parentId, tipo: 'deportista',
                guia: { opciones: opcionesDeDeportistas(fichas), monto, quienPago, parentId: a.parentId },
                enFila: r?.enFila,
            });
            return true;
        }
        return false;
    } catch {
        return false;
    }
}

/**
 * «Ese valor no coincide con una mensualidad: ¿es de…?» [Mensualidad][Inscripción][Otro].
 * Con el interruptor de B4, `opciones` trae los 2 motivos con precio más
 * cercanos + «Otro» (`opcionesDeMotivo`). true si salió.
 */
async function preguntarConcepto(a: {
    fila: FilaCola; parentId: string | null; llaves?: LlavesDeFicha;
    ocr: Awaited<ReturnType<typeof extractReceipt>>; sha: string; storagePath: string | null;
    responder: Responder; propuesta: string | null; opciones?: OpcionGuiada[];
}): Promise<boolean> {
    try {
        const monto = a.ocr.amount ?? null;
        const opciones = a.opciones?.length ? a.opciones : OPCIONES_CONCEPTO;
        const ds = await deportistasParaPreguntar(a.fila.school_id, {
            parentId: a.parentId, childIds: a.llaves?.childIds, unregisteredIds: a.llaves?.unregisteredIds,
        });
        const r = await a.responder(textoPreguntaConcepto({ monto }), PASO_PREGUNTA_CONCEPTO, botonesDeOpciones(opciones)) as SalidaDePregunta;
        if (r?.silenciado) return false;
        await guardarPreguntaGuiada(a.fila.id,
            { ocr: a.ocr, sha: a.sha, storagePath: a.storagePath, parentId: a.parentId, referencias: referenciasDelComprobante(a.ocr) },
            'concepto', {
                opciones, monto, quienPago: a.ocr.originName ?? null, parentId: a.parentId,
                propuesta: a.propuesta,
                deportista: ds.length === 1 ? { id: ds[0].id, tipo: ds[0].tipo, nombre: ds[0].nombre, cuota: ds[0].cuota } : null,
            }, { enFila: r?.enFila });
        return true;
    } catch {
        return false;
    }
}
/** Ver `aplicarComprobante`: la plantilla de «en revisión» cuando el texto no pudo salir por ventana. */
async function avisarRevisionTrasVentana(ctx: ContextoAplicacion, pago: PagoPendiente): Promise<void> {
    const { data: fila } = await supabase.from('whatsapp_inbound_queue')
        .select('wa_phone_number').eq('id', ctx.queueId).maybeSingle();
    const telefono = (fila as any)?.wa_phone_number as string | undefined;
    if (!telefono) return;
    const { avisarRevisionPorPlantilla } = await import('../services/whatsapp-aviso-revision.service');
    const r = await avisarRevisionPorPlantilla({
        schoolId: ctx.schoolId, telefono, paymentId: pago.id, parentId: ctx.parentId,
        monto: ctx.ocr?.amount ?? null, atleta: pago.atleta, paso: 'resultado_comprobante_plantilla',
    });
    ctx.log?.info?.({ queueId: ctx.queueId, paymentId: pago.id, enviado: r.enviado, motivo: (r as any).motivo },
        '[wa-queue] ventana cerrada: aviso de revisión por plantilla');
}
/** Resultado de bajar y guardar el archivo — el llamador solo revisa `ok`; en `false` la fila ya quedó cerrada/reintentando y hay que retornar sin hacer nada más. */
type ArchivoBajado =
    | { ok: true; base64: string; mime: string; storagePath: string }
    | { ok: false };

/** Lo que devuelve `obtenerArchivoDeFila`, SIN haber tocado el estado de la fila. */
export type ArchivoObtenido =
    | { ok: true; base64: string; mime: string; storagePath: string | null }
    | { ok: false; error: string; transitorio: boolean };

/**
 * Baja (o relee) el archivo de una fila y, si `guardar`, lo sube al bucket y
 * estampa `storage_path` en la fila. NO cierra ni reintenta la fila: decide el
 * llamador.
 *
 * Existe aparte de `bajarYGuardarArchivo` para la recuperación en lote
 * (scripts/wa-recuperar-comprobantes.ts): esa ruta procesa filas `ignored`, y
 * el `reintentar` del worker las devolvería a `pending` — donde el cron las
 * tomaría y le respondería al acudiente. Y en simulación necesita el archivo
 * en memoria para el OCR sin subir nada (`guardar: false`).
 *
 * Misma ruta en el bucket que siempre: `{school}/whatsapp/{fila}.{ext}`.
 */
export async function obtenerArchivoDeFila(
    fila: FilaCola,
    wa: WhatsAppIntegration,
    opciones: { guardar: boolean },
): Promise<ArchivoObtenido> {
    let mime = fila.media_mime_type ?? 'image/jpeg';

    // (2026-11-27) Todo archivo se guarda antes de decidir; las ramas que después lo vuelven a pedir lo toman de la
    // memoria de este procesamiento en vez de releerlo del bucket.
    const enMemoria = fila.storage_path ? archivosGuardados.get(fila.id) : undefined;
    if (enMemoria && enMemoria.storagePath === fila.storage_path) {
        return { ok: true, base64: enMemoria.base64, mime: enMemoria.mime, storagePath: enMemoria.storagePath };
    }

    if (fila.storage_path) {
        const { data: blob, error } = await supabase.storage.from(BUCKET).download(fila.storage_path);
        if (error || !blob) return { ok: false, error: `no se pudo releer del bucket: ${error?.message}`, transitorio: true };
        const base64 = Buffer.from(await blob.arrayBuffer()).toString('base64');
        return { ok: true, base64, mime, storagePath: fila.storage_path };
    }

    if (!fila.media_id) return { ok: false, error: 'fila sin media_id', transitorio: false };

    const bajada = await downloadMedia(wa, fila.media_id);
    if (!bajada.ok || !bajada.base64) {
        const error = bajada.error ?? '';
        return { ok: false, error: error || 'fallo al bajar', transitorio: esTransitorio(error) };
    }
    const base64 = bajada.base64;
    mime = bajada.mimeType ?? mime;
    if (!opciones.guardar) return { ok: true, base64, mime, storagePath: null };
    return subirArchivoDeFila(fila, base64, mime);
}

/**
 * Sube al bucket un archivo YA bajado (en memoria) y estampa `storage_path`. Lo usa `obtenerArchivoDeFila` y, desde
 * 2026-11-27 (I-7), los contactos personales de la dueña: el archivo se baja en memoria, se lee, y solo se guarda si
 * es un comprobante.
 */
async function subirArchivoDeFila(fila: FilaCola, base64: string, mime: string): Promise<ArchivoObtenido> {
    const ext = mime === 'application/pdf' ? 'pdf' : (mime.split('/')[1] ?? 'jpg');
    const storagePath = `${fila.school_id}/whatsapp/${fila.id}.${ext}`;
    const { error: upErr } = await supabase.storage.from(BUCKET)
        .upload(storagePath, Buffer.from(base64, 'base64'), { contentType: mime, upsert: true });
    if (upErr) {
        const detalle = [upErr.message, (upErr as { statusCode?: string }).statusCode, upErr.name]
            .filter(Boolean).join(' · ') || JSON.stringify(upErr).slice(0, 200);
        return { ok: false, error: `no se pudo guardar en el bucket: ${detalle}`, transitorio: true };
    }

    // Se estampa YA, antes del OCR: si el OCR falla, el reintento (o la rama
    // que sigue en el mismo procesamiento) parte del bucket, no de una URL de
    // Meta que para entonces ya expiró.
    await supabase.from('whatsapp_inbound_queue')
        .update({ storage_path: storagePath, media_mime_type: mime })
        .eq('id', fila.id);
    // Mutar la fila en memoria: si esta misma invocación sigue a
    // continuarComoComprobante o a otra rama, esas lecturas de fila.storage_path
    // ya ven el valor estampado.
    fila.storage_path = storagePath;
    fila.media_mime_type = mime;
    archivosGuardados.set(fila.id, { base64, mime, storagePath });

    return { ok: true, base64, mime, storagePath };
}

/** Lo que este procesamiento ya bajó y guardó, por fila (se suelta al terminar la fila, en `procesarFila`). */
const archivosGuardados = new Map<string, { base64: string; mime: string; storagePath: string }>();

/**
 * (M-8, 2026-11-27) Suelta lo que `obtenerArchivoDeFila` dejó en memoria para esta fila. `procesarFila` lo hace al
 * terminar; quien llama `obtenerArchivoDeFila` por fuera del worker (la recuperación en lote) lo llama al terminar
 * con la fila, o el base64 queda en el Map mientras viva el proceso.
 */
export function soltarArchivoDeFila(filaId: string): void {
    archivosGuardados.delete(filaId);
}

/**
 * (I-7, 2026-11-27, Ley 1581) Contacto `personal` del WhatsApp de la dueña (Coexistence): sus fotos son su vida
 * privada. Solo se guarda lo que es un comprobante: lo dice el pie o los textos cercanos (hablan de pago) o, con el
 * asistente encendido, el lector. Para los demás contactos el archivo se guarda como siempre. Pura.
 */
export function guardarArchivoDeContacto(a: { tipo: string | null | undefined; hablaDePago: boolean; lectorDiceComprobante?: boolean }): boolean {
    if (a.tipo !== 'personal') return true;
    return a.hablaDePago || a.lectorDiceComprobante === true;
}

/**
 * Bajar y GUARDAR antes de leer. La URL de media de Meta expira en minutos;
 * si se baja, se pasa al OCR y el OCR falla, un reintento veinte minutos
 * después ya no puede bajar nada y el archivo se pierde sin dejar rastro.
 *
 * Idempotente por FILA: si `fila.storage_path` ya está estampado (reintento,
 * o una rama anterior del mismo procesamiento ya lo bajó), relee del bucket
 * en vez de volver a pedirle el archivo a Meta y volver a subirlo. Esto
 * importa para la rama de staff-admin (§3 de
 * alta-atleta-por-foto-hoja-matricula.md): si termina resolviendo que
 * también es acudiente y sigue por `continuarComoComprobante`, NO vuelve a
 * bajar el mismo archivo.
 *
 * Lo transitorio (red, 429, 5xx, bucket) reintenta; lo permanente (mime,
 * tamaño, media vencida, sin media_id) cierra la fila en `failed`.
 */
async function bajarYGuardarArchivo(
    fila: FilaCola, wa: WhatsAppIntegration, log?: Logger,
    /**
     * (R2, auditoría 1–16 nov 2026) Quien manda es un contacto que el asistente atiende: si el archivo no se puede
     * abrir (demasiado grande, formato que no se lee, media vencida) se le DICE, en vez de cerrar la fila en
     * silencio (4 archivos de un mismo contacto, cero respuesta). La fila queda `failed`: acción en la bandeja.
     */
    avisar?: (texto: string, paso: string) => Promise<unknown>,
): Promise<ArchivoBajado> {
    const r = await obtenerArchivoDeFila(fila, wa, { guardar: true });
    if (!r.ok) {
        if (r.transitorio) await reintentar(fila, r.error, log);
        else {
            if (avisar) await avisar(TEXTO_ARCHIVO_NO_LEIDO, PASO_ARCHIVO_NO_LEIDO).catch(() => undefined);
            await cerrar(fila.id, 'failed', { error_message: r.error });
        }
        return { ok: false };
    }
    return { ok: true, base64: r.base64, mime: r.mime, storagePath: r.storagePath as string };
}

/**
 * ¿El dinero fue a una cuenta de la escuela?
 *
 * Aquí todavía no se sabe a qué cobro va, así que valen TODAS las llaves de
 * la escuela, también las restringidas a un concepto (el Nequi de
 * inscripciones de Dynasty): el dinero sí llegó a la escuela. Si el cobro
 * resulta ser de otro concepto, lo marca el veredicto de aplicarComprobante
 * (amarillo → revisión), no este portero. Antes comparaba con igualdad
 * exacta y sin las restringidas: rechazaba inscripciones legítimas
 * (2026-10-03) y los destinos enmascarados ("**** 6942") que el check 4 ya
 * aceptaba.
 *
 * Sin destino leído o sin cuentas registradas → true: no hay con qué cruzar.
 * Exportada para que la recuperación en lote decida con la misma regla.
 */
export async function destinoEsDeLaEscuela(
    schoolId: string,
    ocr: Awaited<ReturnType<typeof extractReceipt>>,
): Promise<boolean> {
    const ctx = await buildVerdictContext(schoolId, { referenceNorm: null, imageSha256: null });
    const cuentas = [
        ...(ctx.registeredAccounts ?? []),
        ...(ctx.restrictedAccounts ?? []).map((r) => r.value),
    ];
    const destino = normalizeDestination(ocr.destination);
    return !(destino && cuentas.length > 0 && !destinationMatchesRegistered(destino, cuentas));
}

/** `error_message` de un comprobante a una cuenta «por fuera de SportMaps». La bandeja lo muestra como informativo. */
export const MOTIVO_FUERA_DE_SPORTMAPS = 'pago por fuera de SportMaps';

/** Lo que se le dice a la familia cuando el pago fue a una cuenta «por fuera de SportMaps». */
export const TEXTO_FUERA_DE_SPORTMAPS =
    'Recibí tu comprobante 📄 Ese pago se maneja directamente con la escuela, por fuera de la app, ' +
    'así que no lo registro aquí.';

/**
 * ¿El dinero fue a una cuenta que la escuela acepta «por fuera de SportMaps»
 * (`payment_accounts[].fuera_de_sportmaps`, 2026-10-13: el Nequi de un
 * entrenador para los torneos)? Si el destino coincide también con una cuenta
 * de la escuela, gana la de la escuela. Sin destino o sin esas cuentas: false.
 */
export async function destinoFueraDeSportmaps(
    schoolId: string,
    ocr: Awaited<ReturnType<typeof extractReceipt>>,
): Promise<boolean> {
    const destino = normalizeDestination(ocr.destination);
    if (!destino) return false;
    const ctx = await buildVerdictContext(schoolId, { referenceNorm: null, imageSha256: null });
    const fuera = ctx.cuentasFueraDeSportmaps ?? [];
    if (!fuera.length) return false;
    const deLaEscuela = [
        ...(ctx.registeredAccounts ?? []),
        ...(ctx.restrictedAccounts ?? []).map((r) => r.value),
    ];
    if (deLaEscuela.length && destinationMatchesRegistered(destino, deLaEscuela)) return false;
    return destinationMatchesRegistered(destino, fuera);
}

// ─── Comprobantes con motivo (plan B4, 2026-10-30) ──────────────────────────
//
// docs/specs/whatsapp-monster-plan-B4.md §3. Todo detrás de
// `school_settings.wa_cobro_desde_comprobante` (nace false): con el interruptor
// apagado no se lee ningún esperado, no se crea ningún cobro y no sale ningún
// botón nuevo — la cola responde exactamente como hoy (whatsapp-queue-motivo.test).
//
//  · Motivo esperado: el bot pidió un pago («La clase de prueba vale $15.000…»)
//    y registró qué espera (wa-concepto-esperado). El comprobante toma ese motivo.
//  · Cobro desde el comprobante: si el motivo tiene precio en la escuela y no
//    hay cobro, la base lo crea (RPC, el precio es SUYO) y se le aplica.
//  · Motivo por monto: $310.000 = matrícula, $60.000 = uniformes, $370.000 = las dos.
//  · Prospecto (sin ficha): el cobro va al lead (`payments.signup_lead_id`) y,
//    si es la clase de prueba y todo coincide, B3 la agenda.

/** Lo que el asistente decidió de un comprobante, para el resumen de la ráfaga. */
export interface LineaDeMotivo {
    monto: number | null;
    /** «Inscripción», «Uniformes», «Clase de prueba», «Inscripción + Uniformes». */
    motivo: string;
    atleta: string | null;
    paymentId: string;
    /** true = el cobro lo creó el asistente desde el comprobante. */
    nuevo: boolean;
}

/** Un motivo ya decidido (lo eligió la familia, o venía esperado) que entra a `continuarComoComprobante`. */
export interface MotivoForzado extends ValorMotivoElegido {
    esperadoId?: string | null;
}

/** La pregunta que no salió porque el contacto ya tenía otra abierta (plan B4 §3 T4.6). */
export interface PreguntaEnFila {
    texto: string;
    paso: string;
    botones: BotonInteractivo[] | null;
    monto: number | null;
}

/** Lo que devuelve `responder` a una pregunta. */
type SalidaDePregunta = { silenciado?: boolean; enFila?: PreguntaEnFila } | undefined;

interface ContextoB4 { activo: boolean; esperados: ConceptoEsperado[] }

const APAGADO_B4: ContextoB4 = { activo: false, esperados: [] };

/** El interruptor y, si está prendido, los esperados vivos del contacto. Dos lecturas como mucho; nunca lanza. */
async function contextoB4(schoolId: string, telefono: string): Promise<ContextoB4> {
    try {
        if (!(await cobroDesdeComprobanteActivo(schoolId))) return APAGADO_B4;
        return { activo: true, esperados: await conceptosEsperadosDe(schoolId, telefono) };
    } catch {
        return APAGADO_B4;
    }
}

const montoDelOcr = (ocr: { amount?: number | null } | null | undefined): number | null =>
    typeof ocr?.amount === 'number' && ocr.amount > 0 ? ocr.amount : null;
const mismoMonto = (a: number | null, b: number | null) => a !== null && b !== null && Math.abs(a - b) <= 1;
const shaDe = (base64: string) => crypto.createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex');
const primerNombre = (n: string | null | undefined) => (n ? n.trim().split(/\s+/)[0] : null);

/** El motivo forzado como precio (lo que la RPC necesita). Pura. */
function precioDelForzado(f: MotivoForzado): PrecioDeMotivo {
    return {
        motivo: f.motivo, monto: f.monto, fuente: f.fuente, fuenteId: f.fuenteId, etiqueta: f.etiqueta,
        ...(f.opcion ? { opcion: f.opcion } : {}), ...(f.esAbono ? { esAbono: true } : {}),
    };
}

/** ¿Esa referencia de banco ya está en un pago de la escuela? Antes de crear: el estampado daría 23505. Nunca lanza. */
async function referenciaYaUsada(schoolId: string, ocr: { reference?: string | null }): Promise<boolean> {
    const ref = ocr?.reference ? String(ocr.reference).trim() : '';
    if (!ref) return false;
    try {
        const { data } = await supabase.from('payments').select('id')
            .eq('school_id', schoolId).eq('ocr_reference', ref).limit(1);
        return Array.isArray(data) && data.length > 0;
    } catch {
        return false;
    }
}

/**
 * (Auditoría 7, regla 1) TODO lo escrito en la ventana del comprobante (pie y textos de la ráfaga SIN filtrar) más la
 * nota: el veto de `hijoNombrado` (si ahí aparece otro hijo, el nombre no decide).
 */
async function ventanaDelComprobante(fila: FilaCola, ocr: { description?: string | null }): Promise<(string | null | undefined)[]> {
    return [...await textosCercanos(fila), ocr.description];
}

/** (R4) El pie, la nota del comprobante y lo que la familia escribió alrededor: de ahí sale el hijo que nombró. */
async function loEscritoConElPago(fila: FilaCola, ocr: { description?: string | null }): Promise<(string | null | undefined)[]> {
    return soloLoDelPago(fila.media_caption, ocr.description, await textosCercanos(fila));
}

const HABLA_DEL_PAGO_RE = /\b(pago|pagos|pague|pagar|pagando|mensualidad|mensualidades|comprobante|comprobantes|soporte|soportes|transferencia|transferi|consignacion|consigne|abono|cuota|adjunto|envio|mando|mes de|del mes)\b/;

/**
 * (R4) Lo que cuenta para saber de QUIÉN y de QUÉ MES es un comprobante: el pie y la nota del comprobante siempre;
 * de lo que escribió alrededor, solo lo que habla del pago («mañana Matías no va» junto al comprobante de
 * Antonella no lo vuelve de Matías). Misma idea que `leerTextosDelComprobante`. Pura.
 */
function soloLoDelPago(
    pie: string | null | undefined, nota: string | null | undefined, cercanos: (string | null | undefined)[],
    pendientes: PagoPendiente[] = [],
): (string | null | undefined)[] {
    // (Sombra #229/#151, 2026-11-27) El pie del comprobante manda: si ya dice el mes (o el concepto) Y de quién es, los
    // textos de la ráfaga no lo contaminan («el pago de los dos torneos» o «Remito pagos de noviembre» eran de OTRO
    // comprobante de la misma ráfaga).
    if (pieClaro(pie, pendientes)) return [pie, nota];
    const delChat = cercanos.filter((t) => !!t && String(t).trim() !== String(pie ?? '').trim()
        && (HABLA_DEL_PAGO_RE.test(normalizarFrase(t)) || textoCuentaParaElPago(String(t), pendientes)));
    return [pie, nota, ...delChat];
}

/** ¿El pie dice el mes o el concepto Y a quién? Entonces manda solo. Pura. */
export function pieClaro(pie: string | null | undefined, pendientes: PagoPendiente[]): boolean {
    const t = String(pie ?? '').trim();
    if (!t || !pendientes.length) return false;
    const dice = mesesDelTexto(t, pendientes).length > 0 || conceptosDichos([t]).size > 0;
    return dice && nombraDeportista(t, pendientes);
}

/** De quién es el cobro en una familia: uno (se crea), 2–3 (se pregunta) o no se sabe. */
type DuenoFamilia =
    | { tipo: 'uno'; dueno: DuenoDelCobro; nombre: string | null; cuotas: number[] }
    | { tipo: 'varios'; fichas: FichaConNombre[]; cuotas: number[] }
    | { tipo: 'ninguno'; cuotas: number[] };

/**
 * Los deportistas de la familia. Con `llaves` (familia sin cuenta, o el
 * deportista que eligió en la pregunta de hermanos) solo esas fichas; si no,
 * los hijos del acudiente. Nunca lanza.
 */
async function duenoDeLaFamilia(
    schoolId: string, parentId: string | null, llaves?: LlavesDeFicha,
    /**
     * (R4, auditoría 1–16 nov 2026) El pie, la nota y los textos del comprobante: si nombran a UNO de los hermanos,
     * es de él y no se pregunta «¿De cuál deportista es?». Solo se leen cuando hay más de un deportista.
     */
    escrito?: () => Promise<(string | null | undefined)[]>,
    /** (Auditoría 7) La ventana completa para el veto de `hijoNombrado`. */
    ventana?: () => Promise<(string | null | undefined)[]>,
): Promise<DuenoFamilia> {
    try {
        const conLlaves = !!llaves && (llaves.childIds.length + llaves.unregisteredIds.length) > 0;
        const ds = await deportistasParaPreguntar(schoolId, conLlaves
            ? { childIds: llaves!.childIds, unregisteredIds: llaves!.unregisteredIds }
            : { parentId });
        const cuotas = ds.map((d) => d.cuota).filter((c): c is number => typeof c === 'number' && c > 0);
        if (ds.length === 1) {
            const d = ds[0];
            return { tipo: 'uno', dueno: d.tipo === 'child' ? { childId: d.id } : { unregisteredId: d.id }, nombre: d.nombre, cuotas };
        }
        if (ds.length >= 2 && escrito) {
            const d = hijoNombrado(await escrito().catch(() => []), ds, ventana ? await ventana().catch(() => undefined) : undefined);
            if (d) return { tipo: 'uno', dueno: d.tipo === 'child' ? { childId: d.id } : { unregisteredId: d.id }, nombre: d.nombre, cuotas };
        }
        if (ds.length >= 2 && ds.length <= 3) return { tipo: 'varios', fichas: fichasDesdeDeportistas(ds), cuotas };
        return { tipo: 'ninguno', cuotas };
    } catch {
        return { tipo: 'ninguno', cuotas: [] };
    }
}

/** Lo que necesita B4 para crear y aplicar sin depender de la fila de la cola. */
interface ArgsB4 {
    fila: FilaCola;
    parentId: string | null;
    llaves?: LlavesDeFicha;
    pendientes: PagoPendiente[];
    ocr: Awaited<ReturnType<typeof extractReceipt>>;
    sha: string;
    storagePath: string;
    responder: Responder;
    alFallar: (motivo: string) => Promise<void>;
    log?: Logger;
}

const contextoDe = (a: ArgsB4): ContextoAplicacion => ({
    queueId: a.fila.id, schoolId: a.fila.school_id, parentId: a.parentId, storagePath: a.storagePath,
    sha: a.sha, ocr: a.ocr, responder: a.responder, alFallar: a.alFallar, log: a.log,
});

/**
 * Crea los cobros (RPC; el precio lo pone la base) y les aplica el comprobante:
 * uno, o el principal con los demás cubiertos (`cubre`, la RPC de siempre). Un
 * abono (clínica: 50 % para separar cupo) queda en revisión y nunca se aprueba
 * solo. Devuelve false si NO hizo nada (referencia ya usada, la base no lo
 * creó): quien llama sigue su camino. Si el estampado choca con una referencia
 * repetida, los cobros creados se anulan.
 */
async function crearYAplicar(
    a: ArgsB4, precios: PrecioDeMotivo[], dueno: DuenoDelCobro, nombre: string | null,
    o: { esperadoId?: string | null; alAplicar?: AlAplicar } = {},
): Promise<boolean> {
    if (!precios.length || await referenciaYaUsada(a.fila.school_id, a.ocr)) return false;
    // (2026-11-27, punto 13) Un cobro se CREA desde un comprobante solo si nada de lo escrito lo contradice (La
    // Rotta: una clínica de $250.000 creada a quien nadie se la pidió). Sin esperado vivo, lo que nombra la familia
    // tiene que ser justo lo que se va a crear; si nombra otro concepto (o además otro), a la escuela.
    if (!o.esperadoId && cobroCreadoContradiceLoEscrito(precios, await loEscritoConElPago(a.fila, a.ocr))) {
        a.log?.info?.({ queueId: a.fila.id, motivos: precios.map((p) => p.motivo) }, '[wa-queue] B4: lo escrito no es lo que se iba a crear; no se crea');
        return false;
    }
    const creados: PagoPendiente[] = [];
    let abono = false;
    for (const p of precios) {
        // Sin el nombre (prospecto del esperado), el concepto lo arma la base con el del lead.
        const concepto = nombre ? conceptoDelCobroCreado(p, nombre) : null;
        const r = await crearCobroDesdeComprobante({
            schoolId: a.fila.school_id, queueId: a.fila.id, categoria: p.motivo, monto: p.monto,
            fuente: p.fuente, fuenteId: p.fuenteId, ...dueno, concepto,
            conceptoEsperadoId: o.esperadoId ?? null, opcion: p.opcion ?? null, telefono: a.fila.wa_phone_number,
        });
        if (!r.ok) {
            a.log?.warn?.({ queueId: a.fila.id, codigo: r.codigo, motivo: p.motivo }, '[wa-queue] B4: la base no creó el cobro');
            for (const c of creados) await anularCobroCreado(c.id);
            return false;
        }
        abono = abono || r.esAbono;
        creados.push({
            id: r.paymentId, amount: r.precio, concept: r.concepto ?? concepto ?? conceptoDelCobroCreado(p, null), due_date: hoyBogota(),
            child_id: dueno.childId ?? null, atleta: nombre, categoria: p.motivo,
        });
    }
    const [principal, ...cubre] = creados;
    const monto = montoDelOcr(a.ocr);
    const etiqueta = precios.map((p) => p.etiqueta).join(' + ');
    const r = await aplicarComprobante(contextoDe(a), principal, a.pendientes, {
        ...(cubre.length ? { esperado: creados.reduce((s, c) => s + Number(c.amount), 0), cubre } : {}),
        ...(abono && monto !== null ? {
            soloRevision: true,
            motivo: `abono_en_revision: ${etiqueta} — abono para separar el cupo (cobro creado por el asistente)`,
            nota: `Quedan *${cop(Math.max(0, principal.amount - monto))}* para completar ${cop(principal.amount)}.`,
        } : {}),
        linea: { monto, motivo: etiqueta, atleta: nombre, paymentId: principal.id, nuevo: true },
        ...(cubre.length ? {} : { para: precios[0].etiqueta.toLowerCase() }),
        alAplicar: o.alAplicar,
    });
    // (M-9, 2026-11-27) Crear y estampar van juntos: si el estampado no quedó (referencia repetida, o `actualizado:
    // false` porque el cobro cambió entre la creación y el estampado), los cobros recién creados se anulan. Antes solo
    // con `duplicado`, y en la carrera quedaba un cobro huérfano sin comprobante. `anularCobroCreado` solo toca los
    // que creó el asistente y siguen `pending` (nunca uno ya estampado por otro proceso).
    if (!r.ok) for (const c of creados) await anularCobroCreado(c.id);
    if (r.ok && o.esperadoId) await consumirEsperado(o.esperadoId, principal.id, a.fila.id);
    a.log?.info?.({ queueId: a.fila.id, cobros: creados.map((c) => c.id), abono }, '[wa-queue] B4: cobro creado desde el comprobante');
    return true;
}

/** Aplica el comprobante a un cobro que YA existía del motivo esperado. */
async function aplicarAlEsperado(a: ArgsB4, pago: PagoPendiente, esperadoId: string | null, alAplicar?: AlAplicar): Promise<void> {
    const r = await aplicarComprobante(contextoDe(a), pago, a.pendientes.filter((x) => x.id !== pago.id), {
        linea: {
            monto: montoDelOcr(a.ocr), motivo: etiquetaDelCobro({ payment_category: pago.categoria ?? null, concept: pago.concept }),
            atleta: pago.atleta, paymentId: pago.id, nuevo: false,
        },
        alAplicar,
    });
    if (r.ok && esperadoId) await consumirEsperado(esperadoId, pago.id, a.fila.id);
}

/** Hermanos: el motivo está claro y el deportista no. Botones con sus nombres; la guía lleva el motivo. */
async function preguntarDeQuienEs(a: ArgsB4, fichas: FichaConNombre[], motivo: MotivoForzado): Promise<boolean> {
    const r = await a.responder(
        `Recibí tu comprobante de *${motivo.etiqueta.toLowerCase()}* 📄 ¿De cuál deportista es? Toca el nombre.`,
        PASO_PREGUNTA_DEPORTISTA_BOTONES, botonesDeDeportistas(fichas)) as SalidaDePregunta;
    if (r?.silenciado) return false;
    await esperarAlUsuario(a.fila.id, {
        opciones: [], ocr: a.ocr, sha: a.sha, storagePath: a.storagePath, parentId: a.parentId, tipo: 'deportista',
        guia: { opciones: opcionesDeDeportistas(fichas), monto: montoDelOcr(a.ocr), quienPago: a.ocr.originName ?? null, parentId: a.parentId, motivo },
        enFila: r?.enFila,
    });
    return true;
}

/** El motivo forzado no se pudo cobrar: a la escuela con lo que se sabe (la familia ya contestó). */
async function motivoForzadoALaEscuela(a: ArgsB4, f: MotivoForzado, por: string): Promise<void> {
    const monto = montoDelOcr(a.ocr);
    await a.responder('Gracias 🙏 Le paso tu comprobante a la escuela para que lo registre y te confirme.', 'guiado_a_la_escuela');
    await cerrar(a.fila.id, 'ignored', {
        result_type: 'escalated', matched_parent_id: a.parentId,
        error_message: motivoConPropuesta(
            `otro_concepto: ${f.etiqueta.toLowerCase()} (la familia lo eligió) · ${por}`,
            `Propuesta → pagó: ${a.ocr.originName ?? 'no se leyó'}${monto ? ` · ${pesos(monto)}` : ''} · crear el cobro de ${f.etiqueta} (${pesos(f.monto)}) y aplicar este comprobante`),
        pregunta_ocr: huellasConLectura({ sha: a.sha, ocr: a.ocr, storagePath: a.storagePath, parentId: a.parentId }),
    });
}

/**
 * B4 para una familia (con cuenta, o por la ficha): primero el motivo que eligió
 * la familia (`forzado`), si no, el motivo esperado. true = la fila quedó atendida.
 */
async function atenderMotivoDeFamilia(a: ArgsB4, b4: ContextoB4, forzado: MotivoForzado | null): Promise<boolean> {
    const monto = montoDelOcr(a.ocr);
    const schoolId = a.fila.school_id;

    if (forzado) {
        const existente = monto === null ? undefined : a.pendientes.find((p) =>
            categoriaDelCobro({ payment_category: p.categoria ?? null, concept: p.concept }) === forzado.motivo
            && mismoMonto(Number(p.amount), monto));
        if (existente) {
            await aplicarAlEsperado(a, existente, forzado.esperadoId ?? null);
            return true;
        }
        if (!mismoMonto(forzado.monto, monto)) {
            await motivoForzadoALaEscuela(a, forzado, `el comprobante (${monto ? pesos(monto) : 'sin monto'}) no es el precio`);
            return true;
        }
        const dueno = await duenoDeLaFamilia(schoolId, a.parentId, a.llaves, () => loEscritoConElPago(a.fila, a.ocr), () => ventanaDelComprobante(a.fila, a.ocr));
        if (dueno.tipo === 'varios') {
            if (await preguntarDeQuienEs(a, dueno.fichas, forzado)) return true;
            await motivoForzadoALaEscuela(a, forzado, 'no se sabe de qué deportista es');
            return true;
        }
        if (dueno.tipo !== 'uno') {
            await motivoForzadoALaEscuela(a, forzado, 'no se sabe de qué deportista es');
            return true;
        }
        if (forzado.motivo === 'inscripcion' && await yaTieneCobroDelMotivo(schoolId, dueno.dueno, 'inscripcion')) {
            await motivoForzadoALaEscuela(a, forzado, 'el deportista ya tiene una inscripción');
            return true;
        }
        if (await crearYAplicar(a, [precioDelForzado(forzado)], dueno.dueno, dueno.nombre, { esperadoId: forzado.esperadoId })) return true;
        await motivoForzadoALaEscuela(a, forzado, 'no se pudo crear el cobro');
        return true;
    }

    const esperado = elegirEsperado(b4.esperados.filter((e) => !e.leadId), monto);
    if (!esperado) return false;
    const dec = decidirConEsperado(esperado, monto, null, a.pendientes);
    if (dec.tipo === 'aplicar_existente') {
        await aplicarAlEsperado(a, dec.pago, esperado.id);
        return true;
    }
    if (dec.tipo !== 'crear') return false;

    const dueno: DuenoFamilia = esperado.childId
        ? await duenoDeLaFamilia(schoolId, null, { childIds: [esperado.childId], unregisteredIds: [] })
        : await duenoDeLaFamilia(schoolId, a.parentId, a.llaves, () => loEscritoConElPago(a.fila, a.ocr), () => ventanaDelComprobante(a.fila, a.ocr));
    if (dueno.tipo === 'ninguno') return false;
    const precios = await preciosDeMotivos(schoolId, dueno.tipo === 'uno' ? dueno.dueno : {}, {
        motivos: [esperado.motivo], telefono: a.fila.wa_phone_number,
    });
    const precio = precios.find((p) => mismoMonto(p.monto, monto));
    if (!precio) return false;
    if (dueno.tipo === 'varios') return preguntarDeQuienEs(a, dueno.fichas, { ...valorDePrecio(precio), esperadoId: esperado.id });
    if (precio.motivo === 'inscripcion' && await yaTieneCobroDelMotivo(schoolId, dueno.dueno, 'inscripcion')) return false;
    return crearYAplicar(a, [precio], dueno.dueno, dueno.nombre, { esperadoId: esperado.id });
}

/** Resultado de buscar el motivo por el monto (familia). */
interface MotivoDeFamilia {
    atendida: boolean; precios: PrecioDeMotivo[]; tipo: MotivoPorMonto['tipo'];
    /** El monto es N × un artículo (solo o con la matrícula): no se crea solo, va a la escuela con la propuesta. */
    conCantidad?: MotivoConCantidad;
}

/** «parece matrícula ($310.000) + 2 × Camiseta ($30.000 c/u)»: la propuesta que lee la escuela en la bandeja. */
const propuestaConCantidad = (m: MotivoConCantidad, pago: string | null | undefined, monto: number | null) =>
    `Propuesta → pagó: ${pago ?? 'no se leyó'}${monto ? ` · ${pesos(monto)}` : ''} · parece ${textoDeCantidad(m)}; `
    + 'si es así, crear esos cobros y aplicar este comprobante';

/**
 * El monto es N × un mismo artículo (solo o con la matrícula). No se crea nada: un comprobante
 * no admite dos cobros del mismo artículo. A la bandeja con la propuesta escrita.
 */
async function conCantidadALaEscuela(a: ArgsB4, m: MotivoConCantidad): Promise<void> {
    const monto = montoDelOcr(a.ocr);
    await a.responder(
        `Recibí tu comprobante${monto ? ` de *${pesos(monto)}*` : ''} 📄 Se lo paso a la escuela para que lo revise y te confirme por aquí.`,
        'comprobante_a_la_escuela');
    await cerrar(a.fila.id, 'ignored', {
        result_type: 'escalated', matched_parent_id: a.parentId,
        error_message: motivoConPropuesta(
            `monto_con_cantidad: ${monto ? pesos(monto) : 'el monto'} no es un precio de la escuela, pero cuadra con varias unidades de un artículo`,
            propuestaConCantidad(m, a.ocr.originName, monto)),
        pregunta_ocr: huellasConLectura({ sha: a.sha, ocr: a.ocr, storagePath: a.storagePath, parentId: a.parentId }),
    });
}

/**
 * Motivo por monto para una familia (interruptor prendido, sin esperado): `uno`
 * o `varios` crean y aplican (o preguntan de cuál hermano, si es un solo
 * motivo); lo demás devuelve los precios para armar la pregunta. Nunca cuando
 * el monto es una cuota de la familia.
 */
async function motivoPorMontoDeFamilia(a: ArgsB4, o: { motivos?: Motivo[] } = {}): Promise<MotivoDeFamilia> {
    const monto = montoDelOcr(a.ocr);
    const dueno = await duenoDeLaFamilia(a.fila.school_id, a.parentId, a.llaves, () => loEscritoConElPago(a.fila, a.ocr), () => ventanaDelComprobante(a.fila, a.ocr));
    if (dueno.tipo === 'ninguno' || monto === null) return { atendida: false, precios: [], tipo: 'ninguno' };
    const precios = await preciosDeMotivos(a.fila.school_id, dueno.tipo === 'uno' ? dueno.dueno : {}, {
        motivos: o.motivos, telefono: a.fila.wa_phone_number,
    });
    const m = motivoPorMonto(monto, precios, { cuotas: dueno.cuotas });
    if (m.tipo === 'con_cantidad') return { atendida: false, precios, tipo: m.tipo, conCantidad: m };
    if (m.tipo !== 'uno' && m.tipo !== 'varios') return { atendida: false, precios, tipo: m.tipo };
    const elegidos = m.tipo === 'uno' ? [m.precio] : m.precios;
    if (dueno.tipo === 'varios') {
        const atendida = elegidos.length === 1 && await preguntarDeQuienEs(a, dueno.fichas, valorDePrecio(elegidos[0]));
        return { atendida, precios, tipo: m.tipo };
    }
    if (elegidos.some((p) => p.motivo === 'inscripcion')
        && await yaTieneCobroDelMotivo(a.fila.school_id, dueno.dueno, 'inscripcion')) {
        return { atendida: false, precios, tipo: 'ninguno' };
    }
    return { atendida: await crearYAplicar(a, elegidos, dueno.dueno, dueno.nombre), precios, tipo: m.tipo };
}

// ─── Prospecto y agenda de la clase de prueba ────────────────────────────────

/** Contrato con B3 (plan maestro §3). B4 la carga con import dinámico; si falta, no agenda y pasa a una persona. */
export interface AgendaClasePrueba {
    confirmarClasePruebaPagada(a: { schoolId: string; leadId: string; paymentId: string; telefono: string }):
        Promise<{ texto: string; botones?: { id: string; title: string }[]; step?: string; payload?: Record<string, unknown> }>;
}

/** Ruta en variable: el módulo de B3 puede no existir todavía (se compila y se prueba sin él). */
const RUTA_AGENDA_CLASE_PRUEBA = '../services/clase-prueba-agenda.service';

const cargadorDeAgendaPorDefecto = async (): Promise<AgendaClasePrueba | null> => {
    try {
        const m: any = await import(RUTA_AGENDA_CLASE_PRUEBA);
        return typeof m?.confirmarClasePruebaPagada === 'function' ? m as AgendaClasePrueba : null;
    } catch {
        return null;
    }
};
let cargarAgendaClasePrueba = cargadorDeAgendaPorDefecto;

/** Solo para pruebas (null = el import dinámico de siempre). */
export function _fijarCargadorAgenda(f: (() => Promise<AgendaClasePrueba | null>) | null): void {
    cargarAgendaClasePrueba = f ?? cargadorDeAgendaPorDefecto;
}

export const TEXTO_CLASE_PRUEBA_A_PERSONA = (monto: number | null) =>
    `Recibí tu comprobante${monto ? ` de *${pesos(monto)}*` : ''} para la clase de prueba 📄 ` +
    'Una persona de la escuela te confirma el horario por aquí.';

interface ArgsProspecto {
    fila: FilaCola;
    wa: WhatsAppIntegration;
    conversationId: string | null;
    responder: Responder;
    ocr: Awaited<ReturnType<typeof extractReceipt>>;
    base64: string;
    storagePath: string;
    log?: Logger;
}

/** La conversación pasa a una persona de la escuela (buzón + aviso), sin otro mensaje a la familia. Nunca lanza. */
async function pasarAPersona(p: ArgsProspecto, motivo: string): Promise<void> {
    await abrirParaLaEscuela(p.fila, p.wa, p.conversationId, motivo, p.log);
}

/** Buzón + aviso a la escuela (`abrirConsultaParaLaEscuela`); si falla, al menos la conversación queda abierta. Nunca lanza. */
async function abrirParaLaEscuela(
    fila: FilaCola, wa: WhatsAppIntegration | null, conversationId: string | null, motivo: string, log?: Logger,
): Promise<void> {
    if (!conversationId) return;
    try {
        const integracion = wa ?? (await supabase.from('school_whatsapp_integrations')
            .select('*').eq('id', fila.integration_id).maybeSingle()).data as WhatsAppIntegration | null;
        if (!integracion) throw new Error('sin integración');
        const { abrirConsultaParaLaEscuela } = await import('../services/whatsapp-bot.service');
        await abrirConsultaParaLaEscuela(integracion, conversationId, fila.wa_phone_number, motivo);
    } catch (e: any) {
        log?.warn?.({ queueId: fila.id, err: e?.message }, '[wa-queue] no se pudo avisar a la escuela; se abre la conversación');
        try {
            await supabase.from('whatsapp_conversations')
                .update({ status: 'open', updated_at: new Date().toISOString() })
                .eq('id', conversationId);
        } catch { /* sin conversación abierta: queda la fila en la bandeja */ }
    }
}

/**
 * La agenda de la clase de prueba al aplicar el comprobante (D9, plan B4 §4):
 * se agenda SOLO si el monto es el esperado (±$1), el dinero llegó a una cuenta
 * general de la escuela con coincidencia exacta y el veredicto no es rojo. Si
 * algo no coincide, o B3 no está, o falla: no se agenda y pasa a una persona.
 * El cobro queda «En revisión» (awaiting_approval) en todos los casos.
 */
function agendaDeClasePrueba(p: ArgsProspecto, leadId: string, destino: DestinoExacto, montoEsperado: number | null): AlAplicar {
    return async ({ action, veredicto, pago }) => {
        const monto = montoDelOcr(p.ocr);
        if (action === 'rejected') {
            await pasarAPersona(p, 'clase_prueba_comprobante_rechazado');
            return null;
        }
        const coincide = destino === 'exacta' && mismoMonto(monto, montoEsperado) && veredicto !== 'rojo';
        if (coincide) {
            const agenda = await cargarAgendaClasePrueba();
            if (agenda) {
                try {
                    const r = await agenda.confirmarClasePruebaPagada({
                        schoolId: p.fila.school_id, leadId, paymentId: pago.id, telefono: p.fila.wa_phone_number,
                    });
                    if (r?.texto) {
                        return {
                            texto: r.texto,
                            botones: r.botones?.map((b) => ({ id: b.id, title: b.title })),
                            paso: r.step ?? 'clase_prueba_agendada',
                            // El estado del embudo (agendada): lo que escriba después lo sigue atendiendo él.
                            ...(r.payload ? { payload: r.payload } : {}),
                        };
                    }
                } catch (e: any) {
                    p.log?.warn?.({ queueId: p.fila.id, err: e?.message }, '[wa-queue] B4: la agenda de la clase de prueba falló');
                }
            }
        }
        await pasarAPersona(p, coincide ? 'clase_prueba_sin_agenda' : 'clase_prueba_no_coincide');
        return { texto: TEXTO_CLASE_PRUEBA_A_PERSONA(monto), paso: 'clase_prueba_a_persona' };
    };
}

/** El esperado del prospecto no coincide: no se crea nada; a la bandeja con la propuesta y a una persona. */
async function prospectoALaEscuela(p: ArgsProspecto, a: ArgsB4, codigo: string, esperado: Pick<ConceptoEsperado, 'motivo' | 'monto'>): Promise<void> {
    const monto = montoDelOcr(p.ocr);
    await p.responder(
        `Recibí tu comprobante${monto ? ` de *${pesos(monto)}*` : ''} 📄 Se lo paso a la escuela para que lo revise y te confirme por aquí.`,
        'comprobante_a_la_escuela');
    await cerrar(p.fila.id, 'ignored', {
        result_type: 'escalated',
        error_message: motivoConPropuesta(
            `${codigo}: se esperaba ${etiquetaDelCobro({ payment_category: esperado.motivo }).toLowerCase()}`
            + `${esperado.monto ? ` por ${pesos(esperado.monto)}` : ''} y llegó ${monto ? pesos(monto) : 'un comprobante sin monto'}`
            + ` a ${p.ocr.destination ?? 'un destino sin leer'} (prospecto)`,
            `Propuesta → pagó: ${p.ocr.originName ?? 'no se leyó'} · revisar el destino y el valor; si está bien, registrar el cobro del prospecto y aplicar este comprobante`),
        pregunta_ocr: huellasConLectura({ sha: a.sha, ocr: p.ocr, storagePath: p.storagePath, parentId: null }),
    });
    await pasarAPersona(p, 'comprobante_prospecto_no_coincide');
}

/**
 * El bot conoce al prospecto pero NO sabe de qué es el pago (el monto no es un precio de la
 * escuela, o es un servicio que no se adivina por el monto). En vez de aplicarlo a ojo, o
 * preguntarle «¿de qué deportista?» a quien ya sabemos quién es, le pregunta de qué es y deja
 * el comprobante en la bandeja con quién es, cuánto y lo que se le preguntó: la escuela decide
 * y la conversación sigue con el hilo (Monster 2026-11-14).
 */
async function prospectoSinConcepto(
    p: ArgsProspecto, a: ArgsB4, lead: { id: string; nombre: string | null },
    /** El monto es N × un artículo (solo o con la matrícula): no se pregunta, va a la escuela con esa propuesta. */
    conCantidad?: MotivoConCantidad,
): Promise<void> {
    const monto = montoDelOcr(p.ocr);
    if (conCantidad) {
        await p.responder(
            `Recibí tu comprobante${monto ? ` de *${pesos(monto)}*` : ''} 📄 Se lo paso a la escuela para que lo revise y te confirme por aquí.`,
            'comprobante_a_la_escuela');
        await cerrar(p.fila.id, 'ignored', {
            result_type: 'escalated',
            error_message: motivoConPropuesta(
                `prospecto_con_cantidad: ${lead.nombre ?? 'prospecto'} mandó ${monto ? pesos(monto) : 'un comprobante sin monto'}`
                + ` a ${p.ocr.destination ?? 'un destino sin leer'}; cuadra con varias unidades de un artículo`,
                propuestaConCantidad(conCantidad, p.ocr.originName, monto)),
            pregunta_ocr: huellasConLectura({ sha: a.sha, ocr: p.ocr, storagePath: p.storagePath, parentId: null }),
        });
        await pasarAPersona(p, 'comprobante_prospecto_con_cantidad');
        return;
    }
    const primerNombre = (lead.nombre ?? '').trim().split(/\s+/)[0] || null;
    await p.responder(
        `Recibí tu comprobante${monto ? ` de *${pesos(monto)}*` : ''}${primerNombre ? ` de ${primerNombre}` : ''} 📄 ` +
        '¿Me cuentas para qué es? Por ejemplo matrícula, uniformes, clase de prueba u otro. ' +
        'Así queda bien anotado; la escuela lo revisa y te confirma por aquí.',
        'comprobante_a_la_escuela');
    await cerrar(p.fila.id, 'ignored', {
        result_type: 'escalated',
        error_message: motivoConPropuesta(
            `prospecto_sin_concepto: ${lead.nombre ?? 'prospecto'} mandó ${monto ? pesos(monto) : 'un comprobante sin monto'}`
            + ` a ${p.ocr.destination ?? 'un destino sin leer'}; el monto no corresponde a un precio de la escuela`,
            `Propuesta → pagó: ${p.ocr.originName ?? 'no se leyó'} · se le preguntó de qué es; con su respuesta, registrar el cobro del prospecto y aplicar este comprobante`),
        pregunta_ocr: huellasConLectura({ sha: a.sha, ocr: p.ocr, storagePath: p.storagePath, parentId: null }),
    });
    await pasarAPersona(p, 'comprobante_prospecto_sin_concepto');
}

/**
 * Ofertas del bot (convocatorias con valor, bot-ofertas) cuyo precio es el del comprobante: el de
 * lista, o el del descuento de la promoción si la FECHA DEL COMPROBANTE (OCR; sin fecha, la del
 * mensaje) cae en la ventana de pago (Monster's Black Friday 2026-11-25: $145.000 → $130.500).
 * Fuera de la ventana el valor con descuento NO cuadra. Nunca lanza ([] si no puede leer).
 */
async function ofertasDelComprobante(
    fila: FilaCola, ocr: ArgsProspecto['ocr'], monto: number | null,
): Promise<OfertaPorMonto[]> {
    if (monto === null) return [];
    try {
        const estado = await estadoDeOfertas(fila.school_id);
        return ofertasPorMonto(estado, monto, momentoDelComprobante(ocr.date, ocr.time ?? null, fila.created_at ?? null))
            .map((x) => ({ ...x, frase: estado.descuentoPromo ? frasePromo(estado.descuentoPromo) : null }));
    } catch {
        return [];
    }
}

/**
 * «Recibí tu comprobante de *$130.500* para *Convocatorias equipos mayores…* 📄 La escuela lo revisa…». Con varias
 * ofertas posibles (no se pudo desempatar) no afirma «X o Y»: PREGUNTA para cuál es. Nunca «aprobado». Pura.
 */
export function textoComprobanteDeOferta(monto: number | null, titulos: string[], conPromo: string): string {
    const de = monto ? ` de *${pesos(monto)}*` : '';
    if (titulos.length > 1) {
        return `Recibí tu comprobante${de}${conPromo} 📄 ¿Es para *${titulos.join('* o para *')}*? `
            + 'La escuela lo revisa y te confirma el cupo por aquí.';
    }
    return `Recibí tu comprobante${de} para *${titulos[0]}*${conPromo} 📄 La escuela lo revisa y te confirma el cupo por aquí.`;
}

/** Los mensajes de 7 días de la conversación para desempatar una oferta (entrantes de texto y salientes). Nunca lanza. */
async function conversacionParaDesempate(conversationId: string | null): Promise<{
    entrantes: string[]; salientes: { payload?: Record<string, any> | null }[]; hoy: string;
}> {
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    if (!conversationId) return { entrantes: [], salientes: [], hoy };
    try {
        const { data } = await supabase.from('whatsapp_messages')
            .select('direction, text_body, payload, created_at')
            .eq('conversation_id', conversationId)
            .gte('created_at', new Date(Date.now() - 7 * 24 * 3600_000).toISOString())
            .order('created_at', { ascending: false })
            .limit(80);
        const filas = (Array.isArray(data) ? data : []) as any[];
        return {
            entrantes: filas.filter((f) => f.direction === 'inbound' && f.text_body).map((f) => String(f.text_body)).reverse(),
            salientes: filas.filter((f) => f.direction === 'outbound'),
            hoy,
        };
    } catch {
        return { entrantes: [], salientes: [], hoy };
    }
}

/**
 * El comprobante de un prospecto coincide con el valor de una convocatoria (o con su valor con
 * la promo, dentro de la ventana): se le dice que llegó y para qué, y va a la escuela con esa
 * propuesta. NUNCA se aplica ni se aprueba solo (la oferta no es un cobro): solo deja de
 * tratarse como «el monto no corresponde a un precio de la escuela».
 */
async function prospectoDeOferta(
    p: ArgsProspecto, a: ArgsB4, lead: { id: string; nombre: string | null },
    coincide: (OfertaPorMonto & { frase?: string | null })[],
): Promise<void> {
    const monto = montoDelOcr(p.ocr);
    // (2026-12-01, Monster) El monto coincide con varias ofertas: se desempata con la conversación (la oferta que vio,
    // la que nombra, su año de nacimiento). Una lectura de los mensajes, solo en ese caso.
    if (new Set(coincide.map((c) => c.oferta.id)).size > 1) {
        coincide = desempatarOfertasPorConversacion(coincide, await conversacionParaDesempate(p.conversationId));
    }
    const titulos = [...new Set(coincide.map((c) => c.oferta.titulo))];
    const promo = coincide.find((c) => c.conPromo);
    const conPromo = promo ? ` (${promo.frase ?? `con el ${promo.pct} % de descuento de la promoción`})` : '';
    await p.responder(textoComprobanteDeOferta(monto, titulos, conPromo), 'comprobante_a_la_escuela');
    const detalle = coincide.map((c) => (c.conPromo
        ? `${c.oferta.titulo}: ${pesos(c.valor)} con la promo del ${c.pct} %`
        : `${c.oferta.titulo}: ${pesos(c.valor)}`)).join('; ');
    await cerrar(p.fila.id, 'ignored', {
        result_type: 'escalated',
        error_message: motivoConPropuesta(
            `venta_oferta_prospecto: ${lead.nombre ?? 'prospecto'} mandó ${monto ? pesos(monto) : 'un comprobante'}`
            + ` a ${p.ocr.destination ?? 'un destino sin leer'}${p.ocr.date ? ` (pago del ${p.ocr.date}${p.ocr.time ? ` ${p.ocr.time}` : ''})` : ''}`
            + `; coincide con ${detalle}`,
            `Propuesta → pagó: ${p.ocr.originName ?? 'no se leyó'} · confirmar la inscripción${titulos.length > 1 ? ' (ver a cuál)' : ''}, `
            + 'registrar el cobro del prospecto y aplicar este comprobante'),
        pregunta_ocr: huellasConLectura({ sha: a.sha, ocr: p.ocr, storagePath: p.storagePath, parentId: null }),
    });
    await pasarAPersona(p, 'comprobante_prospecto_oferta');
}

/**
 * B4 para un número sin ficha (prospecto). Con motivo esperado manda la regla
 * de `decidirConEsperado` (monto y destino exacto, o a una persona); sin
 * esperado, el lead por teléfono y el motivo por el monto, solo con destino
 * exacto. true = la fila quedó atendida; false = sigue el camino de hoy.
 */
async function atenderProspecto(p: ArgsProspecto, b4: ContextoB4): Promise<boolean> {
    const { fila, ocr } = p;
    const monto = montoDelOcr(ocr);
    let esperado = elegirEsperado(b4.esperados.filter((e) => !e.childId), monto);
    const lead = esperado?.leadId
        ? { id: esperado.leadId, nombre: null as string | null }
        : await leadPorTelefono(fila.school_id, fila.wa_phone_number);
    if (!lead) return false;
    if (esperado && !esperado.leadId) esperado = { ...esperado, leadId: lead.id };

    const a: ArgsB4 = {
        fila, parentId: null, pendientes: await pendientesDelLead(fila.school_id, lead.id),
        ocr, sha: shaDe(p.base64), storagePath: p.storagePath, responder: p.responder,
        alFallar: (motivo) => reintentar(fila, motivo, p.log), log: p.log,
    };
    const destino = await destinoExactoDelComprobante(fila.school_id, ocr);
    const precios = await preciosDeMotivos(fila.school_id, { leadId: lead.id }, {
        telefono: fila.wa_phone_number, ...(esperado ? { motivos: [esperado.motivo] } : {}),
    });

    if (esperado) {
        if (esperado.monto === null) {
            // Sin monto = cualquier precio vigente de ese motivo (la ficha de la clínica por
            // anuncio, whatsapp-anuncio-destino: el completo, el de afiliado o el abono del 50 %).
            // Primero el que coincide con el comprobante; si ninguno, el único completo.
            const delMotivo = precios.filter((x) => x.motivo === esperado!.motivo);
            const exacto = delMotivo.find((x) => mismoMonto(x.monto, monto));
            const completos = delMotivo.filter((x) => !x.esAbono);
            if (exacto) esperado = { ...esperado, monto: exacto.monto };
            else if (completos.length === 1) esperado = { ...esperado, monto: completos[0].monto };
        }
        const dec = decidirConEsperado(esperado, monto, destino, a.pendientes);
        if (dec.tipo === 'seguir') return false;
        if (dec.tipo === 'a_la_escuela') {
            await prospectoALaEscuela(p, a, `motivo_esperado_no_coincide (${dec.razon})`, esperado);
            return true;
        }
        const agenda = esperado.motivo === 'clase_prueba' ? agendaDeClasePrueba(p, lead.id, destino, esperado.monto) : undefined;
        if (dec.tipo === 'aplicar_existente') {
            await aplicarAlEsperado(a, dec.pago, esperado.id, agenda);
            return true;
        }
        const precio = precios.find((x) => x.motivo === esperado!.motivo && mismoMonto(x.monto, monto));
        if (precio && await crearYAplicar(a, [precio], { leadId: lead.id }, lead.nombre, { esperadoId: esperado.id, alAplicar: agenda })) {
            return true;
        }
        await prospectoALaEscuela(p, a, precio ? 'cobro_no_creado' : 'motivo_esperado_sin_precio', esperado);
        return true;
    }

    // Sin esperado: solo con el dinero en una cuenta general de la escuela (exacta).
    if (destino !== 'exacta') return false;
    const m = motivoPorMonto(monto, precios);
    if (m.tipo !== 'uno' && m.tipo !== 'varios') {
        // (2026-11-25) Ningún precio de la escuela: ¿es el valor de una convocatoria (o el de su promo, si el
        // comprobante es de la ventana de pago)? Entonces no es «un monto que no corresponde»: a la escuela con eso.
        const deOferta = m.tipo === 'con_cantidad' ? [] : await ofertasDelComprobante(fila, ocr, monto);
        if (deOferta.length) {
            await prospectoDeOferta(p, a, lead, deOferta);
            return true;
        }
        await prospectoSinConcepto(p, a, lead, m.tipo === 'con_cantidad' ? m : undefined);
        return true;
    }
    const elegidos = m.tipo === 'uno' ? [m.precio] : m.precios;
    // Un servicio (vacacional, clínica…) no se crea adivinando por el monto: lo decide una persona
    // (Monster 2026-11-13: $370.000 de matrícula + camisetas quedó como vacacional de 3 + 4 semanas).
    if (!sePuedeCrearSoloPorMonto(elegidos)) {
        await prospectoSinConcepto(p, a, lead);
        return true;
    }
    const conPrueba = elegidos.some((x) => x.motivo === 'clase_prueba');
    // Una combinación con la clase de prueba no agenda sola: la confirma una persona.
    const agenda: AlAplicar | undefined = !conPrueba ? undefined
        : elegidos.length === 1 ? agendaDeClasePrueba(p, lead.id, destino, elegidos[0].monto)
            : async () => { await pasarAPersona(p, 'clase_prueba_en_combinacion'); return null; };
    return crearYAplicar(a, elegidos, { leadId: lead.id }, lead.nombre, { alAplicar: agenda });
}

// ─── Venta de un servicio (frente C, 2026-11-08) ─────────────────────────────
//
// Monster, Clínica de Armadores y Atacantes (Nicolás, 08-nov): la escuela le
// pegó la ficha a mano el 04-nov; el 08 mandó el comprobante de $300.000 y el bot
// le preguntó «¿De qué deportista es este pago?» → «No encontré a ese deportista»
// (la clínica es para gente de FUERA del club). Después: un cobro de clase de
// prueba que no quería y dos fotos repetidas que terminaron en la bandeja.
//
// Ahora, si el número está comprando un servicio (venta activa de la
// conversación o un esperado vivo de un servicio), el comprobante es de ESE
// servicio: precio del tramo vigente (a la fecha del pago), de afiliado, abono ≥
// mínimo o el saldo de un abono anterior (mismo cobro). El dueño es el
// deportista de la familia o el prospecto (se crea con el nombre de quien
// asiste). Falta el nombre → se pregunta UNA vez. Repetido → «Ese comprobante ya
// lo tenemos ✅». Monto que no cuadra → a la escuela con el motivo. Nunca
// «¿de qué deportista?» ni el correo. Todo saliente lleva `venta_servicio_id`.
// El precio del cobro lo pone la base (RPC); acá solo se propone por el monto.
// Plan: docs/specs/whatsapp-ventas-de-servicio-blindaje.md §4.C.

/** La venta a la que va un comprobante: el ítem y, si lo hay, el esperado vivo de ese servicio. */
export interface VentaDelComprobante {
    item: ItemConFicha; esperado: ConceptoEsperado | null;
    /** Desde cuándo está en esa venta (de ahí se lee lo que ya escribió: la memoria de la venta). */
    desde?: string | null;
}

const esMotivoDeServicio = (m: string) => (MOTIVOS_DE_SERVICIO as readonly string[]).includes(m);

/** El responder de la venta: todo lo que sale lleva `payload.venta_servicio_id` (MARCA_VENTA). */
export function conMarcaDeVenta(responder: Responder, itemId: string): Responder {
    return (texto, paso, botones, linea, payload) => responder(texto, paso, botones, linea, { ...(payload ?? {}), [MARCA_VENTA]: itemId });
}

/**
 * ¿El número está comprando un servicio? La venta activa de la conversación
 * (whatsapp-venta-contexto: ficha pegada por la escuela, marca del bot, servicio
 * nombrado, servicio del lead) o, sin señal, un esperado vivo de un servicio
 * cuyo ítem vigente es uno solo. Lee el catálogo UNA vez; sin servicios
 * vigentes no lee nada más. Nunca lanza.
 */
async function ventaParaComprobante(
    schoolId: string, conversationId: string | null, telefono: string, esperados: ConceptoEsperado[],
    o: { familia?: boolean } = {},
): Promise<VentaDelComprobante | null> {
    try {
        const items = await serviciosDeAnuncio(schoolId);
        if (!items.length) return null;
        const deServicio = esperados.filter((e) => esMotivoDeServicio(e.motivo) && (o.familia || !e.childId));
        const { venta } = await contextoDeVenta(schoolId, conversationId, telefono, { items });
        if (venta) {
            return {
                item: venta.item, esperado: deServicio.find((e) => e.motivo === motivoDelItem(venta.item)) ?? null,
                desde: venta.desde ?? null,
            };
        }
        for (const e of deServicio) {
            const delMotivo = items.filter((it) => motivoDelItem(it) === e.motivo);
            if (delMotivo.length === 1) return { item: delMotivo[0], esperado: e };
        }
        return null;
    } catch {
        return null;
    }
}

/** El nombre del perfil de WhatsApp de la conversación (`contact_name`). Una lectura; nunca lanza. */
async function nombreDePerfilDe(conversationId: string | null): Promise<string | null> {
    if (!conversationId) return null;
    try {
        const { data } = await supabase.from('whatsapp_conversations').select('contact_name').eq('id', conversationId).maybeSingle();
        const n = (data as any)?.contact_name;
        return typeof n === 'string' && n.trim() ? n.trim() : null;
    } catch {
        return null;
    }
}

/** El id de la conversación de la fila. Una lectura; nunca lanza. */
async function conversacionDeLaFila(fila: FilaCola): Promise<string | null> {
    try {
        const { data } = await supabase.from('whatsapp_conversations')
            .select('id').eq('integration_id', fila.integration_id).eq('contact_wa_id', fila.wa_phone_number)
            .maybeSingle();
        return ((data as any)?.id as string) ?? null;
    } catch {
        return null;
    }
}

/** Dónde ya está este comprobante (misma imagen o misma referencia del banco). */
interface ComprobanteYaRecibido { paymentId: string | null; queueId: string | null; por: 'imagen' | 'referencia' }

/**
 * ¿Ya tenemos este comprobante? En un cobro de la escuela (misma imagen o misma
 * referencia), o en otra fila del contacto que espera respuesta o quedó en la
 * bandeja (≤ 7 días). Dos lecturas; nunca lanza (ante el error, no es repetido).
 */
async function comprobanteYaRecibido(
    fila: FilaCola, sha: string, ocr: { reference?: string | null } | null | undefined,
): Promise<ComprobanteYaRecibido | null> {
    const ref = String(ocr?.reference ?? '').trim();
    const refSegura = ref.length >= 4 && ref.length <= 120 ? ref : '';
    try {
        // Filtros parametrizados (como receipt-context): nada de `.or` con texto del OCR.
        // La imagen solo cuenta contra cobros vivos (un rechazo la libera para reintentar,
        // igual que el índice único parcial); la referencia, contra cualquiera
        // (`uq_payments_school_ocr_reference`).
        // Doble canal (2026-11-11): la app guarda la referencia normalizada (`receipt_reference_norm`) y el bot
        // la leída (`ocr_reference`); la misma operación por los dos canales es UN solo comprobante.
        const refNorm = refSegura ? normalizeReference(refSegura) : null;
        // (E4, auditoría 8) La norm guardada normalizada también (cualquier forma: libro, vieja con puntos, la de la app).
        const filtroNorm = refNorm ? filtroDeReferenciaGuardada(refSegura) : null;
        const [porImagen, porReferencia, porReferenciaNorm] = await Promise.all([
            supabase.from('payments').select('id')
                .eq('school_id', fila.school_id).eq('receipt_image_sha256', sha)
                .not('status', 'in', '(rejected,cancelled,failed)').limit(1),
            refSegura
                ? supabase.from('payments').select('id').eq('school_id', fila.school_id).eq('ocr_reference', refSegura).limit(1)
                : Promise.resolve({ data: [] as any[] }),
            filtroNorm
                ? supabase.from('payments').select('id').eq('school_id', fila.school_id).or(filtroNorm)
                    .not('status', 'in', '(rejected,cancelled,failed)').limit(1)
                : Promise.resolve({ data: [] as any[] }),
        ]);
        const img = Array.isArray(porImagen.data) ? (porImagen.data[0] as any) : null;
        if (img?.id) return { paymentId: img.id, queueId: null, por: 'imagen' };
        const conRef = Array.isArray(porReferencia.data) ? (porReferencia.data[0] as any) : null;
        if (conRef?.id) return { paymentId: conRef.id, queueId: null, por: 'referencia' };
        const conNorm = Array.isArray(porReferenciaNorm.data) ? (porReferenciaNorm.data[0] as any) : null;
        if (conNorm?.id) return { paymentId: conNorm.id, queueId: null, por: 'referencia' };
        // (M5, auditoría 9) Si la consulta por la norma falló, no es «no usado» en silencio: queda en el log, y el veredicto
        // al estampar (`buildVerdictContext`) la vuelve a consultar y, si vuelve a fallar, va a revisión (nunca verde).
        if ((porReferenciaNorm as any).error) {
            console.warn('[wa-queue] comprobanteYaRecibido: no se pudo verificar la referencia normalizada', { queueId: fila.id, error: (porReferenciaNorm as any).error?.message });
        }
    } catch { /* sigue con la cola */ }
    try {
        const { data } = await supabase.from('whatsapp_inbound_queue')
            .select('id, status, result_type, result_ref_id, sha:pregunta_ocr->>sha, ref:pregunta_ocr->ocr->>reference')
            .eq('integration_id', fila.integration_id).eq('wa_phone_number', fila.wa_phone_number)
            .neq('id', fila.id).in('status', ['waiting_user', 'ignored', 'done'])
            .gte('created_at', new Date(Date.now() - DIAS_COMPROBANTE_REPETIDO * 24 * 3600_000).toISOString())
            .limit(30);
        for (const f of (Array.isArray(data) ? data : []) as any[]) {
            const vivo = f.status === 'waiting_user' || f.result_type === 'escalated' || f.result_type === 'payment_receipt';
            if (!vivo) continue;
            if (f.sha && f.sha === sha) return { paymentId: f.result_ref_id ?? null, queueId: f.id, por: 'imagen' };
            if (refSegura && f.ref && String(f.ref).trim() === refSegura) {
                return { paymentId: f.result_ref_id ?? null, queueId: f.id, por: 'referencia' };
            }
        }
    } catch { /* sin la cola: no es repetido */ }
    return null;
}

/**
 * (I-8, 2026-11-27) TODOS los textos que recibe la familia cuando el comprobante lo aprobó la REGLA de
 * auto-aprobación de la escuela (no una persona). Juntos a propósito: la regla del proyecto es «recibido, nunca
 * aprobado» y producto puede decidir cambiarlos (p. ej. quitar «✅ (la escuela lo validó)»). Cambiarlos aquí los
 * cambia en los cuatro caminos: cobro, abono, venta de un servicio (y su saldo) y comprobante ligado por el nombre.
 */
export const TEXTOS_AUTO_APROBACION = {
    /** La marca de validado. */
    validado: '✅ (la escuela lo validó)',
    /** Solo cuando lo vendido es un cupo (clínica, vacacional, torneo…): nunca en una mensualidad ni un artículo. */
    cupoConfirmado: 'Tu cupo está confirmado.',
    cobro: (valor: string, destino: string) => `Recibí tu comprobante${valor} y quedó registrado en ${destino} ✅ (la escuela lo validó).`,
    abono: (valor: string, destino: string) =>
        `Recibí tu comprobante${valor} y quedó registrado como *abono* a ${destino} (la escuela lo validó). Todavía queda saldo de ese cobro.`,
    venta: (valor: string, paraQuien: string, deCupo: boolean) =>
        `Recibí tu comprobante${valor} ${paraQuien} y quedó registrado ✅ (la escuela lo validó).${deCupo ? ' Tu cupo está confirmado.' : ''}`,
    saldoDeVenta: (valor: string, paraQuien: string, total: string, deCupo: boolean) =>
        `Recibí el saldo${valor} ${paraQuien} y quedó registrado ✅ (la escuela lo validó): completaste *${total}*.${deCupo ? ' Tu cupo está confirmado.' : ''}`,
    porNombre: (valor: string) => `Recibí tu comprobante${valor} y quedó registrado ✅ (la escuela lo validó). Gracias.`,
} as const;

/** ¿Lo vendido es un cupo? Un artículo (uniforme, camiseta) o una rifa no lo son. Pura. */
export function esVentaDeCupo(servicio: string): boolean {
    const c = conceptoNombrado(servicio);
    return c !== 'uniforme' && c !== 'rifa';
}

/** «de la *Clínica…*» / «del *Torneo…*» / «de *Copa X*». Pura. */
const delServicio = (servicio: string) => paraElServicio(servicio).replace(/^para el /, 'del ').replace(/^para /, 'de ');

/**
 * Lo que se le dice a quien pagó un servicio. Pura.
 * «Recibí tu comprobante de *$300.000* para la *Clínica…* a nombre de *Nicolás
 * Cubides Ávila*. La escuela lo valida y te confirma el cupo por aquí.»
 */
export function textoVentaRecibida(e: {
    monto: number | null; servicio: string; nombre: string | null;
    abono?: { queda: number; total: number } | null; saldo?: { total: number } | null; aprobado?: boolean;
}): string {
    const valor = e.monto ? ` de *${pesos(e.monto)}*` : '';
    const para = paraElServicio(e.servicio);
    const aNombre = e.nombre ? ` a nombre de *${e.nombre}*` : '';
    // (I-8) «Tu cupo está confirmado» solo si lo vendido es un cupo (clínica, vacacional, torneo…), no un artículo.
    const deCupo = esVentaDeCupo(e.servicio);
    if (e.aprobado && e.saldo) {
        // El saldo completa un abono que ya recibió el link: no se repite.
        return TEXTOS_AUTO_APROBACION.saldoDeVenta(valor, `${para}${aNombre}`, pesos(e.saldo.total), deCupo);
    }
    if (e.aprobado) {
        // Pago completo o abono aprobado por la escuela: la invitación al grupo del servicio, si lo tiene.
        const grupo = grupoDelServicio(e.servicio);
        return TEXTOS_AUTO_APROBACION.venta(valor, `${para}${aNombre}`, deCupo) + (grupo ? `\n\n${textoGrupo(grupo)}` : '');
    }
    const cierre = 'La escuela lo valida y te confirma el cupo por aquí.';
    if (e.abono) {
        const queda = e.abono.queda > 0 ? ` Quedan *${pesos(e.abono.queda)}* para completar *${pesos(e.abono.total)}*.` : '';
        return `Recibí tu abono${valor} ${para}${aNombre}.${queda} ${cierre}`;
    }
    if (e.saldo) return `Recibí el saldo${valor} ${para}${aNombre}: con esto completas *${pesos(e.saldo.total)}*. ${cierre}`;
    return `Recibí tu comprobante${valor} ${para}${aNombre}. ${cierre}`;
}

/**
 * El monto es el valor de afiliado de la venta y el número no está reconocido como afiliado (2026-11-18). Pura.
 * «Recibí tu comprobante de *$120.000* 📄 Ese es el valor de afiliado de *…2 semanas*; la escuela confirma que ya
 * entrenas en el club y te confirma el cupo por aquí.»
 */
export function textoVentaAfiliadoSinVerificar(monto: number, etiqueta: string): string {
    return `Recibí tu comprobante de *${pesos(monto)}* 📄 Ese es el valor de afiliado de *${etiqueta}*; `
        + 'la escuela confirma que ya entrenas en el club y te confirma el cupo por aquí.';
}

/** «*$300.000* o el abono de *$150.000*» (o las opciones). Pura. */
function valoresDelServicio(precios: number[], minimo: number | null): string {
    const unicos = [...new Set(precios.filter((p) => p > 0))];
    if (!unicos.length) return '';
    const lista = unicos.map((p) => `*${pesos(p)}*`);
    const base = lista.length > 1 ? `${lista.slice(0, -1).join(', ')} o ${lista[lista.length - 1]}` : lista[0];
    return minimo ? `${base} o el abono de *${pesos(minimo)}*` : base;
}

/** «Recibí tu comprobante de *$15.000* 📄 No coincide con el valor de la *Clínica…* (*$300.000* o el abono de *$150.000*); …» Pura. */
export function textoVentaNoCuadra(monto: number, servicio: string, precios: number[], minimo: number | null): string {
    const valores = valoresDelServicio(precios, minimo);
    return `Recibí tu comprobante de *${pesos(monto)}* 📄 No coincide con el valor ${delServicio(servicio)}`
        + `${valores ? ` (${valores})` : ''}; la escuela lo revisa y te confirma por aquí.`;
}

/** Todo lo que necesita la venta para crear y aplicar, sin depender de cómo llegó la fila. */
interface ArgsVenta {
    fila: FilaCola;
    /** null: se lee si hace falta avisar a la escuela. */
    wa: WhatsAppIntegration | null;
    conversationId: string | null;
    /** Ya con la marca de la venta (`conMarcaDeVenta`). */
    responder: Responder;
    ocr: Awaited<ReturnType<typeof extractReceipt>>;
    sha: string;
    storagePath: string;
    venta: VentaDelComprobante;
    /** Interruptor de la escuela (`wa_cobro_desde_comprobante`): apagado, no se crea ningún cobro. */
    cobroActivo: boolean;
    /** Familia del club (con cuenta o por la ficha). null = prospecto (número sin ficha). */
    familia: { parentId: string | null; llaves?: LlavesDeFicha; pendientes: PagoPendiente[] } | null;
    /** El nombre de quien asiste, si ya se sabe (la respuesta a la pregunta). */
    nombre?: string | null;
    /** Lo que escribió alrededor del archivo (sin el pie): el nombre puede venir ahí, con una marca. */
    textos?: (string | null | undefined)[];
    alFallar: (motivo: string) => Promise<void>;
    log?: Logger;
    /** La respuesta a la pregunta del nombre: lo repetido ya se revisó antes de preguntar. */
    sinRevisarRepetido?: boolean;
    /** (2026-11-16) Lo que ya se sabía de quien asiste al preguntar + lo que contestó (viaja en la fila). */
    registroPrevio?: DatosDeRegistro | null;
    /** Contestó «Es para otra persona»: los datos de la ficha no son de quien asiste esta vez. */
    otraPersona?: boolean;
    /** Contestó «Sí» a «¿Es para X, como la vez pasada?»: no se vuelve a preguntar. */
    confirmado?: boolean;
    /** Lo que se sabe de quien asiste (lo llena `atenderComprobanteDeVenta`): va en la propuesta de la bandeja. */
    registro?: DatosDeRegistro | null;
    /** (2026-11-16) La opción que la persona eligió en la conversación (vacacional), si el comprobante la acompaña. */
    opcionDicha?: OpcionDicha | null;
}

/** La opción elegida del servicio que dejó el agente de la venta en el payload del saliente `venta_servicio_opcion`. */
export interface OpcionDicha {
    clave: string; etiqueta: string; precio: number | null; fechas: string | null;
    /** El monto leído es el precio de esa opción (±$1). */
    coincide: boolean;
}

/** Lo ya decidido de una venta: dueño, nombre y lo que dice el monto. */
interface PlanDeVenta {
    v: ArgsVenta;
    dueno: DuenoDelCobro;
    nombre: string;
    monto: number;
    afiliado: boolean;
}

const contextoDeVentaParaAplicar = (v: ArgsVenta): ContextoAplicacion => ({
    queueId: v.fila.id, schoolId: v.fila.school_id, parentId: v.familia?.parentId ?? null, storagePath: v.storagePath,
    sha: v.sha, ocr: v.ocr, responder: v.responder, alFallar: v.alFallar, log: v.log,
});

/** Quién pagó y quién asiste, para la propuesta de la bandeja. Pura. */
const propuestaDeVenta = (v: ArgsVenta, nombre: string | null, accion: string) =>
    `Propuesta → pagó: ${v.ocr.originName ?? 'no se leyó'} · asiste: ${asistenteParaLaEscuela(v, nombre)}`
    + `${v.ocr.date ? ` · fecha del pago: ${v.ocr.date}` : ''}${notaDeOpcion(v.opcionDicha, montoDelOcr(v.ocr))} · ${accion}`;

/**
 * (2026-11-16) « · eligió Semana 1 y 2 ($250.000) · fechas dichas: «del 1 al 12 de diciembre»», o la discrepancia («eligió X
 * ($P) pero el comprobante es de $M»). Vacío sin opción. Pura.
 */
export function notaDeOpcion(o: OpcionDicha | null | undefined, monto: number | null): string {
    if (!o) return '';
    const precio = o.precio !== null ? ` (${pesos(o.precio)})` : '';
    const fechas = o.fechas ? ` · fechas dichas: «${o.fechas.replace(/\s+/g, ' ').replace(/\|/g, '/').slice(0, 120)}»` : '';
    const discrepancia = !o.coincide && monto !== null ? ` pero el comprobante es de ${pesos(monto)}: revisar cuál es` : '';
    return ` · eligió ${o.etiqueta}${precio}${discrepancia}${fechas}`;
}

/**
 * Quien asiste, con lo que se sabe y lo que falta («Gabriela Covaleda García · 13 años (sin fecha) · falta: fecha de
 * nacimiento»). Sin datos de registro, el nombre como siempre. Los datos solo si son de ESA persona. Pura.
 */
function asistenteParaLaEscuela(v: ArgsVenta, nombre: string | null): string {
    const r = v.registro ?? null;
    if (!r || !hayRegistro(r)) return nombre ?? 'sin nombre';
    if (nombre && r.nombre && !mismaPersona(nombre, r.nombre)) return nombre;
    return resumenDeAsistente({ ...r, nombre: nombre ?? r.nombre }, hoyBogota());
}

/**
 * La venta no se pudo cerrar sola: a la escuela con el motivo (bandeja de
 * comprobantes + buzón) y a la persona UNA respuesta (`texto`; null = ninguna).
 */
async function ventaALaEscuela(v: ArgsVenta, e: {
    codigo: string; detalle: string; propuesta: string; texto: string | null;
    /** Largo máximo del `error_message` (500 por defecto; el aviso de abonos explica más y pide 900). */
    max?: number;
}): Promise<void> {
    if (e.texto) await v.responder(e.texto, 'venta_comprobante_a_la_escuela');
    await cerrar(v.fila.id, 'ignored', {
        result_type: 'escalated',
        matched_parent_id: v.familia?.parentId ?? null,
        error_message: motivoConPropuesta(`${e.codigo}: ${e.detalle}`, e.propuesta, e.max),
        pregunta_ocr: huellasConLectura({ sha: v.sha, ocr: v.ocr, storagePath: v.storagePath, parentId: v.familia?.parentId ?? null }),
    });
    await abrirParaLaEscuela(v.fila, v.wa, v.conversationId, 'venta_comprobante_a_la_escuela', v.log);
    v.log?.info?.({ queueId: v.fila.id, codigo: e.codigo, item: v.venta.item.id }, '[wa-queue] venta: a la escuela');
}

/** Días hacia atrás en los que otro comprobante del mismo contacto para el mismo servicio cuenta como parte del abono. */
const DIAS_ABONOS_SUMABLES = 15;

/**
 * (2026-11-16, Monster, clínica) Los comprobantes ANTERIORES del mismo contacto para ESTE servicio que cerraron
 * `venta_monto_no_cuadra` y siguen abiertos en la bandeja (en días distintos también): las posibles partes de un abono.
 * Del más viejo al más nuevo. UNA lectura; nunca lanza.
 */
async function abonosPreviosDeVenta(fila: FilaCola, servicio: string): Promise<PagoPrevioDeServicio[]> {
    try {
        const { data } = await supabase.from('whatsapp_inbound_queue')
            .select('id, error_message, created_at, monto:pregunta_ocr->ocr->>amount, fecha:pregunta_ocr->ocr->>date')
            .eq('integration_id', fila.integration_id).eq('wa_phone_number', fila.wa_phone_number)
            .neq('id', fila.id).eq('status', 'ignored')
            .gte('created_at', new Date(Date.now() - DIAS_ABONOS_SUMABLES * 24 * 3600_000).toISOString())
            .order('created_at', { ascending: true })
            .limit(30);
        return ((Array.isArray(data) ? data : []) as any[])
            .filter((f) => String(f.error_message ?? '').startsWith('venta_monto_no_cuadra') && String(f.error_message).includes(servicio))
            .map((f) => ({
                id: String(f.id), monto: Number(f.monto),
                fecha: /^\d{4}-\d{2}-\d{2}/.test(String(f.fecha ?? '')) ? String(f.fecha).slice(0, 10) : (String(f.created_at ?? '').slice(0, 10) || null),
            }))
            .filter((f) => Number.isFinite(f.monto) && f.monto > 0);
    } catch {
        return [];
    }
}

/**
 * El monto no es del servicio: a la escuela, y a la persona el valor que sí es. La bandeja además explica POR QUÉ
 * (los dos mínimos —de afiliado y de no afiliado— vigentes en la fecha del pago y el `saldo_hasta`), propone sumar el
 * cobro previo parcial del mismo contacto y, si lo que mandó antes (en otro día) más esto alcanza el mínimo, propone la
 * suma como abono. Nunca aplica nada solo y no cambia el precio que decide la RPC.
 */
async function ventaMontoNoCuadra(
    v: ArgsVenta, monto: number, precios: number[], minimo: number | null, nombre: string | null, por = 'catálogo',
    o: { previo?: CobroPrevioDeServicio | null; afiliado?: boolean; afiliadoCoincide?: { etiqueta: string; monto: number } | null } = {},
): Promise<void> {
    const item = v.venta.item;
    // El monto es el valor de afiliado de la ficha y el número no figura como afiliado: se reconoce la venta (también
    // cuando la RPC lo devolvió como `monto_no_coincide`, que es por donde entra quien eligió la opción).
    const afiliadoCoincide = o.afiliado === true ? null : (o.afiliadoCoincide ?? valorDeAfiliadoQueCoincide(item as any, monto));
    if (afiliadoCoincide) {
        await ventaALaEscuela(v, {
            codigo: 'venta_afiliado_sin_verificar',
            detalle: `comprobante de ${pesos(monto)} para ${item.name}: es el valor de afiliado de «${afiliadoCoincide.etiqueta}» pero el número no figura como afiliado (la base cobraría el de lista)`,
            propuesta: propuestaDeVenta(v, nombre, 'verificar si ya entrena en el club; si lo es, crear el cobro con el valor de afiliado y aplicar este comprobante'),
            texto: textoVentaAfiliadoSinVerificar(monto, afiliadoCoincide.etiqueta),
        });
        return;
    }
    const servicio = item.name;
    const valores = precios.length ? precios.map((p) => pesos(p)).join(' / ') : 'sin precio';
    const hoy = hoyBogota();
    // Lo de más abajo solo se lee para explicar; si algo falla, sale lo de siempre.
    let explica = '';
    const propuestas: string[] = [];
    let texto = textoVentaNoCuadra(monto, servicio, precios, minimo);
    try {
        const fechaPago = fechaDePagoParaPrecio(v.ocr.date, hoy);
        const saldoHasta = await saldoHastaDelItem(v.fila.school_id, item.id);
        explica = textoMinimosEnFecha(minimosEnFecha(item, fechaPago), saldoHasta, hoy);
        if (o.previo) {
            const p = propuestaDeCobroPrevio({ previo: o.previo, monto });
            if (p) propuestas.push(p);
        }
        const previos = await abonosPreviosDeVenta(v.fila, servicio);
        if (previos.length) {
            const fechas = [...previos.map((p) => p.fecha), fechaPago ?? hoy].filter(Boolean) as string[];
            const primera = fechaDePagoParaPrecio([...fechas].sort()[0], hoy) ?? hoy;
            const suma = sumaDeAbonosDeServicio({
                previos, monto, minimosPrimera: minimosEnFecha(item, primera === hoy ? null : primera),
                afiliado: o.afiliado === true ? true : null,
            });
            if (suma) {
                propuestas.push(propuestaSumaDeAbonos(suma, servicio));
                texto = textoSumaDeAbonos(monto, suma, delServicio(servicio));
            }
        }
    } catch { /* sin explicación extra */ }
    await ventaALaEscuela(v, {
        codigo: 'venta_monto_no_cuadra',
        detalle: `comprobante de ${pesos(monto)} para ${servicio}; el valor de hoy es ${valores}`
            + `${minimo ? ` (abono mínimo ${pesos(minimo)})` : ''} según ${por}${explica ? ` · ${explica}` : ''}`,
        propuesta: [propuestaDeVenta(v, nombre, 'revisar a qué corresponde antes de aplicarlo'), ...propuestas].join(' · '),
        texto,
        max: 900,
    });
}

/** El comprobante se aplica (o se crea su cobro): la respuesta con sabor de venta. */
function alAplicarVenta(servicio: string, e: Omit<Parameters<typeof textoVentaRecibida>[0], 'servicio' | 'aprobado'>): AlAplicar {
    return async ({ action }) => (action === 'rejected'
        ? null
        : { texto: textoVentaRecibida({ ...e, servicio, aprobado: action === 'approved' }), paso: 'venta_comprobante_recibido' });
}

/**
 * Crea el cobro del servicio con la RPC (el precio lo pone la base) y le aplica
 * el comprobante. Un abono queda en revisión (nunca se aprueba solo). Si la base
 * dice que el dueño ya tiene ese cobro, se mira si el monto es su saldo.
 */
async function crearCobroDeVenta(plan: PlanDeVenta, precio: PrecioDeMotivo): Promise<void> {
    const { v, dueno, nombre, monto } = plan;
    const { item, esperado } = v.venta;
    const concepto = conceptoDelCobroCreado({ etiqueta: precio.etiqueta, motivo: precio.motivo }, nombre);
    const r = await crearCobroDesdeComprobante({
        schoolId: v.fila.school_id, queueId: v.fila.id, categoria: precio.motivo, monto,
        fuente: 'tournament_item', fuenteId: item.id, ...dueno, concepto,
        conceptoEsperadoId: esperado?.id ?? null, opcion: precio.opcion ?? null, telefono: v.fila.wa_phone_number,
    });
    if (!r.ok) {
        v.log?.warn?.({ queueId: v.fila.id, codigo: r.codigo, item: item.id }, '[wa-queue] venta: la base no creó el cobro');
        if (r.codigo === 'ya_tiene_cobro' && r.paymentId) {
            const previo = await cobroDeServicioPorId(v.fila.school_id, r.paymentId);
            const otra = previo
                ? decidirMontoDeVenta(monto, item, { afiliado: plan.afiliado, fechaPago: v.ocr.date ?? null, previo, abiertos: [] })
                : null;
            if (otra && otra.tipo !== 'completo' && otra.tipo !== 'abono') {
                await ejecutarVenta(plan, otra);
                return;
            }
            await ventaALaEscuela(v, {
                codigo: 'venta_ya_tiene_cobro',
                detalle: `${nombre} ya tiene el cobro de ${item.name} (${r.paymentId}); llegó otro comprobante de ${pesos(monto)}`,
                propuesta: propuestaDeVenta(v, nombre, '¿es un segundo cupo (otra persona) o un pago repetido? registrarlo a mano'),
                texto: textoVentaRecibida({ monto, servicio: item.name, nombre }),
            });
            return;
        }
        if (r.codigo === 'monto_no_coincide') {
            await ventaMontoNoCuadra(v, monto, r.precio ? [r.precio] : [], r.abonoMinimo ?? null, nombre, 'la base', { afiliado: plan.afiliado });
            return;
        }
        await ventaALaEscuela(v, {
            codigo: r.codigo === 'sin_cupos' ? 'venta_sin_cupos' : 'venta_cobro_no_creado',
            // (Libro de comprobantes) La base se negó a acreditar el comprobante: el texto claro para la escuela.
            detalle: `${item.name} · ${pesos(monto)} · ${r.codigo in TEXTO_DEL_LIBRO ? TEXTO_DEL_LIBRO[r.codigo as CodigoDelLibro] : `la base respondió ${r.codigo}`}`,
            propuesta: propuestaDeVenta(v, nombre, 'crear el cobro del servicio y aplicar este comprobante'),
            texto: r.codigo === 'sin_cupos'
                ? `Recibí tu comprobante de *${pesos(monto)}* ${paraElServicio(item.name)} 📄 Los cupos ya se llenaron, así que la escuela lo revisa y te confirma por aquí.`
                : textoVentaRecibida({ monto, servicio: item.name, nombre }),
        });
        return;
    }
    const pago: PagoPendiente = {
        id: r.paymentId, amount: r.precio, concept: r.concepto ?? concepto, due_date: hoyBogota(),
        child_id: dueno.childId ?? null, atleta: nombre, categoria: precio.motivo,
    };
    const res = await aplicarComprobante(contextoDeVentaParaAplicar(v), pago, [], {
        ...(r.esAbono ? {
            soloRevision: true, esperado: monto,
            motivo: `abono_en_revision: ${item.name} — abono de ${pesos(monto)} de ${pesos(r.precio)} para separar el cupo (cobro creado por el asistente)${notaDeOpcion(v.opcionDicha, monto)}`,
        } : v.opcionDicha ? { motivo: `opcion_elegida:${notaDeOpcion(v.opcionDicha, monto).replace(/^ · /, ' ')}` } : {}),
        linea: { monto, motivo: item.name, atleta: nombre, paymentId: pago.id, nuevo: true },
        para: item.name.toLowerCase(),
        alAplicar: alAplicarVenta(item.name, {
            monto, nombre, abono: r.esAbono ? { queda: Math.max(0, r.precio - monto), total: r.precio } : null,
        }),
    });
    if (!res.ok && res.duplicado) await anularCobroCreado(pago.id);
    if (res.ok && esperado) await consumirEsperado(esperado.id, pago.id, v.fila.id);
    v.log?.info?.({ queueId: v.fila.id, paymentId: pago.id, abono: r.esAbono, item: item.id }, '[wa-queue] venta: cobro del servicio creado');
}

/** Lleva a cabo lo que dijo el monto (con el dueño y el nombre ya resueltos). */
async function ejecutarVenta(plan: PlanDeVenta, d: MontoDeVenta): Promise<void> {
    const { v, nombre, monto } = plan;
    const { item } = v.venta;
    const servicio = item.name;
    const comoPago = (p: { id: string; amount: number; concept: string | null; childId: string | null }): PagoPendiente => ({
        id: p.id, amount: p.amount, concept: p.concept, due_date: hoyBogota(), child_id: p.childId,
        atleta: nombre, categoria: motivoDelItem(item),
    });
    switch (d.tipo) {
        case 'completo':
        case 'abono':
            await crearCobroDeVenta(plan, d.precio);
            return;
        case 'saldo':
            // El abono ya está aprobado: el saldo va al MISMO cobro (estados 'partial') y pasa por
            // la evaluación de siempre, igual que el saldo por el enlace /p/:token (esperado = saldo).
            await aplicarComprobante(contextoDeVentaParaAplicar(v), comoPago(d.previo), [], {
                esperado: d.saldo, estados: ['partial'],
                motivo: `saldo_de_abono: ${servicio} — saldo de ${pesos(d.saldo)} del cobro de ${pesos(d.previo.amount)} (${nombre})`,
                linea: { monto, motivo: servicio, atleta: nombre, paymentId: d.previo.id, nuevo: false },
                alAplicar: alAplicarVenta(servicio, { monto, nombre, saldo: { total: d.previo.amount } }),
            });
            return;
        case 'aplicar_previo':
            await aplicarComprobante(contextoDeVentaParaAplicar(v), comoPago(d.previo), [], {
                ...(d.esAbono ? {
                    soloRevision: true, esperado: monto,
                    motivo: `abono_en_revision: ${servicio} — abono de ${pesos(monto)} de ${pesos(d.previo.amount)} (${nombre})`,
                } : {}),
                linea: { monto, motivo: servicio, atleta: nombre, paymentId: d.previo.id, nuevo: false },
                alAplicar: alAplicarVenta(servicio, {
                    monto, nombre, abono: d.esAbono ? { queda: Math.max(0, d.previo.amount - monto), total: d.previo.amount } : null,
                }),
            });
            return;
        case 'saldo_en_revision':
            await ventaALaEscuela(v, {
                codigo: 'venta_saldo_con_abono_en_revision',
                detalle: `saldo de ${pesos(d.saldo)} de ${servicio} (${nombre}); el abono anterior del cobro ${d.previo.id} sigue en revisión`,
                propuesta: propuestaDeVenta(v, nombre, `aprobar el abono y aplicar este comprobante como saldo del mismo cobro`),
                texto: textoVentaRecibida({ monto, servicio, nombre, saldo: { total: d.previo.amount } }),
            });
            return;
        case 'ya_tiene_cobro':
            await ventaALaEscuela(v, {
                codigo: 'venta_ya_tiene_cobro',
                detalle: `${nombre} ya tiene el cobro de ${servicio} (${d.previo.id}, ${d.previo.status}); llegó otro comprobante de ${pesos(monto)}`,
                propuesta: propuestaDeVenta(v, nombre, '¿es un segundo cupo (otra persona) o un pago repetido? registrarlo a mano'),
                texto: textoVentaRecibida({ monto, servicio, nombre }),
            });
            return;
        case 'tramo_anterior':
            // La RPC cobra el precio de HOY; el comprobante es del precio del día del pago.
            // Hasta que la RPC reciba la fecha del pago, lo registra una persona (nunca un
            // cobro de $350.000 que deje «debiendo» $50.000 a quien pagó la preventa).
            await ventaALaEscuela(v, {
                codigo: 'venta_tramo_por_fecha_de_pago',
                detalle: `${pesos(monto)} pagados el ${d.fecha} para ${servicio}${d.esAbono ? ' (abono)' : ''}: era el valor de ese día `
                    + `(${pesos(d.precioDeEseDia)})${d.precioHoy ? `; hoy es ${pesos(d.precioHoy)}` : ''}`,
                propuesta: propuestaDeVenta(v, nombre, `crear el cobro por ${pesos(d.precioDeEseDia)} y aplicar este comprobante`),
                texto: textoVentaRecibida({ monto, servicio, nombre }),
            });
            return;
        default:
            await ventaMontoNoCuadra(v, monto, d.tipo === 'no_cuadra' ? d.precios : [], d.tipo === 'no_cuadra' ? d.minimo : null, nombre, 'catálogo', { afiliado: plan.afiliado, afiliadoCoincide: d.tipo === 'no_cuadra' ? d.afiliadoCoincide : null });
    }
}

/**
 * (2026-11-16) La opción elegida en la conversación: el último saliente (48 h) del chat que trae `opcion_elegida` en el
 * payload (paso `venta_servicio_opcion`). Solo se lee si el servicio tiene opciones. `coincide`: el monto leído es el
 * precio de esa opción (±$1). Una lectura; nunca lanza.
 */
async function opcionElegidaDeLaVenta(
    conversationId: string | null, item: ItemConFicha, monto: number, afiliado: boolean,
): Promise<OpcionDicha | null> {
    if (!conversationId || !opcionesDelItem(item as any).length) return null;
    try {
        const { data } = await supabase.from('whatsapp_messages')
            .select('payload, created_at')
            .eq('conversation_id', conversationId).eq('direction', 'outbound')
            .gte('created_at', new Date(Date.now() - 48 * 3600_000).toISOString())
            .order('created_at', { ascending: false })
            .limit(10);
        const p = ((Array.isArray(data) ? data : []) as any[]).map((m) => m?.payload)
            .find((x) => x && typeof x.opcion_elegida === 'string' && x.opcion_elegida);
        if (!p) return null;
        const op = opcionesDelItem(item as any).find((o) => o.clave === p.opcion_elegida);
        if (!op) return null;
        const delPayload = Number(p.opcion_precio);
        const delCatalogo = preciosDeServicios([item as any], { afiliado }).find((x) => x.opcion === op.clave && !x.esAbono)?.monto ?? null;
        const precio = Number.isFinite(delPayload) && delPayload > 0 ? delPayload : delCatalogo;
        return {
            clave: op.clave, etiqueta: typeof p.opcion_etiqueta === 'string' && p.opcion_etiqueta ? p.opcion_etiqueta : op.etiqueta,
            precio, fechas: typeof p.fechas_dichas === 'string' && p.fechas_dichas.trim() ? p.fechas_dichas.trim() : null,
            coincide: precio !== null && mismoMonto(precio, monto),
        };
    } catch {
        return null;
    }
}

/**
 * (2026-11-16) La opción que la persona eligió gana sobre la que deduce el monto: entre varias que valen lo mismo
 * (`ambiguo`), o cuando el monto cuadraba con OTRA opción o con ninguna. No toca un abono, un saldo ni un cobro previo,
 * y no cambia el precio que decide la RPC. Pura.
 */
export function preferirOpcionElegida(decision: MontoDeVenta, item: ItemConFicha, o: OpcionDicha, afiliado: boolean): MontoDeVenta {
    const elegida = (precios: PrecioDeMotivo[]) => precios.find((p) => p.opcion === o.clave && !p.esAbono);
    if (decision.tipo === 'ambiguo') {
        const p = elegida(decision.precios);
        return p ? { tipo: 'completo', precio: p } : decision;
    }
    const sinElegir = decision.tipo === 'no_cuadra' || (decision.tipo === 'completo' && decision.precio.opcion !== o.clave);
    if (!sinElegir || o.precio === null) return decision;
    const delCatalogo = elegida(preciosDeServicios([item as any], { afiliado }));
    const precio: PrecioDeMotivo = delCatalogo
        ? { ...delCatalogo, monto: o.precio }
        : {
            motivo: motivoDelItem(item), monto: o.precio, fuente: 'tournament_item', fuenteId: item.id,
            etiqueta: `${item.name} — ${o.etiqueta}`, opcion: o.clave,
        };
    return { tipo: 'completo', precio };
}

/**
 * (2026-11-16) Dos nombres en el pie o la nota de la foto: se pregunta UNA vez de quién es el comprobante (o si son dos
 * cupos) y la fila queda esperando; la respuesta la lee `resolverRespuestaDeAsistente` (`venta.variosNombres`). Con la
 * escuela en el chat (no se le escribe) va a la bandeja como acción con los dos nombres.
 */
async function preguntarVariosNombres(
    v: ArgsVenta, monto: number, lead: LeadDeVenta | null, varios: string[],
): Promise<boolean> {
    const { item, esperado } = v.venta;
    let salida: SalidaDePregunta;
    if (!(await yaSalioElPaso(v.conversationId, PASO_PREGUNTA_ASISTENTE))) {
        salida = await v.responder(textoVariosAsistentes(varios, { pagado: true }), PASO_PREGUNTA_ASISTENTE,
            undefined, undefined, { asistentes_dichos: varios }) as SalidaDePregunta;
        if (salida?.silenciado) {
            await ventaALaEscuela(v, {
                codigo: 'venta_varios_nombres',
                detalle: `comprobante de ${pesos(monto)} para ${item.name}; el pie o la nota nombran a ${varios.join(' y ')} (la escuela está en el chat)`,
                propuesta: propuestaDeVenta(v, null, 'confirmar de quién es (o si son dos cupos), crear el cobro del servicio y aplicar este comprobante'),
                texto: null,
            });
            return true;
        }
    }
    await esperarAlUsuario(v.fila.id, {
        opciones: [], ocr: v.ocr, sha: v.sha, storagePath: v.storagePath, parentId: null, tipo: 'asistente_servicio',
        venta: {
            itemId: item.id, itemNombre: item.name, esperadoId: esperado?.id ?? null,
            leadId: lead?.id ?? null, conversationId: v.conversationId, variosNombres: varios,
            ...(v.registro && hayRegistro(v.registro) ? { registro: v.registro } : {}),
        },
        enFila: salida?.enFila,
    });
    v.log?.info?.({ queueId: v.fila.id, item: item.id, nombres: varios.length }, '[wa-queue] venta: dos nombres en el pie, se preguntó de quién es');
    return true;
}

/**
 * Falta el nombre de quien asiste: se pregunta UNA vez (si ya salió, esta fila
 * espera la misma respuesta) y la fila queda esperando. Con la conversación
 * tomada por la escuela (no se le escribe) va a la bandeja con lo que falta.
 */
async function preguntarNombreDeAsistente(
    v: ArgsVenta, monto: number, lead: LeadDeVenta | null, registro: DatosDeRegistro | null = null,
): Promise<boolean> {
    const { item, esperado } = v.venta;
    const hoy = hoyBogota();
    // (2026-11-16) Se pide SOLO lo que falta, en un mensaje: lo que ya se sabe (ficha, nota del comprobante, lo
    // que escribió en la venta) viaja en la fila y se une con la respuesta.
    const sabido = registro ?? SIN_REGISTRO;
    let salida: SalidaDePregunta;
    if (!(await yaSalioElPaso(v.conversationId, PASO_PREGUNTA_ASISTENTE))) {
        salida = await v.responder(preguntaDeDatosDeServicio(monto, item.name, sabido, hoy), PASO_PREGUNTA_ASISTENTE,
            undefined, undefined, { faltan_datos: faltantesDe(sabido, hoy) }) as SalidaDePregunta;
        if (salida?.silenciado) {
            await ventaALaEscuela({ ...v, registro: sabido }, {
                codigo: 'venta_falta_nombre',
                detalle: `comprobante de ${pesos(monto)} para ${item.name}; falta el nombre de quien asiste (la escuela está en el chat)`,
                propuesta: propuestaDeVenta({ ...v, registro: sabido }, null, 'pedir el nombre, crear el cobro del servicio y aplicar este comprobante'),
                texto: null,
            });
            return true;
        }
    }
    await esperarAlUsuario(v.fila.id, {
        opciones: [], ocr: v.ocr, sha: v.sha, storagePath: v.storagePath, parentId: null, tipo: 'asistente_servicio',
        venta: {
            itemId: item.id, itemNombre: item.name, esperadoId: esperado?.id ?? null,
            leadId: lead?.id ?? null, conversationId: v.conversationId,
            ...(hayRegistro(sabido) ? { registro: sabido } : {}),
            ...(v.otraPersona ? { otraPersona: true } : {}),
        },
        enFila: salida?.enFila,
    });
    v.log?.info?.({ queueId: v.fila.id, item: item.id }, '[wa-queue] venta: se preguntó el nombre de quien asiste');
    return true;
}

/**
 * (R4, 2026-11-16) Segunda compra desde el mismo chat: la ficha ya tiene a quien asistió a OTRO servicio. No se
 * le pide todo de nuevo ni se asume que es la misma persona: «¿Es para *Nombre*, como la vez pasada?» con [Sí]
 * [Es para otra persona] (los dos se entienden también escritos). La fila espera la respuesta.
 */
async function preguntarSiEsElMismo(
    v: ArgsVenta, monto: number, lead: LeadDeVenta, deFicha: DatosDeRegistro,
): Promise<boolean> {
    const { item, esperado } = v.venta;
    const nombre = lead.nombre as string;
    let salida: SalidaDePregunta;
    if (!(await yaSalioElPaso(v.conversationId, PASO_CONFIRMAR_ASISTENTE))) {
        salida = await v.responder(preguntaMismoAsistente(monto, nombre), PASO_CONFIRMAR_ASISTENTE, BOTONES_MISMO_ASISTENTE) as SalidaDePregunta;
        if (salida?.silenciado) {
            await ventaALaEscuela({ ...v, registro: deFicha }, {
                codigo: 'venta_falta_nombre',
                detalle: `comprobante de ${pesos(monto)} para ${item.name}; falta confirmar si es para ${nombre}, como la vez pasada (la escuela está en el chat)`,
                propuesta: propuestaDeVenta({ ...v, registro: deFicha }, nombre, 'confirmar quién asiste, crear el cobro del servicio y aplicar este comprobante'),
                texto: null,
            });
            return true;
        }
    }
    await esperarAlUsuario(v.fila.id, {
        opciones: [], ocr: v.ocr, sha: v.sha, storagePath: v.storagePath, parentId: null, tipo: 'asistente_servicio',
        venta: {
            itemId: item.id, itemNombre: item.name, esperadoId: esperado?.id ?? null,
            leadId: lead.id, conversationId: v.conversationId, confirmar: { nombre }, registro: deFicha,
        },
        enFila: salida?.enFila,
    });
    v.log?.info?.({ queueId: v.fila.id, item: item.id }, '[wa-queue] venta: se preguntó si es para la misma persona de la vez pasada');
    return true;
}

/** Une las fuentes en orden de prioridad, dejando fuera las que hablan de OTRA persona. Pura. */
function unirRegistroDe(quien: string | null, fuentes: (DatosDeRegistro | null | undefined)[]): DatosDeRegistro {
    let nombre = quien;
    const validas: DatosDeRegistro[] = [];
    for (const f of fuentes) {
        if (!f) continue;
        if (f.nombre && nombre && !mismaPersona(f.nombre, nombre)) continue;
        nombre = nombre ?? f.nombre;
        validas.push({ ...f, nombre: null });
    }
    return unirDatosDeRegistro({ nombre }, ...validas);
}

/** El responder que agrega, a la respuesta del comprobante, lo que falta para completar la inscripción (UN mensaje). */
function conPedidoDeDatos(responder: Responder, pedido: string, faltan: string[]): Responder {
    if (!pedido) return responder;
    return (texto, paso, botones, linea, payload) => (paso === 'venta_comprobante_recibido' || paso === 'venta_comprobante_a_la_escuela'
        ? responder(`${texto}\n\n${pedido}`, paso, botones, linea, { ...(payload ?? {}), faltan_datos: faltan })
        : responder(texto, paso, botones, linea, payload));
}

/**
 * El comprobante de un número que está comprando un servicio. true = la fila
 * quedó atendida. Para un prospecto SIEMPRE es true (nunca sigue a «¿de qué
 * deportista?»). Para una familia solo si el monto es del servicio (si no, false:
 * sigue el camino de siempre — la mensualidad, la cuota, otro concepto).
 */
async function atenderComprobanteDeVenta(v: ArgsVenta): Promise<boolean> {
    const { fila, ocr } = v;
    let { item, esperado } = v.venta;
    const schoolId = fila.school_id;
    const monto = montoDelOcr(ocr);
    const fam = v.familia;

    // Familia: primero, que el monto no sea de lo suyo de siempre.
    let duenoFam: DuenoFamilia | null = null;
    if (fam) {
        if (monto === null || fam.pendientes.some((p) => mismoMonto(Number(p.amount), monto))) return false;
        duenoFam = await duenoDeLaFamilia(schoolId, fam.parentId, fam.llaves, () => loEscritoConElPago(fila, ocr), () => ventanaDelComprobante(fila, ocr));
        if (duenoFam.tipo === 'ninguno' || duenoFam.cuotas.some((c) => mismoMonto(c, monto))) return false;
    }

    const repetido = async (): Promise<boolean> => {
        if (v.sinRevisarRepetido) return false;
        const ya = await comprobanteYaRecibido(fila, v.sha, ocr);
        if (!ya) return false;
        await v.responder(TEXTO_VENTA_REPETIDO, 'venta_comprobante_repetido');
        await cerrar(fila.id, 'ignored', {
            result_type: 'none', matched_parent_id: fam?.parentId ?? null,
            ...(ya.paymentId ? { result_ref_id: ya.paymentId } : {}),
            error_message: `venta_comprobante_repetido: misma ${ya.por} que ${ya.paymentId ? `el cobro ${ya.paymentId}` : `la fila ${ya.queueId}`}`,
        });
        v.log?.info?.({ queueId: fila.id, por: ya.por, paymentId: ya.paymentId, filaPrevia: ya.queueId }, '[wa-queue] venta: comprobante repetido');
        return true;
    };
    if (!fam && await repetido()) return true;

    if (monto === null) {
        await ventaALaEscuela(v, {
            codigo: 'venta_sin_monto', detalle: `comprobante para ${item.name} sin monto leído`,
            propuesta: propuestaDeVenta(v, v.nombre ?? null, 'leer el valor y registrarlo a mano'),
            texto: `Recibí tu comprobante ${paraElServicio(item.name)} 📄 No logré leer el valor; la escuela lo revisa y te confirma por aquí.`,
        });
        return true;
    }

    // El nombre del perfil de WhatsApp: si el prospecto se llama igual y nadie lo confirmó como quien asiste, no
    // es el nombre de quien asiste (Aleja 💫, 2026-11-11). Una lectura, solo para un prospecto.
    const perfil = fam ? null : await nombreDePerfilDe(v.conversationId);
    const lead = fam ? null : await leadDeVenta(schoolId, fila.wa_phone_number, esperado?.leadId ?? null, perfil);
    // (R3, 2026-11-16) La memoria de quien asiste: lo que contestó, la nota y el pie del comprobante, y la ficha
    // del prospecto. El chat de la venta se lee más abajo y solo si todavía falta algo.
    const hoy = hoyBogota();
    const deNota = fam ? null : registroDeNota([ocr.description, fila.media_caption], { hoy, titular: ocr.destinationName ?? null });
    const deFicha = fam || !lead || v.otraPersona ? null
        : registroDeFicha({ ...(lead.ficha ?? {}), source_detail: lead.sourceDetail }, { hoy, conocido: lead.conocido });
    if (!fam) v = { ...v, registro: unirRegistroDe(v.nombre ?? null, [v.registroPrevio, deNota, deFicha]) };
    // (2026-11-16) Dos nombres en el pie o la nota de la foto («Jugador 1: … / Jugador 2: …»): el cobro es por persona, no
    // se elige una en silencio. Se pregunta UNA vez de quién es (`venta.variosNombres`, que ya sabe contestar
    // `resolverRespuestaDeAsistente`). Con `v.nombre` ya es la respuesta: no se vuelve a preguntar.
    if (!fam && !v.nombre) {
        const varios = [fila.media_caption, ocr.description]
            .map((t) => nombresDeAsistentesEn(t, { sinLineasSueltas: true })).find((n) => n.length >= 2) ?? [];
        if (varios.length >= 2) return preguntarVariosNombres(v, monto, lead, varios);
    }
    let dueno: DuenoDelCobro | null = duenoFam?.tipo === 'uno' ? duenoFam.dueno : lead ? { leadId: lead.id } : null;
    let afiliado = fam ? true
        : hayPrecioDeAfiliado([item]) ? (await esAfiliado(schoolId, fila.wa_phone_number)).afiliado : false;
    let previo = dueno ? await cobroPrevioDelServicio(schoolId, dueno, item) : null;

    // (2026-11-11, Carlos Martínez) El cobro que la ESCUELA ya abrió (categoría «otro», dueño usuario, concepto
    // «Clínica Jorge Mesa — …»): el comprobante se le aplica; NO se crea otro cobro externo.
    let cobroAbierto: CobroAbierto | null = null;
    const aLaEscuelaPorAbierto = (codigo: string, detalle: string, accion: string, nombreProp: string | null) => ventaALaEscuela(v, {
        codigo, detalle, propuesta: propuestaDeVenta(v, nombreProp, accion),
        texto: textoVentaRecibida({ monto, servicio: item.name, nombre: nombreProp }),
    });
    if (dueno && !previo) {
        const ab = await cobroAbiertoDelAtleta(schoolId, dueno, item);
        if (ab.tipo === 'uno') {
            cobroAbierto = ab.cobro; previo = ab.cobro;
        } else if (!fam && (ab.tipo === 'ambiguo' || ab.tipo === 'error')) {
            await aLaEscuelaPorAbierto(
                ab.tipo === 'ambiguo' ? 'venta_cobro_abierto_ambiguo' : 'venta_cobro_abierto_no_leido',
                ab.tipo === 'ambiguo'
                    ? `${pesos(monto)} para ${item.name}; hay ${ab.cobros.length} cobros abiertos del mismo servicio: ${ab.cobros.map((c) => `${c.id} (${pesos(c.amount)})`).join(' / ')}`
                    : `${pesos(monto)} para ${item.name}; no se pudieron leer los cobros abiertos (no se crea nada)`,
                'elegir a cuál cobro va y aplicar este comprobante', v.nombre ?? (lead?.conocido ? lead.nombre : null));
            return true;
        }
    }

    // Contacto sin teléfono (alias wau-…): no se reconoce por el celular. Con el nombre que dio en la venta
    // (completo y exacto) se busca al atleta del club; solo se aplica si es UNA persona con UN cobro abierto
    // de este servicio. Homónimos → a la escuela. Nunca por `is_active`; a quien escribe no se le muestra nada.
    const esAlias = !fam && esAliasDeUsuario(fila.wa_phone_number);
    const nombreTemprano = !esAlias ? null
        : (v.nombre ?? (lead?.conocido ? lead.nombre : null)
            // El que dio en la venta (`anotarAsistente`), aunque el lead conserve el nombre del perfil.
            ?? (typeof lead?.sourceDetail?.asistente_servicio?.nombre === 'string' ? lead.sourceDetail.asistente_servicio.nombre as string : null)
            ?? nombreDeAsistenteEnTextos([fila.media_caption, ocr.description], item.name, v.textos ?? []));
    let atletaReconocido = false;
    if (esAlias && !cobroAbierto && nombreTemprano) {
        const rec = await reconocerAtletaDelClub(schoolId, nombreTemprano, item);
        if (rec.tipo === 'homonimos' || rec.tipo === 'error' || (rec.tipo === 'uno' && rec.cobros.length > 1)) {
            await aLaEscuelaPorAbierto(
                rec.tipo === 'homonimos' ? 'venta_atleta_homonimos' : rec.tipo === 'error' ? 'venta_atleta_no_leido' : 'venta_cobro_abierto_ambiguo',
                rec.tipo === 'homonimos'
                    ? `${pesos(monto)} para ${item.name} de un contacto sin teléfono que dice llamarse ${nombreTemprano}; hay ${rec.n} personas del club con ese nombre`
                    : `${pesos(monto)} para ${item.name} de un contacto sin teléfono (${nombreTemprano}); no se pudo decidir el cobro`,
                'confirmar quién es, elegir el cobro y aplicar este comprobante', nombreTemprano);
            return true;
        }
        if (rec.tipo === 'uno' && rec.cobros.length === 1) {
            cobroAbierto = rec.cobros[0]; previo = rec.cobros[0]; dueno = duenoDelCobro(rec.cobros[0]);
            afiliado = true; atletaReconocido = true;
            v.log?.info?.({ queueId: fila.id, paymentId: previo.id }, '[wa-queue] venta: contacto sin teléfono reconocido por su nombre; cobro abierto de la escuela');
        }
    }

    // Cobros abiertos de la familia (pendientes y saldos de parciales): un monto igual a uno de ellos no es un abono del servicio.
    const abiertos: { amount: number; descuento?: number | null }[] = fam
        ? [...fam.pendientes.map((p) => ({ amount: Number(p.amount), descuento: p.descuento ?? null })),
            ...(await cobrosParcialesDe(schoolId, fam.parentId, fam.llaves))
                .map((c) => ({ amount: Number(c.amount) - Number(c.amount_paid ?? 0) })).filter((c) => c.amount > 0)]
        : [];
    let decision = decidirMontoDeVenta(monto, item, { afiliado, fechaPago: ocr.date ?? null, previo, abiertos });
    if (decision.tipo === 'no_cuadra' && decision.esDeCobroAbierto) {
        // El monto es lo que ya debe en un cobro abierto: nunca «no coincide con $X o $Y». Sigue el camino de familia;
        // sin familia, a la escuela con ese contexto.
        if (fam) return false;
        await aLaEscuelaPorAbierto('venta_monto_de_cobro_abierto',
            `${pesos(monto)} para ${item.name} es lo que se debe en un cobro abierto, no un abono del servicio`,
            'aplicarlo al cobro abierto que corresponda o registrarlo a mano', v.nombre ?? (lead?.conocido ? lead.nombre : null));
        return true;
    }
    // (2026-11-16) Si la persona eligió una opción (vacacional: semanas) y el monto es su precio, esa opción manda sobre la
    // deducción por monto; si no coincide, se sigue como hoy y la discrepancia queda en la propuesta de la bandeja.
    const opcionDicha = await opcionElegidaDeLaVenta(v.conversationId, item, monto, afiliado);
    if (opcionDicha) {
        v = { ...v, opcionDicha };
        if (opcionDicha.coincide) decision = preferirOpcionElegida(decision, item, opcionDicha, afiliado);
    }
    // Red de seguridad (Monster 2026-11-10, Gabriela: el abono de $150.000 de la clínica se comparó con el
    // Vacacional): si el monto no cuadra con el servicio elegido pero cuadra con UN solo otro servicio vigente,
    // el comprobante es de ese. Con más de uno o ninguno, sigue a la escuela como siempre. UNA lectura de
    // cobros para todos los servicios (antes una por servicio).
    if (decision.tipo === 'no_cuadra') {
        try {
            const otros = (await serviciosDeAnuncio(schoolId)).filter((it) => it.id !== item.id);
            const c = await corregirServicioPorMonto({ schoolId, monto, otros, dueno, afiliado, fechaPago: ocr.date ?? null });
            if (c) {
                v.log?.warn?.({ queueId: fila.id, de: item.id, a: c.item.id, monto }, '[wa-queue] venta: el monto es de otro servicio, se corrige');
                item = c.item; esperado = null; previo = c.previo; decision = c.decision; cobroAbierto = null;
                v = { ...v, venta: { item, esperado: null } };
            }
        } catch { /* sin red de seguridad: sigue como estaba */ }
    }

    // Un cobro abierto de la escuela y un monto que no es su saldo, ni un abono válido: no se crea nada; a la
    // escuela con la propuesta «aplicar al cobro X» (la familia, si es de lo suyo de siempre, sigue su camino).
    if (cobroAbierto && !fam && decision.tipo !== 'aplicar_previo' && decision.tipo !== 'saldo' && decision.tipo !== 'saldo_en_revision') {
        const min = item.allow_installments === true ? abonoMinimo(cobroAbierto.amount, item.abono_minimo_pct) : null;
        await aLaEscuelaPorAbierto(
            'venta_cobro_abierto_monto',
            `${pesos(monto)} para ${item.name}; el cobro abierto de la escuela es de ${pesos(cobroAbierto.amount)}${cobroAbierto.amountPaid > 0 ? ` (abonado ${pesos(cobroAbierto.amountPaid)})` : ''}`
                + `${min ? ` y el abono mínimo ${pesos(min)}` : ''}`,
            `aplicar al cobro ${cobroAbierto.id} («${cobroAbierto.concept ?? item.name}», ${pesos(cobroAbierto.amount)}) o registrarlo a mano`,
            nombreTemprano ?? v.nombre ?? (lead?.conocido ? lead.nombre : null));
        return true;
    }
    // Contacto sin teléfono que no dijo su nombre y cuyo monto no es del catálogo: puede ser el de un atleta del
    // club (precio de grupo); se pregunta el nombre en vez de mandarlo directo a la escuela.
    if (esAlias && !nombreTemprano && !cobroAbierto && decision.tipo === 'no_cuadra') {
        return preguntarNombreDeAsistente(v, monto, lead, v.registro ?? null);
    }

    if (fam && (decision.tipo === 'no_cuadra' || decision.tipo === 'ambiguo')) return false;
    if (fam && await repetido()) return true;
    const nombreConocido = duenoFam?.tipo === 'uno' ? duenoFam.nombre : (v.nombre ?? (lead?.conocido ? lead.nombre : null));
    if (decision.tipo === 'no_cuadra') {
        await ventaMontoNoCuadra(v, monto, decision.precios, decision.minimo, nombreConocido, 'catálogo', { previo, afiliado, afiliadoCoincide: decision.afiliadoCoincide ?? null });
        return true;
    }
    if (decision.tipo === 'ambiguo') {
        await ventaALaEscuela(v, {
            codigo: 'venta_monto_ambiguo',
            detalle: `${pesos(monto)} es el valor de varias opciones de ${item.name}: ${decision.precios.map((p) => p.etiqueta).join(' / ')}`,
            propuesta: propuestaDeVenta(v, nombreConocido, 'confirmar la opción, crear el cobro y aplicar este comprobante'),
            texto: textoVentaRecibida({ monto, servicio: item.name, nombre: nombreConocido }),
        });
        return true;
    }
    if (!v.cobroActivo) {
        await ventaALaEscuela(v, {
            codigo: 'venta_servicio',
            detalle: `comprobante de ${pesos(monto)} para ${item.name} (la escuela no crea cobros desde el comprobante)`,
            propuesta: propuestaDeVenta(v, nombreConocido, 'crear el cobro del servicio y aplicar este comprobante'),
            texto: textoVentaRecibida({ monto, servicio: item.name, nombre: nombreConocido }),
        });
        return true;
    }
    // Prospecto: como en B4, el cobro se crea solo si la plata llegó a una cuenta
    // general de la escuela con coincidencia EXACTA (nunca enmascarada ni sin leer).
    if (!fam && (await destinoExactoDelComprobante(schoolId, ocr)) !== 'exacta') {
        await ventaALaEscuela(v, {
            codigo: 'venta_destino_no_confirmado',
            detalle: `comprobante de ${pesos(monto)} para ${item.name} a ${ocr.destination ?? 'un destino sin leer'}: `
                + 'no coincide exacto con una cuenta general de la escuela',
            propuesta: propuestaDeVenta(v, nombreConocido, 'revisar el destino; si está bien, crear el cobro del servicio y aplicar este comprobante'),
            texto: textoVentaRecibida({ monto, servicio: item.name, nombre: nombreConocido }),
        });
        return true;
    }

    // ¿A nombre de quién?
    if (duenoFam?.tipo === 'varios') {
        // Hermanos: de cuál (botones con SUS nombres, no el padrón). Solo para un cobro nuevo.
        if (decision.tipo === 'completo' || decision.tipo === 'abono') {
            const argsB4: ArgsB4 = {
                fila, parentId: fam!.parentId, llaves: fam!.llaves, pendientes: fam!.pendientes, ocr, sha: v.sha,
                storagePath: v.storagePath, responder: v.responder, alFallar: v.alFallar, log: v.log,
            };
            if (await preguntarDeQuienEs(argsB4, duenoFam.fichas, { ...valorDePrecio(decision.precio), esperadoId: esperado?.id ?? null })) return true;
        }
        await ventaALaEscuela(v, {
            codigo: 'venta_sin_deportista', detalle: `comprobante de ${pesos(monto)} para ${item.name}; la familia tiene varios deportistas`,
            propuesta: propuestaDeVenta(v, null, 'confirmar de cuál deportista es, crear el cobro y aplicar este comprobante'),
            texto: textoVentaRecibida({ monto, servicio: item.name, nombre: null }),
        });
        return true;
    }
    let nombre = nombreConocido ?? (atletaReconocido ? nombreTemprano : null);
    let otraPersona = v.otraPersona === true;
    if (!fam && !atletaReconocido) {
        // Lo que viene CON este pago (la nota del comprobante, el pie, una marca en el chat) manda sobre la ficha:
        // si nombra a otra persona, esta compra es para ella.
        const conElPago = deNota?.nombre ?? nombreDeAsistenteEnTextos([fila.media_caption, ocr.description], item.name, v.textos ?? []);
        const deLaFicha = !v.nombre && lead?.conocido ? lead.nombre : null;
        if (!v.nombre && conElPago && (!deLaFicha || !mismaPersona(conElPago, deLaFicha))) {
            nombre = conElPago;
            if (deLaFicha) otraPersona = true;
        }
        // (R3c) Lo que ya escribió en esta venta: UNA lectura, solo si falta el nombre o algún dato.
        let deChat: DatosDeRegistro | null = null;
        const sabido = () => unirRegistroDe(nombre, [v.registroPrevio, deNota, deChat, otraPersona ? null : deFicha]);
        if (!v.nombre && (!nombre || faltantesDe(sabido(), hoy).length)) {
            const hasta = fila.created_at ? new Date(Date.parse(fila.created_at) + 5 * 60_000).toISOString() : null;
            deChat = registroDeChatPrevio(await textosDeLaVenta(v.conversationId, { desde: v.venta.desde ?? null, hasta }), { hoy });
            if (!nombre && deChat.nombre) nombre = deChat.nombre;
        }
        // (R4) El nombre sale SOLO de la ficha y es de otro servicio: se confirma antes de usarlo.
        const servicioDeLaFicha = lead?.sourceDetail?.asistente_servicio?.servicio_id;
        if (nombre && deLaFicha && nombre === deLaFicha && !v.confirmado && lead
            && typeof servicioDeLaFicha === 'string' && servicioDeLaFicha !== item.id) {
            return preguntarSiEsElMismo(v, monto, lead, deFicha ?? SIN_REGISTRO);
        }
        v = { ...v, otraPersona, registro: sabido() };
    }
    if (!nombre) return preguntarNombreDeAsistente(v, monto, lead, v.registro ?? null);

    // Prospecto: con el nombre, el lead (se crea si no existe; si existe sin ese nombre, se le pone).
    let duenoFinal = dueno;
    if (!fam && !atletaReconocido) {
        const registro = v.registro ?? null;
        // (R2) El pago se registra con lo que se sabe; lo que falte para la inscripción se pide en la MISMA respuesta.
        const faltan = registro ? faltantesDe(registro, hoy) : [];
        if (faltan.length) v = { ...v, responder: conPedidoDeDatos(v.responder, pedidoDeFaltantes(faltan, registro, item.name), faltan) };
        const leadId = await asegurarLeadDeVenta({
            schoolId, conversationId: v.conversationId, telefono: fila.wa_phone_number, nombre, item, lead,
            registro, otraPersona,
        });
        if (!leadId) {
            await ventaALaEscuela(v, {
                codigo: 'venta_sin_prospecto', detalle: `no se pudo registrar el prospecto de ${nombre} para ${item.name}`,
                propuesta: propuestaDeVenta(v, nombre, 'crear el prospecto y el cobro del servicio y aplicar este comprobante'),
                texto: textoVentaRecibida({ monto, servicio: item.name, nombre }),
            });
            return true;
        }
        duenoFinal = { leadId };
    }
    await ejecutarVenta({ v, dueno: duenoFinal as DuenoDelCobro, nombre, monto, afiliado }, decision);
    return true;
}

/**
 * La persona contestó el nombre de quien asiste («Nicolás Cubides Ávila 18 de
 * Diciembre del 2006 Opuesto» → «Nicolás Cubides Ávila»): se crea el cobro del
 * servicio a ese nombre con el comprobante guardado (sin volver a bajarlo). Lo
 * llama whatsapp-respuesta-de-cobro (vía whatsapp-comprobante-de-ficha). Nunca
 * reintenta solo: un fallo deja la fila en la bandeja. Si el contacto tenía otro
 * comprobante esperando la misma respuesta, sigue con ése.
 */
export async function aplicarComprobanteDeVenta(
    queueId: string,
    nombre: string,
    responder: (texto: string, paso: string, botones?: BotonInteractivo[], linea?: unknown, payload?: Record<string, unknown>) => Promise<unknown>,
    log?: Logger,
    vueltas = 0,
): Promise<void> {
    const { data: tomadas } = await supabase.from('whatsapp_inbound_queue')
        .update({ status: 'processing', updated_at: new Date().toISOString() })
        .eq('id', queueId).eq('status', 'waiting_user')
        .select('*');
    const fila = (Array.isArray(tomadas) ? tomadas[0] : null) as (FilaCola & { pregunta_ocr?: any }) | null;
    if (await soltarSiCerradaPorEscuela(fila)) return;
    const guardado = fila?.pregunta_ocr;
    if (!fila || !guardado?.ocr) return;
    const datos = (guardado.venta ?? {}) as {
        itemId?: string; itemNombre?: string; esperadoId?: string | null; conversationId?: string | null;
        registro?: unknown; otraPersona?: boolean; confirmado?: boolean;
    };
    const marca = datos.itemId ? { [MARCA_VENTA]: datos.itemId } : undefined;
    const monto = montoDelOcr(guardado.ocr);
    const aLaEscuela = async (motivo: string) => {
        await responder(textoVentaRecibida({ monto, servicio: datos.itemNombre ?? 'el servicio', nombre }),
            'venta_comprobante_a_la_escuela', undefined, undefined, marca);
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated',
            error_message: motivoConPropuesta(`venta_cobro_no_creado: ${motivo}`,
                `Propuesta → asiste: ${nombre} · pagó: ${guardado.ocr?.originName ?? 'no se leyó'} · crear el cobro de ${datos.itemNombre ?? 'el servicio'} y aplicar este comprobante`),
        });
    };
    if (!guardado.storagePath || !guardado.sha) { await aLaEscuela('sin archivo guardado'); return; }
    const item = datos.itemId ? await servicioDeAnuncioPorId(fila.school_id, datos.itemId) : null;
    if (!item || !servicioVigente(item)) { await aLaEscuela('el servicio ya no está vigente'); return; }
    const [{ data: integ }, esperados, cobroActivo] = await Promise.all([
        supabase.from('school_whatsapp_integrations').select('*').eq('id', fila.integration_id).maybeSingle(),
        datos.esperadoId ? conceptosEsperadosDe(fila.school_id, fila.wa_phone_number) : Promise.resolve([] as ConceptoEsperado[]),
        cobroDesdeComprobanteActivo(fila.school_id),
    ]);
    await atenderComprobanteDeVenta({
        fila, wa: (integ as WhatsAppIntegration | null) ?? null, conversationId: datos.conversationId ?? null,
        responder: conMarcaDeVenta(responder as Responder, item.id),
        ocr: guardado.ocr, sha: guardado.sha, storagePath: guardado.storagePath,
        venta: { item, esperado: esperados.find((e) => e.id === datos.esperadoId) ?? null },
        cobroActivo, familia: null, nombre, textos: [], alFallar: aLaEscuela, log, sinRevisarRepetido: true,
        registroPrevio: datos.registro ? registroGuardado(datos.registro) : null,
        otraPersona: datos.otraPersona === true, confirmado: datos.confirmado === true,
    });

    // Otro comprobante del contacto esperando la misma respuesta (se preguntó UNA vez).
    if (vueltas >= 3) return;
    try {
        const { data: otras } = await supabase.from('whatsapp_inbound_queue')
            .select('id')
            .eq('integration_id', fila.integration_id).eq('wa_phone_number', fila.wa_phone_number)
            .eq('status', 'waiting_user').eq('pregunta_ocr->>tipo', 'asistente_servicio')
            .neq('id', fila.id)
            .order('created_at', { ascending: true })
            .limit(1);
        const otra = Array.isArray(otras) ? (otras[0] as any)?.id : null;
        if (otra) await aplicarComprobanteDeVenta(otra, nombre, responder, log, vueltas + 1);
    } catch { /* la otra la vence el worker y va a la bandeja */ }
}

/**
 * Todo lo que pasa una vez que sabemos QUIÉN paga (`parentId`) y que el
 * archivo YA se leyó como comprobante (`ocr`). Compartida por el camino de
 * siempre (acudiente identificado por OTP/teléfono) y por el camino nuevo
 * (admin-que-también-es-acudiente, ver `procesarComoStaffAdmin`) — para que
 * un admin con hijos en la escuela no pierda el camino de pagos de hoy, y
 * para no volver a bajar el archivo una segunda vez.
 */
async function continuarComoComprobante(
    fila: FilaCola,
    parentId: string | null,
    responder: Responder,
    base64: string,
    mime: string,
    storagePath: string,
    ocr: Awaited<ReturnType<typeof extractReceipt>>,
    log?: Logger,
    /**
     * `llaves`: familia sin cuenta (o número sin ficha resuelto por nombre):
     * los cobros se buscan por la ficha. `alFallar`: quién maneja un fallo
     * transitorio (el worker reintenta; la respuesta de la familia no).
     * `motivo` (plan B4): el motivo ya decidido (la familia lo eligió en la
     * pregunta de concepto o de hermanos).
     */
    opts: {
        llaves?: LlavesDeFicha; alFallar?: (motivo: string) => Promise<void>; motivo?: MotivoForzado | null;
        /**
         * (C23/C24, 2026-11-27) Quien manda NO es solo la familia: la dueña/admin que también es acudiente (puede estar
         * reenviando el pago de OTRA familia) o un contacto marcado «también es familia». Nunca se aplica en silencio:
         * el comprobante queda en la bandeja con este motivo y la propuesta.
         */
        aLaBandeja?: string;
        /** (M-4) Quien manda administra la escuela: a ella no se le dice «se lo paso a la escuela». */
        remitenteAdministra?: boolean;
    } = {},
): Promise<void> {
    const alFallar = opts.alFallar ?? ((motivo: string) => reintentar(fila, motivo, log));
    // El pie y lo que escribió alrededor del archivo: UNA lectura para todas las reglas que lo miran.
    let textosLeidos: (string | null | undefined)[] | null = null;
    const cercanos = async () => (textosLeidos ??= await textosCercanos(fila));
    // ¿La MISMA imagen ya se recibió de esta familia? (…0340, 07-oct: la foto
    // enviada dos veces recibió «lo apliqué…» y 40 s después «no tienes cobros
    // pendientes».) Va antes que todo: la respuesta nunca contradice a la primera.
    const shaArchivo = crypto.createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex');
    if (await atenderComprobanteRepetido(fila, parentId, shaArchivo, responder, log, opts.llaves)) return;

    if (ocr.isTransactionList === true) {
        await responder(M.esListado, 'es_listado');
        await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: 'listado de movimientos' });
        return;
    }

    // ¿El dinero fue siquiera a la escuela? Va ANTES de mirar los pendientes
    // (decirle "no tienes pendientes" a quien mandó el comprobante de otra
    // cuenta es cierto pero inútil). La regla vive en `destinoEsDeLaEscuela`.
    // Antes: ¿fue a una cuenta que la escuela acepta «por fuera de SportMaps»?
    // Eso no es plata perdida ni un error de la familia: informativo.
    if (await destinoFueraDeSportmaps(fila.school_id, ocr)) {
        await responder(TEXTO_FUERA_DE_SPORTMAPS, 'fuera_de_sportmaps');
        await cerrar(fila.id, 'ignored', {
            result_type: 'none', matched_parent_id: parentId, error_message: MOTIVO_FUERA_DE_SPORTMAPS,
        });
        return;
    }
    if (!(await destinoEsDeLaEscuela(fila.school_id, ocr))) {
        // Si una persona de la escuela está escribiendo en este chat, el comprobante
        // puede ser parte de lo que ella pidió (Dynasty 10-20: Milena le pedía a un
        // contacto reenviar una transferencia y el bot le dijo «cuenta ajena»). Se
        // deja a la escuela, sin respuesta, pero queda en la bandeja.
        if (await escuelaAtendiendoElChat(fila)) {
            await cerrar(fila.id, 'ignored', {
                result_type: 'escalated', matched_parent_id: parentId, error_message: 'destino no es de la escuela',
            });
            return;
        }
        // Modo discreto: «cuenta ajena» alarmaba a familias que le habían pagado al
        // Nequi de la dueña o a la cuenta del entrenador para el torneo (3 de 3
        // falsos en un lote del análisis 2026-10-29). Lo revisa la escuela. El modo
        // de ESA escuela (B6), no solo la variable global.
        if (await modoDiscretoEfectivo(fila.school_id, modoDiscreto())) {
            await responder(M.escaladoSinAcudiente.replace('para que lo registre', 'para que lo revise contigo'), 'destino_ajeno');
            await cerrar(fila.id, 'ignored', {
                result_type: 'escalated', matched_parent_id: parentId, error_message: 'destino no es de la escuela',
            });
            return;
        }
        await responder(
            `Revisé tu comprobante y el dinero se envió a la cuenta *${ocr.destination}*, ` +
            'que no es ninguna de las cuentas registradas por la escuela.\n\n' +
            'Verifica la llave o el número antes de volver a transferir, y si ya lo hiciste ' +
            'escríbele a la escuela para que lo revisen contigo.',
            'destino_ajeno',
        );
        await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: 'destino no es de la escuela' });
        return;
    }

    if (opts.aLaBandeja) {
        const huellasRemitente = huellasConLectura({ sha: shaArchivo, ocr, storagePath, parentId });
        await responder(opts.remitenteAdministra
            ? TEXTO_COMPROBANTE_DE_QUIEN_ADMINISTRA
            : textoRecibidoALaEscuela(typeof ocr.amount === 'number' && ocr.amount > 0 ? ocr.amount : null), 'comprobante_a_la_escuela');
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated', matched_parent_id: parentId,
            error_message: `destino_dudoso: remitente: ${opts.aLaBandeja}. No se aplicó solo: revisen de qué familia es y aplíquenlo.`.slice(0, 500),
            ...(huellasRemitente ? { pregunta_ocr: huellasRemitente } : {}),
        });
        log?.info?.({ queueId: fila.id }, '[wa-queue] remitente que no es solo familia: a la bandeja');
        return;
    }

    // ¿A qué pago va? Sin cuenta: por la ficha (child_id / unregistered_athlete_id). Con cuenta (H2): los de
    // TODAS las identidades del teléfono, no solo los del perfil que se identificó.
    let personasExtra: PersonaDeLaFamilia[] = [];
    let pendientes: PagoPendiente[];
    if (opts.llaves) {
        pendientes = await pendientesPorLlaves(fila.school_id, { parentId, ...opts.llaves });
    } else {
        const r = await pendientesDeTodoElTelefono(fila, parentId as string);
        pendientes = r.pendientes;
        personasExtra = r.personasExtra;
    }
    const montoDelComprobante = typeof ocr.amount === 'number' && ocr.amount > 0 ? ocr.amount : null;
    // Lo que la familia escribió con el pago (pie, nota del comprobante, textos de la ráfaga que hablan del pago).
    const escrito = async () => soloLoDelPago(fila.media_caption, ocr.description, await cercanos(), pendientes);
    /**
     * (H1/H2/R4, 2026-11-27) El último control antes de estampar sin preguntar: si lo escrito nombra a otra
     * persona, otro concepto u otro mes, no se aplica en silencio. A la escuela con el resumen; a la familia,
     * solo «recibido».
     */
    const dudosoALaEscuela = async (d: DestinoDudoso, destinos: PagoPendiente[]): Promise<void> => {
        await responder(textoRecibidoALaEscuela(montoDelComprobante), 'comprobante_a_la_escuela');
        const huellasDudoso = huellasConLectura({ sha: shaArchivo, ocr, storagePath, parentId });
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated', matched_parent_id: parentId, matched_child_id: destinos[0]?.child_id ?? null,
            error_message: `destino_dudoso: ${d.codigo}: ${d.resumen}`.slice(0, 500),
            ...(huellasDudoso ? { pregunta_ocr: huellasDudoso } : {}),
        });
        log?.info?.({ queueId: fila.id, codigo: d.codigo, cobros: destinos.map((x) => x.id) }, '[wa-queue] lo escrito contradice el cobro: a la escuela');
    };
    const revisar = async (destinos: PagoPendiente[], o: { montoNoCuadra?: boolean } = {}) => revisarDestino({
        destinos, pendientes, textos: await escrito(), monto: montoDelComprobante, personasExtra, excedente: o.montoNoCuadra,
        pagador: parentId ? `p:${parentId}` : null, nota: ocr.description ?? null,
    });

    // ¿Hay una venta por WhatsApp esperando el pago (servicio, carril B)? La
    // foto es de ESE cobro suelto, nunca de la mensualidad
    // (docs/specs/ventas-por-whatsapp.md §5.3). Va antes que todo lo demás:
    // el cobro de la venta es la mejor pista que existe.
    const ventaAbierta = await ventaAbiertaDeContacto(fila.integration_id, fila.wa_phone_number);
    let venta = decidirComprobanteDeVenta(ventaAbierta, pendientes);
    // (R7, auditoría 1–16 nov 2026) «no estamos pagando la clínica, estamos pagando la mensualidad» quedó como
    // cobro de clínica. Si lo que escribió DESMIENTE el servicio de la venta abierta, el comprobante nunca va a
    // la venta: sigue el camino de familia. Solo se leen los textos si la venta iba a decidir.
    if (venta.tipo !== 'seguir') {
        const servicio = [(ventaAbierta as { nombre?: string | null } | null)?.nombre ?? null, venta.tipo === 'aplicar' ? venta.pago.concept : null];
        const alias = servicio.flatMap((c) => (c ? aliasesDelServicio({ name: String(c).split(/\s[—-]\s/)[0] }) : []));
        // (H5, 2026-11-27) También cede si el monto es el de un cobro pendiente de la familia (o la suma, o el saldo
        // de un abono) o si habla de la mensualidad: antes solo miraba `.desmiente`, y la mensualidad de $180.000 sin
        // pie quedaba en la clínica de $60.000 de la venta abierta.
        const delaVenta = venta.tipo === 'aplicar' ? venta.pago.id : null;
        const cede = alias.length ? laVentaCede({
            textos: [fila.media_caption, ocr.description, ...(await cercanos())], alias, monto: ocr.amount ?? null,
            pendientes: pendientes.filter((p) => p.id !== delaVenta),
            parciales: await cobrosParcialesDe(fila.school_id, parentId, opts.llaves),
        }) : null;
        if (cede?.cede) {
            log?.info?.({ queueId: fila.id, razon: cede.razon }, '[wa-queue] el comprobante no es de la venta abierta: camino de familia');
            venta = { tipo: 'seguir' };
        }
    }
    if (venta.tipo === 'aplicar') {
        // El nombre o el concepto escritos mandan también en la venta (La Rotta, 2026-11-21: «50% final de la
        // Clínica para Mariana Isabel» quedó en un cobro de Silvana).
        const dudosoVenta = await revisar([venta.pago]);
        if (dudosoVenta) { await dudosoALaEscuela(dudosoVenta, [venta.pago]); return; }
        log?.info?.({ queueId: fila.id, paymentId: venta.pago.id }, '[wa-queue] comprobante de la venta abierta');
        await aplicarComprobante({
            queueId: fila.id, schoolId: fila.school_id, parentId, storagePath,
            sha: crypto.createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex'),
            ocr, responder,
            alFallar,
            log,
        }, venta.pago, pendientes.filter((x) => x.id !== venta.pago.id));
        return;
    }
    if (venta.tipo === 'a_la_escuela') {
        await responder(venta.mensaje, 'otro_concepto');
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated', matched_parent_id: parentId, error_message: venta.motivo,
        });
        return;
    }

    // (Plan B4) Motivo elegido por la familia o motivo esperado. Con el
    // interruptor apagado no se lee nada más que el interruptor.
    const b4 = await contextoB4(fila.school_id, fila.wa_phone_number);
    const argsB4: ArgsB4 = {
        fila, parentId, llaves: opts.llaves, pendientes, ocr, sha: shaArchivo, storagePath, responder, alFallar, log,
    };
    // (Frente C, 2026-11-08) ¿Está comprando un servicio (la clínica, aun siendo del
    // club)? Si el monto es del servicio —precio de afiliado, abono, saldo— el cobro
    // es del servicio para su deportista. Si no, sigue el camino de siempre.
    let ventaCedida = false;
    if (b4.activo && !opts.motivo) {
        const conversationId = await conversacionDeLaFila(fila);
        const venta = await ventaParaComprobante(fila.school_id, conversationId, fila.wa_phone_number, b4.esperados, { familia: true });
        // Un cobro PARCIAL de la familia cuenta como «lo suyo de siempre» frente a la venta (Monster 2026-11-12, Shara:
        // $145.000 sobre una mensualidad de $145.000 con $20.000 abonados no es un cupo de la clínica). Solo se lee si hay venta.
        const parcialesDeLaFamilia = venta ? await cobrosParcialesDe(fila.school_id, parentId, opts.llaves) : [];
        const delSaldo = parcialesDeLaFamilia
            .map((c) => ({ id: c.id, amount: c.amount, concept: c.concept, due_date: null, child_id: null, atleta: null }) as PagoPendiente);
        // (R7, auditoría 1–16 nov 2026) La venta de un servicio no secuestra pagos de familias: «no estamos pagando
        // la clínica, estamos pagando la mensualidad»; torneo + mensualidad pegados a la clínica; $10.000 de saldo de
        // una mensualidad tomado como abono de la clínica. Si el texto desmiente el servicio, habla de la mensualidad
        // sin nombrarlo, o el monto es el saldo (o la suma) de cobros de la familia, sigue el camino de familia.
        const cede = venta
            ? laVentaCede({
                textos: [fila.media_caption, ocr.description, ...(await cercanos())], alias: aliasesDelServicio(venta.item),
                monto: ocr.amount ?? null, pendientes, parciales: parcialesDeLaFamilia,
            })
            : null;
        if (cede?.cede) log?.info?.({ queueId: fila.id, razon: cede.razon, item: venta?.item.id }, '[wa-queue] venta: cede al camino de familia');
        ventaCedida = cede?.cede === true;
        if (venta && !cede?.cede && await atenderComprobanteDeVenta({
            fila, wa: null, conversationId, responder: conMarcaDeVenta(responder, venta.item.id), ocr, sha: shaArchivo,
            storagePath, venta, cobroActivo: true, familia: { parentId, llaves: opts.llaves, pendientes: [...pendientes, ...delSaldo] }, alFallar, log,
        })) return;
    }
    // Con la venta cedida (R7), tampoco la crea el pago esperado de ese servicio: solo lo de la familia.
    const b4DeFamilia = ventaCedida ? { ...b4, esperados: b4.esperados.filter((e) => !esMotivoDeServicio(e.motivo)) } : b4;
    if (b4.activo && await atenderMotivoDeFamilia(argsB4, b4DeFamilia, opts.motivo ?? null)) return;

    // ¿Dice que es OTRA cosa? (P0, 2026-10-07: «Clase perfeccionamiento» y «lo
    // de los uniformes» se aplicaron a la mensualidad y la escuela los rechazó
    // tres veces.) Si hay un cobro pendiente de ese concepto por ese monto, va
    // a ese; si no, NO se aplica a la mensualidad: lo registra la escuela.
    const otro = decidirOtroConcepto(
        detectarOtroConcepto({
            pie: fila.media_caption,
            descripcion: ocr.description,
            chat: await textosAlrededor(fila),
        }),
        pendientes,
        ocr.amount ?? null,
    );
    if (otro.tipo === 'aplicar') {
        const dudosoOtro = await revisar([otro.pago]);
        if (dudosoOtro) { await dudosoALaEscuela(dudosoOtro, [otro.pago]); return; }
        log?.info?.({ queueId: fila.id, paymentId: otro.pago.id, concepto: otro.senal.concepto }, '[wa-queue] cobro del concepto que nombra la familia');
        await aplicarComprobante({
            queueId: fila.id, schoolId: fila.school_id, parentId, storagePath,
            sha: crypto.createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex'),
            ocr, responder,
            alFallar,
            log,
        }, otro.pago, pendientes.filter((x) => x.id !== otro.pago.id));
        return;
    }
    if (otro.tipo === 'repartir') {
        // (Decisión 2026-11-27, «organizar») «Mensualidad y camisetas» y el monto es justo la suma de esos cobros
        // abiertos: se reparte (cada uno en revisión, mismo archivo, `wa_cubrir_cobros_con_comprobante`). Lo escrito
        // manda igual: si nombra a otra persona u otro mes, a la escuela.
        const dudosoReparto = await revisar(otro.pagos);
        if (dudosoReparto) { await dudosoALaEscuela(dudosoReparto, otro.pagos); return; }
        const [principal, ...cubre] = ordenarDelMasAntiguo(otro.pagos);
        log?.info?.({ queueId: fila.id, cobros: otro.pagos.map((p) => p.id) }, '[wa-queue] conceptos nombrados = suma de cobros: reparto');
        await aplicarComprobante({
            queueId: fila.id, schoolId: fila.school_id, parentId, storagePath, sha: shaArchivo, ocr, responder, alFallar, log,
        }, principal, pendientes.filter((x) => !otro.pagos.some((m) => m.id === x.id)), {
            esperado: otro.pagos.reduce((s, p) => s + Number(p.amount), 0),
            cubre,
        });
        return;
    }
    if (otro.tipo === 'a_la_escuela') {
        // (Plan B4) El pie dice «uniformes» y $60.000 es su precio: se crea el
        // cobro de ese motivo y se aplica. Si el monto no calza, como siempre.
        // (H10) Varios conceptos («mensualidad y camisetas»): no se crea ni se aplica nada; la repartición, si el
        // monto la da, va como propuesta.
        const motivoNombrado = otro.senal.mixto ? null : MOTIVO_DE_OTRO_CONCEPTO[otro.senal.concepto];
        if (b4.activo && motivoNombrado
            && (await motivoPorMontoDeFamilia(argsB4, { motivos: [motivoNombrado] })).atendida) return;
        await responder(mensajeOtroConcepto(otro.senal, typeof ocr.amount === 'number' && ocr.amount > 0 ? ocr.amount : null), 'otro_concepto');
        const huellasOtro = huellasConLectura({ sha: shaArchivo, ocr, storagePath, parentId });
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated',
            matched_parent_id: parentId,
            error_message: otro.senal.mixto
                ? motivoOtroConcepto(otro.senal, otro.reparto)
                : await motivoDeOtroConcepto({ senal: otro.senal, fila, parentId, llaves: opts.llaves, ocr }),
            ...(otro.senal.mixto && huellasOtro ? { pregunta_ocr: huellasOtro } : {}),
        });
        log?.info?.({ queueId: fila.id, concepto: otro.senal.concepto, fuente: otro.senal.fuente }, '[wa-queue] otro concepto: a la escuela');
        return;
    }

    // Lo que la familia ESCRIBIÓ con la foto (pie y textos cercanos) y si el
    // monto cuadra (Dynasty 2026-10-09: «envío saldo sept 15 - oct 15 $80.000»
    // se estampó como pago nuevo en la mensualidad de $150.000). Ver
    // whatsapp-cobro-por-texto.service.
    const montoLeido = typeof ocr.amount === 'number' && ocr.amount > 0 ? ocr.amount : null;
    // Montos con el recargo del enlace de pago de cada cobro (2026-10-13).
    const recargos = await cargarRecargos(fila.school_id, pendientes);
    // Huellas para que la bandeja cierre sola la fila cuando se decida el pago.
    const huellas = huellasConLectura({ sha: shaArchivo, ocr, storagePath, parentId });
    const lectura = leerTextosDelComprobante(fila.media_caption, await cercanos(), pendientes);
    const permiteAbonos = await escuelaRecibeAbonos(fila.school_id);
    const porTexto = decidirCobroPorTexto({
        pendientes,
        parciales: await cobrosParcialesDe(fila.school_id, parentId, opts.llaves),
        monto: montoLeido,
        lectura,
        permiteAbonos,
        recargos,
        // (H1) 2a mira lo escrito (persona, concepto, mes) y las personas del teléfono antes de tomar un sobrante.
        textos: await escrito(),
        // (Auditoría 7, regla 4) TODO lo escrito en la ventana (sin filtrar) decide si el recordatorio vale.
        ventana: await cercanos(),
        nota: ocr.description ?? null,
        personasExtra,
        pagador: parentId ? `p:${parentId}` : null,
        // (2026-11-27) El recordatorio al que responde: solo se lee con 2+ cobros posibles.
        recordados: pendientes.length >= 2 ? await cobrosRecordadosAlContacto(fila) : [],
    });
    // (R8, auditoría 1–16 nov 2026) Pago partido: $9.000 + $81.000 = la cuota de $90.000 dio `monto_no_cuadra` dos
    // veces. Antes de cerrar (o preguntar) por un monto que no cuadra, se suman los comprobantes del mismo contacto
    // de los últimos 10 minutos; si la suma calza con un cobro abierto, a la bandeja como ACCIÓN con esa propuesta
    // (no se aplica solo: un cobro admite un comprobante).
    if (montoLeido !== null && pendientes.length && !pendientes.some((p) => mismoMonto(Number(p.amount), montoLeido))
        && (porTexto?.tipo === 'preguntar' || (porTexto?.tipo === 'a_la_escuela' && porTexto.codigo === 'monto_no_cuadra'))) {
        const partido = pagoPartido(await comprobantesRecientesSinAplicar(fila), montoLeido, pendientes);
        if (partido) {
            const m = motivoPagoPartido({
                partes: partido.partes, monto: montoLeido, total: partido.total,
                descripcion: describirPago(partido.cobro), cobroId: partido.cobro.id,
            });
            await responder(textoPagoPartido(partido.total, partido.partes.length + 1), 'pago_partido');
            await cerrar(fila.id, 'ignored', {
                result_type: 'escalated', matched_parent_id: parentId, matched_child_id: partido.cobro.child_id,
                error_message: motivoConPropuesta(m.base, m.propuesta),
                ...(huellas ? { pregunta_ocr: huellas } : {}),
            });
            // Las partes anteriores dejan de decir «monto no cuadra»: son del mismo pago. UNA actualización.
            await supabase.from('whatsapp_inbound_queue')
                .update({ error_message: motivoConPropuesta(`${CODIGO_PAGO_PARTIDO}: parte de un pago de ${pesos(partido.total)} para ${describirPago(partido.cobro)}`, `Propuesta → ver la fila ${fila.id}, que trae la suma y el cobro`) })
                .in('id', partido.partes.map((p) => p.id)).eq('status', 'ignored');
            log?.info?.({ queueId: fila.id, paymentId: partido.cobro.id, partes: partido.partes.length + 1 }, '[wa-queue] pago partido: a la bandeja con la suma');
            return;
        }
    }
    if (porTexto?.tipo === 'a_la_escuela') {
        // (Plan B4) El monto es exactamente un precio de la escuela (matrícula,
        // uniformes, clínica): eso pesa más que «abono de la mensualidad». Se
        // crea el cobro y se aplica. Si no calza, quedan los precios para la
        // pregunta de concepto.
        let porMontoB4: MotivoDeFamilia | null = null;
        if (b4.activo && porTexto.codigo === 'monto_no_cuadra' && !lectura.saldo) {
            porMontoB4 = await motivoPorMontoDeFamilia(argsB4);
            if (porMontoB4.atendida) return;
        }
        // Pago esperado (spec 3.5): un monto MENOR a la cuota es un ABONO, no un
        // cambio de plan (esa regla se descartó). Queda EN REVISIÓN con la
        // propuesta armada y nunca se aprueba solo.
        const esperado = porTexto.codigo === 'monto_no_cuadra'
            ? await pagoEsperadoDeLaFila(fila.school_id, parentId, opts.llaves, montoLeido, pendientes)
            : null;
        if (esperado?.pagoAbono) {
            const destino = esperado.pagoAbono;
            log?.info?.({ queueId: fila.id, paymentId: destino.id }, '[wa-queue] monto menor a la cuota: abono en revisión');
            await aplicarComprobante({
                queueId: fila.id, schoolId: fila.school_id, parentId, storagePath, sha: shaArchivo, ocr,
                responder, alFallar, log,
            }, destino, pendientes.filter((x) => x.id !== destino.id), {
                soloRevision: true,
                motivo: `abono_en_revision: ${esperado.texto}`,
                nota: `Quedan *${cop(destino.amount - (montoLeido as number))}* para completar ${cop(destino.amount)}.`,
            });
            return;
        }
        // Concepto solo si el monto no calza con una mensualidad (spec 3.3).
        const cobroDelMonto = pendientes.find((p) => p.id === porTexto.pagoId);
        if (porTexto.codigo === 'monto_no_cuadra' && montoLeido !== null && cobroDelMonto && esperado && !lectura.saldo
            && categoriaDelCobro({ payment_category: cobroDelMonto.categoria ?? null, concept: cobroDelMonto.concept }) === 'mensualidad') {
            if (await preguntarConcepto({
                fila, parentId, llaves: opts.llaves, ocr, sha: shaArchivo, storagePath, responder,
                propuesta: esperado?.texto ?? null,
                opciones: porMontoB4 && porMontoB4.tipo !== 'es_cuota' ? opcionesDeMotivo(porMontoB4.precios, montoLeido) : undefined,
            })) return;
        }
        await responder(porTexto.mensaje, 'comprobante_a_la_escuela');
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated',
            matched_parent_id: parentId,
            error_message: motivoConPropuesta(`${porTexto.codigo}: ${porTexto.resumen}`,
                // El monto es N × un artículo (solo o con la matrícula): la escuela lo lee en la nota.
                [esperado?.texto, porMontoB4?.conCantidad ? propuestaConCantidad(porMontoB4.conCantidad, ocr.originName, montoLeido) : null]
                    .filter(Boolean).join(' · ') || null),
            ...(huellas ? { pregunta_ocr: huellas } : {}),
        });
        log?.info?.({ queueId: fila.id, codigo: porTexto.codigo, paymentId: porTexto.pagoId }, '[wa-queue] a la escuela por monto/texto');
        return;
    }

    // (Sombra #189, 2026-11-27) Sin monto leído (PDF o imagen que el lector no pudo leer) NUNCA se aplica solo: la
    // escuela lo abre y lo ubica. A la familia, solo «recibido».
    if (montoLeido === null && pendientes.length) {
        await responder(textoRecibidoALaEscuela(null), 'comprobante_a_la_escuela');
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated', matched_parent_id: parentId,
            error_message: motivoConPropuesta(
                `${CODIGO_MONTO_SIN_LEER}: no se pudo leer el valor del comprobante${lectura.texto ? ` («${lectura.texto}»)` : ''}`,
                `Propuesta → abrir el archivo y aplicarlo al cobro que corresponda (abiertos: ${pendientes.slice(0, 3).map((p) => describirPago(p)).join(' | ')})`),
            ...(huellas ? { pregunta_ocr: huellas } : {}),
        });
        log?.info?.({ queueId: fila.id }, '[wa-queue] comprobante sin monto leído: a la escuela');
        return;
    }

    let match = porTexto?.tipo === 'aplicar'
        ? { tipo: 'unico' as const, pago: porTexto.pago }
        : porTexto?.tipo === 'preguntar'
            ? { tipo: 'preguntar' as const, opciones: porTexto.opciones }
            : resolverPago(pendientes, ocr.amount ?? null);
    if (porTexto?.tipo === 'aplicar') {
        log?.info?.({ queueId: fila.id, paymentId: porTexto.pago.id, motivo: porTexto.motivo }, '[wa-queue] cobro elegido por el texto/antigüedad');
    }
    // Pagó de más: se toma igual; lo de más queda como saldo a favor al aprobar.
    const notaExcedente = porTexto?.tipo === 'aplicar' && porTexto.motivo === 'excedente' && porTexto.excedente
        ? textoExcedente(porTexto.excedente)
        : undefined;

    // El monto no desempata: ¿la familia dijo a cuál iba? (P3)
    // (Si la pregunta la pidió el monto que no cuadra, la pista no la salta.)
    if (match.tipo === 'preguntar' && porTexto?.tipo !== 'preguntar') {
        const elegido = elegirPorPista(pendientes, await pistaDeCobro(fila));
        if (elegido) {
            log?.info?.({ queueId: fila.id, paymentId: elegido.id }, '[wa-queue] cobro elegido por la pista del texto');
            match = { tipo: 'unico', pago: elegido };
        }
    }

    // (R4, auditoría 1–16 nov 2026) El nombre del pie o de la nota manda sobre el hijo por defecto: pie «Mensualidad
    // Isabella Rodríguez Amórtegui» y se preguntó por la hermana. Antes de «¿a cuál de estos cobros?», los del hijo
    // que la familia nombró (pie, nota del comprobante, textos de la ráfaga) y, si dijo el mes, los de ese mes: con
    // UNO por el monto del comprobante se aplica sin preguntar; con varios, se pregunta solo entre los suyos.
    if (match.tipo === 'preguntar') {
        const acotado = acotarCobrosPorLoEscrito(pendientes, soloLoDelPago(fila.media_caption, ocr.description, await cercanos(), pendientes), montoLeido,
            [...await cercanos(), ocr.description]);
        if (acotado.elegido) {
            log?.info?.({ queueId: fila.id, paymentId: acotado.elegido.id, por: acotado.por }, '[wa-queue] cobro elegido por el hijo que nombra el pie o la nota');
            match = { tipo: 'unico', pago: acotado.elegido };
        } else if (acotado.opciones && acotado.opciones.length >= 2) {
            match = { tipo: 'preguntar', opciones: acotado.opciones.slice(0, 5) };
        }
    }

    // (H16, 2026-11-27) `resolverPago` con UN solo pendiente devuelve `unico` sin mirar el monto. Con abonos
    // permitidos, un monto MENOR que ese cobro no es su pago completo: queda en revisión como abono (nunca se
    // aprueba solo) y se dice cuánto falta, igual que `pagoEsperadoDeLaFila`.
    if (match.tipo === 'unico' && porTexto?.tipo !== 'aplicar' && montoLeido !== null
        && montoLeido < Number(match.pago.amount) && !montoCubreElCobro(match.pago, montoLeido)
        && !(recargos.get(match.pago.id) ?? []).includes(montoLeido)) {
        const destino = match.pago;
        // (H2) Un único pendiente con un monto que no cuadra y varias personas en el teléfono: nunca solo.
        const dudosoAbono = await revisar([destino], { montoNoCuadra: true });
        if (dudosoAbono) { await dudosoALaEscuela(dudosoAbono, [destino]); return; }
        // (Sombra #333, 2026-11-27) Monto menor SIN texto y más de un deportista en el teléfono (aunque solo uno tenga
        // cobro abierto): puede ser de otro (la «clase del domingo» de la hermana, que la escuela creó al otro día).
        // Nunca un abono automático a un cobro elegido: a la escuela.
        const sinTexto = !(await escrito()).some((t) => !!t && !!String(t).trim());
        const deportistasDelTelefono = new Set([
            ...pendientes.map((p) => p.child_id ? `c:${p.child_id}` : (p.persona ?? p.atleta ?? '')),
            ...personasExtra.map((x) => x.clave).filter((k) => k.startsWith('c:') || k.startsWith('u:')),
        ].filter(Boolean));
        if (sinTexto && deportistasDelTelefono.size > 1) {
            await dudosoALaEscuela({
                codigo: 'varias_personas',
                resumen: `La familia mandó ${cop(montoLeido)} sin texto: es menos que ${describirPago(destino)} y en el teléfono hay más de un deportista. `
                    + 'No se aplicó como abono: revisen de quién y de qué es.',
            }, [destino]);
            return;
        }
        // (Sombra #333) Un «abono» de menos del 20 % del cobro no lo explica ese cobro (0.000 sobre una mensualidad de
        // 45.000 era la clase del domingo de la sobrina): a la escuela, nunca un abono elegido solo. Misma regla que la
        // recuperación (ABONO_MINIMO).
        if (montoLeido < Number(destino.amount) * ABONO_MINIMO_DEL_COBRO) {
            await dudosoALaEscuela({
                codigo: 'varias_personas',
                resumen: `La familia mandó ${cop(montoLeido)}: es menos del ${ABONO_MINIMO_DEL_COBRO * 100} % de ${describirPago(destino)}, así que ese cobro no lo explica. `
                    + 'No se aplicó como abono: revisen de qué es (otra clase, otro deportista, otro concepto).',
            }, [destino]);
            return;
        }
        log?.info?.({ queueId: fila.id, paymentId: destino.id }, '[wa-queue] único pendiente y monto menor: abono en revisión');
        await aplicarComprobante({
            queueId: fila.id, schoolId: fila.school_id, parentId, storagePath, sha: shaArchivo, ocr,
            responder, alFallar, log,
        }, destino, pendientes.filter((x) => x.id !== destino.id), {
            soloRevision: true,
            motivo: `abono_en_revision: ${cop(montoLeido)} de ${describirPago(destino)} (único cobro pendiente; monto menor)`,
            nota: `Quedan *${cop(Number(destino.amount) - montoLeido)}* para completar ${cop(Number(destino.amount))}.`,
        });
        return;
    }

    if (match.tipo === 'sin_pendientes') {
        // (d) ¿Ya estaba registrado? Un pago aprobado con la misma referencia, o
        // por el mismo monto en esos días: se dice, no se escala.
        const ya = await pagoYaRegistrado(fila.school_id, { parentId, ...(opts.llaves ?? {}) }, ocr,
            fila.created_at ?? new Date().toISOString());
        // (D6, auditoría 5) «Ya estaba registrado» SOLO con la MISMA referencia (la misma imagen la ataja antes
        // `atenderComprobanteRepetido`). Por monto y fecha puede ser un pago nuevo del mismo valor (el adelanto del mes
        // siguiente): a la familia «recibido» y a la escuela como ACCIÓN, nunca cerrado como informativo.
        // (M5, auditoría 9) No se pudo verificar la referencia (falló la consulta): a la escuela, sin crear ni aplicar nada.
        if (ya && ya.por === 'sin_verificar') {
            await responder(textoRecibidoALaEscuela(montoLeido), 'comprobante_a_la_escuela');
            await cerrar(fila.id, 'ignored', {
                result_type: 'escalated', matched_parent_id: parentId,
                error_message: `sin_pendientes: la familia mandó ${montoLeido !== null ? cop(montoLeido) : 'un comprobante'} y no tiene cobros abiertos. `
                    + 'No se pudo verificar si esa referencia ya estaba registrada (falló la consulta): revisen antes de registrarlo.',
            });
            return;
        }
        if (ya && ya.por === 'referencia') {
            await responder(TEXTO_YA_REGISTRADO, 'ya_registrado');
            await cerrar(fila.id, 'ignored', {
                result_type: 'none', result_ref_id: ya.id, matched_parent_id: parentId,
                error_message: `ya registrado: ${ya.concept ?? ya.id}`,
            });
            return;
        }
        if (ya) {
            await responder(textoRecibidoALaEscuela(montoLeido), 'comprobante_a_la_escuela');
            await cerrar(fila.id, 'ignored', {
                result_type: 'escalated', result_ref_id: ya.id, matched_parent_id: parentId,
                error_message: `sin_pendientes: la familia mandó ${montoLeido !== null ? cop(montoLeido) : 'un comprobante'} y no tiene cobros abiertos. `
                    + `Hay un pago aprobado del mismo valor en esos días (${ya.concept ?? ya.id}), pero con otra referencia o sin ella: `
                    + 'puede ser un pago NUEVO (por ejemplo, el mes siguiente por adelantado). Revisen y regístrenlo si es nuevo.',
            });
            return;
        }
        // (R6, auditoría 1–16 nov 2026) Sin un cobro abierto por ese monto y el pie, la nota o los textos hablan
        // de un torneo, un equipo, un club o una liga: no se pregunta «¿de qué mes?» ni «¿de cuál deportista?».
        const textosDelPago = [fila.media_caption, ocr.description, ...(await cercanos())];
        const deTorneo = senalDeTorneoOClub(textosDelPago);
        if (deTorneo) {
            await torneoOClubALaEscuela({ fila, responder, ocr, sha: shaArchivo, storagePath, parentId, dijo: deTorneo, log });
            return;
        }
        // (Plan B4) Sin cobros pero el monto es un precio de la escuela: se crea
        // el cobro y se aplica. Si no calza con nada (y no es una cuota), se
        // pregunta de qué es con los motivos que tienen precio.
        if (b4.activo) {
            const r = await motivoPorMontoDeFamilia(argsB4);
            if (r.atendida) return;
            // N × un artículo (solo o con la matrícula): no se crea ni se pregunta; a la escuela con la propuesta.
            if (r.conCantidad) {
                await conCantidadALaEscuela(argsB4, r.conCantidad);
                log?.info?.({ queueId: fila.id }, '[wa-queue] monto con cantidad de un artículo: a la escuela con la propuesta');
                return;
            }
            const opciones = r.tipo === 'ninguno' || r.tipo === 'ambiguo' ? opcionesDeMotivo(r.precios, montoLeido) : [];
            if (opciones.length && await preguntarConcepto({
                fila, parentId, llaves: opts.llaves, ocr, sha: shaArchivo, storagePath, responder, propuesta: null, opciones,
            })) return;
        }
        // Spec 3.3: sin cobros → se pregunta el mes (o de cuál deportista, si son
        // varios) con botones. Elegirlo NO crea ni aplica nada: va a la bandeja
        // con la propuesta «crear el cobro de ese mes y aplicar».
        if (await preguntarMesOQuien({
            fila, parentId, llaves: opts.llaves, ocr, sha: shaArchivo, storagePath, responder,
            textos: soloLoDelPago(fila.media_caption, ocr.description, await cercanos()),
            ventana: [...await cercanos(), ocr.description],
            alFallar, log,
        })) return;
        // (R2, auditoría 1–16 nov 2026) Un comprobante REAL de una familia sin cobros abiertos (13 filas; al menos
        // 3 eran pagos de otra cosa) ya no cierra «sin pagos pendientes» / informativo: queda en ACCIÓN con el
        // monto y la propuesta. A la familia, que llegó y que lo mira la escuela (nunca «quedó registrado»).
        const esPagoReal = montoLeido !== null && pareceComprobanteDePago(ocr);
        const propuestaSinPendientes = async () => {
            const ds = await deportistasParaPreguntar(fila.school_id, {
                parentId, childIds: opts.llaves?.childIds, unregisteredIds: opts.llaves?.unregisteredIds,
            }).catch(() => []);
            return motivoSinPendientesConPago({
                monto: montoLeido as number, quienPago: ocr.originName ?? null, deportistas: ds.map((d) => d.nombre),
                fecha: ocr.date ?? null, dice: fila.media_caption ?? ocr.description ?? null,
            });
        };
        if (!parentId) {
            // Sin cuenta y sin cobros por la ficha: lo aplica la escuela, como antes (ahora con monto y propuesta).
            await responder(M.escaladoSinAcudiente, 'familia_sin_cuenta');
            await cerrar(fila.id, 'ignored', {
                result_type: 'escalated',
                error_message: motivoConPropuesta('familia_sin_cuenta: la ficha no tiene cobros pendientes',
                    esPagoReal ? (await propuestaSinPendientes()).propuesta : null),
                ...(huellas ? { pregunta_ocr: huellas } : {}),
            });
            return;
        }
        if (esPagoReal) {
            const m = await propuestaSinPendientes();
            await responder(textoSinPendientesALaEscuela(montoLeido), 'sin_pendientes');
            await cerrar(fila.id, 'ignored', {
                result_type: 'escalated', matched_parent_id: parentId,
                error_message: motivoConPropuesta(m.base, m.propuesta),
                ...(huellas ? { pregunta_ocr: huellas } : {}),
            });
            log?.info?.({ queueId: fila.id }, '[wa-queue] sin cobros abiertos y un pago real: a la bandeja como acción');
            return;
        }
        await responder(M.sinPendientes, 'sin_pendientes');
        await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: 'sin pagos pendientes' });
        return;
    }

    // UNA transferencia que suma exacto varios cobros (dos hijos; o mensualidad +
    // inscripción + seguro del alta, 2026-10-10). Un comprobante se estampa en
    // UN cobro (`uq_payments_school_ocr_reference`). Desde el 2026-10-13 se
    // aplica a TODOS, empezando por el más antiguo: ese lleva la referencia, el
    // sha y el veredicto (contra la suma), y los demás quedan en revisión con
    // el mismo archivo y una nota (RPC wa_cubrir_cobros_con_comprobante, una
    // transacción). La escuela los aprueba como siempre.
    if (match.tipo === 'combinacion') {
        // (H1/C29) Lo escrito manda también en una suma: otra persona, otro concepto, o varios meses del mismo
        // deportista (pago adelantado): a la escuela con la repartición, no se aplica solo.
        const dudosoSuma = await revisar(match.pagos);
        if (dudosoSuma) { await dudosoALaEscuela(dudosoSuma, match.pagos); return; }
        const [principal, ...cubre] = ordenarDelMasAntiguo(match.pagos);
        log?.info?.({ queueId: fila.id, cobros: match.pagos.map((p) => p.id) }, '[wa-queue] un comprobante, varios cobros: a todos');
        await aplicarComprobante({
            queueId: fila.id, schoolId: fila.school_id, parentId, storagePath, sha: shaArchivo, ocr,
            responder,
            alFallar,
            log,
        }, principal, pendientes.filter((x) => !match.pagos.some((m) => m.id === x.id)), {
            esperado: match.pagos.reduce((s, p) => s + Number(p.amount), 0),
            cubre,
        });
        return;
    }

    if (match.tipo === 'preguntar') {
        const texto = mensajeElegirPago(match.opciones);
        // (c) Con botones (concepto + monto): tocar es más fácil que escribir «2».
        const salida = await responder(texto, 'ask_cual_pago', botonesDeCobros(match.opciones)) as SalidaDePregunta;
        // (2026-12-01, Monster 7cfd0618) La pregunta no salió porque la escuela está en el chat: nadie va a contestar
        // «¿a cuál cobro?». El comprobante pasa YA a «Por clasificar» (vía `cerrar`) con las opciones, en vez de quedar
        // esperando una respuesta que no se pidió.
        if ((salida as any)?.silenciado) {
            preguntasSilenciadas.delete(fila.id);
            await cerrar(fila.id, 'ignored', {
                result_type: 'escalated', matched_parent_id: parentId,
                error_message: motivoCualCobroConLaEscuela(match.opciones),
            });
            log?.info?.({ queueId: fila.id }, '[wa-queue] ¿a cuál cobro? con la escuela en el chat: a «Por clasificar», callado');
            return;
        }
        await esperarAlUsuario(fila.id, {
            opciones: match.opciones,
            ocr,
            sha: crypto.createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex'),
            storagePath,
            parentId,
            enFila: salida?.enFila,
        });
        return;
    }

    // Un solo destino: se estampa el comprobante Y SU VEREDICTO.
    const pago: PagoPendiente = match.pago;
    const sha = crypto.createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex');
    // (H1/H2/R4) El último control: lo escrito no contradice el cobro (persona, concepto, mes).
    const dudoso = await revisar([pago]);
    if (dudoso) { await dudosoALaEscuela(dudoso, [pago]); return; }

    await aplicarComprobante({
        queueId: fila.id, schoolId: fila.school_id, parentId, storagePath, sha, ocr,
        responder,
        alFallar,
        log,
    }, pago, pendientes.filter((x) => x.id !== pago.id), {
        esperado: montoEsperado(pago, montoLeido, recargos),
        nota: notaExcedente,
    });
}

/**
 * Lo que se le dice a la familia cuando UN comprobante cubre varios cobros.
 * Nombra cada cobro (el pago único con su concepto: «Inscripción — …») y no
 * promete aplicarlo: lo reparte la escuela. Pura.
 */
export function textoVariosCobros(monto: number, pagos: PagoPendiente[]): string {
    return `Recibí tu comprobante por ${cop(monto)} 📄 Cubre estos cobros:\n\n` +
        `${pagos.map((p) => `• ${describirPago(p)}`).join('\n')}\n\n` +
        'Como es un solo pago para varios cobros, se lo paso a la escuela para que lo reparta ' +
        'entre ellos y te confirme por aquí.';
}

/** `error_message` de la fila (la pantalla «Comprobantes sin resolver» lo muestra). Pura. */
/**
 * `error_message` del comprobante que llegó con la escuela en el chat y no se sabe a qué cobro va (la pregunta no
 * se hizo). Empieza con el motivo «la escuela tomó la conversación» (bandeja `escuela_tomo` → «Por clasificar»). Pura.
 */
export function motivoCualCobroConLaEscuela(opciones: PagoPendiente[]): string {
    return `${MOTIVO_ESCUELA_TOMO_EN_BANDEJA} — no se preguntó a qué cobro va; opciones: ${opciones.map((p) => describirPago(p)).join(' | ')}`
        .slice(0, 500);
}

export function motivoVariosCobros(pagos: PagoPendiente[]): string {
    return `varios_cobros: un comprobante cubre ${pagos.length} cobros (${pagos.map((p) => describirPago(p)).join(' | ')}): repartirlo a mano`
        .slice(0, 500);
}

// ─── La misma foto otra vez (auditoría 2026-10-07, …0340) ────────────────────

/** Días en los que la misma imagen (sha256) de la familia cuenta como repetida. */
export const DIAS_COMPROBANTE_REPETIDO = 7;
/** Si ya se dijo «ya lo había recibido» hace menos de esto, se calla. */
export const VENTANA_SILENCIO_REPETIDO_MS = 10 * 60_000;
/** error_message de la fila cerrada por repetida: marca el aviso para el freno. */
export const MOTIVO_COMPROBANTE_REPETIDO = 'comprobante ya recibido (misma imagen)';
export const TEXTO_COMPROBANTE_REPETIDO = 'Este comprobante ya lo había recibido 👍';

/** El cobro de la familia que ya tiene esta imagen (≤ 7 días), o null. Nunca lanza. */
export async function cobroConLaMismaImagen(
    schoolId: string, parentId: string | null, sha: string, ahora = Date.now(),
    /** Familia sin cuenta: la misma imagen en un cobro de sus fichas. */
    llaves?: LlavesDeFicha,
): Promise<{ id: string; concept: string | null; status: string; payment_category?: string | null; due_date?: string | null } | null> {
    try {
        const porFicha = [
            ...(llaves?.childIds.length ? [`child_id.in.(${llaves.childIds.join(',')})`] : []),
            ...(llaves?.unregisteredIds.length ? [`unregistered_athlete_id.in.(${llaves.unregisteredIds.join(',')})`] : []),
        ];
        if (!parentId && !porFicha.length) return null;
        let q = supabase.from('payments')
            .select('id, concept, status, payment_category, due_date')
            .eq('school_id', schoolId);
        q = porFicha.length
            ? q.or([...(parentId ? [`parent_id.eq.${parentId}`] : []), ...porFicha].join(','))
            : q.eq('parent_id', parentId as string);
        const { data, error } = await q
            .eq('receipt_image_sha256', sha)
            .gte('receipt_verdict_at', new Date(ahora - DIAS_COMPROBANTE_REPETIDO * 24 * 3600_000).toISOString())
            .limit(1);
        if (error || !Array.isArray(data) || !data.length) return null;
        const p = data[0] as any;
        return { id: p.id, concept: p.concept ?? null, status: p.status, payment_category: p.payment_category ?? null, due_date: p.due_date ?? null };
    } catch {
        return null;
    }
}

/** ¿Este contacto ya recibió «ya lo había recibido» hace < 10 min? Nunca lanza. */
async function repetidoAvisadoHacePoco(fila: FilaCola, ahora = Date.now()): Promise<boolean> {
    try {
        const { data } = await supabase.from('whatsapp_inbound_queue')
            .select('id')
            .eq('integration_id', fila.integration_id)
            .eq('wa_phone_number', fila.wa_phone_number)
            .eq('error_message', MOTIVO_COMPROBANTE_REPETIDO)
            .neq('id', fila.id)
            .gte('processed_at', new Date(ahora - VENTANA_SILENCIO_REPETIDO_MS).toISOString())
            .limit(1);
        return Array.isArray(data) && data.length > 0;
    } catch {
        return false;
    }
}

/**
 * Si la imagen (sha256) ya está en un cobro de esta familia de los últimos 7
 * días: «Este comprobante ya lo había recibido 👍» una vez —o nada si ya se
 * dijo hace < 10 min— y la fila se cierra apuntando a ese cobro. Nunca
 * contradice la primera respuesta. Devuelve true si la atendió.
 */
async function atenderComprobanteRepetido(
    fila: FilaCola,
    parentId: string | null,
    sha: string,
    responder: (texto: string, paso: string) => Promise<unknown>,
    log?: Logger,
    llaves?: LlavesDeFicha,
): Promise<boolean> {
    const previo = await cobroConLaMismaImagen(fila.school_id, parentId, sha, Date.now(), llaves);
    if (!previo) return false;
    // (H11, Monster 2026-11-18) La MISMA foto reenviada con un pie que corrige el cobro donde quedó («Sara
    // Valentina mensualidad y camisetas» y estaba en el torneo): no es «ya lo había recibido», es una corrección.
    // Queda en la bandeja como reclamo apuntando al cobro, y a la familia «le paso tu mensaje a la escuela».
    const correccion = fila.media_caption
        ? esCorreccionDeResultado(fila.media_caption, {
            paso: 'resultado_comprobante', texto: previo.concept, minutos: 0,
            // (I-4) Contra la categoría y el mes del cobro donde está la imagen, no contra su texto.
            cobro: { concept: previo.concept, categoria: previo.payment_category ?? null, due_date: previo.due_date ?? null },
        })
        : null;
    if (correccion) {
        await responder(TEXTO_RECLAMO_RECIBIDO, 'reclamo_de_resultado');
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated',
            result_ref_id: previo.id,
            matched_parent_id: parentId,
            error_message: motivoReclamo({
                texto: fila.media_caption as string, correccion, paso: 'comprobante_repetido',
                previo: `la misma imagen ya está en ${previo.concept ?? previo.id} (${previo.status})`,
            }).slice(0, 500),
        });
        log?.info?.({ queueId: fila.id, paymentId: previo.id }, '[wa-queue] misma imagen con un pie que corrige: reclamo a la bandeja');
        return true;
    }
    const callar = await repetidoAvisadoHacePoco(fila);
    if (!callar) await responder(TEXTO_COMPROBANTE_REPETIDO, 'comprobante_repetido');
    await cerrar(fila.id, 'ignored', {
        result_type: 'none',
        result_ref_id: previo.id,
        matched_parent_id: parentId,
        error_message: MOTIVO_COMPROBANTE_REPETIDO,
    });
    log?.info?.({ queueId: fila.id, paymentId: previo.id, callar }, '[wa-queue] misma imagen ya recibida');
    return true;
}

/**
 * Busca si el documento del deportista ya existe en `children` de esta
 * escuela, o en otra fila de `enrollment_form_intake` todavía sin aprobar —
 * ver §6.1 de alta-atleta-por-foto-hoja-matricula.md. Solo corre si el OCR
 * pudo leer el documento; sin documento no hay llave confiable y se deja la
 * decisión al admin en el inbox (fase 4).
 */
async function buscarDuplicadoDeMatricula(
    schoolId: string,
    docNumber: string | null,
): Promise<{ duplicateOfChildId: string | null; duplicateOfIntakeId: string | null }> {
    if (!docNumber) return { duplicateOfChildId: null, duplicateOfIntakeId: null };
    const docNorm = docNumber.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    if (!docNorm) return { duplicateOfChildId: null, duplicateOfIntakeId: null };

    const { data: existingChild } = await supabase
        .from('children')
        .select('id')
        .eq('school_id', schoolId)
        .eq('doc_number', docNorm)
        .maybeSingle();
    if (existingChild) return { duplicateOfChildId: existingChild.id as string, duplicateOfIntakeId: null };

    // Sin filtro JSONB en el query (evitar depender de sintaxis ->> del
    // cliente): son pocas filas abiertas por escuela, se filtra en memoria.
    const { data: abiertas } = await supabase
        .from('enrollment_form_intake')
        .select('id, extracted')
        .eq('school_id', schoolId)
        .in('status', ['pending', 'processing', 'waiting_review']);

    const otra = (abiertas ?? []).find((row: any) => {
        const otroDoc = (row.extracted as EnrollmentFormResult | null)?.docNumber;
        return otroDoc && otroDoc.replace(/[^0-9A-Za-z]/g, '').toUpperCase() === docNorm;
    });

    return { duplicateOfChildId: null, duplicateOfIntakeId: (otra?.id as string) ?? null };
}

/** Encola la matrícula extraída en `enrollment_form_intake`, con su chequeo de duplicados, y cierra la fila de WhatsApp. */
async function encolarMatricula(
    fila: FilaCola,
    storagePath: string,
    enrollment: EnrollmentFormResult,
    responder: (texto: string, paso: string) => Promise<unknown>,
    log?: Logger,
): Promise<void> {
    const { duplicateOfChildId, duplicateOfIntakeId } = await buscarDuplicadoDeMatricula(fila.school_id, enrollment.docNumber);

    const { data: intake, error: intakeErr } = await supabase
        .from('enrollment_form_intake')
        .insert({
            school_id: fila.school_id,
            integration_id: fila.integration_id,
            wa_message_id: fila.wa_message_id,
            wa_phone_number: fila.wa_phone_number,
            media_id: fila.media_id,
            storage_path: storagePath,
            status: 'waiting_review',
            extracted: enrollment,
            duplicate_of_child_id: duplicateOfChildId,
            duplicate_of_intake_id: duplicateOfIntakeId,
        })
        .select('id')
        .single();

    if (intakeErr || !intake) {
        log?.error?.({ err: intakeErr?.message, queueId: fila.id }, '[wa-queue] no se pudo encolar la matrícula');
        await reintentar(fila, `no se pudo encolar la matrícula: ${intakeErr?.message}`, log);
        return;
    }

    const aviso = duplicateOfChildId
        ? 'Recibí la hoja de matrícula 📋 El documento ya existe para un atleta activo de la escuela — ' +
          'la dejé en revisión para que decidas si vinculas los datos nuevos o la descartas, no crea un atleta duplicado.'
        : duplicateOfIntakeId
        ? 'Recibí la hoja de matrícula 📋 Ya había otra foto con el mismo documento esperando revisión — las agrupé.'
        : 'Recibí la hoja de matrícula 📋 La dejé lista para que la revises y confirmes los datos antes de crear al atleta.';

    await responder(aviso, 'matricula_encolada');
    // `result_type` NO puede ser 'enrollment_form': el CHECK `chk_wa_queue_result`
    // (verificado en la base viva el 2026-10-03) solo admite payment_receipt,
    // glosa, escalated y none. Con 'enrollment_form' el UPDATE fallaba en
    // silencio, la fila quedaba en 'processing', el lease vencía y se volvía a
    // procesar: otra fila en enrollment_form_intake por vuelta, hasta agotar
    // los reintentos y terminar 'failed'. La matrícula se ubica por `result_ref_id`.
    await cerrar(fila.id, 'done', { result_type: 'none', result_ref_id: intake.id });
    log?.info?.({ queueId: fila.id, intakeId: intake.id, duplicateOfChildId, duplicateOfIntakeId }, '[wa-queue] matrícula encolada');
}

/** Lo que una rama anterior ya leyó del archivo (evita bajarlo y leerlo dos veces). */
interface LecturaPrevia {
    base64: string;
    mime: string;
    storagePath: string;
    ocr: Awaited<ReturnType<typeof extractReceipt>>;
}

/**
 * Foto de PLANILLA DE ASISTENCIA de un entrenador o de la dueña (spec
 * whatsapp-conversacion-v2-dynasty §3.8, camino 1). Va ANTES de la decisión de
 * `decidirAdjunto` porque al coach (rol que `wa_identify_staff_admin_by_phone` no
 * ve) se le clasifica como «desconocido» o «familia», y no depende del asistente:
 * la asistencia del equipo no es una respuesta del bot a una familia, así que
 * corre con `ai_enabled=false` y con la conversación tomada (el resumen sale
 * igual: quien escribió acaba de hacerlo y la ventana de 24 h está abierta).
 *
 * Orden de lectura (§4.1 de alta-atleta-por-foto-hoja-matricula.md, se respeta):
 *   1. ¿Es staff? (una RPC, sin OCR). Si no, no se hace nada: el flujo sigue igual.
 *   2. Si el texto cercano habla de pago, es un comprobante: no se gasta OCR.
 *   3. `extractReceipt` primero. Comprobante o listado → el flujo de pagos de
 *      siempre (un admin que también es acudiente NO pierde ese camino).
 *   4. Recién entonces el OCR de planillas. `no_aplica` → sigue el flujo normal
 *      (matrícula, etc.) reusando la lectura ya hecha (`previo`).
 * Costo: una lectura extra de planillas solo en las fotos de staff que no son
 * comprobante.
 *
 * La fila se cierra `done` / `result_type='none'` (el CHECK `chk_wa_queue_result`
 * no admite valores nuevos) con `result_ref_id` = la fila de
 * `attendance_sheet_intake`, igual que la matrícula con `enrollment_form_intake`.
 */
async function intentarPlanillaDeStaff(
    fila: FilaCola,
    wa: WhatsAppIntegration,
    conversationId: string | null,
    log?: Logger,
): Promise<{ atendida: true } | { atendida: false; previo?: LecturaPrevia }> {
    const staff = await identificarStaffPorTelefono(fila.integration_id, fila.wa_phone_number);
    if (staff.resultado !== 'staff' || (staff.schoolId && staff.schoolId !== fila.school_id)) return { atendida: false };
    if (textosHablanDePago(await textosCercanos(fila))) return { atendida: false };

    const bajada = await bajarYGuardarArchivo(fila, wa, log);
    if (!bajada.ok) return { atendida: true }; // ya reintentó o cerró la fila
    const { base64, mime, storagePath } = bajada;

    let ocr: LecturaPrevia['ocr'];
    try {
        ocr = await extractReceipt(base64, mime);
        anotarLectura(fila, ocr, base64);
    } catch (err: any) {
        await reintentar(fila, `OCR (comprobantes) no disponible: ${err?.message ?? err}`, log);
        return { atendida: true };
    }
    const previo: LecturaPrevia = { base64, mime, storagePath, ocr };
    if (ocr.isReceipt === true || ocr.isTransactionList === true) return { atendida: false, previo };

    const r = await recibirPlanillaDeStaff({
        integration: wa, waId: fila.wa_phone_number, staff, base64, mime, queueId: fila.id, source: 'whatsapp',
    });
    if (r.estado === 'no_aplica') return { atendida: false, previo };

    const bot = await import('../services/whatsapp-bot.service');
    await bot.enviarRespuestaStaff(wa, conversationId, fila.wa_phone_number,
        { texto: r.texto, botones: r.botones },
        { step: 'asistencia_staff', estado: r.estado, queue_id: fila.id, intake_id: r.intakeId ?? null });
    await cerrar(fila.id, 'done', {
        result_type: 'none',
        ...(r.intakeId ? { result_ref_id: r.intakeId } : {}),
        ...(r.estado === 'resumen' || r.estado === 'pregunta_equipo' ? {} : { error_message: `planilla_asistencia: ${r.estado}` }),
    });
    log?.info?.({ queueId: fila.id, estado: r.estado, intakeId: r.intakeId }, '[wa-queue] planilla de asistencia del equipo');
    return { atendida: true };
}

/**
 * Camino nuevo para quien resulta ser owner/admin/school_admin de la
 * escuela (§4.1/§4.2 de alta-atleta-por-foto-hoja-matricula.md). Corre ANTES
 * del gate de acudiente porque un admin no tiene por qué estar identificado
 * como acudiente para poder mandar la foto de una hoja de matrícula.
 *
 * Primero se descarta que sea un comprobante (mismo extractor que ya existe,
 * cero clasificador nuevo): si lo es, y el admin TAMBIÉN es acudiente
 * (escuela chica, el dueño tiene hijos entrenando ahí), sigue el camino de
 * pagos de siempre sin perder esa función. Si no es acudiente, no se aplica
 * —los pagos de terceros/efectivo se registran desde el panel, no por acá—.
 * Si no es comprobante, se prueba como hoja de matrícula.
 */
async function procesarComoStaffAdmin(
    fila: FilaCola,
    wa: WhatsAppIntegration,
    conv: { id?: string; parent_id?: string | null; identified?: boolean } | null | undefined,
    responder: (texto: string, paso: string) => Promise<unknown>,
    log?: Logger,
    previo?: LecturaPrevia,
): Promise<void> {
    let base64: string, mime: string, storagePath: string, ocr: LecturaPrevia['ocr'];
    if (previo) {
        // La rama de planillas ya bajó y leyó el archivo: no se repite.
        ({ base64, mime, storagePath, ocr } = previo);
    } else {
        const bajada = await bajarYGuardarArchivo(fila, wa, log);
        if (!bajada.ok) return;
        ({ base64, mime, storagePath } = bajada);
        try {
            ocr = await extractReceipt(base64, mime);
            anotarLectura(fila, ocr, base64);
        } catch (err: any) {
            await reintentar(fila, `OCR (comprobantes) no disponible: ${err?.message ?? err}`, log);
            return;
        }
    }

    if (ocr.isReceipt === true) {
        let parentId: string | null = (conv?.identified && conv.parent_id) ? conv.parent_id : null;
        if (!parentId) {
            const { data: identificacion } = await supabase.rpc('wa_identify_by_phone', {
                p_integration_id: fila.integration_id,
                p_contact_wa_id: fila.wa_phone_number,
            });
            if ((identificacion as any)?.estado === 'identificado' && (identificacion as any)?.parent_id) {
                parentId = (identificacion as any).parent_id as string;
            }
        }

        if (parentId) {
            // (C24) La dueña/admin también es acudiente: puede estar reenviando el pago de otra familia. Nunca solo.
            await continuarComoComprobante(fila, parentId, responder, base64, mime, storagePath, ocr, log, {
                aLaBandeja: 'lo mandó una persona que administra la escuela y también es acudiente (puede ser el pago de otra familia)',
                remitenteAdministra: true,
            });
            return;
        }

        await responder(
            'Este archivo parece un comprobante de pago. Los pagos de terceros o en efectivo se ' +
            'registran desde el panel de administración, no por este canal.',
            'admin_comprobante_no_acudiente',
        );
        await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: 'admin no acudiente, comprobante no aplicado' });
        return;
    }

    let enrollment: EnrollmentFormResult;
    try {
        enrollment = await extractEnrollmentForm(base64, mime);
    } catch (err: any) {
        await reintentar(fila, `OCR (matrícula) no disponible: ${err?.message ?? err}`, log);
        return;
    }

    if (!enrollment.isEnrollmentForm) {
        await responder(
            'No reconocí este archivo ni como comprobante de pago ni como hoja de matrícula. ' +
            'Si querías registrar un atleta nuevo, envía la foto completa de la hoja.',
            'no_reconocido_admin',
        );
        await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: 'ni comprobante ni matrícula' });
        return;
    }

    await encolarMatricula(fila, storagePath, enrollment, responder, log);
}

/**
 * Qué hace el worker con un adjunto, según quién lo manda y si el bot está
 * prendido. Función pura a propósito: es LA regla, y se prueba sin mocks.
 *
 * Medido el 2026-10-03 en Dynasty (Coexistence: el número de la escuela es
 * también el WhatsApp personal de la dueña), con el bot APAGADO: el worker no
 * miraba `ai_enabled` y le escribió de verdad a 17 familias pidiéndoles el
 * correo. La decisión de producto que sale de ahí:
 *
 *  - Apagado es apagado. Ni comprobantes, ni la rama de staff-admin (alta por
 *    foto de matrícula): con el bot apagado el worker no habla con nadie. La
 *    dueña ve y contesta todo desde su celular.
 *  - El asistente solo atiende familias. Desconocidos y contactos marcados
 *    como personales → silencio, aunque la escuela haya pedido
 *    `responder_desconocidos`: eso es para el texto del bot; a un comprobante
 *    de alguien que no se sabe quién es no hay nada útil que contestarle sin
 *    pedirle un trámite.
 *  - Quien administra la escuela sigue por su rama (`procesarComoStaffAdmin`)
 *    AUNQUE también sea familia: en una escuela chica el dueño suele tener
 *    hijos entrenando, y `debeAtender` lo clasifica como 'familia' antes que
 *    como 'staff'. Sin esto perdería el alta por foto de matrícula. Su rama ya
 *    aplica el comprobante como acudiente cuando corresponde.
 */
export type DecisionDeAdjunto =
    | 'bot_apagado'       // cerrar ignored, sin responder, sin bajar nada
    | 'staff_admin'       // procesarComoStaffAdmin
    | 'comprobante'       // camino de siempre, con el parent_id por teléfono u OTP
    | 'escalar_sin_cuenta'
    | 'escalar_ambiguo'
    | 'silencio';         // cerrar ignored, sin responder

export function decidirAdjunto(a: {
    botEncendido: boolean;
    tipo: TipoDeContacto;
    /** Solo se consulta si el tipo lo amerita; para 'staff' es true por definición. */
    esStaffAdmin: boolean;
}): DecisionDeAdjunto {
    if (!a.botEncendido) return 'bot_apagado';
    // Lo marcado a mano como no-familia (personal, negocio, otro club,
    // plataforma) manda sobre todo, incluso sobre staff.
    if (esMarcaNoFamilia(a.tipo) || a.tipo === 'desconocido') return 'silencio';
    if (a.tipo === 'staff' || a.esStaffAdmin) return 'staff_admin';
    if (a.tipo === 'familia') return 'comprobante';
    if (a.tipo === 'familia_sin_cuenta') return 'escalar_sin_cuenta';
    if (a.tipo === 'ambiguo') return 'escalar_ambiguo';
    return 'silencio';
}

/**
 * Familia conocida por la escuela pero sin cuenta. El enlace es el de SU
 * invitación (mismo criterio que whatsapp-bot.service): el registro normal no
 * vincula `children`, solo `accept_invitation_pro` lo hace.
 */
async function mensajeSinCuenta(_fila: FilaCola): Promise<string> {
    // (2026-11-16) Ya no se ofrece el enlace de registro con un comprobante en la mano: llegó y la escuela lo revisa.
    // La invitación la ofrece el bot cuando la familia escribe de otra cosa, no la cola.
    return M.sinCuenta;
}

/**
 * El adjunto acompaña una consulta, no un pago: se le dice a la familia que lo
 * atiende una persona y la CONVERSACIÓN pasa a la escuela (abierta en el buzón,
 * con push al staff), igual que el escalamiento del bot. La fila NO queda como
 * comprobante a aplicar (`result_type='none'`, no `escalated`): no es un pago.
 * El paso es 'escalated' para que cuente como escalamiento y para que el bot
 * no le conteste encima a la persona que lo va a atender.
 */
async function derivarConsulta(
    fila: FilaCola,
    wa: WhatsAppIntegration,
    conversationId: string | null,
    responder: (texto: string, paso: string) => Promise<unknown>,
    origen: string,
    log?: Logger,
): Promise<void> {
    await responder(M.consulta, 'escalated');
    if (conversationId) {
        try {
            // Import perezoso, como `ofrecerConsentimientoSiFalta`: el bot arrastra media app.
            const { abrirConsultaParaLaEscuela } = await import('../services/whatsapp-bot.service');
            await abrirConsultaParaLaEscuela(wa, conversationId, fila.wa_phone_number, 'consulta_con_adjunto');
        } catch (e: any) {
            log?.warn?.({ queueId: fila.id, err: e?.message }, '[wa-queue] no se pudo avisar a la escuela; se abre la conversación');
            await supabase.from('whatsapp_conversations')
                .update({ status: 'open', updated_at: new Date().toISOString() })
                .eq('id', conversationId);
        }
    }
    await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: `consulta_no_comprobante:${origen}` });
    log?.info?.({ queueId: fila.id, origen }, '[wa-queue] adjunto con consulta: a la escuela como conversación');
}

/**
 * Familia que la escuela conoce pero a la que no se le puede aplicar el
 * comprobante sola (sin cuenta, o número en dos cuentas). Se guarda el
 * archivo —la URL de Meta expira en minutos y la escuela tiene que poder
 * verlo para aplicarlo a mano—, se le avisa UNA vez y la fila queda en el
 * buzón (`ignored` + `result_type='escalated'`; el buzón lista
 * failed/ignored/waiting_user). Sin OCR: lo va a leer una persona.
 *
 * No va a `waiting_user`: ese estado significa «el bot preguntó a cuál cobro
 * aplicar» y lo consume whatsapp-respuesta-de-cobro.service.
 */
async function escalarALaEscuela(
    fila: FilaCola,
    wa: WhatsAppIntegration,
    conversationId: string | null,
    responder: (texto: string, paso: string) => Promise<unknown>,
    mensaje: string | (() => Promise<string>),
    paso: string,
    motivo: string,
    log?: Logger,
): Promise<void> {
    const bajada = await bajarYGuardarArchivo(fila, wa, log, responder);
    if (!bajada.ok) return;

    // ¿Es siquiera un comprobante? (2026-10-06, ver `esConsultaSobreCobro`.)
    // Primero lo que escribió —no cuesta nada—; si no lo dice, la lectura. Antes
    // este camino no leía nada y a una captura de un correo de cobro con un
    // reclamo le contestaba «Recibí tu comprobante».
    let consulta = esConsultaSobreCobro(await textosCercanos(fila));
    if (!consulta) {
        try {
            const ocr = await extractReceipt(bajada.base64, bajada.mime);
            anotarLectura(fila, ocr, bajada.base64);
            // Ni comprobante ni consulta ni nada que hable de pagar (la foto del
            // entrenamiento): sin responder, el archivo ya quedó en el buzón.
            if (ocr.isReceipt === false && !(await hayContextoDePago(fila, conversationId, ocr))) {
                await cerrarNoEsComprobanteSinContexto(fila, log);
                return;
            }
            consulta = !pareceComprobanteDePago(ocr);
        } catch (err: any) {
            // Sin lectura no hay veredicto: sigue como antes —lo mira una persona igual—.
            log?.warn?.({ queueId: fila.id, err: err?.message ?? err }, '[wa-queue] OCR no disponible al escalar');
        }
    }
    if (consulta) {
        await derivarConsulta(fila, wa, conversationId, responder, motivo, log);
        return;
    }

    await responder(typeof mensaje === 'function' ? await mensaje() : mensaje, paso);
    await cerrar(fila.id, 'ignored', { result_type: 'escalated', error_message: motivo });
    log?.info?.({ queueId: fila.id, motivo }, '[wa-queue] escalado a la escuela');
}

// ─── Una respuesta por comprobante (2026-10-07) ─────────────────────────────
//
// Medido en Dynasty (6-7 oct, 81 ráfagas de adjuntos en 48 h): de las 38 que
// recibieron respuesta, la mediana fue 2 mensajes del bot y el máximo 8; 18
// tuvieron 3 o más. El acuse inmediato del webhook («Recibí tu comprobante 📄
// Lo reviso…») + el resultado de la cola ~50 s después + la pregunta del
// consentimiento pegada + el párrafo de «no tienes cuenta» repetido.
//
// Ahora: el resultado sale en UN mensaje (con la presentación delante si es el
// primer contacto y la pregunta del consentimiento al pie, con sus botones). El
// acuse solo sale si a los ACUSE_DIFERIDO_MS de llegado el archivo todavía no
// hay resultado. Lo manda el worker que tiene la fila (lease de
// `wa_queue_claim`): uno solo entre los 3 BFF, sin reserva extra en la base.

/** A partir de cuánto (desde que llegó el archivo) se acusa sin resultado. La cola tarda ~40–60 s. */
export const ACUSE_DIFERIDO_MS = 90_000;
let esperaAcuseMs = ACUSE_DIFERIDO_MS;
/** (H3) La espera de la ráfaga de una foto sin pie (`encolarAdjunto`), que el acuse no cuenta. */
let esperaRafagaAcuseMs = ESPERAR_RAFAGA_COMPROBANTE_MS;
/** Solo para pruebas (fija el acuse desde la llegada, sin la espera de la ráfaga). */
export function _fijarEsperaAcuse(ms: number): void { esperaAcuseMs = ms; esperaRafagaAcuseMs = 0; }

/**
 * (H3 / D6) Cuánto falta para el acuse diferido de una fila: desde su llegada, más la espera de la ráfaga si llegó
 * SIN pie, más ACUSE_DIFERIDO_MS. 0 = ya toca. Pura (los valores por defecto son los de producción).
 */
export function esperaDelAcuse(
    fila: { created_at?: string | null; media_caption?: string | null }, ahora: number = Date.now(),
    o: { acuseMs?: number; rafagaMs?: number } = {},
): number {
    const llegada = fila.created_at ? Date.parse(fila.created_at) : NaN;
    const desde = (Number.isFinite(llegada) ? llegada : ahora)
        + (String(fila.media_caption ?? '').trim() ? 0 : (o.rafagaMs ?? esperaRafagaAcuseMs));
    return Math.max(0, desde + (o.acuseMs ?? esperaAcuseMs) - ahora);
}

/** Pasos que son PREGUNTAS: salen en el acto (llevan su `queue_id` y esperan respuesta). */
const PASOS_PREGUNTA = new Set([
    'ask_cual_pago', 'confirmar_combinacion', PASO_PREGUNTA_DEPORTISTA,
    PASO_PREGUNTA_MES, PASO_PREGUNTA_CONCEPTO, PASO_PREGUNTA_DEPORTISTA_BOTONES, PASO_PREGUNTA_ASISTENTE,
    PASO_CONFIRMAR_ASISTENTE,
]);

/** Respuestas de una ráfaga de archivos del mismo contacto, para mandarlas en UN mensaje. */
export interface RespuestaEnRafaga {
    texto: string; paso: string; queueId: string;
    /** (Plan B4) El motivo que asignó el asistente a este comprobante. */
    linea?: LineaDeMotivo;
    /** (2026-11-08) Lo que esta respuesta agrega al payload (la marca de la venta). */
    payload?: Record<string, unknown>;
}
export interface Rafaga {
    respuestas: RespuestaEnRafaga[];
    /** El envío de la última fila (con su conversación, baja, acudiente). */
    enviar?: (texto: string, payload: Record<string, unknown>, conConsentimiento: boolean,
        botones?: BotonInteractivo[]) => Promise<unknown>;
}

/**
 * Pura: el resumen de una ráfaga en la que el asistente asignó al menos un
 * motivo. «¡Recibí 2 comprobantes! ✅ 1. $310.000 → Inscripción · Mariana …»
 * con [Sí, está bien][Cambiar un motivo]. Callar = está bien.
 */
export function resumirRafagaConMotivos(respuestas: RespuestaEnRafaga[]): {
    texto: string; paso: string; botones: BotonInteractivo[]; lineas: LineaDeMotivo[];
} {
    const filas = respuestas.map((r, i) => {
        if (!r.linea) return `*${i + 1}.* ${r.texto}`;
        const quien = primerNombre(r.linea.atleta);
        return `*${i + 1}.* ${r.linea.monto ? pesos(r.linea.monto) : 'Sin monto'} → ${r.linea.motivo}${quien ? ` · ${quien}` : ''}`;
    });
    return {
        texto: `¡Recibí ${respuestas.length} comprobantes! ✅\n\n${filas.join('\n')}\n\n` +
            'La escuela los revisa y te confirma. ¿Está bien así?',
        paso: PASO_RESUMEN_MOTIVOS,
        botones: [{ ...BOTON_MOTIVOS_OK }, { ...BOTON_MOTIVOS_CAMBIAR }],
        lineas: respuestas.map((r) => r.linea).filter((l): l is LineaDeMotivo => !!l),
    };
}

/**
 * Pura: las respuestas de varias fotos en un mensaje. Textos iguales van una
 * vez («Recibí tus 2 comprobantes 📄 Como todavía…»); distintos, numerados.
 */
export function resumirRafaga(respuestas: RespuestaEnRafaga[]): { texto: string; paso: string } {
    const n = respuestas.length;
    const unicos: RespuestaEnRafaga[] = [];
    for (const r of respuestas) if (!unicos.some((u) => u.texto === r.texto)) unicos.push(r);
    if (n <= 1 || unicos.length === 1) {
        const r = unicos[0];
        const texto = n > 1 && r.texto.startsWith('Recibí tu comprobante')
            ? `Recibí tus ${n} comprobantes${r.texto.slice('Recibí tu comprobante'.length)}`
            : r.texto;
        return { texto, paso: r.paso };
    }
    return {
        texto: `Recibí tus ${n} comprobantes:\n\n` + unicos.map((r, i) => `*${i + 1}.* ${r.texto}`).join('\n\n'),
        paso: 'resultado_rafaga',
    };
}

/** ¿Ya se le dijo «todavía no tienes tu cuenta» en las últimas 24 h? */
async function yaSeDijoSinCuenta(conversationId: string | null): Promise<boolean> {
    if (!conversationId) return false;
    try {
        const { data } = await supabase.from('whatsapp_messages')
            .select('id')
            .eq('conversation_id', conversationId)
            .eq('direction', 'outbound')
            .in('payload->>step', PASOS_SIN_CUENTA)
            .gte('created_at', new Date(Date.now() - 24 * 3600_000).toISOString())
            .limit(1);
        return Array.isArray(data) && data.length > 0;
    } catch {
        return false;
    }
}

// ─── Para la Bandeja de comprobantes (2026-10-07) ───────────────────────────

/** Palabras con las que alguien anuncia un pago («mi pago de este mes», «Mes octubre»). */
const PISTA_DE_PAGO_DESCONOCIDO = new RegExp(
    '\\b(pagos?|pague|comprobantes?|soportes?|transferencias?|consignacion|consigno|mensualidad|recibo|abono|cuota|nequi|daviplata)\\b'
    + '|\\bmes (de )?(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\\b');

/** Pura: ¿el pie o los textos alrededor del archivo hablan de un pago? Sin OCR. */
export function textosHablanDePago(textos: (string | null | undefined)[]): boolean {
    return textos.some((t) => {
        const n = normalizarFrase(t);
        return !!n && PISTA_DE_PAGO_DESCONOCIDO.test(n);
    });
}

/** El pie del archivo y lo que el contacto escribió `antesMin` antes / `despuesMin` después (15/5 por defecto). */
async function textosDelContacto(
    fila: FilaCola, conversationId: string | null, antesMin = 15, despuesMin = 5,
): Promise<(string | null | undefined)[]> {
    const textos: (string | null | undefined)[] = [fila.media_caption];
    if (!conversationId) return textos;
    try {
        const base = fila.created_at ? new Date(fila.created_at).getTime() : Date.now();
        const { data } = await supabase.from('whatsapp_messages')
            .select('text_body')
            .eq('conversation_id', conversationId)
            .eq('direction', 'inbound')
            .gte('created_at', new Date(base - antesMin * 60_000).toISOString())
            .lte('created_at', new Date(base + despuesMin * 60_000).toISOString())
            .limit(30);
        for (const m of (Array.isArray(data) ? data : []) as any[]) textos.push(m?.text_body);
    } catch { /* solo el pie */ }
    return textos;
}

// ─── «No es un comprobante» solo con contexto de pago (2026-10-09) ──────────
//
// Decisión: el bot responde a una imagen o un documento SOLO si es un pago. En
// 7 días «Revisé el archivo… *no es un comprobante de pago*» salió 11 veces y
// ninguna venía con texto de pago: eran fotos del entrenamiento y similares.
// Ahora ese aviso sale solo si (a) el pie o un texto de la misma persona en
// ±10 min habla de un pago, o (b) la lectura que YA se hizo muestra una
// pantalla bancaria, un QR o una llave de pago (sin llamadas extra). Si no,
// la fila se cierra en silencio y queda en el buzón.

/** Lo que alguien escribe cuando lo que manda tiene que ver con pagar. Sobre texto normalizado. */
const PISTA_DE_CONTEXTO_DE_PAGO = new RegExp(
    '\\b(pag(o|os|ue|ar|ado|ada|ando|amos|aste|aron)|comprobantes?|soportes?|transferencias?|transferi(do)?|transfiero'
    + '|consigne|consigno|consignacion|consignado|mensualidad(es)?|cuotas?|abono|recibo'
    + '|nequi|daviplata|bancolombia|davivienda|bre ?b|llaves?|qr)\\b'
    + '|\\bmes (de )?(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\\b');

/** Lo que se ve escrito en una pantalla bancaria, un QR o una llave para pagar. */
const PISTA_DE_PANTALLA_DE_PAGO = new RegExp(
    '\\b(llaves?|bre ?b|codigo qr|qr|escanea|nequi|daviplata|bancolombia|davivienda|transferencias?|transferir'
    + '|cuenta de ahorros|cuenta corriente|numero de cuenta|pagar|pago)\\b');

/** Pura: ¿el pie o los textos cercanos de la persona hablan de un pago? */
export function textosConContextoDePago(textos: (string | null | undefined)[]): boolean {
    return textos.some((t) => {
        const n = normalizarFrase(t);
        return !!n && PISTA_DE_CONTEXTO_DE_PAGO.test(n);
    });
}

/**
 * Pura: ¿la lectura (la misma que ya se hizo) muestra una pantalla bancaria,
 * un QR o una llave de pago? Banco reconocido, destino (cuenta/celular/llave)
 * o texto visible de pago. Una foto del entrenamiento no trae nada de eso.
 */
export function lecturaSugierePantallaDePago(
    ocr: Partial<Awaited<ReturnType<typeof extractReceipt>>> | null | undefined,
): boolean {
    if (!ocr) return false;
    if (ocr.bank && ocr.bank !== 'Otro') return true;
    if (ocr.destination && String(ocr.destination).trim()) return true;
    const n = normalizarFrase(ocr.rawText);
    return !!n && PISTA_DE_PANTALLA_DE_PAGO.test(n);
}

/** ¿Hay contexto de pago para decirle «no es un comprobante»? Nunca lanza. */
async function hayContextoDePago(
    fila: FilaCola, conversationId: string | null,
    ocr: Partial<Awaited<ReturnType<typeof extractReceipt>>> | null | undefined,
): Promise<boolean> {
    if (lecturaSugierePantallaDePago(ocr)) return true;
    return textosConContextoDePago(await textosDelContacto(fila, conversationId, 10, 10));
}

export const MOTIVO_NO_ES_COMPROBANTE_SIN_CONTEXTO = 'no_es_comprobante_sin_contexto';

/** El archivo no es un pago y nada habla de pagar: sin responder, queda en el buzón. */
async function cerrarNoEsComprobanteSinContexto(fila: FilaCola, log?: Logger): Promise<void> {
    await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: MOTIVO_NO_ES_COMPROBANTE_SIN_CONTEXTO });
    log?.info?.({ queueId: fila.id }, '[wa-queue] no es comprobante y no habla de pago: sin respuesta');
}

/**
 * Familia sin cuenta: el atleta de la ficha con ese celular (`parent_phone_temp`),
 * si es UNO solo, en `matched_child_id` de la fila escalada. La Bandeja lo
 * muestra y la escuela lo aplica sin buscarlo. Nunca lanza.
 */
async function anotarAtletaDeLaFicha(fila: FilaCola): Promise<void> {
    try {
        const tel = String(fila.wa_phone_number ?? '').replace(/\D/g, '').slice(-10);
        if (!/^3\d{9}$/.test(tel)) return;
        const { data } = await supabase.from('children')
            .select('id')
            .eq('school_id', fila.school_id)
            .eq('is_active', true)
            // (Base 20261127130507) Solo fichas sin acudiente con cuenta.
            .is('parent_id', null)
            .ilike('parent_phone_temp', `%${tel}`)
            .limit(2);
        if (!Array.isArray(data) || data.length !== 1) return;
        await supabase.from('whatsapp_inbound_queue')
            .update({ matched_child_id: (data[0] as any).id })
            .eq('id', fila.id)
            .eq('result_type', 'escalated');
    } catch { /* sin atleta: la escuela lo busca */ }
}

// ─── Comprobantes por ficha (Dynasty 28-sep → 08-oct, 43 escalados) ────────
//
// (a) Familia sin cuenta con ficha por teléfono → el cobro se busca por la
//     ficha y se aplica igual que a una familia con cuenta.
// (b) Número sin ficha → el deportista por nombre (pie, chat, concepto y quien
//     paga en el comprobante); si no hay uno solo, se pregunta UNA vez.
// Ver whatsapp-comprobante-de-ficha.service.

/**
 * ¿A qué cuenta fue el dinero? 'general' (una cuenta de la escuela para
 * cualquier cobro), 'restringida' (p. ej. el Nequi personal de la dueña, solo
 * para inscripciones: un amigo que le devuelve plata también llega ahí),
 * 'ajena', o null si no se pudo cruzar (sin destino leído o sin cuentas).
 */
export async function destinoDelComprobante(
    schoolId: string,
    ocr: Awaited<ReturnType<typeof extractReceipt>>,
): Promise<'general' | 'restringida' | 'fuera_de_sportmaps' | 'ajena' | null> {
    const destino = normalizeDestination(ocr.destination);
    if (!destino) return null;
    const ctx = await buildVerdictContext(schoolId, { referenceNorm: null, imageSha256: null });
    const generales = ctx.registeredAccounts ?? [];
    const restringidas = (ctx.restrictedAccounts ?? []).map((r) => r.value);
    const fuera = ctx.cuentasFueraDeSportmaps ?? [];
    if (!generales.length && !restringidas.length && !fuera.length) return null;
    if (generales.length && destinationMatchesRegistered(destino, generales)) return 'general';
    if (restringidas.length && destinationMatchesRegistered(destino, restringidas)) return 'restringida';
    if (fuera.length && destinationMatchesRegistered(destino, fuera)) return 'fuera_de_sportmaps';
    return 'ajena';
}

/**
 * ¿El contacto ya tiene OTRA pregunta de comprobante abierta (salió hace < 24 h
 * y sigue esperando)? Entonces la nueva queda en fila (plan B4 §3 T4.6). Una
 * lectura, solo cuando hay una pregunta que mandar. Nunca lanza (ante el error, no).
 */
async function otraPreguntaAbierta(fila: FilaCola): Promise<boolean> {
    try {
        const { data } = await supabase.from('whatsapp_inbound_queue')
            .select('id, error_message')
            .eq('integration_id', fila.integration_id)
            .eq('wa_phone_number', fila.wa_phone_number)
            .eq('status', 'waiting_user')
            .neq('id', fila.id)
            .gte('pregunta_at', new Date(Date.now() - 24 * 3600_000).toISOString())
            .limit(10);
        // Una fila que ya pasó a «Por clasificar» no es una pregunta abierta.
        return Array.isArray(data) && data.some((f: any) => !esCerradaPorEscuela(f?.error_message));
    } catch {
        return false;
    }
}

/** ¿Este paso ya salió a la conversación en las últimas 24 h? Nunca lanza. */
async function yaSalioElPaso(conversationId: string | null, paso: string): Promise<boolean> {
    if (!conversationId) return false;
    try {
        const { data } = await supabase.from('whatsapp_messages')
            .select('id')
            .eq('conversation_id', conversationId)
            .eq('direction', 'outbound')
            .eq('payload->>step', paso)
            .gte('created_at', new Date(Date.now() - 24 * 3600_000).toISOString())
            .limit(1);
        return Array.isArray(data) && data.length > 0;
    } catch {
        return false;
    }
}

/** `payload` (2026-11-08): se mezcla en el del saliente (la marca de la venta, `venta_servicio_id`). */
type Responder = (texto: string, paso: string, botones?: BotonInteractivo[], linea?: LineaDeMotivo,
    payload?: Record<string, unknown>) => Promise<unknown>;

/**
 * (a) Familia sin cuenta con fichas por teléfono: se lee y se aplica por la
 * ficha. Una consulta (reclamo + algo que no es un comprobante) va a una
 * persona, como en `escalarALaEscuela`.
 */
async function comprobanteDeFamiliaSinCuenta(
    fila: FilaCola, wa: WhatsAppIntegration, conversationId: string | null,
    responder: Responder, llaves: LlavesDeFicha, log?: Logger,
): Promise<void> {
    const bajada = await bajarYGuardarArchivo(fila, wa, log, responder);
    if (!bajada.ok) return;
    let ocr;
    try {
        ocr = await extractReceipt(bajada.base64, bajada.mime);
        anotarLectura(fila, ocr, bajada.base64);
    } catch (err: any) {
        await reintentar(fila, `OCR no disponible: ${err?.message ?? err}`, log);
        return;
    }
    if (!pareceComprobanteDePago(ocr)) {
        if (ocr.isReceipt === false && !esConsultaSobreCobro(await textosCercanos(fila))) {
            if (!(await hayContextoDePago(fila, conversationId, ocr))) {
                await cerrarNoEsComprobanteSinContexto(fila, log);
                return;
            }
            await responder(M.noEsComprobante, 'no_es_comprobante');
            await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: 'no es un comprobante' });
            return;
        }
        await derivarConsulta(fila, wa, conversationId, responder, 'familia_sin_cuenta', log);
        return;
    }
    log?.info?.({ queueId: fila.id, fichas: llaves.childIds.length + llaves.unregisteredIds.length }, '[wa-queue] sin cuenta: por la ficha');
    await continuarComoComprobante(fila, null, responder, bajada.base64, bajada.mime, bajada.storagePath, ocr, log, { llaves });
}

/** Imágenes de un contacto sin ficha (que no habla de pagos) que se pasan por el OCR en la ventana. */
export const MAX_OCR_SIN_FICHA = 2;
/** Ventana del tope anterior, en minutos. */
export const VENTANA_OCR_SIN_FICHA_MIN = 10;
/** `error_message` de la fila que se cerró sin OCR por la ráfaga. */
export const MOTIVO_OCR_OMITIDO_RAFAGA = 'ocr_omitido: ráfaga de imágenes de un contacto sin ficha';

/**
 * ¿Ya hay MAX_OCR_SIN_FICHA adjuntos ANTERIORES de este contacto en la ventana?
 * Se cuentan por llegada (created_at), no por cuáles se leyeron: así dos filas
 * de la misma ráfaga procesadas a la vez deciden igual, y una ráfaga larga no
 * vuelve a abrir el OCR a los 10 min mientras siga llegando. Pura.
 */
export function excedeTopeOcr(previasEnVentana: number, max = MAX_OCR_SIN_FICHA): boolean {
    return previasEnVentana >= max;
}

/** Cuenta los adjuntos anteriores del contacto en la ventana. Nunca lanza (ante la duda, se lee). */
async function excedeOcrSinFicha(fila: FilaCola): Promise<boolean> {
    try {
        const base = fila.created_at ? new Date(fila.created_at).getTime() : Date.now();
        if (!Number.isFinite(base)) return false;
        const { count, error } = await supabase.from('whatsapp_inbound_queue')
            .select('id', { count: 'exact', head: true })
            .eq('integration_id', fila.integration_id)
            .eq('wa_phone_number', fila.wa_phone_number)
            .neq('id', fila.id)
            .gte('created_at', new Date(base - VENTANA_OCR_SIN_FICHA_MIN * 60_000).toISOString())
            .lt('created_at', new Date(base).toISOString());
        if (error || typeof count !== 'number') return false;
        return excedeTopeOcr(count);
    } catch {
        return false;
    }
}

/**
 * ¿Algún adjunto anterior del contacto en la ventana resultó ser un pago real (quedó escalado, en un cobro o
 * esperando respuesta)? Entonces la ráfaga no es de fotos sueltas: se sigue leyendo. Una lectura; nunca lanza.
 */
async function rafagaConPagoReal(fila: FilaCola): Promise<boolean> {
    try {
        const base = fila.created_at ? new Date(fila.created_at).getTime() : Date.now();
        if (!Number.isFinite(base)) return false;
        const { data } = await supabase.from('whatsapp_inbound_queue')
            .select('id, status, result_type')
            .eq('integration_id', fila.integration_id).eq('wa_phone_number', fila.wa_phone_number)
            .neq('id', fila.id)
            .gte('created_at', new Date(base - VENTANA_OCR_SIN_FICHA_MIN * 60_000).toISOString())
            .lt('created_at', new Date(base).toISOString())
            .limit(30);
        return ((Array.isArray(data) ? data : []) as any[]).some((f) =>
            f.status === 'waiting_user' || f.result_type === 'escalated' || f.result_type === 'payment_receipt');
    } catch {
        return false;
    }
}

/**
 * (I-1) ¿Se espera plata de este número? Un concepto esperado vivo (el bot le pidió un pago), o el bot le entregó los
 * datos para pagar en los últimos DIAS_DATOS_DE_PAGO días. Con esta señal la ráfaga de imágenes NO se omite sin leer
 * y la captura con monto no se cierra muda. Dos lecturas como mucho; nunca lanza (ante el error, no hay señal).
 */
async function esperaPagoDeEsteNumero(fila: FilaCola, conversationId: string | null): Promise<boolean> {
    try {
        if ((await conceptosEsperadosDe(fila.school_id, fila.wa_phone_number)).length > 0) return true;
        const convId = conversationId ?? await conversacionDeLaFila(fila);
        if (!convId) return false;
        const { data } = await supabase.from('whatsapp_messages').select('id')
            .eq('conversation_id', convId).eq('direction', 'outbound')
            .in('payload->>step', [...PASOS_CON_DATOS_DE_PAGO])
            .gte('created_at', new Date(Date.now() - DIAS_DATOS_DE_PAGO * 24 * 3600_000).toISOString())
            .limit(1);
        return Array.isArray(data) && data.length > 0;
    } catch {
        return false;
    }
}

/** Contactos que la escuela marcó como no-familia (personal, negocio…) o personal que no administra: sin certeza no se escala. */
const esContactoMarcado = (tipo: string) => tipo !== 'desconocido';

/** ¿El destino del comprobante? Nunca lanza (sin cruce: null). */
async function destinoSeguro(schoolId: string, ocr: Awaited<ReturnType<typeof extractReceipt>>): Promise<DestinoDeCuenta> {
    try { return await destinoDelComprobante(schoolId, ocr); } catch { return null; }
}

/** ¿El embudo ya separó o agendó una clase en este chat (últimos 4 días)? Ante la duda de lectura, sí (no se descarta). */
async function tieneCupoSeparadoEnChat(conversationId: string): Promise<boolean> {
    const desde = new Date(Date.now() - 4 * 24 * 3600_000).toISOString();
    const { data, error } = await supabase.from('whatsapp_messages').select('id')
        .eq('conversation_id', conversationId).eq('direction', 'outbound').gte('created_at', desde)
        .in('payload->>step', ['embudo_esperando_pago', 'embudo_agendada']).limit(1);
    return Boolean(error) || (data ?? []).length > 0;
}

/** Horas en que la misma captura incompleta (contacto + monto + destino) no abre otra fila de acción. */
const HORAS_CAPTURA_INCOMPLETA = 24;
/** Prefijo del `error_message` de una captura incompleta de una venta (la Bandeja la muestra como acción). */
export const CODIGO_VENTA_INCOMPLETO = 'venta_comprobante_incompleto';

const soloDigitos = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '');

/** ¿Ya hay una fila de acción por esta misma captura incompleta (contacto + monto + destino, 24 h)? Una lectura; nunca lanza. */
async function capturaIncompletaPrevia(fila: FilaCola, monto: number, destino: string | null | undefined): Promise<string | null> {
    try {
        const { data } = await supabase.from('whatsapp_inbound_queue')
            .select('id, error_message, monto:pregunta_ocr->ocr->>amount, destino:pregunta_ocr->ocr->>destination')
            .eq('integration_id', fila.integration_id).eq('wa_phone_number', fila.wa_phone_number)
            .neq('id', fila.id).eq('status', 'ignored')
            .gte('created_at', new Date(Date.now() - HORAS_CAPTURA_INCOMPLETA * 3600_000).toISOString())
            .limit(30);
        const igual = ((Array.isArray(data) ? data : []) as any[]).find((f) =>
            String(f.error_message ?? '').startsWith(CODIGO_VENTA_INCOMPLETO)
            && mismoMonto(Number(f.monto), monto) && soloDigitos(f.destino) === soloDigitos(destino));
        return igual?.id ?? null;
    } catch {
        return null;
    }
}

/**
 * (R7) Captura incompleta con una venta viva: monto leído, sin fecha ni número de comprobante. NO se crea el cobro
 * (sin referencia y con una imagen que cambia en cada reenvío, cada reenvío lo duplicaría): queda en la bandeja
 * como ACCIÓN con la lectura guardada, lo que se sabe de quien asiste y la propuesta; y a la persona se le dice
 * que llegó, que le faltan la fecha y el número, y de una vez los datos de registro que falten. La misma captura
 * otra vez (24 h) no abre otra fila ni repite la respuesta. El comprobante completo entra por el camino de siempre.
 */
async function ventaConCapturaIncompleta(a: {
    fila: FilaCola; wa: WhatsAppIntegration; conversationId: string | null; responder: Responder;
    ocr: Awaited<ReturnType<typeof extractReceipt>>; venta: VentaDelComprobante; textos: (string | null | undefined)[];
    base64: string; storagePath: string; log?: Logger;
}, monto: number): Promise<void> {
    const { fila, ocr, venta } = a;
    const item = venta.item;
    const huellas = huellasConLectura({ sha: shaDe(a.base64), ocr, storagePath: a.storagePath, parentId: null });
    const previa = await capturaIncompletaPrevia(fila, monto, ocr.destination);
    if (previa) {
        await cerrar(fila.id, 'ignored', {
            result_type: 'none', pregunta_ocr: huellas,
            error_message: `venta_comprobante_repetido: misma captura incompleta que la fila ${previa}`,
        });
        a.log?.info?.({ queueId: fila.id, filaPrevia: previa }, '[wa-queue] venta: captura incompleta repetida');
        return;
    }
    // La memoria de quien asiste: la ficha, la nota y el pie, y lo que escribió alrededor (ya leído).
    const hoy = hoyBogota();
    const lead = await leadDeVenta(fila.school_id, fila.wa_phone_number, venta.esperado?.leadId ?? null, await nombreDePerfilDe(a.conversationId));
    const registro = unirRegistroDe(null, [
        registroDeNota([ocr.description, fila.media_caption], { hoy, titular: ocr.destinationName ?? null }),
        registroDeChatPrevio(a.textos.slice(1), { hoy }),
        lead ? registroDeFicha({ ...(lead.ficha ?? {}), source_detail: lead.sourceDetail }, { hoy, conocido: lead.conocido }) : null,
    ]);
    const faltan = faltantesDe(registro, hoy);
    // Lo que se entendió queda en la ficha (no se vuelve a pedir cuando llegue el comprobante completo).
    if (registro.nombre) {
        await asegurarLeadDeVenta({
            schoolId: fila.school_id, conversationId: a.conversationId, telefono: fila.wa_phone_number,
            nombre: registro.nombre, item, lead, registro,
        });
    } else if (lead && hayRegistro(registro)) {
        await guardarDatosDeRegistro({ lead, registro, item });
    }
    let destino: Awaited<ReturnType<typeof destinoDelComprobante>> = null;
    try { destino = await destinoDelComprobante(fila.school_id, ocr); } catch { destino = null; }
    const aDonde = destino === 'general' ? 'a una cuenta de la escuela'
        : destino === 'ajena' ? `a ${ocr.destination ?? '?'}, que NO es una cuenta de la escuela`
            : `a ${ocr.destination ?? 'un destino sin leer'} (destino sin confirmar)`;
    await a.responder(textoCapturaIncompleta(monto, pedidoDeFaltantes(faltan, registro, item.name)), PASO_VENTA_INCOMPLETO,
        undefined, undefined, { faltan_datos: faltan });
    await cerrar(fila.id, 'ignored', {
        result_type: 'escalated',
        error_message: motivoConPropuesta(
            `${CODIGO_VENTA_INCOMPLETO}: captura de ${pesos(monto)} para ${item.name} ${aDonde}, sin fecha ni número de comprobante`,
            `Propuesta → pagó: ${ocr.originName ?? 'no se leyó'} · asiste: ${resumenDeAsistente(registro, hoy)} · `
            + 'se le pidió la pantalla completa; si no llega, verificar el ingreso en la cuenta y crear el cobro a mano'),
        pregunta_ocr: huellas,
    });
    await abrirParaLaEscuela(fila, a.wa, a.conversationId, 'venta_comprobante_a_la_escuela', a.log);
    a.log?.info?.({ queueId: fila.id, item: item.id, destino }, '[wa-queue] venta: captura incompleta, a la bandeja como acción');
}

/**
 * (R1) Un contacto que el bot NO atiende (marcado personal, negocio…; la escuela en el chat sin venta en la
 * conversación) manda una imagen con monto que se iba a cerrar en silencio. Si tiene un pago de servicio ESPERADO
 * sin consumir (el bot le dio los datos de pago), no se pierde: a la bandeja como acción. Sin escribirle (es un
 * contacto que el bot no atiende). UNA lectura, y solo para imágenes con monto. true = quedó en la bandeja.
 */
async function capturaDeVentaDeContactoNoAtendido(
    fila: FilaCola, wa: WhatsAppIntegration, conversationId: string | null,
    archivo: { base64: string; storagePath: string | null }, ocr: Awaited<ReturnType<typeof extractReceipt>>, log?: Logger,
): Promise<boolean> {
    const monto = montoDelOcr(ocr);
    if (monto === null) return false;
    let esperado: ConceptoEsperado | null = null;
    try {
        esperado = (await conceptosEsperadosDe(fila.school_id, fila.wa_phone_number)).find((e) => esMotivoDeServicio(e.motivo) && !e.childId) ?? null;
    } catch { esperado = null; }
    if (!esperado) return false;
    const guardada = archivo.storagePath
        ? { ok: true as const, base64: archivo.base64, storagePath: archivo.storagePath }
        : await bajarYGuardarArchivo(fila, wa, log);
    if (!guardada.ok) return true;
    const completo = pareceComprobanteDePago(ocr);
    await cerrar(fila.id, 'ignored', {
        result_type: 'escalated',
        error_message: motivoConPropuesta(
            `${completo ? 'venta_servicio' : CODIGO_VENTA_INCOMPLETO}: ${completo ? 'comprobante' : 'captura'} de ${pesos(monto)} `
            + `de un contacto con un pago de servicio pendiente (${esperado.motivo}) a ${ocr.destination ?? 'un destino sin leer'}`
            + `${completo ? '' : ', sin fecha ni número de comprobante'}; el asistente no atiende este chat`,
            `Propuesta → pagó: ${ocr.originName ?? 'no se leyó'} · asiste: sin nombre · revisar el ingreso en la cuenta, pedir los datos de quien asiste y crear el cobro a mano`),
        pregunta_ocr: huellasConLectura({ sha: shaDe(archivo.base64), ocr, storagePath: guardada.storagePath, parentId: null }),
    });
    await abrirParaLaEscuela(fila, wa, conversationId, 'venta_comprobante_a_la_escuela', log);
    log?.info?.({ queueId: fila.id }, '[wa-queue] contacto no atendido con un pago de servicio pendiente: a la bandeja');
    return true;
}

/**
 * (b) Número sin ficha. Solo se le escribe si el archivo ES un comprobante
 * hacia una cuenta de la escuela (o el contacto habla de un pago y el destino
 * no es ajeno): a la vida privada de la dueña no se le contesta. Lo que no es
 * un comprobante no se guarda (salvo que hable de un pago: la Bandeja lo
 * muestra, como antes). Siempre cierra o deja esperando la fila.
 */
async function comprobanteDeNumeroSinFicha(
    fila: FilaCola, wa: WhatsAppIntegration, conversationId: string | null,
    responder: Responder, log?: Logger,
    /**
     * (2026-11-08) `tomada`: la escuela está en el chat (no se le escribe). Solo se
     * procesa si el número está comprando un servicio; si no, devuelve false y
     * quien llama sigue con `comprobanteDeContactoNoAtendido`, como siempre.
     */
    o: { tomada?: boolean } = {},
): Promise<boolean> {
    const silencio = () => cerrar(fila.id, 'ignored', { result_type: 'none', error_message: 'contacto_no_atendido' });
    const textos = await textosDelContacto(fila, conversationId);
    // (Plan B4) Un motivo esperado vivo (el bot le pidió el pago) cuenta como
    // «habla de pago»: se lee sin el tope de ráfaga y se guarda el archivo.
    const b4 = await contextoB4(fila.school_id, fila.wa_phone_number);
    const hablaPorTexto = textosHablanDePago(textos) || b4.esperados.length > 0;
    // (I-1) «Se espera un pago de este número» (esperado vivo o datos de pago enviados): se lee de forma perezosa.
    let esperaPago = hablaPorTexto;
    // (Frente C) ¿Está comprando un servicio? Con la conversación tomada se pregunta
    // primero (sin venta no se toca nada).
    let venta: VentaDelComprobante | null = null;
    if (o.tomada) {
        venta = await ventaParaComprobante(fila.school_id, conversationId, fila.wa_phone_number, b4.esperados);
        if (!venta) return false;
    }
    // Ráfaga de imágenes de alguien sin ficha que no habla de pagos
    // (auditoría 2026-10-10: un número desconocido mandó decenas de fotos y
    // cada una se bajaba y pasaba por el OCR). Se leen como mucho
    // MAX_OCR_SIN_FICHA por ventana; las demás se cierran en silencio, sin
    // bajarlas ni contestar, y quedan marcadas para no reintentarse. Salvo que
    // esté comprando un servicio: sus comprobantes nunca se pierden.
    // (R5) …salvo que un archivo anterior de la MISMA ráfaga ya haya resultado ser un pago real (quedó en la
    // bandeja, en un cobro o esperando respuesta): sus otros comprobantes no se cierran sin leer.
    // (I-1, Monster 2026-11) …ni cuando de este número se espera un pago (esperado vivo o datos de pago enviados):
    // ahí cada imagen se lee y se guarda; una ráfaga de comprobantes de una familia nueva no se omite.
    if (!hablaPorTexto && !venta && await excedeOcrSinFicha(fila) && !(await rafagaConPagoReal(fila))
        && !(esperaPago = await esperaPagoDeEsteNumero(fila, conversationId))) {
        venta = await ventaParaComprobante(fila.school_id, conversationId, fila.wa_phone_number, b4.esperados);
        if (!venta) {
            // (2026-11-27) Sin OCR, pero el archivo se guarda: la escuela debe poder verlo después.
            await obtenerArchivoDeFila(fila, wa, { guardar: true }).catch(() => null);
            await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: MOTIVO_OCR_OMITIDO_RAFAGA });
            log?.info?.({ queueId: fila.id }, '[wa-queue] ráfaga de imágenes sin ficha: sin OCR');
            return true;
        }
    }
    if (!venta) venta = await ventaParaComprobante(fila.school_id, conversationId, fila.wa_phone_number, b4.esperados);
    const hablaDePago = hablaPorTexto || !!venta || esperaPago;
    let archivo: { base64: string; mime: string; storagePath?: string | null };
    if (hablaDePago) {
        const bajada = await bajarYGuardarArchivo(fila, wa, log, responder);
        if (!bajada.ok) return true;
        archivo = bajada;
    } else {
        // (2026-11-27) Se guarda SIEMPRE (antes `guardar: false`): Meta borra el medio y la escuela debe poder verlo.
        const r = await obtenerArchivoDeFila(fila, wa, { guardar: true });
        if (!r.ok) { await silencio(); return true; }
        archivo = r;
    }
    let ocr;
    try {
        ocr = await extractReceipt(archivo.base64, archivo.mime);
        anotarLectura(fila, ocr, archivo.base64);
    } catch (err: any) {
        // Un OCR caído nunca decide (regla 2 del worker): antes esto cerraba como
        // `contacto_no_atendido` y un pago real se perdía. Se reintenta.
        await reintentar(fila, `OCR no disponible: ${err?.message ?? err}`, log);
        return true;
    }
    // (R1/R7, 2026-11-16) Venta viva y una imagen con monto que NO llega a comprobante (la pantalla «¡Transferencia
    // exitosa!» recortada: sin fecha ni número): antes el destino quedaba «ajena» y la fila cerraba en silencio como
    // `contacto_no_atendido` (Monster 2026-11-15, $140.000 del vacacional). Nunca en silencio: a la bandeja como
    // acción, y a la persona, que llegó y qué le falta.
    const montoDeCaptura = montoDelOcr(ocr);
    if (venta && montoDeCaptura !== null && !pareceComprobanteDePago(ocr) && archivo.storagePath) {
        await ventaConCapturaIncompleta({
            fila, wa, conversationId, responder: conMarcaDeVenta(responder, venta.item.id), ocr, venta, textos,
            base64: archivo.base64, storagePath: archivo.storagePath, log,
        }, montoDeCaptura);
        return true;
    }
    // Se le escribe solo si el dinero fue a una cuenta general de la escuela, o
    // si habla de un pago y el destino no es ajeno.
    const destino = pareceComprobanteDePago(ocr) ? await destinoDelComprobante(fila.school_id, ocr) : 'ajena';
    if (destino === 'fuera_de_sportmaps') {
        // Pago a una cuenta que la escuela acepta por fuera de la app: no se le
        // contesta a un número sin ficha; queda informativo en la bandeja.
        await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: MOTIVO_FUERA_DE_SPORTMAPS });
        return true;
    }
    if (destino === 'ajena' && pareceComprobanteDePago(ocr)) {
        // Spec 3.5: un comprobante NUNCA se ignora por el tipo de contacto. A una
        // cuenta que no es de la escuela: sin responderle (es un número sin ficha),
        // pero se guarda y queda en la bandeja como `destino_ajeno`.
        const guardada = await bajarYGuardarArchivo(fila, wa, log);
        if (!guardada.ok) return true;
        // (R1) Con una venta viva la persona es un cliente en plena compra: se le dice que el archivo llegó.
        if (venta) {
            await conMarcaDeVenta(responder, venta.item.id)(
                textoVentaRecibida({ monto: montoDelOcr(ocr), servicio: venta.item.name, nombre: null }), 'venta_comprobante_a_la_escuela');
        }
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated',
            error_message: motivoConPropuesta(
                `recuperado: destino_ajeno — el dinero fue a ${ocr.destination ?? '?'}, que no es una cuenta de la escuela (número sin ficha)`
                + `${venta ? ` · venta de ${venta.item.name}` : ''}`,
                `Propuesta → pagó: ${ocr.originName ?? 'no se leyó'}${ocr.amount ? ` · ${cop(ocr.amount)}` : ''} · confirmar con quien lo mandó si era para la escuela`),
            pregunta_ocr: huellasConLectura({
                sha: crypto.createHash('sha256').update(Buffer.from(guardada.base64, 'base64')).digest('hex'),
                ocr, storagePath: guardada.storagePath, parentId: null,
            }),
        });
        return true;
    }
    if (destino === 'ajena' || (destino !== 'general' && !hablaDePago)) {
        // Quien tiene un cupo SEPARADO o AGENDADO por el embudo y manda una imagen que no se reconoce como comprobante
        // (pantallazos de la reserva, un pago raro): nunca se descarta en silencio; se guarda y va a la bandeja de la
        // escuela (Monster 2026-11-13, Astolfo Tique: 4 imágenes quedaron «contacto_no_atendido» y nadie las vio).
        if (conversationId && await tieneCupoSeparadoEnChat(conversationId)) {
            const guardada = await bajarYGuardarArchivo(fila, wa, log);
            if (!guardada.ok) return true;
            await cerrar(fila.id, 'ignored', {
                result_type: 'escalated',
                error_message: motivoConPropuesta(
                    'sin_familia: imagen_de_quien_espera_pago — mandó una imagen que no se reconoce como comprobante y tiene un cupo separado por el embudo',
                    'Propuesta → abrir la imagen: puede ser el comprobante o pantallazos de su reserva'),
                pregunta_ocr: huellasConLectura({
                    sha: crypto.createHash('sha256').update(Buffer.from(guardada.base64, 'base64')).digest('hex'),
                    ocr, storagePath: guardada.storagePath, parentId: null,
                }),
            });
            return true;
        }
        // (R5, auditoría 1–16 nov 2026) Antes del silencio: ¿el pie o los textos nombran a un deportista ACTIVO
        // (nombre + apellido, coincidencia única) que tiene un cobro abierto por ESE monto (±$1)? Entonces es el
        // acudiente escribiendo desde un número que no está en la ficha (~14 filas, 5 contactos): no se cierra en
        // silencio ni se aplica solo; a la bandeja con la propuesta exacta y se le dice que llegó.
        const escritoAca = [fila.media_caption, ...textos.slice(1), ocr.description];
        if (montoDeCaptura !== null && !o.tomada && palabrasDeNombre(escritoAca.filter(Boolean).join(' ')).length >= 2) {
            const nombrada = await deportistaPorNombreSinVerificar(fila.school_id, escritoAca);
            const ficha = nombrada.exacta ?? nombrada.parecida;
            const abiertos = ficha
                ? await pendientesPorLlaves(fila.school_id, ficha.tipo === 'child'
                    ? { childIds: [ficha.id], unregisteredIds: [] } : { childIds: [], unregisteredIds: [ficha.id] })
                : [];
            if (ficha && abiertos.some((p) => mismoMonto(Number(p.amount), montoDeCaptura))) {
                const guardada = await bajarYGuardarArchivo(fila, wa, log);
                if (!guardada.ok) return true;
                await comprobanteDeNumeroFueraDeLaFicha({
                    fila, responder, ocr, sha: shaDe(guardada.base64), storagePath: guardada.storagePath, parentId: null, log,
                    ficha, escrito: [fila.media_caption, ...textos.slice(1)].filter(Boolean).join(' · '),
                });
                return true;
            }
        }
        // (I-1, Monster 2026-11) Antes de callar: una imagen con monto legible hacia una cuenta de la escuela (o con el
        // destino sin leer y un comprobante completo, o de quien debe un pago) NO se cierra muda: se guarda y queda en la
        // bandeja / «Por clasificar». Un afiche, una foto o un chat (sin monto, o «no es comprobante») siguen sin ruido.
        if (montoDeCaptura !== null) {
            const destinoReal = await destinoSeguro(fila.school_id, ocr);
            if (destinoReal === null && !esperaPago) esperaPago = await esperaPagoDeEsteNumero(fila, conversationId);
            const completo = pareceComprobanteDePago(ocr);
            if (imagenConPlataSinRastro({
                monto: montoDeCaptura, isReceipt: ocr.isReceipt, isTransactionList: ocr.isTransactionList,
                completo, destino: destinoReal, esperaPago: esperaPago || hablaDePago,
            })) {
                const guardada = await bajarYGuardarArchivo(fila, wa, log);
                if (!guardada.ok) return true;
                await cerrar(fila.id, 'ignored', {
                    result_type: 'escalated',
                    error_message: motivoConPropuesta(
                        `sin_familia: ${CODIGO_CAPTURA_SIN_CONTEXTO} — ${textoDeCaptura({ monto: montoDeCaptura, completo, destino: destinoReal, esperaPago: esperaPago || hablaDePago })}; el número no está en ninguna ficha`,
                        `Propuesta → pagó: ${ocr.originName ?? 'no se leyó'}${ocr.date ? ` · ${ocr.date}` : ''} · abrir la imagen, ubicar a quien pagó y aplicarlo (o crear el cobro a mano)`),
                    pregunta_ocr: huellasConLectura({ sha: shaDe(guardada.base64), ocr, storagePath: guardada.storagePath, parentId: null }),
                });
                log?.info?.({ queueId: fila.id }, '[wa-queue] número sin ficha: imagen con monto, a la bandeja');
                return true;
            }
        }
        await silencio();
        return true;
    }

    const bajada = await bajarYGuardarArchivo(fila, wa, log);
    if (!bajada.ok) return true;
    // (Frente C) Venta de un servicio: el comprobante es del SERVICIO. Nunca
    // «¿de qué deportista?» ni la clase de prueba. Solo cede si el bot pidió
    // explícitamente OTRO pago por ese valor (un esperado vivo que no es de
    // servicio). Con la conversación tomada no cede: no hay a quién preguntarle.
    const montoLeido = montoDelOcr(ocr);
    const otroEsperado = b4.esperados.some((e) => !esMotivoDeServicio(e.motivo) && mismoMonto(e.monto, montoLeido));
    if (venta && (o.tomada || !otroEsperado) && await atenderComprobanteDeVenta({
        fila, wa, conversationId, responder: conMarcaDeVenta(responder, venta.item.id), ocr, sha: shaDe(bajada.base64),
        storagePath: bajada.storagePath, venta, cobroActivo: b4.activo, familia: null, textos: textos.slice(1),
        alFallar: (motivo) => reintentar(fila, motivo, log), log,
    })) return true;
    // (Plan B4) Prospecto: el motivo esperado (o el lead por teléfono y el
    // monto) ANTES de buscar un deportista por nombre — un prospecto no lo tiene.
    if (b4.activo && await atenderProspecto({
        fila, wa, conversationId, responder, ocr, base64: bajada.base64, storagePath: bajada.storagePath, log,
    }, b4)) return true;
    // PRIVACIDAD (Monster 2026-11-05, Ethann): este número NO es de ninguna familia. Antes
    // se le ofrecía el botón «1. Laura Sofía» (otra familia, mismo apellido) y el pago se
    // aplicó a esa niña. Ahora: solo el nombre COMPLETO escrito liga el comprobante (y solo
    // al cobro abierto de ese deportista por ese monto); nunca se le muestran nombres,
    // meses ni cobros. Sin el nombre completo, UNA pregunta escrita, sin botones.
    const porNombre = await deportistaPorNombreSinVerificar(fila.school_id, [...textos, ocr.description, ocr.originName]);
    if (porNombre.exacta) {
        log?.info?.({ queueId: fila.id }, '[wa-queue] número sin ficha: nombre completo de un deportista');
        await comprobantePorNombreSinVerificar({
            fila, responder, ocr, sha: shaDe(bajada.base64), storagePath: bajada.storagePath,
            escrito: [fila.media_caption, ...textos].filter(Boolean).join(' · '), exacta: porNombre.exacta, parecida: null,
            alFallar: (motivo) => reintentar(fila, motivo, log), log,
        });
        return true;
    }
    // (R6, auditoría 1–16 nov 2026) Un club que paga un torneo no tiene «deportista»: clubes externos pagando
    // $900.000 recibieron «¿de qué deportista?». Si el pie, la nota, los textos o quien paga hablan de torneo,
    // equipo, club o liga, va a la bandeja como pago de torneo/club y se le dice que llegó.
    const deTorneo = senalDeTorneoOClub([...textos, ocr.description, ocr.originName]);
    if (deTorneo) {
        await torneoOClubALaEscuela({ fila, responder, ocr, sha: shaDe(bajada.base64), storagePath: bajada.storagePath, parentId: null, dijo: deTorneo, log });
        return true;
    }
    // (R5) El pie o los textos nombran a UN deportista activo (nombre + apellido, sin ser el nombre completo) que
    // tiene un cobro abierto por ESE monto (±$1): no se le pregunta «¿de qué deportista?» ni se cierra en silencio.
    // A la bandeja con la propuesta exacta; NUNCA se aplica solo (pie «comprobante de pago SARA DAZA»; una acudiente
    // que escribía desde un número que no está en la ficha mandó 9 archivos y ninguno se aplicó). Si el monto no es
    // el de un cobro suyo, sigue la pregunta escrita de siempre (el nombre completo es lo único que liga).
    if (porNombre.parecida && montoLeido !== null) {
        const ficha = porNombre.parecida;
        const abiertos = await pendientesPorLlaves(fila.school_id, ficha.tipo === 'child'
            ? { childIds: [ficha.id], unregisteredIds: [] } : { childIds: [], unregisteredIds: [ficha.id] });
        if (abiertos.some((p) => mismoMonto(Number(p.amount), montoLeido))) {
            await comprobanteDeNumeroFueraDeLaFicha({
                fila, responder, ocr, sha: shaDe(bajada.base64), storagePath: bajada.storagePath, parentId: null, log,
                ficha, escrito: [fila.media_caption, ...textos.slice(1)].filter(Boolean).join(' · '),
            });
            return true;
        }
    }
    // UNA vez: si ya se le preguntó (otra foto de la ráfaga), esta queda esperando la misma respuesta.
    let salida: SalidaDePregunta;
    if (!(await yaSalioElPaso(conversationId, PASO_PREGUNTA_DEPORTISTA))) {
        salida = await responder(PREGUNTA_DEPORTISTA, PASO_PREGUNTA_DEPORTISTA) as SalidaDePregunta;
    }
    await esperarAlUsuario(fila.id, {
        opciones: [], ocr,
        sha: crypto.createHash('sha256').update(Buffer.from(bajada.base64, 'base64')).digest('hex'),
        storagePath: bajada.storagePath, parentId: null, tipo: 'deportista',
        enFila: salida?.enFila,
    });
    return true;
}

/** Lo único que se le dice a un número sin verificar cuando su comprobante va a la escuela: ningún dato del deportista. */
export const TEXTO_SIN_VERIFICAR_A_LA_ESCUELA = 'Gracias 🙏 Le paso tu comprobante a la escuela para que lo revise y te confirme por aquí.';

/**
 * Comprobante de un número que NO está verificado como acudiente, con el nombre que
 * escribió. Solo se liga si `exacta` (el nombre COMPLETO de UN deportista) y el monto
 * es el de UN cobro abierto de ESE deportista: se estampa y pasa por la evaluación de
 * siempre (`aplicarComprobante` → `evaluatePaymentReceipt`: «Por validar», o aprobado
 * solo si la escuela tiene la auto-aprobación y el comprobante la cumple). Todo lo
 * demás va a la bandeja con la propuesta (quién parece ser, qué cobros tiene), nunca
 * huérfano. A quien escribe NUNCA se le dice un dato del deportista: ni su nombre, ni
 * el mes, ni sus cobros, ni si existe (Monster 2026-11-05, Ethann / Laura Sofía).
 */
async function comprobantePorNombreSinVerificar(a: {
    fila: FilaCola; responder: Responder; ocr: Awaited<ReturnType<typeof extractReceipt>>;
    sha: string; storagePath: string; escrito: string;
    exacta: FichaPorNombre | null; parecida: FichaPorNombre | null;
    alFallar: (motivo: string) => Promise<void>; log?: Logger;
}): Promise<void> {
    const { fila, ocr } = a;
    const monto = montoDelOcr(ocr);
    const escrito = a.escrito.replace(/\s+/g, ' ').trim().slice(0, 140);
    const pago = `pagó: ${ocr.originName ?? 'no se leyó'}${monto !== null ? ` · ${pesos(monto)}` : ''}${ocr.date ? ` · ${ocr.date}` : ''}`;
    const aLaEscuela = async (codigo: string, detalle: string, propuesta: string, childId: string | null = null) => {
        await a.responder(TEXTO_SIN_VERIFICAR_A_LA_ESCUELA, 'sin_verificar_a_la_escuela');
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated',
            ...(childId ? { matched_child_id: childId } : {}),
            error_message: motivoConPropuesta(`sin_familia: ${codigo} — ${detalle}`, `Propuesta → ${pago} · ${propuesta}`),
            pregunta_ocr: huellasConLectura({ sha: a.sha, ocr, storagePath: a.storagePath, parentId: null }),
        });
        a.log?.info?.({ queueId: fila.id, codigo }, '[wa-queue] número sin verificar: a la bandeja con la propuesta');
    };
    if (!a.exacta) {
        await aLaEscuela('numero_sin_verificar',
            `comprobante de un número que no es de ninguna familia${escrito ? `; escribió «${escrito}»` : ''}`,
            a.parecida
                ? `parece ser ${a.parecida.nombre}, pero no escribió el nombre completo: confirmarlo con quien pagó y aplicar este comprobante`
                : 'ubicar al deportista y aplicar este comprobante');
        return;
    }
    const ficha = a.exacta;
    const childId = ficha.tipo === 'child' ? ficha.id : null;
    const llaves: LlavesDeFicha = ficha.tipo === 'child'
        ? { childIds: [ficha.id], unregisteredIds: [] } : { childIds: [], unregisteredIds: [ficha.id] };
    const ya = await comprobanteYaRecibido(fila, a.sha, ocr);
    if (ya) {
        await a.responder('Ese comprobante ya lo habíamos recibido ✅ La escuela te confirma por aquí.', 'sin_verificar_repetido');
        await cerrar(fila.id, 'ignored', {
            result_type: 'none', ...(ya.paymentId ? { result_ref_id: ya.paymentId } : {}),
            error_message: `numero_sin_verificar: comprobante repetido (misma ${ya.por})`,
        });
        return;
    }
    if (!(await destinoEsDeLaEscuela(fila.school_id, ocr))) {
        await aLaEscuela('numero_sin_verificar', `${ficha.nombre}: el destino ${ocr.destination ?? 'sin leer'} no es una cuenta de la escuela`,
            'revisar el destino antes de aplicar', childId);
        return;
    }
    const pendientes = await pendientesPorLlaves(fila.school_id, llaves);
    const delMonto = monto === null ? [] : pendientes.filter((p) => mismoMonto(Number(p.amount), monto));
    if (delMonto.length !== 1) {
        const abiertos = pendientes.length ? pendientes.map((p) => `${describirPago(p)}`).join(' / ') : 'ningún cobro abierto';
        await aLaEscuela('numero_sin_verificar',
            `${ficha.nombre} (nombre completo escrito): ${monto !== null ? pesos(monto) : 'monto sin leer'} no es el valor de UN cobro abierto (${abiertos})`,
            `revisar a qué cobro de ${ficha.nombre} corresponde y aplicar este comprobante`, childId);
        return;
    }
    const cobro = delMonto[0];
    const valor = monto !== null ? ` de *${pesos(monto)}*` : '';
    await aplicarComprobante({
        queueId: fila.id, schoolId: fila.school_id, parentId: null, storagePath: a.storagePath, sha: a.sha, ocr,
        responder: a.responder, alFallar: a.alFallar, log: a.log,
    }, cobro, [], {
        motivo: `numero_sin_verificar: ligado por el nombre completo (${ficha.nombre}) y el monto del cobro`,
        alAplicar: async ({ action }) => ({
            texto: action === 'approved'
                ? TEXTOS_AUTO_APROBACION.porNombre(valor)
                : action === 'rejected'
                    ? 'Revisé tu comprobante y no lo pude validar. Si crees que hay un error, mándame el comprobante correcto por acá.'
                    : `Recibí tu comprobante${valor} 📄 La escuela lo valida y te confirma por aquí.`,
            paso: action === 'rejected' ? 'sin_verificar_rechazado' : 'sin_verificar_recibido',
        }),
    });
}

/**
 * La respuesta a «¿De qué deportista es este pago?» (fila `waiting_user`, tipo
 * deportista). Una opción de los botones, o un nombre que coincide con una de ellas:
 * solo si esas opciones son deportistas LIGADOS a ese número (los hijos del acudiente
 * o las fichas con ese celular) → se aplica como siempre (`aplicarComprobanteDeFicha`).
 * Lo demás —un nombre escrito por un número sin verificar— va por
 * `comprobantePorNombreSinVerificar`. Una fila vieja con botones de otra familia (antes
 * del arreglo del 2026-11-08) NO aplica nada. Nunca lanza; siempre deja la fila cerrada.
 */
export async function resolverDeportistaDeLaFila(
    queueId: string,
    texto: string,
    responder: (texto: string, paso: string) => Promise<unknown>,
    log?: Logger,
): Promise<void> {
    const { data } = await supabase.from('whatsapp_inbound_queue')
        .select('id, school_id, integration_id, wa_phone_number, status, pregunta_ocr, error_message')
        .eq('id', queueId).eq('status', 'waiting_user').maybeSingle();
    const leida = data as (Pick<FilaCola, 'id' | 'school_id' | 'integration_id' | 'wa_phone_number'> & { pregunta_ocr?: any; error_message?: string | null }) | null;
    if (!leida || esCerradaPorEscuela(leida.error_message)) return;
    const guardado = leida.pregunta_ocr ?? {};
    const opciones = ((guardado.guia?.opciones ?? []) as OpcionGuiada[])
        .map((o) => o.valor as FichaPorNombre).filter((f) => f && typeof f.id === 'string' && typeof f.nombre === 'string');
    const elegida = (() => {
        const n = /^\s*(\d)\s*$/.exec(String(texto ?? ''))?.[1];
        if (n) return opciones[Number(n) - 1] ?? null;
        const c = opciones.length ? candidatosPorNombre([texto], opciones) : [];
        return c.length === 1 ? c[0] : null;
    })();
    if (elegida) {
        // ¿La ficha elegida es de este número? Las opciones del acudiente con cuenta salen de
        // SUS hijos (`parentId`); sin cuenta, tiene que estar en las fichas con ese celular.
        const ligada = guardado.parentId
            || (await fichasPorTelefono(leida.school_id, leida.wa_phone_number))[elegida.tipo === 'child' ? 'childIds' : 'unregisteredIds']
                .includes(elegida.id);
        if (ligada) {
            const llaves: LlavesDeFicha = elegida.tipo === 'child'
                ? { childIds: [elegida.id], unregisteredIds: [] } : { childIds: [], unregisteredIds: [elegida.id] };
            await aplicarComprobanteDeFicha(queueId, llaves, responder, log);
            return;
        }
        log?.warn?.({ queueId }, '[wa-queue] botón de un deportista que no es de este número: no se aplica');
    }
    // Un nombre escrito por un número sin verificar: solo el nombre completo liga el comprobante.
    const { data: tomadas } = await supabase.from('whatsapp_inbound_queue')
        .update({ status: 'processing', updated_at: new Date().toISOString() })
        .eq('id', queueId).eq('status', 'waiting_user')
        .select('*');
    const fila = (Array.isArray(tomadas) ? tomadas[0] : null) as (FilaCola & { pregunta_ocr?: any }) | null;
    if (await soltarSiCerradaPorEscuela(fila)) return;
    const g = fila?.pregunta_ocr;
    if (!fila || !g?.ocr) return;
    const aLaEscuela = async (motivo: string) => {
        await responder(TEXTO_SIN_VERIFICAR_A_LA_ESCUELA, 'sin_verificar_a_la_escuela');
        await cerrar(fila.id, 'ignored', { result_type: 'escalated', error_message: `sin_familia: ${motivo}` });
    };
    if (!g.storagePath || !g.sha) { await aLaEscuela('sin archivo guardado'); return; }
    const porNombre = await deportistaPorNombreSinVerificar(fila.school_id, [texto, g.ocr?.originName]);
    await comprobantePorNombreSinVerificar({
        fila, responder: responder as Responder, ocr: g.ocr, sha: g.sha, storagePath: g.storagePath, escrito: texto,
        exacta: porNombre.exacta, parecida: porNombre.parecida, alFallar: aLaEscuela, log,
    });
}

/**
 * «Recibido» siempre (regla de producto, Monster 2026-11-19): un comprobante que queda en la bandeja de la escuela sin
 * que el bot hable (contacto que no atiende, conversación tomada, modo discreto) igual recibe UN acuse. Va directo,
 * sin `deliver` (que calla si la escuela escribió hace poco). Apagado salvo en las escuelas de WA_ACUSE_RECIBO_SCHOOL_IDS.
 */
async function acusarReciboSilencioso(
    fila: FilaCola, wa: WhatsAppIntegration, conversationId: string | null, log?: Logger,
): Promise<void> {
    const r = await acusarReciboDeComprobante(
        { schoolId: fila.school_id, conversationId, llegoEn: fila.created_at ?? null },
        {
            yaAcuso: async (conv, minutos) => {
                const desde = new Date(Date.now() - minutos * 60_000).toISOString();
                const { count } = await supabase.from('whatsapp_messages')
                    .select('id', { count: 'exact', head: true })
                    .eq('conversation_id', conv).eq('direction', 'outbound')
                    .eq('payload->>step', PASO_ACUSE_RECIBO).gte('created_at', desde);
                return (count ?? 0) > 0;
            },
            enviar: async (texto, paso) => {
                const enviado = await sendTextMessage(wa, fila.wa_phone_number, texto);
                if (enviado?.ok && conversationId) {
                    await supabase.rpc('wa_record_outbound_message', {
                        p_conversation_id: conversationId, p_integration_id: fila.integration_id,
                        p_wa_message_id: enviado.waMessageId || `local-${crypto.randomUUID()}`,
                        p_type: 'text', p_text_body: texto,
                        p_payload: { step: paso, queue_id: fila.id, acuse_de: 'comprobante_en_silencio' },
                        p_ai_generated: true, p_to_wa_id: fila.wa_phone_number,
                    });
                }
                return { ok: !!enviado?.ok };
            },
        },
    );
    log?.info?.({ queueId: fila.id, acuse: r }, '[wa-queue] acuse de recibido en silencio');
}

/**
 * Contacto que el bot NO atiende (personal, negocio, otro club, conversación
 * tomada por una persona…) manda un archivo. Antes se cerraba SIEMPRE como
 * `contacto_no_atendido`, aunque fuera un pago real (Dynasty: 117 archivos; 3
 * eran pagos por $610.000). Regla de 2026-10-24: un comprobante NUNCA se ignora
 * por el tipo de contacto. Se lee (con el mismo tope de ráfaga del contacto sin
 * ficha); si trae monto y el destino es una cuenta de la escuela, se GUARDA y
 * queda en la bandeja (`sin_familia`, con quién pagó). Sin responderle a nadie:
 * es un contacto que el bot no atiende. Lo que no es un pago sigue en silencio.
 */
async function comprobanteDeContactoNoAtendido(
    fila: FilaCola, wa: WhatsAppIntegration, conversationId: string | null, log: Logger | undefined,
    tipoDeContacto: string, anunciaPago: boolean,
): Promise<void> {
    const silencio = () => cerrar(fila.id, 'ignored', { result_type: 'none', error_message: 'contacto_no_atendido' });
    let archivo: { base64: string; mime: string; storagePath: string | null };
    // (I-7) Contacto personal de la dueña: el archivo se guarda solo si es un comprobante (ver guardarArchivoDeContacto).
    const personal = tipoDeContacto === 'personal';
    // (I-1) La ráfaga no se omite sin leer si de este número se espera un pago (esperado vivo o datos de pago enviados).
    let esperaPago = anunciaPago;
    if (!esperaPago && await excedeOcrSinFicha(fila)) {
        esperaPago = await esperaPagoDeEsteNumero(fila, conversationId);
        if (!esperaPago) {
            // (2026-11-27) Sin OCR (tope de ráfaga), pero el archivo se guarda igual: Meta lo borra a los ~10–14 días.
            // (I-7) Salvo el de un contacto personal: sin lectura ni texto de pago, no hay por qué guardarlo.
            if (guardarArchivoDeContacto({ tipo: tipoDeContacto, hablaDePago: false })) {
                await obtenerArchivoDeFila(fila, wa, { guardar: true }).catch(() => null);
            }
            await silencio(); return;
        }
    }
    if (esperaPago) {
        // Lo de siempre: quien anuncia un pago por texto deja el archivo guardado.
        const bajada = await bajarYGuardarArchivo(fila, wa, log);
        if (!bajada.ok) return;
        archivo = bajada;
    } else {
        // (2026-11-27) Se guarda SIEMPRE: Meta borra el medio a los ~10–14 días y la escuela debe poder verlo.
        // (I-7) El de un contacto personal se baja en memoria y se guarda solo si el lector dice que es un comprobante.
        const r = await obtenerArchivoDeFila(fila, wa, { guardar: !personal });
        if (!r.ok) { await silencio(); return; }
        archivo = r;
    }
    let ocr;
    try {
        ocr = await extractReceipt(archivo.base64, archivo.mime);
        anotarLectura(fila, ocr, archivo.base64);
    } catch (err: any) {
        await reintentar(fila, `OCR no disponible: ${err?.message ?? err}`, log);
        return;
    }
    if (personal && !archivo.storagePath
        && guardarArchivoDeContacto({ tipo: tipoDeContacto, hablaDePago: esperaPago, lectorDiceComprobante: ocr?.isReceipt === true })) {
        const subido = await subirArchivoDeFila(fila, archivo.base64, archivo.mime);
        if (subido.ok) archivo = { ...archivo, storagePath: subido.storagePath };
    }
    // (I-1) Una imagen con monto legible no se cierra muda: guarda el archivo y la deja en la bandeja / «Por clasificar».
    // Solo si la regla pura lo pide (destino de la escuela, o destino sin leer con comprobante completo / pago esperado).
    const rastroDeLaPlata = async (destino: DestinoDeCuenta, completo: boolean): Promise<boolean> => {
        const monto = montoDelOcr(ocr);
        if (monto === null) return false;
        if (!esperaPago && destino === null) esperaPago = await esperaPagoDeEsteNumero(fila, conversationId);
        if (!imagenConPlataSinRastro({
            monto, isReceipt: ocr.isReceipt, isTransactionList: ocr.isTransactionList, completo, destino, esperaPago,
            contactoMarcado: esContactoMarcado(tipoDeContacto),
        })) return false;
        const guardada = archivo.storagePath
            ? { ok: true as const, base64: archivo.base64, storagePath: archivo.storagePath }
            : await bajarYGuardarArchivo(fila, wa, log);
        if (!guardada.ok) return true;
        const sha = crypto.createHash('sha256').update(Buffer.from(archivo.base64, 'base64')).digest('hex');
        const detalle = completo && destino === 'general'
            ? `comprobante${ocr.amount ? ` de ${cop(ocr.amount)}` : ''} a una cuenta de la escuela`
            : textoDeCaptura({ monto, completo, destino, esperaPago });
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated',
            error_message: motivoConPropuesta(
                `sin_familia: contacto_no_atendido (${tipoDeContacto}): ${detalle}`,
                `Propuesta → pagó: ${ocr.originName ?? 'no se leyó'} · deportista: sin identificar (el número no está en ninguna ficha) · ${ocr.date ?? 'sin fecha'}`),
            pregunta_ocr: huellasConLectura({ sha, ocr, storagePath: guardada.storagePath, parentId: null }),
        });
        log?.info?.({ queueId: fila.id, tipo: tipoDeContacto }, '[wa-queue] contacto no atendido con un comprobante: a la bandeja');
        // «Recibido» siempre: quedó en la bandeja sin que el bot hablara; la persona sabe que llegó.
        // Un contacto marcado (personal, negocio, profe…) manda plata por otras razones: a él no se le acusa.
        if (!esContactoMarcado(tipoDeContacto)) await acusarReciboSilencioso(fila, wa, conversationId, log);
        return true;
    };
    if (!pareceComprobanteDePago(ocr)) {
        if (await capturaDeVentaDeContactoNoAtendido(fila, wa, conversationId, archivo, ocr, log)) {
            await acusarReciboSilencioso(fila, wa, conversationId, log);
            return;
        }
        if (montoDelOcr(ocr) !== null && await rastroDeLaPlata(await destinoSeguro(fila.school_id, ocr), false)) return;
        await silencio();
        return;
    }
    const destino = await destinoDelComprobante(fila.school_id, ocr);
    if (destino === 'fuera_de_sportmaps') {
        await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: MOTIVO_FUERA_DE_SPORTMAPS });
        return;
    }
    // Solo una cuenta GENERAL de la escuela cuenta: a una cuenta ajena o al Nequi
    // personal restringido de la dueña, un contacto personal manda plata por otras razones.
    // (I-1) Destino sin leer en un contacto sin marcar: el comprobante completo se guarda y queda en la bandeja.
    if (destino !== 'general') {
        if (await capturaDeVentaDeContactoNoAtendido(fila, wa, conversationId, archivo, ocr, log)) {
            await acusarReciboSilencioso(fila, wa, conversationId, log);
            return;
        }
        if (destino === null && await rastroDeLaPlata(destino, true)) return;
        await silencio();
        return;
    }
    await rastroDeLaPlata('general', true);
}

/**
 * La familia contestó «¿De qué deportista es este pago?» y el nombre señala UNA
 * ficha: se aplica el comprobante guardado como el de una familia sin cuenta.
 * Lo llama whatsapp-respuesta-de-cobro (vía whatsapp-comprobante-de-ficha).
 * Nunca reintenta solo: un fallo deja la fila en el buzón.
 */
export async function aplicarComprobanteDeFicha(
    queueId: string,
    llaves: LlavesDeFicha,
    responder: (texto: string, paso: string) => Promise<unknown>,
    log?: Logger,
): Promise<void> {
    await retomarFilaGuardada(queueId, responder, log, (guardado) => (guardado?.guia?.motivo
        // (Plan B4) Hermanos: la pregunta llevaba el motivo ya resuelto; con el
        // deportista elegido se crea el cobro de ESE deportista.
        ? { parentId: guardado.parentId ?? null, llaves, motivo: guardado.guia.motivo as MotivoForzado }
        : { parentId: null, llaves }));
}

/**
 * (Plan B4) La familia eligió en la pregunta de concepto un motivo con precio y
 * el monto es ese precio: se crea el cobro y se aplica. El deportista es el de
 * la guía (si había uno solo); si no, se pregunta de cuál. Lo llama
 * whatsapp-respuesta-de-cobro. Nunca reintenta solo: un fallo deja la fila en
 * el buzón.
 */
export async function aplicarComprobanteConMotivo(
    queueId: string,
    motivo: MotivoForzado,
    responder: (texto: string, paso: string, botones?: BotonInteractivo[]) => Promise<unknown>,
    log?: Logger,
): Promise<void> {
    await retomarFilaGuardada(queueId, responder, log, (guardado) => {
        const dep = guardado?.guia?.deportista as { id?: string; tipo?: string } | null | undefined;
        const llaves: LlavesDeFicha | undefined = dep?.id
            ? (dep.tipo === 'unregistered' ? { childIds: [], unregisteredIds: [dep.id] } : { childIds: [dep.id], unregisteredIds: [] })
            : undefined;
        return { parentId: guardado?.parentId ?? null, llaves, motivo };
    });
}

/**
 * Toma una fila `waiting_user` (la respuesta de la familia), relee su archivo y
 * la pasa por `continuarComoComprobante` con lo que diga `como`. Sin fila, sin
 * lectura guardada o sin archivo → al buzón.
 */
async function retomarFilaGuardada(
    queueId: string,
    responder: Responder,
    log: Logger | undefined,
    como: (guardado: any) => { parentId: string | null; llaves?: LlavesDeFicha; motivo?: MotivoForzado | null },
): Promise<void> {
    const { data: tomadas } = await supabase.from('whatsapp_inbound_queue')
        .update({ status: 'processing', updated_at: new Date().toISOString() })
        .eq('id', queueId).eq('status', 'waiting_user')
        .select('*');
    const fila = (Array.isArray(tomadas) ? tomadas[0] : null) as (FilaCola & { pregunta_ocr?: any }) | null;
    if (await soltarSiCerradaPorEscuela(fila)) return;
    const guardado = fila?.pregunta_ocr;
    if (!fila || !guardado?.ocr) return;
    const aLaEscuela = async (motivo: string) => {
        await responder(M.escaladoSinAcudiente, 'familia_sin_cuenta');
        await cerrar(fila.id, 'ignored', { result_type: 'escalated', error_message: `sin_familia: ${motivo}` });
    };
    const { data: integ } = await supabase.from('school_whatsapp_integrations')
        .select('*').eq('id', fila.integration_id).maybeSingle();
    if (!integ) { await aLaEscuela('la integración ya no existe'); return; }
    const archivo = await obtenerArchivoDeFila(fila, integ as WhatsAppIntegration, { guardar: false });
    if (!archivo.ok || !archivo.storagePath) {
        await aLaEscuela(archivo.ok ? 'sin archivo guardado' : archivo.error);
        return;
    }
    const { parentId, llaves, motivo } = como(guardado);
    await continuarComoComprobante(fila, parentId, responder, archivo.base64, archivo.mime, archivo.storagePath,
        guardado.ocr, log, { llaves, alFallar: aLaEscuela, motivo: motivo ?? null });
}

async function procesarFila(fila: FilaCola, log?: Logger, rafaga?: Rafaga): Promise<void> {
    // Acuse diferido: se arma cuando se sabe que a esta familia se le va a
    // contestar, y se desarma al salir.
    let acuseTimer: ReturnType<typeof setTimeout> | null = null;
    try {
        // La escuela de la fila queda en el contexto para el registro de consumo (llm_usage).
        await conContextoLlm({ schoolId: fila.school_id, feature: 'ocr' },
            () => procesarFilaInterna(fila, log, rafaga, (t) => { acuseTimer = t; }));
    } finally {
        if (acuseTimer) clearTimeout(acuseTimer);
        // La lectura anotada (R1) no sobrevive a la fila: si quedó esperando o reintentando, se suelta acá.
        lecturasDeFilas.delete(fila.id);
        archivosGuardados.delete(fila.id);
        identidadesRpcDeFilas.delete(fila.id);
    }
}

/**
 * (M-4, 2026-11-27) A la dueña/admin que también es acudiente su comprobante no se le aplica solo (puede ser el pago de
 * otra familia), y decirle «se lo paso a la escuela» a la escuela misma no tiene sentido: se le dice dónde quedó.
 */
export const TEXTO_COMPROBANTE_DE_QUIEN_ADMINISTRA =
    'Recibí el comprobante 📄 Como administras la escuela, no lo aplico solo: quedó en la bandeja de comprobantes para que lo registres desde la app al cobro que corresponde.';

/** (Sombra #333) Un abono por debajo de esta fracción del cobro no se toma como abono de ese cobro. */
export const ABONO_MINIMO_DEL_COBRO = 0.2;

/** (Sombra #189) Código del cierre de un comprobante sin monto leído (la bandeja lo muestra como acción). */
export const CODIGO_MONTO_SIN_LEER = 'monto_sin_leer';

/** Prefijo del cierre con bot apagado cuando el archivo parece un comprobante (la bandeja lo muestra como acción). */
export const MOTIVO_BOT_APAGADO_COMPROBANTE = 'bot_apagado_comprobante';

/**
 * El cobro que nombra la referencia del botón de pago de la app («(ref. ABCD1234)» = los 8 primeros hex del id).
 * Solo si es UNO y sigue abierto. Nunca lanza.
 */
async function cobroPorReferencia(schoolId: string, ref: string): Promise<{ id: string; concept: string | null; amount: number; status: string } | null> {
    if (!/^[0-9a-f]{8}$/i.test(ref)) return null;
    try {
        const r = ref.toLowerCase();
        const { data } = await supabase.from('payments')
            .select('id, concept, amount, status')
            .eq('school_id', schoolId)
            .gte('id', `${r}-0000-0000-0000-000000000000`)
            .lte('id', `${r}-ffff-ffff-ffff-ffffffffffff`)
            .limit(2);
        const filas = (Array.isArray(data) ? data : []) as any[];
        if (filas.length !== 1) return null;
        const p = filas[0];
        return { id: String(p.id), concept: p.concept ?? null, amount: Number(p.amount), status: String(p.status) };
    } catch {
        return null;
    }
}

/**
 * (2026-11-27, Monster: 15 comprobantes cerrados `bot_apagado` sin archivo ni bandeja) Con el asistente APAGADO:
 * sin OCR, sin responder y sin aplicar, pero el archivo SE BAJA Y SE GUARDA en el bucket (Meta borra el medio a
 * los ~10–14 días). Si lo que escribió el contacto habla de un pago, o el pie es el del botón de pago de la app
 * («envío el comprobante de pago de … (ref. XXXXXXXX)»), queda en la bandeja como ACCIÓN, sin aplicar: con la
 * referencia, el cobro va como propuesta. Lo demás cierra `bot_apagado` (ya con el archivo). Nunca escribe.
 */
export async function cerrarConBotApagado(
    fila: FilaCola, wa: WhatsAppIntegration, conversationId: string | null, log?: Logger,
    /** (I-7) El tipo de contacto: de uno `personal` solo se guarda lo que el pie o los textos dicen que es un pago. */
    o: { tipo?: string | null } = {},
): Promise<void> {
    if (o.tipo === 'personal') {
        const textosPersonal = await textosDelContacto(fila, conversationId).catch(() => [fila.media_caption]);
        const hablaDePago = !!anunciaComprobante(fila.media_caption) || textosHablanDePago(textosPersonal);
        if (!guardarArchivoDeContacto({ tipo: o.tipo, hablaDePago })) {
            // Sin bajarlo ni guardarlo: con el bot apagado no hay lector, y lo que no habla de pago es su vida privada.
            await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: 'bot_apagado' });
            return;
        }
    }
    const r = await obtenerArchivoDeFila(fila, wa, { guardar: true }).catch((e: any) =>
        ({ ok: false as const, error: String(e?.message ?? e), transitorio: true }));
    if (!r.ok && r.transitorio) { await reintentar(fila, r.error, log); return; }
    const storagePath = r.ok ? r.storagePath : null;
    const sha = r.ok ? shaDe(r.base64) : null;
    const huellas = sha ? huellasConLectura({ sha, ocr: null, storagePath, parentId: null }) : null;

    const anuncio = anunciaComprobante(fila.media_caption);
    if (anuncio?.tipo === 'precargado') {
        const cobro = anuncio.ref ? await cobroPorReferencia(fila.school_id, anuncio.ref) : null;
        const propuesta = cobro
            ? `Propuesta → aplicarlo a ${cobro.concept ?? cobro.id} (${cop(cobro.amount)}, ${cobro.status}, ref. ${anuncio.ref}).`
            : `Propuesta → el cobro que nombra: ${anuncio.concepto ?? 'sin concepto'}${anuncio.ref ? ` (ref. ${anuncio.ref}, no se encontró abierto)` : ''}.`;
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated',
            ...(cobro ? { result_ref_id: cobro.id } : {}),
            error_message: `${MOTIVO_BOT_APAGADO_COMPROBANTE}: comprobante enviado desde el botón de pago de la app con el asistente apagado; no se leyó ni se aplicó. ${propuesta}`.slice(0, 500),
            ...(huellas ? { pregunta_ocr: huellas } : {}),
        });
        log?.info?.({ queueId: fila.id, paymentId: cobro?.id ?? null }, '[wa-queue] bot apagado: comprobante de la app a la bandeja');
        return;
    }
    const textos = await textosDelContacto(fila, conversationId).catch(() => [fila.media_caption]);
    if (anuncio || textosHablanDePago(textos)) {
        await cerrar(fila.id, 'ignored', {
            result_type: 'escalated',
            error_message: `${MOTIVO_BOT_APAGADO_COMPROBANTE}: llegó con el asistente apagado y lo escrito habla de un pago; no se leyó ni se aplicó: revísenlo y aplíquenlo a mano.`,
            ...(huellas ? { pregunta_ocr: huellas } : {}),
        });
        log?.info?.({ queueId: fila.id }, '[wa-queue] bot apagado: posible comprobante a la bandeja');
        return;
    }
    await cerrar(fila.id, 'ignored', {
        result_type: 'none', error_message: 'bot_apagado',
        ...(huellas ? { pregunta_ocr: huellas } : {}),
    });
}

async function procesarFilaInterna(
    fila: FilaCola,
    log: Logger | undefined,
    rafaga: Rafaga | undefined,
    armarTimer: (t: ReturnType<typeof setTimeout>) => void,
): Promise<void> {
    // 1. La integración, que trae el token para bajar el archivo.
    const { data: integration } = await supabase
        .from('school_whatsapp_integrations')
        .select('*')
        .eq('id', fila.integration_id)
        .single();

    if (!integration) {
        await cerrar(fila.id, 'failed', { error_message: 'la integración ya no existe' });
        return;
    }
    const wa = integration as WhatsAppIntegration;

    // Se consulta el ESTADO de baja, no el evento. La ingesta solo marca
    // `opted_out` cuando el mensaje trae la palabra STOP, y una imagen no trae
    // texto: por eso un contacto dado de baja en un mensaje anterior recibía
    // respuesta igual. Medido el 2026-09-11.
    //
    // Se le responde —él inició el contacto mandando un comprobante—, pero con
    // la coletilla que le recuerda que tiene las notificaciones apagadas.
    const dadoDeBaja = await estaDadoDeBaja(fila.integration_id, fila.wa_phone_number);
    let conversationId: string | null = null;
    /** Pasos que salieron en este procesamiento: decide si se ofrece el consentimiento. */
    const pasosEnviados = new Set<string>();

    /**
     * Envía Y REGISTRA. Lo segundo no es un detalle: el worker mandaba con
     * `sendTextMessage` pelado, que no pasa por `wa_record_outbound_message`, así
     * que sus respuestas no aparecían en `whatsapp_messages`. La escuela veía la
     * foto que mandó el papá y ninguna de las respuestas del bot sobre su plata,
     * y no quedaba rastro auditable de lo que se le dijo.
     *
     * `conversationId` llega null solo si el contacto no tiene conversación, que
     * no puede pasar: la ingesta la crea antes de encolar.
     */
    // Mejora 9: si una persona tomó la conversación en el buzón, el comprobante
    // se procesa y se APLICA igual, pero no se le escribe a la familia: lo que
    // se le habría dicho queda en el log y el resultado se ve en el panel de
    // comprobantes. Se fija después de `debeAtender` (abajo).
    let tomada = false;
    /** ¿Ya se le contestó (o quedó en la ráfaga)? Desarma el acuse diferido. */
    let respondio = false;
    /** El acudiente, cuando se conoce: decide si la pregunta del consentimiento va al pie. */
    let parentIdConocido: string | null = null;

    /**
     * El envío en sí: presentación (primer contacto) y consentimiento al pie
     * (resultado de un comprobante) EN EL MISMO MENSAJE, anti-repetición, y
     * registro en whatsapp_messages.
     */
    const enviar = async (texto: string, payload: Record<string, unknown>, conConsentimiento: boolean,
        botonesPropios?: BotonInteractivo[]) => {
        let cuerpo = texto;
        let botones: any[] | null = botonesPropios?.length ? botonesPropios : null;
        let extra: Record<string, unknown> = {};
        // Import perezoso: el bot arrastra el modelo y media app. Cada pieza
        // por separado y sin poder tumbar el envío: la respuesta sale igual.
        let bot: any = null;
        try { bot = await import('../services/whatsapp-bot.service'); } catch { bot = null; }
        if (conversationId && bot) {
            try {
                cuerpo = await bot.conPresentacionSiEsPrimera(wa, conversationId, cuerpo);
            } catch { /* sin presentación */ }
            if (conConsentimiento && parentIdConocido) {
                try {
                    const anexo = await bot.anexoDeConsentimiento(wa, conversationId, fila.wa_phone_number, parentIdConocido);
                    if (anexo?.texto) {
                        cuerpo = `${cuerpo}\n\n${anexo.texto}`;
                        botones = bot.BOTONES_CONSENTIMIENTO ?? null;
                        extra = { pregunta: 'ask_consent' };
                    }
                } catch { /* sin consentimiento: sale la respuesta sola */ }
            }
        }
        const final = aFormatoWhatsApp(dadoDeBaja ? cuerpo + AVISO_DADO_DE_BAJA : cuerpo);

        // Si ese MISMO texto ya salió hace poco a este contacto, no se repite.
        // Medido el 2026-09-11: 8 imágenes de golpe produjeron 7 mensajes
        // idénticos seguidos, uno cada 5 segundos. Desde el lado del acudiente
        // eso es spam, y en un canal donde Meta mide la calidad del número,
        // repetir lo mismo siete veces es justo lo que penaliza.
        if (conversationId) {
            const desde = new Date(Date.now() - VENTANA_ANTI_REPETICION_MIN * 60_000).toISOString();
            const { data: repetido } = await supabase
                .from('whatsapp_messages')
                .select('id')
                .eq('conversation_id', conversationId)
                .eq('direction', 'outbound')
                .eq('text_body', final)
                .gte('created_at', desde)
                .limit(1);
            if (repetido && repetido.length > 0) {
                log?.info?.({ queueId: fila.id, paso: payload.step }, '[wa-queue] mismo mensaje reciente, no se repite');
                return { ok: true };
            }
        }

        let tipo = 'text';
        let enviado = botones?.length
            ? await sendInteractiveButtons(wa, fila.wa_phone_number, final, botones)
            : null;
        if (enviado?.ok) {
            tipo = 'interactive';
        } else {
            // Sin botones, o Meta los rechazó: el texto plano SIEMPRE sale (la
            // pregunta dice «Responde *SÍ*», que se lee igual que el botón).
            enviado = await sendTextMessage(wa, fila.wa_phone_number, final);
        }
        if (conversationId) {
            await supabase.rpc('wa_record_outbound_message', {
                p_conversation_id: conversationId,
                p_integration_id: fila.integration_id,
                p_wa_message_id: enviado.waMessageId || `local-${crypto.randomUUID()}`,
                p_type: tipo,
                p_text_body: final,
                p_payload: { ...payload, ...extra, ...(tipo === 'interactive' ? { botones } : {}) },
                p_ai_generated: true,
                p_to_wa_id: fila.wa_phone_number,
            });
        }
        return enviado;
    };

    const responder = async (texto: string, paso: string, botones?: BotonInteractivo[], linea?: LineaDeMotivo,
        payload?: Record<string, unknown>) => {
        if (tomada) {
            if (PASOS_PREGUNTA.has(paso)) preguntasSilenciadas.add(fila.id);
            log?.info?.({ queueId: fila.id, paso }, '[wa-queue] conversación tomada: no se le escribe a la familia');
            return { ok: true, silenciado: true };
        }
        // Fila de preguntas (plan B4, todas las escuelas): si el contacto ya
        // tiene otra pregunta abierta, ésta NO sale: queda en fila y sale cuando
        // conteste la anterior. Antes salían las dos y la vieja se perdía.
        if (PASOS_PREGUNTA.has(paso) && await otraPreguntaAbierta(fila)) {
            respondio = true;
            const enFila: PreguntaEnFila = { texto, paso, botones: botones?.length ? botones : null, monto: null };
            log?.info?.({ queueId: fila.id, paso }, '[wa-queue] otra pregunta abierta: ésta queda en fila');
            return { ok: true, enFila };
        }
        respondio = true;
        pasosEnviados.add(paso);
        // Ráfaga: la respuesta se junta con las de las otras fotos y sale UNA
        // vez al final (`runWhatsAppQueue`). Las preguntas salen ya.
        if (rafaga && !PASOS_PREGUNTA.has(paso)) {
            rafaga.respuestas.push({ texto, paso, queueId: fila.id, ...(linea ? { linea } : {}), ...(payload ? { payload } : {}) });
            rafaga.enviar = enviar;
            return { ok: true, enRafaga: true };
        }
        return enviar(texto, { ...(payload ?? {}), step: paso, queue_id: fila.id }, paso === 'resultado_comprobante', botones);
    };

    /**
     * Acuse diferido: si a los ACUSE_DIFERIDO_MS de llegado el archivo esta
     * fila todavía no contestó, «Recibí tu comprobante 📄 Lo reviso…» por
     * `acusarAdjunto` (respeta modo, baja, persona escribiendo y ráfaga; se
     * calla si el bot ya dijo algo después del archivo). Solo en el primer
     * intento: un reintento ya tuvo el suyo.
     */
    const armarAcuseDiferido = () => {
        if (fila.retries > 0 || !conversationId || tomada) return;
        // (H3) La foto sin pie esperó a propósito la ráfaga de textos: el acuse cuenta desde que terminó esa espera,
        // para no mandar «lo reviso» y el resultado pegados.
        const espera = esperaDelAcuse(fila);
        const conv = conversationId;
        armarTimer(setTimeout(() => {
            if (respondio) return;
            respondio = true;
            void (async () => {
                try {
                    const { acusarAdjunto } = await import('../services/whatsapp-bot.service');
                    const r = await acusarAdjunto(wa, conv, fila.wa_phone_number, fila.wa_message_id, fila.media_caption ?? null);
                    log?.info?.({ queueId: fila.id, acuse: r }, '[wa-queue] acuse diferido');
                } catch (e: any) {
                    log?.warn?.({ queueId: fila.id, err: e?.message }, '[wa-queue] no se pudo acusar');
                }
            })();
        }, espera));
    };

    // 2. ¿Quién es? Se busca la conversación PRIMERO —tanto el camino de
    // siempre como la rama nueva de staff-admin la necesitan (esta última
    // para poder registrar sus mensajes salientes y para saber, sin una
    // segunda consulta, si el admin también es acudiente).
    const { data: conv } = await supabase
        .from('whatsapp_conversations')
        .select('id, parent_id, identified')
        .eq('integration_id', fila.integration_id)
        .eq('contact_wa_id', fila.wa_phone_number)
        .maybeSingle();

    conversationId = (conv?.id as string) ?? null;

    // 2.5. ¿Lo atiende el asistente? Va ANTES de bajar el archivo y del OCR:
    // con el bot apagado no se gasta nada ni se le escribe a nadie. Medido el
    // 2026-10-03 en Dynasty: sin esta puerta el worker le pidió el correo a 17
    // familias con `ai_enabled=false`.
    //
    // `debeAtender` también deja `contact_kind` en la conversación (el buzón
    // filtra por eso aunque el bot esté apagado) y, si reconoce al acudiente
    // por teléfono, vincula la conversación (`wa_identify_by_phone`).
    const atencion = await debeAtender(wa, conversationId, fila.wa_phone_number);
    // «También es familia» (marcado personal/negocio… pero acudiente): sus
    // comprobantes se aplican igual que los de una conversación tomada, sin
    // escribirle — es el WhatsApp personal de quien dirige la escuela.
    tomada = atencion.tomada === true || atencion.tambienFamilia === true;
    // Modo discreto (2026-10-29): si una persona de la escuela escribió en este
    // chat en las últimas 12 h, el comprobante se procesa y se aplica igual, pero
    // no se le escribe a la familia: ella está en la charla y confirma a su modo
    // (Dynasty 10-06: «Quedo septiembre al día» y el bot, encima, «octubre al día» ×3).
    // El modo de ESA escuela (B6): con «no», la escuela escribiendo no calla al bot.
    // (2026-12-01, Monster: `wa_modo_discreto='no'`) Para los COMPROBANTES el silencio de 12 h vale en todas las
    // escuelas: Iván escribió 09:54, la foto llegó 09:55 y el bot soltó «¿a cuál cobro?» con 3 botones a las 09:57
    // encima del club. Con la escuela en el chat el comprobante se registra callado (en revisión en el cobro si es
    // exacto; si no, «Por clasificar») y la conversación queda del club. Misma lectura de siempre (`escuelaActiva`).
    if (!tomada && conversationId && await escuelaActiva(conversationId)) tomada = true;

    // Solo se pregunta si administra la escuela cuando la respuesta puede
    // cambiar algo: familias que también son dueñas (ver `decidirAdjunto`).
    let esStaffAdmin = atencion.tipo === 'staff';
    if (atencion.botEncendido && ['familia', 'familia_sin_cuenta', 'ambiguo'].includes(atencion.tipo)) {
        const { data: staffCheck } = await supabase.rpc('wa_identify_staff_admin_by_phone', {
            p_school_id: fila.school_id,
            p_wa_phone_number: fila.wa_phone_number,
        });
        esStaffAdmin = (staffCheck as any)?.estado === 'identificado';
    }

    // 2.6. ¿Planilla de asistencia de un entrenador o de la dueña? Va antes de la
    // decisión y no depende del asistente (ver `intentarPlanillaDeStaff`). Lo
    // marcado como personal/negocio/otro club/plataforma no entra.
    let lecturaPrevia: LecturaPrevia | undefined;
    if (!esMarcaNoFamilia(atencion.tipo)) {
        const planilla = await intentarPlanillaDeStaff(fila, wa, conversationId, log);
        if (planilla.atendida) return;
        lecturaPrevia = planilla.previo;
    }

    // Personal que NO administra (un profe, un admin de la plataforma; whatsapp-personal-escuela):
    // ni la rama de alta por foto de matrícula ni «¿de qué deportista?». Su comprobante, si lo
    // es, queda en la bandeja sin escribirle (como cualquier contacto que el bot no atiende).
    if (atencion.botEncendido && atencion.tipo === 'staff') {
        const rol = await rolDePersonal(fila.school_id, fila.wa_phone_number);
        if (rol === 'coach' || rol === 'plataforma') {
            await comprobanteDeContactoNoAtendido(fila, wa, conversationId, log, `staff_${rol}`, false);
            return;
        }
    }

    const decision = decidirAdjunto({ botEncendido: atencion.botEncendido, tipo: atencion.tipo, esStaffAdmin });
    log?.info?.({ queueId: fila.id, tipo: atencion.tipo, decision }, '[wa-queue] atención');

    if (decision === 'bot_apagado') {
        // (2026-11-27) Apagado sigue siendo apagado (sin OCR, sin responder, sin aplicar), pero el archivo SE GUARDA:
        // Meta borra el medio a los ~10–14 días y 15 comprobantes de Monster quedaron sin archivo ni bandeja. Si el
        // pie es el del botón de pago de la app («envío el comprobante de pago de … (ref. XXXXXXXX)»), es un
        // comprobante seguro: a la bandeja como ACCIÓN con el cobro de esa referencia como propuesta.
        await cerrarConBotApagado(fila, wa, conversationId, log, { tipo: atencion.tipo });
        return;
    }
    if (decision === 'silencio') {
        // (b) Número sin ficha que manda un comprobante a la escuela: se busca
        // al deportista por nombre o se le pregunta una vez.
        if (atencion.tipo === 'desconocido' && !tomada) {
            await comprobanteDeNumeroSinFicha(fila, wa, conversationId, responder, log);
            return;
        }
        // (Frente C) La escuela está en el chat de alguien que compra un servicio:
        // el comprobante igual crea el cobro del servicio (sin escribirle). Sin
        // venta, como siempre (abajo).
        if (atencion.tipo === 'desconocido' && tomada
            && await comprobanteDeNumeroSinFicha(fila, wa, conversationId, responder, log, { tomada: true })) {
            // «Recibido» siempre: con la escuela en el chat el bot no habló; si la fila quedó con un pago real
            // (cobro aplicado o bandeja), la persona se entera de que llegó. Una captura que no es comprobante no.
            const { data: cierre } = await supabase.from('whatsapp_inbound_queue')
                .select('status, result_type, error_message').eq('id', fila.id).maybeSingle();
            const c = cierre as any;
            if (c && c.status !== 'pending' && c.result_type && c.result_type !== 'none'
                && !/imagen_de_quien_espera_pago/.test(String(c.error_message ?? ''))) {
                await acusarReciboSilencioso(fila, wa, conversationId, log);
            }
            return;
        }
        // Número desconocido que ANUNCIA un pago («Mira mile mi pago de este
        // mes», 06-oct: Helen, Andrés Vargas, Mauricio…): no se le responde,
        // pero el archivo se guarda (`storage_path`) para que la escuela lo vea
        // en la Bandeja — antes se perdía con la URL de Meta. Solo por el texto
        // (sin OCR) y nunca a contactos marcados como personales.
        // Un comprobante NUNCA se ignora por el tipo de contacto (2026-10-24): ver
        // `comprobanteDeContactoNoAtendido`.
        const anunciaPago = atencion.tipo === 'desconocido'
            && textosHablanDePago(await textosDelContacto(fila, conversationId));
        await comprobanteDeContactoNoAtendido(fila, wa, conversationId, log, atencion.tipo, anunciaPago);
        return;
    }
    armarAcuseDiferido();
    if (decision === 'staff_admin') {
        // §4.1/§4.2 de alta-atleta-por-foto-hoja-matricula.md.
        await procesarComoStaffAdmin(fila, wa, conv, responder, log, lecturaPrevia);
        return;
    }
    // Tope de comprobantes por número y por escuela ANTES de cualquier OCR (wa-limite-comprobantes.service).
    if (await frenarSiExcedeLimite(fila.id, { guardarArchivo: () => bajarYGuardarArchivo(fila, wa, log, responder), responder,
        cerrar: (extra) => cerrar(fila.id, 'ignored', extra) }, log)) return;
    if (decision === 'escalar_sin_cuenta') {
        // (a) Con ficha por teléfono: se aplica por la ficha, sin pedir cuenta.
        const fichas = await fichasPorTelefono(fila.school_id, fila.wa_phone_number);
        if (fichas.childIds.length || fichas.unregisteredIds.length) {
            await comprobanteDeFamiliaSinCuenta(fila, wa, conversationId, responder, fichas, log);
            return;
        }
        // El mensaje (con el enlace de registro) se arma solo si de verdad es un
        // comprobante: a una consulta no se le ofrece registrarse.
        //
        // «No tienes cuenta» UNA vez cada 24 h por conversación: si el bot (o
        // la cola) ya lo dijo, el comprobante se acusa corto, sin el párrafo
        // (…8804c0, 07-oct: tres veces el mismo aviso en 14 min).
        await escalarALaEscuela(fila, wa, conversationId, responder,
            async () => (await yaSeDijoSinCuenta(conversationId)) ? M.escaladoSinAcudiente : mensajeSinCuenta(fila),
            'familia_sin_cuenta', 'familia_sin_cuenta', log);
        await anotarAtletaDeLaFicha(fila);
        return;
    }
    if (decision === 'escalar_ambiguo') {
        await escalarALaEscuela(fila, wa, conversationId, responder, M.numeroAmbiguo,
            'numero_ambiguo', 'numero_ambiguo', log);
        return;
    }

    // decision === 'comprobante'. ¿De qué acudiente? Primero el TELÉFONO, que es
    // lo que usó `debeAtender` para decir «familia» (y la RPC ya dejó la
    // conversación vinculada); si no, el OTP. Se pregunta de nuevo en vez de
    // fiarse de `conv`, que se leyó ANTES de que la RPC la vinculara.
    //
    // Antes esto solo miraba `conv.identified`, que lo estampa el bot: en
    // Dynasty, del 2 al 3 de octubre de 2026, 18 de 29 comprobantes se cerraron
    // «contacto sin identificar»; contra `wa_identify_by_phone` 7 eran
    // familias identificables que perdieron su comprobante por pedirles correo.
    const { data: identificacion } = await supabase.rpc('wa_identify_by_phone', {
        p_integration_id: fila.integration_id,
        p_contact_wa_id: fila.wa_phone_number,
    });
    // (H2, migración 20261127130507) La RPC nueva trae `identidades` (perfiles, hijos, fichas y sus `llaves`): se
    // guardan para sumar los cobros de TODAS. Sin la migración el campo no viene y se arma por teléfono como antes.
    if ((identificacion as any)?.identidades) identidadesRpcDeFilas.set(fila.id, (identificacion as any).identidades as IdentidadesRpc);
    let parentId: string | null =
        ((identificacion as any)?.estado === 'identificado' && (identificacion as any)?.parent_id)
            ? (identificacion as any).parent_id as string
            : null;
    // `conv` se leyó antes de la RPC: con una revinculación pendiente (número que ahora es de OTRO acudiente) el vínculo viejo no vale.
    if (!parentId && !revinculacionPendiente(identificacion) && conv?.identified && conv.parent_id) parentId = conv.parent_id as string;
    parentIdConocido = parentId;

    if (!parentId) {
        // 'familia' sin acudiente resoluble: no debería pasar. NO se pide el
        // correo (ver `M`); lo resuelve la escuela.
        await escalarALaEscuela(fila, wa, conversationId, responder, M.escaladoSinAcudiente,
            'familia_sin_acudiente', 'familia sin parent_id resoluble', log);
        return;
    }

    // 3. Bajar y GUARDAR antes de leer.
    const bajada = await bajarYGuardarArchivo(fila, wa, log, responder);
    if (!bajada.ok) return;
    const { base64, mime, storagePath } = bajada;

    // 4. Leer. Si el OCR no responde, NO hay veredicto: se reintenta.
    let ocr;
    try {
        ocr = await extractReceipt(base64, mime);
        anotarLectura(fila, ocr, base64);
    } catch (err: any) {
        await reintentar(fila, `OCR no disponible: ${err?.message ?? err}`, log);
        return;
    }

    // 4.5. ¿Acompaña un reclamo o una pregunta sobre un cobro, y la lectura no
    //      muestra un pago? (captura del correo de estado de cuenta + «¿por qué
    //      me cobran?», 2026-10-06). Va a una persona como consulta. Un
    //      comprobante real con un reclamo al lado SÍ se aplica: lo que la
    //      escuela revisa es el pago, y un falso positivo del texto no puede
    //      dejar sin aplicar un comprobante bueno.
    if (!pareceComprobanteDePago(ocr) && esConsultaSobreCobro(await textosCercanos(fila))) {
        await derivarConsulta(fila, wa, conversationId, responder, 'familia', log);
        return;
    }

    // 5. ¿Es siquiera un comprobante? Este es el caso del papá que sube el QR de
    //    pago en vez de la transferencia — el error más probable del flujo.
    //    Solo con contexto de pago (pie/texto de ±10 min, o la lectura muestra
    //    una pantalla bancaria/QR/llave): a una foto del entrenamiento no se le
    //    contesta (2026-10-09).
    if (ocr.isReceipt === false) {
        if (!(await hayContextoDePago(fila, conversationId, ocr))) {
            await cerrarNoEsComprobanteSinContexto(fila, log);
            return;
        }
        await responder(M.noEsComprobante, 'no_es_comprobante');
        await cerrar(fila.id, 'ignored', { result_type: 'none', error_message: 'no es un comprobante' });
        return;
    }

    // (C23) Contacto marcado personal/negocio que «también es familia»: nunca se aplica en silencio.
    await continuarComoComprobante(fila, parentId, responder, base64, mime, storagePath, ocr, log,
        atencion.tambienFamilia === true
            ? { aLaBandeja: 'contacto marcado (personal/negocio) que también es familia: puede ser un pago de otra persona' }
            : {});

    // La pregunta del consentimiento ya NO sale como mensaje aparte después
    // del resultado (…b62e3f, 06-oct: resultado y 2 s después la pregunta): va
    // al pie del resultado, con sus botones (`enviar`).
}

// ─── Preguntas que nadie va a contestar ──────────────────────────────────────
//
// Una fila `waiting_user` espera que la familia diga a qué cobro va. Si la
// pregunta nunca le llegó —quedó en un BORRADOR del modo asistido que nadie
// aprobó, o la conversación estaba tomada y el worker no le escribió—, o si la
// familia no contestó, la fila esperaba para siempre con el comprobante sin
// aplicar. Caso real: …9366, 06-oct 09:31, 13 h y contando; la familia SÍ
// contestó («De sep y oct») pero la repregunta quedó en borrador.
//
// A las HORAS_VIDA_PREGUNTA horas pasa al buzón de la escuela (ignored +
// escalated, que es lo que lista «Comprobantes sin resolver») con el motivo.
// No se le escribe a la familia: la ventana de 24 h ya cerró.

export const HORAS_VIDA_PREGUNTA = 24;

export type PorQueVencio = 'pregunta_en_borrador' | 'pregunta_no_enviada' | 'sin_respuesta' | 'pregunta_en_fila';

/** Pura: el motivo que ve la escuela. */
export function motivoPreguntaVencida(e: { enviada: boolean; enBorrador: boolean; enFila?: boolean }): { codigo: PorQueVencio; texto: string } {
    if (e.enFila) {
        return { codigo: 'pregunta_en_fila', texto: `pregunta_vencida: la pregunta quedó en fila detrás de otra y no salió en ${HORAS_VIDA_PREGUNTA} h; aplicarlo a mano` };
    }
    if (e.enBorrador) {
        return { codigo: 'pregunta_en_borrador', texto: `pregunta_vencida: la pregunta de a qué cobro va quedó en un borrador sin enviar (${HORAS_VIDA_PREGUNTA} h); aplicarlo a mano` };
    }
    if (!e.enviada) {
        return { codigo: 'pregunta_no_enviada', texto: `pregunta_vencida: la pregunta de a qué cobro va nunca salió (conversación tomada); aplicarlo a mano` };
    }
    return { codigo: 'sin_respuesta', texto: `pregunta_vencida: la familia no dijo a qué cobro va en ${HORAS_VIDA_PREGUNTA} h; aplicarlo a mano` };
}

/**
 * La pregunta de los datos de quien asiste venció: el motivo con el monto, quién pagó, lo que se sabe de quien
 * asiste y la propuesta (la Bandeja lo muestra como acción). El comienzo del texto es el de siempre. Pura.
 */
export function motivoVentaSinNombre(f: { servicio?: string | null; monto?: unknown; pago?: string | null; registro?: unknown }): string {
    const monto = Number(f.monto);
    const base = `venta_falta_nombre: no dijo el nombre de quien asiste a ${f.servicio ?? 'el servicio'} en ${HORAS_VIDA_PREGUNTA} h; `
        + 'crear el cobro del servicio a mano con este comprobante';
    const registro = f.registro ? registroGuardado(f.registro) : null;
    if (!(Number.isFinite(monto) && monto > 0) && !f.pago && !hayRegistro(registro)) return base;
    return motivoConPropuesta(base,
        `Propuesta → ${Number.isFinite(monto) && monto > 0 ? `${pesos(monto)} · ` : ''}pagó: ${f.pago ?? 'no se leyó'} · `
        + `asiste: ${resumenDeAsistente(registro, hoyBogota())}`);
}

/** Vence las preguntas viejas. Idempotente y seguro con los 3 BFF: el UPDATE exige `waiting_user`. */
export async function vencerPreguntasSinRespuesta(log?: Logger, ahora = Date.now()): Promise<number> {
    const corte = new Date(ahora - HORAS_VIDA_PREGUNTA * 3600_000).toISOString();
    const { data: filas, error } = await supabase.from('whatsapp_inbound_queue')
        .select('id, school_id, integration_id, wa_phone_number, storage_path, media_caption, pregunta_at, updated_at, error_message, '
            + 'ocr:pregunta_ocr->ocr, guardado:pregunta_ocr->>storagePath, en_fila:pregunta_ocr->en_fila, '
            + 'tipo:pregunta_ocr->>tipo, servicio:pregunta_ocr->venta->>itemNombre, '
            + 'monto:pregunta_ocr->ocr->>amount, pago:pregunta_ocr->ocr->>originName, registro:pregunta_ocr->venta->registro')
        .eq('status', 'waiting_user')
        .lt('updated_at', corte)
        .limit(50);
    if (error || !filas?.length) return 0;

    let vencidas = 0;
    for (const f of filas as any[]) {
        const desde = (f.pregunta_at ?? f.updated_at) as string;
        if (new Date(desde).getTime() > ahora - HORAS_VIDA_PREGUNTA * 3600_000) continue;

        let enviada = false;
        let enBorrador = false;
        try {
            const { data: conv } = await supabase.from('whatsapp_conversations')
                .select('id').eq('integration_id', f.integration_id).eq('contact_wa_id', f.wa_phone_number)
                .maybeSingle();
            const convId = (conv as any)?.id;
            if (convId) {
                const [{ data: salientes }, { data: borradores }] = await Promise.all([
                    supabase.from('whatsapp_messages').select('id')
                        .eq('conversation_id', convId).eq('direction', 'outbound')
                        .eq('payload->>queue_id', f.id).limit(1),
                    supabase.from('whatsapp_message_drafts').select('id, tool_context')
                        .eq('conversation_id', convId)
                        .in('status', ['pending', 'expired'])
                        .gte('created_at', desde)
                        .limit(20),
                ]);
                enviada = (salientes?.length ?? 0) > 0;
                enBorrador = ((borradores ?? []) as any[])
                    .some((b) => String(b?.tool_context?.step ?? '').startsWith('ask_cual_pago')
                        || String(b?.tool_context?.step ?? '').startsWith('confirmar_combinacion'));
            }
        } catch { /* sin detalle: vence igual con el motivo genérico */ }

        const motivo = f.tipo === 'asistente_servicio' && f.pregunta_at
            ? { codigo: 'sin_respuesta' as PorQueVencio, texto: motivoVentaSinNombre(f) }
            : motivoPreguntaVencida({ enviada, enBorrador, enFila: !f.pregunta_at && !!f.en_fila });
        const { data: cerradas } = await supabase.from('whatsapp_inbound_queue')
            .update({
                status: 'ignored',
                result_type: 'escalated',
                // Una fila ya pasada a «Por clasificar» conserva su `cerrado_escuela:`: si no, reaparecería en la bandeja.
                ...(esCerradaPorEscuela(f.error_message) ? {} : { error_message: motivo.texto }),
                processed_at: new Date(ahora).toISOString(),
                locked_until: null,
            })
            .eq('id', f.id)
            .eq('status', 'waiting_user')
            .select('id');
        if (cerradas?.length) {
            vencidas++;
            log?.info?.({ queueId: f.id, motivo: motivo.codigo }, '[wa-queue] pregunta vencida: al buzón de la escuela');
            // (I-1, Monster 2026-11) Dos comprobantes con monto vencieron «aplicarlo a mano» y nunca se aplicaron: si la fila
            // trae la lectura con monto, pasa a «Por clasificar» (Cobros) además de quedar en el buzón. Nunca rompe el cierre.
            if (f.school_id && f.ocr && !esCerradaPorEscuela(f.error_message)) {
                await pasarAPorClasificar(
                    {
                        id: f.id, school_id: f.school_id, integration_id: f.integration_id, wa_phone_number: f.wa_phone_number,
                        storage_path: f.storage_path ?? f.guardado ?? null, media_caption: f.media_caption ?? null,
                    } as unknown as FilaCola,
                    lecturaComoOcr(f.ocr) as Awaited<ReturnType<typeof extractReceipt>>,
                    motivo.texto,
                ).catch((e) => log?.warn?.({ queueId: f.id, err: e?.message }, '[wa-queue] pregunta vencida: no pasó a «Por clasificar»'));
            }
        }
    }
    return vencidas;
}

// ─── Entrada del job ─────────────────────────────────────────────────────────

export async function runWhatsAppQueue(log?: Logger): Promise<{ tomadas: number; errores: number }> {
    // Antes del claim y sin poder tumbarlo: una pregunta vieja no frena la cola.
    await vencerPreguntasSinRespuesta(log).catch((err) =>
        log?.warn?.({ err: err?.message ?? err }, '[wa-queue] no se pudieron vencer las preguntas'));

    const { data: filas, error } = await supabase.rpc('wa_queue_claim', {
        p_limit: LOTE, p_lease_minutes: LEASE_MIN, p_max_retries: MAX_REINTENTOS,
    });

    if (error) {
        log?.error?.({ err: error.message }, '[wa-queue] el claim falló');
        return { tomadas: 0, errores: 1 };
    }
    const lote = (filas ?? []) as FilaCola[];
    if (lote.length === 0) return { tomadas: 0, errores: 0 };

    // Ráfaga: varias fotos del MISMO contacto en el lote se procesan una por
    // una (cada comprobante se aplica a su cobro, como siempre), pero la
    // respuesta sale UNA vez al final: «Recibí tus 2 comprobantes: …».
    const grupos = new Map<string, FilaCola[]>();
    for (const fila of lote) {
        const k = `${fila.integration_id}|${fila.wa_phone_number}`;
        grupos.set(k, [...(grupos.get(k) ?? []), fila]);
    }

    let errores = 0;
    for (const filas of grupos.values()) {
        const rafaga: Rafaga | undefined = filas.length > 1 ? { respuestas: [] } : undefined;
        for (const fila of filas) {
            try {
                await procesarFila(fila, log, rafaga);
            } catch (err: any) {
                errores++;
                // Una excepción inesperada no puede dejar la fila colgada en
                // 'processing': se devuelve a la rueda con su motivo.
                await reintentar(fila, `excepción: ${err?.message ?? err}`, log).catch(() => {});
                log?.error?.({ err: err?.message ?? err, queueId: fila.id }, '[wa-queue] fila explotó');
            }
        }
        if (rafaga?.respuestas.length && rafaga.enviar) {
            // (Plan B4) Si el asistente asignó algún motivo, el resumen lleva las
            // líneas y [Sí, está bien][Cambiar un motivo]; si no, como siempre.
            const conMotivos = rafaga.respuestas.length > 1 && rafaga.respuestas.some((r) => r.linea);
            const resumen = conMotivos ? resumirRafagaConMotivos(rafaga.respuestas) : null;
            const { texto, paso } = resumen ?? resumirRafaga(rafaga.respuestas);
            const pasos = rafaga.respuestas.map((r) => r.paso);
            const ids = rafaga.respuestas.map((r) => r.queueId);
            // La marca de la venta (si alguna respuesta la trae) viaja en el mensaje único.
            const marca = rafaga.respuestas.map((r) => r.payload?.[MARCA_VENTA]).find(Boolean);
            try {
                await rafaga.enviar(texto,
                    {
                        step: paso, queue_id: ids[0], ...(ids.length > 1 ? { queue_ids: ids, pasos } : {}),
                        ...(resumen ? { lineas: resumen.lineas } : {}),
                        ...(marca ? { [MARCA_VENTA]: marca } : {}),
                    },
                    // Con los botones del resumen no va el consentimiento al pie (le quitaría los botones).
                    !resumen && pasos.includes('resultado_comprobante'),
                    resumen?.botones);
            } catch (err: any) {
                errores++;
                log?.error?.({ err: err?.message ?? err, queueIds: ids }, '[wa-queue] no salió la respuesta de la ráfaga');
            }
        }
    }
    return { tomadas: lote.length, errores };
}
