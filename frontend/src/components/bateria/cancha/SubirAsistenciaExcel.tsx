/**
 * Subir la planilla de asistencia por día (Excel) de una jornada.
 *
 * Tres pasos en un diálogo: elegir el archivo → revisar (hojas, mes y año, a quién
 * corresponde cada nombre) → guardar. Nada se escribe hasta «Guardar»; la RPC
 * hace todo en una transacción. Cualquier entrenador puede subir; «reemplazar lo
 * cargado» solo lo acepta la base a un admin o metodólogo.
 */
import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import * as api from '@/lib/bateria/api';
import {
  armarPlan, emparejarAsistencia, fechasDeHoja, leerExcelAsistencia, PlanillaInvalidaError,
  type HojaAsistencia, type Pareja,
} from '@/lib/bateria/importarAsistencia';
import type { Evaluado, Jornada } from '@/lib/bateria/types';

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const clave = (e: { subject_type: string; subject_id: string }) => `${e.subject_type}:${e.subject_id}`;
const OMITIR = '__omitir__';

export function SubirAsistenciaExcel({ jornada, evaluados, haySesiones }: {
  jornada: Jornada; evaluados: Evaluado[]; haySesiones: boolean;
}) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [abierto, setAbierto] = useState(false);
  const [leyendo, setLeyendo] = useState(false);
  const [hojas, setHojas] = useState<HojaAsistencia[]>([]);
  const [usar, setUsar] = useState<Set<string>>(new Set());
  const [mes, setMes] = useState(Number(jornada.fecha_inicio.slice(5, 7)));
  const [anio, setAnio] = useState(Number(jornada.fecha_inicio.slice(0, 4)));
  const [manual, setManual] = useState<Map<string, string>>(new Map());
  const [reemplazar, setReemplazar] = useState(false);

  const resultados = useQuery({
    queryKey: ['bateria', 'resultados', jornada.id],
    enabled: abierto,
    queryFn: () => api.listarResultados(jornada.id),
  });
  const conResultado = useMemo(
    () => new Set((resultados.data ?? []).filter((r) => r.estado !== 'anulado').map((r) => clave(r))),
    [resultados.data],
  );

  const elegidas = useMemo(() => hojas.filter((h) => usar.has(h.hoja)), [hojas, usar]);
  const parejas = useMemo(() => {
    const m = new Map<string, Pareja>();
    for (const h of elegidas) {
      emparejarAsistencia(h.filas.map((f) => f.nombre), evaluados, conResultado)
        .forEach((p) => m.set(`${h.hoja}|${p.nombre}`, p));
    }
    return m;
  }, [elegidas, evaluados, conResultado]);

  const porClave = useMemo(() => new Map(evaluados.map((e) => [clave(e), e])), [evaluados]);
  const elegidos = useMemo(() => {
    const m = new Map<string, Evaluado | null>();
    for (const [k, p] of parejas) {
      const mano = manual.get(k);
      m.set(k, mano === OMITIR ? null : mano ? (porClave.get(mano) ?? null) : p.elegido);
    }
    return m;
  }, [parejas, manual, porClave]);

  const fechas = useMemo(() => elegidas.map((h) => ({ hoja: h, fechas: fechasDeHoja(h, anio, mes) })), [elegidas, anio, mes]);
  const problemaFecha = fechas.map((f) => (typeof f.fechas === 'string' ? f.fechas : null)).find(Boolean) ?? null;
  const plan = useMemo(
    () => (problemaFecha ? null : armarPlan(fechas.map((f) => ({ hoja: f.hoja, fechas: f.fechas as string[] })), elegidos)),
    [fechas, elegidos, problemaFecha],
  );
  const pendientes = [...parejas].filter(([k, p]) => p.estado !== 'exacta' && !manual.has(k));
  const sinDecidir = pendientes.filter(([, p]) => p.estado === 'dos_posibles').length;

  const cerrar = () => { setAbierto(false); setHojas([]); setUsar(new Set()); setManual(new Map()); setReemplazar(false); };

  const leer = async (file: File | undefined) => {
    if (!file) return;
    setLeyendo(true);
    try {
      const leidas = await leerExcelAsistencia(file);
      setHojas(leidas);
      // Por defecto, las hojas que hablan de pruebas; si ninguna, todas.
      const dePruebas = leidas.filter((h) => /prueba|convocatoria/i.test(h.hoja));
      setUsar(new Set((dePruebas.length ? dePruebas : leidas).map((h) => h.hoja)));
      const conMes = leidas.find((h) => h.mes);
      if (conMes?.mes) setMes(conMes.mes);
      setManual(new Map());
      setAbierto(true);
    } catch (e) {
      toast.error(e instanceof PlanillaInvalidaError ? e.message : 'No se pudo leer el archivo.');
    } finally {
      setLeyendo(false);
      if (input.current) input.current.value = '';
    }
  };

  const guardar = useMutation({
    mutationFn: () => api.guardarAsistenciaDias(jornada.id, plan!.fechas, plan!.filas, reemplazar),
    onSuccess: (r) => {
      toast.success(`Asistencia guardada: ${r.sesiones} ${r.sesiones === 1 ? 'sesión' : 'sesiones'} y ${plan!.personas} ${plan!.personas === 1 ? 'persona' : 'personas'}.`);
      void qc.invalidateQueries({ queryKey: ['bateria', 'sesiones', jornada.id] });
      void qc.invalidateQueries({ queryKey: ['bateria', 'asistencias-dia', jornada.id] });
      cerrar();
    },
    onError: (e) => toast.error(api.mensajeDeError(e)),
  });

  return (
    <>
      <input ref={input} type="file" accept=".xlsx" className="hidden" aria-label="Planilla de asistencia en Excel"
        onChange={(e) => { void leer(e.target.files?.[0]); }} />
      <Button variant="outline" size="sm" className="gap-2" disabled={leyendo} onClick={() => input.current?.click()}>
        {leyendo ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
        Subir planilla (Excel)
      </Button>

      <Dialog open={abierto} onOpenChange={(v) => { if (!v) cerrar(); }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><FileSpreadsheet className="h-5 w-5" aria-hidden="true" /> Asistencia por día</DialogTitle>
            <DialogDescription>
              Revisa qué se va a cargar en «{jornada.nombre}». Sale en el informe de cada deportista como «asistió a X de Y sesiones».
            </DialogDescription>
          </DialogHeader>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Hojas</h3>
            {hojas.map((h) => (
              <label key={h.hoja} className="flex items-center gap-2 text-sm">
                <Checkbox checked={usar.has(h.hoja)} onCheckedChange={(v) => {
                  const s = new Set(usar); if (v) s.add(h.hoja); else s.delete(h.hoja); setUsar(s);
                }} />
                <span>{h.hoja} · {h.filas.length} {h.filas.length === 1 ? 'persona' : 'personas'} · {h.sesiones.length} sesiones</span>
              </label>
            ))}
          </section>

          {elegidas.some((h) => h.sesiones.some((s) => 'dia' in s)) && (
            <section className="flex flex-wrap items-end gap-3">
              <label className="text-sm">
                <span className="mb-1 block font-semibold">Mes de las sesiones</span>
                <select value={mes} onChange={(e) => setMes(Number(e.target.value))}
                  className="h-9 rounded-md border bg-background px-2 text-sm">
                  {MESES.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
                </select>
              </label>
              <label className="text-sm">
                <span className="mb-1 block font-semibold">Año</span>
                <Input type="number" value={anio} min={2020} max={2100} className="h-9 w-24"
                  onChange={(e) => setAnio(Number(e.target.value) || anio)} />
              </label>
            </section>
          )}

          {problemaFecha && <p role="alert" className="text-sm text-destructive">{problemaFecha}</p>}

          {plan && (
            <p className="rounded-md bg-muted p-3 text-sm">
              <strong>{plan.fechas.length}</strong> sesiones ({plan.fechas.map((f) => Number(f.slice(8, 10))).join(', ')} de {MESES[mes - 1].toLowerCase()})
              {' · '}<strong>{plan.personas}</strong> de {[...parejas.keys()].length} personas se cargan.
              {plan.repetidas.length > 0 && ` ${plan.repetidas.length} aparecen en dos hojas: se unen sus marcas.`}
            </p>
          )}

          {pendientes.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Revisa estos nombres ({pendientes.length})</h3>
              <ul className="divide-y rounded-lg border">
                {pendientes.concat([...parejas].filter(([k, p]) => p.estado !== 'exacta' && manual.has(k))).map(([k, p]) => (
                  <li key={k} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{p.nombre}</p>
                      <p className="text-xs text-muted-foreground">
                        {p.estado === 'parecida' ? `Parece ser ${p.elegido?.nombre}`
                          : p.estado === 'dos_posibles' ? 'Hay más de una persona posible: elige'
                            : 'No está entre los evaluados de esta jornada'}
                      </p>
                    </div>
                    <select aria-label={`Quién es ${p.nombre}`}
                      value={manual.get(k) ?? (p.elegido ? clave(p.elegido) : OMITIR)}
                      onChange={(e) => { const m = new Map(manual); m.set(k, e.target.value); setManual(m); }}
                      className="h-9 max-w-[16rem] rounded-md border bg-background px-2 text-sm">
                      <option value={OMITIR}>No cargar</option>
                      {(p.candidatos.length ? p.candidatos : evaluados).map((e) => (
                        <option key={clave(e)} value={clave(e)}>
                          {e.nombre}{e.subject_type === 'aspirante' ? ' (aspirante)' : e.team_name ? ` (${e.team_name})` : ''}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {haySesiones && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={reemplazar} onCheckedChange={(v) => setReemplazar(v === true)} className="mt-0.5" />
              <span>Reemplazar lo que ya está cargado en esta jornada (borra las sesiones y marcas anteriores). Lo hace un admin o el metodólogo.</span>
            </label>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={cerrar}>Cancelar</Button>
            <Button disabled={!plan || plan.personas === 0 || sinDecidir > 0 || guardar.isPending || resultados.isLoading}
              onClick={() => guardar.mutate()} className="gap-2">
              {guardar.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {sinDecidir > 0 ? `Elige ${sinDecidir} ${sinDecidir === 1 ? 'nombre' : 'nombres'}` : 'Guardar asistencia'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
