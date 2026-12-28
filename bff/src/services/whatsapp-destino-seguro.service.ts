/**
 * whatsapp-destino-seguro — el último control antes de estampar un comprobante
 * en UN cobro (o en una combinación) sin preguntarle a nadie.
 *
 * Caso real (Monster, 2026-11-18): una mamá con dos perfiles en el mismo
 * teléfono (deportista adulta + acudiente; su hija Sara Valentina sin cuenta)
 * mandó una foto de $205.000 y un minuto después «Sara Valentina … mensualidad
 * y camisetas». El bot dejó el comprobante en el TORNEO de la mamá y le prometió
 * $120.000 de saldo a favor. Auditoría de los 391 comprobantes reales
 * (2026-11-27): vuelos, seguro, perfeccionamiento, torneo, uniforme y matrícula
 * terminaron en la mensualidad; el mes que nombraba el texto se ignoró y se
 * aplicó al más antiguo; «Yenny» (la mamá) fue a la hija; «Ana María» a Jhony.
 *
 * Regla: si lo que la familia ESCRIBIÓ con el comprobante (pie, nota del
 * comprobante, textos de la ráfaga que hablan del pago) contradice el cobro
 * elegido, no se aplica en silencio: va a la escuela con el resumen de lo que
 * dijo la familia y la propuesta, y a la familia solo «recibido».
 *
 *  - `otra_persona`: nombra a alguien de la familia que NO es el dueño del cobro.
 *  - `otro_concepto` / `concepto_mixto`: nombra un concepto (mensualidad, torneo,
 *    uniforme/camisetas, clínica, vacacional, matrícula, seguro, viaje/vuelos…)
 *    que el cobro elegido no es, o varios conceptos y el destino cubre uno solo.
 *  - `otro_mes`: nombra mes(es) y el cobro elegido es de otro mes, o nombra
 *    varios meses y se iba a aplicar a uno solo.
 *  - `varias_personas` (solo con `excedente`): el sobrante nunca se le acredita
 *    a una persona cuando hay cobros de dos o más.
 *
 * Todo puro: quien llama trae los textos y los cobros.
 */

import { normalizarFrase } from './whatsapp-reglas-turno';
import { conceptoDePago, conceptosNombrados, nombraMensualidad, sinLoNegado, MOTIVO_DE_OTRO_CONCEPTO, type OtroConcepto } from './whatsapp-otro-concepto.service';

export { sinLoNegado };
import { describirPago, type PagoPendiente } from './whatsapp-receipt-matching.service';
import { mesDePago, mesesDelTexto } from './whatsapp-eleccion-de-pago.service';
import { categoriaDelCobro } from './tipo-de-cobro';

/** Concepto que puede nombrar la familia: la mensualidad o uno de los «otros». */
export type ConceptoDicho = 'mensualidad' | OtroConcepto;

export type CodigoDestinoDudoso = 'otra_persona' | 'otro_concepto' | 'concepto_mixto' | 'otro_mes' | 'varios_meses' | 'varias_personas';

export interface DestinoDudoso {
    codigo: CodigoDestinoDudoso;
    /** Para la escuela (va al `error_message` de la fila, la bandeja lo muestra). */
    resumen: string;
}

/** Una persona que la familia puede nombrar y que no tiene cobros en la lista (opcional). */
export interface PersonaDeLaFamilia { clave: string; nombre: string }

const CONECTORES = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'san', 'santa']);
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MESES_SET = new Set([...MESES, 'setiembre']);

const plano = (s: string | null | undefined) => normalizarFrase(s);
const palabras = (nombre: string | null | undefined) =>
    [...new Set(plano(nombre).split(' ').filter((w) => w.length >= 3 && !CONECTORES.has(w)))];
const cop = (n: number) => `$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(n)}`;
const cita = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 160);

