/**
 * Lógica pura del presupuesto anual (portada de AccountingBudgetPage con los arreglos vigentes):
 *  - ejecutado en error → «—», nunca $0 (ejecutado = null);
 *  - vaciar una categoría que ya tenía presupuesto lo guarda en 0;
 *  - los gastos sin categoría son una fila propia y cuentan en el ejecutado total;
 *  - montos válidos: numéricos y ≥ 0.
 */
export interface Categoria {
  id: string;
  name: string;
}

export interface PresupuestoGuardado {
  category_id: string;
  amount: number | string;
}

/** Clave del ejecutado de gastos sin categoría. */
export const SIN_CATEGORIA = '__sin_categoria__';

export type Montos = Record<string, string>;

/** Texto de cada campo a partir de lo guardado. */
export function sembrarMontos(guardado: readonly PresupuestoGuardado[]): Montos {
  const out: Montos = {};
  for (const b of guardado) out[b.category_id] = String(Number(b.amount));
  return out;
}

/** Acumula una página de gastos pagados en el mapa de ejecutado (PostgREST corta en 1.000 filas, se pagina fuera). */
export function acumularEjecutado(
  mapa: Record<string, number>,
  filas: readonly { category_id: string | null; amount: number | string }[],
): Record<string, number> {
  for (const e of filas) {
    const k = e.category_id ?? SIN_CATEGORIA;
    mapa[k] = (mapa[k] || 0) + Number(e.amount);
  }
  return mapa;
}

// Sin unión discriminada: el tsconfig del front no es estricto y no la estrecha.
export type ValidacionMontos = { ok: boolean; mensaje?: string };

export function validarMontos(categorias: readonly Categoria[], montos: Montos): ValidacionMontos {
  for (const c of categorias) {
    const raw = montos[c.id];
    if (raw === undefined || raw.trim() === '') continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return { ok: false, mensaje: `«${c.name}»: el presupuesto debe ser un número mayor o igual a 0` };
  }
  return { ok: true };
}

export interface FilaGuardar {
  owner_type: 'school';
  owner_id: string;
  category_id: string;
  period_year: number;
  period_month: 0;
  amount: number;
  created_by: string;
}

/**
 * Filas a guardar: las que tienen monto digitado y las que YA tenían presupuesto y quedaron vacías
 * (se guardan en 0; omitirlas dejaba el valor viejo al recargar).
 */
export function filasParaGuardar(args: {
  categorias: readonly Categoria[];
  montos: Montos;
  guardadas: readonly PresupuestoGuardado[];
  schoolId: string;
  userId: string;
  anio: number;
}): FilaGuardar[] {
  const { categorias, montos, guardadas, schoolId, userId, anio } = args;
  const yaTenian = new Set(guardadas.map((b) => b.category_id));
  return categorias
    .filter((c) => (montos[c.id] !== undefined && montos[c.id] !== '') || yaTenian.has(c.id))
    .map((c) => ({
      owner_type: 'school' as const,
      owner_id: schoolId,
      category_id: c.id,
      period_year: anio,
      period_month: 0 as const,
      amount: Number(montos[c.id]) || 0,
      created_by: userId,
    }));
}

/** ¿Lo digitado es distinto de lo guardado? (para avisar «sin cambios»). */
export function hayCambios(montos: Montos, guardadas: readonly PresupuestoGuardado[], categorias: readonly Categoria[]): boolean {
  const base = sembrarMontos(guardadas);
  return categorias.some((c) => Number(montos[c.id] || 0) !== Number(base[c.id] || 0));
}

export interface TotalesPresupuesto {
  presupuestado: number;
  /** null = el ejecutado no se pudo leer: la pantalla pone «—». */
  ejecutado: number | null;
  disponible: number | null;
}

export function totalesPresupuesto(
  categorias: readonly Categoria[],
  montos: Montos,
  ejecutado: Record<string, number> | null | undefined,
): TotalesPresupuesto {
  let presupuestado = 0;
  for (const c of categorias) presupuestado += Number(montos[c.id] || 0);
  if (!ejecutado) return { presupuestado, ejecutado: null, disponible: null };
  // El ejecutado total incluye lo que no tiene categoría.
  const total = Object.values(ejecutado).reduce((a, v) => a + v, 0);
  return { presupuestado, ejecutado: total, disponible: presupuestado - total };
}

export interface FilaCategoria {
  id: string;
  nombre: string;
  presupuesto: number;
  ejecutado: number;
  /** 0 si no hay presupuesto. */
  pct: number;
  excedido: boolean;
  sinCategoria?: boolean;
}

/** Filas por categoría + la fila «Sin categoría» si hay gasto sin categoría. Sin ejecutado legible → ejecutado null no aplica: no se llama. */
export function filasPorCategoria(
  categorias: readonly Categoria[],
  montos: Montos,
  ejecutado: Record<string, number>,
): FilaCategoria[] {
  const filas: FilaCategoria[] = categorias.map((c) => {
    const presupuesto = Number(montos[c.id] || 0);
    const exec = ejecutado[c.id] || 0;
    return {
      id: c.id,
      nombre: c.name,
      presupuesto,
      ejecutado: exec,
      pct: presupuesto > 0 ? (exec / presupuesto) * 100 : 0,
      excedido: presupuesto > 0 && exec > presupuesto,
    };
  });
  const sin = ejecutado[SIN_CATEGORIA] ?? 0; // palabras-lint: ok · clave ausente en un mapa ya cargado = sin gasto sin categoría; con error el ejecutado ni llega aquí
  if (sin > 0) {
    filas.push({ id: SIN_CATEGORIA, nombre: 'Sin categoría', presupuesto: 0, ejecutado: sin, pct: 0, excedido: false, sinCategoria: true });
  }
  return filas;
}
