/**
 * Usar el saldo a favor PROPIO de la persona en un cobro suyo (RPC usar_saldo_a_favor).
 * Cast local (types.ts no se regenera). Contrato de la RPC:
 *   { ok: true, usado, disponible_restante } | { ok: false, codigo: 'sin_permiso'|'sin_saldo'|'cobro_no_abierto'|'monto_invalido' }
 */
import { supabase } from '@/integrations/supabase/client';
import { formatearPesos } from './aplicarSaldoAFavor';

const MENSAJES: Record<string, string> = {
  sin_permiso: 'No tienes permiso para usar el saldo a favor en este cobro.',
  sin_saldo: 'Ya no hay saldo a favor disponible.',
  cobro_no_abierto: 'El cobro ya no está abierto (ya está pagado o anulado).',
  monto_invalido: 'El valor del saldo a usar no es válido para este cobro.',
};

export function mensajeUsarSaldo(codigo?: string | null): string {
  return (codigo && MENSAJES[codigo]) || 'No se pudo descontar el saldo a favor.';
}

export type ResultadoUsarSaldo =
  | { ok: true; usado: number; disponibleRestante: number }
  | { ok: false; message: string };

export async function usarSaldoAFavor(args: { schoolId: string; paymentId: string; monto: number }): Promise<ResultadoUsarSaldo> {
  try {
    const { data, error } = await (supabase.rpc as any)('usar_saldo_a_favor', {
      p_school_id: args.schoolId, p_payment_id: args.paymentId, p_monto: args.monto,
    });
    if (error) return { ok: false, message: mensajeUsarSaldo(null) };
    const d = (data ?? {}) as { ok?: boolean; usado?: unknown; disponible_restante?: unknown; codigo?: string };
    if (d.ok !== true) return { ok: false, message: mensajeUsarSaldo(d.codigo) };
    return { ok: true, usado: Number(d.usado) || 0, disponibleRestante: Number(d.disponible_restante) || 0 };
  } catch {
    return { ok: false, message: mensajeUsarSaldo(null) };
  }
}

/** Pura: cuánto saldo se usa. Texto vacío = el tope (min(disponible, total)). */
export function calcularUsoSaldo(disponible: number, total: number, texto: string):
  { ok: true; usado: number; resto: number; cubreTodo: boolean } | { ok: false; error: string } {
  const tope = Math.max(0, Math.min(Math.round(disponible), Math.round(total)));
  const t = texto.trim();
  let usado = tope;
  if (t !== '') {
    const digitos = t.replace(/[^\d]/g, '');
    if (!/^[\d.,\s$]+$/.test(t) || digitos === '' || digitos.length > 9) return { ok: false, error: 'Escribe el saldo a usar solo con números.' };
    usado = Number(digitos);
  }
  if (usado <= 0) return { ok: false, error: 'El saldo a usar debe ser mayor que cero.' };
  if (usado > tope) return { ok: false, error: `No puede pasar de ${formatearPesos(tope)} (lo que hay disponible o lo que vale el cobro).` };
  return { ok: true, usado, resto: Math.round(total) - usado, cubreTodo: usado >= Math.round(total) };
}

/** Reparte `usado` entre los cobros en orden, llamando a la RPC. Se detiene al agotarse. */
export async function usarSaldoEnCobros(args: { schoolId: string; paymentIds: string[]; monto: number }):
  Promise<{ usado: number; error: string | null }> {
  let restante = args.monto;
  let usado = 0;
  for (const id of args.paymentIds) {
    if (restante <= 0) break;
    const r = await usarSaldoAFavor({ schoolId: args.schoolId, paymentId: id, monto: restante });
    if (r.ok === false) return { usado, error: r.message };
    usado += r.usado;
    restante -= r.usado;
  }
  return { usado, error: restante > 0 && usado === 0 ? 'No se pudo descontar el saldo a favor.' : null };
}
