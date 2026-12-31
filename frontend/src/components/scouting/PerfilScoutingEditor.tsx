/**
 * Perfil de scouting del deportista, redactado por el entrenador o la administración.
 * Lo revisa el acudiente antes de compartir. Si el club no tiene scouting encendido, no pinta nada.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { LIMITES_PERFIL, scoutingApi, type PerfilScouting, type SujetoScouting } from '@/lib/scouting/scoutingApi';

type Campo = keyof PerfilScouting;
const CAMPOS: Array<{ k: Campo; etiqueta: string; ayuda: string; largo: boolean }> = [
  { k: 'posicion_secundaria', etiqueta: 'Posición secundaria', ayuda: 'Otra posición en la que también rinde.', largo: false },
  { k: 'aporta', etiqueta: 'Lo que aporta', ayuda: 'Qué le suma a un equipo, en pocas frases.', largo: true },
  { k: 'mirar', etiqueta: 'Qué debe mirar el ojeador', ayuda: 'Lo que se ve mejor en cancha que en números.', largo: true },
  { k: 'disponibilidad', etiqueta: 'Disponibilidad', ayuda: 'Por ejemplo: pruebas en enero, fines de semana.', largo: true },
  { k: 'situacion', etiqueta: 'Situación deportiva', ayuda: 'Club en el que está inscrito, carta de salida, etc.', largo: true },
];
const VACIO: Record<Campo, string> = { posicion_secundaria: '', aporta: '', mirar: '', disponibilidad: '', situacion: '' };

export function PerfilScoutingEditor({ subjectType, subjectId }: { subjectType: SujetoScouting; subjectId: string }) {
  const qc = useQueryClient();
  const estado = useQuery({
    queryKey: ['scouting-estado', subjectType, subjectId],
    queryFn: () => scoutingApi.estado(subjectType, subjectId),
    staleTime: 60_000,
    retry: false,
  });
  const [v, setV] = useState<Record<Campo, string>>(VACIO);
  useEffect(() => {
    const p = estado.data?.perfil;
    setV(p ? {
      posicion_secundaria: p.posicion_secundaria ?? '', aporta: p.aporta ?? '', mirar: p.mirar ?? '',
      disponibilidad: p.disponibilidad ?? '', situacion: p.situacion ?? '',
    } : VACIO);
  }, [estado.data?.perfil]);

  const guardar = useMutation({
    mutationFn: () => {
      const norm = (t: string) => (t.trim() === '' ? null : t.trim());
      return scoutingApi.guardarPerfil(subjectType, subjectId, {
        posicion_secundaria: norm(v.posicion_secundaria), aporta: norm(v.aporta), mirar: norm(v.mirar),
        disponibilidad: norm(v.disponibilidad), situacion: norm(v.situacion),
      });
    },
    onSuccess: () => { toast.success('Perfil de scouting guardado.'); void qc.invalidateQueries({ queryKey: ['scouting-estado', subjectType, subjectId] }); },
    onError: () => toast.error('No se pudo guardar el perfil. Inténtalo de nuevo.'),
  });

  if (!estado.data?.habilitado) return null;

  return (
    <section className="space-y-3 rounded-xl border p-3" aria-label="Perfil de scouting">
      <div>
        <h4 className="text-sm font-semibold">Perfil de scouting</h4>
        <p className="text-xs text-muted-foreground">Lo que leerá un ojeador si la familia decide compartir la ficha. Escríbelo pensando en alguien de afuera.</p>
      </div>
      {CAMPOS.map(({ k, etiqueta, ayuda, largo }) => {
        const max = LIMITES_PERFIL[k];
        const id = `scouting-${subjectId}-${k}`;
        return (
          <div key={k} className="space-y-1">
            <Label htmlFor={id}>{etiqueta}</Label>
            {largo
              ? <Textarea id={id} value={v[k]} maxLength={max} rows={3} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
              : <Input id={id} value={v[k]} maxLength={max} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}
            <p className="flex justify-between text-xs text-muted-foreground">
              <span>{ayuda}</span>
              <span aria-label={`${v[k].length} de ${max} caracteres`}>{v[k].length}/{max}</span>
            </p>
          </div>
        );
      })}
      <Button type="button" size="sm" disabled={guardar.isPending} onClick={() => guardar.mutate()}>
        {guardar.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
        Guardar perfil
      </Button>
    </section>
  );
}
