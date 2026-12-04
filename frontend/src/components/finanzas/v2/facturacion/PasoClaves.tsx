import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { DatosAsistente } from '@/lib/finanzas/asistenteFactura';
import type { PasoProps } from './PasoFacturador';

const CAMPOS: Array<{ k: keyof DatosAsistente; etiqueta: string; tipo: 'text' | 'password' }> = [
  { k: 'clientId', etiqueta: 'Client ID', tipo: 'text' },
  { k: 'clientSecret', etiqueta: 'Client Secret', tipo: 'password' },
  { k: 'username', etiqueta: 'Usuario', tipo: 'text' },
  { k: 'password', etiqueta: 'Contraseña', tipo: 'password' },
];

export function PasoClaves({ datos, errores, onCambio, tieneExistente }: PasoProps & { tieneExistente?: boolean }) {
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        Se guardan cifradas en el servidor y nunca se vuelven a mostrar.
        {tieneExistente ? ' Si las dejas en blanco, se conservan las que ya tienes.' : ''}
      </p>
      {CAMPOS.map(({ k, etiqueta, tipo }) => (
        <div key={k} className="grid gap-1.5">
          <Label htmlFor={`fe-${k}`}>{etiqueta}</Label>
          <Input
            id={`fe-${k}`}
            type={tipo}
            className="h-touch"
            autoComplete="off"
            spellCheck={false}
            value={String(datos[k])}
            aria-invalid={!!errores[k]}
            onChange={(e) => onCambio({ [k]: e.target.value })}
          />
          {errores[k] && <p role="alert" className="text-sm text-destructive">{errores[k]}</p>}
        </div>
      ))}
    </div>
  );
}
