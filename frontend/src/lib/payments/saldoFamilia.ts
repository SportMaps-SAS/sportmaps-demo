/**
 * Saldo a favor de la FAMILIA, solo informativo (spec saldo-a-favor-desde-cobros-y-pagos, D-SF1 a):
 * el saldo sigue siendo POR DEPORTISTA (dueño `c:<child_id>`); aquí solo se suma lo de las hermanas
 * para mostrarlo. Archivo PURO (sin supabase); la lectura vive en `saldoFamiliaApi.ts`.
 */
import { formatearPesos } from './aplicarSaldoAFavor';

export interface FilaSaldoEscuela {
  dueno: string;
  nombre?: string | null;
  disponible: number | string | null;
}

export interface HermanaSaldo {
  childId: string;
  nombre: string;
  disponible: number;
  /** Es la deportista abierta en el modal. */
  esActual: boolean;
}

export interface SaldoFamilia {
  hermanas: HermanaSaldo[];
  /** Suma de lo disponible de TODAS las hermanas (la actual incluida). */
  total: number;
  /** Lo disponible de las OTRAS hermanas (no se mueve entre hermanas; solo se informa). */
  deOtras: number;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** El dueño de un saldo de menor es `c:<child_id>`. */
export const duenoDeHija = (childId: string): string => `c:${childId}`;

/**
 * Cruza la familia (de `get_sibling_family`) con las filas de `saldos_a_favor_escuela`.
 * Solo hermanas con saldo > 0 o la actual; nunca negativo ni NaN.
 */
export function armarSaldoFamilia(
  miembros: Array<{ child_id: string; full_name?: string | null; active?: boolean }>,
  filas: FilaSaldoEscuela[],
  childIdActual: string,
): SaldoFamilia {
  const porDueno = new Map<string, number>();
  for (const f of filas) {
    if (!f || typeof f.dueno !== 'string') continue;
    porDueno.set(f.dueno, (porDueno.get(f.dueno) ?? 0) + Math.max(0, num(f.disponible)));
  }
  const visto = new Set<string>();
  const hermanas: HermanaSaldo[] = [];
  for (const m of miembros) {
    if (!m || typeof m.child_id !== 'string' || visto.has(m.child_id)) continue;
    visto.add(m.child_id);
    const disponible = porDueno.get(duenoDeHija(m.child_id)) ?? 0;
    const esActual = m.child_id === childIdActual;
    if (!esActual && (m.active === false || disponible <= 0)) continue;
    hermanas.push({ childId: m.child_id, nombre: (m.full_name ?? '').trim() || 'Deportista', disponible, esActual });
  }
  hermanas.sort((a, b) => Number(b.esActual) - Number(a.esActual) || a.nombre.localeCompare(b.nombre, 'es'));
  const total = hermanas.reduce((s, h) => s + h.disponible, 0);
  const deOtras = hermanas.filter((h) => !h.esActual).reduce((s, h) => s + h.disponible, 0);
  return { hermanas, total, deOtras };
}

/** ¿Vale la pena mostrar el bloque de familia? Solo si alguna OTRA hermana tiene saldo. */
export function hayQueMostrarFamilia(s: SaldoFamilia | null | undefined): s is SaldoFamilia {
  return !!s && s.deOtras > 0;
}

/** Texto informativo del bloque («Saldo de la familia: $X»). */
export function textoSaldoFamilia(s: SaldoFamilia): string {
  return `Saldo de la familia: ${formatearPesos(s.total)}`;
}
