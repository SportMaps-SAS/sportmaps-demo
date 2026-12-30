/**
 * «Calificar el progreso» (U4): elige equipo y periodo y abre el editor.
 * El entrenador ve sus equipos; la administración, los de la escuela (y puede crear el calendario).
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { CalendarPlus, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useEquiposCoach } from '@/components/coach/v2/useCoachV2Data';
import { EmptyNote, InlineError, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import { rangoCorto } from '@/lib/ficha/modelo';
import { mensajeErrorFicha, periodoPorDefecto } from '@/lib/ficha/editor';
import { generarCalendario, listarPeriodos, type CadenciaCalendario } from '@/lib/ficha/editorApi';
import { EditorPeriodo } from './EditorFichaEquipo';
import { BotonResumenEquipo } from '../BotonesPdf';
import { ContactoScoutingEditor } from '@/components/scouting/ContactoScoutingEditor';

const ROLES_ADMIN = new Set(['owner', 'admin', 'super_admin', 'school_admin', 'school']);

const CADENCIAS: Array<{ valor: CadenciaCalendario; texto: string }> = [
  { valor: 'mensual', texto: 'Cada mes' },
  { valor: 'bimestral', texto: 'Cada 2 meses' },
  { valor: 'trimestral', texto: 'Cada 3 meses (trimestres)' },
  { valor: 'semestral', texto: 'Cada 6 meses' },
  { valor: 'anual', texto: 'Una vez al año' },
];

export function CalificarProgreso() {
  const { schoolId, currentUserRole, teams } = useSchoolContext();
  const esAdmin = !!currentUserRole && ROLES_ADMIN.has(currentUserRole);
  const equiposCoach = useEquiposCoach(esAdmin ? null : schoolId);
  const equipos = useMemo(
    () => (esAdmin
      ? teams.map((t) => ({ id: t.id, nombre: t.name }))
      : (equiposCoach.data ?? []).map((t) => ({ id: t.id, nombre: t.nombre }))),
    [esAdmin, teams, equiposCoach.data],
  );

  // Desde una tarjeta del Hoy llega /calificar-progreso?equipo=…&periodo=…: abre directo ahí.
  const [params] = useSearchParams();
  const equipoPedido = params.get('equipo');
  const periodoPedido = params.get('periodo');
  const [teamId, setTeamId] = useState<string>('');
  useEffect(() => {
    if (teamId || !equipos.length) return;
    setTeamId(equipos.some((e) => e.id === equipoPedido) ? (equipoPedido as string) : equipos[0].id);
  }, [equipos, teamId, equipoPedido]);

  const qc = useQueryClient();
  const periodos = useQuery({
    queryKey: ['ficha-periodos', teamId],
    enabled: !!teamId,
    queryFn: () => listarPeriodos(teamId),
  });
  const [periodoId, setPeriodoId] = useState<string>('');
  useEffect(() => {
    const lista = periodos.data ?? [];
    if (!lista.length) { setPeriodoId(''); return; }
    if (!lista.some((p) => p.id === periodoId)) {
      const pedido = teamId === equipoPedido ? lista.find((p) => p.id === periodoPedido) : undefined;
      setPeriodoId(pedido?.id ?? periodoPorDefecto(lista, new Date().toISOString().slice(0, 10))?.id ?? '');
    }
  }, [periodos.data, periodoId, teamId, equipoPedido, periodoPedido]);

  if (!schoolId) return <SectionSkeleton rows={2} label="Cargando tu escuela" />;
  if (!esAdmin && equiposCoach.isLoading) return <SectionSkeleton rows={2} label="Cargando tus equipos" />;
  if (equipos.length === 0) {
    return <EmptyNote>No tienes equipos asignados todavía. Cuando la escuela te asigne uno, podrás calificar su progreso aquí.</EmptyNote>;
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="ficha-equipo">Equipo</label>
          <Select value={teamId} onValueChange={(v) => { setTeamId(v); setPeriodoId(''); }}>
            <SelectTrigger id="ficha-equipo"><SelectValue placeholder="Elige el equipo" /></SelectTrigger>
            <SelectContent>{equipos.map((e) => <SelectItem key={e.id} value={e.id}>{e.nombre}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="ficha-periodo">Periodo</label>
          <Select value={periodoId} onValueChange={setPeriodoId} disabled={!periodos.data?.length}>
            <SelectTrigger id="ficha-periodo"><SelectValue placeholder="Elige el periodo" /></SelectTrigger>
            <SelectContent>
              {(periodos.data ?? []).map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.nombre} · {rangoCorto(p.inicio, p.fin)}{p.estado === 'cerrado' ? ' (cerrado)' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {periodos.isLoading ? <SectionSkeleton rows={3} label="Cargando los periodos" />
        : periodos.isError ? <InlineError message="No se pudieron cargar los periodos." onRetry={() => void periodos.refetch()} />
        : !periodos.data?.length ? (
          <SinCalendario
            esAdmin={esAdmin}
            teamId={teamId}
            onCreado={() => qc.invalidateQueries({ queryKey: ['ficha-periodos', teamId] })}
          />
        )
        : periodoId ? (
          <div className="space-y-3">
            {esAdmin && (
              <div className="flex justify-end">
                <BotonResumenEquipo periodoId={periodoId} schoolId={schoolId} equipo={equipos.find((e) => e.id === teamId)?.nombre} periodo={periodos.data?.find((p) => p.id === periodoId)?.nombre} />
              </div>
            )}
            <EditorPeriodo schoolId={schoolId} periodoId={periodoId} />
            {esAdmin && <ContactoScoutingEditor schoolId={schoolId} />}
          </div>
        )
        : null}
    </div>
  );
}

function SinCalendario({ esAdmin, teamId, onCreado }: { esAdmin: boolean; teamId: string; onCreado: () => unknown }) {
  const [cadencia, setCadencia] = useState<CadenciaCalendario>('trimestral');
  const [creando, setCreando] = useState(false);
  const temporada = new Date().getFullYear();

  if (!esAdmin) {
    return <EmptyNote>Este equipo aún no tiene periodos para calificar. Pídele a la administración de la escuela que cree el calendario.</EmptyNote>;
  }
  const crear = async () => {
    setCreando(true);
    try {
      const n = await generarCalendario(teamId, cadencia, temporada);
      toast.success(n ? `Creamos ${n} periodos para ${temporada}.` : 'Ese calendario ya existía.');
      await onCreado();
    } catch (e) {
      toast.error(mensajeErrorFicha(e));
    } finally {
      setCreando(false);
    }
  };
  return (
    <div className="space-y-3 rounded-2xl border border-dashed p-4">
      <p className="text-sm">Este equipo no tiene periodos. ¿Cada cuánto quieres calificar a los deportistas en {temporada}?</p>
      <Select value={cadencia} onValueChange={(v) => setCadencia(v as CadenciaCalendario)}>
        <SelectTrigger aria-label="Cadencia"><SelectValue /></SelectTrigger>
        <SelectContent>{CADENCIAS.map((c) => <SelectItem key={c.valor} value={c.valor}>{c.texto}</SelectItem>)}</SelectContent>
      </Select>
      <Button onClick={() => void crear()} disabled={creando}>
        {creando ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : <CalendarPlus className="mr-1.5 h-4 w-4" aria-hidden="true" />}
        Crear el calendario
      </Button>
    </div>
  );
}
