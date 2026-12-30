/**
 * Editor del entrenador (U4): califica a todo un equipo en un periodo.
 *
 * Una pantalla: equipo → periodo → lista de deportistas con su estado. Al abrir uno salen sus
 * atributos con un slider 0–100 (con la banda en palabras y, si el club la escribió, la guía de
 * lo que significa esa nota), tres textos cortos y «Firmar». Guarda solo (900 ms después del
 * último cambio, un guardado a la vez por deportista) y la media se ve en vivo.
 *
 * Firmar congela la evaluación y la hace visible para la familia. «Firmar todos los completos»
 * firma de una vez a quienes ya tienen todas sus notas.
 *
 * Lectura: tablero del BFF. Escritura: RPC con la sesión del usuario (lib/ficha/editorApi.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, ChevronDown, Copy, Loader2, PenLine, X } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Slider } from '@/components/ui/slider';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { EmptyNote, InlineError, Pill, SectionSkeleton, type Tone } from '@/components/parent/v2/hijos/parts';
import { BANDA_TONO, fechaCorta, rangoCorto } from '@/lib/ficha/modelo';
import {
  bandaDe, borradorInicial, copiarDelAnterior, cuantosPuntuados, crearSerializador, esConflictoDeVersion, estadoFila,
  estadoVentana, guiaDeNota, mediaEnVivo, mensajeErrorFicha, payloadGuardar,
  type Borrador, type DeportistaTablero, type EstadoFila, type TableroPeriodo,
} from '@/lib/ficha/editor';
import { PerfilScoutingEditor } from '@/components/scouting/PerfilScoutingEditor';
import { firmarEvaluacion, guardarEvaluacion, guardarPosicion, obtenerTablero } from '@/lib/ficha/editorApi';

const AUTOGUARDADO_MS = 900;
const clave = (d: Pick<DeportistaTablero, 'subject_type' | 'subject_id'>) => `${d.subject_type}:${d.subject_id}`;
const iniciales = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';

const ESTADO_TEXTO: Record<EstadoFila, { texto: string; tono: Tone }> = {
  sin_posicion: { texto: 'Falta la posición', tono: 'bad' },
  sin_empezar: { texto: 'Sin empezar', tono: 'neutral' },
  borrador: { texto: 'En borrador', tono: 'info' },
  completo: { texto: 'Lista para firmar', tono: 'good' },
  firmada: { texto: 'Firmada', tono: 'good' },
};

type Guardado = 'pendiente' | 'guardando' | 'guardado' | 'error';

interface Props {
  schoolId: string;
  periodoId: string;
}

export function EditorPeriodo({ schoolId, periodoId }: Props) {
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState<string | null>(null);
  const tablero = useQuery({
    queryKey: ['ficha-tablero', schoolId, periodoId],
    queryFn: () => obtenerTablero(periodoId, schoolId),
    staleTime: 0,
    refetchOnWindowFocus: false, // no pisar lo que el entrenador está escribiendo
  });

  if (tablero.isLoading) return <SectionSkeleton rows={4} label="Cargando el equipo" />;
  if (tablero.isError || !tablero.data) {
    return <InlineError message="No se pudo cargar el equipo. Revisa tu conexión." onRetry={() => void tablero.refetch()} />;
  }
  return (
    <EditorCargado
      key={`${periodoId}:${tablero.dataUpdatedAt}`}
      schoolId={schoolId}
      data={tablero.data}
      abierto={abierto}
      setAbierto={setAbierto}
      recargar={async () => { await qc.invalidateQueries({ queryKey: ['ficha-tablero', schoolId, periodoId] }); }}
    />
  );
}

interface CargadoProps {
  schoolId: string;
  data: TableroPeriodo;
  abierto: string | null;
  setAbierto: (k: string | null) => void;
  recargar: () => Promise<void>;
}

function EditorCargado({ schoolId, data, abierto, setAbierto, recargar }: CargadoProps) {
  const cerrado = data.periodo.estado === 'cerrado';
  const hoy = new Date().toISOString().slice(0, 10);
  const ventana = estadoVentana(data.periodo, hoy);

  const [borradores, setBorradores] = useState<Record<string, Borrador>>(
    () => Object.fromEntries(data.deportistas.map((d) => [clave(d), borradorInicial(d)])),
  );
  const [guardado, setGuardado] = useState<Record<string, Guardado>>({});
  const [firmando, setFirmando] = useState<Set<string>>(new Set());
  const [confirmar, setConfirmar] = useState<{ tipo: 'uno'; key: string } | { tipo: 'todos' } | null>(null);

  const borradoresRef = useRef(borradores);
  borradoresRef.current = borradores;
  const guardadoRef = useRef(guardado);
  guardadoRef.current = guardado;
  const versiones = useRef<Record<string, { id: string; version: number } | null>>(
    Object.fromEntries(data.deportistas.map((d) => [clave(d), d.evaluacion ? { id: d.evaluacion.id, version: d.evaluacion.version } : null])),
  );
  const porClave = useMemo(() => new Map(data.deportistas.map((d) => [clave(d), d])), [data]);
  const porClaveRef = useRef(porClave);
  porClaveRef.current = porClave;
  const temporizadores = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  /** Antes de recargar (que reconstruye la pantalla) se guarda lo que esté pendiente. */
  const vaciarTodo = async () => {
    const pendientes = Object.keys(temporizadores.current).filter((k) => guardadoRef.current[k] === 'pendiente');
    pendientes.forEach((k) => { clearTimeout(temporizadores.current[k]); cola.pedir(k); });
    await Promise.all(pendientes.map((k) => cola.vaciar(k)));
  };
  const recargarSeguro = async () => { await vaciarTodo(); await recargar(); };

  const marcar = useCallback((k: string, g: Guardado) => setGuardado((s) => ({ ...s, [k]: g })), []);

  const cola = useRef(
    crearSerializador<{ id: string; version: number }>(
      async (k) => {
        const d = porClaveRef.current.get(k) as DeportistaTablero;
        setGuardado((s) => ({ ...s, [k]: 'guardando' }));
        return guardarEvaluacion(
          payloadGuardar({ schoolId, teamId: data.equipo.id, periodoId: data.periodo.id }, d, borradoresRef.current[k], versiones.current[k]),
        );
      },
      (k, r) => { versiones.current[k] = { id: r.id, version: r.version }; marcar(k, 'guardado'); },
      (k, e) => {
        marcar(k, 'error');
        toast.error(mensajeErrorFicha(e));
        if (esConflictoDeVersion(e)) void recargar(); // sin vaciar: lo pendiente chocaría igual
      },
    ),
  ).current;

  // Al desmontar no queda nada programado.
  useEffect(() => () => { Object.values(temporizadores.current).forEach(clearTimeout); }, []);

  const cambiar = (k: string, siguiente: Borrador) => {
    setBorradores((s) => ({ ...s, [k]: siguiente }));
    borradoresRef.current = { ...borradoresRef.current, [k]: siguiente };
    marcar(k, 'pendiente');
    clearTimeout(temporizadores.current[k]);
    temporizadores.current[k] = setTimeout(() => cola.pedir(k), AUTOGUARDADO_MS);
  };

  /** Guarda lo pendiente de ese deportista y firma. Devuelve true si quedó firmada. */
  const firmarUno = async (k: string): Promise<boolean> => {
    const d = porClave.get(k) as DeportistaTablero;
    clearTimeout(temporizadores.current[k]);
    setFirmando((s) => new Set(s).add(k));
    try {
      cola.pedir(k);
      await cola.vaciar(k);
      if (guardadoRef.current[k] === 'error') return false;
      const v = versiones.current[k];
      if (!v) { toast.error(`Pon al menos una nota a ${d.nombre} antes de firmar.`); return false; }
      await firmarEvaluacion(v.id, v.version);
      return true;
    } catch (e) {
      toast.error(`${d.nombre}: ${mensajeErrorFicha(e)}`);
      return false;
    } finally {
      setFirmando((s) => { const n = new Set(s); n.delete(k); return n; });
    }
  };

  const firmarUnoYRecargar = async (k: string) => {
    const nombre = (porClave.get(k) as DeportistaTablero).nombre;
    if (await firmarUno(k)) {
      toast.success(`Firmaste la evaluación de ${nombre}.`);
      setAbierto(null);
      await recargarSeguro();
    }
  };

  const completos = data.deportistas.filter((d) => estadoFila(d, borradores[clave(d)]) === 'completo');

  const firmarTodos = async () => {
    let ok = 0;
    const fallaron: string[] = [];
    for (const d of completos) {
      if (await firmarUno(clave(d))) ok++; else fallaron.push(d.nombre);
    }
    if (ok) toast.success(ok === 1 ? 'Firmaste 1 evaluación.' : `Firmaste ${ok} evaluaciones.`);
    if (fallaron.length) toast.error(`No se pudieron firmar: ${fallaron.join(', ')}.`);
    await recargarSeguro();
  };

  const firmadas = data.deportistas.filter((d) => d.evaluacion?.status === 'firmada').length;
  const total = data.deportistas.length;

  if (total === 0) {
    return <EmptyNote>Este equipo no tiene deportistas activos. Cuando se inscriban, aparecerán aquí para calificarlos.</EmptyNote>;
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-semibold">{data.periodo.nombre} <span className="font-normal text-muted-foreground">· {rangoCorto(data.periodo.inicio, data.periodo.fin)}</span></p>
          <p className="text-sm text-muted-foreground">{firmadas} de {total} firmadas</p>
        </div>
        <Progress value={total ? (firmadas / total) * 100 : 0} aria-label={`${firmadas} de ${total} evaluaciones firmadas`} />
        <p className="text-xs text-muted-foreground">
          {cerrado ? 'Este periodo está cerrado: solo se puede ver.'
            : ventana === 'antes' ? `Calificar abre el ${fechaCorta(data.periodo.ventana_abre)}. Puedes adelantarte.`
            : ventana === 'vencida' ? 'Ya pasó la fecha para calificar este periodo. Puedes terminar lo pendiente.'
            : `Calificar va hasta el ${fechaCorta(data.periodo.ventana_cierra)}.`}
        </p>
        {!cerrado && completos.length > 0 ? (
          <Button size="sm" onClick={() => setConfirmar({ tipo: 'todos' })} disabled={firmando.size > 0}>
            <PenLine className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Firmar a los {completos.length} que ya están completos
          </Button>
        ) : null}
      </div>

      <ul className="space-y-2">
        {data.deportistas.map((d) => {
          const k = clave(d);
          return (
            <FilaDeportista
              key={k}
              d={d}
              b={borradores[k]}
              abierto={abierto === k}
              soloLectura={cerrado}
              guardado={guardado[k]}
              firmando={firmando.has(k)}
              posiciones={data.posiciones.filter((p) => p.sport_key === d.sport_key)}
              onAbrir={() => setAbierto(abierto === k ? null : k)}
              onCambiar={(b) => cambiar(k, b)}
              onFirmar={() => setConfirmar({ tipo: 'uno', key: k })}
              onElegirPosicion={async (pos) => {
                try {
                  await guardarPosicion(schoolId, d.subject_type, d.subject_id, d.sport_key, pos);
                  await recargarSeguro();
                } catch (e) {
                  toast.error(mensajeErrorFicha(e));
                }
              }}
            />
          );
        })}
      </ul>

      <AlertDialog open={confirmar !== null} onOpenChange={(o) => { if (!o) setConfirmar(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmar?.tipo === 'todos' ? `¿Firmar ${completos.length} evaluaciones?` : '¿Firmar esta evaluación?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Al firmar, la evaluación queda congelada y la familia puede verla. Para cambiarla después, la administración
              tiene que anularla y hacer otra.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Todavía no</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const c = confirmar;
                setConfirmar(null);
                if (c?.tipo === 'todos') void firmarTodos();
                else if (c) void firmarUnoYRecargar(c.key);
              }}
            >
              Firmar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ---------------------------------------------------------------------------

interface FilaProps {
  d: DeportistaTablero;
  b: Borrador;
  abierto: boolean;
  soloLectura: boolean;
  guardado: Guardado | undefined;
  firmando: boolean;
  posiciones: TableroPeriodo['posiciones'];
  onAbrir: () => void;
  onCambiar: (b: Borrador) => void;
  onFirmar: () => void;
  onElegirPosicion: (pos: string) => Promise<void>;
}

function FilaDeportista({ d, b, abierto, soloLectura, guardado, firmando, posiciones, onAbrir, onCambiar, onFirmar, onElegirPosicion }: FilaProps) {
  const estado = estadoFila(d, b);
  const firmada = d.evaluacion?.status === 'firmada';
  const editable = !soloLectura && !firmada;
  const vivo = mediaEnVivo(d.atributos, b.puntajes);
  const media = firmada ? d.evaluacion?.media ?? null : vivo.media;
  const { texto, tono } = ESTADO_TEXTO[estado];
  const sigla = posiciones.find((p) => p.position_key === d.position_key)?.sigla;
  const copia = d.anterior ? copiarDelAnterior(d, b) : null;

  return (
    <li className="overflow-hidden rounded-2xl border bg-card">
      <button
        type="button"
        onClick={onAbrir}
        aria-expanded={abierto}
        className="flex w-full items-center gap-3 p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Avatar className="h-10 w-10">
          {d.avatar_url ? <AvatarImage src={d.avatar_url} alt="" /> : null}
          <AvatarFallback>{iniciales(d.nombre)}</AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{d.nombre}</span>
          <span className="block text-xs text-muted-foreground">
            {sigla ? `${sigla} · ` : ''}{d.atributos.length ? `${cuantosPuntuados(d, b)} de ${d.atributos.length} notas` : 'Sin plantilla'}
            {media !== null ? ` · media ${media}` : ''}
          </span>
        </span>
        <Pill tone={tono}>{texto}</Pill>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', abierto && 'rotate-180')} aria-hidden="true" />
      </button>

      {abierto ? (
        <div className="space-y-5 border-t p-4">
          {d.posicion_pendiente ? (
            <div className="space-y-2">
              <p className="text-sm">¿En qué posición juega {d.nombre.split(' ')[0]}? La necesitamos para saber qué calificar.</p>
              <Select onValueChange={(v) => void onElegirPosicion(v)}>
                <SelectTrigger aria-label="Posición"><SelectValue placeholder="Elige la posición" /></SelectTrigger>
                <SelectContent>
                  {posiciones.map((p) => <SelectItem key={p.position_key} value={p.position_key}>{p.nombre}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <>
              <ul className="space-y-5">
                {d.atributos.map((a) => {
                  const v = b.puntajes[a.attr_key];
                  const banda = typeof v === 'number' ? bandaDe(v) : null;
                  const guia = guiaDeNota(a, typeof v === 'number' ? v : null);
                  return (
                    <li key={a.attr_key} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">{a.nombre}</span>
                        <span className="flex items-center gap-2">
                          {banda ? <Pill tone={BANDA_TONO[banda]}>{banda}</Pill> : <span className="text-xs text-muted-foreground">Sin nota</span>}
                          <span className="w-8 text-right text-sm font-semibold tabular-nums">{typeof v === 'number' ? v : '—'}</span>
                        </span>
                      </div>
                      {a.descripcion ? <p className="text-xs text-muted-foreground">{a.descripcion}</p> : null}
                      <Slider
                        value={[typeof v === 'number' ? v : 50]}
                        min={0} max={100} step={5}
                        disabled={!editable}
                        className={cn(typeof v !== 'number' && 'opacity-50')}
                        aria-label={`Nota de ${a.nombre}`}
                        onValueChange={([n]) => onCambiar({ ...b, puntajes: { ...b.puntajes, [a.attr_key]: n } })}
                      />
                      {guia ? <p className="text-xs text-muted-foreground">{guia}</p> : null}
                      {editable && typeof v === 'number' ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:underline"
                          onClick={() => onCambiar({ ...b, puntajes: { ...b.puntajes, [a.attr_key]: null } })}
                        >
                          <X className="h-3 w-3" aria-hidden="true" /> Quitar la nota
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              <div className="rounded-xl bg-muted/60 p-3 text-sm" aria-live="polite">
                {media !== null
                  ? <>Media del periodo: <strong>{media}</strong> · {bandaDe(media)}</>
                  : <>La media aparece con al menos 4 notas y buena parte del peso cubierto ({vivo.puntuados} de {vivo.total}).</>}
              </div>

              {editable && copia && copia.copiados > 0 && d.anterior ? (
                <Button type="button" variant="outline" size="sm" onClick={() => onCambiar(copia.borrador)}>
                  <Copy className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  Copiar las notas de {d.anterior.nombre} ({copia.copiados})
                </Button>
              ) : null}

              <div className="space-y-3">
                <CampoTexto etiqueta="Lo que hace bien" valor={b.fortalezas} editable={editable} onChange={(t) => onCambiar({ ...b, fortalezas: t })} />
                <CampoTexto etiqueta="Qué mejorar" valor={b.a_mejorar} editable={editable} onChange={(t) => onCambiar({ ...b, a_mejorar: t })} />
                <CampoTexto etiqueta="Objetivos para el próximo periodo" valor={b.objetivos} editable={editable} onChange={(t) => onCambiar({ ...b, objetivos: t })} />
              </div>

              {d.subject_type !== 'unregistered' && <PerfilScoutingEditor subjectType={d.subject_type} subjectId={d.subject_id} />}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <EstadoGuardado g={guardado} firmada={firmada} />
                {editable ? (
                  <Button onClick={onFirmar} disabled={firmando || cuantosPuntuados(d, b) === 0}>
                    {firmando ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : <PenLine className="mr-1.5 h-4 w-4" aria-hidden="true" />}
                    Firmar evaluación
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}

function CampoTexto({ etiqueta, valor, editable, onChange }: { etiqueta: string; valor: string; editable: boolean; onChange: (t: string) => void }) {
  const id = `campo-${etiqueta.replace(/\W+/g, '-')}`;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">{etiqueta}</label>
      <Textarea
        id={id}
        value={valor}
        maxLength={600}
        rows={2}
        disabled={!editable}
        onChange={(e) => onChange(e.target.value)}
      />
      {editable ? <p className="text-right text-xs text-muted-foreground">{valor.length}/600</p> : null}
    </div>
  );
}

function EstadoGuardado({ g, firmada }: { g: Guardado | undefined; firmada: boolean }) {
  if (firmada) return <span className="inline-flex items-center gap-1 text-sm text-muted-foreground"><Check className="h-4 w-4" aria-hidden="true" /> Firmada</span>;
  if (g === 'guardando' || g === 'pendiente') return <span className="inline-flex items-center gap-1 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> Guardando…</span>;
  if (g === 'guardado') return <span className="inline-flex items-center gap-1 text-sm text-muted-foreground"><Check className="h-4 w-4" aria-hidden="true" /> Guardado</span>;
  if (g === 'error') return <span role="alert" className="text-sm text-destructive">No se guardó. Se reintenta al tocar algo.</span>;
  return <span className="text-sm text-muted-foreground">Se guarda solo.</span>;
}
