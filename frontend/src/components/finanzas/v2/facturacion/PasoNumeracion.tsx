import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { PasoProps } from './PasoFacturador';

export function PasoNumeracion({ datos, errores, onCambio }: PasoProps) {
  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="fe-numberingRangeId">Consecutivo de tus facturas</Label>
        <Input id="fe-numberingRangeId" inputMode="numeric" className="h-touch" value={datos.numberingRangeId}
          aria-invalid={!!errores.numberingRangeId} onChange={(e) => onCambio({ numberingRangeId: e.target.value })} />
        <p className="text-xs text-muted-foreground">Es el número del rango que creaste en el portal de tu facturador.</p>
        {errores.numberingRangeId && <p role="alert" className="text-sm text-destructive">{errores.numberingRangeId}</p>}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="fe-creditNoteRangeId">Consecutivo de correcciones (opcional)</Label>
        <Input id="fe-creditNoteRangeId" inputMode="numeric" className="h-touch" value={datos.creditNoteRangeId}
          aria-invalid={!!errores.creditNoteRangeId} onChange={(e) => onCambio({ creditNoteRangeId: e.target.value })} />
        <p className="text-xs text-muted-foreground">
          Sin esto no podrás corregir una factura mal emitida. Una corrección se emite con una nota crédito.
        </p>
        {errores.creditNoteRangeId && <p role="alert" className="text-sm text-destructive">{errores.creditNoteRangeId}</p>}
      </div>
    </div>
  );
}
