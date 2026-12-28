/**
 * approvePayment — EL camino de aprobación manual de un cobro con comprobante.
 *
 * Lo usan la hoja «Aprobar cobro» (uno, con opción de abono) y «Aprobar todos
 * los verdes» (en lote, uno por uno). Un solo lugar para que el lote no se
 * salte nada de lo que hace la aprobación de a uno: approved_by/approved_at,
 * amount_paid acumulado, payment_date = hoy (día en que la escuela aprueba),
 * cierre de la revisión de pasarela, inscripción activa y aviso a la familia.
 *
 * El UPDATE exige que el cobro siga abierto: si otra persona (u otra pestaña) ya
 * lo aprobó, no se aprueba dos veces.
 *
 * Con comprobante (sin constancia de «recibido»), la aprobación va por la RPC
 * `aprobar_comprobante` (20261127130504): el núcleo en la base bloquea el cobro,
 * toma lo que trae el comprobante (propio o del grupo) menos lo que ese archivo
 * ya pagó en otros cobros, aplica el pronto pago vigente y, si no cubre, lo deja
 * como ABONO ('partial'). Activa la inscripción y avisa a la familia según lo
 * que de verdad quedó. «Pago completo» con un comprobante menor se dice con
 * `confirmaPagoCompleto` (abono explícito = saldo + motivo, que queda como nota):
 * receipt_amount_confirmed guarda SOLO el valor del comprobante.
 * Sin comprobante (constancia de recibido) sigue el UPDATE directo de siempre.
 */
import { supabase } from '@/integrations/supabase/client';
import { todayColombia } from '@/lib/dateUtils';
import { formatCurrency } from '@/lib/utils';
import { isOneTimeCategory } from '@/lib/payment-accounts';
import { joinSpanish, dueOf, remainingOf } from '@/lib/receiptReview';
import { notasConRecibido, type RecibidoSinComprobante } from '@/lib/payments/constanciaDeRecibido';

export interface ApprovablePayment {
  id: string;
  amount: number;
  amount_paid?: number | null;
  /**
   * Pronto pago congelado en el cobro. Lo debido es amount − esto: sin
   * restarlo, un comprobante de $137.750 sobre $145.000 con $7.250 de
   * descuento quedaba como ABONO con «saldo $7.250».
   */
  early_payment_discount_applied?: number | null;
  concept?: string | null;
  payment_method?: string | null;
  child_id?: string | null;
  parent_id?: string | null;
  user_id?: string | null;
  unregistered_athlete_id?: string | null;
  team_id?: string | null;
  /** payments.payment_category. Si no viene, se toma la de la fila actualizada. */
  payment_category?: string | null;
}

export interface ApproveOptions {
  userId: string;
  schoolId: string;
  schoolName?: string | null;
  /** Monto de ESTE abono. Sin él (o si cubre el saldo) se aprueba completo. */
  abonoAmount?: number;
  /** Escuelas con receipt_amount_editable: el valor que la escuela confirmó como pagado. */
  confirmedAmount?: number;
  /** Razón cuando el valor confirmado difiere del que leyó el comprobante. */
  confirmedReason?: string;
  /**
   * La escuela verificó que el pago está COMPLETO aunque el comprobante traiga
   * menos (el resto llegó por otro medio). Se acredita el saldo y queda una nota
   * con `motivoPagoCompleto`; el valor del comprobante no se toca.
   */
  confirmaPagoCompleto?: boolean;
  motivoPagoCompleto?: string;
  /**
   * false = no avisar a la familia por este cobro. Lo usa la aprobación de un
   * comprobante de varios meses, que manda UN solo aviso con todos (ver
   * notifyGroupApproved). Por defecto avisa.
   */
  notify?: boolean;
  /**
   * Constancia cuando el cobro se aprueba SIN comprobante (cómo, cuándo y quién
   * lo recibió). Con ella se guardan payment_method / payment_date reales y la
   * línea `[Recibido: …]` al inicio de notes. Sin ella (aprobación con
   * comprobante) nada cambia.
   */
  recibido?: RecibidoSinComprobante;
}