/**
 * (M-11, 2026-11-27) El texto sin las fechas de un día («el 2 de diciembre», «3 dic», «02 de diciembre de 2026»): «pago
 * de noviembre realizado el 2 de diciembre» habla de noviembre, no de diciembre. Pura.
 */
export function sinFechas(texto: string): string {
    return String(texto ?? '').replace(FECHA_DE_UN_DIA, ' ');
}
const FECHA_DE_UN_DIA = /\b\d{1,2}\s*(?:de\s+|del\s+|-|\/)?\s*(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sept?|oct|nov|dic)\b(?:\s*(?:de|del)?\s*\d{4})?/gi;

/**
 * La persona dueña de un cobro: `persona` si quien armó la lista la puso
 * (c:<child>, u:<ficha>, p:<perfil>), si no por el hijo o por el nombre. Un
 * cobro sin hijo ni nombre es del perfil identificado (`propio`). Pura.
 */
export function personaDelCobro(p: PagoPendiente): string {
    if (p.persona) return p.persona;
    if (p.child_id) return `c:${p.child_id}`;
    if (p.atleta && plano(p.atleta)) return `n:${plano(p.atleta)}`;
    return 'propio';
}

/** Personas distintas con cobros en la lista. Pura. */
export function personasConCobros(pendientes: PagoPendiente[]): Set<string> {
    return new Set(pendientes.map(personaDelCobro));
}

/**
 * Las personas (de la lista) que nombran los textos. Cuenta el nombre de pila
 * con otra palabra del nombre, o una palabra del nombre (≥ 4 letras, que no es
 * un mes) que solo tiene esa persona dentro de la familia. Pura.
 */
export function personasNombradas(textos: (string | null | undefined)[], personas: PersonaDeLaFamilia[]): Set<string> {
    const t = ` ${plano(textos.filter(Boolean).join(' · '))} `;
    const out = new Set<string>();
    if (t.trim().length < 3) return out;
    const unicas = new Map<string, Set<string>>();
    for (const p of personas) for (const w of palabras(p.nombre)) {
        if (!unicas.has(w)) unicas.set(w, new Set());
        unicas.get(w)!.add(p.clave);
    }
    for (const p of personas) {
        const ws = palabras(p.nombre);
        if (!ws.length) continue;
        const escritas = ws.filter((w) => t.includes(` ${w} `));
        if (!escritas.length) continue;
        const dePila = escritas.includes(ws[0]) && escritas.length >= 2;
        const propia = escritas.some((w) => w.length >= 4 && !MESES_SET.has(w) && (unicas.get(w)?.size ?? 0) === 1
            && (w === ws[0] || (ws.length >= 4 && w === ws[1])));
        if (dePila || propia) out.add(p.clave);
    }
    return out;
}

/** Los conceptos que nombran los textos (todos, no solo el primero). Pura. */
export function conceptosDichos(textos: (string | null | undefined)[]): Set<ConceptoDicho> {
    const out = new Set<ConceptoDicho>();
    for (const t of textos) {
        if (!t || !String(t).trim()) continue;
        if (nombraMensualidad(t)) out.add('mensualidad');
        for (const c of conceptosNombrados(t)) out.add(c);
    }
    return out;
}

/** El concepto de un cobro en el mismo vocabulario. Pura. */
export function conceptoDelCobroDicho(p: PagoPendiente): ConceptoDicho | null {
    const c = conceptoDePago(p);
    if (c) return c;
    const cat = categoriaDelCobro({ payment_category: p.categoria ?? null, concept: p.concept, due_date: p.due_date });
    return cat === 'mensualidad' ? 'mensualidad' : null;
}

/** Las personas de la lista con su nombre (para buscarlas en el texto). Pura. */
export function personasDeLosCobros(pendientes: PagoPendiente[], extra: PersonaDeLaFamilia[] = []): PersonaDeLaFamilia[] {
    const m = new Map<string, string>();
    for (const p of pendientes) {
        const k = personaDelCobro(p);
        if (p.atleta && !m.has(k)) m.set(k, p.atleta);
    }
    for (const e of extra) if (e.nombre && !m.has(e.clave)) m.set(e.clave, e.nombre);
    return [...m.entries()].map(([clave, nombre]) => ({ clave, nombre }));
}

