/**
 * Ficha del deportista — VISTA VIVA (plan docs/specs/ficha-y-progreso-unificado.md §6, U3).
 *
 * Un solo componente para la familia (ficha del hijo) y el staff. Se arma al abrir con lo
 * cargado hasta hoy (lo que falta dice «Sin datos todavía») y tiene selector de periodo.
 * El BFF decide qué ve cada quien: la familia solo lo firmado, sin lesiones, y sin la media
 * si el deportista es menor de 10 años (ve palabras, no el número).
 *
 * Colores del club: usa los tokens `primary` / `accent`, que BrandingScope ya pinta con la
 * identidad de la escuela. Sin ranking contra compañeros, nunca.
 */
import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CalendarDays, ClipboardList, Dumbbell, History, TrendingUp, Trophy } from 'lucide-react';
import {
  CartesianGrid, Line, LineChart, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { obtenerFicha } from '@/lib/ficha/api';
import {
  BANDA_TONO, datosLinea, datosRadar, fichaVacia, formatoEstadistica, fraseAvanceMedia, lineaTieneEvolucion,
  NIVEL_PRUEBA_TEXTO, periodosParaSelector, radarTieneAnterior, rangoCorto, textoDelta, textoModo, tonoDelta,
  type Tono,
} from '@/lib/ficha/modelo';
import type { FichaJugador, NivelPrueba, SubjectType } from '@/lib/ficha/types';
import { EmptyNote, InlineError, Pill, Section, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import { BotonPdfFicha } from './BotonesPdf';
import { BotonRecibirFicha } from './BotonRecibirFicha';
import { CompartirConOjeador } from '@/components/scouting/CompartirConOjeador';

export interface FichaVivaProps {
  subjectType: SubjectType;
  subjectId: string;
  schoolId: string | null | undefined;
  /** 'familia' oculta del todo la ficha si no hay nada que mostrar; 'staff' siempre explica el vacío. */
  modo: 'familia' | 'staff';
}

const TONO_BARRA: Record<Tono, string> = {
  good: 'bg-primary', info: 'bg-primary/70', neutral: 'bg-muted-foreground/50', bad: 'bg-destructive',
};

const NIVEL_TONO: Record<NivelPrueba, Tono> = { bajo: 'neutral', medio: 'info', bueno: 'good', excelente: 'good' };

function Delta({ n }: { n: number | null | undefined }) {
  const t = textoDelta(n);
  if (!t) return null;
  return <Pill tone={tonoDelta(n)}>{t}</Pill>;
}

export function FichaViva({ subjectType, subjectId, schoolId, modo }: FichaVivaProps) {
  const [periodoId, setPeriodoId] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['ficha-viva', subjectType, subjectId, schoolId, periodoId],
    queryFn: () => obtenerFicha(subjectType, subjectId, schoolId as string, periodoId),
    enabled: !!subjectId && !!schoolId,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  // Ficha apagada para el club o sin acceso → el BFF dice 404 y no se pinta nada.
  if (!schoolId) return null;
  if (q.isLoading) return modo === 'familia' ? null : <SectionSkeleton rows={4} label="Cargando la ficha" />;
  if (q.isError) {
    return modo === 'familia'
      ? null
      : <InlineError message="No pudimos cargar la ficha. Revisa tu conexión e intenta de nuevo." onRetry={() => q.refetch()} />;
  }
  const f = q.data;
  if (!f) return null;
  if (modo === 'familia' && fichaVacia(f)) return null;

  return (
    <FichaContenido
      f={f} periodoId={periodoId} onPeriodo={setPeriodoId} cargando={q.isFetching}
      pdf={modo === 'staff' && f.modo !== 'sin_evaluacion'
        ? <BotonPdfFicha subjectType={subjectType} subjectId={subjectId} schoolId={schoolId} periodoId={periodoId ?? f.periodo?.id ?? null} nombre={f.deportista.nombre} periodo={f.periodo?.nombre} />
        : modo === 'familia' && f.modo === 'firmada'
          ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              <BotonRecibirFicha subjectType={subjectType} subjectId={subjectId} schoolId={schoolId} periodoId={periodoId ?? f.periodo?.id ?? null} />
              {/* Scouting: solo la familia titular; si el club no lo tiene encendido no pinta nada. */}
              {subjectType !== 'unregistered' && <CompartirConOjeador subjectType={subjectType} subjectId={subjectId} />}
            </span>
          )
          : null}
    />
  );
}

function FichaContenido({ f, periodoId, onPeriodo, cargando, pdf }: {
  f: FichaJugador; periodoId: string | null; onPeriodo: (id: string) => void; cargando: boolean; pdf?: ReactNode;
}) {
  const d = f.deportista;
  const periodos = periodosParaSelector(f.periodos);
  const elegido = periodoId ?? f.periodo?.id ?? '';
  const radar = datosRadar(f);
  const linea = datosLinea(f);
  const frase = fraseAvanceMedia(f);
  const medidas = [
    d.medidas.estatura_cm !== null ? `${d.medidas.estatura_cm} cm` : null,
    d.medidas.peso_kg !== null ? `${d.medidas.peso_kg} kg` : null,
    d.medidas.envergadura_cm !== null ? `envergadura ${d.medidas.envergadura_cm} cm` : null,
  ].filter(Boolean);

  return (
    <div className={cn('space-y-4 transition-opacity', cargando && 'opacity-70')} aria-busy={cargando}>
      {/* ── Encabezado ─────────────────────────────────────────────── */}
      <Section>
        <div className="flex items-center gap-4 p-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">
              Ficha del deportista{d.categoria ? ` · ${d.categoria}` : ''}
            </p>
            <h2 className="truncate text-lg font-semibold">
              {d.numero !== null && <span className="mr-2 text-primary">#{d.numero}</span>}
              {d.nombre}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {[d.posicion ? `${d.posicion.sigla} · ${d.posicion.nombre}` : null, d.edad !== null ? `${d.edad} años` : null,
                d.lado_habil ? `hábil: ${d.lado_habil}` : null].filter(Boolean).join(' · ') || 'Sin posición definida'}
            </p>
            {medidas.length > 0 && <p className="text-xs text-muted-foreground">{medidas.join(' · ')}</p>}
          </div>
          {f.media ? (
            <div className="flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-full bg-primary text-primary-foreground" aria-label={`Media ${f.media.valor}`}>
              <span className="text-2xl font-bold leading-none">{f.media.valor}</span>
              <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider">Media</span>
            </div>
          ) : f.media_oculta ? (
            <div className="max-w-[7rem] shrink-0 text-right text-xs text-muted-foreground">
              Para esta edad mostramos palabras, no el número.
            </div>
          ) : null}
        </div>

        {/* Selector de periodo */}
        {periodos.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
            <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden />
            <Select value={elegido} onValueChange={onPeriodo}>
              <SelectTrigger className="h-9 w-auto min-w-[12rem]" aria-label="Periodo">
                <SelectValue placeholder="Periodo" />
              </SelectTrigger>
              <SelectContent>
                {periodos.map((p) => (
                  <SelectItem key={p.id} value={p.id}>{p.nombre} · {rangoCorto(p.inicio, p.fin)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">{textoModo(f.modo, f.nivel)}</span>
            {frase && <span className="ml-auto text-xs font-medium text-primary">{frase}</span>}
            {pdf && <span className={frase ? '' : 'ml-auto'}>{pdf}</span>}
          </div>
        )}
        {periodos.length === 0 && pdf && <div className="flex justify-end border-t px-4 py-3">{pdf}</div>}
      </Section>

      {/* ── Atributos ─────────────────────────────────────────────── */}
      <Section title="Atributos">
        {f.atributos.length === 0 ? (
          <div className="px-4 pb-4">
            <EmptyNote icon={<ClipboardList className="h-4 w-4" aria-hidden />}>
              {f.modo === 'sin_evaluacion' ? 'Sin evaluar todavía en este periodo.' : 'Sin atributos en este periodo.'}
            </EmptyNote>
          </div>
        ) : (
          <ul className="space-y-3 px-4 pb-4 pt-2">
            {f.atributos.map((a) => (
              <li key={a.attr_key}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium">{a.nombre}</span>
                  <span className="flex items-center gap-2">
                    {a.puntaje === null
                      ? <span className="text-xs text-muted-foreground">Sin evaluar</span>
                      : (
                        <>
                          <span className="text-sm font-semibold tabular-nums">{a.puntaje}</span>
                          {a.banda && <Pill tone={BANDA_TONO[a.banda]}>{a.banda}</Pill>}
                        </>
                      )}
                  </span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${a.nombre}: ${a.puntaje ?? 'sin evaluar'}`}>
                  {a.puntaje !== null && (
                    <div className={cn('h-full rounded-full', TONO_BARRA[a.banda ? BANDA_TONO[a.banda] : 'neutral'])} style={{ width: `${a.puntaje}%` }} />
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* ── Avance ────────────────────────────────────────────────── */}
      {(radar.length >= 3 || lineaTieneEvolucion(linea)) && (
        <Section title="Avance">
          <div className="space-y-5 px-4 pb-4 pt-2">
            {lineaTieneEvolucion(linea) && (
              <div>
                <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <TrendingUp className="h-3.5 w-3.5" aria-hidden /> {f.media_oculta ? 'Evolución' : 'Evolución de la media'}
                </p>
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={linea} margin={{ top: 12, right: 12, bottom: 0, left: -18 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                      <XAxis dataKey="nombre" tick={{ fontSize: 11 }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v: number) => [v, 'Media']} />
                      <Line type="monotone" dataKey="media" stroke="hsl(var(--primary))" strokeWidth={2.5} connectNulls={false}
                        dot={{ r: 4, fill: 'hsl(var(--primary))' }} activeDot={{ r: 6 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {radar.length >= 3 && (
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {radarTieneAnterior(radar) && f.avance?.anterior
                    ? `Radar · ${f.avance.anterior.nombre} contra ${f.periodo?.nombre ?? 'este periodo'}`
                    : 'Radar de atributos'}
                </p>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <RadarChart data={radar} outerRadius="65%" margin={{ top: 8, right: 36, bottom: 8, left: 36 }}>
                      <PolarGrid />
                      <PolarAngleAxis dataKey="nombre" tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} />
                      <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                      {radarTieneAnterior(radar) && (
                        <Radar name={f.avance?.anterior?.nombre ?? 'Anterior'} dataKey="anterior" stroke="hsl(var(--muted-foreground))"
                          fill="hsl(var(--muted-foreground))" fillOpacity={0.12} strokeDasharray="4 3" />
                      )}
                      <Radar name={f.periodo?.nombre ?? 'Actual'} dataKey="actual" stroke="hsl(var(--primary))"
                        fill="hsl(var(--primary))" fillOpacity={0.3} />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {f.avance && f.avance.cambios.some((c) => c.vs_anterior !== null || c.vs_inicio !== null) && (
              <ul className="divide-y rounded-xl border">
                {f.avance.cambios.filter((c) => c.actual !== null).map((c) => (
                  <li key={c.attr_key} className="flex items-center gap-2 px-3 py-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{c.nombre}</span>
                    {c.vs_anterior !== null && f.avance?.anterior && (
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Delta n={c.vs_anterior} /> vs {f.avance.anterior.nombre}
                      </span>
                    )}
                    {c.vs_inicio !== null && f.avance?.inicio && f.avance.inicio.periodo_id !== f.avance.anterior?.periodo_id && (
                      <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex">
                        <Delta n={c.vs_inicio} /> desde {f.avance.inicio.nombre}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {f.avance && (f.avance.mas_mejoro.length > 0 || f.avance.a_trabajar.length > 0) && (
              <div className="grid gap-2 sm:grid-cols-2">
                {f.avance.mas_mejoro.length > 0 && (
                  <div className="rounded-xl bg-green-50 p-3 text-sm dark:bg-green-950/40">
                    <p className="text-xs font-semibold uppercase tracking-wide text-green-800 dark:text-green-300">Lo que más mejoró</p>
                    <p className="mt-0.5">{f.avance.mas_mejoro.join(' · ')}</p>
                  </div>
                )}
                {f.avance.a_trabajar.length > 0 && (
                  <div className="rounded-xl bg-primary/10 p-3 text-sm">
                    <p className="text-xs font-semibold uppercase tracking-wide text-primary">En qué se va a trabajar</p>
                    <p className="mt-0.5">{f.avance.a_trabajar.join(' · ')}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </Section>
      )}

      {/* ── Temporada ─────────────────────────────────────────────── */}
      {f.estadisticas.length > 0 && (
        <Section title={`Temporada ${f.temporada}`}>
          <dl className="grid grid-cols-2 gap-2 px-4 pb-4 pt-2 sm:grid-cols-4">
            {f.estadisticas.map((e) => (
              <div key={e.key} className="rounded-xl border p-3">
                <dt className="text-xs text-muted-foreground">{e.nombre}</dt>
                <dd className={cn('mt-0.5 font-semibold', e.valor === null ? 'text-sm text-muted-foreground' : 'text-xl text-primary')}>
                  {formatoEstadistica(e.valor, e.unidad)}
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      {/* ── Asistencia ────────────────────────────────────────────── */}
      <Section title="Asistencia a entrenos">
        {f.asistencia.total === 0 ? (
          <div className="px-4 pb-4"><EmptyNote icon={<CalendarDays className="h-4 w-4" aria-hidden />}>Sin registros en este periodo.</EmptyNote></div>
        ) : (
          <div className="px-4 pb-4 pt-2">
            <p className="text-2xl font-semibold text-primary">{f.asistencia.pct} %</p>
            <p className="text-xs text-muted-foreground">
              {f.asistencia.presentes} presente{f.asistencia.presentes === 1 ? '' : 's'}
              {f.asistencia.tarde > 0 && ` · ${f.asistencia.tarde} tarde`}
              {f.asistencia.excusadas > 0 && ` · ${f.asistencia.excusadas} con excusa`}
              {f.asistencia.ausentes > 0 && ` · ${f.asistencia.ausentes} ausente${f.asistencia.ausentes === 1 ? '' : 's'}`}
            </p>
          </div>
        )}
      </Section>

      {/* ── Pruebas físicas ───────────────────────────────────────── */}
      {f.pruebas.length > 0 && (
        <Section title="Pruebas físicas">
          <ul className="divide-y">
            {f.pruebas.map((p) => (
              <li key={p.metric_key} className="flex items-center gap-3 px-4 py-2.5">
                <Dumbbell className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm">{p.nombre}</span>
                <span className="text-sm font-semibold tabular-nums">{p.valor.toLocaleString('es-CO')}{p.unidad ? ` ${p.unidad}` : ''}</span>
                {p.nivel
                  ? <Pill tone={NIVEL_TONO[p.nivel]}>{NIVEL_PRUEBA_TEXTO[p.nivel]}</Pill>
                  : <span className="text-xs text-muted-foreground">sin referencia para su edad</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* ── Evaluación del cuerpo técnico ─────────────────────────── */}
      {f.textos && (f.textos.fortalezas || f.textos.a_mejorar || f.textos.objetivos) && (
        <Section title="Evaluación del cuerpo técnico">
          <div className="space-y-3 px-4 pb-4 pt-2 text-sm">
            {([['Fortalezas', f.textos.fortalezas], ['A mejorar', f.textos.a_mejorar], ['Objetivos', f.textos.objetivos]] as const)
              .filter(([, t]) => !!t).map(([k, t]) => (
                <div key={k}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">{k}</p>
                  <p className="mt-0.5 whitespace-pre-line">{t}</p>
                </div>
              ))}
            {f.firmas.length > 0 && (
              <p className="border-t pt-3 text-xs text-muted-foreground">
                Firma: {f.firmas.map((x) => `${x.nombre} (${x.cargo})`).join(', ')}
                {f.firmada_en ? ` · ${new Date(f.firmada_en).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}
              </p>
            )}
          </div>
        </Section>
      )}

      {f.observaciones_club && (
        <Section title="Observaciones del club">
          <p className="whitespace-pre-line px-4 pb-4 pt-2 text-sm">{f.observaciones_club}</p>
        </Section>
      )}

      {/* ── Historial ─────────────────────────────────────────────── */}
      {f.historial_manual.length > 0 && (
        <Section title="Historial">
          <ul className="divide-y">
            {f.historial_manual.map((h) => (
              <li key={`${h.anio}-${h.club}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
                <History className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="font-semibold tabular-nums">{h.anio}</span>
                <span className="min-w-0 flex-1 basis-40">{h.club}{h.categoria ? ` · ${h.categoria}` : ''}</span>
                {h.rol && <span className="text-xs text-muted-foreground">{h.rol}</span>}
                {h.partidos !== null && <span className="flex items-center gap-1 text-xs text-muted-foreground"><Trophy className="h-3 w-3" aria-hidden />{h.partidos} PJ</span>}
                <Pill tone="neutral">declarado por el club</Pill>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
