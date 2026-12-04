import { cn } from '@/lib/utils';
import type { DatosAsistente, ErroresAsistente } from '@/lib/finanzas/asistenteFactura';

export interface PasoProps {
  datos: DatosAsistente;
  errores: ErroresAsistente;
  onCambio: (parcial: Partial<DatosAsistente>) => void;
}

const NOMBRES: Record<string, string> = { factus: 'Factus' };

export function PasoFacturador({ datos, errores, onCambio, supported }: PasoProps & { supported: string[] }) {
  const opciones = supported.length ? supported : ['factus'];
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        {opciones.length === 1 ? 'Por ahora trabajamos con este facturador electrónico autorizado por la DIAN.' : 'Elige el facturador con el que tienes cuenta.'}
      </p>
      <div role="radiogroup" aria-label="Facturador" className="grid gap-2">
        {opciones.map((p) => {
          const activo = datos.provider === p;
          return (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={activo}
              onClick={() => onCambio({ provider: p })}
              className={cn('min-h-touch rounded-lg border px-4 py-2 text-left text-sm font-medium', activo ? 'border-primary bg-primary/5' : 'border-border')}
            >
              {NOMBRES[p] ?? p}
            </button>
          );
        })}
      </div>
      {errores.provider && <p role="alert" className="text-sm text-destructive">{errores.provider}</p>}
    </div>
  );
}
