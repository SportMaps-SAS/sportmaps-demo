/**
 * Base y Graph API falsas para las pruebas de Meta (meta.routes, meta-sync).
 * No es un test: lo importan los *.test.ts (desde la fábrica de vi.mock).
 *
 *   · `base`: cliente con la forma de supabase-js que anota cada llamada
 *     (tabla, operación, payload, filtros) y contesta con `base.responder`.
 *   · `respuestaMeta` / `instalarMetaFalsa`: fetch simulado para graph.facebook.com;
 *     lo demás (el servidor de prueba en 127.0.0.1) va al fetch real.
 */

export interface Llamada {
    tabla: string;
    op: 'select' | 'update' | 'upsert' | 'insert' | 'delete';
    payload?: any;
    opciones?: any;
    columnas?: string;
    filtros: [string, ...any[]][];
    single: boolean;
}

type Resp = { data: any; error: any };

export const base = {
    llamadas: [] as Llamada[],
    responder: ((_l: Llamada): Resp => ({ data: null, error: null })) as (l: Llamada) => Resp,
    reset(): void {
        this.llamadas = [];
        this.responder = () => ({ data: null, error: null });
    },
    cliente: {
        from(tabla: string) {
            const ll: Llamada = { tabla, op: 'select', filtros: [], single: false };
            let opFijada = false;
            const fin = (): Promise<Resp> => {
                base.llamadas.push(ll);
                return Promise.resolve(base.responder(ll));
            };
            const q: any = {
                select(cols?: string) { if (!opFijada) { ll.op = 'select'; opFijada = true; } ll.columnas = cols; return q; },
                update(payload: any) { ll.op = 'update'; opFijada = true; ll.payload = payload; return q; },
                upsert(payload: any, opciones?: any) { ll.op = 'upsert'; opFijada = true; ll.payload = payload; ll.opciones = opciones; return q; },
                insert(payload: any) { ll.op = 'insert'; opFijada = true; ll.payload = payload; return q; },
                delete() { ll.op = 'delete'; opFijada = true; return q; },
                maybeSingle() { ll.single = true; return fin(); },
                single() { ll.single = true; return fin(); },
                then(ok: any, ko: any) { return fin().then(ok, ko); },
            };
            for (const f of ['eq', 'neq', 'or', 'not', 'gte', 'lte', 'gt', 'lt', 'in', 'is', 'order', 'limit', 'range']) {
                q[f] = (...args: any[]) => { ll.filtros.push([f, ...args]); return q; };
            }
            return q;
        },
    },
};

export const filtro = (l: Llamada, nombre: string, col?: string) =>
    l.filtros.find((f) => f[0] === nombre && (col === undefined || f[1] === col));

export function respuestaMeta(status: number, body: unknown): Response {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
    } as unknown as Response;
}

export const errorMeta = (code: number, subcode?: number, status = 400) =>
    respuestaMeta(status, { error: { message: `falla ${code}`, code, ...(subcode ? { error_subcode: subcode } : {}) } });

/**
 * Reemplaza `globalThis.fetch`: lo de graph.facebook.com lo contesta `rutas`
 * (y queda anotado en `pedidos`); lo demás va al fetch real.
 */
export function instalarMetaFalsa(rutas: (u: URL) => Response | Promise<Response>) {
    const real = globalThis.fetch;
    const pedidos: URL[] = [];
    globalThis.fetch = (async (input: any, init?: any) => {
        const url = typeof input === 'string' ? input : input?.url ?? String(input);
        if (url.startsWith('https://graph.facebook.com/')) {
            const u = new URL(url);
            pedidos.push(u);
            return rutas(u);
        }
        return real(input, init);
    }) as typeof fetch;
    return { pedidos, restaurar: () => { globalThis.fetch = real; }, real };
}
