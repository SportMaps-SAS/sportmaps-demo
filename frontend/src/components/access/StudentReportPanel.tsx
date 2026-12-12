import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { bffClient, BFFError } from '@/lib/api/bffClient';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { DoorOpen, DoorClosed, ShieldX } from 'lucide-react';
import { formatHourBankMinutes } from '@/lib/hourBank';

/**
 * Reporte de ingresos/salidas de un estudiante — log crudo del torniquete +
 * visitas del banco de horas si la inscripción tiene plan de horas. Inline,
 * no modal. Usado desde el perfil del estudiante (SchoolStudentsManagementPage)
 * y desde cualquier otro lugar que necesite auditar el acceso de una persona.
 */

interface StudentReportEvent {
  direction: 'entry' | 'exit';
  access_granted: boolean;
  denial_reason: string | null;
  check_in_method: string;
  occurred_at: string;
}
interface StudentReportVisit {
  id: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  billed_minutes: number | null;
  auto_closed: boolean;
  /** Horas devueltas (día de evento o «No descontar»). Migración 20261123083815. */
  waived_minutes?: number | null;
  waive_reason?: string | null;
}
interface StudentReport {
  athlete_name: string;
  range: { from: string; to: string };
  no_turnstile_data: boolean;
  events: StudentReportEvent[];
  hour_bank: { has_hours_plan: boolean; visits?: StudentReportVisit[]; can_waive?: boolean };
}

const DENIAL_LABEL: Record<string, string> = {
  no_enrollment:      'Sin inscripción',
  payment_overdue:    'Pago vencido',
  enrollment_expired: 'Inscripción vencida',
  unknown_user:       'Usuario desconocido',
};

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Bogota' });
}

const ESTADO_VISITA: Record<string, string> = {
  open: 'en curso',
  closed: 'cerrada',
  corrected: 'corregida',
  pending_review: 'pendiente revisión',
};

