/**
 * A qué cobro va un comprobante según lo que la familia ESCRIBIÓ con él (el pie
 * de la foto y los textos cercanos) y si el monto cuadra.
 *
 * Casos de Dynasty del 2026-10-09 (la escuela no recibe abonos:
 * `school_settings.allow_installments = false`):
 *
 *   - Pie «… envío saldo sept 15 - oct 15 $80.000»: el único pendiente era la
 *     mensualidad de octubre por $150.000, y se le estampó el comprobante como
 *     un pago nuevo (amarillo, MONTO_DIFIERE). La escuela tuvo que adivinar.
 *   - $150.000 sin pie contra tres mensualidades de $180.000: no cuadra con
 *     ninguna. Ahí se pregunta (y no se aplica al que no es).
 *
 * Reglas:
 *   1. «Saldo», «resto», «abono»: se busca el cobro PARCIAL cuyo saldo es ese
 *      monto. El estampado del worker no toca cobros parciales, así que el
 *      abono lo aplica la escuela, con el resumen.
 *   2. El monto no cuadra con ningún cobro (ni suma de cobros, ni saldo de un
 *      parcial) y la escuela no recibe abonos: NO se aplica en silencio. Con un
 *      solo candidato, a la escuela con el resumen; con varios, se pregunta.
 *   3. El texto nombra el mes («octubre», «10/2026»): ese cobro, si cuadra.
 *      Varios cobros del mismo monto del MISMO deportista y el texto no dice
 *      cuál: el vencido MÁS ANTIGUO (la regla de la escuela, 2026-09-15). De
 *      deportistas distintos se sigue preguntando.
 *
 * Pura: quien la llama trae los cobros, los parciales y el ajuste.
 */

import { describirPago, montoCubreElCobro, type PagoPendiente } from './whatsapp-receipt-matching.service';
import { mesDePago, mesesDelTexto, montoEscrito } from './whatsapp-eleccion-de-pago.service';
import {
    revisarDestino, textoRecibidoALaEscuela, conceptosDichos, conceptoDelCobroDicho, sinLoNegado, type PersonaDeLaFamilia,
    personasDeLosCobros, personaDelCobro, personasConCobros, montosEscritosEn, sinFechas,
} from './whatsapp-destino-seguro.service';
import { nombresDePila, textoEntendido, palabrasDelNombre, palabraGenerica, planoDeNombre, PALABRAS_DE_PARENTESCO, senalaAVarios, senalaSinNombrar } from './whatsapp-nombre-de-pila';
import { categoriaDelCobro } from './tipo-de-cobro';

/** Un cobro abonado: lo que falta es `amount - amount_paid`. */
export interface CobroParcial {
    id: string;
    amount: number;
    amount_paid: number | null;
    concept: string | null;
    /** Pronto pago congelado en el cobro: también está «cubierto». Opcional. */
    early_payment_discount_applied?: number | null;
}

export type DecisionPorTexto =
    | {
        tipo: 'aplicar'; pago: PagoPendiente;
        /**
         * `recargo`: el monto es el del enlace de pago (cobro + recargo online),
         * es pago completo. `excedente`: el monto es un POCO mayor que el cobro
         * (menos de la mitad del cobro) y nada de lo escrito lo contradice; se
         * toma y la escuela revisa la diferencia (2026-11-27: al bot no le toca
         * prometer saldo a favor).
         */
        motivo: 'mes_del_texto' | 'mas_antiguo' | 'recargo' | 'excedente' | 'recordatorio';
        /** Solo con `excedente`: lo que pagó de más. */
        excedente?: number;
    }
    | { tipo: 'preguntar'; opciones: PagoPendiente[] }
    /** No se estampa: lo aplica (o lo revisa) la escuela. */
    | { tipo: 'a_la_escuela'; resumen: string; mensaje: string; codigo: 'saldo_de_parcial' | 'monto_no_cuadra' | 'excedente_de_parcial' | 'destino_dudoso'; pagoId: string | null }
    /** Sin opinión: sigue la lógica de siempre (monto, pista, pregunta). */
    | null;

const plano = (s: string | null | undefined) =>
    String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ').trim();

const cop = (n: number) => `$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(n)}`;

const SALDO_RE = /\b(saldo|resto|restante|lo que falta|lo que faltaba|abono|abonar|abone|complemento|completar|diferencia)\b/;
const HABLA_DE_PAGO_RE = /\b(pagos?|pague|pagar|comprobantes?|soportes?|transferencias?|transferi|consignacion|consigne|mensualidad|saldo|resto|abono|cuota|envio|mando|adjunto)\b/;

export interface LecturaDelComprobante {
    /** Lo que se cita en el resumen (el pie, o el primer texto que habla de pago). */
    texto: string | null;
    meses: number[];
    saldo: boolean;
    montoEscrito: number | null;
}

