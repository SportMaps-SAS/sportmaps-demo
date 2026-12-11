// ============================================================================
// Guía interactiva del checklist de la academia. TEMPORAL hasta V2.
// Contenido y lógica pura: lib/onboarding/guiaEscuela.ts.
//
// Qué hace: un panel flotante que acompaña al dueño de la academia en cada
// pantalla del checklist, ilumina el botón exacto donde hay que hacer clic y,
// como los pasos se marcan por lo que EXISTE en la base, detecta solo cuándo
// terminó y lo lleva al siguiente.
//
// Dos trampas que ya están resueltas aquí:
//  · Los diálogos de Radix se cierran con un clic o un foco «afuera». Este panel
//    vive afuera, así que frena pointerdown/focus (y evita que el botón tome el
//    foco) para no cerrarle al usuario el formulario que está llenando.
//  · El resaltado no bloquea clics (pointer-events: none): el usuario pulsa el
//    botón de verdad, no un simulacro.
// ============================================================================
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, ChevronDown, PartyPopper, RefreshCw, Sparkles, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { MapiGuia } from '@/components/brand/MapiGuia';
import { buildSchoolChecklist, type ChecklistItem } from '@/lib/onboarding/onboardingChecklists';
import {
  BIENVENIDA,
  GUIAS,
  GUIA_EVENTO,
  GUIA_KEY,
  accionDeMapi,
  estaEnRuta,
  guardarGuia,
  leerGuiaCruda,
  marcarBienvenidaVista,
  parsearGuia,
  posicionDelPaso,
  rutaDe,
  siguientePendiente,
  type AccionMapi,
  type DiapositivaGuia,
  type EstadoGuia,
  type ObjetivoGuia,
} from '@/lib/onboarding/guiaEscuela';

function suscribir(cb: () => void) {
  window.addEventListener(GUIA_EVENTO, cb);
  const enStorage = (e: StorageEvent) => { if (e.key === GUIA_KEY) cb(); };
  window.addEventListener('storage', enStorage);
  return () => {
    window.removeEventListener(GUIA_EVENTO, cb);
    window.removeEventListener('storage', enStorage);
  };
}

const SELECTORES: Record<NonNullable<ObjetivoGuia['tipo']>, string> = {
  boton: 'button, a, [role="tab"]',
  titulo: 'h1, h2, h3, h4, label, [data-slot="card-title"]',
};

function visible(el: Element): boolean {
  return el.getClientRects().length > 0;
}

/** Busca el elemento por su texto. Si hay un diálogo abierto, mira primero ahí dentro. */
function buscarElemento(o: ObjetivoGuia): HTMLElement | null {
  let re: RegExp;
  try {
    re = new RegExp(o.texto, 'i');
  } catch {
    return null;
  }
  const selector = SELECTORES[o.tipo ?? 'boton'];
  const raices: ParentNode[] = [...Array.from(document.querySelectorAll('[role="dialog"]')), document];
  for (const raiz of raices) {
    for (const el of Array.from(raiz.querySelectorAll<HTMLElement>(selector))) {
      if (!visible(el)) continue;
      if (el.closest('[data-guia-escuela]')) continue; // nunca el propio panel
      if (re.test((el.textContent ?? '').replace(/\s+/g, ' ').trim())) return el;
    }
  }
  return null;
}

interface Caja { top: number; left: number; width: number; height: number }

function cajaDe(el: HTMLElement): Caja {
  const r = el.getBoundingClientRect();
  return { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) };
}

const mismaCaja = (a: Caja | null, b: Caja | null) =>
  a === b || (!!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);

/** Evita que el panel cierre el diálogo que el usuario está llenando (ver cabecera). */
const noRobarFoco = {
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
  onMouseDown: (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); },
  onFocus: (e: React.FocusEvent) => e.stopPropagation(),
};

export function GuiaEscuela() {
  const raw = useSyncExternalStore(suscribir, () => leerGuiaCruda(), () => null);
  const g = useMemo(() => parsearGuia(raw), [raw]);
  if (!g || !GUIAS[g.pasoId]) return null;
  return <GuiaActiva g={g} />;
}