/**
 * ¿Lo escrito contradice el destino? null = no contradice (se puede aplicar).
 * `destinos`: el cobro elegido (y los que cubre la misma transferencia). Pura.
 */
export function revisarDestino(e: {
    destinos: PagoPendiente[];
    pendientes: PagoPendiente[];
    /** Pie, nota del comprobante y textos de la ráfaga que hablan del pago. */
    textos: (string | null | undefined)[];
    monto: number | null;
    /** Personas de la familia sin cobros en la lista (fichas del teléfono, el perfil). */
    personasExtra?: PersonaDeLaFamilia[];
    /** El comprobante NO cuadra con el destino (mayor: lo de más quedaría a favor de alguien; o menor: abono). */
    excedente?: boolean;
    /**
     * (I-1/I-3, 2026-11-27) Clave de quien escribe y paga (el perfil identificado, `p:<parentId>`). Sus cobros sin
     * persona (`propio`) son suyos. Quien PAGA no es «otra persona»: «Hola soy María, pago de Sofía» o el titular
     * en la nota del comprobante no frenan el cobro de Sofía.
     */
    pagador?: string | null;
    /** La nota del comprobante (lo que leyó el OCR del banco): ahí el nombre del titular que paga es lo normal. */
    nota?: string | null;
}): DestinoDudoso | null {
    const crudos = e.textos.filter((t): t is string => !!t && !!String(t).trim());
    // «no estamos pagando la clínica, estamos pagando la mensualidad»: lo negado no cuenta. (D5, auditoría 5) Los
    // montos se juntan ANTES: `sinLoNegado` parte por el punto y «125.000» quedaba en «125» y «000».
    const textos = crudos.map(conMontosJuntos).map(sinLoNegado).filter((t) => t.trim());
    const destinos = e.destinos;
    if (!destinos.length) return null;
    const dicho = crudos.length ? `«${cita(crudos.join(' · '))}»` : '(sin texto)';
    const monto = e.monto !== null ? cop(e.monto) : 'monto sin leer';
    const lista = destinos.map((d) => describirPago(d)).join(' + ');

    // Personas con cobros abiertos en la lista. `propio` (cobro sin hijo ni nombre) es de quien paga.
    const clave = (k: string) => (k === 'propio' && e.pagador ? e.pagador : k);
    const conCobros = new Set([...personasConCobros(e.pendientes.concat(destinos))].map(clave));
    const deLosDestinos = new Set(destinos.map((d) => clave(personaDelCobro(d))));
    /**
     * (I-1/I-3) Un perfil (`p:`) sin cobros abiertos en la lista es quien escribe o paga (la acudiente, el titular de
     * la cuenta en la nota del comprobante), no un beneficiario: nombrarlo no es nombrar a «otra persona».
     */
    const esQuienPaga = (k: string) => k.startsWith('p:') && !conCobros.has(k);

    // (a) Otra persona.
    if (textos.length) {
        const personas = personasDeLosCobros(e.pendientes.concat(destinos), e.personasExtra ?? [])
            .map((p) => ({ ...p, clave: clave(p.clave) }));
        const nombradas = personasNombradas(textos, personas);
        // El nombre de quien paga se ignora si el texto TAMBIÉN nombra al dueño del cobro («Hola soy María, pago de
        // Sofía») o si solo aparece en la nota del banco (el titular de la cuenta). Escrito SOLO por la familia y sin
        // nombrar a nadie más («Yenny», y el cobro era de la hija) sigue siendo dudoso: puede ser un pago suyo.
        const notaPlana = e.nota ? sinLoNegado(e.nota) : null;
        const nombradasPorLaFamilia = personasNombradas(textos.filter((t) => t !== notaPlana), personas);
        const nombraAlDestino = [...nombradas].some((k) => deLosDestinos.has(k));
        // (Sombra #200/#201 Illera, 2026-11-27) «pago de octubre de Ariana y Matias»: un comprobante por hermano, cada uno
        // por el monto EXACTO de su cobro. Nombrar también al hermano (que tiene su propio cobro abierto en la lista) no
        // es «otra persona» si el texto nombra al dueño del destino y el monto es justo el de ese cobro (no la suma).
        const totalDestinos = destinos.reduce((s, d) => s + (Number(d.amount) || 0), 0);
        const montoExacto = e.monto !== null && Math.abs(e.monto - totalDestinos) <= 1;
        const hermanoNombradoJunto = (k: string) => nombraAlDestino && montoExacto && conCobros.has(k);
        const otras = [...nombradas].filter((k) => !deLosDestinos.has(k)
            && !(esQuienPaga(k) && (nombraAlDestino || !nombradasPorLaFamilia.has(k)))
            && !hermanoNombradoJunto(k));
        if (otras.length) {
            const quien = otras.map((k) => personas.find((p) => p.clave === k)?.nombre ?? k).join(' y ');
            return {
                codigo: 'otra_persona',
                resumen: `La familia mandó ${monto} y escribió ${dicho}: nombra a ${quien}, pero el cobro que tocaba era ${lista}. ` +
                    'No se aplicó: revisen de quién es y aplíquenlo al cobro correcto.',
            };
        }
    }

    // (Decisión 2026-11-27, «organizar»: «Mensualidad noviembre 145000 / Star vivo 110.000 / Mensualidad 125.000») La
    // familia escribió el valor de CADA cobro del reparto: ya dijo qué va a cada uno. Persona (arriba) sí se revisa;
    // concepto, mes y varios meses no.
    // (D5, auditoría 5) El atajo salta SOLO el control de concepto: el de mes (y el de varios meses) corre igual.
    // «diciembre 145000 y enero 145000» con octubre y noviembre abiertos no es un reparto en octubre y noviembre.
    const escritos = montosEscritosEn(textos);
    const valoresDichos = destinos.length > 1 && destinos.every((d) => escritos.some((m) => Math.abs(m - Number(d.amount)) <= 1));

    // (b) Otro concepto, o varios conceptos y el destino cubre uno solo.
    const conceptos = valoresDichos ? new Set<ConceptoDicho>() : conceptosDichos(textos);
    if (conceptos.size) {
        const delDestino = new Set(destinos.map(conceptoDelCobroDicho).filter((c): c is ConceptoDicho => !!c));
        const faltan = [...conceptos].filter((c) => !delDestino.has(c));
        if (faltan.length) {
            const mixto = conceptos.size > 1;
            return {
                codigo: mixto ? 'concepto_mixto' : 'otro_concepto',
                resumen: `La familia mandó ${monto} y escribió ${dicho}: habla de ${[...conceptos].join(' y ')}, ` +
                    `pero el cobro que tocaba era ${lista}. No se aplicó: ` +
                    (mixto ? 'repártanlo entre los cobros de esos conceptos (o créenlos) y apliquen.' : 'regístrenlo en el cobro de ese concepto.'),
            };
        }
    }

    // (c) Mes(es) nombrados. (M-11) Una FECHA («realizado el 2 de diciembre») no es el mes que se paga.
    const meses = [...new Set(textos.map(sinFechas).flatMap((t) => mesesDelTexto(t, e.pendientes.concat(destinos))))];
    if (meses.length) {
        const mensualidades = destinos.filter((d) => conceptoDelCobroDicho(d) === 'mensualidad');
        if (mensualidades.length) {
            const delDestino = mensualidades.map(mesDePago).filter((m): m is number => m !== null);
            const fuera = delDestino.filter((m) => !meses.includes(m));
            const sinCubrir = meses.filter((m) => !delDestino.includes(m));
            if (fuera.length || sinCubrir.length) {
                const nombres = meses.map((m) => MESES[m - 1]).join(', ');
                return {
                    codigo: 'otro_mes',
                    resumen: `La familia mandó ${monto} y escribió ${dicho}: nombra ${nombres}, pero el cobro que tocaba era ${lista}. ` +
                        'No se aplicó al más antiguo: revisen los meses que dice y aplíquenlo (o repártanlo) ahí.',
                };
            }
        }
    }

    // (C29) Una transferencia por VARIOS meses del mismo deportista (pago adelantado): no se reparte sola.
    const porPersona = new Map<string, number>();
    for (const d of destinos) if (conceptoDelCobroDicho(d) === 'mensualidad') {
        const k = personaDelCobro(d);
        porPersona.set(k, (porPersona.get(k) ?? 0) + 1);
    }
    // (Decisión 2026-11-27) Si la familia nombró esos meses («octubre y noviembre»), ya dijo cómo se reparte.
    const mesesDeLosDestinos = destinos.filter((d) => conceptoDelCobroDicho(d) === 'mensualidad').map(mesDePago).filter((m): m is number => m !== null);
    const mesesNombradosCubren = meses.length > 0 && mesesDeLosDestinos.every((m) => meses.includes(m));
    if (!mesesNombradosCubren && [...porPersona.values()].some((n) => n > 1)) {
        return {
            codigo: 'varios_meses',
            resumen: `La familia mandó ${monto}${textos.length ? ` y escribió ${dicho}` : ''}: es la suma de varios meses del mismo deportista (${lista}). ` +
                'Propuesta → repartirlo entre esos meses. No se aplicó solo.',
        };
    }

    // (d) Sobrante (o monto que no cuadra) y OTRA persona con cobros abiertos, distinta del deportista del cobro
    // destino: nunca a favor de una sola por defecto. (I-1, 2026-11-27) Solo cuentan las personas CON cobros abiertos:
    // la acudiente identificada o una ficha del teléfono sin cobros no son «otra persona» (antes, `{c:hijo, p:mamá}`
    // contaban 2 y todo excedente o abono de una familia con acudiente iba a la bandeja).
    const otrasConCobros = [...conCobros].filter((k) => !deLosDestinos.has(k));
    if (e.excedente && otrasConCobros.length) {
        const totalDestino = destinos.reduce((s, d) => s + (Number(d.amount) || 0), 0);
        const menor = e.monto !== null && totalDestino > 0 && e.monto < totalDestino;
        return {
            codigo: 'varias_personas',
            resumen: `La familia mandó ${monto}${textos.length ? ` y escribió ${dicho}` : ''}: ` +
                (menor ? `es menos que ${lista} (puede ser un abono)` : `es más que ${lista}`) +
                ' y hay cobros de varias personas. ' +
                (menor ? 'No se aplicó: revisen de quién es ese pago.' : 'No se aplicó: revisen a quién corresponde la diferencia.'),
        };
    }
    return null;
}

