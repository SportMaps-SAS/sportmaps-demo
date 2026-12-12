// ============================================================================
// Guía paso a paso del checklist de la academia («Pon a andar tu academia»).
// TEMPORAL: vive hasta que el panel pase a V2. Es autocontenida a propósito:
// el contenido está aquí, la interfaz en components/onboarding/GuiaEscuela.tsx,
// y lo único que toca el resto de la app es el clic del checklist
// (iniciarGuiaEscuela) y el montaje en AuthLayout. Para quitarla, borrar estos
// dos archivos y esas dos líneas.
//
// Sin React ni red, para poder probarla. Los botones se encuentran por su TEXTO
// (no por data-tour) para no tocar páginas de 3.000 líneas; si un texto cambia,
// la guía sigue funcionando y solo pierde el resaltado.
// ============================================================================
import type { ChecklistItem } from './onboardingChecklists';

export interface ObjetivoGuia {
  /** Expresión regular (sin barras, sin distinguir mayúsculas) contra el texto del elemento. */
  texto: string;
  /** 'boton' = botones, enlaces y pestañas (default). 'titulo' = encabezados y etiquetas. */
  tipo?: 'boton' | 'titulo';
}

export interface DiapositivaGuia {
  titulo: string;
  texto?: string;
  /** Lista corta y numerada: «haz esto, luego esto». */
  pasos?: string[];
  /** Elemento que se ilumina en pantalla. */
  objetivo?: ObjetivoGuia;
  /** Si es true, hacer clic en el objetivo avanza solo a la siguiente diapositiva. */
  avanzaAlClic?: boolean;
  /** Ruta (prefijo) donde se muestra esta diapositiva; por defecto la del paso. */
  enRuta?: string;
}

export interface GuiaPaso {
  /** Texto del cierre cuando el paso queda hecho. */
  hecho: string;
  /** Pista extra cuando el usuario dice «ya lo hice» y la base todavía no lo ve. */
  sinDetectar?: string;
  diapositivas: DiapositivaGuia[];
}

export const BIENVENIDA: DiapositivaGuia[] = [
  {
    titulo: '¡Bienvenido a SportMaps! 👋',
    texto:
      'Vamos a dejar tu academia lista para cobrar. Son 6 pasos cortos y yo te acompaño en cada uno, '
      + 'diciéndote exactamente dónde hacer clic. Tardas unos 10 minutos.',
  },
  {
    titulo: 'Así funciona esta guía',
    pasos: [
      'Te marco con un recuadro iluminado el botón donde tienes que hacer clic.',
      'Si te pierdes, esta ventana te explica qué hacer, sin términos raros.',
      'Cuando termines un paso, yo me doy cuenta solo y te llevo al siguiente.',
      'Puedes salir cuando quieras y retomar desde el panel.',
    ],
  },
  {
    titulo: 'Esto es lo que vamos a hacer',
    pasos: [
      'Crear tu plan: cuánto cobras cada mes.',
      'Registrar a tu primer deportista.',
      'Ver el primer cobro, tal como lo ve la familia.',
      'Decirles cómo pagarte (Nequi, Bre-B o banco).',
      'Invitar a las familias.',
      'Invitar a tu entrenador.',
    ],
  },
];