function GuiaActiva({ g }: { g: EstadoGuia }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [items, setItems] = useState<ChecklistItem[] | null>(null);
  const [caja, setCaja] = useState<Caja | null>(null);
  const [aviso, setAviso] = useState(false);
  const gRef = useRef(g);
  gRef.current = g;
  const objetivoElRef = useRef<HTMLElement | null>(null);
  /** ¿El paso ya estaba hecho cuando se abrió la guía? Si sí, no se auto-cierra. */
  const inicial = useRef<{ id: string; completo: boolean } | null>(null);
  const primeraCarga = useRef(true);

  const lista = useMemo(() => items ?? buildSchoolChecklist({}), [items]);
  const item = lista.find((i) => i.id === g.pasoId);
  const guia = GUIAS[g.pasoId];
  const slides: DiapositivaGuia[] = g.modo === 'bienvenida' ? BIENVENIDA : guia.diapositivas;
  const idx = Math.min(g.slide, slides.length - 1);
  const slide = slides[idx];
  const esUltima = idx === slides.length - 1;
  const pos = posicionDelPaso(lista, g.pasoId);
  const cercaDelFinal = g.modo === 'paso' && idx >= slides.length - 2;

  // ── Estado real desde la base (los pasos se marcan por lo que existe) ──────
  const refrescar = useCallback(async () => {
    try {
      const { data: status } = await (supabase.rpc as any)('get_onboarding_status');
      if (!status) return;
      let st = status;
      // Solo «familias» necesita el extra; en la primera carga se trae una vez
      // para que el orden de «siguiente paso» sea correcto.
      if (status.school_id && (primeraCarga.current || gRef.current.pasoId === 'invite_families')) {
        try {
          const { data: ex } = await supabase.rpc(
            'get_onboarding_checklist_extras' as never,
            { p_school_id: status.school_id } as never,
          );
          const e = ex as { ok?: boolean; has_families?: boolean } | null;
          if (e?.ok) st = { ...status, has_families: e.has_families };
        } catch { /* sin la migración, «familias» queda pendiente */ }
      }
      primeraCarga.current = false;
      setItems(buildSchoolChecklist(st, { has_families: st.has_families }));
    } catch { /* sin red: se reintenta en el siguiente ciclo */ }
  }, []);

  useEffect(() => {
    refrescar();
    // Más seguido cuando el usuario ya está en la última diapositiva (está guardando).
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') refrescar(); }, cercaDelFinal ? 3000 : 8000);
    const enFoco = () => refrescar();
    window.addEventListener('focus', enFoco);
    return () => { window.clearInterval(t); window.removeEventListener('focus', enFoco); };
  }, [refrescar, cercaDelFinal]);

  // Detecta que el paso quedó hecho DURANTE la guía → pantalla de cierre.
  useEffect(() => {
    if (!items || !item) return;
    if (!inicial.current || inicial.current.id !== g.pasoId) {
      inicial.current = { id: g.pasoId, completo: item.completed };
      return;
    }
    if (g.modo === 'paso' && item.completed && (!inicial.current.completo || aviso)) {
      guardarGuia({ modo: 'hecho', pasoId: g.pasoId, slide: 0, minimizada: false });
    }
  }, [items, item, g.pasoId, g.modo, aviso]);

  useEffect(() => { setAviso(false); }, [g.pasoId, g.modo, g.slide]);

  // ── Resaltado del botón ────────────────────────────────────────────────────
  const objetivo = g.modo === 'paso' && !g.minimizada ? slide.objetivo : undefined;
  const slideKey = `${g.modo}:${g.pasoId}:${g.slide}`;
  const yaDesplazado = useRef<string>('');

  useEffect(() => {
    objetivoElRef.current = null;
    if (!objetivo) { setCaja(null); return; }
    const medir = () => {
      const el = buscarElemento(objetivo);
      objetivoElRef.current = el;
      if (el && yaDesplazado.current !== slideKey) {
        yaDesplazado.current = slideKey;
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      const nueva = el ? cajaDe(el) : null;
      setCaja((prev) => (mismaCaja(prev, nueva) ? prev : nueva));
    };
    medir();
    const t = window.setInterval(medir, 350);
    return () => window.clearInterval(t);
  }, [objetivo, slideKey]);

  // ── Acciones ───────────────────────────────────────────────────────────────
  const salir = useCallback(() => {
    if (gRef.current.modo === 'bienvenida') marcarBienvenidaVista();
    guardarGuia(null);
  }, []);

  const irAlSiguiente = useCallback(() => {
    const actual = gRef.current;
    const sig = siguientePendiente(lista, actual.pasoId);
    if (!sig) {
      guardarGuia(null);
      navigate('/dashboard');
      return;
    }
    guardarGuia({ modo: 'paso', pasoId: sig.id, slide: 0, minimizada: false });
    navigate(sig.href);
  }, [lista, navigate]);

  const avanzar = useCallback(() => {
    const actual = gRef.current;
    const diapos = actual.modo === 'bienvenida' ? BIENVENIDA : GUIAS[actual.pasoId].diapositivas;
    if (actual.slide < diapos.length - 1) {
      guardarGuia({ ...actual, slide: actual.slide + 1 });
      return;
    }
    if (actual.modo === 'bienvenida') {
      marcarBienvenidaVista();
      guardarGuia({ ...actual, modo: 'paso', slide: 0 });
      return;
    }
    const hecho = lista.find((i) => i.id === actual.pasoId)?.completed;
    if (hecho) guardarGuia({ ...actual, modo: 'hecho', slide: 0 });
    else setAviso(true);
  }, [lista]);

  const retroceder = () => {
    if (g.slide > 0) guardarGuia({ ...g, slide: g.slide - 1 });
  };

  // Cuando se abre una ventana (formulario), la guía se minimiza sola para no tapar
  // los campos; al cerrarse la ventana, vuelve a abrirse. Si el usuario la despliega
  // a mano mientras la ventana sigue abierta, se respeta hasta la próxima apertura.
  const minimizadaPorVentana = useRef(false);
  useEffect(() => {
    const hayVentana = () => !!document.querySelector('[role="dialog"]');
    let abierta = hayVentana();
    const t = window.setInterval(() => {
      const ahora = hayVentana();
      const actual = gRef.current;
      if (ahora && !abierta && actual.modo === 'paso' && !actual.minimizada) {
        minimizadaPorVentana.current = true;
        guardarGuia({ ...actual, minimizada: true });
      } else if (!ahora && abierta) {
        if (minimizadaPorVentana.current && actual.minimizada) guardarGuia({ ...actual, minimizada: false });
        minimizadaPorVentana.current = false;
      }
      abierta = ahora;
    }, 300);
    return () => window.clearInterval(t);
  }, []);

  // Clic en el botón iluminado = el usuario hizo lo que le pedimos.
  useEffect(() => {
    if (!(g.modo === 'paso' && slide.objetivo && slide.avanzaAlClic) || g.minimizada) return;
    const alClic = (e: MouseEvent) => {
      const el = objetivoElRef.current;
      if (el && e.target instanceof Node && el.contains(e.target)) window.setTimeout(avanzar, 400);
    };
    document.addEventListener('click', alClic, true);
    return () => document.removeEventListener('click', alClic, true);
  }, [g.modo, g.minimizada, slide, avanzar]);

  // ── Dibujo ─────────────────────────────────────────────────────────────────
  const resaltado = caja && (
    <div
      aria-hidden
      className="pointer-events-none fixed z-[200] rounded-lg ring-2 ring-primary animate-pulse"
      style={{
        top: caja.top - 6,
        left: caja.left - 6,
        width: caja.width + 12,
        height: caja.height + 12,
        boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)',
      }}
    />
  );

  const marca = `Paso ${pos.n} de ${pos.total}`;
  const ctxMapi = { modo: g.modo, idx, total: slides.length, aviso };
  const accion = accionDeMapi(slide, ctxMapi);

  // Mapi al lado del botón iluminado: arriba señalando hacia abajo, o abajo si no hay lugar.
  const mapiJuntoAlBoton = caja && (() => {
    const T = 56;
    const arriba = caja.top - T - 10 >= 8;
    const left = Math.min(Math.max(caja.left + caja.width / 2 - T / 2, 8), window.innerWidth - T - 8);
    return (
      <div className="pointer-events-none fixed z-[205]" style={{ left, top: arriba ? caja.top - T - 10 : caja.top + caja.height + 10, width: T, height: T }}>
        <MapiGuia accion="senala" className="h-full w-full" distintivo={arriba ? '👇' : '👆'} />
      </div>
    );
  })();

  // Bienvenida: ventana centrada.
  if (g.modo === 'bienvenida') {
    return (
      <div data-guia-escuela className="pointer-events-auto fixed inset-0 z-[210] flex items-center justify-center bg-black/50 p-4" {...noRobarFoco}>
        <div className="relative w-full max-w-md rounded-2xl border bg-background p-6 pt-14 shadow-2xl">
          <div className="absolute -top-16 left-1/2 -translate-x-1/2">
            <MapiGuia accion={accion} className="h-28 w-28" />
          </div>
          <Contenido slide={slide} />
          <Pie
            idx={idx}
            total={slides.length}
            etiquetaSiguiente={esUltima ? '¡Empecemos!' : 'Siguiente'}
            onAtras={retroceder}
            onSiguiente={avanzar}
            onSalir={salir}
          />
        </div>
      </div>
    );
  }

  // Minimizada: una píldora.
  if (g.minimizada) {
    return (
      <button
        type="button"
        data-guia-escuela
        {...noRobarFoco}
        onClick={() => guardarGuia({ ...g, minimizada: false })}
        className="pointer-events-auto fixed bottom-20 right-3 z-[210] inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-lg sm:right-4"
      >
        <Sparkles className="h-3.5 w-3.5" /> Guía · {marca} · Ver qué hacer
      </button>
    );
  }

  // Cierre del paso.
  if (g.modo === 'hecho') {
    const sig = siguientePendiente(lista, g.pasoId);
    return (
      <Tarjeta onMinimizar={() => guardarGuia({ ...g, minimizada: true })} onSalir={salir} etiqueta={marca} mapi="celebra">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10">
            <PartyPopper className="h-5 w-5 text-primary" />
          </div>
          <div>
            <p className="font-bold">¡Paso completado!</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {sig ? guia.hecho : '¡Terminaste la configuración de tu academia! Ya está lista para operar.'}
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-col gap-2">
          <Button size="sm" onClick={irAlSiguiente}>
            {sig ? <>Siguiente: {sig.title} <ArrowRight className="ml-1 h-4 w-4" /></> : 'Ir a mi panel'}
          </Button>
          <Button size="sm" variant="ghost" onClick={salir}>Quedarme aquí</Button>
        </div>
      </Tarjeta>
    );
  }

  // Paso en una pantalla que no es la suya: barra corta para volver.
  const rutaRequerida = slide.enRuta ?? (item ? rutaDe(item.href) : null);
  if (rutaRequerida && !estaEnRuta(pathname, rutaRequerida)) {
    return (
      <Tarjeta onMinimizar={() => guardarGuia({ ...g, minimizada: true })} onSalir={salir} etiqueta={marca} mapi="corre">
        <p className="text-sm font-semibold">{item?.title}</p>
        <p className="mt-1 text-sm text-muted-foreground">Este paso se hace en otra pantalla. Te llevo.</p>
        <Button size="sm" className="mt-3 w-full" onClick={() => navigate(slide.enRuta ?? item!.href)}>
          Llévame <ArrowRight className="ml-1 h-4 w-4" />
        </Button>
      </Tarjeta>
    );
  }

  return (
    <>
      {resaltado}
      {mapiJuntoAlBoton}
      <Tarjeta
        onMinimizar={() => guardarGuia({ ...g, minimizada: true })}
        onSalir={salir}
        etiqueta={marca}
        titulo={item?.title}
        mapi={caja && slide.objetivo && !aviso ? undefined : accion}
      >
        <Contenido slide={slide} />
        {slide.objetivo && !caja && (
          <p className="mt-2 rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
            ¿No ves el botón? Desplázate un poco hacia arriba o abajo; en cuanto aparezca lo ilumino.
          </p>
        )}
        {aviso && (
          <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
            Aún no lo veo terminado. Revisa que hayas guardado; si ya lo hiciste, espera unos segundos.
            {guia.sinDetectar && <span className="mt-1 block font-medium">{guia.sinDetectar}</span>}
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="outline" className="h-7" onClick={refrescar}>
                <RefreshCw className="mr-1 h-3 w-3" /> Revisar de nuevo
              </Button>
              <Button size="sm" variant="ghost" className="h-7" onClick={irAlSiguiente}>Saltar este paso</Button>
            </div>
          </div>
        )}
        <Pie
          idx={idx}
          total={slides.length}
          etiquetaSiguiente={esUltima ? 'Ya lo hice' : slide.avanzaAlClic && caja ? 'Ya lo pulsé' : 'Siguiente'}
          onAtras={retroceder}
          onSiguiente={avanzar}
        />
      </Tarjeta>
    </>
  );
}

