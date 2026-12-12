/**
 * Llamadas a las RPC `saldo_a_favor_disponible` y `aplicar_saldo_a_favor`.
 * Cast local (types.ts no se regenera): mismo patrón que corregirMetodoPago.ts.
 * Las piezas puras están en aplicarSaldoAFavor.ts.
 */
import { supabase } from '@/integrations/supabase/client';
import {
  mensajeDeErrorAplicar, normalizarResultado, normalizarSaldoInfo,
  type ResultadoAplicar, type SaldoDisponibleInfo,
} from './aplicarSaldoAFavor';

const rpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>)(fn, args);

/** Lectura puntual; null si la RPC no existe o falla (la UI simplemente no ofrece nada). */
export async function leerSaldoDisponible(paymentId: string): Promise<SaldoDisponibleInfo | null> {
  try {
    const { data, error } = await rpc('saldo_a_favor_disponible', { p_payment_id: paymentId });
    if (error) return null;
    return normalizarSaldoInfo(data);
  } catch {
    return null;
  }
}

export async function aplicarSaldoAFavor(args: {
  paymentId: string;
  monto: number | null;
}): Promise<{ ok: true; resultado: ResultadoAplicar } | { ok: false; message: string }> {
  try {
    const { data, error } = await rpc('aplicar_saldo_a_favor', { p_payment_id: args.paymentId, p_monto: args.monto });
    if (error) return { ok: false, message: mensajeDeErrorAplicar(error) };
    return { ok: true, resultado: normalizarResultado(data) };
  } catch (e) {
    return { ok: false, message: mensajeDeErrorAplicar(e as { message?: string }) };
  }
}

/** Pasa el saldo a favor de UNA HERMANA al cobro (RPC aplicar_saldo_a_favor_de_hermana). `duenoOrigen` = «c:<child_id>». */
export async function aplicarSaldoDeHermana(args: {
  paymentId: string;
  childIdOrigen: string;
  monto: number | null;
}): Promise<{ ok: true; resultado: ResultadoAplicar; hermana: string | null } | { ok: false; message: string }> {
  try {
    const { data, error } = await rpc('aplicar_saldo_a_favor_de_hermana', {
      p_payment_id: args.paymentId,
      p_dueno_origen: `c:${args.childIdOrigen}`,
      p_monto: args.monto,
    });
    if (error) return { ok: false, message: mensajeDeErrorAplicar(error) };
    const hermana = data && typeof data === 'object' && typeof (data as { hermana?: unknown }).hermana === 'string'
      ? (data as { hermana: string }).hermana : null;
    return { ok: true, resultado: normalizarResultado(data), hermana };
  } catch (e) {
    return { ok: false, message: mensajeDeErrorAplicar(e as { message?: string }) };
  }
}