export const GUIAS: Record<string, GuiaPaso> = {
  create_plan: {
    hecho: '¡Ya tienes tu primer plan! Ahora sí podemos inscribir a alguien.',
    diapositivas: [
      {
        titulo: 'Primero: ¿qué les vas a cobrar?',
        texto:
          'Un plan es el precio mensual de tu academia. Por ejemplo: «Mensualidad Fútbol — $80.000». '
          + 'Empieza con uno solo; si después tienes grupos con otros precios, creas más.',
      },
      {
        titulo: 'Pulsa el botón iluminado',
        texto: 'Se abrirá una ventana para llenar los datos del plan.',
        objetivo: { texto: 'nuevo plan|crear primer plan|nuevo equipo|crear equipo|crear primer|nuevo grupo|agregar equipo' },
        avanzaAlClic: true,
      },
      {
        titulo: 'Llena la ventana',
        pasos: [
          'Nombre: cómo lo verán las familias. Ej: «Mensualidad Fútbol».',
          'Precio: cuánto cobras cada mes. Escribe solo números.',
          'Lo demás déjalo como está; lo puedes cambiar después.',
        ],
      },
      {
        titulo: 'Guarda tu plan',
        texto:
          'Pulsa el botón iluminado. Si está apagado, falta algún dato obligatorio (los que tienen *). '
          + 'Yo me daré cuenta cuando quede creado.',
        objetivo: { texto: 'crear plan' },
      },
    ],
  },

  add_student: {
    hecho: '¡Tu primer deportista ya está registrado! Su cobro del mes se crea solo.',
    sinDetectar: 'Si lo guardaste sin plan (sobre todo si es adulto), edítalo con el lápiz y asígnale el plan: con plan asignado sí lo cuento.',
    diapositivas: [
      {
        titulo: 'Ahora registra a quien entrena',
        texto:
          'Un deportista es cada niño, niña o adulto que entrena en tu academia. Si es menor de edad, '
          + 'también guardas los datos de su papá, mamá o acudiente: es a quien le llega el cobro.',
      },
      {
        titulo: 'Pulsa «Agregar Atleta»',
        texto: 'Se abrirá un formulario con sus datos.',
        objetivo: { texto: 'agregar atleta' },
        avanzaAlClic: true,
      },
      {
        titulo: 'Datos del deportista',
        pasos: [
          'Nombre completo: es lo único obligatorio (*).',
          'Documento y fecha de nacimiento: ayudan a no duplicarlo, pero los puedes completar luego.',
          'Si es menor de edad: escribe el correo y el teléfono del acudiente. Ahí llegará la invitación.',
        ],
      },
      {
        titulo: 'Lo más importante: asígnale el plan',
        texto:
          'Busca el campo «Plan» y elige el que creaste en el paso anterior. Con un plan asignado, '
          + 'SportMaps crea el cobro mensual solo; no tienes que hacer nada más.',
      },
      {
        titulo: 'Guarda',
        texto:
          'Pulsa el botón de guardar al final de la ventana. Yo me daré cuenta cuando el deportista quede registrado.',
      },
    ],
  },

  see_charge: {
    hecho: '¡Listo! Ya sabes dónde ver lo que cobras. Falta decirles a las familias cómo pagarte.',
    diapositivas: [
      {
        titulo: 'Aquí ves lo que le cobras a cada familia',
        texto:
          'Cuando asignaste el plan, SportMaps creó solo el cobro del mes. Vamos a mirarlo tal como lo ve la familia.',
      },
      {
        titulo: 'Esta pestaña es la importante',
        texto: 'Muestra todos tus cobros: de quién es cada uno, cuánto es y si ya lo pagaron.',
        objetivo: { texto: '^cobros$' },
      },
      {
        titulo: 'Cómo leer la tabla',
        pasos: [
          'Cada fila es un cobro de un deportista.',
          '«Pendiente» = aún no paga. «Pagado» = ya pagó. «Vencido» = se pasó la fecha.',
          'Si la tabla sale vacía, tu deportista no tiene plan: vuelve al paso 2, edítalo (el lápiz) y asígnale uno.',
        ],
      },
      {
        titulo: 'Cuando una familia te pague',
        texto:
          'Si te pagan en efectivo o por transferencia, aquí registras ese pago y el cobro pasa a «Pagado». '
          + 'Mira el botón iluminado; solo estás mirando, no pasa nada si no lo pulsas.',
        objetivo: { texto: 'registrar pago|cobros y pagos' },
      },
    ],
  },

  payment_method: {
    hecho: '¡Perfecto! Las familias ya saben a dónde pagarte.',
    diapositivas: [
      {
        titulo: 'Dile a las familias dónde pagarte',
        texto:
          'Para pagar, una familia necesita saber a dónde enviar la plata: Nequi, Bre-B o una cuenta bancaria. '
          + 'Con configurar uno solo ya basta.',
      },
      {
        titulo: 'Esta es la tarjeta',
        texto: 'Baja hasta la tarjeta iluminada. Lo que escribas aquí lo verá cada acudiente cuando vaya a pagar.',
        objetivo: { texto: 'datos de pago para transferencia', tipo: 'titulo' },
      },
      {
        titulo: 'Llena tus datos',
        pasos: [
          'Nombre del banco: escribe «Nequi», «Bancolombia», etc.',
          'Tipo de cuenta: Ahorros, Corriente o «Billetera digital» (para Nequi).',
          'Número de cuenta o de celular, y el nombre del titular si te lo pide.',
        ],
      },
      {
        titulo: 'Guarda los cambios',
        texto: 'Pulsa el botón iluminado. Si no guardas, no queda nada. Yo me daré cuenta cuando esté listo.',
        objetivo: { texto: 'guardar cambios' },
      },
    ],
  },

  invite_families: {
    hecho: '¡Invitación enviada! Cuando la familia entre, verá a su deportista y su cobro.',
    diapositivas: [
      {
        titulo: 'Invita a las familias',
        texto:
          'Para que cada acudiente vea a su deportista y sus cobros, y pueda pagar desde el celular, necesita una cuenta. '
          + 'Tú solo le mandas una invitación; él o ella crea la cuenta.',
      },
      {
        titulo: 'Pulsa «Invitar» en un deportista',
        texto: 'Cada fila tiene su botón «Invitar». Pulsa el iluminado; la invitación ya viene con sus datos puestos.',
        objetivo: { texto: '^invitar$' },
        avanzaAlClic: true,
      },
      {
        titulo: 'Revisa y envía la invitación',
        enRuta: '/invitations',
        pasos: [
          'Verifica que el correo o el celular del acudiente estén bien escritos.',
          'Pulsa el botón de abajo para crear y enviar la invitación.',
          'A la familia le llega un enlace para crear su cuenta.',
        ],
      },
    ],
  },

  invite_staff: {
    hecho: '¡Tu entrenador ya está invitado! Podrá tomar la asistencia desde su celular.',
    diapositivas: [
      {
        titulo: 'Invita a tu entrenador',
        texto:
          'El entrenador toma la asistencia desde su celular, así tú no tienes que hacerlo. '
          + 'Solo necesitas su nombre y su correo.',
      },
      {
        titulo: 'Pulsa «Contratar Entrenador»',
        texto: 'Se abrirá una ventana con sus datos.',
        objetivo: { texto: 'contratar entrenador' },
        avanzaAlClic: true,
      },
      {
        titulo: 'Llena sus datos',
        pasos: [
          'Nombre completo y correo electrónico (obligatorios).',
          'Deportes que dicta: elige al menos uno.',
          'Si ves la opción de enviar invitación, déjala marcada para que le llegue el correo.',
        ],
      },
      {
        titulo: 'Guarda',
        texto: 'Pulsa el botón iluminado. Yo me daré cuenta cuando el entrenador quede creado.',
        objetivo: { texto: 'contratar entrenador' },
      },
    ],
  },
};

