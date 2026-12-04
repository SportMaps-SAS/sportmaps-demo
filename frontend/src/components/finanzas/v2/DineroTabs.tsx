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

  useEffect(() => {
    const el = refs.current[activa];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    }
  }, [activa]);

  return (
    <div role="tablist" aria-label="Secciones de Dinero" className="-mx-4 flex gap-1 overflow-x-auto border-b px-4 [scrollbar-width:none]">
      {tabs.map((t) => {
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
            onClick={() => onChange(t.key)}
            className={cn(
              'h-tabs min-w-touch shrink-0 whitespace-nowrap border-b-2 px-4 text-sm font-medium transition-colors',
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
