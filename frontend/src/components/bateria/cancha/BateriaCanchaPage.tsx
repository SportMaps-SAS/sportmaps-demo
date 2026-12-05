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
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, ClipboardList, CloudOff, FileSpreadsheet, HelpCircle, Search, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { EmptyNote, InlineError, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import { useEnLinea, useWakeLock } from '@/components/coach/v2/useCoachV2Senal';
import { mensajeDeError } from '@/lib/bateria/api';
import type { Evaluado, Jornada, Prueba, Sexo } from '@/lib/bateria/types';
import {
  agruparPruebas, claveDe, datosDe, filtrarEvaluados, gruposDe, hoyBogota, progresoPrueba, quienLaHace,
  textoProgreso, textoSinEnviar, type CapturaFila, type DatosPersona,
} from './canchaModel';
import { FilaEvaluado } from './FilaEvaluado';
import { HojaInstructivo } from './HojaInstructivo';
import { FormAspirante } from './FormAspirante';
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
        <ElegirPrueba d={d} captura={captura} base={base} />
        {botonAspirante && <div className="mt-6">{botonAspirante}</div>}
        {/* Revisar y cerrar, y subir lo que ya está en el Excel: sin esto el entrenador
            solo llegaba al resumen y al importador desde «Configurar pruebas» (admin). */}
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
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
    out[k] = datosDe(captura.resultados[k], captura.personas[k], e.fecha_nacimiento, hoy);
  }
  return out;
}

// ---------------------------------------------------------------- (b) prueba

function ElegirPrueba({ d, captura, base }: { d: DatosJornada; captura: Captura; base: string }) {
  const hoy = hoyBogota();
  const datos = useMemo(() => datosPorPersona(d, captura, hoy), [d, captura, hoy]);
  const grupos = agruparPruebas(d.pruebas);
  if (grupos.length === 0) return <EmptyNote>Esta batería todavía no tiene pruebas.</EmptyNote>;
  return (
    <div className="space-y-6">
      {grupos.map((g) => (
        <section key={g.grupo} aria-labelledby={`grupo-${g.grupo}`}>
          <h2 id={`grupo-${g.grupo}`} className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{g.titulo}</h2>
          <ul className="space-y-2">
            {g.pruebas.map((p) => {
              const prog = progresoPrueba(p, d.evaluados, datos, captura.capturas);
              const quien = quienLaHace(p, d.posiciones);
              const completa = prog.total > 0 && prog.anotados === prog.total;
              return (
                <li key={p.clave}>
                  <Link
                    to={`${base}/${d.jornada.id}/${p.clave}`}
                    className="flex min-h-touch items-center gap-3 rounded-2xl border bg-card p-4 shadow-sm active:bg-muted"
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
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- (c) lista del grupo

function ListaPrueba({ d, prueba, captura, cola, barraCola, botonAspirante, volver }: {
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
  const [teamId, setTeamId] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState('');
  const [instructivo, setInstructivo] = useState(false);

  const datos = useMemo(() => datosPorPersona(d, captura, hoy), [d, captura, hoy]);
  const grupos = useMemo(() => gruposDe(d.evaluados), [d.evaluados]);
  const lista = useMemo(() => filtrarEvaluados(d.evaluados, teamId, busqueda), [d.evaluados, teamId, busqueda]);
  const prog = progresoPrueba(prueba, d.evaluados, datos, captura.capturas);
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

  const { editar, completar } = captura;
  const onEditar = useCallback((e: Evaluado, c: CapturaFila) => editar(e, prueba, c), [editar, prueba]);
  const onCompletar = useCallback((e: Evaluado, x: { sexo?: Sexo; posicionKey?: string }) => completar(e, x), [completar]);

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
      ) : (
        <ul className="space-y-3">
          {lista.map((e) => {
            const k = claveDe(e);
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
                onEditar={(c) => onEditar(e, c)}
                onCompletar={(x) => onCompletar(e, x)}
              />
            );
          })}
        </ul>
      )}

      <HojaInstructivo prueba={prueba} posiciones={d.posiciones} abierta={instructivo} onCerrar={() => setInstructivo(false)} />
    </>
  );
}
