/** Selector de periodo (mes / trimestre / año / rango). Controlado: `valor` y `onChange` usan `Periodo` de lib/finanzas/periodo. */
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  esFuturo, etiquetaPeriodo, mesActual, moverPeriodo, rangoDe, type Periodo,
} from '@/lib/finanzas/periodo';
import { todayColombia } from '@/lib/dateUtils';

export type ModoPeriodo = Periodo['tipo'];

export interface SelectorPeriodoProps {
  valor: Periodo;
  onChange: (p: Periodo) => void;
  /** Modos disponibles; con más de uno aparece el selector de modo. Por defecto solo `mes`. */
  modos?: readonly ModoPeriodo[];
  /** Permitir navegar a periodos futuros (por defecto no). */
  permitirFuturo?: boolean;
}

const NOMBRE_MODO: Record<ModoPeriodo, string> = { mes: 'Mes', trim: 'Trimestre', anio: 'Año', rango: 'Rango' };

function cambiarModo(actual: Periodo, modo: ModoPeriodo): Periodo {
  const hoy = todayColombia();
  const ref = rangoDe(actual).desde.slice(0, 7) || mesActual(hoy);
  const [y, m] = ref.split('-').map(Number);
  switch (modo) {
    case 'mes':
      return { tipo: 'mes', mes: ref };
    case 'trim':
      return { tipo: 'trim', anio: y, q: (Math.ceil(m / 3)) as 1 | 2 | 3 | 4 };
    case 'anio':
      return { tipo: 'anio', anio: y };
    case 'rango':
      return { tipo: 'rango', ...rangoDe(actual) };
  }
}

export function SelectorPeriodo({ valor, onChange, modos = ['mes'], permitirFuturo = false }: SelectorPeriodoProps) {
  const siguiente = moverPeriodo(valor, 1);
  const noHaySiguiente = valor.tipo === 'rango' || (!permitirFuturo && esFuturo(siguiente));

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Periodo">
      {modos.length > 1 && (
        <select
          aria-label="Tipo de periodo"
          className="h-touch rounded-md border border-input bg-background px-3 text-sm"
          value={valor.tipo}
          onChange={(e) => onChange(cambiarModo(valor, e.target.value as ModoPeriodo))}
        >
          {modos.map((m) => (
            <option key={m} value={m}>{NOMBRE_MODO[m]}</option>
          ))}
        </select>
      )}

      {valor.tipo === 'rango' ? (
        <>
          <label className="flex items-center gap-2 text-sm">
            Desde
            <input
              type="date"
              className="h-touch rounded-md border border-input bg-background px-2"
              value={valor.desde}
              max={valor.hasta}
              onChange={(e) => e.target.value && onChange({ tipo: 'rango', desde: e.target.value, hasta: valor.hasta })}
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            Hasta
            <input
              type="date"
              className="h-touch rounded-md border border-input bg-background px-2"
              value={valor.hasta}
              min={valor.desde}
              onChange={(e) => e.target.value && onChange({ tipo: 'rango', desde: valor.desde, hasta: e.target.value })}
            />
          </label>
        </>
      ) : (
        <>
          <Button type="button" variant="outline" size="icon" className="h-touch w-touch" aria-label="Periodo anterior" onClick={() => onChange(moverPeriodo(valor, -1))}>
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Button>
          <span aria-live="polite" className="min-w-[9rem] text-center text-sm font-medium capitalize">{etiquetaPeriodo(valor)}</span>
          <Button type="button" variant="outline" size="icon" className="h-touch w-touch" aria-label="Periodo siguiente" disabled={noHaySiguiente} onClick={() => onChange(siguiente)}>
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
        </>
      )}
    </div>
  );
}
