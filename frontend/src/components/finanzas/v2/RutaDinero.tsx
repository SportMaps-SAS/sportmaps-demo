import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { FINANZAS_V2 } from '@/lib/feature-flags';
import { destinoDinero } from '@/lib/finanzas/dineroTabs';

/**
 * Envuelve el `element` de las rutas /accounting*. Con FINANZAS_V2 activo redirige
 * (replace) a /dinero?tab=… conservando la query; con `VITE_FINANZAS_V2=false`
 * muestra la pantalla de siempre.
 */
export function RutaDinero({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  const destino = FINANZAS_V2 ? destinoDinero(pathname, search) : null;
  if (destino !== null) return <Navigate to={destino} replace />;
  return <>{children}</>;
}

export default RutaDinero;
