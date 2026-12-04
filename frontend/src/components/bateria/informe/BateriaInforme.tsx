/**
 * Informe del deportista de la batería de pruebas (spec §7.3): la hoja «Ficha»
 * del Excel en la app. Un solo componente para la familia (ficha del hijo), el
 * deportista (Progreso) y el staff (revisión).
 *
 * Lee con la RLS de quien consulta: la familia solo recibe los resultados
 * CERRADOS de su hijo si la batería es visible para la familia. El staff ve
 * además los borradores, marcados como tales.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList, Download, Loader2, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { bffClient } from '@/lib/api/bffClient';
import { supabase } from '@/integrations/supabase/client';
import * as api from '@/lib/bateria/api';
import { pct } from '@/lib/bateria/calculo';
import type { Jornada, Resultado, SubjectType } from '@/lib/bateria/types';
import { EmptyNote, InlineError, Section, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import {
  armarInforme, formatearFecha, jornadaIdsDelInforme, formatearValor, rutaPdfResultado, resultadoAnterior, textoNivelFisico, textoProgreso,
  tituloJornada, type InformeArmado, type Progreso,
} from './informeModel';
import { FlechaProgreso, NivelBadge } from './NivelBadge';

export interface BateriaInformeProps {
  subjectType: SubjectType;
  subjectId: string;
  /** Escuela del informe. Opcional para la familia: la RLS ya limita lo que ve. */
  schoolId?: string | null;
  modo: 'familia' | 'staff';
  /** No pintar nada (ni cargando, ni error, ni vacío) si no hay resultados: para montarlo en
   *  la ficha de la familia, donde la mayoría de escuelas no tienen batería. */
  ocultarSiVacio?: boolean;
}

