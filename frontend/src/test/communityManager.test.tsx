// ============================================================================
// Rol community_manager (CM): solo Comunicación.
// Spec: docs/specs/community-manager-y-metricas-meta.md §2.1 y §2.4.
//
// Ocultar no es seguridad (el BFF y la RLS son el gate real), pero si el menú o
// una ruta le abren a la CM cobros o deportistas, es una regresión.
// ============================================================================
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { getNavigationByRole } from '@/config/navigation';
import { getRoutePermission } from '@/config/routePermissions';
import { roleForNavigation } from '@/lib/navigationRole';
import {
  PESTANAS_WHATSAPP, esCommunityManager, pestanaWhatsAppInicial, pestanasWhatsAppVisibles,
} from '@/lib/communityManager';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { useAuth } from '@/contexts/AuthContext';
import { useSchoolContext } from '@/hooks/useSchoolContext';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('@/hooks/useSchoolContext', () => ({ useSchoolContext: vi.fn() }));

const APP_TSX = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');

/** allowedRoles del <ProtectedRoute> que envuelve `<Route path="ruta">` en App.tsx (null si no tiene). */
function rolesDeRutaEnApp(ruta: string): string[] | null {
  const i = APP_TSX.indexOf(`path="${ruta}" element={`);
  if (i < 0) throw new Error(`App.tsx no declara la ruta ${ruta}`);
  const tramo = APP_TSX.slice(i, i + 400);
  const fin = tramo.indexOf('<Route ', 10);
  const propio = fin > 0 ? tramo.slice(0, fin) : tramo;
  const m = propio.match(/allowedRoles=\{\[([^\]]*)\]\}/);
  if (!m) return null;
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

// Rutas de plata, deportistas, operación y configuración: la CM no entra.
const RUTAS_PROHIBIDAS = [
  'students', 'finances', 'payments-automation', 'payment-reminders', 'message-templates',
  'school-config', 'attendance-supervision', 'staff', 'invitations', 'estado-cuenta',
  'accounting', 'facturacion-electronica', 'offerings',
];

describe('menú de la community manager', () => {
  it('un solo grupo «Comunicación» con WhatsApp y Anuncios, nada más', () => {
    const grupos = getNavigationByRole('community_manager');
    expect(grupos.map((g) => g.title)).toEqual(['Comunicación']);
    expect(grupos[0].items.map((i) => i.href)).toEqual(['/whatsapp', '/announcements']);
  });

  it('sin cobros, deportistas, asistencia, configuración de escuela, usuarios ni recordatorios', () => {
    const hrefs = getNavigationByRole('community_manager').flatMap((g) => g.items.map((i) => i.href));
    for (const prohibida of ['/finances', '/payments-automation', '/students', '/attendance-supervision',
      '/school-config', '/staff', '/invitations', '/message-templates', '/payment-reminders', '/accounting']) {
      expect(hrefs).not.toContain(prohibida);
    }
  });

  it('su membresía decide el menú (no cae al de la escuela ni al genérico)', () => {
    expect(roleForNavigation('community_manager', 'community_manager')).toBe('community_manager');
    expect(roleForNavigation('community_manager', null)).toBe('community_manager');
  });
});

describe('rutas de la community manager (App.tsx + routePermissions)', () => {
  it('entra a /whatsapp', () => {
    expect(rolesDeRutaEnApp('whatsapp')).toContain('community_manager');
    expect(getRoutePermission('/whatsapp')?.allowedRoles).toContain('community_manager');
  });

  it('/announcements no tiene guarda de rol en App.tsx y routePermissions la incluye', () => {
    expect(rolesDeRutaEnApp('announcements')).toBeNull();
    expect(getRoutePermission('/announcements')?.allowedRoles).toContain('community_manager');
  });

  it.each(RUTAS_PROHIBIDAS)('/%s: guardada y sin community_manager', (ruta) => {
    const roles = rolesDeRutaEnApp(ruta);
    expect(roles, `${ruta} debería tener allowedRoles`).not.toBeNull();
    expect(roles).not.toContain('community_manager');
    const permiso = getRoutePermission(`/${ruta}`);
    if (permiso?.allowedRoles) expect(permiso.allowedRoles).not.toContain('community_manager');
  });
});

