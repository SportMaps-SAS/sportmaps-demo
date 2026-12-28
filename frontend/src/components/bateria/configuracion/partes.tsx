/** Piezas chicas compartidas por las secciones de la configuración. */
import type { ReactNode } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Aviso({ tono = 'info', titulo, children, className }: {
  tono?: 'info' | 'alerta'; titulo?: string; children?: ReactNode; className?: string;
}) {
  const Icono = tono === 'alerta' ? AlertTriangle : Info;
  return (
    <div
      role={tono === 'alerta' ? 'alert' : 'note'}
      className={cn(
        'flex items-start gap-2 rounded-xl border p-3 text-sm',
        tono === 'alerta'
          ? 'border-amber-500/40 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
          : 'border-primary/20 bg-primary/5',
        className,
      )}
    >
      <Icono className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="space-y-1">
        {titulo && <p className="font-semibold">{titulo}</p>}
        {children}
      </div>
    </div>
  );
}

export function ListaErrores({ errores, className }: { errores: string[]; className?: string }) {
  if (!errores.length) return null;
  return (
    <ul role="alert" className={cn('list-disc space-y-1 rounded-xl border border-destructive/30 bg-destructive/5 p-3 pl-7 text-sm text-destructive', className)}>
      {errores.slice(0, 12).map((e, i) => <li key={i}>{e}</li>)}
      {errores.length > 12 && <li>… y {errores.length - 12} más.</li>}
    </ul>
  );
}

export function SoloLectura({ children }: { children?: ReactNode }) {
  return (
    <p className="text-sm text-muted-foreground">
      {children ?? 'Solo lectura: esto lo cambia un administrador de la escuela.'}
    </p>
  );
}
