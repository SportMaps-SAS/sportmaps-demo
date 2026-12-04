/**
 * Filtros en la URL (spec finanzas-v2-front §2.4).
 * - Los valores por defecto NO se escriben (URL limpia); un valor inválido cae al default.
 * - `set` usa replace (filtros); cambiar `tab` usa push, para que «atrás» vuelva a la pestaña anterior.
 */
import { useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { esMesValido } from './periodo';

export type DefFiltro<V> = V | (() => V);

export type EsquemaFiltro =
  | { tipo: 'enum'; valores: readonly string[]; def: DefFiltro<string> }
  | { tipo: 'mes'; def: DefFiltro<string> }
  | { tipo: 'texto'; def: DefFiltro<string> }
  | { tipo: 'bool'; def: DefFiltro<boolean> };

export type Esquema = Record<string, EsquemaFiltro>;

export type ValorDe<F extends EsquemaFiltro> = F extends { tipo: 'bool' } ? boolean : string;
export type Valores<E extends Esquema> = { [K in keyof E]: ValorDe<E[K]> };

const defDe = <V,>(d: DefFiltro<V>): V => (typeof d === 'function' ? (d as () => V)() : d);

function leer(f: EsquemaFiltro, crudo: string | null): string | boolean {
  const def = defDe(f.def);
  if (crudo === null || crudo === '') return def;
  switch (f.tipo) {
    case 'enum':
      return f.valores.includes(crudo) ? crudo : def;
    case 'mes':
      return esMesValido(crudo) ? crudo : def;
    case 'texto':
      return crudo;
    case 'bool':
      return crudo === '1' || crudo === 'true' ? true : crudo === '0' || crudo === 'false' ? false : def;
  }
}

function escribir(v: string | boolean): string {
  return typeof v === 'boolean' ? (v ? '1' : '0') : v;
}

export interface OpcionesSet {
  /** Fuerza push (por defecto solo push si cambia `tab`). */
  push?: boolean;
}

export function useFiltrosUrl<E extends Esquema>(esquema: E) {
  const [params, setParams] = useSearchParams();
  const ref = useRef(esquema);
  ref.current = esquema;

  const claves = Object.keys(esquema).join('|');
  const crudo = Object.keys(esquema).map((k) => params.get(k) ?? '').join('\u0001');

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const valores = useMemo(() => {
    const out: Record<string, string | boolean> = {};
    for (const [k, f] of Object.entries(ref.current)) out[k] = leer(f, params.get(k));
    return out as Valores<E>;
    // `crudo` ya resume lo que importa de la URL; los defaults dinámicos (hoy) se leen en cada cambio de URL.
  }, [claves, crudo]);

  const set = useCallback(
    (parcial: Partial<Valores<E>>, opciones?: OpcionesSet) => {
      const esq = ref.current;
      const cambiaTab = 'tab' in parcial && 'tab' in esq;
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(parcial)) {
            const f = esq[k];
            if (!f || v === undefined) continue;
            const val = leer(f, escribir(v as string | boolean));
            if (val === defDe(f.def)) next.delete(k);
            else next.set(k, escribir(val));
          }
          return next;
        },
        { replace: !(opciones?.push ?? cambiaTab) },
      );
    },
    [setParams],
  );

  /** Quita todos los filtros del esquema (o solo `claves`) de la URL, sin tocar `tab`. */
  const limpiar = useCallback(
    (soloClaves?: readonly (keyof E & string)[]) => {
      const esq = ref.current;
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const k of soloClaves ?? Object.keys(esq)) if (k !== 'tab') next.delete(k);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  /** Cuántos filtros se apartan del default, sin contar `tab` ni `mes` (para el «2 filtros» del botón). */
  const activos = useMemo(
    () =>
      Object.entries(ref.current).filter(([k, f]) => k !== 'tab' && k !== 'mes' && (valores as Record<string, unknown>)[k] !== defDe(f.def)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [valores],
  );

  return { valores, set, limpiar, activos };
}
