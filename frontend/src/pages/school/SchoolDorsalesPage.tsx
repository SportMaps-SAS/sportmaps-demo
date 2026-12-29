/**
 * /school/dorsales — la escuela ve y gestiona la numeración de dorsales por pool.
 * Spec docs/specs/numeros-de-dorsal.md §6.
 *
 *  - «Numeración»: cada pool con sus grupos, los deportistas y su número, los números
 *    reservados sin dueño (los del Excel), bloquear la elección y liberar un número.
 *  - «Importar Excel»: lee «NÚMEROS YA ESCOGIDOS POR CATEGORIA» en el navegador, el BFF
 *    sugiere los pools y la escuela los revisa ANTES de aplicar.
 */
import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FileSpreadsheet, Loader2, Lock, LockOpen, Shirt } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  dorsalesApi, mensajeErrorDorsal, type PlanImportacion, type PoolResumen,
} from '@/lib/api/jerseyNumbers';
import { leerExcelDorsales, ExcelDorsalesInvalidoError, type LecturaDorsales } from '@/lib/jersey/importarDorsales';
import { ElegirDorsal } from '@/components/dorsales/ElegirDorsal';
import { armarFilas, reservadosSinDueno, type NumeroFila } from '@/components/dorsales/filasPool';

// Las tablas jersey_* nacieron después de la última regeneración de types.ts.
const db = supabase as unknown as { from: (t: string) => any };

const temporadaActual = () => String(new Date().getFullYear());

// ---------------------------------------------------------------------------- datos

function useGrupos(schoolId: string) {
  return useQuery({
    queryKey: ['dorsales-escuela', 'grupos', schoolId],
    queryFn: async () => {
      const { data, error } = await db.from('teams').select('id, name').eq('school_id', schoolId).eq('active', true).order('name');
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; name: string }>;
    },
  });
}

function usePools(schoolId: string) {
  return useQuery({
    queryKey: ['dorsales-escuela', 'pools', schoolId],
    queryFn: () => dorsalesApi.pools(schoolId).then((r) => r.pools),
  });
}

/** Deportistas de los grupos del pool y los números ocupados. Consultas chicas, por lotes. */
function useDeportistasDelPool(schoolId: string, pool: PoolResumen) {
  return useQuery({
    queryKey: ['dorsales-escuela', 'filas', pool.id, pool.team_ids.join(',')],
    enabled: pool.team_ids.length > 0,
    queryFn: async () => {
      const { data: insc, error: e1 } = await db.from('enrollments')
        .select('team_id, child_id, user_id, unregistered_athlete_id')
        .eq('school_id', schoolId).eq('status', 'active').in('team_id', pool.team_ids);
      if (e1) throw e1;
      const inscripciones = (insc ?? []) as Array<{ team_id: string | null; child_id: string | null; user_id: string | null; unregistered_athlete_id: string | null }>;
      const ids = (k: 'child_id' | 'user_id' | 'unregistered_athlete_id') => [...new Set(inscripciones.map((i) => i[k]).filter((x): x is string => !!x))];

      const [hijos, noReg, miembros, numeros] = await Promise.all([
        ids('child_id').length ? db.from('children').select('id, full_name').in('id', ids('child_id')) : { data: [] },
        ids('unregistered_athlete_id').length ? db.from('unregistered_athletes').select('id, full_name').in('id', ids('unregistered_athlete_id')) : { data: [] },
        ids('user_id').length ? db.from('school_members').select('id, profile_id').eq('school_id', schoolId).in('profile_id', ids('user_id')) : { data: [] },
        db.from('jersey_numbers').select('number, athlete_kind, athlete_id').eq('pool_id', pool.id),
      ]);
      const perfilesIds = ((miembros.data ?? []) as Array<{ profile_id: string }>).map((m) => m.profile_id);
      const perfiles = perfilesIds.length ? (await db.from('profiles').select('id, full_name').in('id', perfilesIds)).data ?? [] : [];

      const mapa = (rows: Array<{ id: string; full_name: string | null }>) =>
        Object.fromEntries(rows.map((r) => [r.id, r.full_name ?? 'Sin nombre']));
      const nums = (numeros.data ?? []) as NumeroFila[];
      return {
        filas: armarFilas({
          inscripciones, hijos: mapa(hijos.data ?? []), noRegistrados: mapa(noReg.data ?? []),
          miembros: miembros.data ?? [], perfiles: mapa(perfiles), numeros: nums,
        }),
        reservados: reservadosSinDueno(nums),
      };
    },
  });
}

// ---------------------------------------------------------------------------- numeración