// ── Lógica pura ──────────────────────────────────────────────────────────────

export type AccionMapi = 'saluda' | 'senala' | 'escribe' | 'celebra' | 'espera' | 'corre' | 'explica';

/**
 * Qué hace Mapi en cada momento de la guía, para que se vea viva y diga algo con
 * el cuerpo: saluda al empezar, señala el botón, escribe cuando hay que llenar
 * un formulario, espera si falta algo y celebra al cerrar el paso.
 */
export function accionDeMapi(
  slide: DiapositivaGuia,
  ctx: { modo: 'bienvenida' | 'paso' | 'hecho'; idx: number; total: number; aviso?: boolean; fueraDePantalla?: boolean },
): AccionMapi {
  if (ctx.modo === 'hecho') return 'celebra';
  if (ctx.aviso) return 'espera';
  if (ctx.fueraDePantalla) return 'corre';
  if (ctx.modo === 'bienvenida') {
    if (ctx.idx === 0) return 'saluda';
    if (ctx.idx === ctx.total - 1) return 'corre';
    return 'explica';
  }
  if (slide.objetivo) return 'senala';
  if (slide.pasos) return 'escribe';
  return 'explica';
}

/** Ruta sin query: '/payments-automation?tab=config' → '/payments-automation'. */
export function rutaDe(href: string): string {
  return href.split('?')[0].split('#')[0] || '/';
}