describe('ProtectedRoute con una community manager', () => {
  const renderComoCM = (allowedRoles: Parameters<typeof ProtectedRoute>[0]['allowedRoles']) => {
    (useAuth as any).mockReturnValue({ loading: false, user: { id: 'cm1' }, profile: { role: 'community_manager' } });
    (useSchoolContext as any).mockReturnValue({
      loading: false, onboardingStatus: 'completed', currentUserRole: 'community_manager', schoolId: 's1',
    });
    return render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ProtectedRoute allowedRoles={allowedRoles}><div>Contenido</div></ProtectedRoute>} />
          <Route path="/unauthorized" element={<div>Unauthorized Page</div>} />
        </Routes>
      </MemoryRouter>,
    );
  };

  it.each(['students', 'finances', 'payments-automation', 'school-config'])(
    'rebota de /%s (su membresía no cuenta como administración)', (ruta) => {
      renderComoCM(rolesDeRutaEnApp(ruta) as any);
      expect(screen.getByText('Unauthorized Page')).toBeInTheDocument();
    });

  it('entra a /whatsapp', () => {
    renderComoCM(rolesDeRutaEnApp('whatsapp') as any);
    expect(screen.getByText('Contenido')).toBeInTheDocument();
  });
});

describe('pestañas de WhatsApp', () => {
  it('la CM ve Conversaciones, Plantillas, Campañas, Anuncios, Métricas, Métricas de Meta y Horarios', () => {
    expect([...pestanasWhatsAppVisibles(true)]).toEqual(
      ['conversaciones', 'plantillas', 'campanas', 'anuncios', 'metricas', 'meta', 'horarios']);
  });

  it('la CM no ve Resumen, Bandeja, Seguimiento, Clases de cortesía, Precios ni Configuración', () => {
    const visibles = pestanasWhatsAppVisibles(true);
    for (const p of ['resumen', 'bandeja', 'seguimiento', 'cortesias', 'precios', 'config'] as const) {
      expect(visibles).not.toContain(p);
    }
  });

  it('la escuela sigue viendo todas', () => {
    expect([...pestanasWhatsAppVisibles(false)]).toEqual([...PESTANAS_WHATSAPP]);
  });

  it('pestaña inicial: Conversaciones para la CM; ?tab= solo si le es visible', () => {
    expect(pestanaWhatsAppInicial(true, null, false)).toBe('conversaciones');
    expect(pestanaWhatsAppInicial(true, 'bandeja', false)).toBe('conversaciones');
    expect(pestanaWhatsAppInicial(true, 'config', false)).toBe('conversaciones');
    expect(pestanaWhatsAppInicial(true, 'campanas', false)).toBe('campanas');
    expect(pestanaWhatsAppInicial(true, 'meta', false)).toBe('meta');
    expect(pestanaWhatsAppInicial(false, 'meta', false)).toBe('meta');
    expect(pestanaWhatsAppInicial(false, null, false)).toBe('resumen');
    expect(pestanaWhatsAppInicial(false, null, true)).toBe('conversaciones');
    expect(pestanaWhatsAppInicial(false, 'bandeja', false)).toBe('bandeja');
  });

  it('es CM según la membresía de la escuela activa; sin membresía, según el perfil', () => {
    expect(esCommunityManager('community_manager', 'community_manager')).toBe(true);
    expect(esCommunityManager('owner', 'community_manager')).toBe(false);
    expect(esCommunityManager(null, 'community_manager')).toBe(true);
    expect(esCommunityManager(null, 'school')).toBe(false);
  });
});
