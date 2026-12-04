/**
 * Controles de captura para el pulgar (mínimo 44 px de toque; aquí 48 px):
 *  - Contador: − «4/5» + para las técnicas (balones buenos por zona).
 *  - CampoNumero: número grande para físicas y medidas; con ± si admite negativos
 *    (flexibilidad), porque el teclado numérico del celular no trae el signo menos.
 */
import { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { leerNumero } from './canchaModel';

interface ContadorProps {
  etiqueta: string;
  texto: string;
  onMenos: () => void;
  onMas: () => void;
  puedeMas: boolean;
  vacio: boolean;
  deshabilitado?: boolean;
}

export function Contador({ etiqueta, texto, onMenos, onMas, puedeMas, vacio, deshabilitado }: ContadorProps) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border bg-background px-2 py-1.5">
      <span className="min-w-0 flex-1 text-sm font-medium leading-tight">{etiqueta}</span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label={`Menos ${etiqueta}`}
          onClick={onMenos}
          disabled={deshabilitado}
          className="flex h-12 w-12 items-center justify-center rounded-xl border bg-muted text-foreground active:scale-95 disabled:opacity-40 motion-reduce:active:scale-100"
        >
          <Minus className="h-5 w-5" aria-hidden="true" />
        </button>
        <span
          aria-live="polite"
          className={cn('w-14 text-center text-xl font-bold tabular-nums', vacio && 'text-muted-foreground')}
        >
          {texto}
        </span>
        <button
          type="button"
          aria-label={`Más ${etiqueta}`}
          onClick={onMas}
          disabled={deshabilitado || !puedeMas}
          className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground active:scale-95 disabled:opacity-40 motion-reduce:active:scale-100"
        >
          <Plus className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

interface CampoNumeroProps {
  id: string;
  etiqueta: string;
  valor: number | null;
  unidad: string;
  admiteNegativos: boolean;
  onCambio: (v: number | null) => void;
  deshabilitado?: boolean;
}

export function CampoNumero({ id, etiqueta, valor, unidad, admiteNegativos, onCambio, deshabilitado }: CampoNumeroProps) {
  const [texto, setTexto] = useState(valor === null ? '' : String(valor).replace('.', ','));
  const [invalido, setInvalido] = useState(false);

  // Si el valor cambia desde afuera (carga, cola), se refleja.
  useEffect(() => {
    const actual = leerNumero(texto);
    if (actual !== valor) setTexto(valor === null ? '' : String(valor).replace('.', ','));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valor]);

  const cambiar = (t: string) => {
    setTexto(t);
    const n = leerNumero(t);
    if (n === undefined) { setInvalido(t !== '-' && t !== '−'); return; }
    setInvalido(false);
    onCambio(n);
  };

  const signo = () => {
    const n = leerNumero(texto);
    if (typeof n === 'number' && n !== 0) cambiar(String(-n).replace('.', ','));
    else if (!texto.startsWith('-')) setTexto(`-${texto}`);
  };

  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border bg-background px-2 py-1.5">
      <label htmlFor={id} className="min-w-0 flex-1 text-sm font-medium leading-tight">{etiqueta}</label>
      <div className="flex items-center gap-1">
        {admiteNegativos && (
          <button
            type="button"
            aria-label={`Cambiar el signo de ${etiqueta}`}
            onClick={signo}
            disabled={deshabilitado}
            className="flex h-12 w-12 items-center justify-center rounded-xl border bg-muted text-lg font-bold disabled:opacity-40"
          >
            ±
          </button>
        )}
        <input
          id={id}
          type="text"
          inputMode={admiteNegativos ? 'text' : 'decimal'}
          enterKeyHint="next"
          autoComplete="off"
          value={texto}
          disabled={deshabilitado}
          aria-invalid={invalido || undefined}
          onChange={(ev) => cambiar(ev.target.value)}
          className={cn(
            'h-12 w-24 rounded-xl border bg-background px-2 text-center text-xl font-bold tabular-nums',
            invalido && 'border-destructive',
          )}
          placeholder="—"
        />
        <span className="w-8 text-sm text-muted-foreground">{unidad}</span>
      </div>
    </div>
  );
}
