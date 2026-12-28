/**
 * Batería de pruebas — pantalla de CANCHA (spec docs/specs/bateria-de-pruebas.md §7.1).
 *
 * Rutas previstas (las conecta el hilo principal):
 *   /pruebas                         → elegir la jornada abierta
 *   /pruebas/:jornadaId              → elegir la PRUEBA (no al deportista)
 *   /pruebas/:jornadaId/:pruebaClave → lista del grupo para anotar esa prueba
 *
 * Celular primero, una mano: contadores grandes, resultado al instante con
 * calculo.ts, guardado solo (~800 ms) y cola sin señal (colaBateria → bateria_guardar_lote).
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ChevronDown, ChevronLeft, ChevronRight, ClipboardList, CloudOff, FileSpreadsheet, HelpCircle, History, LayoutList, List, Search,
  UserPlus,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { EmptyNote, InlineError, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import { useEnLinea, useWakeLock } from '@/components/coach/v2/useCoachV2Senal';
import { mensajeDeError } from '@/lib/bateria/api';
import type { Evaluado, GrupoPrueba, Jornada, Prueba, Sexo } from '@/lib/bateria/types';
import {
  agruparPruebas, claveDe, datosDe, evaluadosPropios, filtrarEvaluados, grupoInicial, gruposDe, hoyBogota, progresoPrueba,
  posicionAutomatica, puedeAnotar, quienLaHace,
  textoProgreso, textoSinEnviar, type CapturaFila, type DatosPersona,
} from './canchaModel';
import {
  avanceGrupo, claveModoVista, claveSoloFaltan, claveUltimaPrueba, faltaEnPrueba, filtrarFaltantes, grupoAbiertoInicial,
  guardarPref, leerPref, modoVistaInicial, pruebaLista, siguientePendiente, textoAvanceGrupo, type ModoVista,
} from './canchaVista';
import { FilaEvaluado } from './FilaEvaluado';
import { HojaInstructivo } from './HojaInstructivo';
import { FormAspirante } from './FormAspirante';
import { TraerInscritos } from '../aspirantes/TraerInscritos';
import { SubirListaAspirantes } from '../aspirantes/SubirListaAspirantes';
import { useCaptura, useInicioCancha, useJornadaCancha, type DatosJornada, type EstadoFila } from './useCancha';
import { useColaBateria } from './useColaBateria';

export interface BateriaCanchaPageProps {
  /** Ruta base de la pantalla (por defecto «/pruebas»). */
  base?: string;
  /** A dónde vuelve la flecha desde la lista de jornadas. */
  volverHref?: string;
}

const TIPO_JORNADA: Record<Jornada['tipo'], string> = {
  convocatoria: 'Convocatoria',
  trimestre: 'Trimestre',
  libre: 'Jornada',
};

function fechaCorta(iso: string | null): string {
  if (!iso) return '';
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!a) return '';
  return new Date(a, m - 1, d).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });
}

function Encabezado({ titulo, sub, volver }: { titulo: string; sub?: string | null; volver: string }) {
  return (
    <header className="mb-4 flex items-center gap-2">
      <Link to={volver} aria-label="Volver" className="flex h-touch w-touch items-center justify-center rounded-full hover:bg-muted">
        <ChevronLeft className="h-6 w-6" aria-hidden="true" />
      </Link>
      <div className="min-w-0">
        <h1 className="truncate text-xl font-bold leading-tight">{titulo}</h1>
        {sub && <p className="truncate text-sm text-muted-foreground">{sub}</p>}
      </div>
    </header>
  );
}

