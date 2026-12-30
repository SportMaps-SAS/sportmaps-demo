/**
 * Contacto de scouting del club (solo administración): es el único contacto que ve un ojeador.
 * Si el módulo no está disponible para la escuela (403/503) o falla la carga, no pinta nada.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LIMITES_CONTACTO, scoutingApi } from '@/lib/scouting/scoutingApi';

type Campo = keyof typeof LIMITES_CONTACTO;
const CAMPOS: Array<{ k: Campo; etiqueta: string; type?: string }> = [
  { k: 'nombre', etiqueta: 'Nombre' },
  { k: 'cargo', etiqueta: 'Cargo' },
  { k: 'correo', etiqueta: 'Correo', type: 'email' },
  { k: 'telefono', etiqueta: 'Teléfono', type: 'tel' },
];

export function ContactoScoutingEditor({ schoolId }: { schoolId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['scouting-contacto', schoolId], queryFn: () => scoutingApi.contacto(schoolId), retry: false, staleTime: 60_000 });
  const [v, setV] = useState<Record<Campo, string>>({ nombre: '', cargo: '', correo: '', telefono: '' });
  useEffect(() => {
    const c = q.data?.contacto;
    if (c) setV({ nombre: c.nombre ?? '', cargo: c.cargo ?? '', correo: c.correo ?? '', telefono: c.telefono ?? '' });
  }, [q.data?.contacto]);

  const guardar = useMutation({
    mutationFn: () => scoutingApi.guardarContacto(schoolId, {
      nombre: v.nombre.trim(), cargo: v.cargo.trim() || null, correo: v.correo.trim() || null, telefono: v.telefono.trim() || null,
    }),
    onSuccess: () => { toast.success('Contacto de scouting guardado.'); void qc.invalidateQueries({ queryKey: ['scouting-contacto', schoolId] }); },
    onError: () => toast.error('No se pudo guardar el contacto. Revisa el correo e inténtalo de nuevo.'),
  });

  if (!q.data) return null;
  const correoMal = v.correo.trim() !== '' && !v.correo.includes('@');
  const invalido = v.nombre.trim() === '' || correoMal;

  return (
    <section className="space-y-3 rounded-xl border p-3" aria-label="Contacto de scouting del club">
      <div>
        <h4 className="text-sm font-semibold">Contacto de scouting del club</h4>
        <p className="text-xs text-muted-foreground">Es la única persona a la que un ojeador puede escribir. Nunca se muestra el contacto del deportista ni de su familia.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {CAMPOS.map(({ k, etiqueta, type }) => (
          <div key={k} className="space-y-1">
            <Label htmlFor={`sc-contacto-${k}`}>{etiqueta}</Label>
            <Input id={`sc-contacto-${k}`} type={type ?? 'text'} value={v[k]} maxLength={LIMITES_CONTACTO[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
            <p className="text-right text-xs text-muted-foreground">{v[k].length}/{LIMITES_CONTACTO[k]}</p>
          </div>
        ))}
      </div>
      {correoMal && <p className="text-xs text-destructive" role="alert">El correo debe tener una @.</p>}
      <Button type="button" size="sm" disabled={invalido || guardar.isPending} onClick={() => guardar.mutate()}>
        {guardar.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
        Guardar contacto
      </Button>
    </section>
  );
}
