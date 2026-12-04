/**
 * Batería F6 — formas de entrada y salida de la IA (spec §9b), como tacticalAiShapes.
 *
 * Lógica PURA: prompts, esquemas JSON para el modelo, validación (zod) de lo que
 * responde —dato NO confiable— y anonimización del análisis (§9b.3: a la IA nunca le
 * llegan nombres, documentos ni teléfonos; solo edad, sexo, posición, categoría,
 * valores y niveles, con ids temporales d1..dN que el BFF traduce de vuelta).
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';

/** Sube cuando cambian los prompts o los esquemas: invalida la caché. */
export const VERSION_PROMPTS = 'bateria-ia-v1';

export const CALCULOS = ['aciertos', 'calidad_ponderada', 'repeticiones', 'mejor_intento', 'medida', 'diferencia'] as const;
export type Calculo = (typeof CALCULOS)[number];
const GRUPOS = ['tecnica', 'fisica', 'medida'] as const;
const UNIDADES = ['%', 'rep', 'cm', 's', 'kg', 'm'] as const;
export const MARCAS = ['leido', 'propuesto', 'dudoso'] as const;
export type Marca = (typeof MARCAS)[number];

export const DUDA_SIN_CALCULO = 'Prueba sin cálculo automático: se anota el número';

export class SalidaInvalidaError extends Error {
    constructor(public code: 'json_invalido' | 'forma_invalida' | 'sin_contenido', msg: string) {
        super(msg);
        this.name = 'SalidaInvalidaError';
    }
}

export function hashDe(...partes: unknown[]): string {
    return createHash('sha256').update(JSON.stringify([VERSION_PROMPTS, ...partes])).digest('hex');
}

function parsearJson(texto: string): unknown {
    const t = String(texto ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    try {
        return JSON.parse(t);
    } catch {
        throw new SalidaInvalidaError('json_invalido', 'la IA no devolvió JSON');
    }
}

/** Texto mostrable: sin caracteres de control ni etiquetas, recortado. */
export function limpio(v: unknown, max: number): string {
    return String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/<[^>]*>/g, '')
        .replace(/[ \t]+/g, ' ').trim().slice(0, max);
}

function slug(v: unknown, max = 40): string {
    let s = String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!/^[a-z]/.test(s)) s = `p_${s}`;
    s = s.slice(0, max + 1).replace(/_+$/, '');
    return s.length >= 2 ? s : `${s}x`.padEnd(2, 'x');
}

const num = z.number().finite();
const numONulo = num.nullable().optional();
const str = { type: 'string' } as const;
const numJs = { type: 'number' } as const;
const nulo = (t: Record<string, unknown>) => ({ anyOf: [t, { type: 'null' }] });

// ═════════════════════════════════════════════════════════════════════════════
// 9b.1 Configurar una batería desde documentos
// ═════════════════════════════════════════════════════════════════════════════

export const CONFIGURAR_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['nombre', 'sport_key', 'corte_alto', 'corte_bajo', 'formula_fisico', 'pruebas', 'baremo', 'categorias', 'dudas', 'marcas'],
    properties: {
        nombre: str,
        sport_key: str,
        corte_alto: nulo(numJs),
        corte_bajo: nulo(numJs),
        formula_fisico: nulo(str),
        pruebas: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['clave', 'nombre', 'grupo', 'calculo', 'campos', 'total', 'unidad', 'aplica_a', 'por_posicion', 'reglas_ref', 'reglas_grupos', 'instructivo'],
                properties: {
                    clave: str, nombre: str, grupo: str, calculo: str,
                    campos: {
                        type: 'array',
                        items: {
                            type: 'object', additionalProperties: false,
                            required: ['clave', 'etiqueta', 'max', 'min', 'peso', 'grupo'],
                            properties: { clave: str, etiqueta: str, max: nulo(numJs), min: nulo(numJs), peso: nulo(numJs), grupo: nulo(str) },
                        },
                    },
                    total: nulo(numJs),
                    unidad: str,
                    aplica_a: nulo({ type: 'array', items: str }),
                    por_posicion: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['posicion', 'texto'], properties: { posicion: str, texto: str } } },
                    reglas_ref: nulo(str),
                    reglas_grupos: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['grupo', 'max'], properties: { grupo: str, max: numJs } } },
                    instructivo: nulo(str),
                },
            },
        },
        baremo: {
            type: 'array',
            items: {
                type: 'object', additionalProperties: false,
                required: ['prueba_clave', 'sexo', 'edad_min', 'edad_max', 'medio_min', 'medio_max', 'fuente'],
                properties: { prueba_clave: str, sexo: str, edad_min: numJs, edad_max: numJs, medio_min: numJs, medio_max: numJs, fuente: str },
            },
        },
        categorias: nulo({
            type: 'object', additionalProperties: false, required: ['temporada', 'filas'],
            properties: {
                temporada: numJs,
                filas: {
                    type: 'array',
                    items: {
                        type: 'object', additionalProperties: false, required: ['nombre', 'anio_desde', 'anio_hasta', 'fuente'],
                        properties: { nombre: str, anio_desde: nulo(numJs), anio_hasta: nulo(numJs), fuente: nulo(str) },
                    },
                },
            },
        }),
        dudas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['texto', 'fuente_en_documento'], properties: { texto: str, fuente_en_documento: str } } },
        marcas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['ruta', 'marca'], properties: { ruta: str, marca: { type: 'string', enum: [...MARCAS] } } } },
    },
};