function Tarjeta(props: {
  children: React.ReactNode;
  etiqueta: string;
  titulo?: string;
  mapi?: AccionMapi;
  onMinimizar: () => void;
  onSalir: () => void;
}) {
  return (
    <div
      data-guia-escuela
      {...noRobarFoco}
      className="pointer-events-auto fixed bottom-20 right-3 z-[210] w-[calc(100vw-1.5rem)] rounded-2xl border border-primary/20 bg-background shadow-2xl sm:right-4 sm:w-[20rem]"
    >
      {props.mapi && (
        <div className="absolute -top-12 right-14">
          <MapiGuia accion={props.mapi} className="h-14 w-14" />
        </div>
      )}
      <div className="flex items-center justify-between gap-2 rounded-t-2xl bg-primary px-3 py-1.5 text-primary-foreground">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-widest opacity-80">{props.etiqueta}</p>
          {props.titulo && <p className="truncate text-sm font-semibold">{props.titulo}</p>}
        </div>
        <div className="flex shrink-0 items-center">
          <button type="button" aria-label="Minimizar guía" onClick={props.onMinimizar} className="rounded p-1 hover:bg-white/15">
            <ChevronDown className="h-4 w-4" />
          </button>
          <button type="button" aria-label="Salir de la guía" onClick={props.onSalir} className="rounded p-1 hover:bg-white/15">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="max-h-[calc(100dvh-10rem)] overflow-y-auto p-3">{props.children}</div>
    </div>
  );
}

