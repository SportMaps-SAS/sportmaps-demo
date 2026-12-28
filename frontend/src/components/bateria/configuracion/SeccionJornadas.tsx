/**
 * «Jornadas»: abrir (convocatoria / trimestre / libre) y cerrar o reabrir. Admin o
 * metodólogo (bateria_abrir_jornada / bateria_cerrar_jornada). Cerrar una jornada no
 * cierra los resultados: solo impide anotar nuevos.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Lock, LockOpen, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { EmptyNote, InlineError, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import * as api from '@/lib/bateria/api';
import * as cfg from '@/lib/bateria/configuracion';
import type { Bateria, Jornada } from '@/lib/bateria/types';
import {
  ETIQUETA_TIPO_JORNADA, formJornadaVacio, jornadaAPayload, nombreSugerido, ordenarJornadas, validarJornada,
  type FormJornada,
} from './configuracionModel';
import { CLAVE } from './useConfiguracion';
import { ListaErrores } from './partes';

const NINGUNA = '__ninguna__';

function hoyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function AbrirJornadaDialog({ schoolId, activas, onCerrar, onAbierta }: {
  schoolId: string; activas: Bateria[]; onCerrar: () => void; onAbierta: () => void;
}) {
  const [f, setF] = useState<FormJornada>(() => {
    const base = formJornadaVacio(activas[0]?.id ?? '', hoyLocal());
    return { ...base, nombre: nombreSugerido(base.tipo, base.fecha_inicio) };
  });
  const [nombreTocado, setNombreTocado] = useState(false);
  const [errores, setErrores] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);

  const sedes = useQuery({ queryKey: [CLAVE, 'sedes', schoolId], queryFn: () => cfg.listarSedes(schoolId).catch(() => []) });
  const grupos = useQuery({ queryKey: [CLAVE, 'grupos', schoolId], queryFn: () => cfg.listarGrupos(schoolId).catch(() => []) });
  const ofertas = useQuery({
    queryKey: [CLAVE, 'ofertas', schoolId],
    queryFn: () => cfg.listarOfertasConvocatoria(schoolId).catch(() => []),
    enabled: f.tipo === 'convocatoria',
  });
  const nombreSede = (sedes.data ?? []).find((s) => s.id === f.branch_id)?.nombre ?? null;
  const gruposVisibles = (grupos.data ?? []).filter((g) => !f.branch_id || !g.branch_id || g.branch_id === f.branch_id);

  function set(cambios: Partial<FormJornada>) {
    setF((x) => {
      const n = { ...x, ...cambios };
      if (!nombreTocado) {
        const sede = (sedes.data ?? []).find((s) => s.id === n.branch_id)?.nombre ?? null;
        n.nombre = nombreSugerido(n.tipo, n.fecha_inicio, sede);
      }
      return n;
    });
  }

  async function abrir() {
    const e = validarJornada(f);
    setErrores(e);
    if (e.length) return;
    setGuardando(true);
    try {
      await cfg.abrirJornada(jornadaAPayload(schoolId, f));
      toast.success('Jornada abierta: los entrenadores ya pueden anotar.');
      onAbierta();
    } catch (err) {
      setErrores([cfg.mensajeDeError(err)]);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onCerrar(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Abrir jornada</DialogTitle>
          <DialogDescription>Una toma de pruebas: una convocatoria, un trimestre o una toma libre.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {activas.length > 1 && (
            <div className="space-y-1 sm:col-span-2">
              <Label>Batería</Label>
              <Select value={f.bateria_id} onValueChange={(v) => set({ bateria_id: v })}>
                <SelectTrigger aria-label="Batería"><SelectValue /></SelectTrigger>
                <SelectContent>{activas.map((b) => <SelectItem key={b.id} value={b.id}>{b.nombre}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1">
            <Label>Tipo</Label>
            <Select value={f.tipo} onValueChange={(v) => set({ tipo: v as Jornada['tipo'] })}>
              <SelectTrigger aria-label="Tipo de jornada"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(['trimestre', 'convocatoria', 'libre'] as const).map((t) => <SelectItem key={t} value={t}>{ETIQUETA_TIPO_JORNADA[t]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="j-temporada">Temporada</Label>
            <Input id="j-temporada" inputMode="numeric" value={f.temporada} onChange={(e) => set({ temporada: e.target.value })} />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="j-nombre">Nombre</Label>
            <Input
              id="j-nombre" maxLength={140} value={f.nombre}
              onChange={(e) => { setNombreTocado(true); setF({ ...f, nombre: e.target.value }); }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="j-inicio">Desde</Label>
            <Input id="j-inicio" type="date" value={f.fecha_inicio} onChange={(e) => set({ fecha_inicio: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="j-fin">Hasta (opcional)</Label>
            <Input id="j-fin" type="date" value={f.fecha_fin} min={f.fecha_inicio} onChange={(e) => set({ fecha_fin: e.target.value })} />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>Sede</Label>
            <Select value={f.branch_id || NINGUNA} onValueChange={(v) => set({ branch_id: v === NINGUNA ? '' : v, team_ids: [] })}>
              <SelectTrigger aria-label="Sede"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NINGUNA}>Todas las sedes</SelectItem>
                {(sedes.data ?? []).map((s) => <SelectItem key={s.id} value={s.id}>{s.nombre}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {f.tipo === 'convocatoria' && (
            <div className="space-y-1 sm:col-span-2">
              <Label>Convocatoria del bot (opcional)</Label>
              <Select value={f.bot_oferta_id || NINGUNA} onValueChange={(v) => set({ bot_oferta_id: v === NINGUNA ? '' : v })}>
                <SelectTrigger aria-label="Convocatoria del bot"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NINGUNA}>Sin atar a una convocatoria</SelectItem>
                  {(ofertas.data ?? []).map((o) => <SelectItem key={o.id} value={o.id}>{o.nombre}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Así se ve qué aspirante pagó y se precarga la posición que respondió al bot.</p>
            </div>
          )}
          <div className="space-y-1 sm:col-span-2">
            <Label>Grupos</Label>
            <p className="text-xs text-muted-foreground">Sin ninguno marcado entran todos los grupos{nombreSede ? ` de ${nombreSede}` : ''}.</p>
            <div className="flex max-h-48 flex-wrap gap-2 overflow-y-auto">
              {gruposVisibles.map((g) => (
                <label key={g.id} className="flex min-h-touch items-center gap-2 rounded-lg border px-3 text-sm">
                  <Checkbox
                    checked={f.team_ids.includes(g.id)}
                    onCheckedChange={(v) => setF({ ...f, team_ids: v === true ? [...f.team_ids, g.id] : f.team_ids.filter((x) => x !== g.id) })}
                  />
                  {g.nombre}
                </label>
              ))}
              {grupos.isSuccess && gruposVisibles.length === 0 && <p className="text-sm text-muted-foreground">No hay grupos.</p>}
            </div>
          </div>
        </div>
        <ListaErrores errores={errores} />
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
          <Button disabled={guardando} onClick={() => void abrir()}>
            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Abrir jornada
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SeccionJornadas({ schoolId, baterias, puedeGestionar }: {
  schoolId: string; baterias: Bateria[]; puedeGestionar: boolean;
}) {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: [CLAVE, 'jornadas', schoolId], queryFn: () => api.listarJornadas(schoolId) });
  const [abrir, setAbrir] = useState(false);
  const [cambiando, setCambiando] = useState<string | null>(null);
  const activas = baterias.filter((b) => b.estado === 'activa');
  const jornadas = useMemo(() => ordenarJornadas(q.data ?? []), [q.data]);
  const nombreBateria = (id: string) => baterias.find((b) => b.id === id)?.nombre ?? '';

  async function cambiar(j: Jornada, cerrar: boolean) {
    setCambiando(j.id);
    try {
      await cfg.cerrarJornada(j.id, cerrar);
      toast.success(cerrar ? 'Jornada cerrada: ya no se puede anotar en ella.' : 'Jornada reabierta.');
      await q.refetch();
    } catch (e) {
      toast.error(cfg.mensajeDeError(e));
    } finally {
      setCambiando(null);
    }
  }

  if (q.isLoading) return <SectionSkeleton label="Cargando jornadas" />;
  if (q.isError) return <InlineError message={cfg.mensajeDeError(q.error)} onRetry={() => void q.refetch()} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Cerrar una jornada no cierra los resultados: solo impide anotar nuevos.</p>
        {puedeGestionar && (
          <Button className="gap-1" disabled={!activas.length} onClick={() => setAbrir(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Abrir jornada
          </Button>
        )}
      </div>
      {puedeGestionar && !activas.length && (
        <p className="text-sm text-muted-foreground">Para abrir una jornada primero activa una batería en «Mis baterías».</p>
      )}

      {jornadas.length === 0 ? (
        <EmptyNote><p>Todavía no hay jornadas.</p></EmptyNote>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {jornadas.map((j) => (
            <li key={j.id} className="flex flex-col gap-2 rounded-2xl border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">{j.nombre}</p>
                  <p className="text-sm text-muted-foreground">
                    {ETIQUETA_TIPO_JORNADA[j.tipo]} · temporada {j.temporada} · {j.fecha_inicio}{j.fecha_fin ? ` a ${j.fecha_fin}` : ''}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {nombreBateria(j.bateria_id)} · versión {j.version}{j.team_ids?.length ? ` · ${j.team_ids.length} grupos` : ' · todos los grupos'}
                  </p>
                </div>
                <span
                  className={cn(
                    'shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium',
                    j.estado === 'abierta' ? 'border-primary/40 text-primary' : 'border-dashed text-muted-foreground',
                  )}
                >
                  {j.estado === 'abierta' ? 'Abierta' : 'Cerrada'}
                </span>
              </div>
              <div className="mt-auto flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => navigate(`/pruebas/${j.id}/resumen`)}>Ver resumen</Button>
                {puedeGestionar && (
                  <Button
                    size="sm" variant="ghost" className="gap-1" disabled={cambiando === j.id}
                    onClick={() => void cambiar(j, j.estado === 'abierta')}
                  >
                    {j.estado === 'abierta'
                      ? <><Lock className="h-4 w-4" aria-hidden="true" /> Cerrar</>
                      : <><LockOpen className="h-4 w-4" aria-hidden="true" /> Reabrir</>}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {abrir && (
        <AbrirJornadaDialog
          schoolId={schoolId}
          activas={activas}
          onCerrar={() => setAbrir(false)}
          onAbierta={() => { setAbrir(false); void q.refetch(); }}
        />
      )}
    </div>
  );
}