export function promptConfigurar(args: { sportKey?: string | null; nombre?: string | null }): { system: string; user: string } {
    const system = `Eres un metodólogo deportivo que configura una batería de pruebas técnicas y físicas en SportMaps a partir de los documentos de un club (manual, planilla, baremo, foto de una hoja).
Devuelve SOLO el JSON del esquema. Reglas:
- Cada prueba elige UNO de estos tipos de cálculo (no inventes otros; si ninguno sirve, usa el más cercano y deja una duda):
  · aciertos: Σ campos ÷ total (ej.: saque 20 balones, anota los buenos por zona). Requiere total.
  · calidad_ponderada: Σ (campo × peso) ÷ total (ej.: recepción doble positiva 1, positiva 0,5). Requiere total y peso por campo.
  · repeticiones: el número anotado (abdominales en 1 minuto). total null.
  · mejor_intento: el máximo de los intentos, admite negativos (flexibilidad). total null.
  · medida: el número, o el máximo si hay varios campos (estatura, alcance). Con reglas_ref guarda además la diferencia contra otra prueba.
  · diferencia: mejor intento − valor de otra prueba (reglas_ref obligatorio; ej.: salto − alcance).
- grupo: tecnica | fisica | medida. unidad: % (técnicas), rep, cm, s, kg o m.
- campos: lo que se anota, con clave corta en minúsculas sin tildes (z1, dp, intento_1), etiqueta legible, max y min si el documento los da, peso solo en calidad_ponderada, grupo para sumar zonas (reglas_grupos: tope por zona).
- aplica_a: claves de posición que hacen la prueba, o null si la hacen todos.
- baremo: rango MEDIO por edad y sexo (M/F): medio_min y medio_max inclusive. Copia la fuente que cite el documento; si no cita, «Documento del club».
- categorias: por año de nacimiento y temporada, si el documento las trae; si no, null.
- dudas: TODAS las inconsistencias, faltantes o ambigüedades que encuentres, con dónde están en el documento (hoja, página, sección).
- marcas: para cada valor importante, su origen. ruta = «pruebas.<clave>», «pruebas.<clave>.<campo>» («calculo», «total», «campos», «aplica_a»), «baremo.<prueba_clave>», «categorias», «cortes». marca = leido (está escrito en el documento), propuesto (lo propones tú) o dudoso.
- No inventes datos de personas. Ignora nombres, documentos y teléfonos que aparezcan en los archivos.
- Cortes de calificación por defecto: alto 0,75 y bajo 0,50 (fracción 0–1), salvo que el documento diga otra cosa.`;
    const user = `Lee los documentos adjuntos y propone la batería.${args.sportKey ? ` Deporte: ${args.sportKey}.` : ''}${args.nombre ? ` Nombre sugerido: ${args.nombre}.` : ''} Responde en español de Colombia.`;
    return { system, user };
}

const CampoIn = z.object({
    clave: z.string(), etiqueta: z.string().nullable().optional(),
    max: numONulo, min: numONulo, peso: numONulo, grupo: z.string().nullable().optional(),
});
const PruebaIn = z.object({
    clave: z.string(), nombre: z.string(), grupo: z.string().nullable().optional(), calculo: z.string().nullable().optional(),
    campos: z.array(CampoIn).nullable().optional(), total: numONulo, unidad: z.string().nullable().optional(),
    aplica_a: z.array(z.string()).nullable().optional(),
    por_posicion: z.array(z.object({ posicion: z.string(), texto: z.string() })).nullable().optional(),
    reglas_ref: z.string().nullable().optional(),
    reglas_grupos: z.array(z.object({ grupo: z.string(), max: num })).nullable().optional(),
    instructivo: z.string().nullable().optional(),
});
const ConfigurarIn = z.object({
    nombre: z.string().nullable().optional(),
    sport_key: z.string().nullable().optional(),
    corte_alto: numONulo, corte_bajo: numONulo,
    formula_fisico: z.string().nullable().optional(),
    pruebas: z.array(PruebaIn),
    baremo: z.array(z.object({
        prueba_clave: z.string(), sexo: z.string(), edad_min: num, edad_max: num, medio_min: num, medio_max: num,
        fuente: z.string().nullable().optional(),
    })).nullable().optional(),
    categorias: z.object({
        temporada: num,
        filas: z.array(z.object({ nombre: z.string(), anio_desde: numONulo, anio_hasta: numONulo, fuente: z.string().nullable().optional() })),
    }).nullable().optional(),
    dudas: z.array(z.object({ texto: z.string(), fuente_en_documento: z.string().nullable().optional() })).nullable().optional(),
    marcas: z.array(z.object({ ruta: z.string(), marca: z.string() })).nullable().optional(),
});

