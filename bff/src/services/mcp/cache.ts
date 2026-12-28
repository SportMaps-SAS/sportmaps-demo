/**
 * cache — respuestas del conector MCP en memoria, por poco tiempo (spec §8.3).
 *
 * Un asistente repite la misma consulta varias veces en una conversación y cada una costaba todas sus
 * consultas a la base (una sola Supabase para todos los ambientes). Aquí se guarda el RESULTADO de una
 * herramienta 60 s.
 *
 * Lo que NO hace, a propósito:
 *   · No guarda permisos: token, conexión, interruptor de la escuela, rol y cupos se revisan en CADA
 *     llamada, antes de mirar la caché. Quitar un rol o apagar la escuela corta en la siguiente llamada.
 *   · No evita la auditoría: cada llamada escribe su fila aunque la respuesta salga de aquí.
 *   · No mezcla escuelas: la escuela es la primera parte de la clave y sale del alcance, nunca del modelo.
 */

const TTL_MS = 60_000;
const MAX_ENTRADAS = 500;

interface Entrada { vence: number; valor: Promise<unknown> }
const entradas = new Map<string, Entrada>();

/** Clave estable: escuela + nombre + argumentos con las llaves ordenadas + fecha (Bogotá) del alcance. */
export function claveDeCache(schoolId: string, nombre: string, args: unknown, hoy: string): string {
    const plano = args && typeof args === 'object'
        ? Object.keys(args as Record<string, unknown>).sort().map((k) => [k, (args as Record<string, unknown>)[k]])
        : [];
    return `${schoolId}|${nombre}|${hoy}|${JSON.stringify(plano)}`;
}

/**
 * Devuelve el valor guardado o lo calcula. Dos llamadas iguales a la vez comparten el mismo cálculo.
 * Un cálculo que falla no se guarda. `desdeCache` dice si se ahorró el cálculo.
 */
export async function conCache<T>(clave: string, calcular: () => Promise<T>, ahora = Date.now()): Promise<{ valor: T; desdeCache: boolean }> {
    const e = entradas.get(clave);
    if (e && e.vence > ahora) return { valor: (await e.valor) as T, desdeCache: true };
    if (entradas.size >= MAX_ENTRADAS) {
        for (const [k, v] of entradas) if (v.vence <= ahora) entradas.delete(k);
        // Sigue llena: sale la más antigua (Map conserva el orden de inserción).
        while (entradas.size >= MAX_ENTRADAS) entradas.delete(entradas.keys().next().value as string);
    }
    const valor = calcular();
    entradas.set(clave, { vence: ahora + TTL_MS, valor });
    try {
        return { valor: await valor, desdeCache: false };
    } catch (err) {
        if (entradas.get(clave)?.valor === valor) entradas.delete(clave);
        throw err;
    }
}

export const vaciarCacheMcp = () => entradas.clear();
export const tamanoCacheMcp = () => entradas.size;