/** Palabras de contexto que NO son de un pago («el sábado de octubre hay torneo»). */
const CONTEXTO_NO_PAGO_RE = /\b(hay|habra|tenemos|torneo|partido|partidos|entreno|entrenamiento|clase|clases|horario|viaje|vacaciones)\b/;

/**
 * (Sombra #186, 2026-11-27; auditoría 7) ¿El texto nombra a un deportista de la lista? Por su NOMBRE DE PILA y nada más
 * (`nombresDePila`: nunca por un apellido suelto ni por una palabra común). Pura.
 */
export function nombraDeportista(texto: string | null | undefined, pendientes: PagoPendiente[]): boolean {
    return nombresDePila([texto], personasDeLosCobros(pendientes)).nombradas.size > 0;
}

/**
 * ¿Un texto de la ráfaga cuenta para saber el MES del pago (y como contexto de `revisarDestino`)? Si habla de pago, sí.
 * (Sombra #186) Si no habla de pago pero nombra un mes Y a un deportista («Christopher Torres - menores noviembre»), o
 * es corto y solo dice un mes, también; «el sábado de octubre hay torneo» no. Un nombre suelto («Juan viene mañana»)
 * NO cuenta aquí: el recordatorio y el nombrado se deciden sobre la ventana COMPLETA (`ventana` de
 * `decidirCobroPorTexto`), no sobre esto. Pura.
 */
export function textoCuentaParaElPago(t: string, pendientes: PagoPendiente[] = []): boolean {
    const p = plano(t);
    if (!p) return false;
    if (HABLA_DE_PAGO_RE.test(p)) return true;
    if (!mesesDelTexto(t, pendientes).length) return false;
    if (nombraDeportista(t, pendientes)) return true;
    return p.split(' ').length <= 5 && !CONTEXTO_NO_PAGO_RE.test(p);
}

/**
 * Lee el pie y los textos cercanos. El pie manda; los textos del chat solo
 * cuentan si hablan de pago (si no, «el sábado de octubre hay torneo» elegiría
 * octubre) o, desde 2026-11-27, si nombran el mes y al deportista (`textoCuentaParaElPago`).
 */
export function leerTextosDelComprobante(
    pie: string | null | undefined,
    cercanos: (string | null | undefined)[],
    pendientes: PagoPendiente[] = [],
): LecturaDelComprobante {
    const deChat = cercanos
        .map((t) => String(t ?? '').trim())
        .filter((t) => t && t !== String(pie ?? '').trim() && textoCuentaParaElPago(t, pendientes));
    const fuentes = [String(pie ?? '').trim(), ...deChat].filter(Boolean);
    let meses: number[] = [];
    for (const f of fuentes) {
        meses = mesesDelTexto(f, pendientes);
        if (meses.length) break;
    }
    return {
        texto: fuentes[0] ? fuentes[0].replace(/\s+/g, ' ').slice(0, 160) : null,
        meses,
        saldo: fuentes.some((f) => SALDO_RE.test(plano(f))),
        montoEscrito: fuentes.map((f) => montoEscrito(f)).find((m) => m !== null) ?? null,
    };
}

/**
 * (D2, auditoría 5) Las opciones de una pregunta van de la que vence PRIMERO a la última: «el atrasado / lo que debo»
 * elige la primera y «el último / el de este mes» la última (`interpretarEleccion`). Estable; sin fecha, al final.
 */
export function porVencimiento<T extends { due_date?: string | null }>(cobros: T[]): T[] {
    return [...cobros].sort((a, b) => String(a.due_date ?? '9999').localeCompare(String(b.due_date ?? '9999')));
}

/**
 * (D1, auditoría 5) Un mensaje de cobro que se le mandó a la familia: qué cobros cubría y cuánto decía cobrar.
 * `cobros` viene del payload del saliente (`payment_ids`); un saliente viejo sin esa lista no se sabe si cubría uno
 * o varios y NO cuenta.
 */
export interface CobroRecordado {
    id: string;
    /** Todos los cobros que nombraba el mensaje (el estado de cuenta familiar nombra varios). */
    cobros: string[];
    /** Lo que el mensaje decía cobrar (saldo total del mensaje). null = no se sabe → no cuenta. */
    monto: number | null;
}

/** ¿Este recordatorio decide el destino de un comprobante de `monto`? Uno solo, del mismo valor. Pura. */
export function recordadoValido(r: CobroRecordado, monto: number | null): boolean {
    if (monto === null || r.monto === null || !Number.isFinite(r.monto)) return false;
    if (r.cobros.length !== 1 || r.cobros[0] !== r.id) return false;
    return Math.abs(r.monto - monto) <= 1;
}