export type ApproveResult =
  | {
      ok: true; isAbono: boolean; abono: number; saldoPendiente: number;
      /**
       * La base acreditó, pero el comprobante también se relaciona con OTRA
       * cuenta o identidad de la escuela (familia dudosa: 20261127130504 v6 N6,
       * `revision_familia`). El cobro queda en revisión con nota; la escuela
       * tiene que verlo. Solo un aviso: no autoriza nada.
       */
      revisionFamilia?: boolean;
      /** Texto del aviso, SIN datos de la otra familia (ver avisoRevisionFamilia). */
      avisoRevision?: string | null;
    }
  | { ok: false; reason: 'already_handled' | 'error'; message: string };

/**
 * Aviso para la escuela cuando la base devuelve `revision_familia`. Texto FIJO a
 * propósito: `nota_revision` trae lo que el comprobante acreditó en el cobro de
 * otra identidad (un monto de otra familia) y no se muestra tal cual.
 */
export const AVISO_REVISION_FAMILIA =
  'Revisar: este comprobante también se relaciona con otra cuenta o identidad de la escuela. '
  + 'El pago quedó registrado y el cobro quedó marcado en revisión: confirma que es la misma familia.';

/** Pura: el aviso de familia dudosa según la respuesta de aprobar_comprobante. */
export function avisoRevisionFamilia(
  r: { revision_familia?: unknown; nota_revision?: unknown } | null | undefined,
): string | null {
  if (!r) return null;
  const nota = typeof r.nota_revision === 'string' ? r.nota_revision.trim() : '';
  return r.revision_familia === true || nota.startsWith('Revisar') ? AVISO_REVISION_FAMILIA : null;
}

/**
 * Pura: ¿la nota del cobro dice que quedó en revisión por familia dudosa? (la
 * escribe el libro: «Revisar: este comprobante también acreditó …»).
 */
export function notaEsRevisionFamilia(notes: unknown): boolean {
  return typeof notes === 'string' && /Revisar: este comprobante también (acreditó|se relaciona)/.test(notes);
}

/** Estados desde los que se puede aprobar. */
const OPEN_STATUSES = ['awaiting_approval', 'pending', 'overdue', 'partial'];

export interface ApprovalMath {
  /** Lo debido en total: amount − pronto pago. */
  due: number;
  existingPaid: number;
  /** Saldo antes de esta aprobación. */
  remaining: number;
  /** Lo que se acredita con ESTA aprobación. */
  abono: number;
  isAbono: boolean;
  saldoPendiente: number;
  /** amount_paid a escribir: acumulado en un abono; lo debido en el pago completo. */
  amountPaid: number;
}

/**
 * Las cuentas de una aprobación, con el pronto pago descontado (misma regla que
 * `auto_approve_payment`: pagado completo = amount − early_payment_discount_applied).
 * Pura.
 */
/**
 * Pura: lo que de verdad quedó tras el UPDATE. Si la base convirtió el pago en
 * abono, el abono es lo acreditado ahora y el saldo lo que falta.
 */
export function resultadoReal(
  pedido: ApprovalMath,
  fila: { status?: string | null; amount_paid?: number | string | null } | null | undefined,
): { isAbono: boolean; abono: number; saldoPendiente: number } {
  if (!fila || fila.status !== 'partial' || !pedido || pedido.isAbono) {
    return { isAbono: pedido.isAbono, abono: pedido.abono, saldoPendiente: pedido.saldoPendiente };
  }
  const pagado = Number(fila.amount_paid) || 0;
  return {
    isAbono: true,
    abono: Math.max(pagado - pedido.existingPaid, 0),
    saldoPendiente: Math.max(pedido.due - pagado, 0),
  };
}

export function approvalMath(
  payment: Pick<ApprovablePayment, 'amount' | 'amount_paid' | 'early_payment_discount_applied'>,
  abonoAmount?: number,
): ApprovalMath {
  const due = dueOf(payment);
  const existingPaid = Number(payment.amount_paid) || 0;
  const remaining = remainingOf(payment);
  const abono = abonoAmount ?? remaining;
  const newTotalPaid = existingPaid + abono;
  const isAbono = newTotalPaid < due;
  return {
    due,
    existingPaid,
    remaining,
    abono,
    isAbono,
    saldoPendiente: Math.max(due - newTotalPaid, 0),
    // amount_paid ACUMULA los abonos previos; en pago completo se salda lo debido.
    amountPaid: isAbono ? newTotalPaid : Math.max(due, existingPaid),
  };
}

