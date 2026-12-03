// ============================================================================
// Rol de escuela «Community manager» (community_manager): maneja SOLO
// Comunicación. Spec: docs/specs/community-manager-y-metricas-meta.md §2.
//
// Ocultar no es seguridad: la RLS y el BFF (gate `puedeComunicar`) deciden. Esto
// solo evita mostrarle pantallas que de todos modos le responderían 403.
// ============================================================================

export const ROL_COMMUNITY_MANAGER = 'community_manager' as const;

/** Etiqueta visible del rol. */
export const ETIQUETA_COMMUNITY_MANAGER = 'Community manager';

/** Descripción del rol al invitar. */
export const DESCRIPCION_COMMUNITY_MANAGER =
  'Solo Comunicación: WhatsApp, campañas y anuncios. No ve cobros, deportistas ni configuración.';

/** A dónde cae al iniciar sesión / al abrir el dashboard. */
export const INICIO_COMMUNITY_MANAGER = '/whatsapp';

/**
 * ¿Está usando la escuela activa como community manager?
 * Manda la membresía de la escuela activa: si en ESTA escuela es dueño o admin,
 * no es CM aquí aunque su perfil diga community_manager. Sin escuela activa,
 * vale el rol del perfil.
 */
export function esCommunityManager(
  membershipRole: string | null | undefined,
  profileRole: string | null | undefined,
): boolean {
  if (membershipRole) return membershipRole === ROL_COMMUNITY_MANAGER;
  return profileRole === ROL_COMMUNITY_MANAGER;
}

/** Todas las pestañas de WhatsApp, en el orden en que se muestran. */
export const PESTANAS_WHATSAPP = [
  'resumen', 'conversaciones', 'bandeja', 'seguimiento', 'cortesias', 'plantillas',
  'campanas', 'anuncios', 'precios', 'metricas', 'meta', 'horarios', 'config',
] as const;
export type PestanaWhatsApp = (typeof PESTANAS_WHATSAPP)[number];

/**
 * Lo que ve la CM (spec §2.1). Fuera: Resumen (costo del canal), Bandeja
 * (comprobantes), Seguimiento y Clases de cortesía (estados de pago y datos de
 * menores, D-CM5), Precios (valores de cobro, D-CM2) y Configuración.
 */
export const PESTANAS_WHATSAPP_CM: readonly PestanaWhatsApp[] = [
  'conversaciones', 'plantillas', 'campanas', 'anuncios', 'metricas', 'meta', 'horarios',
];

export function pestanasWhatsAppVisibles(esCM: boolean): readonly PestanaWhatsApp[] {
  return esCM ? PESTANAS_WHATSAPP_CM : PESTANAS_WHATSAPP;
}

/**
 * Pestaña con la que abre /whatsapp. `?tab=` solo se respeta si esa pestaña es
 * visible para el rol; si no, la de siempre (Resumen para la escuela,
 * Conversaciones para la CM).
 */
export function pestanaWhatsAppInicial(
  esCM: boolean,
  tabDeUrl: string | null | undefined,
  hayConversacion: boolean,
): PestanaWhatsApp {
  const visibles = pestanasWhatsAppVisibles(esCM);
  if (tabDeUrl && (visibles as readonly string[]).includes(tabDeUrl)) return tabDeUrl as PestanaWhatsApp;
  if (hayConversacion || esCM) return 'conversaciones';
  return 'resumen';
}

/** Texto con el que se muestra a la CM un comprobante de pago en el buzón. */
export const TEXTO_COMPROBANTE_OCULTO = '📎 Comprobante (lo revisa la escuela)';
