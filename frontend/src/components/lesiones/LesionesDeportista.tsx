/**
 * MOD-37 — Lesiones del club de un deportista (solo Carmel, flag
 * stage_evaluations_enabled). Va dentro de la ficha del deportista del equipo.
 * Registrar, marcar «Ya volvió», editar y borrar. Sin diagnóstico ni fotos:
 * es dato de salud de menores (spec §2.3).
 */
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { todayColombia } from '@/lib/dateUtils';
import {
  CONTEXTOS, ZONAS, diasFuera, etiquetaContexto, etiquetaZona, formDesde, formVacio, lesionVigente, validarLesion,
  type FormLesion, type Lesion, type SujetoLesion,
} from '@/lib/lesiones/lesionesModel';
import { mensajeErrorLesion, useBorrarLesion, useGuardarLesion, useLesionesDeportista } from '@/hooks/useLesionesClub';

function fechaCorta(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });
}

function Chips<T extends string>({ opciones, valor, onCambio, etiqueta }: {
  opciones: readonly { valor: T; etiqueta: string }[]; valor: T | ''; onCambio: (v: T) => void; etiqueta: string;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={etiqueta}>
      {opciones.map((o) => (
        <button
          key={o.valor} type="button" aria-pressed={valor === o.valor} onClick={() => onCambio(o.valor)}
          className={cn('min-h-[36px] rounded-full border px-3 text-sm transition-colors',
            valor === o.valor ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-accent')}
        >
          {o.etiqueta}
        </button>
      ))}
    </div>
  );
}

function FormularioLesion({ inicial, guardando, onGuardar, onCancelar }: {
  inicial: FormLesion; guardando: boolean; onGuardar: (f: FormLesion) => void; onCancelar: () => void;
}) {
  const hoy = todayColombia();
  const [f, setF] = useState<FormLesion>(inicial);
  const set = <K extends keyof FormLesion>(k: K, v: FormLesion[K]) => setF((prev) => ({ ...prev, [k]: v }));
  const enviar = () => {
    const err = validarLesion(f, hoy);
    if (err) { toast.error(err); return; }
    onGuardar(f);
  };
  return (
    <div className="space-y-3 rounded-2xl border bg-card p-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor="les-desde" className="text-xs">Desde</Label>
          <Input id="les-desde" type="date" max={hoy} value={f.started_on} onChange={(e) => set('started_on', e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="les-esperado" className="text-xs">Regreso esperado</Label>
          <Input id="les-esperado" type="date" min={f.started_on} value={f.expected_return_on} onChange={(e) => set('expected_return_on', e.target.value)} />
        </div>
      </div>
      <div className="space-y-1">
        <span className="text-xs font-medium">Zona del cuerpo</span>
        <Chips opciones={ZONAS} valor={f.body_zone} onCambio={(v) => set('body_zone', v)} etiqueta="Zona del cuerpo" />
      </div>
      <div className="space-y-1">
        <span className="text-xs font-medium">¿Dónde pasó?</span>
        <Chips opciones={CONTEXTOS} valor={f.context} onCambio={(v) => set('context', v)} etiqueta="Dónde pasó" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="les-volvio" className="text-xs">Volvió a entrenar (déjalo vacío si sigue lesionado)</Label>
        <Input id="les-volvio" type="date" min={f.started_on} max={hoy} value={f.returned_on} onChange={(e) => set('returned_on', e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="les-nota" className="text-xs">Nota corta (opcional, sin diagnóstico)</Label>
        <Textarea id="les-nota" rows={2} maxLength={500} value={f.note} onChange={(e) => set('note', e.target.value)} />
      </div>
      <div className="flex gap-2">
        <Button className="min-h-touch flex-1" disabled={guardando} onClick={enviar}>{guardando ? 'Guardando…' : 'Guardar'}</Button>
        <Button variant="outline" className="min-h-touch" disabled={guardando} onClick={onCancelar}>Cancelar</Button>
      </div>
    </div>
  );
}

export function LesionesDeportista({ teamId, subjectType, subjectId }: {
  teamId: string; subjectType: SujetoLesion; subjectId: string;
}) {
  const hoy = todayColombia();
  const q = useLesionesDeportista(subjectType, subjectId, true);
  const guardar = useGuardarLesion();
  const borrar = useBorrarLesion();
  const [editando, setEditando] = useState<Lesion | 'nueva' | null>(null);

  const onGuardar = (form: FormLesion) => {
    const id = editando && editando !== 'nueva' ? editando.id : null;
    guardar.mutate({ id, teamId, subjectType, subjectId, form }, {
      onSuccess: () => { toast.success(id ? 'Lesión actualizada.' : 'Lesión registrada.'); setEditando(null); },
      onError: (e) => toast.error(mensajeErrorLesion(e)),
    });
  };

  const yaVolvio = (l: Lesion) => {
    guardar.mutate({ id: l.id, teamId: l.team_id ?? teamId, subjectType, subjectId, form: { ...formDesde(l), returned_on: hoy } }, {
      onSuccess: () => toast.success('Listo: ya volvió a entrenar.'),
      onError: (e) => toast.error(mensajeErrorLesion(e)),
    });
  };

  const onBorrar = (l: Lesion) => {
    if (!window.confirm('¿Borrar esta lesión? Úsalo solo si se registró por error.')) return;
    borrar.mutate(l.id, {
      onSuccess: () => { toast.success('Lesión borrada.'); setEditando(null); },
      onError: (e) => toast.error(mensajeErrorLesion(e)),
    });
  };

  const lesiones = q.data ?? [];

  return (
    <section className="space-y-2" aria-label="Lesiones">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold">Lesiones</h3>
        {editando === null && (
          <Button variant="outline" size="sm" className="min-h-touch" onClick={() => setEditando('nueva')}>
            <Plus className="mr-1 h-4 w-4" aria-hidden /> Registrar lesión
          </Button>
        )}
      </div>

      {editando === 'nueva' && (
        <FormularioLesion inicial={formVacio(hoy)} guardando={guardar.isPending} onGuardar={onGuardar} onCancelar={() => setEditando(null)} />
      )}

      {q.isLoading ? (
        <p className="text-xs text-muted-foreground">Cargando lesiones…</p>
      ) : q.isError ? (
        <p className="text-xs text-muted-foreground">No pudimos traer las lesiones.</p>
      ) : lesiones.length === 0 && editando !== 'nueva' ? (
        <p className="text-xs text-muted-foreground">Sin lesiones registradas.</p>
      ) : (
        <ul className="space-y-1.5">
          {lesiones.map((l) => {
            if (editando !== null && editando !== 'nueva' && editando.id === l.id) {
              return (
                <li key={l.id} className="space-y-2">
                  <FormularioLesion inicial={formDesde(l)} guardando={guardar.isPending} onGuardar={onGuardar} onCancelar={() => setEditando(null)} />
                  <Button variant="ghost" size="sm" className="text-destructive" disabled={borrar.isPending} onClick={() => onBorrar(l)}>
                    Borrar (se registró por error)
                  </Button>
                </li>
              );
            }
            const vigente = lesionVigente(l, hoy);
            const dias = diasFuera(l, hoy);
            return (
              <li key={l.id} className={cn('rounded-xl border p-3 text-sm', vigente && 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {etiquetaZona(l.body_zone)} · {etiquetaContexto(l.context).toLowerCase()}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Desde el {fechaCorta(l.started_on)}
                      {l.returned_on ? ` hasta el ${fechaCorta(l.returned_on)}` : l.expected_return_on ? ` · regreso esperado ${fechaCorta(l.expected_return_on)}` : ''}
                      {` · ${dias} ${dias === 1 ? 'día' : 'días'} fuera`}
                    </p>
                    {l.note && <p className="mt-1 text-xs">{l.note}</p>}
                  </div>
                  {vigente && <span className="shrink-0 rounded-full bg-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-800 dark:text-amber-100">Lesionado</span>}
                </div>
                {editando === null && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {!l.returned_on && (
                      <Button size="sm" className="min-h-touch" disabled={guardar.isPending} onClick={() => yaVolvio(l)}>Ya volvió hoy</Button>
                    )}
                    <Button size="sm" variant="outline" className="min-h-touch" onClick={() => setEditando(l)}>Editar</Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">Solo la ven la escuela y el entrenador del equipo. Mientras dure, la lista lo marca con excusa por lesión y esos días no le bajan la asistencia.</p>
    </section>
  );
}