/** Pura: los argumentos de la RPC aprobar_comprobante para esta aprobación. */
export function argsAprobarComprobante(payment: ApprovablePayment, opts: ApproveOptions) {
  const remaining = remainingOf(payment);
  const abonoExplicito = opts.abonoAmount !== undefined && opts.abonoAmount > 0 && opts.abonoAmount < remaining
    ? opts.abonoAmount
    : (opts.confirmaPagoCompleto && remaining > 0 ? remaining : null);
  const motivo = opts.confirmedReason
    ?? (opts.confirmaPagoCompleto ? (opts.motivoPagoCompleto ?? 'La escuela confirmó el pago completo al aprobar.') : null);
  return {
    p_payment_id: payment.id,
    p_abono: abonoExplicito,
    // Si el cobro cambió (otro abono, otra pestaña) la base no aprueba sobre datos viejos.
    p_pagado_antes: Number(payment.amount_paid) || 0,
    p_monto_confirmado: opts.confirmedAmount !== undefined && opts.confirmedAmount > 0 ? opts.confirmedAmount : null,
    p_motivo_confirmado: motivo,
    p_avisar: opts.notify !== false,
  };
}

/** Pura: el error de la RPC en palabras de la escuela. */
export function mensajeErrorAprobar(m: string): { reason: 'already_handled' | 'error'; message: string } {
  if (m.startsWith('sin_comprobante')) {
    return { reason: 'already_handled', message: 'Este cobro ya no tiene el comprobante en revisión (otra persona lo movió, lo rechazó o se resolvió la aclaración). No se aprobó.' };
  }
  if (/^(cobro_no_abierto|cobro_cambio)/.test(m)) {
    return { reason: 'already_handled', message: 'Este cobro ya no está abierto o cambió mientras tanto (pudo aprobarse o recibir otro abono).' };
  }
  if (m.startsWith('comprobante_ya_aplicado') || m.startsWith('comprobante_ya_acreditado')) {
    return { reason: 'error', message: 'Ese comprobante ya se acreditó (en este cobro o en otro): no se puede usar otra vez. Si llegó más plata, confirma el pago completo o pide el comprobante nuevo; si no, rechaza este comprobante.' };
  }
  // v5: el trigger del libro manda el mensaje ya legible («El comprobante trae…»)
  // y el código en details; la RPC, el código como prefijo.
  if (m.startsWith('supera_comprobante') || m.startsWith('El comprobante trae')) {
    return { reason: 'error', message: 'El comprobante trae menos de lo que se quiere acreditar. Apruébalo como abono o, si el resto llegó por otro medio, confirma el pago completo en la hoja de aprobación.' };
  }
  if (m.startsWith('comprobante_otra_familia')) {
    return { reason: 'error', message: 'Ese comprobante ya pagó cobros de otra familia. Si en realidad es de este cobro, muévelo desde el cobro donde quedó («Este comprobante es de otro cobro»).' };
  }
  if (m.startsWith('sin_permiso')) return { reason: 'error', message: 'Solo la administración de la escuela aprueba pagos.' };
  if (m.startsWith('escuela_no_operativa')) return { reason: 'error', message: 'La cuenta de la escuela está bloqueada para esta operación.' };
  if (m.startsWith('monto_invalido')) return { reason: 'error', message: 'El valor tiene que ser mayor que cero.' };
  return { reason: 'error', message: m || 'No se pudo aprobar.' };
}

