import { useEffect, useState } from 'react';

const QUERY = '(max-width: 767px)';

function leer(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') return window.matchMedia(QUERY).matches;
  return window.innerWidth < 768;
}

/** ¿Pantalla bajo el breakpoint `md` (768 px)? Síncrono en el primer render (sin parpadeo tabla→tarjetas). */
export function useBajoMd(): boolean {
  const [bajo, setBajo] = useState<boolean>(leer);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(QUERY);
    const alCambiar = () => setBajo(mql.matches);
    alCambiar();
    mql.addEventListener?.('change', alCambiar);
    return () => mql.removeEventListener?.('change', alCambiar);
  }, []);
  return bajo;
}