/**
 * (D5, auditoría 5) Junta los separadores de miles y lee «k»/«mil»: «125.000», «125,000», «125 000», «125k» y «125 mil»
 * quedan «125000». No toca fechas («10.11.2026»: grupos de dos) ni años. Pura.
 */
export function conMontosJuntos(texto: string): string {
    return String(texto ?? '')
        .replace(/(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+|\d{1,3}(?: \d{3})+)(?![\d]|[.,]\d)/g, (x) => x.replace(/[ .,]/g, ''))
        .replace(/(?<![\d.,])(\d{1,3})\s?(?:k|mil)\b/gi, (_x, n: string) => `${Number(n) * 1000}`);
}

/** Los valores que escribió la familia («145000», «110.000», «$125.000», «125 000», «125k», «125 mil»): ≥ $1.000. Pura. */
export function montosEscritosEn(textos: (string | null | undefined)[]): number[] {
    const out: number[] = [];
    for (const t0 of textos) {
        const t = conMontosJuntos(String(t0 ?? ''));
        for (const m of String(t ?? '').matchAll(/\$?\s?(\d{1,3}(?:[.,]\d{3})+|\d{4,7})(?![\d.,]*\d)/g)) {
            const n = Number(m[1].replace(/[.,]/g, ''));
            if (n >= 1000 && !(n >= 1900 && n <= 2100 && !/[.,]/.test(m[1]))) out.push(n);
        }
    }
    return out;
}

