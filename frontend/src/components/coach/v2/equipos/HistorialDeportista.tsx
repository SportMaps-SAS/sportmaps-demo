/**
 * Histórico de un deportista en su ficha: informes mensuales (con lo que dice
 * cada uno) y evaluaciones (mediciones por métrica a lo largo del tiempo).
 * Lo sirve GET /school/athletes/:tipo/:id/historial, que ya limita al
 * entrenador a los deportistas de SUS equipos.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { bffClient } from '@/lib/api/bffClient';
import { cn } from '@/lib/utils';
import { EmptyNote, InlineError, Pill, SectionSkeleton, type Tone } from '@/components/parent/v2/hijos/parts';

export interface LineaMetrica { etiqueta: string; valor: string; cambio: string | null }
export interface InformeHistorial {
  mes: string;
  estado: string;
  equipo: string | null;
  asistencia_pct: number | null;
  sesiones: { presentes: number; total: number } | null;
  destacadas: LineaMetrica[];
  por_trabajar: LineaMetrica[];
  nota_del_entrenador: string | null;
  notas_del_equipo: { equipo: string; texto: string }[];
  publicado: string | null;
  enviado: string | null;
  visto_por_la_familia: string | null;
  sin_acudiente_con_cuenta: boolean;
}
export interface EvaluacionMetrica {
  clave: string;
  etiqueta: string;
  unidad: string | null;
  mediciones: number;
  primera: { fecha: string; valor: number };
  ultima: { fecha: string; valor: number };
  cambio: number | null;
  tendencia: 'mejora' | 'baja' | 'estable' | 'sin_comparar';
  serie: { fecha: string; valor: number }[];
  nota_reciente: string | null;
}
export interface HistorialRespuesta {
  deportista: { nombre: string; tipo: string; equipos: string[] };
  meses: number;
  informes: InformeHistorial[];
  evaluaciones: { desde: string; mediciones_total: number; metricas: EvaluacionMetrica[] };
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** «2026-10» → «Octubre 2026». */
export function etiquetaMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  const nombre = MESES[(m ?? 1) - 1] ?? mes;
  return `${nombre.charAt(0).toUpperCase()}${nombre.slice(1)} ${a}`;
}

const ESTADO: Record<string, { texto: string; tono: Tone }> = {
  borrador: { texto: 'Borrador', tono: 'neutral' },
  listo: { texto: 'Listo para publicar', tono: 'info' },
  publicado: { texto: 'Publicado', tono: 'good' },
  retenido: { texto: 'Retenido', tono: 'bad' },
};

