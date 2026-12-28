/**
 * «+ Aspirante» (solo jornadas de convocatoria): cinco campos y listo.
 * Si la base avisa posibles duplicados, se muestra «¿Es la misma persona?» con la
 * lista; no bloquea: el aspirante ya quedó creado y el metodólogo lo resuelve.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { mensajeDeError, registrarAspirante } from '@/lib/bateria/api';
import type { Posicion, Sexo } from '@/lib/bateria/types';
import { datosAspiranteValidos } from './canchaModel';

interface Props {
  jornadaId: string;
  posiciones: Posicion[];
  abierta: boolean;
  onCerrar: () => void;
  onCreado: () => void;
}

const TIPO_DUP: Record<string, string> = { aspirante: 'Aspirante', unregistered: 'Deportista del club' };

export function FormAspirante({ jornadaId, posiciones, abierta, onCerrar, onCreado }: Props) {
  const [nombre, setNombre] = useState('');
  const [nacimiento, setNacimiento] = useState('');
  const [sexo, setSexo] = useState<Sexo | null>(null);
  const [telefono, setTelefono] = useState('');
  const [posicion, setPosicion] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicados, setDuplicados] = useState<{ tipo: string; id: string; nombre: string }[] | null>(null);

  const limpiar = () => {
    setNombre(''); setNacimiento(''); setSexo(null); setTelefono(''); setPosicion(null);
    setError(null); setDuplicados(null);
  };
  const cerrar = () => { limpiar(); onCerrar(); };

  const falta = datosAspiranteValidos({ nombre, fechaNacimiento: nacimiento });

  const guardar = async () => {
    if (falta) { setError(falta); return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setError('Sin señal: el aspirante se registra cuando vuelva la conexión.');
      return;
    }
    setEnviando(true);
    setError(null);
    try {
      const r = await registrarAspirante(jornadaId, {
        nombre: nombre.trim(),
        fecha_nacimiento: nacimiento || null,
        sexo,
        telefono: telefono.trim() || null,
        posicion_key: posicion,
      });
      onCreado();
      if (r.posibles_duplicados?.length) setDuplicados(r.posibles_duplicados);
      else cerrar();
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Sheet open={abierta} onOpenChange={(o) => { if (!o) cerrar(); }}>
      <SheetContent side="bottom" className="max-h-sheet overflow-y-auto rounded-t-2xl pb-safe-b">
        <SheetHeader className="text-left">
          <SheetTitle>{duplicados ? '¿Es la misma persona?' : 'Nuevo aspirante'}</SheetTitle>
          <SheetDescription>
            {duplicados
              ? 'Quedó registrado. Ya hay alguien parecido en la escuela; el metodólogo revisa si es la misma persona.'
              : 'Quien viene a la convocatoria y todavía no es del club.'}
          </SheetDescription>
        </SheetHeader>

        {duplicados ? (
          <div className="mt-4 space-y-4">
            <ul className="space-y-2">
              {duplicados.map((d) => (
                <li key={`${d.tipo}-${d.id}`} className="rounded-xl border p-3">
                  <p className="font-semibold">{d.nombre}</p>
                  <p className="text-sm text-muted-foreground">{TIPO_DUP[d.tipo] ?? d.tipo}</p>
                </li>
              ))}
            </ul>
            <Button className="min-h-touch w-full" onClick={cerrar}>Entendido</Button>
          </div>
        ) : (
          <form
            className="mt-4 space-y-4"
            onSubmit={(ev) => { ev.preventDefault(); void guardar(); }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="asp-nombre">Nombre completo</Label>
              <Input id="asp-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="off" className="h-touch" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="asp-nac">Fecha de nacimiento</Label>
              <Input id="asp-nac" type="date" value={nacimiento} onChange={(e) => setNacimiento(e.target.value)} className="h-touch" />
            </div>
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">Sexo</legend>
              <div className="flex gap-2">
                {(['F', 'M'] as Sexo[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={sexo === s}
                    onClick={() => setSexo(sexo === s ? null : s)}
                    className={cn('min-h-touch flex-1 rounded-xl border px-3 text-sm font-medium', sexo === s && 'border-foreground bg-foreground text-background')}
                  >
                    {s === 'F' ? 'Mujer' : 'Hombre'}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor="asp-tel">Teléfono (del acudiente si es menor)</Label>
              <Input id="asp-tel" type="tel" inputMode="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} className="h-touch" />
            </div>
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">Posición</legend>
              <div className="flex flex-wrap gap-2">
                {posiciones.map((p) => (
                  <button
                    key={p.position_key}
                    type="button"
                    aria-pressed={posicion === p.position_key}
                    onClick={() => setPosicion(posicion === p.position_key ? null : p.position_key)}
                    className={cn('min-h-touch rounded-xl border px-3 text-sm font-medium', posicion === p.position_key && 'border-foreground bg-foreground text-background')}
                  >
                    {p.nombre}
                  </button>
                ))}
              </div>
            </fieldset>
            {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
            <Button type="submit" className="min-h-touch w-full" disabled={enviando}>
              {enviando ? 'Guardando…' : 'Agregar aspirante'}
            </Button>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
