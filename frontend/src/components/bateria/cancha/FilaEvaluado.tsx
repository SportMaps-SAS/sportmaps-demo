/**
 * Una fila de la lista de cancha: una persona y UNA prueba.
 * Tarjeta (nada de tablas anchas): nombre, chips de posición y sexo si faltan,
 * los campos de la prueba (contadores o número), el resultado al instante a la
 * derecha, la observación de un toque y el estado del guardado.
 *
 * Vista compacta (listas largas): la fila es UNA línea (iniciales, nombre, sigla,
 * resultado o «Sin anotar») y se despliega al tocarla; lo que bloquea el nivel
 * (sexo, posición, error) se ve también plegada.
 */
import { memo, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, ChevronDown, ChevronUp, CloudOff, Loader2, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';
import type { Baremo, Bateria, Evaluado, Posicion, Prueba, Sexo, Valores } from '@/lib/bateria/types';
import {
  CHIPS_OBSERVACION, ajustarContador, alternarChip, aplicabilidad, conOtra, iniciales, nombrePosicion,
  posicionesElegibles,
  otraDe, partesObservacion, puedeSumar, textoContador, textoPorPosicion, TONO_SEMAFORO, usaContadores, vistaPrueba,
  type CapturaFila, type DatosPersona,
} from './canchaModel';
import { avisoLinea, siglaPosicion, TEXTO_AVISO } from './canchaVista';
import { CampoNumero, Contador } from './Contador';
import type { EstadoFila } from './useCancha';

export interface FilaEvaluadoProps {
  evaluado: Evaluado;
  prueba: Prueba;
  pruebas: Prueba[];
  bateria: Pick<Bateria, 'corte_alto' | 'corte_bajo' | 'formula_fisico'>;
  baremos: Baremo[];
  posiciones: Posicion[];
  datos: DatosPersona;
  /** Todo lo anotado por la persona en la jornada (prueba → captura). */
  capturasPersona: Record<string, CapturaFila>;
  estado: EstadoFila | null;
  cerrado: boolean;
  /** De un grupo que no es de quien entra: se ve, pero no se anota (la base lo rechazaría). */
  ajeno?: boolean;
  onEditar: (c: CapturaFila) => void;
  onCompletar: (d: { sexo?: Sexo; posicionKey?: string }) => Promise<{ ok: boolean; mensaje: string | null }>;
  /** Vista compacta: una línea que se despliega al tocarla. */
  compacta?: boolean;
  /** En vista compacta, ¿está desplegada? (solo una a la vez, la maneja la lista). */
  expandida?: boolean;
  onAlternar?: () => void;
  /** Pasar al siguiente pendiente; null = no queda nadie. */
  onSiguiente?: (() => void) | null;
}

function preferirMenosMovimiento(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function FilaEvaluadoBase(p: FilaEvaluadoProps) {
  const { evaluado: e, prueba, datos } = p;
  // De otro grupo = de solo lectura, como un resultado cerrado, pero con su propio letrero.
  const cerrado = p.cerrado || !!p.ajeno;
  const ajeno = !!p.ajeno && !p.cerrado;
  const captura: CapturaFila = p.capturasPersona[prueba.clave] ?? { valores: {}, observacion: null };
  const aplica = aplicabilidad(prueba, datos.posicionKey);
  const [eligiendo, setEligiendo] = useState<'posicion' | 'sexo' | null>(null);
  const [completando, setCompletando] = useState(false);
  const [errorChip, setErrorChip] = useState<string | null>(null);
  const [verOtra, setVerOtra] = useState(false);

  const valoresDe: Record<string, Valores> = {};
  for (const [clave, c] of Object.entries(p.capturasPersona)) valoresDe[clave] = c.valores;
  valoresDe[prueba.clave] = captura.valores;
  const vista = vistaPrueba({ prueba, pruebas: p.pruebas, bateria: p.bateria, baremos: p.baremos, capturas: valoresDe, datos });

  const editarValores = (valores: Valores) => p.onEditar({ ...captura, valores });
  const editarObs = (observacion: string | null) => p.onEditar({ ...captura, observacion });

  const completar = async (d: { sexo?: Sexo; posicionKey?: string }) => {
    setCompletando(true);
    setErrorChip(null);
    const r = await p.onCompletar(d);
    setCompletando(false);
    if (r.ok) setEligiendo(null);
    else setErrorChip(r.mensaje);
  };

  const posNombre = nombrePosicion(p.posiciones, datos.posicionKey);
  const porPos = textoPorPosicion(prueba, datos.posicionKey);
  const noAplica = aplica === 'no_aplica';
  const plegada = !!p.compacta && !p.expandida;
  const desplegada = !!p.compacta && !!p.expandida;

  // Al desplegar (tocándola o con «Siguiente»), la tarjeta queda arriba, bajo la barra de búsqueda.
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (desplegada) ref.current?.scrollIntoView({ block: 'start', behavior: preferirMenosMovimiento() ? 'auto' : 'smooth' });
  }, [desplegada]);

  if (plegada) {
    const aviso = avisoLinea({ prueba, datos, hayError: p.estado?.estado === 'error', cerrado });
    const sigla = siglaPosicion(p.posiciones, datos.posicionKey);
    const enCurso = p.estado?.estado === 'pendiente' || p.estado?.estado === 'guardando';
    return (
      <li ref={ref} data-testid="fila-evaluado" data-compacta="true">
        <button
          type="button"
          onClick={p.onAlternar}
          aria-expanded={false}
          className={cn(
            'flex min-h-touch w-full items-center gap-2.5 rounded-xl border bg-card px-2.5 py-1.5 text-left active:bg-muted',
            noAplica && 'bg-muted/50 text-muted-foreground',
            aviso === 'error' && 'border-destructive',
          )}
        >
          <Avatar className="h-8 w-8 shrink-0">
            {e.avatar_url && <AvatarImage src={e.avatar_url} alt="" />}
            <AvatarFallback className="text-xs font-semibold">{iniciales(e.nombre)}</AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold leading-tight">{e.nombre}</span>
            <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              {sigla && <span className="shrink-0 font-medium">{sigla}</span>}
              {e.subject_type === 'aspirante' && <span className="shrink-0">· Aspirante</span>}
              {ajeno && <span className="shrink-0">· Otro grupo</span>}
              {aviso && (
                <span
                  className={cn(
                    'inline-flex min-w-0 items-center gap-1 truncate rounded-full px-1.5 font-medium',
                    aviso === 'error' ? 'bg-destructive/10 text-destructive' : 'border border-dashed border-primary text-primary',
                  )}
                >
                  {aviso === 'error' && <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />}
                  {TEXTO_AVISO[aviso]}
                </span>
              )}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-right">
            {enCurso && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label="Guardando" />}
            {p.estado?.estado === 'en_cola' && <CloudOff className="h-3.5 w-3.5" aria-label="En el teléfono, sin enviar" />}
            {cerrado && <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-label={ajeno ? 'De otro grupo' : 'Cerrado'} />}
            {noAplica ? (
              <span className="text-xs">No la hace</span>
            ) : vista.texto ? (
              <span className="flex flex-col items-end">
                <span className="text-sm font-bold leading-tight tabular-nums">{vista.texto}</span>
                {vista.etiqueta && (
                  <span
                    className={cn(
                      'rounded-full border px-1.5 text-[11px] font-bold leading-4',
                      vista.semaforo ? TONO_SEMAFORO[vista.semaforo] : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {vista.etiqueta}
                  </span>
                )}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">Sin anotar</span>
            )}
            <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </span>
        </button>
      </li>
    );
  }

  return (
    <li
      ref={ref}
      className={cn(
        'rounded-2xl border bg-card p-3 shadow-sm',
        noAplica && 'bg-muted/50 text-muted-foreground shadow-none',
        desplegada && 'scroll-mt-36 border-foreground/40',
      )}
      data-testid="fila-evaluado"
    >
      <div className="flex items-start gap-3">
        <Avatar className="h-11 w-11 shrink-0">
          {e.avatar_url && <AvatarImage src={e.avatar_url} alt="" />}
          <AvatarFallback className="text-sm font-semibold">{iniciales(e.nombre)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold leading-tight">{e.nombre}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            {e.subject_type === 'aspirante' && <span className="rounded-full bg-muted px-2 py-0.5">Aspirante</span>}
            {posNombre ? (
              <span className="rounded-full border px-2 py-0.5">{posNombre}</span>
            ) : !cerrado && (
              <button
                type="button"
                onClick={() => setEligiendo(eligiendo === 'posicion' ? null : 'posicion')}
                className={cn(
                  'min-h-touch rounded-full border border-dashed px-3 font-medium',
                  aplica === 'falta_posicion' ? 'border-primary text-primary' : 'text-muted-foreground',
                )}
              >
                Elegir posición
              </button>
            )}
            {!datos.sexo && !cerrado && (
              <button
                type="button"
                onClick={() => setEligiendo(eligiendo === 'sexo' ? null : 'sexo')}
                className="min-h-touch rounded-full border border-dashed px-3 font-medium text-muted-foreground"
              >
                ¿Hombre o mujer?
              </button>
            )}
            {cerrado && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-medium">
                <Lock className="h-3 w-3" aria-hidden="true" /> {ajeno ? 'De otro grupo' : 'Cerrado'}
              </span>
            )}
          </div>
          {ajeno && (
            <p className="mt-1 text-xs text-muted-foreground">
              No es de tus grupos: lo anota su profe o el metodólogo.
            </p>
          )}
          {porPos && !noAplica && <p className="mt-1 text-xs text-muted-foreground">{porPos}</p>}
        </div>
        {!noAplica && (
          <div className="shrink-0 text-right" aria-live="polite">
            {vista.texto ? (
              <>
                <p className="text-lg font-bold leading-tight tabular-nums">{vista.texto}</p>
                {vista.etiqueta && (
                  <span
                    className={cn(
                      'mt-0.5 inline-block rounded-full border px-2 py-0.5 text-xs font-bold',
                      vista.semaforo ? TONO_SEMAFORO[vista.semaforo] : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {vista.etiqueta}
                  </span>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Sin anotar</p>
            )}
          </div>
        )}
      </div>

      {eligiendo === 'posicion' && (
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Posición">
          {posicionesElegibles(p.posiciones, e.team_id).map((pos) => (
            <button
              key={pos.position_key}
              type="button"
              disabled={completando}
              onClick={() => void completar({ posicionKey: pos.position_key })}
              className="min-h-touch rounded-xl border bg-background px-3 text-sm font-medium active:bg-muted disabled:opacity-50"
            >
              {pos.nombre}
            </button>
          ))}
        </div>
      )}
      {eligiendo === 'sexo' && (
        <div className="mt-3 flex gap-2" role="group" aria-label="Sexo">
          {(['F', 'M'] as Sexo[]).map((s) => (
            <button
              key={s}
              type="button"
              disabled={completando}
              onClick={() => void completar({ sexo: s })}
              className="min-h-touch flex-1 rounded-xl border bg-background px-3 text-sm font-medium active:bg-muted disabled:opacity-50"
            >
              {s === 'F' ? 'Mujer' : 'Hombre'}
            </button>
          ))}
        </div>
      )}
      {completando && <p className="mt-2 text-xs text-muted-foreground">Guardando…</p>}
      {errorChip && <p role="alert" className="mt-2 text-sm text-destructive">{errorChip}</p>}

      {noAplica ? (
        <p className="mt-2 text-sm font-medium">No hace esta prueba</p>
      ) : aplica === 'falta_posicion' ? (
        <p className="mt-3 rounded-xl bg-muted px-3 py-2 text-sm">Elige la posición para anotar esta prueba: depende de ella.</p>
      ) : (
        <>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {prueba.campos.map((c) =>
              usaContadores(prueba) ? (
                <Contador
                  key={c.clave}
                  etiqueta={c.etiqueta ?? c.clave}
                  texto={textoContador(prueba, captura.valores, c.clave)}
                  vacio={typeof captura.valores[c.clave] !== 'number'}
                  puedeMas={puedeSumar(prueba, captura.valores, c.clave)}
                  deshabilitado={cerrado}
                  onMenos={() => editarValores(ajustarContador(prueba, captura.valores, c.clave, -1))}
                  onMas={() => editarValores(ajustarContador(prueba, captura.valores, c.clave, 1))}
                />
              ) : (
                <CampoNumero
                  key={c.clave}
                  id={`${e.subject_id}-${prueba.clave}-${c.clave}`}
                  etiqueta={c.etiqueta ?? c.clave}
                  valor={typeof captura.valores[c.clave] === 'number' ? (captura.valores[c.clave] as number) : null}
                  unidad={prueba.unidad}
                  admiteNegativos={(c.min ?? 0) < 0}
                  deshabilitado={cerrado}
                  onCambio={(v) => editarValores({ ...captura.valores, [c.clave]: v })}
                />
              ),
            )}
          </div>
          {vista.detalle && <p className="mt-2 text-xs text-muted-foreground">{vista.detalle}</p>}

          {!cerrado && (
            <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Observación">
              {CHIPS_OBSERVACION.map((chip) => {
                const activo = partesObservacion(captura.observacion).some((x) => x.toLowerCase() === chip);
                return (
                  <button
                    key={chip}
                    type="button"
                    aria-pressed={activo}
                    onClick={() => editarObs(alternarChip(captura.observacion, chip))}
                    className={cn(
                      'min-h-touch rounded-full border px-3 text-sm',
                      activo ? 'border-foreground bg-foreground text-background' : 'bg-background',
                    )}
                  >
                    {chip}
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={verOtra || !!otraDe(captura.observacion)}
                onClick={() => setVerOtra((v) => !v)}
                className={cn(
                  'min-h-touch rounded-full border px-3 text-sm',
                  otraDe(captura.observacion) ? 'border-foreground bg-foreground text-background' : 'bg-background',
                )}
              >
                otra…
              </button>
              {verOtra && (
                <input
                  type="text"
                  maxLength={200}
                  defaultValue={otraDe(captura.observacion)}
                  placeholder="Escribe la observación"
                  aria-label="Otra observación"
                  onBlur={(ev) => editarObs(conOtra(captura.observacion, ev.target.value))}
                  className="h-touch w-full rounded-xl border bg-background px-3 text-input"
                />
              )}
            </div>
          )}
          {cerrado && captura.observacion && <p className="mt-2 text-sm text-muted-foreground">{captura.observacion}</p>}
          <EstadoGuardado estado={p.estado} />
        </>
      )}

      {desplegada && (
        <div className="mt-3 flex gap-2 border-t pt-3">
          <Button variant="outline" className="min-h-touch flex-1 gap-1" onClick={p.onAlternar} aria-expanded={true}>
            <ChevronUp className="h-4 w-4" aria-hidden="true" /> Plegar
          </Button>
          {p.onSiguiente ? (
            <Button className="min-h-touch flex-[2] gap-1" onClick={p.onSiguiente}>
              Siguiente pendiente <ChevronDown className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : (
            <p className="flex flex-[2] items-center justify-center text-center text-sm text-muted-foreground">No queda nadie pendiente</p>
          )}
        </div>
      )}
    </li>
  );
}

function EstadoGuardado({ estado }: { estado: EstadoFila | null }) {
  if (!estado) return null;
  if (estado.estado === 'error') {
    return <p role="alert" className="mt-2 text-sm font-medium text-destructive">{estado.mensaje}</p>;
  }
  const meta = {
    pendiente: { Icono: Loader2, texto: 'Guardando…', clase: 'text-muted-foreground', gira: false },
    guardando: { Icono: Loader2, texto: 'Guardando…', clase: 'text-muted-foreground', gira: true },
    guardado: { Icono: Check, texto: 'Guardado', clase: 'text-muted-foreground', gira: false },
    en_cola: { Icono: CloudOff, texto: 'Sin señal: queda en el teléfono y se envía al volver', clase: 'text-foreground', gira: false },
  }[estado.estado];
  return (
    <p className={cn('mt-2 flex items-center gap-1 text-xs', meta.clase)}>
      <meta.Icono className={cn('h-3.5 w-3.5', meta.gira && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
      {meta.texto}
    </p>
  );
}

export const FilaEvaluado = memo(FilaEvaluadoBase);