/** Lo único que se le dice a la familia cuando el destino es dudoso: recibido. Pura. */
export function textoRecibidoALaEscuela(monto: number | null): string {
    return `Recibí tu comprobante${monto !== null ? ` de *${cop(monto)}*` : ''} 📄 ` +
        'Se lo paso a la escuela para que lo revise con lo que me escribiste y te confirme por aquí.';
}

/**
 * (Punto 13) ¿Lo que escribió la familia contradice los cobros que se iban a crear? Pura. Contradice si nombra un
 * concepto que ninguno de esos cobros es (incluida la mensualidad), o si nombra conceptos y alguno de los que se
 * crearían no está entre ellos. Sin texto con concepto: no contradice.
 */
export function cobroCreadoContradiceLoEscrito(precios: { motivo: string }[], textos: (string | null | undefined)[]): boolean {
    const dichos = [...conceptosDichos(textos)];
    if (!dichos.length) return false;
    const motivoDe = (c: string): string | null => (c === 'mensualidad' ? 'mensualidad'
        : (MOTIVO_DE_OTRO_CONCEPTO as Record<string, string | null>)[c] ?? null);
    const motivosDichos = new Set(dichos.map(motivoDe));
    if (dichos.some((c) => !precios.some((p) => p.motivo === motivoDe(c)))) return true;
    return precios.some((p) => !motivosDichos.has(p.motivo));
}

