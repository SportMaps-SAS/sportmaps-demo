/**
 * Base de datos en memoria para las pruebas del conector MCP. A diferencia del falso de Mapi
 * (que solo registra consultas), esta APLICA los filtros sobre filas reales de dos escuelas:
 * si una herramienta olvida el `.eq('school_id', …)`, la prueba de aislamiento ve filas ajenas.
 */

import crypto from 'node:crypto';

type Fila = Record<string, any>;
type Filtro = (f: Fila) => boolean;

const valor = (f: Fila, col: string) => {
    // metadata->>school_id
    const m = /^(\w+)->>(\w+)$/.exec(col);
    if (m) return f[m[1]]?.[m[2]];
    return f[col];
};

export function crearBdFalsa(inicial: Record<string, Fila[]>) {
    const tablas: Record<string, Fila[]> = {};
    for (const [t, filas] of Object.entries(inicial)) tablas[t] = filas.map((f) => ({ ...f }));
    const consultas: { tabla: string; op: string; filtros: string[] }[] = [];
    const rpcs: { nombre: string; params: Record<string, any> }[] = [];
    const fallar = new Set<string>();
    /** token de sesión de Supabase → id de usuario (para supabase.auth.getUser). */
    const sesiones: Record<string, string> = {};
    let respuestaRpc: ((n: string, p: any) => { data?: any; error?: any }) | null = null;

    const from = (tabla: string) => {
        tablas[tabla] ??= [];
        const filtros: Filtro[] = [];
        const nombres: string[] = [];
        let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
        let patch: Fila | Fila[] | null = null;
        let orden: { col: string; asc: boolean } | null = null;
        let rango: [number, number] | null = null;
        let tope: number | null = null;
        let devolver = false;
        const b: any = {};
        const f = (nombre: string, fn: (col: string, v?: any) => Filtro) => (col: string, v?: any) => { nombres.push(`${nombre}:${col}`); filtros.push(fn(col, v)); return b; };
        b.eq = f('eq', (c, v) => (r) => valor(r, c) === v);
        b.neq = f('neq', (c, v) => (r) => valor(r, c) !== v);
        b.in = f('in', (c, v) => (r) => (v as any[]).includes(valor(r, c)));
        b.is = f('is', (c, v) => (r) => (v === null ? valor(r, c) == null : valor(r, c) === v));
        b.gt = f('gt', (c, v) => (r) => valor(r, c) > v);
        b.gte = f('gte', (c, v) => (r) => valor(r, c) >= v);
        b.lt = f('lt', (c, v) => (r) => valor(r, c) < v);
        b.lte = f('lte', (c, v) => (r) => valor(r, c) <= v);
        b.like = f('like', (c, v) => (r) => String(valor(r, c) ?? '').startsWith(String(v).replace(/%$/, '')));
        b.order = (col: string, o?: { ascending?: boolean }) => { orden = { col, asc: o?.ascending !== false }; return b; };
        b.limit = (n: number) => { tope = n; return b; };
        b.range = (a: number, z: number) => { rango = [a, z]; return b; };
        b.select = () => { if (op !== 'select') devolver = true; return b; };
        b.insert = (d: Fila | Fila[]) => { op = 'insert'; patch = d; return b; };
        b.update = (d: Fila) => { op = 'update'; patch = d; return b; };
        b.delete = () => { op = 'delete'; return b; };
        const ejecutar = (): { data: any; error: any } => {
            consultas.push({ tabla, op, filtros: nombres });
            const pasa = (r: Fila) => filtros.every((fn) => fn(r));
            if (op === 'insert') {
                if (fallar.has(tabla)) return { data: null, error: { message: 'falla simulada', code: 'XX000' } };
                // La base real pone el uuid por DEFAULT gen_random_uuid(); sin esto todas las filas nuevas tendrían id undefined.
                const nuevas = (Array.isArray(patch) ? patch : [patch!]).map((x) => ({ ...(tabla === 'mcp_grants' && x.id === undefined ? { id: crypto.randomUUID() } : {}), ...x }));
                tablas[tabla].push(...nuevas);
                return { data: devolver ? nuevas : null, error: null };
            }
            if (op === 'update') {
                const tocadas = tablas[tabla].filter(pasa);
                tocadas.forEach((r) => Object.assign(r, patch));
                return { data: devolver ? tocadas : null, error: null };
            }
            if (op === 'delete') {
                const quedan = tablas[tabla].filter((r) => !pasa(r));
                const borradas = tablas[tabla].length - quedan.length;
                tablas[tabla] = quedan;
                return { data: devolver ? new Array(borradas).fill({}) : null, error: null };
            }
            let r = tablas[tabla].filter(pasa);
            if (orden) { const { col, asc } = orden; r = [...r].sort((x, y) => (valor(x, col) > valor(y, col) ? 1 : valor(x, col) < valor(y, col) ? -1 : 0) * (asc ? 1 : -1)); }
            if (rango) r = r.slice(rango[0], rango[1] + 1);
            if (tope != null) r = r.slice(0, tope);
            return { data: r.map((x) => ({ ...x })), error: null };
        };
        b.maybeSingle = async () => { const r = ejecutar(); return { data: (r.data as Fila[] | null)?.[0] ?? null, error: r.error }; };
        b.single = async () => { const r = ejecutar(); return { data: (r.data as Fila[] | null)?.[0] ?? null, error: (r.data as any[])?.length ? null : { message: 'sin filas' } }; };
        b.then = (ok: any, mal: any) => Promise.resolve(ejecutar()).then(ok, mal);
        return b;
    };

    const rpc = async (nombre: string, params: Record<string, any>) => {
        rpcs.push({ nombre, params });
        return respuestaRpc ? respuestaRpc(nombre, params) : { data: null, error: null };
    };

    return {
        supabase: { from, rpc, auth: { getUser: async (token: string) => (sesiones[token] ? { data: { user: { id: sesiones[token] } }, error: null } : { data: { user: null }, error: { message: 'sesión inválida' } }) } },
        tablas, consultas, rpcs, fallar, sesiones,
        alResponderRpc: (fn: (n: string, p: any) => { data?: any; error?: any }) => { respuestaRpc = fn; },
    };
}
