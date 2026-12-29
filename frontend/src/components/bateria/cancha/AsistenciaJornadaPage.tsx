/**
 * Asistencia a una jornada de la batería (convocatoria incluida). Ruta:
 * `/pruebas/:jornadaId/asistencia`.
 *
 * Los entrenadores marcan quién llegó: los aspirantes (que no son de la escuela)
 * y los deportistas del club, con un buscador. Cada toque se guarda al instante
 * (RPC bateria_marcar_asistencia) y se puede corregir. El admin lo ve después en
 * el «Informe» del resumen de la jornada.
 */
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Loader2, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { EmptyNote, InlineError, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import * as api from '@/lib/bateria/api';
import type { Evaluado } from '@/lib/bateria/types';
import { SubirAsistenciaExcel } from './SubirAsistenciaExcel';

type Filtro = 'todos' | 'aspirantes' | 'club';
const clave = (e: { subject_type: string; subject_id: string }) => `${e.subject_type}:${e.subject_id}`;

export default function AsistenciaJornadaPage({ base = '/pruebas' }: { base?: string }) {
  const { jornadaId } = useParams<{ jornadaId: string }>();
  const qc = useQueryClient();
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');

  const jornada = useQuery({
    queryKey: ['bateria', 'jornada', jornadaId],
    enabled: !!jornadaId,
    queryFn: () => api.obtenerJornada(jornadaId as string),
  });
  const personas = useQuery({
    queryKey: ['bateria', 'asistencia-personas', jornadaId],
    enabled: !!jornada.data,
    queryFn: () => api.listarEvaluados({ ...(jornada.data as NonNullable<typeof jornada.data>), team_ids: null }),
  });
  const marcas = useQuery({
    queryKey: ['bateria', 'asistencias', jornadaId],
    enabled: !!jornadaId,
    queryFn: () => api.listarAsistencias(jornadaId as string),
  });

  // Asistencia por día (planilla subida): sesiones de la jornada y cuántos fueron a cada una.
  const sesiones = useQuery({
    queryKey: ['bateria', 'sesiones', jornadaId],
    enabled: !!jornadaId,
    queryFn: () => api.listarSesiones(jornadaId as string),
  });
  const porDia = useQuery({
    queryKey: ['bateria', 'asistencias-dia', jornadaId],
    enabled: !!jornadaId && (sesiones.data?.length ?? 0) > 0,
    queryFn: () => api.listarAsistenciasDia(jornadaId as string),
  });
  const fueronPorDia = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of porDia.data ?? []) if (a.asistio) m.set(a.fecha, (m.get(a.fecha) ?? 0) + 1);
    return m;
  }, [porDia.data]);

  const asistio = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const a of marcas.data ?? []) m.set(clave(a), a.asistio);
    return m;
  }, [marcas.data]);

  const marcar = useMutation({
    mutationFn: (v: { e: Evaluado; valor: boolean }) =>
      api.marcarAsistencia(jornadaId as string, [{ subject_type: v.e.subject_type, subject_id: v.e.subject_id, asistio: v.valor }]),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ['bateria', 'asistencias', jornadaId] });
      const antes = qc.getQueryData<api.AsistenciaJornada[]>(['bateria', 'asistencias', jornadaId]) ?? [];
      const resto = antes.filter((a) => clave(a) !== clave(v.e));
      qc.setQueryData(['bateria', 'asistencias', jornadaId], [
        ...resto,
        { subject_type: v.e.subject_type, subject_id: v.e.subject_id, asistio: v.valor, marcado_por: null, marcado_en: new Date().toISOString() },
      ]);
      return { antes };
    },
    onError: (e, _v, ctx) => {
      if (ctx) qc.setQueryData(['bateria', 'asistencias', jornadaId], ctx.antes);
      toast.error(api.mensajeDeError(e));
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['bateria', 'asistencias', jornadaId] }); },
  });

  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (personas.data ?? []).filter((e) => {
      if (filtro === 'aspirantes' && e.subject_type !== 'aspirante') return false;
      if (filtro === 'club' && e.subject_type === 'aspirante') return false;
      return !q || e.nombre.toLowerCase().includes(q);
    });
  }, [personas.data, busca, filtro]);

  const llegaron = (marcas.data ?? []).filter((a) => a.asistio).length;
  const cerrada = jornada.data?.estado === 'cerrada';

  if (jornada.isLoading || personas.isLoading || marcas.isLoading) return <div className="p-4"><SectionSkeleton label="Cargando la asistencia" /></div>;
  if (jornada.isError || personas.isError || marcas.isError || !jornada.data) {
    return <div className="p-4"><InlineError message="No pudimos cargar la asistencia." onRetry={() => { void jornada.refetch(); void personas.refetch(); void marcas.refetch(); }} /></div>;
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <header>
        <Button asChild variant="ghost" size="sm" className="-ml-2 gap-1">
          <Link to={`${base}/${jornada.data.id}`}><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver a la jornada</Link>
        </Button>
        <h1 className="text-2xl font-bold">Asistencia</h1>
        <p className="text-sm text-muted-foreground">
          {jornada.data.nombre} · <strong>{llegaron}</strong> {llegaron === 1 ? 'llegó' : 'llegaron'}
          {cerrada ? ' · jornada cerrada: solo lectura' : ''}
        </p>
      </header>

      <section className="space-y-2 rounded-lg border p-3" aria-label="Asistencia por día">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Asistencia por día</h2>
            <p className="text-xs text-muted-foreground">
              {(sesiones.data?.length ?? 0) === 0
                ? 'Sube la planilla de Excel con las sesiones de la jornada: sale en el informe de cada deportista.'
                : `${sesiones.data!.length} ${sesiones.data!.length === 1 ? 'sesión cargada' : 'sesiones cargadas'}. Ya sale en el informe.`}
            </p>
          </div>
          <SubirAsistenciaExcel jornada={jornada.data} evaluados={personas.data ?? []} haySesiones={(sesiones.data?.length ?? 0) > 0} />
        </div>
        {(sesiones.data?.length ?? 0) > 0 && (
          <ul className="flex flex-wrap gap-2">
            {sesiones.data!.map((f) => (
              <li key={f} className="rounded-full bg-muted px-3 py-1 text-xs">
                {Number(f.slice(8, 10))}/{Number(f.slice(5, 7))} · <strong>{fueronPorDia.get(f) ?? 0}</strong> {(fueronPorDia.get(f) ?? 0) === 1 ? 'asistió' : 'asistieron'}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nombre"
          aria-label="Buscar por nombre" className="pl-9" />
      </div>
      <div className="flex gap-2" role="group" aria-label="Filtro">
        {([['todos', 'Todos'], ['aspirantes', 'Aspirantes'], ['club', 'Del club']] as const).map(([k, t]) => (
          <Button key={k} size="sm" variant={filtro === k ? 'default' : 'outline'} onClick={() => setFiltro(k)}>{t}</Button>
        ))}
      </div>

      {lista.length === 0 ? (
        <EmptyNote>No hay nadie con ese nombre. Los aspirantes se agregan desde la jornada.</EmptyNote>
      ) : (
        <ul className="divide-y rounded-lg border">
          {lista.map((e) => {
            const marcado = asistio.get(clave(e));
            const llego = marcado === true;
            return (
              <li key={clave(e)} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{e.nombre}</p>
                  <p className="text-xs text-muted-foreground">{e.subject_type === 'aspirante' ? 'Aspirante' : (e.team_name ?? 'Club')}</p>
                </div>
                <Button size="sm" disabled={cerrada || marcar.isPending}
                  variant={llego ? 'default' : marcado === false ? 'secondary' : 'outline'}
                  className={cn('min-h-touch min-w-[7rem] gap-1')}
                  aria-pressed={llego}
                  onClick={() => marcar.mutate({ e, valor: !llego })}>
                  {marcar.isPending && marcar.variables && clave(marcar.variables.e) === clave(e)
                    ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    : llego ? <Check className="h-4 w-4" aria-hidden="true" /> : null}
                  {llego ? 'Llegó' : marcado === false ? 'No llegó' : 'Marcar'}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