/** ¿Alguna suma de cobros da el monto? (combinación de hasta 8, como `resolverPago`). */
function algunaSumaDa(pendientes: PagoPendiente[], monto: number): boolean {
    if (pendientes.length > 8) return false;
    const buscar = (i: number, resto: number, n: number): boolean => {
        if (resto === 0 && n > 1) return true;
        if (resto < 0 || i >= pendientes.length) return false;
        return buscar(i + 1, resto - pendientes[i].amount, n + 1) || buscar(i + 1, resto, n);
    };
    return buscar(0, monto, 0);
}

export function decidirCobroPorTexto(e: {
    pendientes: PagoPendiente[];
    parciales: CobroParcial[];
    /** Lo que leyó el OCR; null = no se pudo leer (no se decide por monto). */
    monto: number | null;
    lectura: LecturaDelComprobante;
    permiteAbonos: boolean;
    /**
     * Montos que valen como pago completo de cada cobro por el recargo de su
     * enlace de pago (id del cobro → montos). Ver `montosConRecargo`.
     */
    recargos?: Map<string, number[]>;
    /**
     * (H1, 2026-11-27) Lo que escribió la familia con el comprobante (pie, nota, textos de la ráfaga que hablan
     * del pago) y las personas de la familia sin cobros en la lista. Sin esto, 2a solo mira `lectura.texto`.
     */
    textos?: (string | null | undefined)[];
    /**
     * (Auditoría 7) TODO lo que la familia escribió en la ventana del comprobante (pie y textos de la ráfaga, SIN
     * filtrar por «habla de pago»): con esto se decide si el recordatorio vale y si hay un nombrado inequívoco. Sin
     * esto, se usa `textos`.
     */
    ventana?: (string | null | undefined)[];
    /** La nota del comprobante (OCR): solo para ver si nombra a alguien de la familia. */
    nota?: string | null;
    personasExtra?: PersonaDeLaFamilia[];
    /** (I-1/I-3) Clave de quien escribe y paga (`p:<parentId>`): no cuenta como «otra persona». */
    pagador?: string | null;
    /**
     * (2026-11-27, decisión del usuario) Cobros que se le RECORDARON a este teléfono en los últimos días (plantillas
     * de cobro, recordatorios, estado de cuenta: los salientes `cobro_*`), del más reciente al más viejo. (D1) Cuenta
     * solo un mensaje que cubría UN cobro y decía cobrar el monto del comprobante (`recordadoValido`).
     */
    recordados?: CobroRecordado[];
}): DecisionPorTexto {
    const { pendientes, parciales, monto, lectura } = e;
    const conRecargo = (p: PagoPendiente) => monto !== null && (e.recargos?.get(p.id) ?? []).includes(monto);
    const saldoDe = (p: CobroParcial) =>
        Math.max(Number(p.amount) - Number(p.amount_paid ?? 0) - Math.max(Number(p.early_payment_discount_applied ?? 0) || 0, 0), 0);
    const cita = lectura.texto ? ` («${lectura.texto}»)` : '';

    // 1. «Envío el saldo»: el parcial cuyo saldo es ese monto.
    if (monto !== null && lectura.saldo) {
        const parcial = parciales.filter((p) => saldoDe(p) === monto);
        if (parcial.length === 1) {
            const p = parcial[0];
            return {
                tipo: 'a_la_escuela',
                codigo: 'saldo_de_parcial',
                pagoId: p.id,
                resumen: `La familia mandó ${cop(monto)} como saldo de ${p.concept ?? 'un cobro'}${cita} ` +
                    `(abonado ${cop(Number(p.amount_paid ?? 0))} de ${cop(Number(p.amount))}). ` +
                    'Es un abono a un cobro parcial: aplíquenlo desde Pagos.',
                mensaje: `Recibí tu comprobante de *${cop(monto)}* para el saldo de *${p.concept ?? 'tu cobro'}* 📄 ` +
                    'Se lo paso a la escuela para que lo registre y te confirme.',
            };
        }
    }

    // 1·bis. (Monster 10-nov y 19-nov 2026: $150.000 + $150.000 de un cobro de $300.000, y la base quedó con UN abono)
    //     El monto es EXACTAMENTE el saldo de UN cobro ya abonado y no hay ningún cobro pendiente por ese valor: es
    //     el segundo abono del MISMO cobro, aunque la familia no escriba «saldo». Antes caía en «sin pendientes» y
    //     el camino de «ya registrado» lo cerraba por tener el mismo monto que el primer abono. Va a la escuela con
    //     el resumen: se SUMA a `amount_paid` del mismo cobro (no crea cobro nuevo ni recalcula el precio).
    if (monto !== null && !lectura.saldo && !pendientes.some((p) => montoCubreElCobro(p, monto))) {
        const delSaldo = parciales.filter((p) => saldoDe(p) > 0 && Math.abs(saldoDe(p) - monto) <= 1);
        if (delSaldo.length === 1) {
            const p = delSaldo[0];
            return {
                tipo: 'a_la_escuela',
                codigo: 'saldo_de_parcial',
                pagoId: p.id,
                resumen: `La familia mandó ${cop(monto)}${cita}: es justo el saldo de ${p.concept ?? 'un cobro'} ` +
                    `(abonado ${cop(Number(p.amount_paid ?? 0))} de ${cop(Number(p.amount))}). ` +
                    `Es otro abono del MISMO cobro: aplíquenlo desde Pagos para que se sume a lo abonado (${cop(Number(p.amount_paid ?? 0) + monto)}).`,
                mensaje: `Recibí tu comprobante de *${cop(monto)}* para completar *${p.concept ?? 'tu cobro'}* 📄 ` +
                    'Se lo paso a la escuela para que lo registre y te confirme.',
            };
        }
    }

    // 1a. MAYOR que el saldo de un cobro ya abonado y sin ningún pendiente que cuadre (Monster 2026-11-12, Shara:
    //     $145.000 sobre un cobro de $145.000 con $20.000 abonados). No se estampa ni se cierra con «ya registrado»:
    //     la escuela aplica el saldo y decide el excedente.
    if (monto !== null && !pendientes.some((p) => montoCubreElCobro(p, monto))) {
        const sobre = parciales.filter((p) => monto > saldoDe(p) && saldoDe(p) > 0);
        if (sobre.length === 1) {
            const p = sobre[0];
            return {
                tipo: 'a_la_escuela',
                codigo: 'excedente_de_parcial',
                pagoId: p.id,
                resumen: `La familia mandó ${cop(monto)}${cita}; ${p.concept ?? 'un cobro'} tiene un saldo de ${cop(saldoDe(p))} ` +
                    `(abonado ${cop(Number(p.amount_paid ?? 0))} de ${cop(Number(p.amount))}). Excede el saldo en ${cop(monto - saldoDe(p))}: ` +
                    'apliquen el saldo y decidan el excedente (saldo a favor o devolución).',
                mensaje: `Recibí tu comprobante de *${cop(monto)}* 📄 Tu cobro *${p.concept ?? ''}* tenía un saldo de *${cop(saldoDe(p))}*; ` +
                    'se lo paso a la escuela para que aplique el saldo y revise la diferencia.',
            };
        }
    }

    // Con pronto pago (descuento congelado en el cobro) la familia transfiere `amount − descuento`: también es «igual».
    const igual = (p: PagoPendiente) => montoCubreElCobro(p, monto);
    const cuadra = (p: PagoPendiente) => igual(p) || conRecargo(p);
    const porMes = lectura.meses.length
        ? pendientes.filter((p) => { const m = mesDePago(p); return m !== null && lectura.meses.includes(m); })
        : [];
    /**
     * (2026-11-27, decisión del usuario: NUNCA «el más antiguo» en silencio) Entre varios cobros posibles, el orden es:
     * (1) lo que la familia escribió (mes, persona, concepto), (2) lo que dice el comprobante, (3) el recordatorio al
     * que responde (`recordados`), (4) si nada lo aclara, se PREGUNTA con botones. Solo se aplica sin preguntar si hay
     * UN cobro que cuadra. Devuelve el recordado si es UNO entre `pool`.
     */
    // (Auditoría 7, decisión del coordinador: dejar de adivinar texto libre) Lo que escribió la familia en la VENTANA
    // (pie + todos los textos de la ráfaga, sin filtrar) y la nota del comprobante. Quien paga (`pagador`, o un perfil
    // sin cobros) no cuenta como persona nombrada.
    const personas = personasDeLosCobros(pendientes, e.personasExtra ?? []);
    const conCobros = personasConCobros(pendientes);
    const cuentaComoPersona = (k: string) => k !== e.pagador && !(k.startsWith('p:') && !conCobros.has(k));
    const ventana = [...new Set((e.ventana ?? e.textos ?? [lectura.texto])
        .map((t) => String(t ?? '').trim()).filter(Boolean))];
    // (R1, auditoría 8) Aquí el segundo nombre de un hijo también lo nombra («es de Camila» = María Camila).
    // (P10-1, auditoría 10) El segundo nombre solo nombra desde lo que ESCRIBIÓ la familia, nunca desde la nota del
    // banco: «CARLOS MORA» como titular no es «Juan Carlos». La nota nombra solo por nombre de pila.
    const nombresNota = nombresDePila([...ventana, e.nota], personas);
    const nombresEscritos = nombresDePila(ventana, personas, { segundoNombre: true });
    const nombres = {
        nombradas: new Set([...nombresNota.nombradas, ...nombresEscritos.nombradas]),
        dudoso: nombresNota.dudoso || nombresEscritos.dudoso,
    };
    const nombradas = new Set([...nombres.nombradas].filter(cuentaComoPersona));
    /** Todo lo que escribió la familia se entiende (solo vocabulario de pago, meses, montos y nombres de la familia). */
    const todoSeEntiende = ventana.every((t) => textoEntendido(t, personas));
    const mesesEscritos = [...new Set(ventana.flatMap((t) => mesesDelTexto(sinFechas(t), pendientes)))];
    const conceptosEscritos = conceptosDichos(ventana);
    const montosEscritos = montosEscritosEn(ventana);
    const deQuien = (p: PagoPendiente) => personaDelCobro(p);
    /** (D-A1) Los cobros DISTINTOS de `pool` con un recordatorio válido (de UN cobro y por el monto del comprobante). */
    const recordadosEn = (pool: PagoPendiente[]): PagoPendiente[] => {
        // (D1, auditoría 5) Un recordatorio cuenta SOLO si cubría UN cobro y lo que decía cobrar es lo que trae el
        // comprobante. El estado de cuenta y el recordatorio manual de Mapi agrupan varios cobros de la familia en
        // un mensaje (y guardaban solo el «líder», el más antiguo): eso no dice a cuál va un comprobante de uno.
        if (monto === null) return [];
        const out: PagoPendiente[] = [];
        for (const r of e.recordados ?? []) {
            if (!recordadoValido(r, monto)) continue;
            const p = pool.find((x) => x.id === r.id);
            if (p && !out.includes(p)) out.push(p);
        }
        return out;
    };
    /**
     * (Regla 4, auditoría 7) ¿Lo escrito AVALA el cobro recordado? Solo si la familia no escribió nada, o si lo que
     * escribió se entiende entero y nombra EXACTAMENTE ese cobro y nada más: ninguna otra persona (ni un nombre dudoso),
     * ningún otro mes, ningún otro concepto, ningún otro valor. Cualquier otra cosa → el recordatorio no decide.
     */
    const palabrasEscritas = ventana.flatMap((t) => planoDeNombre(t).split(' ').filter(Boolean));
    const palabrasDeLaNota = planoDeNombre(e.nota).split(' ').filter(Boolean);
    /**
     * (Auditoría 9, cierra «nota "Camila" sin texto vuelve al recordado Juan») La nota del comprobante trae una palabra
     * del nombre de OTRA persona del teléfono que NO está en el nombre del recordado ni en el de quien paga (pila,
     * segundo nombre o apellido): el recordatorio no se avala. A diferencia del texto, una palabra compartida con el
     * recordado o con el pagador («RUIZ» del titular que es papá de los dos) sí puede venir en la nota sin quitar el aval.
     */
    const notaNombraAOtro = (r: PagoPendiente): boolean => {
        if (!palabrasDeLaNota.length) return false;
        const propias = new Set(personas.filter((p) => p.clave === deQuien(r) || !cuentaComoPersona(p.clave))
            .flatMap((p) => palabrasDelNombre(p.nombre)));
        const deOtros = new Set(personas.filter((p) => p.clave !== deQuien(r) && cuentaComoPersona(p.clave))
            .flatMap((p) => palabrasDelNombre(p.nombre)).filter((w) => !palabraGenerica(w) && !propias.has(w)));
        return palabrasDeLaNota.some((w) => deOtros.has(w));
    };
    const avalaElRecordado = (r: PagoPendiente): boolean => {
        if (notaNombraAOtro(r)) return false;
        if (!ventana.length) return !nombres.dudoso && [...nombradas].every((k) => k === deQuien(r));
        if (!todoSeEntiende || nombres.dudoso) return false;
        // (R1, auditoría 8) Lo escrito se entiende SOLO con el vocabulario de un pago, el nombre del recordado y el de quien
        // paga. Cualquier palabra del nombre de OTRA persona (pila, segundo nombre o apellido, aunque el recordado también
        // lo tenga) ya no avala: «es de Camila» con María Camila y Juan no es el recordatorio de Juan.
        const delAval = personas.filter((p) => p.clave === deQuien(r) || !cuentaComoPersona(p.clave));
        if (!ventana.every((t) => textoEntendido(t, delAval))) return false;
        const ajenas = new Set(personas.filter((p) => p.clave !== deQuien(r) && cuentaComoPersona(p.clave))
            .flatMap((p) => palabrasDelNombre(p.nombre)).filter((w) => !palabraGenerica(w)));
        if (palabrasEscritas.some((w) => ajenas.has(w))) return false;
        // (R2, auditoría 8) «mi hija», «la niña», «el hermano» señalan a una persona sin nombrarla, y «de los 2», «ambos»
        // a varias: con dos o más personas con cobros no avalan a ninguna.
        // (M1, auditoría 9) Igual con un pronombre en lugar del nombre («es de él», «es de este») o varios cobros con
        // número («son 2 mensualidades») cuando el monto es de uno.
        if (conCobros.size >= 2 && (palabrasEscritas.some((w) => PALABRAS_DE_PARENTESCO.has(w)) || ventana.some(senalaAVarios)
            || ventana.some(senalaSinNombrar))) return false;
        if ([...nombradas].some((k) => k !== deQuien(r))) return false;
        const mes = mesDePago(r);
        if (mesesEscritos.some((m) => m !== mes)) return false;
        const concepto = conceptoDelCobroDicho(r);
        if ([...conceptosEscritos].some((c) => c !== concepto)) return false;
        return montosEscritos.every((m) => (monto !== null && Math.abs(m - monto) <= 1) || Math.abs(m - Number(r.amount)) <= 1);
    };
    /** La ÚNICA persona nombrada sin duda en un texto que se entiende entero; si no, null. */
    const nombradoSinDuda = (): string | null =>
        todoSeEntiende && !nombres.dudoso && nombradas.size === 1 ? [...nombradas][0] : null;
    /**
     * El recordatorio entre varios cobros posibles (`pool`). null = no hay recordatorio que cuente: sigue la regla de
     * siempre (preguntar). Si lo hay:
     *  - (D-A1) Dos o más cobros recordados (el job de vencimientos manda un mensaje POR cobro) no deciden nada.
     *  - (Regla 4) UNO decide solo si lo escrito lo avala (`avalaElRecordado`).
     *  - Si no lo avala: al nombrado solo si es inequívoco (una persona por su nombre de pila, texto entendido) y su
     *    ÚNICO cobro del pool (del mes escrito, si lo dijo) cuadra. Si no, se pregunta: entre los del nombrado si tiene
     *    varios; si no, entre los recordados o todo el pool.
     */
    const porRecordatorio = (pool: PagoPendiente[]):
        | { tipo: 'aplicar'; pago: PagoPendiente; motivo: 'recordatorio' | 'mes_del_texto' }
        | { tipo: 'preguntar'; opciones: PagoPendiente[] }
        | null => {
        const recordados = recordadosEn(pool);
        if (!recordados.length) return null;
        if (recordados.length === 1 && avalaElRecordado(recordados[0])) return { tipo: 'aplicar', pago: recordados[0], motivo: 'recordatorio' };
        const k = nombradoSinDuda();
        if (k) {
            const suyos = pool.filter((p) => deQuien(p) === k);
            const delMes = mesesEscritos.length ? suyos.filter((p) => mesesEscritos.includes(mesDePago(p) ?? -1)) : suyos;
            if (delMes.length === 1 && cuadra(delMes[0])) return { tipo: 'aplicar', pago: delMes[0], motivo: 'mes_del_texto' };
            if (suyos.length >= 2) return { tipo: 'preguntar', opciones: porVencimiento(suyos).slice(0, 5) };
        }
        return { tipo: 'preguntar', opciones: porVencimiento(recordados.length >= 2 ? recordados : pool).slice(0, 5) };
    };

    // 1b. El monto es el del enlace de pago de UN cobro (cobro + recargo
    //     online, aunque hoy la escuela tenga otro %): pago completo de ese.
    if (monto !== null && !pendientes.some(igual)) {
        const porRecargo = pendientes.filter(conRecargo);
        if (porRecargo.length === 1) return { tipo: 'aplicar', pago: porRecargo[0], motivo: 'recargo' };
        if (porRecargo.length > 1) {
            const delMes = porRecargo.filter((p) => porMes.includes(p));
            if (delMes.length === 1) return { tipo: 'aplicar', pago: delMes[0], motivo: 'recargo' };
            const r = porRecordatorio(porRecargo);
            if (r?.tipo === 'aplicar') return { tipo: 'aplicar', pago: r.pago, motivo: r.motivo === 'recordatorio' ? 'recordatorio' : 'recargo' };
            return { tipo: 'preguntar', opciones: r?.tipo === 'preguntar' ? r.opciones : porVencimiento(porRecargo).slice(0, 5) };
        }
    }

    // 2. No cuadra con nada y la escuela no recibe abonos: no en silencio.
    const algoCuadra = monto === null
        || pendientes.some(cuadra)
        || algunaSumaDa(pendientes, monto)
        || parciales.some((p) => saldoDe(p) === monto);
    // 2a. MAYOR que el cobro al que va (el del mes que dice, el único, o el más
    //     antiguo del mismo deportista). Una suma exacta de varios cobros ya
    //     «cuadra» y la reparte quien llama.
    //
    //     (H1, Monster 2026-11-18) El sobrante NUNCA se aplica solo si lo escrito
    //     nombra a otra persona o a otro concepto/mes, si hay cobros de más de una
    //     persona, o si la diferencia es la mitad del cobro o más (un pago de
    //     varios meses, de dos hermanos, o de otra cosa: $205.000 sobre un torneo
    //     de $85.000 eran la mensualidad y las camisetas de la hija). Va a la
    //     escuela con el resumen; a la familia, solo «recibido».
    if (!algoCuadra && pendientes.length && monto !== null) {
        const pool = porMes.length ? porMes : pendientes;
        // (2026-11-27) Sin «el más antiguo»: con varios posibles, el recordado; si no, se pregunta. (D-A1/D-A2) Varios
        // recordados, o lo escrito nombra a otra persona: se pregunta (un sobrante nunca va al nombrado sin cuadrar).
        const porRec = pool.length > 1 ? porRecordatorio(pool) : null;
        if (porRec?.tipo === 'preguntar') return porRec;
        const recordado = porRec?.tipo === 'aplicar' && porRec.motivo === 'recordatorio' ? porRec.pago : null;
        if (pool.length > 1 && !recordado && pool.every((p) => monto > Number(p.amount))) {
            return { tipo: 'preguntar', opciones: porVencimiento(pool).slice(0, 5) };
        }
        const destino = pool.length === 1 ? pool[0] : recordado;
        if (destino && monto > Number(destino.amount)) {
            const excedente = monto - Number(destino.amount);
            const dudoso = revisarDestino({
                destinos: [destino], pendientes, monto, excedente: true, personasExtra: e.personasExtra, pagador: e.pagador,
                textos: e.textos ?? [lectura.texto],
            });
            const grande = excedente * 2 >= Number(destino.amount);
            if (dudoso || grande) {
                return {
                    tipo: 'a_la_escuela',
                    codigo: 'destino_dudoso',
                    pagoId: destino.id,
                    resumen: dudoso
                        ? `${dudoso.codigo}: ${dudoso.resumen}`
                        : `excedente: la familia mandó ${cop(monto)}${cita} y el cobro que tocaba es ${describirPago(destino)}: ` +
                            `sobran ${cop(excedente)} (la mitad del cobro o más; puede ser de varios meses, de otra persona o de otro concepto). ` +
                            'No se aplicó: revisen a qué corresponde.',
                    mensaje: textoRecibidoALaEscuela(monto),
                };
            }
            return { tipo: 'aplicar', pago: destino, motivo: 'excedente', excedente };
        }
    }

    if (!algoCuadra && !e.permiteAbonos && pendientes.length) {
        const pool = porMes.length ? porMes : pendientes;
        if (pool.length > 1) return { tipo: 'preguntar', opciones: porVencimiento(pool).slice(0, 5) };
        const p = pool[0];
        return {
            tipo: 'a_la_escuela',
            codigo: 'monto_no_cuadra',
            pagoId: p.id,
            resumen: `La familia mandó un comprobante de ${cop(monto as number)}${cita} y no cuadra con ` +
                `ningún cobro pendiente (${describirPago(p)}). La escuela no recibe abonos: ` +
                'revisen a qué corresponde antes de aplicarlo.',
            mensaje: `Recibí tu comprobante de *${cop(monto as number)}* 📄 No coincide con el valor de ` +
                `*${describirPago(p)}*, así que se lo paso a la escuela para que lo revise y te confirme.`,
        };
    }

    // 3a. El texto dice el mes y ese cobro cuadra (o la escuela recibe abonos y el monto es MENOR: un abono). Un
    //     monto que es la suma de varios cobros no es un abono de uno («Mensualidad noviembre 145000 / Star vivo
    //     110.000 / Mensualidad 125.000» = $380.000): lo reparte la combinación.
    if (porMes.length === 1 && (cuadra(porMes[0])
        || (e.permiteAbonos && (monto === null || monto < Number(porMes[0].amount)) && !(monto !== null && algunaSumaDa(pendientes, monto))))) {
        return { tipo: 'aplicar', pago: porMes[0], motivo: 'mes_del_texto' };
    }

    // 3b. Varios del mismo monto: el mes del texto; si no, el recordatorio al que responde; si no, se PREGUNTA
    //     (2026-11-27: nunca «el más antiguo» en silencio — #35, 75, 90, 237, 250, 318 del modo sombra: el más viejo
    //     ya se había pagado por fuera y la plata quedó en el mes equivocado).
    const exactos = pendientes.filter(igual);
    if (exactos.length > 1) {
        const delMes = exactos.filter((p) => porMes.includes(p));
        if (delMes.length === 1) return { tipo: 'aplicar', pago: delMes[0], motivo: 'mes_del_texto' };
        // Lo que escribió: el CONCEPTO («estamos pagando la mensualidad», no la clínica del mismo valor).
        const dichos = conceptosDichos((e.textos ?? [lectura.texto]).map((t) => (t ? sinLoNegado(String(t)) : t)));
        const delConcepto = dichos.size ? (delMes.length > 1 ? delMes : exactos).filter((p) => {
            const c = conceptoDelCobroDicho(p);
            return !!c && dichos.has(c);
        }) : [];
        if (delConcepto.length === 1) return { tipo: 'aplicar', pago: delConcepto[0], motivo: 'mes_del_texto' };
        const porRec = porRecordatorio(delMes.length > 1 ? delMes : exactos);
        if (porRec) return porRec;
        if (elMasAntiguoDelMismoDeportista(exactos)) return { tipo: 'preguntar', opciones: porVencimiento(delMes.length > 1 ? delMes : exactos).slice(0, 5) };
    }
    // 3c. (Decisión 2026-11-27) UN cobro cuadra por el monto pero el deportista NO está al día: tiene otra
    //     mensualidad abierta y la familia no dijo el mes («pago de mensualidad»). Si el recordado es ese cobro, va;
    //     si no, se pregunta de qué mes. Al día (una sola mensualidad abierta) se aplica como siempre.
    if (exactos.length === 1 && !porMes.length) {
        const unico = exactos[0];
        const esMensualidad = (p: PagoPendiente) => categoriaDelCobro({ payment_category: p.categoria ?? null, concept: p.concept, due_date: p.due_date }) === 'mensualidad';
        const deudor = (p: PagoPendiente) => p.child_id ?? p.persona ?? p.atleta ?? '';
        const otrasDelMismo = esMensualidad(unico) && deudor(unico)
            ? pendientes.filter((p) => p.id !== unico.id && esMensualidad(p) && deudor(p) === deudor(unico))
            : [];
        // (D-A1, regla 4) El recordatorio confirma el mes solo si es el ÚNICO cobro recordado, es este, y lo escrito lo avala.
        const recordadosTodos = recordadosEn(pendientes);
        const confirma = recordadosTodos.length === 1 && recordadosTodos[0] === unico && avalaElRecordado(unico);
        if (otrasDelMismo.length && !confirma) {
            return { tipo: 'preguntar', opciones: porVencimiento([unico, ...otrasDelMismo]).slice(0, 5) };
        }
    }
    return null;
}