/** Aprobación de un comprobante por la base (aprobar_comprobante → aprobar_comprobante_nucleo). */
async function approveConComprobante(payment: ApprovablePayment, opts: ApproveOptions): Promise<ApproveResult> {
  const { data, error } = await supabase.rpc('aprobar_comprobante', argsAprobarComprobante(payment, opts) as never);
  if (error) return { ok: false, ...mensajeErrorAprobar(String(error.message ?? '')) };
  const r = (data ?? {}) as {
    estado?: string; es_abono?: boolean; abono?: number | string; saldo_pendiente?: number | string;
    revision_familia?: boolean; nota_revision?: string | null;
  };
  const isAbono = r.es_abono === true || r.estado === 'partial';
  const avisoRevision = avisoRevisionFamilia(r);
  return {
    ok: true,
    isAbono,
    abono: Number(r.abono) || 0,
    saldoPendiente: isAbono ? Number(r.saldo_pendiente) || 0 : 0,
    // Solo cuando la base lo pide (el resultado de siempre no cambia de forma).
    ...(avisoRevision !== null ? { revisionFamilia: true, avisoRevision } : {}),
  };
}

export async function approvePayment(payment: ApprovablePayment, opts: ApproveOptions): Promise<ApproveResult> {
  // Con comprobante: la base decide pago completo o abono (20261127130504).
  if (!opts.recibido) return approveConComprobante(payment, opts);

  const pedido = approvalMath(payment, opts.abonoAmount);
  const { remaining, isAbono: pidioAbono, amountPaid } = pedido;

  // Conserva el método si ya viene (no se re-pregunta); default transfer.
  // Con constancia de «recibido sin comprobante» manda lo que dijo la escuela.
  const method = opts.recibido?.metodo ?? (payment.payment_method || 'transfer');
  const nowIso = new Date().toISOString();

  // Las notas del cobro se conservan: la constancia se antepone, no las pisa.
  let notasNuevas: string | undefined;
  if (opts.recibido) {
    const { data: previas } = await supabase.from('payments').select('notes').eq('id', payment.id).maybeSingle();
    notasNuevas = notasConRecibido((previas as { notes?: string | null } | null)?.notes, opts.recibido);
  }

  const { data: updated, error } = await supabase.from('payments').update({
    // Abono → 'partial' (queda saldo); pago completo → 'paid'.
    status: pidioAbono ? 'partial' : 'paid',
    payment_method: method,
    payment_channel: method === 'cash' ? 'cash' : method === 'other' ? 'manual' : 'transfer',
    payment_date: opts.recibido?.fecha ?? todayColombia(),
    ...(notasNuevas !== undefined ? { notes: notasNuevas } : {}),
    approved_by: opts.userId,
    approved_at: nowIso,
    // amount_paid ACUMULA los abonos previos; en pago completo, lo debido
    // (amount − pronto pago), igual que auto_approve_payment.
    amount_paid: amountPaid,
    // Aprobar CIERRA la revisión que dejó la pasarela tras un rechazo: el admin
    // ya vio el comprobante. last_failure_* se conserva como auditoría.
    requires_review: false,
    unblocked_at: nowIso,
    unblocked_by: opts.userId,
    ...(opts.confirmedAmount !== undefined ? {
      receipt_amount_confirmed: opts.confirmedAmount,
      receipt_amount_change_reason: opts.confirmedReason ?? null,
      receipt_amount_confirmed_by: opts.userId,
      receipt_amount_confirmed_at: nowIso,
    } : {}),
  } as never).eq('id', payment.id).in('status', OPEN_STATUSES).select('id, payment_category, status, amount_paid');

  if (error) return { ok: false, ...mensajeErrorAprobar(String(error.message ?? '')) };
  if (!updated || updated.length === 0) {
    return { ok: false, reason: 'already_handled', message: 'Este cobro ya no está abierto (pudo aprobarse mientras tanto).' };
  }

  // Activar la inscripción SOLO cuando el pago quedó completo Y es la
  // mensualidad. enrollments.status es text: los pendientes reales son
  // 'pending' (NO 'pending_payment').
  // F0 (migración 20261010143132, cobros-multiples I15): un cobro ÚNICO
  // (inscripción, seguro, torneo, artículos… — isOneTimeCategory) nunca activa
  // ni extiende la inscripción; aprobar el torneo de un lote (que lleva
  // team_id) activaba una inscripción pendiente. La categoría se lee de la fila
  // que devolvió el UPDATE (la de la base manda); si no viene, la del llamador.
  const updatedRow = (updated as Array<{ payment_category?: string | null; status?: string | null; amount_paid?: number | null }>)[0];
  const { isAbono, abono, saldoPendiente } = resultadoReal(pedido, updatedRow);
  const category = updatedRow && 'payment_category' in updatedRow
    ? updatedRow.payment_category
    : payment.payment_category;
  if (!isAbono && !isOneTimeCategory(category)) {
    let enrollQuery = supabase
      .from('enrollments')
      .update({ status: 'active' })
      .eq('school_id', opts.schoolId)
      .eq('status', 'pending');
    if (payment.child_id) {
      enrollQuery = enrollQuery.eq('child_id', payment.child_id);
    } else if (payment.unregistered_athlete_id) {
      enrollQuery = (enrollQuery as any).eq('unregistered_athlete_id', payment.unregistered_athlete_id);
    } else if (payment.user_id) {
      enrollQuery = (enrollQuery as any).eq('user_id', payment.user_id).is('child_id', null);
    }
    if (payment.team_id) enrollQuery = enrollQuery.eq('team_id', payment.team_id);
    await enrollQuery;
  }

  // Aviso a la familia / responsable si tiene cuenta. No bloquea la aprobación.
  const recipientId = payment.parent_id || payment.user_id;
  if (recipientId && opts.notify !== false) {
    const escuela = opts.schoolName || 'La escuela';
    await supabase.rpc('notify_user', {
      p_user_id: recipientId,
      p_title: isAbono ? '💰 Abono registrado' : '✅ Pago confirmado',
      // Lo que la familia pagó con ESTE comprobante: con pronto pago o con
      // abonos previos no es `amount`.
      p_message: isAbono
        ? `${escuela} registró un abono de ${formatCurrency(abono)} por ${payment.concept}. Saldo pendiente: ${formatCurrency(saldoPendiente)}.`
        : `${escuela} confirmó tu pago de ${formatCurrency(remaining)} por ${payment.concept}.`,
      p_type: isAbono ? 'payment' : 'success',
      p_link: '/my-payments',
    }).then(() => undefined, () => undefined);
  }

  return { ok: true, isAbono, abono, saldoPendiente };
}