export function StudentReportPanel({ enrollmentId }: { enrollmentId: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  // «No descontar»: la visita que se está devolviendo y su motivo.
  const [devolviendo, setDevolviendo] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);
  // «Descontar horas»: el owner le resta horas al banco con un motivo (visita manual).
  const [descontando, setDescontando] = useState(false);
  const [horasADescontar, setHorasADescontar] = useState('2');
  const [motivoDescuento, setMotivoDescuento] = useState('');
  // «Dar horas»: el owner suma horas SIN cobro (recuperar clases por incapacidad), este mes o el siguiente.
  const [dando, setDando] = useState(false);
  const [horasADar, setHorasADar] = useState('2');
  const [motivoDar, setMotivoDar] = useState('');
  const [soporteDar, setSoporteDar] = useState('');
  const [periodoDar, setPeriodoDar] = useState<'actual' | 'siguiente'>('actual');

  const devolver = async (visitId: string) => {
    setGuardando(true);
    try {
      const r = await bffClient.post<{ minutes: number; overage_confirmed: boolean }>(
        `/api/v1/access/hour-bank-visits/${visitId}/waive`, { reason: motivo.trim() });
      toast({
        title: 'Horas devueltas',
        description: `Se devolvieron ${formatHourBankMinutes(r.minutes)} al plan.`
          + (r.overage_confirmed ? ' Ojo: ya hay un cobro de horas de más generado; revísalo en Cobros.' : ''),
      });
      setDevolviendo(null);
      setMotivo('');
      queryClient.invalidateQueries({ queryKey: ['student-report', enrollmentId] });
      queryClient.invalidateQueries({ queryKey: ['hour-bank-balances'] });
      queryClient.invalidateQueries({ queryKey: ['hour-bank-balance'] });
      queryClient.invalidateQueries({ queryKey: ['hour-bank-overage-charges'] });
    } catch (err) {
      toast({ title: 'No se pudo devolver', description: err instanceof BFFError ? err.message : 'Intenta de nuevo', variant: 'destructive' });
    } finally {
      setGuardando(false);
    }
  };

  const descontar = async () => {
    const minutes = Math.round(Number(horasADescontar.replace(',', '.')) * 60);
    if (!Number.isFinite(minutes) || minutes < 15 || minutes > 720) {
      toast({ title: 'Revisa las horas', description: 'Pueden ir de 0,25 h (15 min) a 12 h.', variant: 'destructive' });
      return;
    }
    setGuardando(true);
    try {
      const r = await bffClient.post<{ minutes: number; available_minutes: number | null }>(
        `/api/v1/access/hour-bank/enrollments/${enrollmentId}/deduct`, { minutes, reason: motivoDescuento.trim() });
      toast({
        title: 'Horas descontadas',
        description: `Se descontaron ${formatHourBankMinutes(r.minutes)}.`
          + (r.available_minutes != null ? ` Le quedan ${formatHourBankMinutes(r.available_minutes)} este mes.` : ''),
      });
      setDescontando(false);
      setMotivoDescuento('');
      setHorasADescontar('2');
      queryClient.invalidateQueries({ queryKey: ['student-report', enrollmentId] });
      queryClient.invalidateQueries({ queryKey: ['hour-bank-balances'] });
      queryClient.invalidateQueries({ queryKey: ['hour-bank-balance'] });
      queryClient.invalidateQueries({ queryKey: ['hour-bank-overage-charges'] });
    } catch (err) {
      toast({ title: 'No se pudo descontar', description: err instanceof BFFError ? err.message : 'Intenta de nuevo', variant: 'destructive' });
    } finally {
      setGuardando(false);
    }
  };

  const dar = async () => {
    const minutes = Math.round(Number(horasADar.replace(',', '.')) * 60);
    if (!Number.isFinite(minutes) || minutes < 15 || minutes > 1440) {
      toast({ title: 'Revisa las horas', description: 'Pueden ir de 0,25 h (15 min) a 24 h.', variant: 'destructive' });
      return;
    }
    setGuardando(true);
    try {
      const r = await bffClient.post<{ minutes: number; available_minutes: number | null }>(
        `/api/v1/access/hour-bank/enrollments/${enrollmentId}/grant`,
        { minutes, reason: motivoDar.trim(), period: periodoDar, reference: soporteDar.trim() || undefined });
      toast({
        title: 'Horas dadas',
        description: `Se sumaron ${formatHourBankMinutes(r.minutes)} ${periodoDar === 'siguiente' ? 'al mes siguiente' : 'a este mes'}.`
          + (r.available_minutes != null ? ` Disponible: ${formatHourBankMinutes(r.available_minutes)}.` : ''),
      });
      setDando(false);
      setMotivoDar('');
      setSoporteDar('');
      setHorasADar('2');
      setPeriodoDar('actual');
      queryClient.invalidateQueries({ queryKey: ['student-report', enrollmentId] });
      queryClient.invalidateQueries({ queryKey: ['hour-bank-balances'] });
      queryClient.invalidateQueries({ queryKey: ['hour-bank-balance'] });
    } catch (err) {
      toast({ title: 'No se pudieron dar las horas', description: err instanceof BFFError ? err.message : 'Intenta de nuevo', variant: 'destructive' });
    } finally {
      setGuardando(false);
    }
  };

  const { data, isLoading } = useQuery({

    queryKey: ['student-report', enrollmentId],
    queryFn: () => bffClient.get<StudentReport>(`/api/v1/access/student-report/${enrollmentId}`),
    staleTime: 30_000,
  });

  if (isLoading) return <p className="text-xs text-muted-foreground py-3">Cargando reporte...</p>;
  if (!data) return <p className="text-xs text-muted-foreground py-3">No se pudo cargar el reporte.</p>;

  return (
    <div className="py-3 space-y-3 border-t border-border/30 mt-2">
      <p className="text-[10px] text-muted-foreground">
        Últimos 30 días ({data.range.from} — {data.range.to})
      </p>

      {data.no_turnstile_data ? (
        <p className="text-xs text-muted-foreground italic">
          Esta inscripción es de un menor sin cuenta propia (`children`) — el circuito de torniquete no lo trackea, sin datos de ingreso/salida acá.
        </p>
      ) : data.events.length === 0 ? (
        <p className="text-xs text-muted-foreground">Sin eventos de torniquete en el rango.</p>
      ) : (
        <div className="space-y-1 max-h-48 overflow-y-auto">
          {data.events.map((e, i) => (
            <div key={i} className="flex items-center gap-2 text-xs">
              {!e.access_granted
                ? <ShieldX className="h-3 w-3 text-destructive shrink-0" />
                : e.direction === 'entry'
                  ? <DoorOpen className="h-3 w-3 text-green-500 shrink-0" />
                  : <DoorClosed className="h-3 w-3 text-blue-500 shrink-0" />
              }
              <span className="text-muted-foreground">{fmtDateTime(e.occurred_at)}</span>
              <span>{e.direction === 'entry' ? 'Entrada' : 'Salida'}</span>
              {!e.access_granted && e.denial_reason && (
                <Badge variant="outline" className="text-[9px] h-4 px-1 py-0 border-destructive/30 text-destructive">
                  {DENIAL_LABEL[e.denial_reason] ?? e.denial_reason}
                </Badge>
              )}
            </div>
          ))}
        </div>
      )}

      {data.hour_bank.has_hours_plan && ((data.hour_bank.visits?.length ?? 0) > 0 || !!data.hour_bank.can_waive) && (
        <div className="pt-2 border-t border-border/20">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
            Visitas del banco de horas
          </p>
          {data.hour_bank.can_waive && (
            dando ? (
              <div className="flex flex-wrap items-center gap-2 pb-2">
                <Input
                  value={horasADar} inputMode="decimal" className="h-8 w-20 text-xs"
                  aria-label="Horas a dar" onChange={(e) => setHorasADar(e.target.value)}
                />
                <span className="text-xs text-muted-foreground">h</span>
                <select
                  value={periodoDar} aria-label="Mes al que se suman" className="h-8 rounded-md border bg-background px-2 text-xs"
                  onChange={(e) => setPeriodoDar(e.target.value as 'actual' | 'siguiente')}
                >
                  <option value="actual">Este mes</option>
                  <option value="siguiente">Mes siguiente</option>
                </select>
                <Input
                  autoFocus value={motivoDar} maxLength={120} className="h-8 flex-1 min-w-40 text-xs"
                  aria-label="Motivo de las horas" placeholder="Motivo (ej.: incapacidad médica)"
                  onChange={(e) => setMotivoDar(e.target.value)}
                />
                <Input
                  value={soporteDar} maxLength={60} className="h-8 w-40 text-xs"
                  aria-label="Soporte de la incapacidad" placeholder="Soporte (opcional)"
                  onChange={(e) => setSoporteDar(e.target.value)}
                />
                <Button size="sm" className="h-8" disabled={guardando || motivoDar.trim().length < 3} onClick={dar}>
                  Dar horas
                </Button>
                <Button size="sm" variant="ghost" className="h-8" disabled={guardando} onClick={() => setDando(false)}>
                  Cancelar
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="outline" className="h-7 mb-2 mr-2 text-[11px]" onClick={() => setDando(true)}>
                Dar horas
              </Button>
            )
          )}
          {data.hour_bank.can_waive && (
            descontando ? (
              <div className="flex flex-wrap items-center gap-2 pb-2">
                <Input
                  value={horasADescontar} inputMode="decimal" className="h-8 w-20 text-xs"
                  aria-label="Horas a descontar" onChange={(e) => setHorasADescontar(e.target.value)}
                />
                <span className="text-xs text-muted-foreground">h</span>
                <Input
                  autoFocus value={motivoDescuento} maxLength={120} className="h-8 flex-1 min-w-40 text-xs"
                  aria-label="Motivo del descuento" placeholder="Motivo (ej.: clase que el torniquete no marcó)"
                  onChange={(e) => setMotivoDescuento(e.target.value)}
                />
                <Button size="sm" className="h-8" disabled={guardando || motivoDescuento.trim().length < 3} onClick={descontar}>
                  Descontar
                </Button>
                <Button size="sm" variant="ghost" className="h-8" disabled={guardando} onClick={() => setDescontando(false)}>
                  Cancelar
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="outline" className="h-7 mb-2 text-[11px]" onClick={() => setDescontando(true)}>
                Descontar horas
              </Button>
            )
          )}
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {data.hour_bank.visits!.map((v) => {
              const devuelta = (v.waived_minutes ?? 0) > 0;
              const puedeDevolver = !!data.hour_bank.can_waive && !devuelta
                && (v.billed_minutes ?? 0) > 0 && (v.status === 'closed' || v.status === 'corrected');
              return (
                <div key={v.id} className="text-xs" data-testid={`hb-visita-${v.id}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      {fmtDateTime(v.started_at)}{v.ended_at ? ` — ${fmtDateTime(v.ended_at)}` : ' (en curso)'}
                    </span>
                    <span className="flex items-center gap-1.5">
                      {devuelta
                        ? <span className="font-semibold text-emerald-700 dark:text-emerald-400">No descontó horas</span>
                        : v.billed_minutes != null && <span className="font-semibold">{formatHourBankMinutes(v.billed_minutes)}</span>}
                      <Badge variant="outline" className="text-[9px] h-4 px-1 py-0">
                        {ESTADO_VISITA[v.status] ?? v.status}
                      </Badge>
                      {puedeDevolver && devolviendo !== v.id && (
                        <Button
                          size="sm" variant="ghost" className="h-6 px-2 text-[11px]"
                          onClick={() => { setDevolviendo(v.id); setMotivo(''); }}
                        >
                          No descontar
                        </Button>
                      )}
                    </span>
                  </div>
                  {devuelta && v.waive_reason && (
                    <p className="text-[11px] text-muted-foreground">Motivo: {v.waive_reason}</p>
                  )}
                  {devolviendo === v.id && (
                    <div className="flex flex-wrap items-center gap-2 py-1.5">
                      <Input
                        autoFocus value={motivo} maxLength={120} className="h-8 flex-1 min-w-40 text-xs"
                        aria-label="Motivo para no descontar" placeholder="Motivo (ej.: celebración de Halloween)"
                        onChange={(e) => setMotivo(e.target.value)}
                      />
                      <Button size="sm" className="h-8" disabled={guardando || motivo.trim().length < 3} onClick={() => devolver(v.id)}>
                        Devolver {formatHourBankMinutes(v.billed_minutes ?? 0)}
                      </Button>
                      <Button size="sm" variant="ghost" className="h-8" disabled={guardando} onClick={() => setDevolviendo(null)}>
                        Cancelar
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