function PoolCard({ schoolId, pool, nombresGrupo }: { schoolId: string; pool: PoolResumen; nombresGrupo: Map<string, string> }) {
  const qc = useQueryClient();
  const { data, isLoading } = useDeportistasDelPool(schoolId, pool);
  const refrescar = () => qc.invalidateQueries({ queryKey: ['dorsales-escuela'] });

  const bloquear = useMutation({
    mutationFn: () => dorsalesApi.bloquear(pool.id, !pool.locked),
    onSuccess: () => { toast.success(pool.locked ? 'Elección abierta.' : 'Elección cerrada.'); void refrescar(); },
    onError: (e) => toast.error(mensajeErrorDorsal(e)),
  });
  const liberar = useMutation({
    mutationFn: (n: number) => dorsalesApi.liberarNumero(pool.id, n),
    onSuccess: () => { toast.success('Número liberado.'); void refrescar(); },
    onError: (e) => toast.error(mensajeErrorDorsal(e)),
  });

  const sinNumero = data?.filas.filter((f) => f.numero === null).length ?? 0;

  return (
    <Card>
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-lg">{pool.name}</CardTitle>
            <p className="mt-1 flex flex-wrap gap-1.5">
              {pool.team_ids.length === 0 && <span className="text-sm text-muted-foreground">Sin grupos asignados.</span>}
              {pool.team_ids.map((t) => <Badge key={t} variant="secondary">{nombresGrupo.get(t) ?? 'Grupo'}</Badge>)}
            </p>
          </div>
          <Button variant="outline" className="min-h-touch" disabled={bloquear.isPending} onClick={() => bloquear.mutate()}>
            {pool.locked ? <LockOpen className="mr-2 h-4 w-4" aria-hidden="true" /> : <Lock className="mr-2 h-4 w-4" aria-hidden="true" />}
            {pool.locked ? 'Abrir elección' : 'Cerrar elección'}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          {pool.ocupados} ocupados · {pool.reservados} reservados sin dueño · rango {pool.min_number}–{pool.max_number}
          {pool.locked && <Badge className="ml-2" variant="outline">Elección cerrada</Badge>}
        </p>
      </CardHeader>

      <CardContent className="space-y-4">
        {data && data.reservados.length > 0 && (
          <section aria-label="Números reservados sin dueño">
            <h3 className="mb-1.5 text-sm font-semibold">Reservados sin dueño</h3>
            <p className="mb-2 text-xs text-muted-foreground">
              Vienen del Excel y nadie los tiene asignado. Asígnalos desde la lista de abajo (el deportista los toma contigo) o libéralos.
            </p>
            <ul className="flex flex-wrap gap-1.5">
              {data.reservados.map((n) => (
                <li key={n} className="flex items-center gap-1 rounded-lg border border-dashed border-amber-400 bg-amber-50 px-2 py-1 text-sm font-semibold text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                  {n}
                  <button
                    type="button"
                    className="ml-1 rounded px-1 text-xs font-normal underline hover:no-underline disabled:opacity-50"
                    disabled={liberar.isPending}
                    onClick={() => { if (window.confirm(`¿Liberar el número ${n}? Quedará disponible para las familias.`)) liberar.mutate(n); }}
                    aria-label={`Liberar el número ${n}`}
                  >
                    liberar
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-label="Deportistas del pool">
          <h3 className="mb-1.5 text-sm font-semibold">
            Deportistas {data ? `(${data.filas.length}${sinNumero ? ` · ${sinNumero} sin número` : ''})` : ''}
          </h3>
          {isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Cargando…</p>}
          {data && data.filas.length === 0 && <p className="text-sm text-muted-foreground">Ningún deportista activo en estos grupos.</p>}
          <ul className="divide-y rounded-lg border">
            {data?.filas.map((f) => (
              <li key={f.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{f.nombre}</p>
                  <p className="text-xs text-muted-foreground">{nombresGrupo.get(f.teamId) ?? ''}</p>
                </div>
                <div className="flex items-center gap-2">
                  {f.numero !== null && <span className="rounded-md bg-primary/10 px-2 py-0.5 text-sm font-bold tabular-nums text-primary">{f.numero}</span>}
                  <ElegirDorsal
                    perezoso esAdmin
                    teamId={f.teamId} kind={f.kind} athleteId={f.athleteId}
                    nombre={f.nombre} grupo={nombresGrupo.get(f.teamId)} numeroActual={f.numero}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      </CardContent>
    </Card>
  );
}

function PanelNumeracion({ schoolId }: { schoolId: string }) {
  const { data: pools, isLoading, error, refetch } = usePools(schoolId);
  const { data: grupos } = useGrupos(schoolId);
  const nombres = useMemo(() => new Map((grupos ?? []).map((g) => [g.id, g.name])), [grupos]);

  if (isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Cargando la numeración…</p>;
  if (error) return <div className="space-y-2"><p className="text-sm text-destructive">No pudimos cargar la numeración.</p><Button variant="outline" onClick={() => refetch()}>Reintentar</Button></div>;
  if (!pools || pools.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed px-4 py-10 text-center">
        <Shirt className="h-10 w-10 text-muted-foreground opacity-40" aria-hidden="true" />
        <p className="font-medium">Todavía no hay numeración configurada.</p>
        <p className="max-w-prose-ui text-sm text-muted-foreground">Importa el Excel de números ya escogidos en la pestaña «Importar Excel» y arma los pools desde ahí.</p>
      </div>
    );
  }
  return <div className="space-y-4">{pools.map((p) => <PoolCard key={p.id} schoolId={schoolId} pool={p} nombresGrupo={nombres} />)}</div>;
}

// ---------------------------------------------------------------------------- importar

interface PoolEditable { name: string; teamIds: string[]; numbers: number[]; incluir: boolean }

function PanelImportar({ schoolId }: { schoolId: string }) {
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [lectura, setLectura] = useState<LecturaDorsales | null>(null);
  const [plan, setPlan] = useState<PlanImportacion | null>(null);
  const [pools, setPools] = useState<PoolEditable[]>([]);
  const [temporada, setTemporada] = useState(temporadaActual());
  const [leyendo, setLeyendo] = useState(false);

  async function alElegirArchivo(file: File | undefined) {
    if (!file) return;
    setLeyendo(true);
    setLectura(null); setPlan(null); setPools([]);
    try {
      const l = await leerExcelDorsales(file);
      const p = await dorsalesApi.planImportacion(schoolId, l.categorias);
      setLectura(l); setPlan(p);
      setPools(p.plan.pools.map((x) => ({ name: x.name, teamIds: x.teamIds, numbers: x.numbers, incluir: true })));
    } catch (e) {
      toast.error(e instanceof ExcelDorsalesInvalidoError ? e.message : mensajeErrorDorsal(e));
    } finally {
      setLeyendo(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  const aplicar = useMutation({
    mutationFn: () => dorsalesApi.aplicarImportacion({
      schoolId, season: temporada.trim(),
      pools: pools.filter((p) => p.incluir).map((p) => ({ name: p.name.trim(), teamIds: p.teamIds, numbers: p.numbers })),
    }),
    onSuccess: (r) => {
      toast.success(`Listo: ${r.pools.length} pool(s) creados con ${r.pools.reduce((s, p) => s + p.reservados, 0)} números reservados.`);
      setLectura(null); setPlan(null); setPools([]);
      void qc.invalidateQueries({ queryKey: ['dorsales-escuela'] });
    },
    onError: (e) => toast.error(mensajeErrorDorsal(e)),
  });

  const cambiar = (i: number, parche: Partial<PoolEditable>) => setPools((ps) => ps.map((p, k) => (k === i ? { ...p, ...parche } : p)));
  const alternarGrupo = (i: number, teamId: string) => setPools((ps) => ps.map((p, k) => {
    if (k !== i) return p;
    return { ...p, teamIds: p.teamIds.includes(teamId) ? p.teamIds.filter((t) => t !== teamId) : [...p.teamIds, teamId] };
  }));

  // Un grupo no puede estar en dos pools incluidos: el segundo lo MOVERÍA.
  const repetidos = useMemo(() => {
    const vistos = new Map<string, number>();
    for (const p of pools.filter((x) => x.incluir)) for (const t of p.teamIds) vistos.set(t, (vistos.get(t) ?? 0) + 1);
    return new Set([...vistos].filter(([, n]) => n > 1).map(([t]) => t));
  }, [pools]);
  const nombreGrupo = (id: string) => plan?.teams.find((t) => t.id === id)?.name ?? 'Grupo';
  const puedeAplicar = pools.some((p) => p.incluir) && repetidos.size === 0 && temporada.trim().length > 0 && !aplicar.isPending
    && pools.filter((p) => p.incluir).every((p) => p.name.trim().length > 0);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 pt-6">
          <input
            ref={inputRef} type="file" accept=".xlsx" className="sr-only" id="dorsales-excel"
            onChange={(e) => void alElegirArchivo(e.target.files?.[0])}
          />
          <Button className="min-h-touch" disabled={leyendo} onClick={() => inputRef.current?.click()}>
            {leyendo ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />}
            Elegir el Excel de números escogidos
          </Button>
          <p className="text-sm text-muted-foreground">
            Se lee en tu navegador. Solo trae números: nadie queda con su dorsal hasta que se asigne.
          </p>
        </CardContent>
      </Card>

      {lectura && plan && (
        <>
          {lectura.actualizado && (
            <p className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              El archivo dice «{lectura.actualizado}». Si ya pasó tiempo, revisa que los números sigan vigentes antes de aplicar.
            </p>
          )}
          {lectura.avisos.length > 0 && (
            <details className="rounded-lg border p-3 text-sm">
              <summary className="cursor-pointer font-medium">{lectura.avisos.length} aviso(s) del archivo</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">{lectura.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>
            </details>
          )}

          <div className="flex items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="temporada">Temporada</Label>
              <Input id="temporada" className="w-28" maxLength={20} value={temporada} onChange={(e) => setTemporada(e.target.value)} />
            </div>
            <p className="pb-2 text-sm text-muted-foreground">Las categorías con la misma lista de números se juntaron en un solo pool. Revisa los grupos de cada uno.</p>
          </div>

          {pools.map((p, i) => {
            const origen = plan.plan.pools[i];
            const dup = origen.categorias.flatMap((c) => plan.plan.categorias[c].duplicados);
            return (
              <Card key={i} className={p.incluir ? '' : 'opacity-60'}>
                <CardHeader className="space-y-2">
                  <div className="flex items-center gap-3">
                    <Checkbox id={`inc-${i}`} checked={p.incluir} onCheckedChange={(v) => cambiar(i, { incluir: v === true })} aria-label="Incluir este pool" />
                    <Input aria-label="Nombre del pool" value={p.name} maxLength={120} onChange={(e) => cambiar(i, { name: e.target.value })} />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {p.numbers.length} números: {p.numbers.join(', ')}
                    {dup.length > 0 && <span className="ml-2 text-amber-700 dark:text-amber-300">(repetidos en el Excel: {[...new Set(dup)].join(', ')})</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">Categorías del Excel: {origen.categorias.map((c) => plan.plan.categorias[c].name).join(' · ')}</p>
                </CardHeader>
                <CardContent>
                  <fieldset className="space-y-1">
                    <legend className="mb-1 text-sm font-semibold">Grupos que comparten esta numeración</legend>
                    <div className="grid gap-1 sm:grid-cols-2">
                      {plan.teams.map((t) => (
                        <label key={t.id} className="flex min-h-touch items-center gap-2 rounded-md px-2 text-sm hover:bg-muted">
                          <Checkbox checked={p.teamIds.includes(t.id)} onCheckedChange={() => alternarGrupo(i, t.id)} />
                          <span className={repetidos.has(t.id) && p.incluir ? 'font-semibold text-destructive' : ''}>{t.name}</span>
                          {origen.categorias.some((c) => plan.plan.categorias[c].sugeridos.some((s) => s.teamId === t.id)) && <Badge variant="outline">sugerido</Badge>}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </CardContent>
              </Card>
            );
          })}

          {repetidos.size > 0 && (
            <p role="alert" className="text-sm text-destructive">
              {[...repetidos].map(nombreGrupo).join(', ')} está en más de un pool. Un grupo solo puede tener una numeración.
            </p>
          )}

          <div className="flex justify-end">
            <Button className="min-h-touch" disabled={!puedeAplicar} onClick={() => aplicar.mutate()}>
              {aplicar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Crear pools y reservar los números
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------- página

export default function SchoolDorsalesPage() {
  const { schoolId } = useSchoolContext();
  if (!schoolId) return null;
  return (
    <div className="container mx-auto space-y-6 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-3xl font-bold"><Shirt className="h-7 w-7 text-primary" aria-hidden="true" /> Dorsales</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Cada grupo (o conjunto de grupos) tiene su numeración: dos deportistas de la misma no pueden repetir número.
          Las familias y los entrenadores escogen desde su pantalla; aquí lo ves y lo ajustas.
        </p>
      </header>
      <Tabs defaultValue="numeracion">
        <TabsList>
          <TabsTrigger value="numeracion">Numeración</TabsTrigger>
          <TabsTrigger value="importar">Importar Excel</TabsTrigger>
        </TabsList>
        <TabsContent value="numeracion" className="mt-4"><PanelNumeracion schoolId={schoolId} /></TabsContent>
        <TabsContent value="importar" className="mt-4"><PanelImportar schoolId={schoolId} /></TabsContent>
      </Tabs>
    </div>
  );
}
