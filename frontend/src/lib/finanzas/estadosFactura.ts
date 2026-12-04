/**
 * Mapa ÚNICO estado de factura → frase humana (spec finanzas-v2-front §2.8).
 * Nunca devuelve el código crudo como texto visible: un estado desconocido cae a
 * «Estado en revisión» y el código solo viaja en `codigo` (para el `title`).
 */
export type TonoFactura = 'verde' | 'azul' | 'neutro' | 'rojo' | 'gris';

export interface EstadoFacturaInfo {
  /** Código original (para `title`/depuración; NO es texto para el dueño). */
  codigo: string;
  /** Frase corta: «Factura enviada a la DIAN». */
  frase: string;
  /** Qué le dice al dueño. */
  detalle: string;
  tono: TonoFactura;
  /** Acción sugerida (verbo en tuteo) o null si no hay nada que hacer. */
  accion: string | null;
  /** Clases de Tailwind para la insignia (claro y oscuro). */
  clases: string;
}

export const CLASES_TONO_FACTURA: Record<TonoFactura, string> = {
  verde: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  azul: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  neutro: 'border-dashed border-muted-foreground/50 bg-transparent text-muted-foreground',
  rojo: 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300',
  gris: 'border-muted-foreground/30 bg-muted text-muted-foreground',
};

type Base = Omit<EstadoFacturaInfo, 'codigo' | 'clases'>;

const MAPA: Record<string, Base> = {
  accepted: {
    frase: 'Factura validada por la DIAN',
    detalle: 'Ya es un documento legal.',
    tono: 'verde',
    accion: null,
  },
  sent: {
    frase: 'Factura enviada a la DIAN',
    detalle: 'Falta la validación, suele tardar unos minutos. Todavía no se puede corregir.',
    tono: 'azul',
    accion: 'Espera unos minutos y revisa de nuevo.',
  },
  queued: {
    frase: 'Factura por enviar',
    detalle: 'Aún no salió; puedes reintentar sin costo.',
    tono: 'neutro',
    accion: 'Reintenta el envío.',
  },
  rejected: {
    frase: 'La DIAN rechazó la factura — corrige los datos y reintenta',
    detalle: 'Corrige el dato que se indica y vuelve a emitirla.',
    tono: 'rojo',
    accion: 'Corrige los datos y reintenta.',
  },
  draft: {
    frase: 'Borrador',
    detalle: 'Está lista pero no se ha enviado.',
    tono: 'gris',
    accion: 'Envíala cuando esté lista.',
  },
  void: {
    frase: 'Factura anulada',
    detalle: 'Se corrigió con una nota crédito; el número ya quedó usado.',
    tono: 'gris',
    accion: null,
  },
};

const DESCONOCIDO: Base = {
  frase: 'Estado en revisión',
  detalle: 'Escríbenos si no cambia.',
  tono: 'gris',
  accion: 'Escríbenos si no cambia.',
};

export function estadoFactura(status: string | null | undefined): EstadoFacturaInfo {
  const codigo = String(status ?? '').trim();
  const base = MAPA[codigo.toLowerCase()] ?? DESCONOCIDO;
  return { ...base, codigo, clases: CLASES_TONO_FACTURA[base.tono] };
}

/** Códigos que el mapa conoce (para tests y filtros). */
export const ESTADOS_FACTURA_CONOCIDOS = Object.keys(MAPA);
