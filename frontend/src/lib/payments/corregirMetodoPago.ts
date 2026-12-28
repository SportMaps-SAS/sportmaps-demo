/**
 * «Corregir método de pago» (migración 20261204201118).
 *
 * Un pago ya registrado como pagado en EFECTIVO que era TRANSFERENCIA (o al
 * revés). La RPC `corregir_metodo_pago` valida todo adentro (administración de
 * la escuela del pago, motivo, factura electrónica, caja, mes cerrado); aquí
 * solo viven las piezas puras y la llamada. No toca montos ni fechas.
 */
import { supabase } from '@/integrations/supabase/client';

export type MetodoCorregible = 'cash' | 'transfer';

export const ETIQUETA_METODO: Record<MetodoCorregible, string> = {
  cash: 'Efectivo',
  transfer: 'Transferencia',
};

export const MOTIVO_MIN = 3;
export const MOTIVO_MAX = 200;

export interface PagoCorregible {
  status?: string | null;
  payment_method?: string | null;
  payment_channel?: string | null;
  wompi_transaction_id?: string | null;
  provider_transaction_id?: string | null;
}

/**
 * Pura: el método con el que figura hoy el pago si es corregible (pagado,
 * efectivo o transferencia, sin huella de pasarela); si no, null. Espeja la
 * regla de la RPC: el canal manda; con canal genérico 'manual', vale el método.
 * La base es la que decide; esto solo evita ofrecer el botón donde no aplica.
 */
export function metodoCorregible(p: PagoCorregible | null | undefined): MetodoCorregible | null {
  if (!p || p.status !== 'paid') return null;
  if (p.wompi_transaction_id || p.provider_transaction_id) return null;
  const canal = p.payment_channel ?? null;
  if (canal === 'cash' || canal === 'transfer') return canal;
  if ((canal === null || canal === 'manual') && (p.payment_method === 'cash' || p.payment_method === 'transfer')) {
    return p.payment_method;
  }
  return null;
}

/** El único cambio posible: el otro método. */
export function metodoOpuesto(m: MetodoCorregible): MetodoCorregible {
  return m === 'cash' ? 'transfer' : 'cash';
}

/** Pura: motivo recortado y su validez (3 a 200 caracteres). */
export function validarMotivo(motivo: string): { ok: boolean; motivo: string } {
  const m = (motivo ?? '').trim();
  return { ok: m.length >= MOTIVO_MIN && m.length <= MOTIVO_MAX, motivo: m };
}

const rpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>)(fn, args);

/** Pura: ¿la RPC no existe aún en la base (front subido antes que la migración)? */
function rpcFaltante(err: { code?: string; message?: string } | null | undefined): boolean {
  const m = String(err?.message ?? '');
  return err?.code === 'PGRST202' || err?.code === '42883' || /Could not find the function/i.test(m);
}

/** Pura: el error de la RPC en palabras de la escuela. */
export function mensajeDeErrorCorregir(err: { code?: string; message?: string } | null | undefined): string {
  const m = String(err?.message ?? '');
  if (rpcFaltante(err)) return 'Esta opción todavía no está activa (falta una actualización del servidor). Inténtalo más tarde.';
  if (m.startsWith('factura_emitida')) return 'Este pago ya tiene factura electrónica emitida. Se corrige con una nota crédito en Contabilidad → Facturación electrónica.';
  if (m.startsWith('caja_cerrada')) return 'Este pago pertenece a una sesión de caja: el cuadre de caja ya lo contó con el método actual, no se puede cambiar.';
  if (m.startsWith('mes_cerrado')) return 'El mes de este pago está cerrado. Reábrelo en Cierre de mes y vuelve a intentarlo.';
  if (m.startsWith('tiene_comprobante')) return 'Este pago tiene un comprobante adjunto, así que no puede pasar a efectivo.';
  if (m.startsWith('metodo_no_corregible')) return 'Este pago no se registró como efectivo ni transferencia (pasarela, saldo a favor u otro medio): no se corrige aquí.';
  if (m.startsWith('sin_cambio')) return 'El pago ya figura con ese método. Actualiza la lista.';
  if (m.startsWith('pago_no_pagado')) return 'Solo se corrige el método de pagos ya registrados como pagados. Actualiza la lista.';
  if (m.startsWith('motivo_invalido')) return `Escribe el motivo (de ${MOTIVO_MIN} a ${MOTIVO_MAX} caracteres).`;
  if (m.startsWith('escuela_no_operativa')) return 'La cuenta de la escuela está bloqueada para esta operación.';
  if (m.startsWith('sin_permiso') || err?.code === '42501') return 'Solo la administración de la escuela puede corregir el método de pago.';
  if (m.startsWith('pago_no_encontrado')) return 'No encontramos ese pago. Actualiza la lista.';
  const corte = m.indexOf(':');
  return (corte > 0 && corte < 30 ? m.slice(corte + 1) : m).trim() || 'No se pudo corregir el método de pago.';
}

export async function corregirMetodoPago(args: {
  paymentId: string;
  nuevoMetodo: MetodoCorregible;
  motivo: string;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const v = validarMotivo(args.motivo);
  if (!v.ok) return { ok: false, message: mensajeDeErrorCorregir({ message: 'motivo_invalido' }) };
  try {
    const { error } = await rpc('corregir_metodo_pago', {
      p_payment_id: args.paymentId,
      p_nuevo_metodo: args.nuevoMetodo,
      p_motivo: v.motivo,
    });
    if (error) return { ok: false, message: mensajeDeErrorCorregir(error) };
    return { ok: true };
  } catch (e) {
    return { ok: false, message: mensajeDeErrorCorregir(e as { message?: string }) };
  }
}
