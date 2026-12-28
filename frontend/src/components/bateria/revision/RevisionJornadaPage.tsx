/**
 * Revisión y cierre de una jornada de la batería (spec §7.2). Ruta prevista:
 * `/pruebas/:jornadaId/resumen`.
 *
 * La hoja «Resumen» del Excel, celular primero: tarjetas por deportista en el
 * celular y tabla en pantalla ancha. Filtros, detalle con cierre/reapertura,
 * «Cerrar todos los completos» (uno por uno, con progreso), aspirantes de la
 * convocatoria y «Exportar a Excel» con las mismas columnas.
 *
 * Cierran todos los entrenadores (sus grupos), el metodólogo y el admin (R6);
 * reabrir y decidir aspirantes es del metodólogo o del admin. La base valida
 * todo adentro; aquí solo se ocultan los botones que no le tocan a cada uno.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCheck, FileSpreadsheet, Loader2, Search } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import * as api from '@/lib/bateria/api';
import { pct } from '@/lib/bateria/calculo';
import type { Aspirante, Nivel } from '@/lib/bateria/types';
import { EmptyNote, InlineError, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import { NivelBadge } from '../informe/NivelBadge';
import { AnalizarJornadaConIA } from '../ia/AnalizarConIA';
import { SEMAFORO } from '../informe/informeModel';
import { AspirantesPanel } from './AspirantesPanel';
import { InformeJornada } from './InformeJornada';
import { DetalleResultado } from './DetalleResultado';
import {
  ETIQUETA_ESTADO, FILTROS_VACIOS, armarFilas, cerrables, columnasResumen, conteo, filasAspirantes, filtrarFilas,
  hojaExcel, opcionesDeFiltro, textoCelda, type FilaResumen, type FiltrosResumen,
} from './revisionModel';
import { GRUPO_CONVOCATORIA, GRUPO_MIOS, grupoInicial } from '../cancha/canchaModel';
import { useRevisionData } from './useRevisionData';

const TODOS = '__todos__';

function CeldaSemaforo({ texto, nivel, className }: { texto: string; nivel: Nivel | null | undefined; className?: string }) {
  const color = nivel === 'alto' || nivel === 'medio' || nivel === 'bajo' ? SEMAFORO[nivel] : '';
  return (
    <span className={cn('inline-block min-w-[3.5rem] rounded-md px-1.5 py-0.5 text-right tabular-nums', color, className)}>
      {texto}
    </span>
  );
}

function EstadoChip({ estado }: { estado: FilaResumen['estado'] }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium',
        estado === 'cerrado' ? 'border-foreground/30 text-foreground' : 'border-dashed text-muted-foreground',
      )}
    >
      {ETIQUETA_ESTADO[estado]}
    </span>
  );
}

type Lote = { hechos: number; total: number; fallos: { nombre: string; motivo: string }[]; terminado: boolean };

export default function RevisionJornadaPage() {
  const { jornadaId } = useParams<{ jornadaId: string }>();
  const navigate = useNavigate();
  const { teams } = useSchoolContext();
  const d = useRevisionData(jornadaId);

  const [filtros, setFiltros] = useState<FiltrosResumen>(FILTROS_VACIOS);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const [lote, setLote] = useState<Lote | null>(null);
  const [exportando, setExportando] = useState(false);

  const equipos = useMemo(() => Object.fromEntries((teams ?? []).map((t) => [t.id, t.name])), [teams]);
  const pruebas = useMemo(() => d.pruebas.data ?? [], [d.pruebas.data]);
  const filas = useMemo(() => armarFilas({
    resultados: d.resultados.data ?? [],
    mediciones: d.mediciones.data ?? [],
    pruebas,
    evaluados: d.evaluados.data ?? [],
    aspirantes: d.aspirantes.data ?? [],
    posiciones: d.posiciones.data ?? [],
    equipos,
  }), [d.resultados.data, d.mediciones.data, pruebas, d.evaluados.data, d.aspirantes.data, d.posiciones.data, equipos]);
  // Filtro inicial (una vez, cuando ya cargó todo): convocatoria → sus aspirantes;
  // entrenador → sus grupos; metodólogo y administración → «Todos».
  const misGrupos = useMemo(() => d.misGrupos.data ?? [], [d.misGrupos.data]);
  const filtroInicialPuesto = useRef(false);
  useEffect(() => {
    if (filtroInicialPuesto.current || !d.jornada || d.evaluados.data === undefined || d.misGrupos.data === undefined) return;
    if (d.jornada.tipo === 'convocatoria' && d.aspirantes.data === undefined) return;
    filtroInicialPuesto.current = true;
    const inicial = grupoInicial(
      d.jornada.tipo, filas.map((f) => ({ team_id: f.teamId, subject_type: f.subjectType })), misGrupos);
    if (inicial) setFiltros((f) => ({ ...f, teamId: inicial }));
  }, [d.jornada, d.evaluados.data, d.aspirantes.data, d.misGrupos.data, filas, misGrupos]);
  const visibles = useMemo(() => filtrarFilas(filas, filtros, misGrupos), [filas, filtros, misGrupos]);
  const opciones = useMemo(() => opcionesDeFiltro(filas, misGrupos, filtros.teamId), [filas, misGrupos, filtros.teamId]);
  // Los filtros especiales no son un grupo: la IA recibe un grupo real o ninguno.
  const grupoReal = filtros.teamId && filtros.teamId !== GRUPO_CONVOCATORIA && filtros.teamId !== GRUPO_MIOS ? filtros.teamId : null;
  const cuenta = useMemo(() => conteo(filas), [filas]);
  const listosParaCerrar = useMemo(() => cerrables(visibles), [visibles]);
  const listaAspirantes = useMemo(() => filasAspirantes(d.aspirantes.data ?? [], filas), [d.aspirantes.data, filas]);
  const { tecnicas, saltos } = useMemo(() => columnasResumen(pruebas), [pruebas]);

  const filaAbierta = abierto ? filas.find((f) => f.key === abierto) ?? null : null;
  const j = d.jornada;
  const esConvocatoria = j?.tipo === 'convocatoria';

  if (d.cargando) {
    return <div className="mx-auto w-full max-w-6xl p-4"><SectionSkeleton rows={5} label="Cargando la jornada" /></div>;
  }
  if (d.error) {
    return (
      <div className="mx-auto w-full max-w-6xl p-4">
        <InlineError message={api.mensajeDeError(d.error).replace('No se pudo guardar', 'No se pudo cargar la jornada')} onRetry={() => { void d.recargar(); void d.jornadaQuery.refetch(); }} />
      </div>
    );
  }
  if (!j) {
    return (
      <div className="mx-auto w-full max-w-6xl p-4">
        <EmptyNote><p className="font-medium text-foreground">No encontramos esta jornada.</p><p className="mt-1">Puede que sea de otra escuela o que ya no exista.</p></EmptyNote>
      </div>
    );
  }

  const cerrarTodos = async () => {
    setConfirmar(false);
    const objetivo = [...listosParaCerrar];
    const estado: Lote = { hechos: 0, total: objetivo.length, fallos: [], terminado: false };
    setLote({ ...estado });
    for (const f of objetivo) {
      try {
        await api.cerrarResultado(f.resultado!.id, f.resultado!.version);
      } catch (e) {
        const texto = e instanceof Error ? e.message : String(e);
        estado.fallos.push({
          nombre: f.nombre,
          motivo: texto.includes('version_conflict') ? 'Alguien lo cambió mientras tanto: revísalo y ciérralo de nuevo.' : api.mensajeDeError(e),
        });
      }
      estado.hechos += 1;
      setLote({ ...estado, fallos: [...estado.fallos] });
    }
    estado.terminado = true;
    setLote({ ...estado, fallos: [...estado.fallos] });
    await d.recargar();
    const ok = estado.total - estado.fallos.length;
    if (estado.fallos.length) toast.warning(`${ok} cerrados, ${estado.fallos.length} con problema.`);
    else toast.success(`${ok} resultados cerrados.`);
  };

  const exportar = async () => {
    setExportando(true);
    try {
      const conDecision = esConvocatoria
        ? new Map<string, Aspirante>(listaAspirantes.filter((x) => x.fila).map((x) => [x.fila!.key, x.aspirante]))
        : undefined;
      const { columns, rows } = hojaExcel(visibles, pruebas, conDecision);
      const { downloadWorkbook } = await import('@/lib/export/xlsx');
      const nombre = j.nombre.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'jornada';
      await downloadWorkbook([{ name: 'Resumen', columns, rows }], `resumen-${nombre}.xlsx`);
    } catch {
      toast.error('No se pudo armar el Excel. Inténtalo de nuevo.');
    } finally {
      setExportando(false);
    }
  };

  // Al cambiar de grupo, la categoría se conserva solo si ese grupo la tiene.
  const cambiarGrupo = (v: string) => {
    const teamId = v === TODOS ? null : v;
    const categorias = opcionesDeFiltro(filas, misGrupos, teamId).categorias;
    setFiltros((f) => ({ ...f, teamId, categoria: f.categoria && categorias.includes(f.categoria) ? f.categoria : null }));
  };

  const filtrosUI = (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          className="min-h-touch pl-9" placeholder="Buscar deportista" aria-label="Buscar deportista"
          value={filtros.texto ?? ''} onChange={(e) => setFiltros((f) => ({ ...f, texto: e.target.value }))}
        />
      </div>
      <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap md:items-center">
        <Select value={filtros.teamId ?? TODOS} onValueChange={cambiarGrupo}>
          <SelectTrigger className="min-h-touch md:w-48" aria-label="Grupo"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos los grupos</SelectItem>
            {opciones.grupos.map((g) => <SelectItem key={g.id} value={g.id}>{g.nombre}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={filtros.categoria ?? TODOS} onValueChange={(v) => setFiltros((f) => ({ ...f, categoria: v === TODOS ? null : v }))}>
          <SelectTrigger className="min-h-touch md:w-44" aria-label="Categoría"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todas las categorías</SelectItem>
            {opciones.categorias.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <label className="flex min-h-touch items-center gap-2 text-sm">
          <Switch checked={filtros.soloFaltan} onCheckedChange={(v) => setFiltros((f) => ({ ...f, soloFaltan: v }))} />
          Faltan pruebas
        </label>
        <label className="flex min-h-touch items-center gap-2 text-sm">
          <Switch checked={filtros.soloSinCerrar} onCheckedChange={(v) => setFiltros((f) => ({ ...f, soloSinCerrar: v }))} />
          Sin cerrar
        </label>
      </div>
    </div>
  );

  const resumen = (
    <div className="space-y-4">
      {filtrosUI}

      {jornadaId && (
        <AnalizarJornadaConIA
          jornadaId={jornadaId}
          teamId={grupoReal}
          nombreGrupo={grupoReal ? equipos[grupoReal] ?? null : null}
          nombres={Object.fromEntries(filas.map((f) => [f.subjectId, f.nombre]))}
          nombresPruebas={Object.fromEntries(pruebas.map((p) => [p.clave, p.nombre]))}
        />
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          {visibles.length} de {cuenta.total} · {cuenta.cerrados} cerrados · {cuenta.borradores} en borrador
          {cuenta.sinEmpezar ? ` · ${cuenta.sinEmpezar} sin empezar` : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="min-h-touch gap-2" onClick={exportar} disabled={exportando || !visibles.length}>
            {exportando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />}
            Exportar a Excel
          </Button>
          <Button
            className="min-h-touch gap-2"
            disabled={!listosParaCerrar.length || (!!lote && !lote.terminado)}
            onClick={() => setConfirmar(true)}
          >
            <CheckCheck className="h-4 w-4" aria-hidden="true" />
            Cerrar todos los completos ({listosParaCerrar.length})
          </Button>
        </div>
      </div>

      {lote && (
        <div className="space-y-2 rounded-xl border p-3" role="status" aria-live="polite">
          <Progress value={lote.total ? (lote.hechos / lote.total) * 100 : 100} />
          <p className="text-sm">
            {lote.terminado
              ? `Listo: ${lote.total - lote.fallos.length} de ${lote.total} cerrados.`
              : `Cerrando ${lote.hechos} de ${lote.total}…`}
          </p>
          {lote.fallos.length > 0 && (
            <ul className="space-y-0.5 text-sm text-destructive">
              {lote.fallos.map((f) => <li key={f.nombre}>{f.nombre}: {f.motivo}</li>)}
            </ul>
          )}
          {lote.terminado && <Button variant="ghost" size="sm" onClick={() => setLote(null)}>Ocultar</Button>}
        </div>
      )}

      {!filas.length ? (
        <EmptyNote>
          <p className="font-medium text-foreground">Todavía no hay nadie evaluado en esta jornada.</p>
          <p className="mt-1">Cuando se anoten pruebas en la cancha, aparecen aquí.</p>
        </EmptyNote>
      ) : !visibles.length ? (
        <EmptyNote>
          <p>Nadie cumple esos filtros.</p>
          <Button variant="link" onClick={() => setFiltros(FILTROS_VACIOS)}>Quitar filtros</Button>
        </EmptyNote>
      ) : (
        <>
          {/* Celular: tarjetas */}
          <ul className="space-y-2 md:hidden">
            {visibles.map((f) => (
              <li key={f.key}>
                <button
                  type="button" onClick={() => setAbierto(f.key)}
                  className="w-full space-y-2 rounded-2xl border bg-card p-3 text-left transition-colors hover:bg-muted/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{f.nombre}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[f.categoria, f.posicion, f.teamName].filter(Boolean).join(' · ') || 'Sin datos'}
                      </p>
                    </div>
                    <EstadoChip estado={f.estado} />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <span className="flex items-center gap-1">Técnico <strong className="tabular-nums">{pct(f.pctTecnico)}</strong> <NivelBadge nivel={f.califTecnico} /></span>
                    <span className="flex items-center gap-1">Físico <strong className="tabular-nums">{pct(f.pctFisico)}</strong> <NivelBadge nivel={f.califFisico} /></span>
                  </div>
                  {tecnicas.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {tecnicas.filter((p) => !f.celdas[p.clave]?.noAplica).map((p) => (
                        <span key={p.clave} className="flex items-center gap-1">
                          <span className="text-muted-foreground">{p.nombre.split(' ')[0]}</span>
                          <CeldaSemaforo texto={textoCelda(f.celdas[p.clave])} nivel={f.celdas[p.clave]?.nivel} className="min-w-0" />
                        </span>
                      ))}
                    </div>
                  )}
                  {saltos.some((p) => f.celdas[p.clave]?.valor != null) && (
                    <p className="text-xs text-muted-foreground">
                      {saltos.map((p) => `${p.nombre}: ${f.celdas[p.clave]?.valor != null ? `${Math.round(f.celdas[p.clave].valor! * 10) / 10} cm` : '—'}`).join(' · ')}
                    </p>
                  )}
                  {f.faltan.length > 0 && (
                    <p className="text-xs text-muted-foreground">Faltan: {f.faltan.join(', ')}</p>
                  )}
                </button>
              </li>
            ))}
          </ul>

          {/* Pantalla ancha: tabla del Resumen */}
          <div className="hidden overflow-x-auto rounded-2xl border md:block">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="sticky left-0 bg-muted/50 px-3 py-2 text-left font-medium">Deportista</th>
                  <th className="px-2 py-2 text-left font-medium">Posición</th>
                  <th className="px-2 py-2 text-left font-medium">Categoría</th>
                  {tecnicas.map((p) => <th key={p.clave} className="px-2 py-2 text-right font-medium">{p.nombre}</th>)}
                  <th className="px-2 py-2 text-right font-medium">Técnico</th>
                  <th className="px-2 py-2 text-right font-medium">Físico</th>
                  {saltos.map((p) => <th key={p.clave} className="px-2 py-2 text-right font-medium">{p.nombre} (cm)</th>)}
                  <th className="px-2 py-2 text-left font-medium">Estado</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((f) => (
                  <tr key={f.key} className="cursor-pointer border-t hover:bg-muted/30" onClick={() => setAbierto(f.key)}>
                    <td className="sticky left-0 bg-background px-3 py-2">
                      <button type="button" className="text-left font-medium hover:underline" onClick={(e) => { e.stopPropagation(); setAbierto(f.key); }}>
                        {f.nombre}
                      </button>
                      {f.faltan.length > 0 && <p className="text-xs text-muted-foreground">Faltan {f.faltan.length}</p>}
                    </td>
                    <td className="px-2 py-2">{f.posicion ?? '—'}</td>
                    <td className="px-2 py-2">{f.categoria ?? '—'}</td>
                    {tecnicas.map((p) => (
                      <td key={p.clave} className="px-2 py-2 text-right">
                        <CeldaSemaforo texto={textoCelda(f.celdas[p.clave])} nivel={f.celdas[p.clave]?.nivel} />
                      </td>
                    ))}
                    <td className="px-2 py-2 text-right">
                      <CeldaSemaforo texto={pct(f.pctTecnico)} nivel={f.califTecnico} className="font-semibold" />
                    </td>
                    <td className="px-2 py-2 text-right">
                      <CeldaSemaforo texto={pct(f.pctFisico)} nivel={f.califFisico} className="font-semibold" />
                    </td>
                    {saltos.map((p) => {
                      const v = f.celdas[p.clave]?.valor;
                      return <td key={p.clave} className="px-2 py-2 text-right tabular-nums">{v == null ? '—' : Math.round(v * 10) / 10}</td>;
                    })}
                    <td className="px-2 py-2"><EstadoChip estado={f.estado} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4 pb-nav-safe">
      <header className="space-y-1">
        <Button variant="ghost" size="sm" className="-ml-2 gap-1" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver
        </Button>
        <h1 className="text-2xl font-bold">{j.nombre}</h1>
        <p className="text-sm text-muted-foreground">
          Resumen · {j.tipo === 'convocatoria' ? 'Convocatoria' : j.tipo === 'trimestre' ? 'Trimestre' : 'Jornada libre'} · temporada {j.temporada}
          {j.estado === 'cerrada' ? ' · jornada cerrada' : ''}
        </p>
      </header>

      {esConvocatoria ? (
        <Tabs defaultValue="resumen">
          <TabsList>
            <TabsTrigger value="resumen">Resumen</TabsTrigger>
            <TabsTrigger value="aspirantes">Aspirantes ({listaAspirantes.length})</TabsTrigger>
            {(d.rol === 'admin' || d.rol === 'metodologo') && <TabsTrigger value="informe">Informe</TabsTrigger>}
          </TabsList>
          {(d.rol === 'admin' || d.rol === 'metodologo') && (
            <TabsContent value="informe" className="mt-4"><InformeJornada jornadaId={j.id} /></TabsContent>
          )}
          <TabsContent value="resumen" className="mt-4">{resumen}</TabsContent>
          <TabsContent value="aspirantes" className="mt-4">
            {d.aspirantes.isError ? (
              <InlineError message="No pudimos cargar los aspirantes." onRetry={() => { void d.aspirantes.refetch(); }} />
            ) : (
              <AspirantesPanel
                lista={listaAspirantes}
                rol={d.rol}
                categorias={d.categorias.data ?? []}
                equipos={(teams ?? []).map((t) => ({ id: t.id, name: t.name }))}
                onCambio={d.recargar}
                onVer={setAbierto}
                jornada={j}
                posiciones={d.posiciones.data ?? []}
              />
            )}
          </TabsContent>
        </Tabs>
      ) : resumen}

      <Sheet open={!!filaAbierta} onOpenChange={(o) => { if (!o) setAbierto(null); }}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          {filaAbierta && d.schoolId && (
            <>
              <SheetHeader className="mb-4 text-left">
                <SheetTitle>{filaAbierta.nombre}</SheetTitle>
                <SheetDescription>{j.nombre}</SheetDescription>
              </SheetHeader>
              <DetalleResultado
                fila={filaAbierta}
                pruebas={pruebas}
                mediciones={d.mediciones.data ?? []}
                rol={d.rol}
                schoolId={d.schoolId}
                onCambio={d.recargar}
              />
            </>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Cerrar {listosParaCerrar.length} resultados?</AlertDialogTitle>
            <AlertDialogDescription>
              Se cierran los que ves en la lista y tienen al menos una prueba anotada. Cerrar los congela y los deja visibles para
              la familia. Los que tengan pruebas pendientes se cierran igual: revisa el filtro «Faltan pruebas» si no quieres eso.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => { void cerrarTodos(); }}>Cerrar todos</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
