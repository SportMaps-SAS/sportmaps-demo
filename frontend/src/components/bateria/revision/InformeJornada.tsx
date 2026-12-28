/**
 * Informe de una jornada (solo lectura) para el admin o el metodólogo: cuántos
 * llegaron, cuántos se evaluaron y qué hizo cada entrenador (asistencia marcada,
 * pruebas anotadas, resultados cerrados). Sale de bateria_informe_jornada.
 */
import { useQuery } from '@tanstack/react-query';
import { InlineError, SectionSkeleton, EmptyNote } from '@/components/parent/v2/hijos/parts';
import { Badge } from '@/components/ui/badge';
import * as api from '@/lib/bateria/api';

const fecha = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

function Dato({ n, t }: { n: number; t: string }) {
  return (
    <div className="rounded-lg border p-3 text-center">
      <p className="text-2xl font-bold tabular-nums">{n}</p>
      <p className="text-xs text-muted-foreground">{t}</p>
    </div>
  );
}

export function InformeJornada({ jornadaId }: { jornadaId: string }) {
  const q = useQuery({ queryKey: ['bateria', 'informe', jornadaId], queryFn: () => api.informeJornada(jornadaId) });
  if (q.isLoading) return <SectionSkeleton label="Cargando el informe" />;
  if (q.isError || !q.data) {
    return <InlineError message={api.mensajeDeError(q.error)} onRetry={() => { void q.refetch(); }} />;
  }
  const { totales: t, entrenadores, personas } = q.data;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Dato n={t.aspirantes} t="Aspirantes inscritos" />
        <Dato n={t.asistieron} t="Llegaron" />
        <Dato n={t.no_asistieron} t="Marcados «no llegó»" />
        <Dato n={t.evaluados} t="Con pruebas" />
        <Dato n={t.cerrados} t="Cerrados" />
      </div>

      <section>
        <h3 className="mb-2 font-semibold">Qué hizo cada entrenador</h3>
        {entrenadores.length === 0 ? (
          <EmptyNote>Todavía ningún entrenador ha marcado asistencia ni anotado pruebas en esta jornada.</EmptyNote>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr><th className="p-2">Entrenador</th><th className="p-2">Asistencia marcada</th><th className="p-2">Pruebas anotadas</th><th className="p-2">Cerrados</th><th className="p-2">Última actividad</th></tr>
              </thead>
              <tbody>
                {entrenadores.map((c) => (
                  <tr key={c.profile_id} className="border-t">
                    <td className="p-2 font-medium">{c.nombre ?? 'Sin nombre'}</td>
                    <td className="p-2 tabular-nums">{c.asistencias_marcadas} ({c.asistieron} llegaron)</td>
                    <td className="p-2 tabular-nums">{c.mediciones}</td>
                    <td className="p-2 tabular-nums">{c.cerrados}</td>
                    <td className="p-2">{fecha(c.ultima_actividad)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-2 font-semibold">Asistencia por persona</h3>
        {personas.length === 0 ? (
          <EmptyNote>Aún no hay asistencia marcada.</EmptyNote>
        ) : (
          <ul className="divide-y rounded-lg border">
            {personas.map((p) => (
              <li key={`${p.subject_type}:${p.subject_id}`} className="flex items-center justify-between gap-2 p-2 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">{p.nombre ?? 'Sin nombre'}</p>
                  <p className="text-xs text-muted-foreground">
                    {p.subject_type === 'aspirante' ? 'Aspirante' : 'Del club'} · marcó {p.marcado_por ?? '—'} · {fecha(p.marcado_en)}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Badge variant={p.asistio ? 'default' : 'secondary'}>{p.asistio ? 'Llegó' : 'No llegó'}</Badge>
                  {p.evaluado && <Badge variant="outline">Con pruebas</Badge>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