/** ¿`pathname` está dentro de `ruta` (igual o subruta)? */
export function estaEnRuta(pathname: string, ruta: string): boolean {
  const base = rutaDe(ruta).replace(/\/+$/, '') || '/';
  if (base === '/') return pathname === '/';
  return pathname === base || pathname.startsWith(base + '/');
}

/**
 * Siguiente paso por hacer después de `actualId`: el primero pendiente que viene
 * detrás y, si no hay, el primero pendiente de toda la lista. null si no queda ninguno.
 */
export function siguientePendiente(items: ChecklistItem[], actualId: string): ChecklistItem | null {
  const i = items.findIndex((x) => x.id === actualId);
  const detras = items.slice(i + 1).find((x) => !x.completed);
  if (detras) return detras;
  return items.find((x) => x.id !== actualId && !x.completed) ?? null;
}

/** Texto del botón y marcador «Paso N de M» (N se cuenta sobre la lista completa). */
export function posicionDelPaso(items: ChecklistItem[], id: string): { n: number; total: number } {
  const i = items.findIndex((x) => x.id === id);
  return { n: i + 1, total: items.length };
}

// ── Estado guardado (localStorage) ───────────────────────────────────────────
// Comodidad del dispositivo, no dato de negocio: sin storage la guía simplemente
// no se retoma al recargar.

export interface EstadoGuia {
  /** 'bienvenida' = las 3 diapositivas de inicio; 'paso' = las del paso; 'hecho' = cierre del paso. */
  modo: 'bienvenida' | 'paso' | 'hecho';
  pasoId: string;
  slide: number;
  minimizada: boolean;
}

export const GUIA_KEY = 'sm_guia_escuela_v1';
export const GUIA_EVENTO = 'sm-guia-escuela';
const BIENVENIDA_KEY = 'sm_guia_escuela_bienvenida_vista';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function leerGuiaCruda(storage: StorageLike | null = defaultStorage()): string | null {
  try {
    return storage?.getItem(GUIA_KEY) ?? null;
  } catch {
    return null;
  }
}

export function parsearGuia(raw: string | null): EstadoGuia | null {
  if (!raw) return null;
  try {
    const e = JSON.parse(raw) as Partial<EstadoGuia>;
    if (!e || typeof e.pasoId !== 'string') return null;
    if (e.modo !== 'bienvenida' && e.modo !== 'paso' && e.modo !== 'hecho') return null;
    return {
      modo: e.modo,
      pasoId: e.pasoId,
      slide: Number.isInteger(e.slide) && (e.slide as number) >= 0 ? (e.slide as number) : 0,
      minimizada: e.minimizada === true,
    };
  } catch {
    return null;
  }
}

function avisar() {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(GUIA_EVENTO));
  } catch {
    /* ignorar */
  }
}

export function guardarGuia(estado: EstadoGuia | null, storage: StorageLike | null = defaultStorage()): void {
  try {
    if (estado) storage?.setItem(GUIA_KEY, JSON.stringify(estado));
    else storage?.removeItem(GUIA_KEY);
  } catch {
    /* sin storage: la guía vive solo mientras no se recargue */
  }
  avisar();
}

export function bienvenidaVista(storage: StorageLike | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(BIENVENIDA_KEY) === '1';
  } catch {
    return false;
  }
}

export function marcarBienvenidaVista(storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(BIENVENIDA_KEY, '1');
  } catch {
    /* ignorar */
  }
}

/**
 * Arranca la guía en un paso. La primera vez en el dispositivo empieza por la
 * bienvenida; después va directo al paso. Lo llama el clic del checklist.
 */
export function iniciarGuiaEscuela(pasoId: string, storage: StorageLike | null = defaultStorage()): void {
  if (!GUIAS[pasoId]) return; // paso sin guía (p. ej. «Registrar Academia»): sigue como antes
  guardarGuia(
    { modo: bienvenidaVista(storage) ? 'paso' : 'bienvenida', pasoId, slide: 0, minimizada: false },
    storage,
  );
}
