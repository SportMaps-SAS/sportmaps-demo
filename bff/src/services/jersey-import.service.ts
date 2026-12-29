/**
 * Dorsales — plan de importación del Excel «NÚMEROS YA ESCOGIDOS POR CATEGORIA»
 * (spec docs/specs/numeros-de-dorsal.md §3).
 *
 * El Excel trae por categoría la lista de números ya ocupados, SIN nombres. Aquí, y solo
 * aquí, se decide qué SUGERIR; quien aprueba es la escuela en pantalla:
 *   1. Cada categoría del Excel se cruza con los grupos (`teams`) de la escuela por
 *      parecido de nombre. Es una sugerencia: los nombres nunca coinciden 1:1
 *      («MAYORES FEMENINO (2006 EN ADELANTE)» ↔ «MAYORES FEMENINO»).
 *   2. Las categorías con EXACTAMENTE la misma lista de números se sugieren como un
 *      solo pool (en Monster, 4 parejas del Excel repiten columna: comparten numeración).
 *
 * Todo PURO: sin red ni base, para probarlo con los nombres reales de Monster.
 */

export interface CategoriaExcel {
    name: string;
    numbers: number[];
}

export interface EquipoLite {
    id: string;
    name: string;
}

export interface SugerenciaEquipo {
    teamId: string;
    name: string;
    score: number;
}

export interface CategoriaPlan {
    name: string;
    /** Únicos y ordenados. */
    numbers: number[];
    /** Números repetidos dentro de la misma columna del Excel (casi siempre un error de captura). */
    duplicados: number[];
    sugeridos: SugerenciaEquipo[];
}

export interface PoolSugerido {
    /** Nombre propuesto (las categorías unidas con « + »). */
    name: string;
    /** Índices en `categorias`. */
    categorias: number[];
    numbers: number[];
    /** Grupos sugeridos: los mejores de cada categoría, sin repetir. */
    teamIds: string[];
}

export interface PlanImportacion {
    categorias: CategoriaPlan[];
    pools: PoolSugerido[];
}

/** Puntaje mínimo para sugerir un grupo. Bajo a propósito: la escuela confirma. */
export const PUNTAJE_MINIMO = 0.34;
const MAX_SUGERIDOS = 3;
/** Palabras que no distinguen un grupo de otro. */
const VACIAS = new Set(['y', 'de', 'del', 'la', 'el', 'en', 'a', 'adelante', 'abierta', 'categoria']);
/** Sinónimos que la escuela usa para lo mismo (Excel vs. nombre del grupo en la app). */
const SINONIMOS: Record<string, string> = { perfeccionamiento: 'profundizacion', minivoley: 'mini' };

export function normalizar(s: string): string {
    return s
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/\([^)]*\)/g, ' ') // «(2006 EN ADELANTE)», «(NORTE)»: ruido para el cruce
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

export function tokens(s: string): Set<string> {
    const out = new Set<string>();
    for (const raw of normalizar(s).split(' ')) {
        if (!raw || VACIAS.has(raw)) continue;
        out.add(SINONIMOS[raw] ?? raw);
    }
    return out;
}

/** Jaccard entre las palabras con sentido; 0 si no comparten ninguna. */
export function puntaje(categoria: string, equipo: string): number {
    const a = tokens(categoria);
    const b = tokens(equipo);
    if (a.size === 0 || b.size === 0) return 0;
    let comunes = 0;
    for (const t of a) if (b.has(t)) comunes += 1;
    if (comunes === 0) return 0;
    return comunes / (a.size + b.size - comunes);
}

function unicosOrdenados(nums: number[]): { numbers: number[]; duplicados: number[] } {
    const vistos = new Set<number>();
    const dup = new Set<number>();
    for (const n of nums) {
        if (vistos.has(n)) dup.add(n);
        vistos.add(n);
    }
    return {
        numbers: [...vistos].sort((x, y) => x - y),
        duplicados: [...dup].sort((x, y) => x - y),
    };
}

export function planearImportacion(categorias: CategoriaExcel[], equipos: EquipoLite[]): PlanImportacion {
    const plan: CategoriaPlan[] = categorias.map((c) => {
        const { numbers, duplicados } = unicosOrdenados(c.numbers);
        const sugeridos = equipos
            .map((e) => ({ teamId: e.id, name: e.name, score: Math.round(puntaje(c.name, e.name) * 100) / 100 }))
            .filter((s) => s.score >= PUNTAJE_MINIMO)
            .sort((x, y) => y.score - x.score || x.name.localeCompare(y.name))
            .slice(0, MAX_SUGERIDOS);
        return { name: c.name, numbers, duplicados, sugeridos };
    });

    // Misma lista de números ⇒ mismo pool sugerido.
    const porClave = new Map<string, number[]>();
    plan.forEach((c, i) => {
        if (c.numbers.length === 0) return;
        const clave = c.numbers.join(',');
        porClave.set(clave, [...(porClave.get(clave) ?? []), i]);
    });

    const pools: PoolSugerido[] = [];
    for (const idx of porClave.values()) {
        const teamIds: string[] = [];
        for (const i of idx) {
            const mejor = plan[i].sugeridos[0];
            if (mejor && !teamIds.includes(mejor.teamId)) teamIds.push(mejor.teamId);
        }
        pools.push({
            name: idx.map((i) => plan[i].name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim()).join(' + '),
            categorias: idx,
            numbers: plan[idx[0]].numbers,
            teamIds,
        });
    }
    return { categorias: plan, pools };
}