/** Lo que devuelve `wa_identify_by_phone` en `identidades` desde 20261127130507 (todo opcional: tolerante). */
export interface IdentidadesRpc {
    perfiles?: { id?: string; nombre?: string | null }[];
    hijos?: { id?: string; nombre?: string | null }[];
    fichas?: { id?: string; nombre?: string | null }[];
    llaves?: { parent_ids?: string[]; child_ids?: string[]; unregistered_ids?: string[] };
    varias_identidades?: boolean;
}
/** Suma a lo armado por teléfono lo que trae la RPC (`identidades.llaves` y nombres). Pura; muta `ids`. */
export function sumarIdentidadesDeLaRpc(
    ids: { otrosPerfiles: string[]; childIds: string[]; unregisteredIds: string[]; nombres: Map<string, string> },
    rpc: IdentidadesRpc | null | undefined, parentId: string | null,
): void {
    if (!rpc || typeof rpc !== 'object') return;
    const lista = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string' && !!v) : []);
    const ll = rpc.llaves ?? {};
    for (const id of lista(ll.parent_ids)) if (id !== parentId && !ids.otrosPerfiles.includes(id)) ids.otrosPerfiles.push(id);
    for (const id of lista(ll.child_ids)) if (!ids.childIds.includes(id)) ids.childIds.push(id);
    for (const id of lista(ll.unregistered_ids)) if (!ids.unregisteredIds.includes(id)) ids.unregisteredIds.push(id);
    const nombrar = (pref: string, xs: unknown) => {
        for (const x of (Array.isArray(xs) ? xs : []) as { id?: string; nombre?: string | null }[]) {
            if (x?.id && x.nombre && !ids.nombres.has(`${pref}${x.id}`)) ids.nombres.set(`${pref}${x.id}`, String(x.nombre));
        }
    };
    nombrar('p:', rpc.perfiles);
    nombrar('c:', rpc.hijos);
    nombrar('u:', rpc.fichas);
}