export default function BateriaCanchaPage({ base = '/pruebas', volverHref = '/dashboard' }: BateriaCanchaPageProps) {
  const { jornadaId, pruebaClave } = useParams<{ jornadaId?: string; pruebaClave?: string }>();
  const { schoolId } = useSchoolContext();
  return (
    <main className="mx-auto w-full max-w-page-narrow px-gutter pb-nav-safe pt-3">
      {jornadaId ? (
        <PantallaJornada schoolId={schoolId} jornadaId={jornadaId} pruebaClave={pruebaClave ?? null} base={base} />
      ) : (
        <ElegirJornada schoolId={schoolId} base={base} volverHref={volverHref} />
      )}
    </main>
  );
}

// ---------------------------------------------------------------- (a) jornada

function ElegirJornada({ schoolId, base, volverHref }: { schoolId: string | null; base: string; volverHref: string }) {
  const q = useInicioCancha(schoolId);
  return (
    <>
      <Encabezado titulo="Pruebas" sub="Elige la jornada" volver={volverHref} />
      {!schoolId || q.isLoading ? (
        <SectionSkeleton rows={3} label="Cargando jornadas" />
      ) : q.isError ? (
        <InlineError message={mensajeDeError(q.error)} onRetry={() => void q.refetch()} />
      ) : !q.data?.habilitada ? (
        <EmptyNote icon={<ClipboardList className="h-8 w-8" aria-hidden="true" />}>
          La batería de pruebas no está activa en esta escuela.
        </EmptyNote>
      ) : !q.data.bateria ? (
        <EmptyNote icon={<ClipboardList className="h-8 w-8" aria-hidden="true" />}>
          Esta escuela todavía no tiene una batería de pruebas activa. La activa un administrador.
        </EmptyNote>
      ) : (
        <ListaJornadas jornadas={q.data.jornadas} base={base} />
      )}
    </>
  );
}

