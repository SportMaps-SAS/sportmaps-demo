/**
 * Contenedor de formularios de Dinero (spec §2.5): hoja inferior (Drawer) bajo `md`, Dialog desde `md`.
 * El contenido (`children`) es el mismo; solo cambia el contenedor.
 */
import type { ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Drawer, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { useBajoMd } from '@/lib/finanzas/useBajoMd';

export interface HojaAccionProps {
  abierta: boolean;
  onAbiertaChange: (abierta: boolean) => void;
  titulo: string;
  descripcion?: ReactNode;
  children: ReactNode;
  /** Barra de acciones fija abajo (botones con `h-touch`). */
  pie?: ReactNode;
}

export function HojaAccion({ abierta, onAbiertaChange, titulo, descripcion, children, pie }: HojaAccionProps) {
  const bajoMd = useBajoMd();

  if (bajoMd) {
    return (
      <Drawer open={abierta} onOpenChange={onAbiertaChange}>
        <DrawerContent className="max-h-[90dvh]">
          <DrawerHeader className="text-left">
            <DrawerTitle>{titulo}</DrawerTitle>
            {descripcion ? <DrawerDescription>{descripcion}</DrawerDescription> : <DrawerDescription className="sr-only">{titulo}</DrawerDescription>}
          </DrawerHeader>
          <div className="overflow-y-auto px-4 pb-2">{children}</div>
          {pie && <DrawerFooter className="pb-[max(1rem,env(safe-area-inset-bottom))]">{pie}</DrawerFooter>}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={abierta} onOpenChange={onAbiertaChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          {descripcion ? <DialogDescription>{descripcion}</DialogDescription> : <DialogDescription className="sr-only">{titulo}</DialogDescription>}
        </DialogHeader>
        {children}
        {pie && <DialogFooter>{pie}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}
