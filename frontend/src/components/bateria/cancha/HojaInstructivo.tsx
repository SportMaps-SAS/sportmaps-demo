/** «¿Cómo es?»: hoja inferior con el instructivo de la prueba y el dibujo del montaje. */
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { Posicion, Prueba } from '@/lib/bateria/types';
import { quienLaHace } from './canchaModel';

interface Props {
  prueba: Prueba | null;
  posiciones: Posicion[];
  abierta: boolean;
  onCerrar: () => void;
}

export function HojaInstructivo({ prueba, posiciones, abierta, onCerrar }: Props) {
  const quien = prueba ? quienLaHace(prueba, posiciones) : null;
  const porPosicion = prueba
    ? posiciones.filter((p) => prueba.por_posicion?.[p.position_key]).map((p) => ({ nombre: p.nombre, texto: prueba.por_posicion[p.position_key] }))
    : [];
  return (
    <Sheet open={abierta} onOpenChange={(o) => { if (!o) onCerrar(); }}>
      <SheetContent side="bottom" className="max-h-sheet overflow-y-auto rounded-t-2xl pb-safe-b">
        <SheetHeader className="text-left">
          <SheetTitle>{prueba?.nombre ?? 'Prueba'}</SheetTitle>
          <SheetDescription>{quien ?? 'La hacen todos.'}</SheetDescription>
        </SheetHeader>
        {prueba && (
          <div className="mt-4 space-y-4 text-base leading-relaxed">
            {prueba.montaje_url && (
              <img
                src={prueba.montaje_url}
                alt={`Montaje de ${prueba.nombre}`}
                className="w-full rounded-xl border bg-muted object-contain"
                loading="lazy"
              />
            )}
            <p className="whitespace-pre-line">{prueba.instructivo || 'Esta prueba todavía no tiene instructivo.'}</p>
            {porPosicion.length > 0 && (
              <ul className="space-y-1 rounded-xl bg-muted p-3 text-sm">
                {porPosicion.map((x) => (
                  <li key={x.nombre}><span className="font-semibold">{x.nombre}:</span> {x.texto}</li>
                ))}
              </ul>
            )}
            {prueba.total ? (
              <p className="text-sm text-muted-foreground">Son {prueba.total} balones. Anota solo lo bueno: lo malo sale solo.</p>
            ) : null}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