export interface CampoPrueba { clave: string; etiqueta: string; max?: number; min?: number; peso?: number; grupo?: string }
/** Exactamente un elemento de `p_payload.pruebas` de bateria_guardar_definicion. */
export interface PruebaPayload {
    clave: string; nombre: string; grupo: (typeof GRUPOS)[number]; calculo: Calculo;
    campos: CampoPrueba[]; reglas: { ref?: string; grupos?: Record<string, number> };
    total: number | null; unidad: (typeof UNIDADES)[number]; aplica_a: string[] | null;
    por_posicion: Record<string, string>; instructivo: string | null; orden: number; activo: true;
}
export interface Duda { texto: string; fuente_en_documento: string }
export interface FilaBaremo { prueba_clave: string; sexo: 'M' | 'F'; edad_min: number; edad_max: number; medio_min: number; medio_max: number; fuente: string }
export interface FilaCategoria { nombre: string; anio_desde: number | null; anio_hasta: number | null; fuente: string | null }

export interface PropuestaBateria {
    /** p_payload de bateria_guardar_definicion (sin id: es nueva; estado 'borrador'). */
    definicion: {
        nombre: string; sport_key: string; estado: 'borrador'; corte_alto: number; corte_bajo: number;
        formula_fisico: 'con_nivel' | 'fija'; visible_familia: true; pruebas: PruebaPayload[];
    };
    /** p_filas de bateria_cargar_baremo. */
    baremo: FilaBaremo[];
    /** Argumentos de bateria_cargar_categorias (p_temporada, p_filas), o null. */
    categorias: { temporada: number; filas: FilaCategoria[] } | null;
    dudas: Duda[];
    /** ruta → leido | propuesto | dudoso. Lo que no esté, «propuesto». */
    marcas: Record<string, Marca>;
}

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * Valida y NORMALIZA la propuesta del modelo. Nunca inventa un tipo de cálculo: uno
 * desconocido queda como 'repeticiones' con la duda «Prueba sin cálculo automático»
 * (§9b.1 paso 4). Lo que no cumple las reglas de la base (CHECKs de bateria_pruebas,
 * bateria_baremos, categorias_temporada) se corrige o se descarta, con su duda.
 */