/** «12 oct» desde AAAA-MM-DD. */
export function fechaCorta(iso: string | null): string {
  if (!iso) return '';
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${(MESES[(m ?? 1) - 1] ?? '').slice(0, 3)}`;
}

function Tendencia({ m }: { m: EvaluacionMetrica }) {
  if (m.tendencia === 'sin_comparar' || m.cambio === null) return <span className="text-xs text-muted-foreground">1 medición</span>;
  const signo = m.cambio > 0 ? '+' : '';
  const texto = `${signo}${m.cambio}${m.unidad ? ` ${m.unidad}` : ''}`;
  const Icono = m.tendencia === 'estable' ? ArrowRight : m.cambio > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-xs font-semibold',
        m.tendencia === 'mejora' ? 'text-green-700 dark:text-green-400' : m.tendencia === 'baja' ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground',
      )}
    >
      <Icono className="h-3.5 w-3.5" aria-hidden />
      {m.tendencia === 'estable' ? 'Estable' : texto}
    </span>
  );
}

function Informes({ informes }: { informes: InformeHistorial[] }) {
  if (informes.length === 0) return <EmptyNote>Todavía no tiene informes mensuales.</EmptyNote>;
  return (
    <ul className="divide-y overflow-hidden rounded-2xl border bg-card" data-testid="historial-informes">
      {informes.map((r) => {
        const e = ESTADO[r.estado] ?? { texto: r.estado, tono: 'neutral' as Tone };
        return (
          <li key={r.mes} className="flex flex-col gap-1.5 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{etiquetaMes(r.mes)}</span>
              <Pill tone={e.tono}>{e.texto}</Pill>
            </div>
            <p className="text-xs text-muted-foreground">
              {[
                r.equipo,
                r.asistencia_pct !== null ? `Asistencia ${r.asistencia_pct}%${r.sesiones ? ` (${r.sesiones.presentes} de ${r.sesiones.total})` : ''}` : null,
                r.enviado ? `Enviado ${fechaCorta(r.enviado)}` : null,
                r.visto_por_la_familia ? `Visto por la familia ${fechaCorta(r.visto_por_la_familia)}` : r.enviado ? 'La familia aún no lo ve' : null,
                r.sin_acudiente_con_cuenta ? 'Sin acudiente con cuenta' : null,
              ].filter(Boolean).join(' · ')}
            </p>
            {r.destacadas.length > 0 && (
              <p className="text-sm"><span className="font-medium">Mejoró: </span>{r.destacadas.map((m) => `${m.etiqueta} ${m.valor}${m.cambio ? ` (${m.cambio})` : ''}`).join(', ')}</p>
            )}
            {r.por_trabajar.length > 0 && (
              <p className="text-sm"><span className="font-medium">A trabajar: </span>{r.por_trabajar.map((m) => `${m.etiqueta} ${m.valor}`).join(', ')}</p>
            )}
            {r.nota_del_entrenador && <p className="rounded-xl bg-muted/60 px-3 py-2 text-sm italic">«{r.nota_del_entrenador}»</p>}
            {r.notas_del_equipo.map((n) => (
              <p key={n.equipo} className="rounded-xl bg-muted/60 px-3 py-2 text-sm"><span className="font-medium">{n.equipo}: </span>{n.texto}</p>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

function Evaluaciones({ ev }: { ev: HistorialRespuesta['evaluaciones'] }) {
  if (ev.metricas.length === 0) return <EmptyNote>No hay evaluaciones registradas en este período.</EmptyNote>;
  return (
    <ul className="divide-y overflow-hidden rounded-2xl border bg-card" data-testid="historial-evaluaciones">
      {ev.metricas.map((m) => (
        <li key={m.clave} className="flex flex-col gap-0.5 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">{m.etiqueta}</span>
            <Tendencia m={m} />
          </div>
          <p className="text-xs text-muted-foreground">
            Última: <span className="font-medium text-foreground">{m.ultima.valor}{m.unidad ? ` ${m.unidad}` : ''}</span> ({fechaCorta(m.ultima.fecha)})
            {m.mediciones > 1 && <> · Primera: {m.primera.valor} ({fechaCorta(m.primera.fecha)}) · {m.mediciones} mediciones</>}
          </p>
          {m.serie.length > 1 && <p className="text-xs text-muted-foreground">Evolución: {m.serie.map((p) => p.valor).join(' → ')}</p>}
        </li>
      ))}
    </ul>
  );
}

interface Props {
  subjectType: 'child' | 'profile' | 'unregistered';
  subjectId: string;
}

export function HistorialDeportista({ subjectType, subjectId }: Props) {
  const [vista, setVista] = useState<'informes' | 'evaluaciones'>('informes');
  const q = useQuery<HistorialRespuesta>({
    queryKey: ['historial-deportista', subjectType, subjectId],
    queryFn: () => bffClient.get<HistorialRespuesta>(`/api/v1/school/athletes/${subjectType}/${subjectId}/historial?meses=12`),
    staleTime: 60_000,
  });

  if (q.isLoading) return <SectionSkeleton rows={3} label="Cargando el historial" />;
  if (q.isError || !q.data) return <InlineError message="No pudimos cargar el historial." onRetry={() => q.refetch()} />;

  const { informes, evaluaciones } = q.data;
  return (
    <section className="flex flex-col gap-2" aria-label="Historial del deportista">
      <h3 className="px-1 text-sm font-semibold">Historial (últimos 12 meses)</h3>
      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 text-sm font-medium">
        {([['informes', `Informes (${informes.length})`], ['evaluaciones', `Evaluaciones (${evaluaciones.metricas.length})`]] as const).map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={vista === v}
            onClick={() => setVista(v)}
            className={cn('min-h-touch rounded-lg px-3 py-1.5', vista === v ? 'bg-background shadow-sm' : 'text-muted-foreground')}
          >
            {l}
          </button>
        ))}
      </div>
      {vista === 'informes' ? <Informes informes={informes} /> : <Evaluaciones ev={evaluaciones} />}
    </section>
  );
}
