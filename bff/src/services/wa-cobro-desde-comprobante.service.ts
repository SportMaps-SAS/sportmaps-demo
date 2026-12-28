/**
 * wa-cobro-desde-comprobante — crear el cobro que falta a partir del comprobante.
 *
 * Por qué existe (Monster 2026-10-30, plan B4 §3): la clase de prueba, la
 * matrícula, los uniformes o la clínica se pagan ANTES de que exista el cobro.
 * El comprobante llegaba, no había a qué aplicarlo y terminaba en la bandeja de
 * la escuela; para un prospecto (sin ficha) ni siquiera había dónde dejarlo.
 * Ahora, si el motivo tiene precio en la escuela, el asistente crea el cobro con
 * la RPC `wa_crear_cobro_desde_comprobante` y lo deja EN REVISIÓN con el
 * comprobante, como cualquier otro.
 *
 * Reglas:
 *   · El precio lo decide la BASE (la RPC lo toma de la fuente: trial_price,
 *     registration_fee del plan, artículo o servicio), nunca el BFF. Acá solo se
 *     PROPONE el motivo por el monto.
 *   · Todo detrás de `school_settings.wa_cobro_desde_comprobante` (nace false):
 *     apagado, la cola hace exactamente lo de hoy.
 *   · Nada lanza. Columna, tabla o RPC sin aplicar → como apagado.
 */
import { supabase } from '../config/supabase';
import { MOTIVO, type Motivo } from './motivos-de-cobro';
import { esMigracionPendiente } from './ventas-servicios.service';
import { sinServiciosSoloDeLaEscuela } from './servicio-solo-escuela';
import { categoriaDelCobro } from './tipo-de-cobro';
import { buildVerdictContext } from './receipt-context.service';
import { normalizeDestination, classifyDestinationMatch } from './receipt-verdict';
import { montoCubreElCobro, type PagoPendiente } from './whatsapp-receipt-matching.service';
import type { ConceptoEsperado } from './wa-concepto-esperado.service';
import type { OpcionGuiada } from './whatsapp-comprobante-guiado.service';
import { esAfiliado } from './wa-afiliado.service';
import { normalizarFrase } from './whatsapp-reglas-turno';
import type { DatosDeRegistro } from './whatsapp-datos-de-registro';
import { camposDeRegistro, hayRegistro, mismaPersona } from './wa-registro-de-venta.service';
import { codigoDelLibro } from './libro-comprobantes-errores';

// ─── Tipos ───────────────────────────────────────────────────────────────────

/** De dónde sale el precio (= CHECK `wa_cobros_desde_comprobante.fuente`). */
export type FuenteDePrecio = 'trial_price' | 'registration_fee' | 'merchandise_item' | 'tournament_item';

export interface PrecioDeMotivo {
    motivo: Motivo;
    monto: number;
    fuente: FuenteDePrecio;
    /** offering_plans.id / school_merchandise_items.id / school_tournament_items.id; null para trial_price. */
    fuenteId: string | null;
    /** Cómo se nombra para la familia y en el concepto: «Inscripción», «Uniforme completo», «Clínica de armadores». */
    etiqueta: string;
    /** Clave de la opción del servicio (p. ej. las semanas del vacacional). */
    opcion?: string | null;
    /** El monto es el abono mínimo para separar el cupo, no el precio completo. */
    esAbono?: boolean;
}

/** Exactamente uno: el cobro va a un deportista con ficha, a un adulto con cuenta (`userId`) o a un prospecto. */
export interface DuenoDelCobro {
    /** (2026-11-11) Atleta adulto con cuenta: su cobro lleva `payments.user_id` (el de la escuela, categoría «otro»). */
    userId?: string | null;
    childId?: string | null;
    unregisteredId?: string | null;
    leadId?: string | null;
}

/** Valor de la opción guardada en la pregunta de concepto cuando el interruptor está prendido. */
export interface ValorMotivoElegido {
    motivo: Motivo;
    fuente: FuenteDePrecio;
    fuenteId: string | null;
    monto: number;
    etiqueta: string;
    opcion?: string | null;
    esAbono?: boolean;
}

/** Tolerancia de monto en todo el módulo: ±$1 (igual que la RPC). */
const TOLERANCIA = 1;
const igual = (a: number, b: number) => Math.abs(a - b) <= TOLERANCIA;
/** ¿Dos montos son el mismo (±$1)? */
export const montosIguales = igual;

const num = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

const clave = (p: PrecioDeMotivo) =>
    `${p.motivo}|${p.fuente}|${p.fuenteId ?? ''}|${p.opcion ?? ''}|${p.esAbono ? 'a' : ''}|${p.monto}`;
const sinRepetir = (ps: PrecioDeMotivo[]) => {
    const vistos = new Set<string>();
    return ps.filter((p) => (vistos.has(clave(p)) ? false : (vistos.add(clave(p)), true)));
};

// ─── Interruptor ─────────────────────────────────────────────────────────────

/**
 * ¿La escuela crea cobros desde el comprobante? Lee SOLO
 * `school_settings.wa_cobro_desde_comprobante` (no toca
 * whatsapp-ajustes-escuela, que editan B2/B3/B6). Sin columna → false.
 */
export async function cobroDesdeComprobanteActivo(schoolId: string): Promise<boolean> {
    try {
        if (!schoolId) return false;
        const { data, error } = await supabase.from('school_settings')
            .select('wa_cobro_desde_comprobante').eq('school_id', schoolId).maybeSingle();
        if (error) return false;
        return (data as any)?.wa_cobro_desde_comprobante === true;
    } catch {
        return false;
    }
}

// ─── Decisiones puras ────────────────────────────────────────────────────────

export type MotivoPorMonto =
    /** Un solo precio de la escuela es ese monto. */
    | { tipo: 'uno'; precio: PrecioDeMotivo }
    /** El monto es la suma de 2–3 precios, de UNA sola forma (matrícula + uniformes). */
    | { tipo: 'varios'; precios: PrecioDeMotivo[] }
    /** Varios precios (o varias sumas) dan ese monto: se pregunta. */
    | { tipo: 'ambiguo'; precios: PrecioDeMotivo[] }
    /** El monto es una cuota de la familia: sigue el camino de hoy (la mensualidad). */
    | { tipo: 'es_cuota' }
    /**
     * El monto es N × un mismo artículo (N de 2 a 4), solo o con la matrícula. NO se crea solo:
     * la base no admite dos cobros del mismo artículo con un comprobante (UNIQUE
     * `(queue_id, fuente, fuente_id)`). Va a la escuela con la propuesta escrita.
     */
    | { tipo: 'con_cantidad'; base: PrecioDeMotivo | null; articulo: PrecioDeMotivo; cantidad: number }
    | { tipo: 'ninguno' };

/** El caso `con_cantidad` de `motivoPorMonto`. */
export type MotivoConCantidad = Extract<MotivoPorMonto, { tipo: 'con_cantidad' }>;

/** Cuántas veces se busca un mismo artículo en un comprobante. */
const CANTIDAD_MIN = 2;
const CANTIDAD_MAX = 4;