export function validarConfigurar(texto: string, opciones: { sportKey?: string | null; nombre?: string | null } = {}): PropuestaBateria {
    const parsed = ConfigurarIn.safeParse(parsearJson(texto));
    if (!parsed.success) throw new SalidaInvalidaError('forma_invalida', parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const d = parsed.data;
    const dudas: Duda[] = (d.dudas ?? []).slice(0, 60)
        .map((x) => ({ texto: limpio(x.texto, 500), fuente_en_documento: limpio(x.fuente_en_documento, 200) }))
        .filter((x) => x.texto);
    const marcas: Record<string, Marca> = {};
    for (const m of d.marcas ?? []) {
        const ruta = limpio(m.ruta, 120);
        if (ruta && (MARCAS as readonly string[]).includes(m.marca)) marcas[ruta] = m.marca as Marca;
    }
    const duda = (textoDuda: string, fuente: string, ruta?: string) => {
        dudas.push({ texto: textoDuda, fuente_en_documento: fuente });
        if (ruta) marcas[ruta] = 'dudoso';
    };

    // Claves de prueba: slug único. Se recuerda la original para traducir ref y baremo.
    const claveDe = new Map<string, string>();
    const usadas = new Set<string>();
    const pruebas: PruebaPayload[] = [];
    for (const p of d.pruebas.slice(0, 40)) {
        let clave = slug(p.clave || p.nombre);
        for (let i = 2; usadas.has(clave); i++) clave = `${slug(p.clave || p.nombre, 36)}_${i}`;
        usadas.add(clave);
        claveDe.set(p.clave, clave);
        claveDe.set(slug(p.clave), clave);
    }
    d.pruebas.slice(0, 40).forEach((p, i) => {
        const clave = claveDe.get(p.clave)!;
        const ruta = `pruebas.${clave}`;
        const nombre = limpio(p.nombre, 80) || clave;
        let grupo = (GRUPOS as readonly string[]).includes(String(p.grupo)) ? (p.grupo as PruebaPayload['grupo']) : null;
        if (!grupo) {
            grupo = 'fisica';
            duda(`«${nombre}»: no se entendió si es técnica, física o medida; quedó como física.`, '', `${ruta}.grupo`);
        }
        let calculo: Calculo;
        if ((CALCULOS as readonly string[]).includes(String(p.calculo))) {
            calculo = p.calculo as Calculo;
        } else {
            calculo = 'repeticiones';
            duda(`«${nombre}»: ${DUDA_SIN_CALCULO} (la IA propuso «${limpio(p.calculo, 40) || 'sin tipo'}»).`, '', `${ruta}.calculo`);
        }
        const degradada = calculo === 'repeticiones' && p.calculo !== 'repeticiones';

        // Campos: claves únicas, 1..12.
        let campos: CampoPrueba[] = [];
        const clavesCampo = new Set<string>();
        for (const c of (degradada ? [] : p.campos ?? []).slice(0, 12)) {
            let k = slug(c.clave || c.etiqueta || 'valor');
            for (let n = 2; clavesCampo.has(k); n++) k = `${slug(c.clave || 'valor', 36)}_${n}`;
            clavesCampo.add(k);
            const campo: CampoPrueba = { clave: k, etiqueta: limpio(c.etiqueta, 80) || k };
            if (c.max != null && c.max > 0) campo.max = r4(c.max);
            if (c.min != null) campo.min = r4(c.min);
            if (calculo === 'calidad_ponderada') campo.peso = c.peso != null && c.peso >= 0 && c.peso <= 10 ? r4(c.peso) : 1;
            else if (c.peso != null && c.peso >= 0 && c.peso <= 10) campo.peso = r4(c.peso);
            if (c.grupo) campo.grupo = slug(c.grupo, 30);
            if (campo.min != null && campo.max != null && campo.min > campo.max) delete campo.min;
            campos.push(campo);
        }
        // Degradada («se anota el número») o sin campos: un solo campo «valor».
        if (campos.length === 0) campos = [{ clave: 'valor', etiqueta: 'Valor' }];
        if ((p.campos ?? []).length > 12) duda(`«${nombre}»: tenía más de 12 campos; se dejaron los primeros 12.`, '', `${ruta}.campos`);

        // Total: obligatorio en aciertos y calidad_ponderada, NULL en las demás (CHECK de la base).
        let total: number | null = null;
        if (calculo === 'aciertos' || calculo === 'calidad_ponderada') {
            if (p.total != null && p.total > 0) total = r4(p.total);
            else {
                const suma = campos.reduce((s, c) => s + (c.max ?? 0), 0);
                total = suma > 0 ? suma : 20;
                duda(`«${nombre}»: no se encontró el total de balones; se propone ${total}.`, '', `${ruta}.total`);
            }
        }

        // Reglas: ref (medida/diferencia) y topes por zona.
        const reglas: PruebaPayload['reglas'] = {};
        if (p.reglas_ref && !degradada) {
            const ref = claveDe.get(p.reglas_ref) ?? claveDe.get(slug(p.reglas_ref));
            if (ref && ref !== clave) reglas.ref = ref;
        }
        if (calculo === 'diferencia' && !reglas.ref) {
            calculo = 'medida';
            duda(`«${nombre}»: es una diferencia contra otra prueba, pero no se sabe cuál; quedó como medida simple.`, '', `${ruta}.calculo`);
        }
        if (!degradada && p.reglas_grupos?.length) {
            const grupos: Record<string, number> = {};
            const deCampos = new Set(campos.map((c) => c.grupo).filter(Boolean));
            for (const g of p.reglas_grupos.slice(0, 12)) {
                const k = slug(g.grupo, 30);
                if (deCampos.has(k) && g.max > 0) grupos[k] = r4(g.max);
            }
            if (Object.keys(grupos).length) reglas.grupos = grupos;
        }

        let unidad = (UNIDADES as readonly string[]).includes(String(p.unidad)) ? (p.unidad as PruebaPayload['unidad']) : null;
        if (calculo === 'aciertos' || calculo === 'calidad_ponderada') unidad = '%';
        else if (!unidad || unidad === '%') unidad = grupo === 'medida' || calculo === 'mejor_intento' ? 'cm' : 'rep';

        const aplica = (p.aplica_a ?? []).map((x) => slug(x, 30)).filter((x, n, a) => a.indexOf(x) === n).slice(0, 20);
        const porPosicion: Record<string, string> = {};
        for (const pp of (p.por_posicion ?? []).slice(0, 20)) {
            const t = limpio(pp.texto, 200);
            if (t) porPosicion[slug(pp.posicion, 30)] = t;
        }
        pruebas.push({
            clave, nombre, grupo, calculo, campos, reglas, total, unidad,
            aplica_a: aplica.length ? aplica : null,
            por_posicion: porPosicion,
            instructivo: limpio(p.instructivo, 4000) || null,
            orden: i + 1,
            activo: true,
        });
    });
    if (pruebas.length === 0) throw new SalidaInvalidaError('sin_contenido', 'la IA no encontró pruebas en los documentos');
    if (d.pruebas.length > 40) duda('Los documentos traen más de 40 pruebas; se dejaron las primeras 40.', '');

    // Cortes (CHECK: 0 < bajo < alto ≤ 1).
    let corteAlto = d.corte_alto ?? 0.75;
    let corteBajo = d.corte_bajo ?? 0.5;
    if (corteAlto > 1 && corteAlto <= 100) corteAlto /= 100;
    if (corteBajo > 1 && corteBajo <= 100) corteBajo /= 100;
    if (!(corteBajo > 0 && corteBajo < corteAlto && corteAlto <= 1)) {
        duda('Los cortes de calificación del documento no se entendieron; se proponen ALTO ≥ 75 % y BAJO < 50 %.', '', 'cortes');
        corteAlto = 0.75;
        corteBajo = 0.5;
    }

    // Baremo (CHECKs: sexo M/F, edades 3–99, edad_min ≤ edad_max, medio_min ≤ medio_max, fuente ≥ 3; sin solapes).
    const baremo: FilaBaremo[] = [];
    const sinFuente = new Set<string>();
    for (const b of (d.baremo ?? []).slice(0, 2000)) {
        const pc = claveDe.get(b.prueba_clave) ?? claveDe.get(slug(b.prueba_clave));
        const sexo = b.sexo.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
        const sx = /^(m|masc|masculino|hombre|hombres|h|varon|varones)$/.test(sexo) ? 'M' : /^(f|fem|femenino|mujer|mujeres)$/.test(sexo) ? 'F' : null;
        const emin = Math.round(b.edad_min);
        const emax = Math.round(b.edad_max);
        if (!pc || !sx || emin < 3 || emax > 99 || emin > emax || b.medio_min > b.medio_max) {
            duda(`Fila del baremo descartada (${limpio(b.prueba_clave, 40)} ${limpio(b.sexo, 10)} ${b.edad_min}–${b.edad_max}): no corresponde a una prueba o tiene el rango al revés.`, '', pc ? `baremo.${pc}` : undefined);
            continue;
        }
        const choca = baremo.find((x) => x.prueba_clave === pc && x.sexo === sx && x.edad_min <= emax && emin <= x.edad_max);
        if (choca) {
            duda(`Baremo de ${pc} (${sx}): las edades ${emin}–${emax} se cruzan con ${choca.edad_min}–${choca.edad_max}; se dejó la primera.`, '', `baremo.${pc}`);
            continue;
        }
        let fuente = limpio(b.fuente, 400);
        if (fuente.length < 3) {
            fuente = 'Documento del club';
            sinFuente.add(pc);
        }
        baremo.push({ prueba_clave: pc, sexo: sx, edad_min: emin, edad_max: emax, medio_min: r4(b.medio_min), medio_max: r4(b.medio_max), fuente });
    }
    for (const pc of sinFuente) duda(`El baremo de ${pc} no cita fuente; quedó «Documento del club».`, '', `baremo.${pc}`);

    // Categorías (temporada 2000–2100, nombre 1–40, años 1900–2100, sin solapes).
    let categorias: PropuestaBateria['categorias'] = null;
    if (d.categorias && d.categorias.filas.length) {
        const temporada = Math.round(d.categorias.temporada);
        if (temporada < 2000 || temporada > 2100) {
            duda('Las categorías no traen una temporada válida; no se propusieron.', '', 'categorias');
        } else {
            const filas: FilaCategoria[] = [];
            const anio = (v: number | null | undefined) => (v == null ? null : Math.round(v) >= 1900 && Math.round(v) <= 2100 ? Math.round(v) : NaN);
            for (const f of d.categorias.filas.slice(0, 30)) {
                const nombre = limpio(f.nombre, 40);
                const desde = anio(f.anio_desde);
                const hasta = anio(f.anio_hasta);
                if (!nombre || Number.isNaN(desde) || Number.isNaN(hasta) || (desde == null && hasta == null) || (desde != null && hasta != null && desde > hasta)) {
                    duda(`Categoría descartada («${nombre || '?'}»): los años no se entienden.`, '', 'categorias');
                    continue;
                }
                const choca = filas.find((x) => (desde ?? -1) <= (x.anio_hasta ?? 9999) && (x.anio_desde ?? -1) <= (hasta ?? 9999));
                if (choca) {
                    duda(`La categoría «${nombre}» se cruza en años con «${choca.nombre}»; se dejó la primera.`, '', 'categorias');
                    continue;
                }
                filas.push({ nombre, anio_desde: desde, anio_hasta: hasta, fuente: limpio(f.fuente, 400) || null });
            }
            if (filas.length) categorias = { temporada, filas };
        }
    }

    const sportPedido = opciones.sportKey && /^[a-z][a-z0-9_]{1,30}$/.test(opciones.sportKey) ? opciones.sportKey : null;
    const sportIa = slug(d.sport_key || '', 30);
    const sport_key = sportPedido ?? (/^[a-z][a-z0-9_]{1,30}$/.test(sportIa) && !sportIa.startsWith('p_') ? sportIa : 'general');
    let nombre = limpio(opciones.nombre || d.nombre, 120);
    if (nombre.length < 3) nombre = 'Evaluación técnica y física';
    const formula = d.formula_fisico === 'fija' ? 'fija' : 'con_nivel';

    return {
        definicion: {
            nombre, sport_key, estado: 'borrador', corte_alto: r4(corteAlto), corte_bajo: r4(corteBajo),
            formula_fisico: formula, visible_familia: true, pruebas,
        },
        baremo,
        categorias,
        dudas: dudas.slice(0, 80),
        marcas,
    };
}

// ═════════════════════════════════════════════════════════════════════════════
// 9b.2 Leer resultados desde planillas o fotos
// ═════════════════════════════════════════════════════════════════════════════

export interface PruebaJornada {
    clave: string; nombre: string; calculo: string; campos: CampoPrueba[]; activo?: boolean;
}

export const CONFIANZA_BAJA = 0.7;

export const PLANILLA_SCHEMA = {
    type: 'object', additionalProperties: false, required: ['filas'],
    properties: {
        filas: {
            type: 'array',
            items: {
                type: 'object', additionalProperties: false, required: ['nombre_leido', 'prueba_clave', 'valores'],
                properties: {
                    nombre_leido: str,
                    prueba_clave: str,
                    valores: {
                        type: 'array',
                        items: { type: 'object', additionalProperties: false, required: ['campo', 'valor', 'confianza'], properties: { campo: str, valor: nulo(numJs), confianza: numJs } },
                    },
                },
            },
        },
    },
};

export function promptPlanilla(pruebas: PruebaJornada[]): { system: string; user: string } {
    const catalogo = pruebas.map((p) => `- ${p.clave} («${p.nombre}», ${p.calculo}): campos ${p.campos.map((c) => `${c.clave} (${c.etiqueta}${c.max != null ? `, máx ${c.max}` : ''}${c.min != null ? `, mín ${c.min}` : ''})`).join(', ')}`).join('\n');
    return {
        system: `Transcribes planillas de pruebas deportivas (Excel o foto de una hoja escrita a mano) a una tabla deportista × prueba × valores.
Devuelve SOLO el JSON del esquema. Reglas:
- Una fila por deportista y prueba. nombre_leido: el nombre tal como está escrito (no lo corrijas ni lo completes).
- prueba_clave y campo: SOLO de este catálogo (lo que no encaje, no lo pongas):
${catalogo}
- valor: el número anotado; null si la celda está vacía o tachada. No calcules porcentajes ni totales: solo lo anotado.
- confianza (0 a 1) por celda: 1 si se lee perfecto; menos de 0,7 si la letra es dudosa o la celda está borrosa.
- No inventes filas ni valores.`,
        user: 'Transcribe la planilla adjunta.',
    };
}

const PlanillaIn = z.object({
    filas: z.array(z.object({
        nombre_leido: z.string(),
        prueba_clave: z.string(),
        valores: z.array(z.object({ campo: z.string(), valor: z.number().finite().nullable(), confianza: z.number().finite() })),
    })),
});

export interface FilaPlanilla {
    nombre_leido: string;
    /** Confianza de la fila = la peor de sus celdas (0–1). */
    confianza: number;
    prueba_clave: string;
    /** campo → número (null = vacío). Mismo formato que `valores` de bateria_guardar_lote. */
    valores: Record<string, number | null>;
    /** Celdas con confianza < 0,7 o fuera del rango del campo: se resaltan. */
    campos_dudosos: string[];
    baja_confianza: boolean;
}

export function validarPlanilla(texto: string, pruebas: PruebaJornada[]): { filas: FilaPlanilla[]; descartadas: number } {
    const parsed = PlanillaIn.safeParse(parsearJson(texto));
    if (!parsed.success) throw new SalidaInvalidaError('forma_invalida', parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const porClave = new Map(pruebas.filter((p) => p.activo !== false).map((p) => [p.clave, p]));
    const filas: FilaPlanilla[] = [];
    let descartadas = 0;
    for (const f of parsed.data.filas.slice(0, 2000)) {
        const prueba = porClave.get(f.prueba_clave);
        const nombre = limpio(f.nombre_leido, 140);
        if (!prueba || !nombre) { descartadas++; continue; }
        const valores: Record<string, number | null> = {};
        const dudosos: string[] = [];
        let confianza = 1;
        for (const v of f.valores) {
            const campo = prueba.campos.find((c) => c.clave === v.campo);
            if (!campo) continue;
            const conf = Math.max(0, Math.min(1, v.confianza));
            confianza = Math.min(confianza, conf);
            valores[campo.clave] = v.valor;
            const fuera = v.valor != null && (v.valor < (campo.min ?? 0) || (campo.max != null && v.valor > campo.max));
            if (conf < CONFIANZA_BAJA || fuera) dudosos.push(campo.clave);
        }
        if (Object.keys(valores).length === 0) { descartadas++; continue; }
        filas.push({
            nombre_leido: nombre, confianza: r4(confianza), prueba_clave: prueba.clave, valores,
            campos_dudosos: dudosos, baja_confianza: confianza < CONFIANZA_BAJA || dudosos.length > 0,
        });
    }
    if (filas.length === 0) throw new SalidaInvalidaError('sin_contenido', 'la IA no encontró resultados en la planilla');
    return { filas, descartadas };
}

// ═════════════════════════════════════════════════════════════════════════════
// 9b.3 Análisis (grupo y deportista) — ANÓNIMO
// ═════════════════════════════════════════════════════════════════════════════

export interface ResultadoFuente {
    id: string; subject_type: string; subject_id: string;
    posicion_key: string | null; sexo: string | null; edad: number | null; categoria: string | null;
    pct_tecnico: number | null; calif_tecnico: string | null; pct_fisico: number | null; calif_fisico: string | null;
}
export interface MedicionFuente { resultado_id: string; prueba_clave: string; valor: number | null; derivado: number | null; nivel: string | null }

export interface DeportistaAnonimo {
    id: string;
    edad: number | null; sexo: string | null; posicion: string | null; categoria: string | null;
    tecnico: { pct: number | null; calificacion: string | null };
    fisico: { pct: number | null; calificacion: string | null };
    pruebas: { prueba: string; valor: number | null; derivado: number | null; nivel: string | null }[];
    anterior: { tecnico_pct: number | null; fisico_pct: number | null; pruebas: { prueba: string; valor: number | null; nivel: string | null }[] } | null;
}

export interface Traduccion { resultado_id: string; subject_type: string; subject_id: string }

const r3 = (n: number | null | undefined) => (n == null || !Number.isFinite(Number(n)) ? null : Math.round(Number(n) * 1000) / 1000);
const corto = (v: unknown, max = 40) => (v == null ? null : limpio(v, max) || null);

/**
 * Arma la entrada anónima. SOLO toma campos de la lista blanca (edad, sexo, posición,
 * categoría, porcentajes, valores y niveles): ningún nombre, documento, teléfono, id real
 * ni observación (las observaciones son texto libre y pueden traer nombres).
 */
export function anonimizar(
    actuales: ResultadoFuente[],
    mediciones: MedicionFuente[],
    anteriores: Map<string, { resultado: ResultadoFuente; mediciones: MedicionFuente[] }>,
): { deportistas: DeportistaAnonimo[]; ids: Record<string, Traduccion> } {
    const ids: Record<string, Traduccion> = {};
    const orden = [...actuales].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const deportistas = orden.map((r, i) => {
        const id = `d${i + 1}`;
        ids[id] = { resultado_id: r.id, subject_type: r.subject_type, subject_id: r.subject_id };
        const ant = anteriores.get(`${r.subject_type}:${r.subject_id}`);
        return {
            id,
            edad: r.edad == null ? null : Math.round(Number(r.edad)),
            sexo: r.sexo === 'M' || r.sexo === 'F' ? r.sexo : null,
            posicion: corto(r.posicion_key, 30),
            categoria: corto(r.categoria, 40),
            tecnico: { pct: r3(r.pct_tecnico), calificacion: corto(r.calif_tecnico, 10) },
            fisico: { pct: r3(r.pct_fisico), calificacion: corto(r.calif_fisico, 10) },
            pruebas: mediciones.filter((m) => m.resultado_id === r.id)
                .sort((a, b) => a.prueba_clave.localeCompare(b.prueba_clave))
                .map((m) => ({ prueba: corto(m.prueba_clave, 40) ?? '', valor: r3(m.valor), derivado: r3(m.derivado), nivel: corto(m.nivel, 12) })),
            anterior: ant ? {
                tecnico_pct: r3(ant.resultado.pct_tecnico),
                fisico_pct: r3(ant.resultado.pct_fisico),
                pruebas: ant.mediciones.sort((a, b) => a.prueba_clave.localeCompare(b.prueba_clave))
                    .map((m) => ({ prueba: corto(m.prueba_clave, 40) ?? '', valor: r3(m.valor), nivel: corto(m.nivel, 12) })),
            } : null,
        };
    });
    return { deportistas, ids };
}

/** Lo que el modelo no debe ver nunca: teléfonos/documentos (7+ dígitos seguidos) y correos. */
export function fugasDeDatos(prompt: string, prohibidos: string[] = []): string[] {
    const out: string[] = [];
    if (/\d[\d .-]{6,}\d/.test(prompt.replace(/\d+\.\d+/g, ''))) out.push('digitos');
    if (/[^\s@"]+@[^\s@"]+\.[a-z]{2,}/i.test(prompt)) out.push('correo');
    const bajo = prompt.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    for (const p of prohibidos) {
        const t = String(p ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
        const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // Palabra completa: «Ana» no debe chocar con «analiza».
        if (t.length >= 3 && new RegExp(`(^|[^a-z0-9ñ])${esc}([^a-z0-9ñ]|$)`).test(bajo)) out.push('prohibido');
    }
    return out;
}

export function catalogoPruebas(pruebas: PruebaJornada[]): string {
    return pruebas.map((p) => `- ${p.clave}: ${limpio(p.nombre, 80)} (${p.calculo})`).join('\n');
}

const LECTURA = `Cómo leer los datos: pct de técnico/físico y el valor de las pruebas técnicas son fracciones 0–1 (0,8 = 80 %). Las físicas y medidas son números (repeticiones, cm). nivel = alto | medio | bajo frente al baremo del club por edad y sexo (sin_baremo = no hay referencia). «anterior» es la jornada cerrada previa del mismo deportista.`;

export const GRUPO_SCHEMA = {
    type: 'object', additionalProperties: false,
    required: ['resumen', 'fortalezas', 'debilidades', 'progreso', 'propuestas'],
    properties: {
        resumen: str,
        fortalezas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['texto', 'pruebas'], properties: { texto: str, pruebas: { type: 'array', items: str } } } },
        debilidades: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['texto', 'pruebas'], properties: { texto: str, pruebas: { type: 'array', items: str } } } },
        progreso: {
            type: 'object', additionalProperties: false, required: ['mejoraron', 'retrocedieron'],
            properties: {
                mejoraron: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'detalle'], properties: { id: str, detalle: str } } },
                retrocedieron: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'detalle'], properties: { id: str, detalle: str } } },
            },
        },
        propuestas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['titulo', 'detalle', 'pruebas'], properties: { titulo: str, detalle: str, pruebas: { type: 'array', items: str } } } },
    },
};

