/**
 * Interruptor del rediseño de «Cobros y pagos» (una columna con franja de pago fija).
 *
 * Apagado por defecto: la base es una sola para dev, stg y prod, así que lo que sale a `develop` lo ven
 * las escuelas de inmediato. Se enciende solo en el navegador de quien lo pide:
 *   · `?cobros=v2` en la URL lo enciende y lo recuerda en este navegador (localStorage);
 *   · `?cobros=v1` lo apaga y lo olvida.
 */
const CLAVE = 'sm_cobros_v2';

export function cobrosV2Activo(): boolean {
    try {
        if (typeof window === 'undefined') return false;
        const param = new URLSearchParams(window.location.search).get('cobros');
        if (param === 'v2') { window.localStorage.setItem(CLAVE, '1'); return true; }
        if (param === 'v1') { window.localStorage.removeItem(CLAVE); return false; }
        return window.localStorage.getItem(CLAVE) === '1';
    } catch {
        return false;
    }
}
