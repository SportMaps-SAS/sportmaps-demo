import { tallasDe, type ArticuloDeCatalogo } from '@/lib/catalogoDeArticulos';

/** Con este número de artículos o menos no se ofrece buscador (es ruido). */
export const MAX_SIN_BUSCADOR = 6;

/** Minúsculas, sin tildes y con espacios colapsados: para buscar y ordenar. */
export function normalizar(s: string | null | undefined): string {
    return (s ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

export function tienePrecio(a: Pick<ArticuloDeCatalogo, 'price'>): boolean {
    return Number.isFinite(a.price) && a.price > 0;
}

/** Filtra por nombre (sin tildes ni mayúsculas); cada palabra escrita debe aparecer. Consulta vacía = todos. */
export function filtrarArticulos(items: readonly ArticuloDeCatalogo[], consulta: string): ArticuloDeCatalogo[] {
    const palabras = normalizar(consulta).split(' ').filter(Boolean);
    if (palabras.length === 0) return [...items];
    return items.filter((a) => {
        const n = normalizar(a.name);
        return palabras.every((p) => n.includes(p));
    });
}

/** Orden alfabético es-CO sin tildes; desempata por precio y por id para que sea estable. */
export function ordenarArticulos(items: readonly ArticuloDeCatalogo[]): ArticuloDeCatalogo[] {
    return [...items].sort((x, y) =>
        normalizar(x.name).localeCompare(normalizar(y.name), 'es-CO')
        || x.price - y.price
        || x.id.localeCompare(y.id));
}

/** ID corto para distinguir homónimos (últimos 4 caracteres). */
export function idCorto(id: string): string {
    return id.slice(-4);
}

/** Claves de nombre repetidas (normalizadas) dentro del catálogo completo. */
export function nombresRepetidos(items: readonly ArticuloDeCatalogo[]): Set<string> {
    const vistos = new Set<string>();
    const repetidos = new Set<string>();
    for (const a of items) {
        const n = normalizar(a.name);
        if (vistos.has(n)) repetidos.add(n); else vistos.add(n);
    }
    return repetidos;
}

/** Texto extra para distinguir artículos con el mismo nombre: tallas, o el ID corto. Vacío si el nombre es único. */
export function detalleDeRepetido(a: ArticuloDeCatalogo, repetidos: ReadonlySet<string>): string {
    if (!repetidos.has(normalizar(a.name))) return '';
    const tallas = tallasDe(a);
    const partes = [tallas.length > 0 ? `tallas ${tallas.join(', ')}` : '', `#${idCorto(a.id)}`].filter(Boolean);
    return partes.join(' · ');
}

export interface GrupoCatalogo {
    clave: 'con-precio' | 'sin-precio';
    titulo: string;
    items: ArticuloDeCatalogo[];
}

/**
 * Filtra, ordena y agrupa. Los de $0 NO se esconden: son artículos reales a los
 * que les falta precio y van en su propio grupo «Sin precio» (al final).
 * No hay categoría en los datos del catálogo, así que solo hay esos dos grupos.
 */
export function agruparCatalogo(items: readonly ArticuloDeCatalogo[], consulta = ''): GrupoCatalogo[] {
    const ordenados = ordenarArticulos(filtrarArticulos(items, consulta));
    const conPrecio = ordenados.filter(tienePrecio);
    const sinPrecio = ordenados.filter((a) => !tienePrecio(a));
    const grupos: GrupoCatalogo[] = [];
    if (conPrecio.length > 0) grupos.push({ clave: 'con-precio', titulo: 'Con precio', items: conPrecio });
    if (sinPrecio.length > 0) grupos.push({ clave: 'sin-precio', titulo: 'Sin precio', items: sinPrecio });
    return grupos;
}

/** ¿Vale la pena mostrar el buscador? */
export function ofreceBuscador(total: number): boolean {
    return total > MAX_SIN_BUSCADOR;
}

/** Valor con el que queda la línea al elegir: el precio, o vacío (null) si no tiene, para obligar a escribirlo. */
export function valorAlElegir(a: Pick<ArticuloDeCatalogo, 'price'>): number | null {
    return tienePrecio(a) ? a.price : null;
}
