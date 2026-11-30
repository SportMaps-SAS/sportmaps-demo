/**
 * Historial de un comprobante según el LIBRO de comprobantes
 * (payment_receipt_ledger, migración 20261127130504): cuánto vale, cuánto ya
 * acreditó (en este cobro o en otros) y cada movimiento (aprobado, abono,
 * movido, rechazado…). Lo lee la hoja de aprobación con la RPC
 * historial_comprobante (solo la administración de la escuela del cobro).
 */
import { supabase } from '@/integrations/supabase/client';

export interface MovimientoComprobante {
  fecha: string;
  motivo: string;
  monto: number;
  sinComprobante: boolean;
  cobroId: string;
  esteCobro: boolean;
  concepto: string | null;
  mismaFamilia: boolean;
  actor: string | null;
  nota: string | null;
}

export interface HistorialComprobante {
  valor: number | null;
  acreditado: number;
  disponible: number | null;
  movimientos: MovimientoComprobante[];
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Pura: la respuesta de la RPC, normalizada (tolera null y campos faltantes). */
export function normalizarHistorial(data: unknown): HistorialComprobante {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const movs = Array.isArray(d.movimientos) ? (d.movimientos as Record<string, unknown>[]) : [];
  return {
    valor: num(d.valor),
    acreditado: num(d.acreditado) ?? 0,
    disponible: num(d.disponible),
    movimientos: movs.map((m) => ({
      fecha: String(m.fecha ?? ''),
      motivo: String(m.motivo ?? ''),
      monto: num(m.monto) ?? 0,
      sinComprobante: m.sin_comprobante === true,
      cobroId: String(m.cobro_id ?? ''),
      esteCobro: m.este_cobro === true,
      concepto: (m.concepto as string | null) ?? null,
      // Sin el dato no se afirma «misma familia» (falla cerrado: la alerta se ve).
      mismaFamilia: m.misma_familia === true,
      actor: (m.actor as string | null) ?? null,
      nota: (m.nota as string | null) ?? null,
    })),
  };
}

const MOTIVOS: Record<string, string> = {
  backfill: 'Acreditado (antes del libro)',
  aprobacion: 'Aprobado',
  glosa_aceptada: 'Aprobado al resolver la aclaración',
  saldo_a_favor: 'Sobrante como saldo a favor',
  otro_medio: 'Confirmado por la escuela (otro medio)',
  anulacion: 'Reversado: cobro anulado',
  despago: 'Reversado: pago deshecho',
  reembolso: 'Reversado: reembolso',
  mover: 'Reversado: comprobante movido',
  reverso: 'Reversado',
  borrado: 'Reversado: cobro borrado',
  rechazo: 'Rechazado',
  ratificada: 'Aclaración ratificada',
  retirado: 'Movido a otro cobro',
};

/** Pura: el motivo del libro en palabras de la escuela. */
export function textoMotivo(motivo: string): string {
  return MOTIVOS[motivo] ?? motivo;
}

/**
 * Pura: ¿vale la pena mostrar el historial? Solo si el comprobante ya tiene
 * algo en el libro (si es la primera vez que se ve, no hay nada que contar).
 */
export function hayHistorial(h: HistorialComprobante | null | undefined): boolean {
  return !!h && h.movimientos.length > 0;
}

/**
 * Pura: ¿el comprobante TODAVÍA tiene plata acreditada en cobros de OTRA
 * familia? (alerta roja en la hoja). Se suma por cobro: si lo de la otra
 * familia ya se reversó (movido, anulado, despagado), el neto es 0 y la alerta
 * se apaga. Las filas «sin comprobante» (otro medio) no son de este comprobante.
 * Si la base no dice la familia (campo ausente), no se asume «misma familia».
 */
export function tocaOtraFamilia(h: HistorialComprobante | null | undefined): boolean {
  if (!h) return false;
  const netoPorCobro = new Map<string, number>();
  for (const m of h.movimientos) {
    if (m.mismaFamilia || m.sinComprobante) continue;
    const k = m.cobroId || `?${netoPorCobro.size}`;
    netoPorCobro.set(k, (netoPorCobro.get(k) ?? 0) + m.monto);
  }
  for (const neto of netoPorCobro.values()) if (neto > 1) return true;
  return false;
}

// La RPC nueva aún no está en types.ts (se regenera al final del lote).
const rpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>)(fn, args);

/** El historial del comprobante del cobro; null si no se pudo leer (RPC sin aplicar, sin permiso…). */
export async function cargarHistorialComprobante(paymentId: string): Promise<HistorialComprobante | null> {
  const { data, error } = await rpc('historial_comprobante', { p_payment_id: paymentId });
  if (error) return null;
  return normalizarHistorial(data);
}
