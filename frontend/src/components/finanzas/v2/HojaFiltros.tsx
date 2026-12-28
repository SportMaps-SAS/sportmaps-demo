/**
 * Filtros (spec §2.4): hoja inferior en móvil con contador «2 filtros» sobre el botón;
 * barra en línea desde `md`. Los controles (`children`) son los mismos en ambos.
 */
import { useState, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HojaAccion } from './HojaAccion';
import { useBajoMd } from '@/lib/finanzas/useBajoMd';

export interface HojaFiltrosProps {
  /** Filtros fuera de su valor por defecto (de `useFiltrosUrl().activos`). */
  activos: number;
  onLimpiar: () => void;
  children: ReactNode;
  titulo?: string;
}

export const textoContadorFiltros = (n: number) => (n === 1 ? '1 filtro' : `${n} filtros`);

export function HojaFiltros({ activos, onLimpiar, children, titulo = 'Filtros' }: HojaFiltrosProps) {
  const bajoMd = useBajoMd();
  const [abierta, setAbierta] = useState(false);

  if (!bajoMd) {
    return (
      <div role="group" aria-label={titulo} className="flex flex-wrap items-end gap-3">
        {children}
        {activos > 0 && (
          <Button type="button" variant="ghost" className="h-touch" onClick={onLimpiar}>
            Limpiar filtros
          </Button>
        )}
      </div>
    );
  }

  return (
    <>
      <Button type="button" variant="outline" className="h-touch gap-2" onClick={() => setAbierta(true)}>
        <SlidersHorizontal className="h-4 w-4" aria-hidden />
        {titulo}
        {activos > 0 && <span className="rounded-full bg-primary px-2 text-xs text-primary-foreground">{textoContadorFiltros(activos)}</span>}
      </Button>
      <HojaAccion
        abierta={abierta}
        onAbiertaChange={setAbierta}
        titulo={titulo}
        pie={
          <>
            <Button type="button" className="h-touch" onClick={() => setAbierta(false)}>
              Listo
            </Button>
            {activos > 0 && (
              <Button type="button" variant="ghost" className="h-touch" onClick={onLimpiar}>
                Limpiar filtros
              </Button>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-4">{children}</div>
      </HojaAccion>
    </>
  );
}
