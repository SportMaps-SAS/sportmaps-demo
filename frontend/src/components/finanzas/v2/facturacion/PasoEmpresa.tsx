import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { avisoMunicipio } from '@/lib/finanzas/asistenteFactura';
import type { PasoProps } from './PasoFacturador';

export function PasoEmpresa({ datos, errores, onCambio }: PasoProps) {
  const aviso = avisoMunicipio(datos.municipioId);
  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="fe-municipioId">Municipio de tu empresa (código)</Label>
        <Input id="fe-municipioId" inputMode="numeric" className="h-touch" value={datos.municipioId}
          onChange={(e) => onCambio({ municipioId: e.target.value })} />
        {aviso && <p className="text-xs text-amber-600 dark:text-amber-400">{aviso}</p>}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="fe-facturarDesde">Facturar cobros desde (opcional)</Label>
        <Input id="fe-facturarDesde" type="date" className="h-touch" value={datos.facturarDesde}
          aria-invalid={!!errores.facturarDesde} onChange={(e) => onCambio({ facturarDesde: e.target.value })} />
        {errores.facturarDesde && <p role="alert" className="text-sm text-destructive">{errores.facturarDesde}</p>}
      </div>
      <div className="flex min-h-touch items-center justify-between gap-3 rounded-lg border px-3">
        <Label htmlFor="fe-taxExcluded" className="text-sm">Tus precios no incluyen IVA</Label>
        <Switch id="fe-taxExcluded" checked={datos.taxExcluded} onCheckedChange={(v) => onCambio({ taxExcluded: v })} />
      </div>
      <div className="flex min-h-touch items-center justify-between gap-3 rounded-lg border px-3">
        <Label htmlFor="fe-consumidorFinal" className="text-sm">Facturar a consumidor final si no dan sus datos</Label>
        <Switch id="fe-consumidorFinal" checked={datos.consumidorFinal} onCheckedChange={(v) => onCambio({ consumidorFinal: v })} />
      </div>
      {datos.consumidorFinal && (
        <div className="grid gap-1.5">
          <Label htmlFor="fe-consumidorFinalMaxCop">Monto máximo a consumidor final, en pesos (opcional)</Label>
          <Input id="fe-consumidorFinalMaxCop" inputMode="numeric" className="h-touch" value={datos.consumidorFinalMaxCop}
            aria-invalid={!!errores.consumidorFinalMaxCop} onChange={(e) => onCambio({ consumidorFinalMaxCop: e.target.value })} />
          {errores.consumidorFinalMaxCop && <p role="alert" className="text-sm text-destructive">{errores.consumidorFinalMaxCop}</p>}
        </div>
      )}
    </div>
  );
}