function ListaJornadas({ jornadas, base }: { jornadas: Jornada[]; base: string }) {
  const abiertas = jornadas.filter((j) => j.estado === 'abierta');
  if (abiertas.length === 0) {
    return (
      <EmptyNote icon={<ClipboardList className="h-8 w-8" aria-hidden="true" />}>
        No hay jornadas abiertas para tus grupos. Las abre el metodólogo o un administrador.
      </EmptyNote>
    );
  }
  return (
    <ul className="space-y-3">
      {abiertas.map((j) => (
        <li key={j.id}>
          <Link
            to={`${base}/${j.id}`}
            className="flex min-h-touch items-center gap-3 rounded-2xl border bg-card p-4 shadow-sm active:bg-muted"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-semibold">{j.nombre}</p>
              <p className="text-sm text-muted-foreground">
                {TIPO_JORNADA[j.tipo]} · {fechaCorta(j.fecha_inicio)}{j.fecha_fin ? ` al ${fechaCorta(j.fecha_fin)}` : ''}
              </p>
            </div>
            <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- jornada (b y c)

function PantallaJornada({ schoolId, jornadaId, pruebaClave, base }: {
  schoolId: string | null; jornadaId: string; pruebaClave: string | null; base: string;
}) {
  const q = useJornadaCancha(schoolId, jornadaId);
  const captura = useCaptura(q.data, schoolId);
  const { recargar } = captura;
  const onEnviados = useCallback((n: number) => {
    toast.success(n === 1 ? 'Se envió 1 anotación que estaba en el teléfono.' : `Se enviaron ${n} anotaciones que estaban en el teléfono.`);
    recargar();
  }, [recargar]);
  const cola = useColaBateria(jornadaId, onEnviados);
  const online = useEnLinea();
  const [aspirante, setAspirante] = useState(false);
  // Preferencias y «última prueba» van con el usuario en la clave: el teléfono se comparte.
  const userId = useAuth().user?.id ?? null;

  if (q.isLoading || !schoolId) {
    return (
      <>
        <Encabezado titulo="Pruebas" volver={base} />
        <SectionSkeleton rows={5} label="Cargando la jornada" />
      </>
    );
  }
  if (q.isError) {
    return (
      <>
        <Encabezado titulo="Pruebas" volver={base} />
        <InlineError message={mensajeDeError(q.error)} onRetry={() => void q.refetch()} />
      </>
    );
  }
  if (!q.data || !q.data.bateria) {
    return (
      <>
        <Encabezado titulo="Pruebas" volver={base} />
        <EmptyNote>No encontramos esta jornada, o no incluye tus grupos.</EmptyNote>
      </>
    );
  }
  const d = q.data;
  const prueba = pruebaClave ? d.pruebas.find((p) => p.clave === pruebaClave) ?? null : null;
  const esConvocatoria = d.jornada.tipo === 'convocatoria' && d.jornada.estado === 'abierta';

  const barraCola = (
    <BarraSenal online={online} sinEnviar={cola.sinEnviar} enviando={cola.enviando} onEnviar={() => void cola.enviarAhora()} />
  );
  const botonAspirante = esConvocatoria && (
    <>
      <Button variant="outline" className="min-h-touch w-full gap-2" onClick={() => setAspirante(true)}>
        <UserPlus className="h-5 w-5" aria-hidden="true" /> Aspirante
      </Button>
      <FormAspirante
        jornadaId={d.jornada.id}
        posiciones={d.posiciones}
        abierta={aspirante}
        onCerrar={() => setAspirante(false)}
        onCreado={recargar}
      />
    </>
  );

  if (!pruebaClave) {
    return (
      <>
        <Encabezado titulo={d.jornada.nombre} sub="Elige la prueba" volver={base} />
        {barraCola}
        {d.jornada.estado === 'cerrada' && <AvisoCerrada />}
        <ElegirPrueba d={d} captura={captura} base={base} userId={userId} />
        {botonAspirante && <div className="mt-6">{botonAspirante}</div>}
        {/* Inscritos de la convocatoria: los del bot y la lista de la escuela, para que
            todos los entrenadores los vean y los califiquen (solo convocatoria abierta). */}
        {esConvocatoria && (
          <div className="mt-3 grid gap-2">
            <TraerInscritos jornada={d.jornada} onListo={recargar} />
            <SubirListaAspirantes jornada={d.jornada} posiciones={d.posiciones} onListo={recargar} />
          </div>
        )}
        {/* Revisar y cerrar, y subir lo que ya está en el Excel: sin esto el entrenador
            solo llegaba al resumen y al importador desde «Configurar pruebas» (admin). */}
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
          <Button asChild className="min-h-touch w-full gap-2 sm:col-span-2">
            <Link to={`${base}/${d.jornada.id}/asistencia`}>
              <ClipboardList className="h-5 w-5" aria-hidden="true" /> Tomar asistencia
            </Link>
          </Button>
          <Button asChild variant="secondary" className="min-h-touch w-full gap-2">
            <Link to={`${base}/${d.jornada.id}/resumen`}>
              <ClipboardList className="h-5 w-5" aria-hidden="true" /> Ver resumen y cerrar
            </Link>
          </Button>
          {d.jornada.estado === 'abierta' && (
            <Button asChild variant="outline" className="min-h-touch w-full gap-2">
              <Link to={`${base}/${d.jornada.id}/importar`}>
                <FileSpreadsheet className="h-5 w-5" aria-hidden="true" /> Subir el Excel
              </Link>
            </Button>
          )}
        </div>
      </>
    );
  }
  if (!prueba) {
    return (
      <>
        <Encabezado titulo={d.jornada.nombre} volver={`${base}/${jornadaId}`} />
        <EmptyNote>Esta prueba no existe en la batería de la jornada.</EmptyNote>
      </>
    );
  }
  return (
    <ListaPrueba
      key={prueba.clave}
      userId={userId}
      d={d}
      prueba={prueba}
      captura={captura}
      cola={cola}
      barraCola={barraCola}
      botonAspirante={botonAspirante || null}
      volver={`${base}/${jornadaId}`}
    />
  );
}

function AvisoCerrada() {
  return (
    <p role="status" className="mb-4 rounded-xl bg-muted px-3 py-2 text-sm">
      La jornada está cerrada: ya no se puede anotar.
    </p>
  );
}

function BarraSenal({ online, sinEnviar, enviando, onEnviar }: { online: boolean; sinEnviar: number; enviando: boolean; onEnviar: () => void }) {
  if (online && sinEnviar === 0) return null;
  return (
    <div role="status" className="mb-4 flex items-center gap-3 rounded-xl border bg-muted/60 px-3 py-2">
      <CloudOff className="h-5 w-5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-sm">
        {!online && <span className="font-semibold">Sin señal. </span>}
        {sinEnviar > 0 ? textoSinEnviar(sinEnviar) : 'Lo que anotes queda en el teléfono.'}
      </p>
      {sinEnviar > 0 && (
        <Button size="sm" className="min-h-touch" disabled={!online || enviando} onClick={onEnviar}>
          {enviando ? 'Enviando…' : 'Enviar ahora'}
        </Button>
      )}
    </div>
  );
}

type Captura = ReturnType<typeof useCaptura>;

function datosPorPersona(d: DatosJornada, captura: Captura, hoy: string): Record<string, DatosPersona> {
  const out: Record<string, DatosPersona> = {};
  for (const e of d.evaluados) {
    const k = claveDe(e);
    out[k] = datosDe(captura.resultados[k], captura.personas[k], e.fecha_nacimiento, hoy, posicionAutomatica(d.posiciones, e.team_id));
  }
  return out;
}

// ---------------------------------------------------------------- (b) prueba

function ElegirPrueba({ d, captura, base, userId }: { d: DatosJornada; captura: Captura; base: string; userId: string | null }) {
  const hoy = hoyBogota();
  const datos = useMemo(() => datosPorPersona(d, captura, hoy), [d, captura, hoy]);
  const [ultimaClave] = useState(() => leerPref(claveUltimaPrueba(userId, d.jornada.id)));
  // null = todavía no tocó nada: manda el grupo abierto por defecto.
  const [abiertosUsuario, setAbiertosUsuario] = useState<Set<GrupoPrueba> | null>(null);

  // El avance cuenta a los que puede anotar quien entra (el entrenador, sus grupos), no a todo el club.
  const propios = useMemo(() => evaluadosPropios(d.evaluados, d.anotables), [d.evaluados, d.anotables]);
  const grupos = agruparPruebas(d.pruebas).map((g) => {
    const filas = g.pruebas.map((p) => ({ p, prog: progresoPrueba(p, propios, datos, captura.capturas) }));
    const avance = avanceGrupo(filas.map((f) => f.prog));
    return { ...g, filas, avance, pendiente: avance.listas < avance.total };
  });
  if (grupos.length === 0) return <EmptyNote>Esta batería todavía no tiene pruebas.</EmptyNote>;

  const ultima = grupos.flatMap((g) => g.filas).find((f) => f.p.clave === ultimaClave) ?? null;
  const inicial = grupoAbiertoInicial(grupos, ultima?.p.grupo ?? null);
  const abiertos = abiertosUsuario ?? new Set<GrupoPrueba>(inicial ? [inicial] : []);
  const alternar = (g: GrupoPrueba) => {
    const s = new Set(abiertos);
    if (s.has(g)) s.delete(g);
    else s.add(g);
    setAbiertosUsuario(s);
  };
  const href = (p: Prueba) => `${base}/${d.jornada.id}/${p.clave}`;

  return (
    <div className="space-y-3">
      {ultima && (
        <Link
          to={href(ultima.p)}
          className="flex min-h-touch items-center gap-3 rounded-2xl border-2 border-primary bg-primary/5 p-4 shadow-sm active:bg-primary/10"
          data-testid="seguir-donde-ibas"
        >
          <History className="h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">Seguir donde ibas</p>
            <p className="truncate text-base font-semibold">{ultima.p.nombre}</p>
            <p className="text-sm text-muted-foreground">{textoProgreso(ultima.prog)}</p>
          </div>
          <ChevronRight className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        </Link>
      )}
      {grupos.map((g) => {
        const abierto = abiertos.has(g.grupo);
        const idLista = `pruebas-${g.grupo}`;
        return (
          <section key={g.grupo} className="rounded-2xl border bg-card shadow-sm">
            <h2>
              <button
                type="button"
                aria-expanded={abierto}
                aria-controls={idLista}
                onClick={() => alternar(g.grupo)}
                className="flex min-h-touch w-full items-center gap-3 rounded-2xl px-4 py-3 text-left active:bg-muted"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-bold">{g.titulo}</span>
                  <span className={cn('block text-sm text-muted-foreground', !g.pendiente && g.avance.total > 0 && 'font-semibold text-foreground')}>
                    {textoAvanceGrupo(g.avance)}
                  </span>
                </span>
                <ChevronDown
                  className={cn('h-5 w-5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', abierto && 'rotate-180')}
                  aria-hidden="true"
                />
              </button>
            </h2>
            {abierto && (
              <ul id={idLista} className="space-y-2 px-2 pb-2">
                {g.filas.map(({ p, prog }) => {
                  const quien = quienLaHace(p, d.posiciones);
                  const completa = pruebaLista(prog);
                  return (
                    <li key={p.clave}>
                      <Link
                        to={href(p)}
                        className="flex min-h-touch items-center gap-3 rounded-xl border bg-background px-3 py-2.5 active:bg-muted"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-base font-semibold">{p.nombre}</p>
                          <p className="text-sm text-muted-foreground">
                            <span className={cn(completa && 'font-semibold text-foreground')}>{textoProgreso(prog)}</span>
                            {quien ? ` · ${quien}` : ''}
                          </p>
                        </div>
                        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- (c) lista del grupo

function ListaPrueba({ userId, d, prueba, captura, cola, barraCola, botonAspirante, volver }: {
  userId: string | null;
  d: DatosJornada;
  prueba: Prueba;
  captura: Captura;
  cola: ReturnType<typeof useColaBateria>;
  barraCola: ReactNode;
  botonAspirante: ReactNode;
  volver: string;
}) {
  useWakeLock(true);
  const hoy = hoyBogota();
  const [teamId, setTeamId] = useState<string | null>(() => grupoInicial(d.jornada.tipo, d.evaluados, d.misGrupos));
  const [busqueda, setBusqueda] = useState('');
  const [instructivo, setInstructivo] = useState(false);

  const datos = useMemo(() => datosPorPersona(d, captura, hoy), [d, captura, hoy]);
  const grupos = useMemo(() => gruposDe(d.evaluados, d.misGrupos), [d.evaluados, d.misGrupos]);
  const lista = useMemo(() => filtrarEvaluados(d.evaluados, teamId, busqueda, d.misGrupos), [d.evaluados, teamId, busqueda, d.misGrupos]);
  const propios = useMemo(() => evaluadosPropios(d.evaluados, d.anotables), [d.evaluados, d.anotables]);
  const prog = progresoPrueba(prueba, propios, datos, captura.capturas);
  const jornadaCerrada = d.jornada.estado !== 'abierta';

  // Errores de regla que devolvió la cola al sincronizar (p. ej. resultado cerrado).
  const erroresCola = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of cola.pendientes) {
      if (e.pruebaClave !== prueba.clave || !e.error) continue;
      for (const f of e.filas) m.set(`${f.subject_type}:${f.subject_id}`, mensajeDeError(e.error));
    }
    return m;
  }, [cola.pendientes, prueba.clave]);
  const enCola = useMemo(() => {
    const s = new Set<string>();
    for (const e of cola.pendientes) if (e.pruebaClave === prueba.clave) for (const f of e.filas) s.add(`${f.subject_type}:${f.subject_id}`);
    return s;
  }, [cola.pendientes, prueba.clave]);

  const estadoDe = (k: string): EstadoFila | null => {
    const err = erroresCola.get(k);
    if (err) return { estado: 'error', mensaje: err };
    const e = captura.estadoDe(k, prueba.clave);
    if (e?.estado === 'en_cola' && !enCola.has(k)) return { estado: 'guardado' };
    if (!e && enCola.has(k)) return { estado: 'en_cola' };
    return e;
  };

  // «Seguir donde ibas» en el menú de pruebas de esta jornada.
  useEffect(() => {
    guardarPref(claveUltimaPrueba(userId, d.jornada.id), prueba.clave);
  }, [userId, d.jornada.id, prueba.clave]);

  // «Solo los que faltan» y compacta/completa: recordados por usuario.
  const [soloFaltan, setSoloFaltanEstado] = useState(() => leerPref(claveSoloFaltan(userId)) === '1');
  const [modo, setModoEstado] = useState<ModoVista>(() => modoVistaInicial(leerPref(claveModoVista(userId)), d.evaluados.length));
  const [expandida, setExpandida] = useState<string | null>(null);
  // Los que se tocaron en esta pasada no se esconden al anotar el primer número.
  const [retenidos, setRetenidos] = useState<ReadonlySet<string>>(() => new Set());
  const setSoloFaltan = (v: boolean) => {
    setSoloFaltanEstado(v);
    if (v) setRetenidos(new Set());
    guardarPref(claveSoloFaltan(userId), v ? '1' : '0');
  };
  const setModo = (m: ModoVista) => {
    setModoEstado(m);
    guardarPref(claveModoVista(userId), m);
  };
  const retener = useCallback((k: string) => {
    setRetenidos((prev) => (prev.has(k) ? prev : new Set(prev).add(k)));
  }, []);

  const ajenos = useMemo(
    () => new Set(d.evaluados.filter((e) => !puedeAnotar(e, d.anotables)).map(claveDe)),
    [d.evaluados, d.anotables],
  );
  // Los de otro grupo no «faltan»: no los puede anotar quien entra.
  const falta = (k: string) => !ajenos.has(k) && faltaEnPrueba(prueba, datos[k], captura.capturas[k]?.[prueba.clave]);
  const faltanEnLista = lista.filter((e) => falta(claveDe(e))).length;
  const visibles = soloFaltan
    ? filtrarFaltantes(lista, falta, expandida ? new Set([...retenidos, expandida]) : retenidos)
    : lista;
  const compacta = modo === 'compacta';
  const clavesLista = lista.map(claveDe);

  const { editar, completar } = captura;
  const onEditar = useCallback((e: Evaluado, c: CapturaFila) => {
    retener(claveDe(e));
    editar(e, prueba, c);
  }, [editar, prueba, retener]);
  const onCompletar = useCallback((e: Evaluado, x: { sexo?: Sexo; posicionKey?: string }) => {
    retener(claveDe(e));
    return completar(e, x);
  }, [completar, retener]);

  return (
    <>
      <Encabezado titulo={prueba.nombre} sub={`${d.jornada.nombre} · ${textoProgreso(prog)}`} volver={volver} />
      {barraCola}
      {jornadaCerrada && <AvisoCerrada />}

      <div className="mb-3 flex gap-2">
        <Button variant="outline" className="min-h-touch flex-1 gap-2" onClick={() => setInstructivo(true)}>
          <HelpCircle className="h-5 w-5" aria-hidden="true" /> ¿Cómo es?
        </Button>
        {botonAspirante && <div className="flex-1">{botonAspirante}</div>}
      </div>

      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <label htmlFor="solo-faltan" className="flex min-h-touch cursor-pointer items-center gap-2 text-sm font-medium">
          <Switch id="solo-faltan" checked={soloFaltan} onCheckedChange={setSoloFaltan} />
          Solo los que faltan{lista.length > 0 ? ` (${faltanEnLista})` : ''}
        </label>
        <div className="flex rounded-full border p-0.5" role="group" aria-label="Vista de la lista">
          {(['compacta', 'completa'] as ModoVista[]).map((m) => {
            const Icono = m === 'compacta' ? List : LayoutList;
            const nombre = m === 'compacta' ? 'Vista compacta: una línea por deportista' : 'Vista completa: tarjeta con los contadores';
            return (
              <button
                key={m}
                type="button"
                aria-pressed={modo === m}
                aria-label={nombre}
                title={nombre}
                onClick={() => setModo(m)}
                className={cn(
                  'flex h-touch w-touch items-center justify-center rounded-full',
                  modo === m ? 'bg-foreground text-background' : 'text-muted-foreground',
                )}
              >
                <Icono className="h-5 w-5" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </div>

      <div className="sticky top-0 z-10 -mx-gutter mb-3 space-y-2 bg-background/95 px-gutter py-2 backdrop-blur">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar deportista"
            aria-label="Buscar deportista"
            className="h-touch pl-9"
          />
        </div>
        {grupos.length > 1 && (
          <div className="-mx-gutter flex gap-2 overflow-x-auto px-gutter pb-1" role="group" aria-label="Grupo">
            {[{ id: null as string | null, nombre: 'Todos' }, ...grupos].map((g) => (
              <button
                key={g.id ?? 'todos'}
                type="button"
                aria-pressed={teamId === g.id}
                onClick={() => setTeamId(g.id)}
                className={cn(
                  'min-h-touch shrink-0 rounded-full border px-4 text-sm font-medium',
                  teamId === g.id ? 'border-foreground bg-foreground text-background' : 'bg-background',
                )}
              >
                {g.nombre}
              </button>
            ))}
          </div>
        )}
      </div>

      {d.evaluados.length === 0 ? (
        <EmptyNote>No hay deportistas en los grupos de esta jornada.</EmptyNote>
      ) : lista.length === 0 ? (
        <EmptyNote>Nadie coincide con la búsqueda.</EmptyNote>
      ) : visibles.length === 0 ? (
        <div role="status" className="rounded-2xl border bg-card p-6 text-center">
          <p className="text-base font-semibold">Todos anotados en esta prueba</p>
          <Button variant="outline" className="mt-3 min-h-touch" onClick={() => setSoloFaltan(false)}>
            Ver todos
          </Button>
        </div>
      ) : (
        <ul className={compacta ? 'space-y-1.5' : 'space-y-3'}>
          {visibles.map((e) => {
            const k = claveDe(e);
            const abierta = compacta && expandida === k;
            const sig = abierta ? siguientePendiente(clavesLista, k, falta) : null;
            return (
              <FilaEvaluado
                key={k}
                evaluado={e}
                prueba={prueba}
                pruebas={d.pruebas}
                bateria={d.bateria!}
                baremos={d.baremos}
                posiciones={d.posiciones}
                datos={datos[k]}
                capturasPersona={captura.capturas[k] ?? {}}
                estado={estadoDe(k)}
                cerrado={jornadaCerrada || captura.resultados[k]?.estado === 'cerrado'}
                ajeno={ajenos.has(k)}
                onEditar={(c) => onEditar(e, c)}
                onCompletar={(x) => onCompletar(e, x)}
                compacta={compacta}
                expandida={abierta}
                onAlternar={() => setExpandida(abierta ? null : k)}
                onSiguiente={sig ? () => setExpandida(sig) : null}
              />
            );
          })}
        </ul>
      )}

      <HojaInstructivo prueba={prueba} posiciones={d.posiciones} abierta={instructivo} onCerrar={() => setInstructivo(false)} />
    </>
  );
}