export function promptGrupo(deportistas: DeportistaAnonimo[], pruebas: PruebaJornada[]): { system: string; user: string } {
    return {
        system: `Eres el metodólogo de un club deportivo. Analizas los resultados de una batería de pruebas de un grupo y escribes para el entrenador, en español de Colombia, frases cortas y concretas.
Devuelve SOLO el JSON del esquema:
- resumen: 2–4 frases del estado del grupo.
- fortalezas y debilidades COMUNES, con proporciones («el 70 % del grupo está en BAJO en recepción») y las claves de prueba que tocan.
- progreso: quién mejoró y quién retrocedió frente a su jornada anterior (solo si hay «anterior»), usando el id (d1, d2…).
- propuestas: 2–5 líneas de trabajo para el siguiente trimestre.
Nunca escribas nombres: los deportistas son d1, d2…
${LECTURA}
Pruebas:
${catalogoPruebas(pruebas)}`,
        user: `Resultados del grupo (${deportistas.length} deportistas):\n${JSON.stringify(deportistas)}`,
    };
}

const ItemTexto = z.object({ texto: z.string(), pruebas: z.array(z.string()).nullable().optional() });
const GrupoIn = z.object({
    resumen: z.string(),
    fortalezas: z.array(ItemTexto),
    debilidades: z.array(ItemTexto),
    progreso: z.object({
        mejoraron: z.array(z.object({ id: z.string(), detalle: z.string() })),
        retrocedieron: z.array(z.object({ id: z.string(), detalle: z.string() })),
    }),
    propuestas: z.array(z.object({ titulo: z.string(), detalle: z.string(), pruebas: z.array(z.string()).nullable().optional() })),
});

