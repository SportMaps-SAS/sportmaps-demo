/**
 * V2 de la ESCUELA (dueño y administrador) — interruptor de ejecución.
 *
 * Es la red de seguridad del rediseño: cada pantalla de escuela que migre a V2
 * pregunta aquí si debe mostrarse nueva o clásica. Se resuelve así, de mayor a
 * menor prioridad:
 *
 *   1. Palanca de emergencia `VITE_ESCUELA_V2=false` (build): TODO vuelve a la
 *      versión clásica, incluida la escuela de pruebas.
 *   2. Interruptor del navegador: `?v2=escuela` lo enciende y lo recuerda;
 *      `?v2=clasica` lo apaga y lo recuerda; `?v2=auto` lo olvida. Sirve para
 *      probar en una escuela real sin afectar a nadie más.
 *   3. Piloto por escuela (`pilotoEscuela`): reservado para cuando haya una
 *      columna en la base. Hoy nadie lo pasa y no hace nada.
 *   4. Por tipo de cuenta: las escuelas `test` y `demo` arrancan en V2; las
 *      `real`, en clásica. Así la escuela de pruebas es «V2 completa» sin
 *      migración y las escuelas reales no cambian hasta que se decida.
 *
 * Nota: el build lee `VITE_ESCUELA_V2` al compilar; la reversa por escuela real
 * es el interruptor del navegador o sacar la escuela del piloto, sin redeploy.
 */
export type TipoCuenta = 'real' | 'test' | 'demo' | null | undefined;
export type PreferenciaV2 = 'on' | 'off' | null;

export const CLAVE_ESCUELA_V2 = 'sm_escuela_v2';

export interface EntradaEscuelaV2 {
  /** `entitlements.account_type`. */
  tipoCuenta?: TipoCuenta;
  /** Lo que el navegador recuerda (`leerPreferencia`). */
  preferencia?: PreferenciaV2;
  /** Piloto por escuela (futuro). `true` = en piloto, `false` = excluida a propósito. */
  pilotoEscuela?: boolean | null;
  /** `import.meta.env.VITE_ESCUELA_V2`. */
  envFlag?: string | undefined;
}

/** Pura: ¿se muestra la V2 de la escuela? */
export function resolverEscuelaV2(e: EntradaEscuelaV2): boolean {
  if (e.envFlag === 'false') return false;
  if (e.preferencia === 'on') return true;
  if (e.preferencia === 'off') return false;
  if (e.pilotoEscuela === true) return true;
  if (e.pilotoEscuela === false) return false;
  return e.tipoCuenta === 'test' || e.tipoCuenta === 'demo';
}

/**
 * Lee `?v2=` de la URL y la preferencia guardada; aplica lo que pida la URL.
 * Separada de `resolverEscuelaV2` para que esta siga siendo pura.
 */
export function leerPreferencia(): PreferenciaV2 {
  try {
    if (typeof window === 'undefined') return null;
    const param = new URLSearchParams(window.location.search).get('v2');
    if (param === 'escuela') { window.localStorage.setItem(CLAVE_ESCUELA_V2, 'on'); return 'on'; }
    if (param === 'clasica') { window.localStorage.setItem(CLAVE_ESCUELA_V2, 'off'); return 'off'; }
    if (param === 'auto') { window.localStorage.removeItem(CLAVE_ESCUELA_V2); return null; }
    const guardada = window.localStorage.getItem(CLAVE_ESCUELA_V2);
    return guardada === 'on' || guardada === 'off' ? guardada : null;
  } catch {
    return null;
  }
}

/** Para código fuera de React (menús, redirecciones). */
export function escuelaV2Activa(tipoCuenta?: TipoCuenta, pilotoEscuela?: boolean | null): boolean {
  return resolverEscuelaV2({
    tipoCuenta,
    pilotoEscuela,
    preferencia: leerPreferencia(),
    envFlag: import.meta.env.VITE_ESCUELA_V2,
  });
}