const enPesos = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`;

/**
 * La propuesta para la nota que ve la escuela: «matrícula ($310.000) + 2 × Camiseta de
 * entrenamiento ($30.000 c/u)». Pura.
 */
export function textoDeCantidad(m: Pick<MotivoConCantidad, 'base' | 'articulo' | 'cantidad'>): string {
    const articulo = `${m.cantidad} × ${m.articulo.etiqueta} (${enPesos(m.articulo.monto)} c/u)`;
    if (!m.base) return articulo;
    const base = m.base.motivo === 'inscripcion' ? 'matrícula' : m.base.etiqueta;
    return `${base} (${enPesos(m.base.monto)}) + ${articulo}`;
}

/**
 * ¿El monto es N × un mismo artículo (2 a 4), solo o sumado a la matrícula? Solo si hay UNA
 * forma de explicarlo (dos artículos del mismo precio no dicen cuál es). Pura.
 */
function cantidadDeArticulo(monto: number, lista: PrecioDeMotivo[]): MotivoConCantidad | null {
    const articulos = lista.filter((p) => p.motivo === 'articulos' && !p.esAbono);
    const bases: (PrecioDeMotivo | null)[] = [null, ...lista.filter((p) => p.motivo === 'inscripcion' && !p.esAbono)];
    const formas: MotivoConCantidad[] = [];
    for (const base of bases) {
        for (const articulo of articulos) {
            for (let cantidad = CANTIDAD_MIN; cantidad <= CANTIDAD_MAX; cantidad++) {
                if (igual((base?.monto ?? 0) + cantidad * articulo.monto, monto)) {
                    formas.push({ tipo: 'con_cantidad', base, articulo, cantidad });
                }
            }
        }
    }
    return formas.length === 1 ? formas[0] : null;
}

/** Misma fuente e id = opciones del mismo ítem (p. ej. las semanas del vacacional). Pura. */
const mismoServicio = (a: PrecioDeMotivo, b: PrecioDeMotivo) =>
    !!a.fuenteId && a.fuente === b.fuente && a.fuenteId === b.fuenteId;

/** Motivos que son un servicio: se venden por su ficha y su contexto, no por el monto. */
const MOTIVOS_DE_SERVICIO: readonly Motivo[] = ['torneo', 'viaje', 'clase_extra', 'vacacional', 'otro'];

/**
 * ¿Se puede CREAR el cobro solo por lo que dice el monto? Un servicio (vacacional,
 * clínica, torneo…) nunca: lo compra quien lo pidió (venta activa o esperado vivo), y
 * adivinarlo por el monto deja a la familia con un cobro que no pidió y a la escuela con
 * un comprobante mal aplicado. Matrícula, uniformes y clase de prueba sí. Pura.
 */
export function sePuedeCrearSoloPorMonto(precios: Pick<PrecioDeMotivo, 'motivo'>[]): boolean {
    return precios.length > 0 && !precios.some((p) => MOTIVOS_DE_SERVICIO.includes(p.motivo));
}

/** Tope de precios para buscar sumas (con más, casi cualquier monto suma de varias formas). */
const MAX_PRECIOS_SUMA = 12;

/**
 * ¿Qué motivo dice el monto? Pura. Nunca propone si el monto es una cuota de la
 * familia (eso sigue por el camino de la mensualidad) y nunca suma abonos.
 */
export function motivoPorMonto(
    monto: number | null,
    precios: PrecioDeMotivo[],
    o: { cuotas?: (number | null | undefined)[] } = {},
): MotivoPorMonto {
    if (monto === null || !(monto > 0)) return { tipo: 'ninguno' };
    if ((o.cuotas ?? []).some((c) => typeof c === 'number' && c > 0 && igual(c, monto))) return { tipo: 'es_cuota' };
    const lista = sinRepetir(precios.filter((p) => p.monto > 0));
    const iguales = lista.filter((p) => igual(p.monto, monto));
    if (iguales.length === 1) return { tipo: 'uno', precio: iguales[0] };
    if (iguales.length > 1) return { tipo: 'ambiguo', precios: iguales };

    const completos = lista.filter((p) => !p.esAbono).slice(0, MAX_PRECIOS_SUMA);
    const sumas: PrecioDeMotivo[][] = [];
    const n = completos.length;
    for (let i = 0; i < n && sumas.length < 2; i++) {
        for (let j = i + 1; j < n && sumas.length < 2; j++) {
            // Dos opciones del MISMO servicio (1, 2, 3 o 4 semanas del vacacional) son alternativas:
            // no se compran juntas, así que su suma no explica un comprobante (Monster 2026-11-13:
            // 3 semanas + 4 semanas = $370.000 se tomó por cierta y era matrícula + camisetas).
            if (mismoServicio(completos[i], completos[j])) continue;
            const ij = completos[i].monto + completos[j].monto;
            if (igual(ij, monto)) sumas.push([completos[i], completos[j]]);
            for (let k = j + 1; k < n && sumas.length < 2; k++) {
                if (mismoServicio(completos[i], completos[k]) || mismoServicio(completos[j], completos[k])) continue;
                if (igual(ij + completos[k].monto, monto)) sumas.push([completos[i], completos[j], completos[k]]);
            }
        }
    }
    if (sumas.length === 1) return { tipo: 'varios', precios: sumas[0] };
    if (sumas.length > 1) return { tipo: 'ambiguo', precios: sinRepetir(sumas.flat()) };
    // Solo lo que hasta acá no se explicaba: lo que ya se resolvía (uno, varios, ambiguo) no cambia.
    return cantidadDeArticulo(monto, lista) ?? { tipo: 'ninguno' };
}

/** Dónde cayó la plata, con la precisión que pide «agendar al recibir». */
export type DestinoExacto = 'exacta' | 'enmascarada' | 'restringida' | 'fuera' | 'ajena' | null;

export type DecisionEsperado =
    /** Ya hay un cobro pendiente de ese motivo por ese monto: se le aplica. */
    | { tipo: 'aplicar_existente'; pago: PagoPendiente }
    /** No hay cobro y todo coincide: se crea (RPC) y se le aplica. */
    | { tipo: 'crear' }
    /** No coincide (monto o destino): no se crea nada; a una persona con la propuesta. */
    | { tipo: 'a_la_escuela'; razon: 'monto' | 'destino' | 'cobro_distinto' }
    /** Familia: el esperado no calza, puede ser la mensualidad. Camino de hoy. */
    | { tipo: 'seguir' };

/**
 * Qué hacer con un comprobante cuando hay un motivo esperado. Pura.
 *  · Prospecto (lead): el monto tiene que ser el esperado (±$1) y el destino una
 *    cuenta general de la escuela con coincidencia EXACTA (nunca sin destino,
 *    sin cuentas ni enmascarado); si no, a la escuela. Con un cobro pendiente
 *    del motivo por ese monto, a ese; si no, se crea.
 *  · Familia (deportista): si calza, aplicar o crear; si no, seguir (puede ser
 *    la mensualidad).
 */
export function decidirConEsperado(
    esperado: Pick<ConceptoEsperado, 'motivo' | 'monto' | 'leadId' | 'childId'>,
    monto: number | null,
    destino: DestinoExacto,
    pendientes: PagoPendiente[],
): DecisionEsperado {
    const delMotivo = pendientes.filter((p) =>
        categoriaDelCobro({ payment_category: p.categoria ?? null, concept: p.concept }) === esperado.motivo);
    const existente = monto === null ? undefined : delMotivo.find((p) => montoCubreElCobro(p, monto));
    const montoOk = monto !== null && esperado.monto !== null && igual(esperado.monto, monto);

    if (esperado.leadId) {
        if (monto === null) return { tipo: 'a_la_escuela', razon: 'monto' };
        if (destino !== 'exacta') return { tipo: 'a_la_escuela', razon: 'destino' };
        if (existente) return { tipo: 'aplicar_existente', pago: existente };
        if (delMotivo.length) return { tipo: 'a_la_escuela', razon: 'cobro_distinto' };
        return montoOk ? { tipo: 'crear' } : { tipo: 'a_la_escuela', razon: 'monto' };
    }
    if (existente) return { tipo: 'aplicar_existente', pago: existente };
    // (Monster 2026-11: una mensualidad de $145.000 se leyó como abono de la clínica y se creó un cobro falso;
    // torneo + mensualidad = $250.000 creó una clínica de $250.000.) Si el monto es lo que la familia ya debe en OTRO
    // cobro abierto (uno solo, o la suma de 2–3), no se crea nada: es de ese cobro. Sigue el camino de familia.
    if (monto !== null && montoEsDeCobrosAbiertos(monto, pendientes.filter((p) => !delMotivo.includes(p)))) return { tipo: 'seguir' };
    if (montoOk && delMotivo.length === 0) return { tipo: 'crear' };
    return { tipo: 'seguir' };
}

/**
 * ¿`monto` es lo que se debe en UN cobro abierto (con pronto pago si lo tiene), o la suma de 2–3 de ellos? Es la
 * barrera contra tomar el pago de lo de siempre (mensualidad, torneo) por un servicio. Pura.
 */
export function montoEsDeCobrosAbiertos(
    monto: number | null, cobros: Pick<PagoPendiente, 'amount' | 'descuento'>[],
): boolean {
    if (monto === null || !(monto > 0) || !cobros.length) return false;
    if (cobros.some((c) => montoCubreElCobro(c, monto))) return true;
    const montos = cobros.map((c) => Number(c.amount)).filter((m) => m > 0).slice(0, 8);
    const buscar = (i: number, resto: number, n: number): boolean => {
        if (Math.abs(resto) <= TOLERANCIA && n >= 2) return true;
        if (resto < -TOLERANCIA || i >= montos.length || n >= 3) return false;
        return buscar(i + 1, resto - montos[i], n + 1) || buscar(i + 1, resto, n);
    };
    return buscar(0, monto, 0);
}

/**
 * Botones de la pregunta «¿de qué es?» con el interruptor prendido: los 2
 * motivos con precio más cercanos al monto + «Otro». Pura. [] si no hay precios
 * (quien llama usa [Mensualidad][Inscripción][Otro] de siempre).
 */
export function opcionesDeMotivo(precios: PrecioDeMotivo[], monto: number | null = null): OpcionGuiada[] {
    const porMotivo = new Map<Motivo, PrecioDeMotivo>();
    const ordenados = sinRepetir(precios.filter((p) => p.monto > 0 && !p.esAbono))
        .sort((a, b) => (monto === null ? 0 : Math.abs(a.monto - monto) - Math.abs(b.monto - monto)));
    for (const p of ordenados) if (!porMotivo.has(p.motivo)) porMotivo.set(p.motivo, p);
    const elegidos = [...porMotivo.values()].slice(0, 2);
    if (!elegidos.length) return [];
    return [
        ...elegidos.map((p, i): OpcionGuiada => ({ n: i + 1, etiqueta: p.etiqueta, valor: valorDePrecio(p) })),
        { n: elegidos.length + 1, etiqueta: 'Otro', valor: 'otro' },
    ];
}

export function valorDePrecio(p: PrecioDeMotivo): ValorMotivoElegido {
    return {
        motivo: p.motivo, fuente: p.fuente, fuenteId: p.fuenteId, monto: p.monto, etiqueta: p.etiqueta,
        ...(p.opcion ? { opcion: p.opcion } : {}), ...(p.esAbono ? { esAbono: true } : {}),
    };
}

/** ¿El valor guardado en una opción es un motivo con precio? Pura. */
export function esValorMotivoElegido(v: unknown): v is ValorMotivoElegido {
    const o = v as ValorMotivoElegido | null;
    return !!o && typeof o === 'object' && typeof o.motivo === 'string' && typeof o.fuente === 'string'
        && typeof o.monto === 'number' && o.monto > 0;
}

/** El concepto del cobro creado: «Clase de prueba — Mariana Ruiz». Pura. */
export function conceptoDelCobroCreado(p: Pick<PrecioDeMotivo, 'etiqueta' | 'motivo'>, nombre: string | null | undefined): string {
    const que = (p.etiqueta || MOTIVO[p.motivo].etiqueta).trim();
    const quien = String(nombre ?? '').trim();
    return (quien ? `${que} — ${quien}` : que).slice(0, 200);
}

// ─── Destino ─────────────────────────────────────────────────────────────────

/** Pura: el destino ya normalizado contra las cuentas de la escuela. */
export function clasificarDestino(
    destinoNorm: string | null,
    c: { generales: string[]; restringidas: string[]; fuera: string[] },
): DestinoExacto {
    if (!destinoNorm) return null;
    if (!c.generales.length && !c.restringidas.length && !c.fuera.length) return null;
    const g = classifyDestinationMatch(destinoNorm, c.generales);
    if (g === 'exact') return 'exacta';
    if (g === 'masked') return 'enmascarada';
    if (classifyDestinationMatch(destinoNorm, c.restringidas) !== 'none') return 'restringida';
    if (classifyDestinationMatch(destinoNorm, c.fuera) !== 'none') return 'fuera';
    return 'ajena';
}

/** ¿A qué cuenta fue el dinero, con coincidencia exacta o no? Nunca lanza (ante el error, null). */
export async function destinoExactoDelComprobante(
    schoolId: string, ocr: { destination?: string | null } | null | undefined,
): Promise<DestinoExacto> {
    try {
        const destino = normalizeDestination(ocr?.destination ?? null);
        if (!destino) return null;
        const ctx = await buildVerdictContext(schoolId, { referenceNorm: null, imageSha256: null });
        return clasificarDestino(destino, {
            generales: ctx.registeredAccounts ?? [],
            restringidas: (ctx.restrictedAccounts ?? []).map((r) => r.value),
            fuera: ctx.cuentasFueraDeSportmaps ?? [],
        });
    } catch {
        return null;
    }
}

// ─── Precios de la escuela ───────────────────────────────────────────────────

/** Hoy en Bogotá, 'YYYY-MM-DD'. */
export const hoyBogota = (ahora = Date.now()) => new Date(ahora - 5 * 3600_000).toISOString().slice(0, 10);

/**
 * Inscripción: con deportista, la de su plan; si no (o el plan no la cobra), el
 * ÚNICO valor distinto entre los planes activos de la escuela. Nunca lanza.
 */
async function preciosDeInscripcion(schoolId: string, dueno: DuenoDelCobro): Promise<PrecioDeMotivo[]> {
    try {
        const { data: planes } = await supabase.from('offering_plans')
            .select('id, registration_fee').eq('school_id', schoolId).eq('is_active', true).limit(100);
        const conValor = ((planes ?? []) as any[]).filter((p) => (num(p.registration_fee) ?? 0) > 0);
        if (!conValor.length) return [];
        const etiqueta = MOTIVO.inscripcion.etiqueta;
        const deportista = dueno.childId ?? dueno.unregisteredId ?? null;
        if (deportista) {
            const { data: insc } = await supabase.from('enrollments')
                .select('offering_plan_id')
                .eq('school_id', schoolId).eq('status', 'active')
                .eq(dueno.childId ? 'child_id' : 'unregistered_athlete_id', deportista)
                .limit(5);
            const planesDelDeportista = new Set(((insc ?? []) as any[]).map((e) => e.offering_plan_id).filter(Boolean));
            const suyos = conValor.filter((p) => planesDelDeportista.has(p.id));
            if (suyos.length) {
                return sinRepetir(suyos.map((p) => ({
                    motivo: 'inscripcion' as const, monto: Number(p.registration_fee), fuente: 'registration_fee' as const,
                    fuenteId: p.id as string, etiqueta,
                })));
            }
        }
        const valores = [...new Set(conValor.map((p) => Number(p.registration_fee)))];
        if (valores.length !== 1) return [];
        const plan = conValor.find((p) => Number(p.registration_fee) === valores[0]);
        return [{ motivo: 'inscripcion', monto: valores[0], fuente: 'registration_fee', fuenteId: plan.id, etiqueta }];
    } catch {
        return [];
    }
}

/** Artículos activos (uniformes, kits): su precio y cada precio por talla. Nunca lanza. */
async function preciosDeArticulos(schoolId: string): Promise<PrecioDeMotivo[]> {
    try {
        const { data } = await supabase.from('school_merchandise_items')
            .select('id, name, price, price_by_size').eq('school_id', schoolId).eq('active', true).limit(50);
        const out: PrecioDeMotivo[] = [];
        for (const a of (data ?? []) as any[]) {
            const base = { motivo: 'articulos' as const, fuente: 'merchandise_item' as const, fuenteId: a.id as string, etiqueta: String(a.name ?? MOTIVO.articulos.etiqueta) };
            const precio = num(a.price);
            if (precio && precio > 0) out.push({ ...base, monto: precio });
            if (a.price_by_size && typeof a.price_by_size === 'object') {
                for (const v of Object.values(a.price_by_size as Record<string, unknown>)) {
                    const n = num(v);
                    if (n && n > 0) out.push({ ...base, monto: n });
                }
            }
        }
        return sinRepetir(out);
    } catch {
        return [];
    }
}

/** Valor de la clase de prueba de la escuela (`school_trial_class_settings.trial_price`). Nunca lanza. */
async function precioDeClasePrueba(schoolId: string): Promise<PrecioDeMotivo[]> {
    try {
        const { data } = await supabase.from('school_trial_class_settings')
            .select('trial_price').eq('school_id', schoolId).maybeSingle();
        const precio = num((data as any)?.trial_price);
        return precio && precio > 0
            ? [{ motivo: 'clase_prueba', monto: precio, fuente: 'trial_price', fuenteId: null, etiqueta: MOTIVO.clase_prueba.etiqueta }]
            : [];
    } catch {
        return [];
    }
}

/** Una opción de un servicio (p. ej. 1, 2, 3 o 4 semanas del vacacional), con su precio de afiliado. */
export interface OpcionDeServicio {
    clave: string;
    etiqueta: string;
    precio: number | null;
    precio_afiliado?: number | null;
    /** 'YYYY-MM-DD': último día en que se vende esta opción (opcional; sin él se deduce de las semanas y `ends_at`). */
    hasta?: string | null;
}

/** Una fila de `school_tournament_items` (servicio: torneo, viaje, clínica, vacacional…). */
export interface ItemDeServicio {
    id: string;
    name: string;
    kind: string;
    price: number | null;
    active?: boolean | null;
    event_id?: string | null;
    starts_at?: string | null;
    ends_at?: string | null;
    /** Migración M2 (plan maestro §2): pueden no existir todavía. */
    precio_afiliado?: number | null;
    /** `[{desde: 'YYYY-MM-DD', precio}]`: desde esa fecha (Bogotá) el precio de lista es otro. */
    precios_por_fecha?: unknown;
    /**
     * `[{desde, precio}]` (2026-11-11, Iván): lo mismo para el precio de AFILIADO (250.000 hasta el 15-nov,
     * 300.000 desde el 16). Migración nueva: puede no existir ni venir.
     */
    precios_afiliado_por_fecha?: unknown;
    /** 1–100: con este % del precio se separa el cupo (abono; el resto queda pendiente). Exige `allow_installments`. */
    abono_minimo_pct?: number | null;
    allow_installments?: boolean | null;
    /** 'YYYY-MM-DD': hasta cuándo se paga el saldo de un abono (puede no existir ni venir en la lectura). */
    saldo_hasta?: string | null;
    /** `[{clave, etiqueta, precio, precio_afiliado}]`. */
    opciones?: unknown;
}

/** Las opciones válidas del ítem (jsonb sin esquema garantizado). Pura. */
export function opcionesDelItem(item: Pick<ItemDeServicio, 'opciones'>): OpcionDeServicio[] {
    if (!Array.isArray(item.opciones)) return [];
    const out: OpcionDeServicio[] = [];
    for (const o of item.opciones as any[]) {
        if (!o || typeof o !== 'object' || typeof o.clave !== 'string' || !o.clave.trim()) continue;
        out.push({
            clave: o.clave,
            etiqueta: typeof o.etiqueta === 'string' && o.etiqueta.trim() ? o.etiqueta.trim() : o.clave,
            precio: num(o.precio),
            precio_afiliado: num(o.precio_afiliado),
            hasta: typeof o.hasta === 'string' && /^\d{4}-\d{2}-\d{2}/.test(o.hasta) ? o.hasta.slice(0, 10) : null,
        });
    }
    return out;
}

const NUMERO_EN_LETRAS: Record<string, number> = { una: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6 };

/** Las semanas que dice la opción («3 semanas», «dos semanas»), o null si no habla de semanas. Pura. */
export function semanasDeOpcion(op: Pick<OpcionDeServicio, 'clave' | 'etiqueta'>): number | null {
    const t = `${op.etiqueta} ${op.clave}`.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[_-]+/g, ' ');
    const m = t.match(/\b(\d{1,2}|una|un|dos|tres|cuatro|cinco|seis)\s+semanas?\b/);
    if (!m) return null;
    const n = /^\d/.test(m[1]) ? Number(m[1]) : NUMERO_EN_LETRAS[m[1]];
    return n > 0 ? n : null;
}

const sumarDias = (ymd: string, dias: number): string =>
    new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)) + dias)).toISOString().slice(0, 10);

/**
 * ¿Esta opción todavía se puede comprar HOY? (Auditoría F1-01/F1-02/F10-03.) Pura.
 *  · Con `hasta` ('YYYY-MM-DD'): hasta ese día.
 *  · Sin `hasta` y con semanas («3 semanas») y `ends_at` del servicio: caben si, empezando hoy (o en `starts_at`, lo
 *    que sea más tarde), la última semana aún empieza antes del fin: hoy + 7·(N−1) días ≤ ends_at. Conservadora:
 *    solo oculta lo que claramente ya no cabe.
 *  · Sin ninguna de las dos señales: vigente (no se inventa un cierre).
 */
export function opcionVigente(
    item: Pick<ItemDeServicio, 'starts_at' | 'ends_at'>, op: OpcionDeServicio, hoy: string,
): boolean {
    if (op.hasta) return op.hasta >= hoy;
    const n = semanasDeOpcion(op);
    const fin = typeof item.ends_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(item.ends_at) ? item.ends_at.slice(0, 10) : null;
    if (n === null || !fin) return true;
    const ini = typeof item.starts_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(item.starts_at) && item.starts_at.slice(0, 10) > hoy
        ? item.starts_at.slice(0, 10) : hoy;
    return sumarDias(ini, 7 * (n - 1)) <= fin;
}

/** Las opciones que hoy se pueden comprar (para cotizar y ofrecer). Los cobros ya hechos siguen usando `opcionesDelItem`. Pura. */
export function opcionesVigentes(
    item: Pick<ItemDeServicio, 'opciones' | 'starts_at' | 'ends_at'>, hoy: string,
): OpcionDeServicio[] {
    return opcionesDelItem(item).filter((op) => opcionVigente(item, op, hoy));
}

/** Los tramos de precio por fecha, ordenados (jsonb sin esquema garantizado). Pura. */
export function tramosPorFecha(raw: unknown): { desde: string; precio: number }[] {
    if (!Array.isArray(raw)) return [];
    return (raw as any[])
        .filter((t) => t && typeof t.desde === 'string' && /^\d{4}-\d{2}-\d{2}/.test(t.desde) && (num(t.precio) ?? 0) > 0)
        .map((t) => ({ desde: String(t.desde).slice(0, 10), precio: Number(t.precio) }))
        .sort((a, b) => a.desde.localeCompare(b.desde));
}

/**
 * El precio que hoy le corresponde a esta persona. Pura.
 *  · Con opción: el de la opción (el de afiliado si es afiliado y lo tiene).
 *  · Afiliado con `precio_afiliado`: ese, sin importar la fecha (Monster: la
 *    clínica es $250.000 para afiliados antes y después de la preventa).
 *  · Si no: el último tramo de `precios_por_fecha` cuya fecha ya llegó (Bogotá);
 *    sin tramos vigentes, `price` (la preventa: $300.000; desde el 10-nov $350.000).
 */
export function precioVigente(
    item: Pick<ItemDeServicio, 'price' | 'precio_afiliado' | 'precios_por_fecha'> & { precios_afiliado_por_fecha?: unknown },
    o: { afiliado: boolean; hoy: string; opcion?: OpcionDeServicio | null },
): number | null {
    const positivo = (v: unknown) => { const n = num(v); return n !== null && n > 0 ? n : null; };
    if (o.opcion) return (o.afiliado ? positivo(o.opcion.precio_afiliado) : null) ?? positivo(o.opcion.precio);
    if (o.afiliado) {
        // El precio de afiliado también puede cambiar por fecha (`precios_afiliado_por_fecha`, tolerante si falta).
        let pa = positivo(item.precio_afiliado);
        for (const t of tramosPorFecha(item.precios_afiliado_por_fecha)) if (t.desde <= o.hoy) pa = t.precio;
        if (pa !== null) return pa;
    }
    let precio = positivo(item.price);
    for (const t of tramosPorFecha(item.precios_por_fecha)) if (t.desde <= o.hoy) precio = t.precio;
    return precio;
}

/** El abono mínimo para separar el cupo, si el ítem lo admite (redondeo hacia arriba, igual que la RPC). Pura. */
export function abonoMinimo(precio: number | null, pct: unknown): number | null {
    const p = num(pct);
    if (precio === null || p === null || !(p >= 1 && p < 100)) return null;
    return Math.ceil((precio * p) / 100);
}

/** ¿Algún servicio tiene precio de afiliado? (Solo entonces se pregunta a la base.) Pura. */
export function hayPrecioDeAfiliado(items: ItemDeServicio[]): boolean {
    return items.some((it) => (num(it.precio_afiliado) ?? 0) > 0
        || opcionesDelItem(it).some((o) => (num(o.precio_afiliado) ?? 0) > 0));
}

/**
 * Los precios de los servicios vigentes para esta persona: uno por opción (o el
 * del ítem), con el de afiliado y el de la fecha, más el abono mínimo si el ítem
 * lo admite. Pura.
 */
export function preciosDeServicios(
    items: ItemDeServicio[],
    o: { ahora?: number; afiliado?: boolean } = {},
): PrecioDeMotivo[] {
    const ahora = o.ahora ?? Date.now();
    const hoy = hoyBogota(ahora);
    const afiliado = o.afiliado === true;
    const out: PrecioDeMotivo[] = [];
    for (const it of items) {
        if (it.active === false || it.event_id) continue;
        const fin = it.ends_at ?? it.starts_at;
        if (fin && new Date(fin).getTime() <= ahora) continue;
        const motivo = (['torneo', 'viaje', 'clase_extra', 'vacacional', 'otro'] as const).find((k) => k === it.kind) ?? 'otro';
        const nombre = String(it.name ?? MOTIVO[motivo].etiqueta);
        const base = { motivo, fuente: 'tournament_item' as const, fuenteId: it.id };
        const opciones = opcionesDelItem(it);
        if (opciones.length) {
            for (const op of opciones) {
                const precio = precioVigente(it, { afiliado, hoy, opcion: op });
                if (precio !== null) out.push({ ...base, monto: precio, etiqueta: `${nombre} — ${op.etiqueta}`, opcion: op.clave });
            }
            continue;
        }
        const precio = precioVigente(it, { afiliado, hoy });
        if (precio === null) continue;
        out.push({ ...base, monto: precio, etiqueta: nombre });
        // La base solo acepta el abono si el ítem admite cuotas (`allow_installments`).
        const abono = it.allow_installments === true ? abonoMinimo(precio, it.abono_minimo_pct) : null;
        if (abono !== null && abono < precio) out.push({ ...base, monto: abono, etiqueta: nombre, esAbono: true });
    }
    return out;
}

const COLUMNAS_SERVICIO = 'id, name, kind, price, active, event_id, starts_at, ends_at';
const COLUMNAS_SERVICIO_M2 = `${COLUMNAS_SERVICIO}, allow_installments, precio_afiliado, precios_por_fecha, abono_minimo_pct, opciones`;
const COLUMNAS_SERVICIO_M3 = `${COLUMNAS_SERVICIO_M2}, precios_afiliado_por_fecha`;

/**
 * Servicios activos de la escuela. Con las columnas de precio de la migración
 * M2; si todavía no existen, las de siempre (precio de lista). Nunca lanza.
 */
export async function itemsDeServicio(schoolId: string): Promise<ItemDeServicio[]> {
    const leer = (cols: string) => supabase.from('school_tournament_items')
        .select(cols).eq('school_id', schoolId).eq('active', true).is('event_id', null).limit(50);
    try {
        let { data, error } = await leer(COLUMNAS_SERVICIO_M3);
        if (error && esMigracionPendiente(error)) ({ data, error } = await leer(COLUMNAS_SERVICIO_M2));
        if (error && esMigracionPendiente(error)) ({ data, error } = await leer(COLUMNAS_SERVICIO));
        if (error || !Array.isArray(data)) return [];
        // Los ítems solo de la escuela (convocatorias) no se cotizan ni se reconocen por el monto (servicio-solo-escuela).
        return sinServiciosSoloDeLaEscuela(data as unknown as ItemDeServicio[]);
    } catch {
        return [];
    }
}

/**
 * Los precios con los que se puede reconocer un comprobante: clase de prueba
 * (solo para un prospecto), inscripción, artículos y servicios. Una lectura por
 * fuente y solo de los `motivos` pedidos. Nunca lanza.
 */
export async function preciosDeMotivos(
    schoolId: string,
    dueno: DuenoDelCobro,
    o: { motivos?: Motivo[]; telefono?: string | null; ahora?: number } = {},
): Promise<PrecioDeMotivo[]> {
    const quiere = (m: Motivo) => !o.motivos || o.motivos.includes(m);
    const serviciosPedidos = (['torneo', 'viaje', 'clase_extra', 'vacacional', 'otro'] as const).some(quiere);
    /** El precio de afiliado solo si algún servicio lo tiene (una lectura más, la RPC wa_es_afiliado). */
    const servicios = async () => {
        const items = await itemsDeServicio(schoolId);
        const afiliado = hayPrecioDeAfiliado(items) && o.telefono
            ? (await esAfiliado(schoolId, o.telefono)).afiliado
            : false;
        return preciosDeServicios(items, { ahora: o.ahora, afiliado });
    };
    const [prueba, inscripcion, articulos, deServicio] = await Promise.all([
        dueno.leadId && quiere('clase_prueba') ? precioDeClasePrueba(schoolId) : Promise.resolve([]),
        quiere('inscripcion') ? preciosDeInscripcion(schoolId, dueno) : Promise.resolve([]),
        quiere('articulos') ? preciosDeArticulos(schoolId) : Promise.resolve([]),
        serviciosPedidos ? servicios() : Promise.resolve([]),
    ]);
    return sinRepetir([...prueba, ...inscripcion, ...articulos, ...deServicio].filter((p) => quiere(p.motivo)));
}

// ─── Crear y anular ──────────────────────────────────────────────────────────

export interface CrearCobroDesdeComprobanteInput extends DuenoDelCobro {
    schoolId: string;
    queueId: string;
    categoria: Motivo;
    monto: number;
    fuente: FuenteDePrecio;
    fuenteId: string | null;
    /** null = lo arma la base con el nombre del deportista o del prospecto («Inscripción — Mariana Ruiz»). */
    concepto: string | null;
    conceptoEsperadoId?: string | null;
    opcion?: string | null;
    /** Para el precio de afiliado (la base lo reconoce por el celular). */
    telefono?: string | null;
}

export type CobroDesdeComprobante =
    /** `concepto`: el que quedó en el cobro (null si la base no lo devolvió, p. ej. `ya_existia`). */
    | { ok: true; paymentId: string; precio: number; esAbono: boolean; yaExistia: boolean; concepto: string | null }
    /**
     * `paymentId`: el cobro que ya existe (`ya_tiene_cobro`). `precio` / `abonoMinimo`:
     * lo que la base esperaba cuando el monto no cuadra (`monto_no_coincide`).
     */
    | { ok: false; codigo: string; paymentId?: string; precio?: number | null; abonoMinimo?: number | null };

/** Días hacia atrás en los que un cobro abierto del mismo servicio cuenta como «el mismo» al crear uno nuevo. */
const DIAS_COBRO_EQUIVALENTE = 60;

/**
 * El id de un cobro ABIERTO (pendiente, vencido, en revisión o abonado) del mismo dueño y la misma categoría que ya
 * es lo que este comprobante iba a crear: por el mismo monto (±$1). Descarta el cobro que creó ESTA misma fila de
 * la cola (la RPC es idempotente y responde `ya_existia`) y, si ambos traen la fuente, los de otro ítem del mismo
 * precio (dos torneos de $85.000). Nunca lanza (ante el error, null: decide la RPC).
 */
export async function cobroAbiertoEquivalente(i: CrearCobroDesdeComprobanteInput): Promise<string | null> {
    try {
        let q = supabase.from('payments').select('id, amount, amount_paid')
            .eq('school_id', i.schoolId).eq('payment_category', i.categoria)
            .in('status', ['pending', 'overdue', 'awaiting_approval', 'partial'])
            .gte('created_at', new Date(Date.now() - DIAS_COBRO_EQUIVALENTE * 86_400_000).toISOString());
        if (i.childId) q = q.eq('child_id', i.childId);
        else if (i.unregisteredId) q = q.eq('unregistered_athlete_id', i.unregisteredId);
        else if (i.userId) q = q.eq('user_id', i.userId);
        else if (i.leadId) q = q.eq('signup_lead_id', i.leadId);
        else return null;
        const { data, error } = await q.limit(20);
        if (error || !Array.isArray(data) || !data.length) return null;
        const candidatos = (data as any[]).filter((p) => igual(Number(p.amount), i.monto));
        if (!candidatos.length) return null;
        const { data: marcas } = await supabase.from('wa_cobros_desde_comprobante')
            .select('payment_id, queue_id, fuente, fuente_id').in('payment_id', candidatos.map((p) => p.id));
        const filas = Array.isArray(marcas) ? (marcas as any[]) : [];
        // La fila de la cola ya creó uno de ellos: que responda la RPC (idempotente).
        if (filas.some((m) => m.queue_id === i.queueId)) return null;
        const elegido = candidatos.find((p) => {
            const m = filas.find((x) => x.payment_id === p.id);
            // Con la fuente conocida en ambos lados, otro ítem no es «el mismo».
            return !(m && i.fuenteId && m.fuente_id && m.fuente === i.fuente && m.fuente_id !== i.fuenteId);
        });
        return elegido ? String(elegido.id) : null;
    } catch {
        return null;
    }
}

/**
 * Crea el cobro con la RPC (idempotente por fila de la cola + fuente). El
 * precio del cobro es el de la base: si no coincide con el comprobante (±$1),
 * la RPC no crea nada (`monto_no_coincide`). Nunca lanza.
 */
export async function crearCobroDesdeComprobante(i: CrearCobroDesdeComprobanteInput): Promise<CobroDesdeComprobante> {
    const duenos = [i.childId, i.unregisteredId, i.leadId, i.userId].filter(Boolean).length;
    if (!i.schoolId || !i.queueId || duenos !== 1 || !(i.monto > 0)) return { ok: false, codigo: 'datos_invalidos' };
    // (Monster 2026-11: dos cobros de $85.000 del mismo torneo; un $135.000 duplicado aunque la familia ya había pagado.)
    // Si ya hay un cobro abierto equivalente, no se crea otro: se devuelve ESE (la cola lo trata como `ya_tiene_cobro`).
    const equivalente = await cobroAbiertoEquivalente(i);
    if (equivalente) return { ok: false, codigo: 'ya_tiene_cobro', paymentId: equivalente };
    try {
        const { data, error } = await supabase.rpc('wa_crear_cobro_desde_comprobante', {
            p_school_id: i.schoolId,
            p_queue_id: i.queueId,
            p_categoria: i.categoria,
            p_monto: i.monto,
            p_fuente: i.fuente,
            p_fuente_id: i.fuenteId,
            p_child_id: i.childId ?? null,
            p_unregistered_id: i.unregisteredId ?? null,
            p_signup_lead_id: i.leadId ?? null,
            // Solo si el dueño es un adulto con cuenta: con la RPC vieja un parámetro de más sería «función no encontrada».
            ...(i.userId ? { p_user_id: i.userId } : {}),
            p_concepto: i.concepto && i.concepto.trim() ? i.concepto : null,
            p_concepto_esperado_id: i.conceptoEsperadoId ?? null,
            p_opcion: i.opcion ?? null,
            p_telefono: i.telefono ?? null,
        });
        if (error) {
            if (esMigracionPendiente(error)) return { ok: false, codigo: 'migracion_pendiente' };
            // (Libro de comprobantes, 20261127130504) La base se negó a acreditar: no se reintenta, va a la bandeja.
            const libro = codigoDelLibro(error);
            if (libro) return { ok: false, codigo: libro };
            console.warn('[wa-cobro-comprobante] la RPC falló', { schoolId: i.schoolId, code: error.code, msg: error.message });
            return { ok: false, codigo: 'error' };
        }
        const r = (data ?? {}) as Record<string, unknown>;
        if (r.ok !== true || typeof r.payment_id !== 'string') {
            return {
                ok: false, codigo: String(r.codigo ?? 'error'),
                ...(typeof r.payment_id === 'string' ? { paymentId: r.payment_id } : {}),
                ...(num(r.precio) !== null ? { precio: num(r.precio) } : {}),
                ...(num(r.abono_minimo) !== null ? { abonoMinimo: num(r.abono_minimo) } : {}),
            };
        }
        return {
            ok: true, paymentId: r.payment_id, precio: num(r.precio) ?? i.monto,
            esAbono: r.es_abono === true, yaExistia: r.ya_existia === true,
            concepto: typeof r.concepto === 'string' && r.concepto.trim() ? r.concepto : null,
        };
    } catch (e: any) {
        console.warn('[wa-cobro-comprobante] la RPC lanzó', { schoolId: i.schoolId, error: e?.message });
        return { ok: false, codigo: 'error' };
    }
}

/**
 * El estampado del comprobante falló después de crear el cobro: el cobro se
 * anula (pending → cancelled), SOLO si lo creó el asistente (está en
 * `wa_cobros_desde_comprobante`) y nadie lo tocó. Nunca lanza.
 */
export async function anularCobroCreado(paymentId: string): Promise<boolean> {
    try {
        const { data: marca } = await supabase.from('wa_cobros_desde_comprobante')
            .select('payment_id').eq('payment_id', paymentId).maybeSingle();
        if (!(marca as any)?.payment_id) return false;
        const { data, error } = await supabase.from('payments')
            .update({ status: 'cancelled', updated_at: new Date().toISOString() })
            .eq('id', paymentId).eq('status', 'pending')
            .select('id');
        return !error && Array.isArray(data) && data.length > 0;
    } catch {
        return false;
    }
}

/** Días hacia atrás en los que una inscripción ya cobrada bloquea crear otra (la renovación anual sí pasa). */
const DIAS_COBRO_PREVIO = 330;

/**
 * ¿El deportista (o el prospecto) ya tiene un cobro vivo o pagado de ese
 * motivo en los últimos 330 días? Antes de crear otra inscripción: la
 * matrícula pagada como prospecto pasa al deportista al inscribirse y no se
 * vuelve a cobrar. Nunca lanza; ante la duda, sí (no se crea).
 */
export async function yaTieneCobroDelMotivo(schoolId: string, dueno: DuenoDelCobro, motivo: Motivo): Promise<boolean> {
    try {
        let q = supabase.from('payments').select('id')
            .eq('school_id', schoolId).eq('payment_category', motivo)
            .in('status', ['pending', 'overdue', 'awaiting_approval', 'partial', 'paid'])
            .gte('created_at', new Date(Date.now() - DIAS_COBRO_PREVIO * 86_400_000).toISOString());
        if (dueno.childId) q = q.eq('child_id', dueno.childId);
        else if (dueno.unregisteredId) q = q.eq('unregistered_athlete_id', dueno.unregisteredId);
        else if (dueno.userId) q = q.eq('user_id', dueno.userId);
        else if (dueno.leadId) q = q.eq('signup_lead_id', dueno.leadId);
        else return true;
        const { data, error } = await q.limit(1);
        if (error) return true;
        return Array.isArray(data) && data.length > 0;
    } catch {
        return true;
    }
}

// ─── Prospecto ───────────────────────────────────────────────────────────────

/** Los cobros pendientes de un prospecto (`payments.signup_lead_id`). Nunca lanza. */
export async function pendientesDelLead(schoolId: string, leadId: string): Promise<PagoPendiente[]> {
    try {
        const { data, error } = await supabase.from('payments')
            .select('id, amount, concept, due_date, child_id, payment_category, payment_type')
            .eq('school_id', schoolId).eq('signup_lead_id', leadId)
            .in('status', ['pending', 'overdue'])
            .order('due_date', { ascending: true })
            .limit(20);
        if (error || !Array.isArray(data)) return [];
        return (data as any[]).map((p) => ({
            id: p.id, amount: Number(p.amount), concept: p.concept ?? null, due_date: p.due_date ?? null,
            child_id: p.child_id ?? null, atleta: null, categoria: categoriaDelCobro(p),
        }));
    } catch {
        return [];
    }
}

export interface LeadDelTelefono { id: string; nombre: string | null; status: string }

/**
 * El prospecto de la escuela con ese celular (el más reciente, no descartado).
 * Mismas variantes de teléfono que el registro del lead. Nunca lanza.
 */
export async function leadPorTelefono(schoolId: string, telefono: string): Promise<LeadDelTelefono | null> {
    try {
        const { variantesTelefonoLead } = await import('./whatsapp-prospecto-lead.service');
        const variantes = variantesTelefonoLead(telefono);
        if (!schoolId || !variantes.length) return null;
        const { data, error } = await supabase.from('school_signup_leads')
            .select('id, full_name, status')
            .eq('school_id', schoolId).in('phone', variantes)
            .neq('status', 'discarded')
            .order('created_at', { ascending: false })
            .limit(1);
        const l = Array.isArray(data) ? (data[0] as any) : null;
        if (error || !l?.id) return null;
        return { id: l.id, nombre: l.full_name ?? null, status: String(l.status ?? '') };
    } catch {
        return null;
    }
}

// ─── Venta de un servicio (frente C, 2026-11-08) ─────────────────────────────
//
// Monster, clínica de armadores: un comprobante de $300.000 de alguien de FUERA
// del club recibía «¿De qué deportista es este pago?» → «No encontré a ese
// deportista». En una venta el comprobante es del SERVICIO: su precio (por tramo
// de fecha, de afiliado), un abono que separa el cupo o el saldo de un abono
// anterior. Acá solo se decide qué dice el MONTO (puro) y se leen el cobro previo
// y el prospecto; el precio del cobro lo sigue poniendo la base (la RPC).
// Plan: docs/specs/whatsapp-ventas-de-servicio-blindaje.md §4.C.

/** El motivo de cobro del ítem (= su `kind` si es de servicio; si no, 'otro'). Pura. */
export function motivoDelItem(item: Pick<ItemDeServicio, 'kind'>): Motivo {
    return (['torneo', 'viaje', 'clase_extra', 'vacacional', 'otro'] as const).find((k) => k === item.kind) ?? 'otro';
}

/** El cobro que ya tiene el dueño (deportista o prospecto) por ESE servicio. */
export interface CobroPrevioDeServicio {
    id: string;
    amount: number;
    amountPaid: number;
    status: string;
    /** El monto del comprobante que ya tiene (el abono que sigue en revisión). */
    ocrAmount: number | null;
    concept: string | null;
    childId: string | null;
}

/** Lo que dice el monto de un comprobante en la venta de UN servicio. */
export type MontoDeVenta =
    /** El precio de hoy (de afiliado, de la opción, del tramo vigente). */
    | { tipo: 'completo'; precio: PrecioDeMotivo }
    /** Al menos el abono mínimo y menos que el precio: separa el cupo (cobro parcial). */
    | { tipo: 'abono'; precio: PrecioDeMotivo; total: number; minimo: number }
    /** Completa el abono ya aprobado (`partial`): va al MISMO cobro. */
    | { tipo: 'saldo'; previo: CobroPrevioDeServicio; saldo: number }
    /** Completa un abono que la escuela todavía no aprobó: no se puede estampar encima. */
    | { tipo: 'saldo_en_revision'; previo: CobroPrevioDeServicio; saldo: number }
    /** Ya hay un cobro pendiente (sin comprobante) de ese servicio por ese valor o un abono válido. */
    | { tipo: 'aplicar_previo'; previo: CobroPrevioDeServicio; esAbono: boolean }
    /** Ya tiene el servicio cobrado y el monto es otro precio entero (¿un segundo cupo?). */
    | { tipo: 'ya_tiene_cobro'; previo: CobroPrevioDeServicio }
    /**
     * El monto es el precio (o un abono válido) del DÍA DEL PAGO, no el de hoy
     * (pagó el 10 la preventa y se procesa el 11). La RPC cobra el precio de hoy:
     * hasta que reciba la fecha del pago, lo registra una persona.
     */
    | { tipo: 'tramo_anterior'; fecha: string; precioDeEseDia: number; precioHoy: number | null; esAbono: boolean }
    /** Dos opciones del servicio valen eso (semanas del vacacional con el mismo precio). */
    | { tipo: 'ambiguo'; precios: PrecioDeMotivo[] }
    /**
     * `afiliadoCoincide`: el monto es el precio de AFILIADO de una opción/servicio pero el número no figura como afiliado
     * (la RPC cobraría el de lista): se reconoce la venta, y la escuela solo confirma la afiliación.
     */
    | {
        tipo: 'no_cuadra'; precios: number[]; minimo: number | null; afiliadoCoincide?: { etiqueta: string; monto: number };
        /**
         * El monto es lo que la familia ya debe en sus cobros abiertos (mensualidad, torneo…) y solo «calzaba» como
         * abono del servicio: NO se crea el cobro del servicio; lo decide una persona (o sigue el camino de familia).
         */
        esDeCobroAbierto?: true;
    };

/** Hasta cuántos días atrás cuenta la fecha del pago para el precio del tramo. */
export const DIAS_TRAMO_POR_FECHA_DE_PAGO = 30;

/** Mediodía en Bogotá de un 'YYYY-MM-DD' (para leer el precio de ese día). */
const msDelDia = (f: string) => Date.parse(`${f}T12:00:00-05:00`);

/**
 * La fecha del pago que leyó el OCR, si sirve para el precio: 'YYYY-MM-DD',
 * ANTERIOR a hoy (hoy o futuro: manda el precio de hoy) y de los últimos
 * `DIAS_TRAMO_POR_FECHA_DE_PAGO` días. Pura.
 */
export function fechaDePagoParaPrecio(fecha: unknown, hoy: string): string | null {
    const f = typeof fecha === 'string' ? fecha.trim().slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !Number.isFinite(msDelDia(f))) return null;
    if (f >= hoy) return null;
    if (msDelDia(hoy) - msDelDia(f) > DIAS_TRAMO_POR_FECHA_DE_PAGO * 86_400_000) return null;
    return f;
}

/** Los precios del ítem en un momento: los completos, el total (sin opciones) y el abono mínimo. Pura. */
function preciosDeVentaEn(item: ItemDeServicio, ahora: number, afiliado: boolean) {
    const precios = preciosDeServicios([item], { ahora, afiliado });
    const completos = precios.filter((p) => !p.esAbono);
    const sinOpciones = opcionesDelItem(item).length === 0;
    const total = sinOpciones && completos.length === 1 ? completos[0].monto : null;
    const minimo = total !== null ? precios.find((p) => p.esAbono)?.monto ?? null : null;
    return { completos, total, minimo };
}

/**
 * ¿`monto` es el valor de AFILIADO (completo, ±$1) de alguna opción o del servicio? (2026-11-18: vacacional, 2 semanas
 * $120.000 de afiliado vs $140.000 de lista.) Solo para reconocer la venta y explicarla: el precio del cobro lo sigue
 * poniendo la RPC. null si el ítem no tiene valor de afiliado o ninguno coincide. Pura.
 */
export function valorDeAfiliadoQueCoincide(
    item: ItemDeServicio, monto: number, ahora = Date.now(),
): { etiqueta: string; monto: number } | null {
    if (!(monto > 0) || !hayPrecioDeAfiliado([item])) return null;
    const deAfiliado = preciosDeVentaEn(item, ahora, true).completos.filter((p) => igual(p.monto, monto));
    if (!deAfiliado.length) return null;
    const etiquetas = [...new Set(deAfiliado.map((p) => String(p.etiqueta ?? '')).filter(Boolean))].join(' / ');
    return { etiqueta: etiquetas || String(item.name), monto: deAfiliado[0].monto };
}

/** El precio y el abono mínimo de un servicio para un tipo de persona en una fecha. */
export interface NivelDeAbonoEnFecha { total: number; minimo: number | null }

/**
 * (2026-11-16, Monster: tres comprobantes de la clínica cerraron «monto no cuadra») Lo que pedía el servicio EN ESA FECHA,
 * para quien NO es afiliado y para quien sí (null si el ítem no tiene precio de afiliado o tiene opciones, que no
 * tienen un total único). `fecha` null = hoy. Solo para explicar a la escuela: el precio del cobro lo sigue poniendo
 * la RPC. Pura.
 */
export function minimosEnFecha(item: ItemDeServicio, fecha: string | null, ahora = Date.now()): {
    fecha: string; noAfiliado: NivelDeAbonoEnFecha | null; afiliado: NivelDeAbonoEnFecha | null;
} {
    const dia = fecha ?? hoyBogota(ahora);
    const cuando = fecha ? msDelDia(fecha) : ahora;
    const nivel = (afiliado: boolean): NivelDeAbonoEnFecha | null => {
        const p = preciosDeVentaEn(item, cuando, afiliado);
        return p.total === null ? null : { total: p.total, minimo: p.minimo };
    };
    return { fecha: dia, noAfiliado: nivel(false), afiliado: hayPrecioDeAfiliado([item]) ? nivel(true) : null };
}

/** El `saldo_hasta` del ítem (una lectura, solo cuando hay que explicarle a la escuela). Nunca lanza; null si no existe la columna. */
export async function saldoHastaDelItem(schoolId: string, itemId: string): Promise<string | null> {
    try {
        const { data, error } = await supabase.from('school_tournament_items')
            .select('saldo_hasta').eq('school_id', schoolId).eq('id', itemId).maybeSingle();
        const f = (data as any)?.saldo_hasta;
        return !error && typeof f === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(f) ? f.slice(0, 10) : null;
    } catch {
        return null;
    }
}

/** ¿`monto` es un abono válido de `total` (≥ mínimo −$1 y < total −$1, como la RPC)? Pura. */
const esAbonoValido = (monto: number, total: number | null, minimo: number | null) =>
    total !== null && minimo !== null && monto >= minimo - TOLERANCIA && monto < total - TOLERANCIA;

/**
 * ¿Qué es este monto en la venta de `item`? Pura. Orden:
 *  1. Con un cobro previo del servicio: el saldo de un abono aprobado (mismo
 *     cobro), el de uno en revisión, o el cobro pendiente que ya existía.
 *  2. El precio de hoy (completo) → el precio del día del pago (tramo anterior)
 *     → un abono de hoy → un abono del día del pago.
 *  3. Si el dueño ya tiene el servicio cobrado y el monto es otro precio: ya_tiene_cobro.
 * Nunca decide el precio del cobro: eso lo hace la RPC con la fuente.
 */
export function decidirMontoDeVenta(
    monto: number | null,
    item: ItemDeServicio,
    o: {
        ahora?: number; afiliado?: boolean; fechaPago?: string | null; previo?: CobroPrevioDeServicio | null;
        /** Los cobros abiertos de la familia (pendientes y saldos de parciales): un monto igual a uno de ellos no es un abono del servicio. */
        abiertos?: Pick<PagoPendiente, 'amount' | 'descuento'>[];
    } = {},
): MontoDeVenta {
    const ahora = o.ahora ?? Date.now();
    const afiliado = o.afiliado === true;
    const hoy = preciosDeVentaEn(item, ahora, afiliado);
    const noCuadra: MontoDeVenta = { tipo: 'no_cuadra', precios: hoy.completos.map((p) => p.monto), minimo: hoy.minimo };
    if (monto === null || !(monto > 0)) return noCuadra;

    const previo = o.previo ?? null;
    if (previo) {
        if (previo.status === 'partial') {
            const saldo = Math.max(0, previo.amount - previo.amountPaid);
            if (saldo > 0 && igual(saldo, monto)) return { tipo: 'saldo', previo, saldo };
        } else if (previo.status === 'awaiting_approval' && previo.ocrAmount !== null
            && previo.ocrAmount < previo.amount - TOLERANCIA) {
            const saldo = previo.amount - previo.ocrAmount;
            if (igual(saldo, monto)) return { tipo: 'saldo_en_revision', previo, saldo };
        } else if (previo.status === 'pending' || previo.status === 'overdue') {
            if (igual(previo.amount, monto)) return { tipo: 'aplicar_previo', previo, esAbono: false };
            const min = item.allow_installments === true ? abonoMinimo(previo.amount, item.abono_minimo_pct) : null;
            if (esAbonoValido(monto, previo.amount, min)) return { tipo: 'aplicar_previo', previo, esAbono: true };
        }
    }

    const pagoDia = fechaDePagoParaPrecio(o.fechaPago, hoyBogota(ahora));
    const eseDia = pagoDia ? preciosDeVentaEn(item, msDelDia(pagoDia), afiliado) : null;
    let r: MontoDeVenta | null = null;
    const iguales = hoy.completos.filter((p) => igual(p.monto, monto));
    const igualesEseDia = eseDia ? eseDia.completos.filter((p) => igual(p.monto, monto)) : [];
    if (iguales.length > 1) return { tipo: 'ambiguo', precios: iguales };
    if (iguales.length === 1) {
        r = { tipo: 'completo', precio: iguales[0] };
    } else if (pagoDia && igualesEseDia.length === 1) {
        r = { tipo: 'tramo_anterior', fecha: pagoDia, precioDeEseDia: igualesEseDia[0].monto, precioHoy: hoy.total, esAbono: false };
    } else if (esAbonoValido(monto, hoy.total, hoy.minimo) && hoy.completos.length === 1) {
        r = { tipo: 'abono', precio: { ...hoy.completos[0], monto, esAbono: true }, total: hoy.total as number, minimo: hoy.minimo as number };
    } else if (pagoDia && eseDia && esAbonoValido(monto, eseDia.total, eseDia.minimo)) {
        r = { tipo: 'tramo_anterior', fecha: pagoDia, precioDeEseDia: eseDia.total as number, precioHoy: hoy.total, esAbono: true };
    }
    if (!r) {
        // El monto es el valor de afiliado de la misma venta y el número no es afiliado: no se crea el cobro (la RPC
        // decide el precio y pondría el de lista); se reconoce para explicarlo y que la escuela verifique la afiliación.
        const coincide = afiliado ? null : valorDeAfiliadoQueCoincide(item, monto, ahora);
        return coincide ? { ...noCuadra, afiliadoCoincide: coincide } : noCuadra;
    }
    if (previo) return { tipo: 'ya_tiene_cobro', previo };
    // Un ABONO (o el abono de un precio anterior) por un valor que es justo lo que la familia debe en otro cobro es
    // casi seguro el pago de ESE cobro; el precio completo del servicio sí se respeta.
    const esAbonoAdivinado = r.tipo === 'abono' || (r.tipo === 'tramo_anterior' && r.esAbono);
    if (esAbonoAdivinado && montoEsDeCobrosAbiertos(monto, o.abiertos ?? [])) return { ...noCuadra, esDeCobroAbierto: true };
    return r;
}

const ESTADOS_VIVOS_SERVICIO = ['pending', 'overdue', 'awaiting_approval', 'partial', 'paid'];

export const previoDesdeFila = (p: any): CobroPrevioDeServicio => ({
    id: String(p.id), amount: Number(p.amount) || 0, amountPaid: Number(p.amount_paid) || 0,
    status: String(p.status ?? ''), ocrAmount: num(p.ocr_amount), concept: p.concept ?? null, childId: p.child_id ?? null,
});

/**
 * El cobro vivo más reciente del dueño por ESE servicio: misma categoría y el
 * nombre del servicio en el concepto (el que arma la RPC o el asistente). Una
 * lectura. Nunca lanza (ante el error, null: decide la RPC con `ya_tiene_cobro`).
 */
export async function cobroPrevioDelServicio(
    schoolId: string, dueno: DuenoDelCobro, item: Pick<ItemDeServicio, 'name' | 'kind'>,
): Promise<CobroPrevioDeServicio | null> {
    try {
        let q = supabase.from('payments')
            .select('id, amount, amount_paid, status, ocr_amount, concept, child_id')
            .eq('school_id', schoolId).eq('payment_category', motivoDelItem(item))
            .in('status', ESTADOS_VIVOS_SERVICIO);
        if (dueno.childId) q = q.eq('child_id', dueno.childId);
        else if (dueno.unregisteredId) q = q.eq('unregistered_athlete_id', dueno.unregisteredId);
        else if (dueno.userId) q = q.eq('user_id', dueno.userId);
        else if (dueno.leadId) q = q.eq('signup_lead_id', dueno.leadId);
        else return null;
        const { data, error } = await q.order('created_at', { ascending: false }).limit(10);
        if (error || !Array.isArray(data)) return null;
        const nombre = normalizarFrase(item.name);
        const delServicio = (data as any[]).find((p) => !!nombre && normalizarFrase(p.concept).includes(nombre));
        return delServicio ? previoDesdeFila(delServicio) : null;
    } catch {
        return null;
    }
}

/** El cobro por id (el que la RPC dijo que ya existe), de ESA escuela. Nunca lanza. */
export async function cobroDeServicioPorId(schoolId: string, paymentId: string): Promise<CobroPrevioDeServicio | null> {
    try {
        const { data, error } = await supabase.from('payments')
            .select('id, amount, amount_paid, status, ocr_amount, concept, child_id')
            .eq('school_id', schoolId).eq('id', paymentId).maybeSingle();
        if (error || !(data as any)?.id) return null;
        return previoDesdeFila(data);
    } catch {
        return null;
    }
}

/** El prospecto de una venta: con `conocido` si su nombre es el de quien asiste (registro completo). */
export interface LeadDeVenta {
    id: string;
    /** null si el nombre es de relleno («Prospecto WhatsApp»). */
    nombre: string | null;
    /** El nombre es el del deportista (el lead pasó por un registro completo: embudo, puerta, formulario). */
    conocido: boolean;
    sourceDetail: Record<string, any>;
    /** Lo que la ficha guarda de quien asiste (2026-11-16): fecha de nacimiento, acudiente y respuestas (posición). */
    ficha?: { full_name: string | null; birth_date: string | null; guardian_name: string | null; respuestas: Record<string, unknown> | null };
}

/**
 * ¿Nombre de relleno del lead (el que pone el registro cuando no sabe ninguno)? Pura.
 * Ampliado (2026-11-11, Aleja): también lo es el nombre del PERFIL de WhatsApp (`perfil` = el
 * `contact_name` de la conversación: «Aleja 💫») y cualquier nombre con emoji; no es el de quien asiste.
 */
export function esNombreDeRelleno(n: string | null | undefined, perfil?: string | null): boolean {
    const t = normalizarFrase(n);
    if (!t || /^(prospecto( whatsapp)?|sin nombre|cliente|usuario|interesado|interesada)$/.test(t)) return true;
    const p = normalizarFrase(perfil);
    if (p && t === p) return true;
    return /\p{Extended_Pictographic}/u.test(String(n ?? ''));
}

/**
 * El prospecto de la venta: el del motivo esperado (por id) o el del teléfono
 * (el más reciente, no descartado). Una lectura. Nunca lanza.
 */
export async function leadDeVenta(
    schoolId: string, telefono: string, leadId?: string | null,
    /** El nombre del perfil de WhatsApp: si el lead se llama igual y nadie lo confirmó como quien asiste, no es el nombre. */
    perfil?: string | null,
): Promise<LeadDeVenta | null> {
    try {
        let q = supabase.from('school_signup_leads').select('id, full_name, status, source_detail, birth_date, guardian_name, respuestas').eq('school_id', schoolId);
        if (leadId) {
            q = q.eq('id', leadId);
        } else {
            const { variantesTelefonoLead } = await import('./whatsapp-prospecto-lead.service');
            const variantes = variantesTelefonoLead(telefono);
            if (!variantes.length) return null;
            q = q.in('phone', variantes).neq('status', 'discarded');
        }
        const { data, error } = await q.order('created_at', { ascending: false }).limit(1);
        const l = !error && Array.isArray(data) ? (data[0] as any) : null;
        if (!l?.id || l.status === 'discarded') return null;
        const sd = (l.source_detail && typeof l.source_detail === 'object' ? l.source_detail : {}) as Record<string, any>;
        // `asistente_servicio` SIN nombre (el bot anotó la fecha o la edad antes de saber quién asiste) no confirma
        // el nombre de la ficha: sigue siendo el del perfil.
        const conAsistente = typeof sd.asistente_servicio?.nombre === 'string' && !!sd.asistente_servicio.nombre.trim();
        const nombre = esNombreDeRelleno(l.full_name, conAsistente ? null : perfil) ? null : String(l.full_name).trim();
        return {
            id: l.id, nombre, conocido: !!nombre && !!(sd.registro_completo_at || conAsistente), sourceDetail: sd,
            ficha: {
                full_name: l.full_name ?? null, birth_date: l.birth_date ?? null, guardian_name: l.guardian_name ?? null,
                respuestas: l.respuestas && typeof l.respuestas === 'object' ? l.respuestas : null,
            },
        };
    } catch {
        return null;
    }
}

/**
 * El prospecto queda con el nombre de quien asiste: si no existe se crea por el
 * registro de siempre (`registrarLeadDeProspecto`, una fila por escuela +
 * teléfono, con el servicio); si existe sin ese nombre, se le pone (el que tenía
 * pasa a `source_detail.contacto`). Devuelve el id, o null si no se pudo.
 * Nunca lanza.
 */
export async function asegurarLeadDeVenta(p: {
    schoolId: string; conversationId: string | null; telefono: string; nombre: string;
    item: Pick<ItemDeServicio, 'id' | 'name' | 'kind'>; lead: LeadDeVenta | null;
    /**
     * (2026-11-16) Los datos de registro de quien asiste (fecha de nacimiento, acudiente, posición, edad): se
     * guardan en la ficha para no volver a pedirlos. Sin esto, todo queda como antes.
     */
    registro?: DatosDeRegistro | null;
    /** La ficha ya es de otra persona y esta compra es para alguien más: no se pisa, queda en `otros_asistentes`. */
    otraPersona?: boolean;
    /** Recibe `false` cuando la ficha NO quedó escrita (para no decir «anoté» sin haber guardado). */
    alGuardar?: (ok: boolean) => void;
}): Promise<string | null> {
    try {
        const ahora = new Date().toISOString();
        const hoy = hoyBogota(Date.now());
        if (p.lead) {
            const sd = p.lead.sourceDetail ?? {};
            const fichaActual = { ...(p.lead.ficha ?? {}), source_detail: sd };
            if (!p.lead.conocido) {
                const extra = p.registro
                    ? camposDeRegistro(fichaActual, { ...p.registro, nombre: p.nombre }, { servicioId: p.item.id, ahora, hoy })
                    : null;
                const { source_detail: sdExtra, ...columnas } = extra ?? { source_detail: null };
                const { error } = await supabase.from('school_signup_leads').update({
                    full_name: p.nombre,
                    ...columnas,
                    source_detail: {
                        ...sd,
                        ...(p.lead.nombre && p.lead.nombre !== p.nombre && !sd.contacto ? { contacto: p.lead.nombre } : {}),
                        asistente_servicio: {
                            ...(((sdExtra as any)?.asistente_servicio ?? {}) as Record<string, unknown>),
                            nombre: p.nombre, servicio_id: p.item.id, at: ahora,
                        },
                    },
                    updated_at: ahora,
                }).eq('id', p.lead.id);
                if (error) console.warn('[wa-cobro-comprobante] no se pudo poner el nombre al prospecto', { leadId: p.lead.id, msg: error.message });
                p.alGuardar?.(!error);
            } else if (p.registro && hayRegistro(p.registro)) {
                // La ficha ya tiene a quien asiste: se completan sus datos; si es otra persona, va aparte.
                const otra = p.otraPersona === true || !mismaPersona(p.lead.nombre, p.nombre);
                const extra = camposDeRegistro(fichaActual, { ...p.registro, nombre: otra ? p.nombre : (p.lead.nombre ?? p.nombre) },
                    { servicioId: p.item.id, ahora, hoy, otraPersona: otra });
                const { error } = await supabase.from('school_signup_leads')
                    .update({ ...extra, updated_at: ahora }).eq('id', p.lead.id);
                if (error) console.warn('[wa-cobro-comprobante] no se pudieron guardar los datos de registro', { leadId: p.lead.id, msg: error.message });
                p.alGuardar?.(!error);
            } else {
                p.alGuardar?.(true);
            }
            return p.lead.id;
        }
        const { registrarLeadDeProspecto } = await import('./whatsapp-prospecto-lead.service');
        const r = await registrarLeadDeProspecto({
            schoolId: p.schoolId, conversationId: p.conversationId ?? '', contactWaId: p.telefono, nombre: p.nombre,
            textos: [], estado: 'respondido', servicio: { id: p.item.id, nombre: p.item.name, tipo: p.item.kind },
        });
        if (!r?.leadId) { p.alGuardar?.(false); return null; }
        // Marca: este nombre es el de quien asiste (el próximo comprobante no lo vuelve a preguntar).
        const { data: creado } = await supabase.from('school_signup_leads')
            .select('source_detail, birth_date, guardian_name, respuestas').eq('id', r.leadId).maybeSingle();
        const sdCreado = (((creado as any)?.source_detail ?? {}) as Record<string, unknown>);
        const extra = p.registro
            ? camposDeRegistro({ ...((creado as any) ?? {}), source_detail: sdCreado }, { ...p.registro, nombre: p.nombre },
                { servicioId: p.item.id, ahora, hoy })
            : null;
        const { source_detail: sdExtra, ...columnas } = extra ?? { source_detail: null };
        const { error: eMarca } = await supabase.from('school_signup_leads').update({
            ...columnas,
            source_detail: {
                ...sdCreado,
                asistente_servicio: {
                    ...(((sdExtra as any)?.asistente_servicio ?? {}) as Record<string, unknown>),
                    nombre: p.nombre, servicio_id: p.item.id, at: ahora,
                },
            },
        }).eq('id', r.leadId);
        p.alGuardar?.(!eMarca);
        return r.leadId;
    } catch {
        p.alGuardar?.(false);
        return null;
    }
}

/**
 * (2026-11-16) Datos de registro que llegan ANTES del nombre o DESPUÉS del cobro (la fecha de nacimiento, el
 * acudiente, la posición): se guardan en la ficha que ya existe, sin tocar su nombre. true = quedó escrito.
 * Sin ficha no hay dónde guardar: false (quien llama no dice que lo anotó). Nunca lanza.
 */
export async function guardarDatosDeRegistro(p: {
    lead: LeadDeVenta | null; registro: DatosDeRegistro; item: Pick<ItemDeServicio, 'id'>;
}): Promise<boolean> {
    if (!p.lead || !hayRegistro(p.registro)) return false;
    try {
        const ahora = new Date().toISOString();
        const extra = camposDeRegistro(
            { ...(p.lead.ficha ?? {}), source_detail: p.lead.sourceDetail ?? {} },
            { ...p.registro, nombre: p.lead.conocido ? p.lead.nombre : null },
            { servicioId: p.item.id, ahora, hoy: hoyBogota(Date.now()) });
        const { error } = await supabase.from('school_signup_leads').update({ ...extra, updated_at: ahora }).eq('id', p.lead.id);
        if (error) console.warn('[wa-cobro-comprobante] no se pudieron guardar los datos de registro', { leadId: p.lead.id, msg: error.message });
        return !error;
    } catch {
        return false;
    }
}
