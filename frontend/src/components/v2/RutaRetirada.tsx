import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { destinoRetirada } from '@/lib/v2/retiradas';

/**
 * V2 · Ola A: envuelve el `element` de una ruta retirada. Con `VITE_V2A_RETIRAR`
 * activo redirige (replace) al destino de `lib/v2/retiradas.ts`, conservando la
 * `?query`; con 'false' muestra la pantalla de siempre.
 */
export function RutaRetirada({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  const destino = destinoRetirada(pathname);
  if (destino !== null) return <Navigate to={destino + search} replace />;
  return <>{children}</>;
}