/**
 * Un solo aviso por responsable cuando un comprobante cubrió varios cobros:
 * «confirmó tu pago de $450.000 por Septiembre 2026, Octubre 2026 y Noviembre 2026».
 * Con lo que DE VERDAD quedó: si alguno quedó como abono, el aviso lo dice.
 * No bloquea: si falla, la aprobación ya quedó hecha.
 */
export async function notifyGroupApproved(
  approved: ReadonlyArray<{ payment: ApprovablePayment; label: string; isAbono?: boolean; abono?: number; saldoPendiente?: number }>,
  schoolName?: string | null,
): Promise<void> {
  const byRecipient = new Map<string, { total: number; labels: string[]; abonos: string[] }>();
  for (const { payment, label, isAbono, abono, saldoPendiente } of approved) {
    const recipientId = payment.parent_id || payment.user_id;
    if (!recipientId) continue;
    const entry = byRecipient.get(recipientId) ?? { total: 0, labels: [], abonos: [] };
    if (isAbono) {
      entry.abonos.push(`un abono de ${formatCurrency(abono ?? 0)} por ${label} (saldo pendiente ${formatCurrency(saldoPendiente ?? 0)})`);
    } else {
      entry.total += abono !== undefined ? abono : remainingOf(payment);
      entry.labels.push(label);
    }
    byRecipient.set(recipientId, entry);
  }
  const escuela = schoolName || 'La escuela';
  await Promise.all([...byRecipient].map(([recipientId, { total, labels, abonos }]) => {
    const partes: string[] = [];
    if (labels.length > 0) partes.push(`confirmó tu pago de ${formatCurrency(total)} por ${joinSpanish(labels)}`);
    if (abonos.length > 0) partes.push(`registró ${joinSpanish(abonos)}`);
    return supabase.rpc('notify_user', {
      p_user_id: recipientId,
      p_title: abonos.length > 0 ? '💰 Pago registrado' : '✅ Pago confirmado',
      p_message: `${escuela} ${partes.join(' y ')}.`,
      p_type: abonos.length > 0 ? 'payment' : 'success',
      p_link: '/my-payments',
    }).then(() => undefined, () => undefined);
  }));
}