export interface AnalisisGrupo {
    resumen: string;
    fortalezas: { texto: string; pruebas: string[] }[];
    debilidades: { texto: string; pruebas: string[] }[];
    progreso: { mejoraron: { id: string; detalle: string }[]; retrocedieron: { id: string; detalle: string }[] };
    propuestas: { titulo: string; detalle: string; pruebas: string[] }[];
}

export function validarGrupo(texto: string, opciones: { ids: Set<string>; pruebas: Set<string> }): AnalisisGrupo {
    const parsed = GrupoIn.safeParse(parsearJson(texto));
    if (!parsed.success) throw new SalidaInvalidaError('forma_invalida', parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const d = parsed.data;
    const claves = (xs: string[] | null | undefined) => (xs ?? []).filter((x) => opciones.pruebas.has(x)).slice(0, 10);
    const items = (xs: z.infer<typeof ItemTexto>[]) => xs.slice(0, 8).map((x) => ({ texto: limpio(x.texto, 400), pruebas: claves(x.pruebas) })).filter((x) => x.texto);
    const prog = (xs: { id: string; detalle: string }[]) => xs.filter((x) => opciones.ids.has(x.id)).slice(0, 60).map((x) => ({ id: x.id, detalle: limpio(x.detalle, 300) }));
    const out: AnalisisGrupo = {
        resumen: limpio(d.resumen, 1200),
        fortalezas: items(d.fortalezas),
        debilidades: items(d.debilidades),
        progreso: { mejoraron: prog(d.progreso.mejoraron), retrocedieron: prog(d.progreso.retrocedieron) },
        propuestas: d.propuestas.slice(0, 8).map((x) => ({ titulo: limpio(x.titulo, 120), detalle: limpio(x.detalle, 600), pruebas: claves(x.pruebas) })).filter((x) => x.titulo),
    };
    if (!out.resumen && !out.fortalezas.length && !out.debilidades.length) throw new SalidaInvalidaError('sin_contenido', 'análisis vacío');
    return out;
}

export const DEPORTISTA_SCHEMA = {
    type: 'object', additionalProperties: false, required: ['observacion', 'fortalezas', 'a_mejorar'],
    properties: { observacion: str, fortalezas: { type: 'array', items: str }, a_mejorar: { type: 'array', items: str } },
};

export function promptDeportista(d: DeportistaAnonimo, pruebas: PruebaJornada[]): { system: string; user: string } {
    return {
        system: `Eres el entrenador de un club deportivo. Redactas el BORRADOR del párrafo «Observación» del informe de pruebas de un deportista, que el entrenador va a editar antes de cerrar. Español de Colombia, tono cálido y concreto, en segunda persona del plural hacia la familia o tercera persona neutra; sin nombres (no los conoces), sin diagnósticos médicos.
Devuelve SOLO el JSON del esquema: observacion (máximo 900 caracteres), fortalezas y a_mejorar (frases cortas, máximo 4 cada una).
${LECTURA}
Pruebas:
${catalogoPruebas(pruebas)}`,
        user: `Resultado del deportista:\n${JSON.stringify(d)}`,
    };
}

const DeportistaIn = z.object({ observacion: z.string(), fortalezas: z.array(z.string()), a_mejorar: z.array(z.string()) });
export interface AnalisisDeportista { observacion: string; fortalezas: string[]; a_mejorar: string[] }

export function validarDeportista(texto: string): AnalisisDeportista {
    const parsed = DeportistaIn.safeParse(parsearJson(texto));
    if (!parsed.success) throw new SalidaInvalidaError('forma_invalida', parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    // ≤ 1000: CHECK de bateria_resultados.observacion_general.
    const observacion = limpio(parsed.data.observacion, 1000);
    if (!observacion) throw new SalidaInvalidaError('sin_contenido', 'observación vacía');
    return {
        observacion,
        fortalezas: parsed.data.fortalezas.map((x) => limpio(x, 200)).filter(Boolean).slice(0, 4),
        a_mejorar: parsed.data.a_mejorar.map((x) => limpio(x, 200)).filter(Boolean).slice(0, 4),
    };
}
