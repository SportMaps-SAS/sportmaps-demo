/**
 * Menú V2 de la ESCUELA (school y school_admin) — spec
 * docs/specs/modulos-v2-definicion.md §1 y §2, decisión D-V2NAV (2026-12-18):
 * «Cobros + Entrenadores», como el lienzo.
 *
 *   Hoy · Deportistas · Entrenadores · Asistencia · Calendario · Cobros ·
 *   WhatsApp · Escuela · Configuración           (+ «Tu tienda» que ya añade
 *                                                  AppSidebar cuando aplica)
 *
 * Regla de esta primera entrega: REAGRUPA, no quita. Cada destino del menú
 * clásico sigue existiendo, ahora como hijo de un módulo (mañana, como pestaña
 * dentro de él). Una prueba (`navigation.escuelaV2.test.ts`) exige que el
 * conjunto de rutas del V2 sea el mismo que el del clásico, por rol y escenario.
 *
 * Cómo se conserva cada gate (addon, módulo del Super Admin, tienda): se toman
 * los MISMOS ítems del menú clásico (no se redeclaran), y al aplanar un padre
 * («Equipos y Planes», «Torneos»…) sus hijos heredan el `addon` y el
 * `moduleKey` del padre. Los filtros de `getNavigationByRole` y los de
 * `AppSidebar` (por `href`) corren DESPUÉS, igual que antes.
 *
 * Decisiones de ubicación que salen del lienzo y se pueden discutir:
 *   · «Entrenadores» del menú clásico (`/staff`) pasa a «Escuela › Personal»:
 *     el dueño mira a los profes en «Entrenadores» y administra a quién tiene
 *     en «Escuela».
 *   · «Planes» (`/offerings`) vive en Cobros (D-CASAS).
 *   · «Dotación» vive en Escuela (D-CASAS) y «QR de inscripción» en Deportistas
 *     (dentro de «Carnets, constancias y QR»).
 *   · Reportes (`/finances`, `/school-reports`, `/reporter-dashboard`): el
 *     lienzo los absorbe en «Hoy». Mientras «Hoy» no exista, `/finances` va en
 *     Cobros y los otros dos en Escuela, para no perder el acceso.
 */
import {
  BarChart3, Building, Calendar, ClipboardCheck, DollarSign, Home, MessageSquare, Settings, Users,
} from 'lucide-react';
import type { NavGroup, NavItem } from './navigation';

type Clave = string | readonly [href: string, titulo: string];

interface EntradaV2 {
  titulo: string;
  icono: NavItem['icon'];
  hijos: readonly Clave[];
}

const ENTRADAS: readonly EntradaV2[] = [
  { titulo: 'Hoy', icono: Home, hijos: [['/dashboard', 'Hoy']] },
  {
    titulo: 'Deportistas', icono: Users,
    hijos: [
      '/students', '/school/enrollment-intake', '/invitations', '/carnets-constancias', '/school/firmas',
    ],
  },
  {
    titulo: 'Entrenadores', icono: ClipboardCheck,
    hijos: [
      '/seguimiento-deportivo', '/seguimiento-deportivo?calificar=1', '/teams', '/school-sports',
      '/training-plans', '/school/routines', '/herramientas', '/informe-mensual', '/calificar-progreso',
    ],
  },
  {
    titulo: 'Asistencia', icono: BarChart3,
    hijos: ['/attendance-supervision', '/school/attendance-sheets', '/attendance-history', '/dashboard/polls'],
  },
  {
    titulo: 'Calendario', icono: Calendar,
    hijos: ['/calendar', '/school/tournaments', '/school/tournaments/nuevo-rapido', '/results'],
  },
  {
    titulo: 'Cobros', icono: DollarSign,
    hijos: [
      '/payments-automation', '/recepcion', '/school/plan-changes', '/offerings', '/memberships',
      '/finances', '/dinero', '/facturacion-electronica',
      // Con FINANZAS_V2 apagado, Contabilidad trae sus cinco pantallas sueltas.
      '/accounting', '/accounting/suppliers', '/accounting/payroll', '/accounting/reports', '/accounting/budget',
    ],
  },
  {
    titulo: 'WhatsApp', icono: MessageSquare,
    hijos: ['/whatsapp', '/payment-reminders', '/message-templates'],
  },
  {
    titulo: 'Escuela', icono: Building,
    hijos: [
      ['/staff', 'Personal'], '/branches', '/facilities', '/school/access-control', '/school/public-profile',
      '/school/equipment', '/school/dorsales', '/disponibilidad-medica', '/school-reports', '/reporter-dashboard', '/mi-plan',
    ],
  },
  { titulo: 'Configuración', icono: Settings, hijos: [['/settings', 'Configuración']] },
];

const hrefDe = (c: Clave) => (typeof c === 'string' ? c : c[0]);
const tituloDe = (c: Clave): string | undefined => (typeof c === 'string' ? undefined : c[1]);

/**
 * Aplana los menús clásicos a hojas con `href`. Un padre sin `href` reparte su
 * `addon`, `hideIfAddon`, `moduleKey` y `anyModuleKeys` a sus hijos, que no los
 * traían propios (el filtro corría sobre el padre).
 */
function hojas(items: readonly NavItem[], padre?: NavItem): NavItem[] {
  return items.flatMap((item) => {
    const heredado: NavItem = padre
      ? {
          ...item,
          addon: item.addon ?? padre.addon,
          hideIfAddon: item.hideIfAddon ?? padre.hideIfAddon,
          moduleKey: item.moduleKey ?? padre.moduleKey,
          anyModuleKeys: item.anyModuleKeys ?? padre.anyModuleKeys,
          requiresStore: item.requiresStore ?? padre.requiresStore,
        }
      : item;
    if (heredado.submenu && !heredado.href) return hojas(heredado.submenu, heredado);
    return [heredado];
  });
}

/**
 * Convierte los grupos clásicos de la escuela (SIN filtrar todavía) en el menú V2.
 * Lo que el V2 no ubica no se pierde: cae al final de «Escuela».
 */
export function menuEscuelaV2(clasicos: readonly NavGroup[]): NavGroup[] {
  const porHref = new Map<string, NavItem>();
  for (const h of hojas(clasicos.flatMap((g) => g.items))) {
    if (h.href && !porHref.has(h.href)) porHref.set(h.href, h);
  }

  const reclamadas = new Set<string>();
  const items: NavItem[] = [];

  for (const e of ENTRADAS) {
    const hijos: NavItem[] = [];
    for (const c of e.hijos) {
      const h = porHref.get(hrefDe(c));
      if (!h) continue;
      reclamadas.add(hrefDe(c));
      const titulo = tituloDe(c);
      hijos.push(titulo ? { ...h, title: titulo } : h);
    }
    if (e.titulo === 'Escuela') {
      for (const [href, h] of porHref) if (!reclamadas.has(href) && !ENTRADAS.some((x) => x.hijos.some((c) => hrefDe(c) === href))) {
        reclamadas.add(href);
        hijos.push(h);
      }
    }
    if (hijos.length === 0) continue;
    // Una sola hoja = enlace directo (Hoy, Configuración).
    if (hijos.length === 1 && e.hijos.length === 1) {
      items.push({ ...hijos[0], icon: e.icono });
    } else {
      items.push({ title: e.titulo, icon: e.icono, submenu: hijos });
    }
  }

  return [{ title: 'Principal', items }];
}
