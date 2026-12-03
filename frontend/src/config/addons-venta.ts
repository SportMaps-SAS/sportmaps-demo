/**
 * Qué addons se OFRECEN hoy (venta), aparte de cuáles EXISTEN (`ADDONS` en
 * `saas-plans.ts`, que se mantiene idéntico al de la landing pública).
 *
 * `nutrition` se vendía ($49.000/mes, «planes personalizados por atleta») pero
 * activarlo no hacía nada: la única pantalla era el mock `/nutrition`. Sale de la
 * venta hasta que F3 del spec `docs/specs/seguimiento-integral-nutricion-bienestar.md`
 * esté vivo (D-SI-14). NO se borra de la base ni a las escuelas que lo tengan:
 * la clave sigue en el CHECK de `school_addons` y en `v_school_entitlements`.
 *
 * Flag `VITE_ADDON_NUTRICION_VENTA`: por defecto OCULTO. Solo con 'true' vuelve
 * a ofrecerse. Se evalúa en cada llamada (las pruebas cambian el env).
 */
import type { AddonKey } from './saas-plans';

/** Addons fuera de la venta, cada uno con su flag de reversa. */
const FLAG_VENTA: Partial<Record<AddonKey, () => string | undefined>> = {
  nutrition: () => import.meta.env.VITE_ADDON_NUTRICION_VENTA,
};

/** ¿Se puede ofrecer/activar este addon hoy? */
export function addonEnVenta(key: string): boolean {
  const flag = FLAG_VENTA[key as AddonKey];
  if (!flag) return true;
  return flag() === 'true';
}

/**
 * Filtro para listas donde una escuela que YA lo tiene debe seguir viéndolo
 * (p. ej. el panel del super-admin, para poder apagarlo o ver su precio).
 */
export function addonVisibleParaEscuela(key: string, yaActivo: boolean): boolean {
  return yaActivo || addonEnVenta(key);
}
