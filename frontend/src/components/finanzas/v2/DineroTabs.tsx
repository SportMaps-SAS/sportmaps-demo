import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import type { DineroTabDef, DineroTabKey } from '@/lib/finanzas/dineroTabs';

interface DineroTabsProps {
  tabs: readonly DineroTabDef[];
  activa: DineroTabKey;
  onChange: (key: DineroTabKey) => void;
}

/** Tira horizontal desplazable (44 px de alto, `h-tabs`); la pestaña activa se centra. */
export function DineroTabs({ tabs, activa, onChange }: DineroTabsProps) {
  const refs = useRef<Partial<Record<DineroTabKey, HTMLButtonElement | null>>>({});

  const primera = useRef(true);
  useEffect(() => {
    const el = refs.current[activa];
    if (el && typeof el.scrollIntoView === 'function') {
      // Al abrir, la pestaña activa queda visible de una vez (sin animación); al cambiar, se desliza.
      el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: primera.current ? 'auto' : 'smooth' });
    }
    primera.current = false;
  }, [activa]);

  /** Flechas/Inicio/Fin mueven el foco entre pestañas; Enter o Espacio activan (patrón WAI-ARIA de pestañas). */
  const alTeclear = (e: React.KeyboardEvent, i: number) => {
    let destino = -1;
    if (e.key === 'ArrowRight') destino = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') destino = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') destino = 0;
    else if (e.key === 'End') destino = tabs.length - 1;
    if (destino < 0) return;
    e.preventDefault();
    refs.current[tabs[destino].key]?.focus();
  };

  return (
    <div role="tablist" aria-label="Secciones de Dinero" className="-mx-4 flex gap-1 overflow-x-auto border-b px-4 [scrollbar-width:none]">
      {tabs.map((t, i) => {
        const seleccionada = t.key === activa;
        return (
          <button
            key={t.key}
            ref={(el) => { refs.current[t.key] = el; }}
            type="button"
            role="tab"
            id={`dinero-tab-${t.key}`}
            aria-selected={seleccionada}
            aria-controls="dinero-panel"
            tabIndex={seleccionada ? 0 : -1}
            onKeyDown={(e) => alTeclear(e, i)}
            onClick={() => onChange(t.key)}
            className={cn(
              'h-tabs min-w-touch shrink-0 whitespace-nowrap border-b-2 px-4 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary',
              seleccionada ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

export default DineroTabs;