function Contenido({ slide }: { slide: DiapositivaGuia }) {
  return (
    <div>
      <h3 className="text-sm font-bold leading-snug">{slide.titulo}</h3>
      {slide.texto && <p className="mt-1.5 text-[13px] leading-snug text-muted-foreground">{slide.texto}</p>}
      {slide.pasos && (
        <ol className="mt-2 space-y-1.5">
          {slide.pasos.map((p, i) => (
            <li key={i} className="flex gap-2 text-[13px] leading-snug">
              <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">
                {i + 1}
              </span>
              <span className="text-muted-foreground">{p}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Pie(props: {
  idx: number;
  total: number;
  etiquetaSiguiente: string;
  onAtras: () => void;
  onSiguiente: () => void;
  /** Solo la bienvenida: las demás tarjetas ya traen la X en la cabecera. */
  onSalir?: () => void;
}) {
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between gap-2">
        <Button size="sm" variant="ghost" className="h-8 px-2" onClick={props.onAtras} disabled={props.idx === 0}>
          <ArrowLeft className="h-4 w-4" />
          <span className="sr-only">Atrás</span>
        </Button>
        <div className="flex gap-1" aria-hidden>
          {Array.from({ length: props.total }).map((_, i) => (
            <span key={i} className={`h-1.5 rounded-full transition-all ${i === props.idx ? 'w-4 bg-primary' : 'w-1.5 bg-primary/25'}`} />
          ))}
        </div>
        <Button size="sm" className="h-8" onClick={props.onSiguiente}>
          {props.etiquetaSiguiente} <Check className="ml-1 h-4 w-4" />
        </Button>
      </div>
      {props.onSalir && (
        <button type="button" onClick={props.onSalir} className="mt-2 w-full text-center text-xs text-muted-foreground underline-offset-2 hover:underline">
          Salir de la guía
        </button>
      )}
    </div>
  );
}
