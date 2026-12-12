/**
 * «Aplicar saldo a favor» a mano (copas, torneos, vacacionales, cobros únicos,
 * clase extra…). En mensualidades el saldo se descuenta SOLO; en el resto, si la
 * escuela tiene el interruptor, la administración lo aplica con la RPC
 * `aplicar_saldo_a_favor`. La base decide y valida todo adentro.
 *
 * Este archivo es PURO (sin supabase) para poder probarlo con vitest. La llamada
 * a las RPC vive en `aplicarSaldoAFavorApi.ts`.
 */

export interface SaldoDisponibleInfo {
  habilitado: boolean;
  saldoDisponible: number;
  topeAplicable: number;
}

export interface ResultadoAplicar {
  montoAplicado: number;
  saldoRestante: number;
  estado: string | null;
}

/** Texto neutro, verdadero para toda escuela (el interruptor es por escuela). */
export const TEXTO_SALDO_PADRES =
  'Se descuenta solo de la mensualidad. En copas, torneos y otros cobros, si tu escuela lo tiene activo, te lo aplica cuando se lo pidas.';

export const TEXTO_SALDO_ESCUELA =
  'Se descuenta solo de la próxima mensualidad pendiente o vencida. En copas, torneos y otros cobros únicos lo aplica la administración a mano (si la escuela lo tiene activo).';

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Pura: formato de pesos colombianos «$12.500». */
export function formatearPesos(n: number): string {
  const v = Math.round(Math.abs(num(n)));
  const s = String(v).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${n < 0 ? '−' : ''}$${s}`;
}

/** Pura: la respuesta de `saldo_a_favor_disponible` normalizada (nunca negativa ni NaN). */
export function normalizarSaldoInfo(raw: unknown): SaldoDisponibleInfo {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    habilitado: r.habilitado === true,
    saldoDisponible: Math.max(0, num(r.saldo_disponible)),
    topeAplicable: Math.max(0, num(r.tope_aplicable)),
  };
}

/** Pura: la respuesta de `aplicar_saldo_a_favor` normalizada. */
export function normalizarResultado(raw: unknown): ResultadoAplicar {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    montoAplicado: Math.max(0, num(r.monto_aplicado)),
    saldoRestante: Math.max(0, num(r.saldo_restante)),
    estado: typeof r.estado_nuevo === 'string' ? r.estado_nuevo : (typeof r.estado === 'string' ? r.estado : null),
  };
}

const ESTADOS_APLICABLES = ['pending', 'overdue', 'partial'];

/** Pura: ¿el cobro es de los que se aplican a mano? (no mensualidad, abierto). */
export function esCobroAplicable(c: { payment_category?: string | null; status?: string | null }): boolean {
  const mensual = (c.payment_category ?? 'mensualidad') === 'mensualidad';
  return !mensual && ESTADOS_APLICABLES.includes(String(c.status ?? ''));
}

/** Pura: ¿mostrar el botón «Aplicar saldo a favor» en este cobro? */
export function puedeOfrecerAplicar(
  info: SaldoDisponibleInfo | null | undefined,
  c: { payment_category?: string | null; status?: string | null },
): boolean {
  return !!info && info.habilitado && info.saldoDisponible > 0 && esCobroAplicable(c);
}

/** Pura: ¿mostrar el botón si no hay saldo propio pero alguna hermana sí tiene? (RPC aplicar_saldo_a_favor_de_hermana). */
export function puedeOfrecerAplicarConHermanas(
  info: SaldoDisponibleInfo | null | undefined,
  c: { payment_category?: string | null; status?: string | null },
  saldoHermanas: number,
): boolean {
  if (!info || !info.habilitado || !esCobroAplicable(c)) return false;
  return info.saldoDisponible > 0 || num(saldoHermanas) > 0;
}

/** Pura: tope al usar el saldo de una hermana = lo menor entre su saldo y lo pendiente del cobro (sin la mora). */
export function topeDeHermana(saldoHermana: number, pendiente?: number | null): number {
  const s = Math.max(0, Math.floor(num(saldoHermana)));
  if (pendiente == null || !Number.isFinite(Number(pendiente))) return s;
  return Math.min(s, Math.max(0, Math.floor(num(pendiente))));
}

/** Pura: mensaje de éxito al pasar el saldo de una hermana. */
export function mensajeExitoHermana(r: ResultadoAplicar, hermana: string | null | undefined): string {
  const quien = (hermana ?? '').trim() || 'su hermana';
  const base = `Se aplicaron ${formatearPesos(r.montoAplicado)} del saldo a favor de ${quien}.`;
  return base + (r.estado === 'paid' ? ' El cobro quedó pagado.' : '');
}

/**
 * Pura: texto del campo de monto → pesos enteros o null.
 * Acepta «12500», «12.500», «$ 12.500», «12.500,00» y «12500.50».
 */
export function parsearMonto(texto: string): number | null {
  let t = String(texto ?? '').replace(/[$\s]/g, '');
  if (!t || /[^0-9.,]/.test(t)) return null;
  if (t.includes(',') && t.includes('.')) {
    t = t.replace(/\./g, '').replace(',', '.');
  } else if (t.includes(',')) {
    t = /^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  } else if (t.includes('.') && /^\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, '');
  }
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** Pura: valida el monto contra el tope aplicable. */
export function validarMontoAplicar(
  texto: string,
  tope: number,
): { ok: true; monto: number } | { ok: false; error: string } {
  const t = Math.max(0, Math.floor(num(tope)));
  if (t <= 0) return { ok: false, error: 'No hay saldo aplicable a este cobro.' };
  const n = parsearMonto(texto);
  if (n === null) return { ok: false, error: 'Escribe un valor en pesos.' };
  if (n <= 0) return { ok: false, error: 'El valor debe ser mayor que cero.' };
  if (n > t) return { ok: false, error: `No puede pasar de ${formatearPesos(t)}.` };
  return { ok: true, monto: n };
}

/** Pura: mensaje de éxito en palabras de la escuela. */
export function mensajeExito(r: ResultadoAplicar): string {
  const base = `Se aplicaron ${formatearPesos(r.montoAplicado)} de saldo a favor.`;
  const resto = r.saldoRestante > 0 ? ` Quedan ${formatearPesos(r.saldoRestante)} a favor.` : ' Ya no queda saldo a favor.';
  const cierre = r.estado === 'paid' ? ' El cobro quedó pagado.' : '';
  return base + cierre + resto;
}

/** Pura: ¿la RPC no existe aún en la base (front subido antes que la migración)? */
export function rpcFaltante(err: { code?: string; message?: string } | null | undefined): boolean {
  const m = String(err?.message ?? '');
  return err?.code === 'PGRST202' || err?.code === '42883' || /Could not find the function/i.test(m);
}

/** Pura: el error de la RPC en palabras de la escuela (los mensajes de la base ya vienen en español). */
export function mensajeDeErrorAplicar(err: { code?: string; message?: string } | null | undefined): string {
  const m = String(err?.message ?? '');
  if (rpcFaltante(err)) return 'Esta opción todavía no está activa (falta una actualización del servidor). Inténtalo más tarde.';
  if (err?.code === '42501') return 'Solo la administración de la escuela puede aplicar el saldo a favor.';
  const corte = m.indexOf(':');
  const limpio = (corte > 0 && corte < 30 && /^[a-z_]+$/.test(m.slice(0, corte)) ? m.slice(corte + 1) : m).trim();
  return limpio || 'No se pudo aplicar el saldo a favor.';
}