async function descargarPdf(resultadoId: string, nombreArchivo: string) {
  const blob = await bffClient.getBlob(rutaPdfResultado(resultadoId));
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Nombres de quien cerró (puede fallar por RLS: entonces no se muestra el nombre). */
async function nombresDePerfiles(ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from('profiles').select('id, full_name').in('id', ids);
  if (error) return {};
  const out: Record<string, string> = {};
  for (const p of (data ?? []) as Array<{ id: string; full_name: string | null }>) {
    if (p.full_name?.trim()) out[p.id] = p.full_name.trim();
  }
  return out;
}

/**
 * Jornadas por id (familia, F2c): la RLS deja leer las jornadas de una batería donde su
 * hijo tiene un resultado CERRADO. Si la policy aún no está o falla, [] y el informe usa el
 * catálogo de respaldo (sin progreso por batería).
 */
async function jornadasPorIds(ids: string[]): Promise<Jornada[]> {
  if (!ids.length) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from('bateria_jornadas').select('*').in('id', ids);
  if (error) return [];
  return (data ?? []) as Jornada[];
}

function useInformeData(subjectType: SubjectType, subjectId: string, schoolId: string, modo: 'familia' | 'staff') {
  const resultados = useQuery({
    queryKey: ['bateria', 'resultados-de', subjectType, subjectId],
    queryFn: () => api.listarResultadosDe(subjectType, subjectId),
    enabled: !!subjectId,
  });
  // Staff: una sola consulta trae todas las jornadas de la escuela.
  // Familia: solo las de SUS resultados cerrados, por id (no depende de schoolId).
  const jornadaIds = useMemo(() => jornadaIdsDelInforme(resultados.data ?? [], modo), [resultados.data, modo]);
  const jornadas = useQuery({
    queryKey: modo === 'staff' ? ['bateria', 'jornadas', schoolId] : ['bateria', 'jornadas-por-id', ...jornadaIds],
    queryFn: () => (modo === 'staff'
      ? api.listarJornadas(schoolId).catch(() => [] as Jornada[])
      : jornadasPorIds(jornadaIds)),
    enabled: modo === 'staff' ? !!schoolId : jornadaIds.length > 0,
    staleTime: modo === 'familia' ? 10 * 60_000 : 0,
  });
  const posiciones = useQuery({
    queryKey: ['bateria', 'posiciones', schoolId],
    queryFn: () => api.listarPosiciones(schoolId).catch(() => []),
    enabled: !!schoolId,
    staleTime: 10 * 60_000,
  });
  return { resultados, jornadas, posiciones };
}

export function BateriaInforme({ subjectType, subjectId, schoolId: schoolIdProp, modo, ocultarSiVacio = false }: BateriaInformeProps) {
  const schoolId = schoolIdProp ?? '';
  const { resultados, jornadas, posiciones } = useInformeData(subjectType, subjectId, schoolId, modo);

  const jornadaPorId = useMemo(() => new Map((jornadas.data ?? []).map((j) => [j.id, j])), [jornadas.data]);

  // Solo los de esta escuela; la familia solo ve cerrados (la RLS ya lo filtra; aquí se refuerza).
  const visibles = useMemo(() => {
    const lista = (resultados.data ?? []).filter((r) => (!schoolId || r.school_id === schoolId) && r.estado !== 'anulado');
    return (modo === 'familia' ? lista.filter((r) => r.estado === 'cerrado') : lista)
      .sort((a, b) => b.fecha_prueba.localeCompare(a.fecha_prueba));
  }, [resultados.data, schoolId, modo]);

  const [elegido, setElegido] = useState<string | null>(null);
  useEffect(() => {
    if (!visibles.length) { setElegido(null); return; }
    if (!elegido || !visibles.some((r) => r.id === elegido)) {
      setElegido((visibles.find((r) => r.estado === 'cerrado') ?? visibles[0]).id);
    }
  }, [visibles, elegido]);

  const actual = visibles.find((r) => r.id === elegido) ?? null;
  const anterior = useMemo(() => {
    if (!actual) return null;
    return resultadoAnterior(resultados.data ?? [], actual, (jid) => jornadaPorId.get(jid)?.bateria_id);
  }, [actual, resultados.data, jornadaPorId]);

  const bateriaId = actual ? jornadaPorId.get(actual.jornada_id)?.bateria_id ?? null : null;
  const pruebas = useQuery({
    queryKey: ['bateria', 'pruebas', bateriaId],
    queryFn: () => api.listarPruebas(bateriaId as string).catch(() => []),
    enabled: !!bateriaId,
    staleTime: 10 * 60_000,
  });
  const ids = [actual?.id, anterior?.id].filter((x): x is string => !!x);
  const mediciones = useQuery({
    queryKey: ['bateria', 'mediciones', ...ids],
    queryFn: () => api.listarMediciones(ids),
    enabled: ids.length > 0,
  });
  const cerradoPor = actual?.cerrado_por ?? null;
  const quien = useQuery({
    queryKey: ['bateria', 'perfil', cerradoPor],
    queryFn: () => nombresDePerfiles([cerradoPor as string]),
    enabled: !!cerradoPor,
    staleTime: 30 * 60_000,
  });

  const informe = useMemo<InformeArmado | null>(() => {
    if (!actual || !mediciones.data) return null;
    return armarInforme({ resultado: actual, mediciones: mediciones.data, pruebas: pruebas.data ?? [], anterior });
  }, [actual, mediciones.data, pruebas.data, anterior]);

  const [bajando, setBajando] = useState(false);

  if (ocultarSiVacio && (resultados.isLoading || resultados.isError || !visibles.length || !actual)) return null;
  if (resultados.isLoading) return <SectionSkeleton rows={3} label="Cargando las pruebas" />;
  if (resultados.isError) {
    return <InlineError message="No pudimos cargar los resultados de las pruebas." onRetry={() => { void resultados.refetch(); }} />;
  }
  if (!visibles.length || !actual) {
    return (
      <EmptyNote icon={<ClipboardList className="h-8 w-8 opacity-40" aria-hidden="true" />}>
        <p className="font-medium text-foreground">Todavía no hay resultados cerrados.</p>
        <p className="mt-1">Cuando el club cierre las pruebas técnicas y físicas, el informe aparece aquí.</p>
      </EmptyNote>
    );
  }

  const nombrePosicion = actual.posicion_key
    ? posiciones.data?.find((p) => p.position_key === actual.posicion_key)?.nombre ?? actual.posicion_key
    : null;
  const titulo = (r: Resultado) => tituloJornada(jornadaPorId.get(r.jornada_id)?.nombre, r.fecha_prueba);

  const onPdf = async () => {
    setBajando(true);
    try {
      await descargarPdf(actual.id, `pruebas-${actual.fecha_prueba}.pdf`);
    } catch {
      toast.error('No se pudo descargar el PDF. Inténtalo de nuevo en un rato.');
    } finally {
      setBajando(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="bateria-informe">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        {visibles.length > 1 ? (
          <Select value={actual.id} onValueChange={setElegido}>
            <SelectTrigger className="min-h-touch sm:w-72" aria-label="Elige la jornada">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {visibles.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {titulo(r)}{r.estado !== 'cerrado' ? ' · borrador' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <h2 className="text-base font-semibold">{titulo(actual)}</h2>
        )}
        {actual.estado === 'cerrado' && (
          <Button variant="outline" className="min-h-touch gap-2" onClick={onPdf} disabled={bajando}>
            {bajando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
            Descargar PDF
          </Button>
        )}
      </div>

      {actual.estado !== 'cerrado' && (
        <p className="rounded-xl border border-dashed px-3 py-2 text-sm text-muted-foreground">
          Borrador: la familia todavía no lo ve. Se publica cuando se cierre.
        </p>
      )}

      <p className="text-sm text-muted-foreground">
        {[actual.categoria, nombrePosicion, actual.edad !== null ? `${actual.edad} años` : null].filter(Boolean).join(' · ') || 'Sin categoría ni posición'}
        {' · '}{formatearFecha(actual.fecha_prueba)}
      </p>

      {mediciones.isLoading ? (
        <SectionSkeleton rows={4} label="Cargando el detalle" />
      ) : mediciones.isError || !informe ? (
        <InlineError message="No pudimos cargar el detalle de las pruebas." onRetry={() => { void mediciones.refetch(); }} />
      ) : (
        <CuerpoInforme informe={informe} />
      )}

      {(actual.observacion_general?.trim()) && (
        <Section title="Observación general">
          <p className="whitespace-pre-line px-4 pb-4 text-sm">{actual.observacion_general.trim()}</p>
        </Section>
      )}

      {actual.estado === 'cerrado' && actual.cerrado_en && (
        <p className="text-xs text-muted-foreground">
          Cerrado {quien.data?.[actual.cerrado_por ?? ''] ? `por ${quien.data[actual.cerrado_por ?? '']} ` : ''}
          el {formatearFecha(actual.cerrado_en)}.
        </p>
      )}
    </div>
  );
}

function TarjetaGrande({ titulo, valor, calif, progreso }: {
  titulo: string; valor: number | null; calif: InformeArmado['resultado']['calif_tecnico']; progreso: Progreso | null;
}) {
  return (
    <div className="rounded-2xl border bg-card p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</p>
      <p className="mt-1 text-3xl font-bold tabular-nums">{pct(valor)}</p>
      <div className="mt-2 flex items-center gap-2">
        <NivelBadge nivel={calif} />
        <FlechaProgreso flecha={progreso?.flecha} texto={textoProgreso(progreso, '%')} />
      </div>
    </div>
  );
}

function Obs({ texto }: { texto: string | null }) {
  if (!texto) return null;
  return <p className="mt-0.5 text-xs italic text-muted-foreground">«{texto}»</p>;
}

function CuerpoInforme({ informe }: { informe: InformeArmado }) {
  const { resultado: r, tecnicas, fisicas, medidas } = informe;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <TarjetaGrande titulo="Técnico" valor={r.pct_tecnico} calif={r.calif_tecnico} progreso={informe.progresoTecnico} />
        <TarjetaGrande titulo="Físico" valor={r.pct_fisico} calif={r.calif_fisico} progreso={informe.progresoFisico} />
      </div>

      {informe.anterior ? (
        <p className="flex items-start gap-2 rounded-xl bg-muted/60 px-3 py-2 text-sm">
          <TrendingUp className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Lo más importante es el progreso: las flechas comparan con las pruebas del {formatearFecha(informe.anterior.fecha_prueba)}.
          </span>
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Estas son sus primeras pruebas cerradas. En la próxima jornada verás su progreso, que es lo más importante.
        </p>
      )}

      {tecnicas.length > 0 && (
        <Section title="Técnicas">
          <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 px-4 pb-1 text-xs text-muted-foreground">
            <span>Prueba</span><span className="text-right">Bien</span><span className="text-right">Mal</span>
          </div>
          {tecnicas.map((t) => (
            <div key={t.clave} className="border-t px-4 py-2">
              <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 text-sm">
                <span className={cn('min-w-0 font-medium', t.ausente && 'text-muted-foreground')}>{t.nombre}</span>
                <span className="text-right tabular-nums">{t.ausente ? '—' : pct(t.pctBien)}</span>
                <span className="text-right tabular-nums text-muted-foreground">{t.ausente ? '—' : pct(t.pctMal)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                {t.ausente ? <span className="text-xs text-muted-foreground">No la hizo</span> : <NivelBadge nivel={t.calificacion} />}
                <FlechaProgreso flecha={t.progreso?.flecha} texto={textoProgreso(t.progreso, '%')} />
              </div>
              <Obs texto={t.observacion} />
            </div>
          ))}
        </Section>
      )}

      {fisicas.length > 0 && (
        <Section title="Físicas">
          {fisicas.map((f) => (
            <div key={f.clave} className="border-t px-4 py-2 first:border-t-0">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className={cn('min-w-0 font-medium', f.ausente && 'text-muted-foreground')}>{f.nombre}</span>
                <span className="shrink-0 tabular-nums">{formatearValor(f.valor, f.unidad)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                {f.nivel === 'alto' || f.nivel === 'medio' || f.nivel === 'bajo'
                  ? <NivelBadge nivel={f.nivel} />
                  : <span className="text-xs text-muted-foreground">{textoNivelFisico(f)}</span>}
                {f.orientativo && <span className="text-xs text-muted-foreground">orientativo</span>}
                <FlechaProgreso flecha={f.progreso?.flecha} texto={textoProgreso(f.progreso, f.unidad)} />
              </div>
              <Obs texto={f.observacion} />
            </div>
          ))}
        </Section>
      )}

      {medidas.length > 0 && (
        <Section title="Medidas y saltos">
          {medidas.map((m) => (
            <div key={m.clave} className="border-t px-4 py-2 first:border-t-0">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className={cn('min-w-0 font-medium', m.ausente && 'text-muted-foreground')}>{m.nombre}</span>
                <span className="flex shrink-0 items-center gap-2 tabular-nums">
                  <FlechaProgreso flecha={m.progreso?.flecha} texto={textoProgreso(m.progreso, m.unidad)} />
                  {m.ausente ? 'No la hizo' : formatearValor(m.valor, m.unidad)}
                </span>
              </div>
              {!m.ausente && m.derivado !== null && (
                <p className="text-xs text-muted-foreground">
                  {m.esSalto ? `Tocó ${formatearValor(m.derivado, m.unidad)}` : `${formatearValor(m.derivado, m.unidad)} sobre la estatura`}
                </p>
              )}
              <Obs texto={m.observacion} />
            </div>
          ))}
        </Section>
      )}

      <Section title="Conclusión">
        <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2">
          <div>
            <p className="text-xs font-semibold text-green-800 dark:text-green-300">Fortalezas</p>
            {informe.fortalezas.length
              ? <ul className="mt-1 list-disc pl-5 text-sm">{informe.fortalezas.map((x) => <li key={x}>{x}</li>)}</ul>
              : <p className="mt-1 text-sm text-muted-foreground">Ninguna prueba en ALTO todavía.</p>}
          </div>
          <div>
            <p className="text-xs font-semibold text-red-800 dark:text-red-300">Tiene que mejorar</p>
            {informe.aMejorar.length
              ? <ul className="mt-1 list-disc pl-5 text-sm">{informe.aMejorar.map((x) => <li key={x}>{x}</li>)}</ul>
              : <p className="mt-1 text-sm text-muted-foreground">Ninguna prueba en BAJO.</p>}
          </div>
        </div>
      </Section>
    </div>
  );
}

export default BateriaInforme;