/**
 * LA regla «el más antiguo» (la de la escuela, 2026-09-15): entre varios
 * cobros del MISMO deportista, el de vencimiento más viejo. De deportistas
 * distintos (o sin saber de quién son) no se adivina: null. La usan el worker
 * (`decidirCobroPorTexto`) y la recuperación (`decidirRecuperacion`). Pura.
 */
export function elMasAntiguoDelMismoDeportista(cobros: PagoPendiente[]): PagoPendiente | null {
    if (cobros.length === 0) return null;
    const deportistas = new Set(cobros.map((p) => p.child_id ?? p.atleta ?? ''));
    if (deportistas.size !== 1 || deportistas.has('')) return null;
    return [...cobros].sort((a, b) => String(a.due_date ?? '9999').localeCompare(String(b.due_date ?? '9999')))[0];
}

/**
 * Montos que valen como pago COMPLETO de un cobro por el recargo de su enlace
 * de pago: el `gross_amount` del enlace, y el cobro × (1 + fee_pct del ENLACE).
 * El % es el del enlace con que se creó, no el vigente de la escuela: un link
 * viejo del 5 % sigue vivo aunque hoy la escuela cobre 0 %. Sin el monto del
 * cobro mismo. Pura.
 *
 * Mora (2026-10-14): `apply_late_fees()` SUMA el recargo por mora a
 * `payments.amount`. Un enlace creado ANTES de la mora congeló la base vieja,
 * y su `gross_amount` (o base × (1 + fee)) es menos de lo que hoy se debe: un
 * comprobante por ese valor NO es pago completo. Por eso lo derivado del
 * enlace (gross y base × fee) solo vale si `base_amount` es el saldo ACTUAL
 * del cobro (`montoCobro − pagado`, tolerancia 1). Un enlace sin base o con
 * otra base aporta solo el cobro actual × (1 + su fee).
 */
export function montosConRecargo(
    montoCobro: number,
    enlaces: { gross_amount: number | string | null; base_amount?: number | string | null; fee_pct: number | string | null }[],
    /** Lo ya cubierto del cobro: `amount_paid` + descuento por pronto pago. */
    pagado = 0,
): number[] {
    const out = new Set<number>();
    const saldo = montoCobro - (Number.isFinite(Number(pagado)) ? Number(pagado) : 0);
    for (const l of enlaces) {
        const base = l.base_amount === null || l.base_amount === undefined ? NaN : Number(l.base_amount);
        const vigente = Number.isFinite(base) && Math.abs(base - saldo) <= 1;
        const fee = Number(l.fee_pct);
        if (vigente) {
            const gross = l.gross_amount === null ? NaN : Number(l.gross_amount);
            if (Number.isFinite(gross) && gross > montoCobro) out.add(Math.round(gross));
            if (Number.isFinite(fee) && fee > 0) out.add(Math.round(base * (1 + fee / 100)));
        }
        if (Number.isFinite(fee) && fee > 0) out.add(Math.round(montoCobro * (1 + fee / 100)));
    }
    out.delete(montoCobro);
    return [...out];
}
