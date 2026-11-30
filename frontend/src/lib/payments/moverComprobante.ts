/**
 * «Este comprobante es de otro cobro» (migración 20261127130509).
 *
 * Incidente Monster (2026-11-18/20): un comprobante de $205.000 de la hija quedó
 * en el torneo ($85.000) de la mamá. La escuela abrió una aclaración y la
 * ACEPTÓ con la nota «no corresponde a torneo, sino a mensualidad de nov y
 * uniformes»: el diálogo solo sabía aprobar ESE cobro. Ahora el comprobante se
 * mueve a los cobros correctos (de la misma familia o de otra persona de la
 * escuela), que quedan POR APROBAR; el cobro de origen vuelve a como estaba.
 *
 * - `cobros_candidatos_para_comprobante`: cobros abiertos de la familia del
 *   teléfono (todas sus cuentas y fichas) o buscados por nombre, el reclamo que
 *   la familia dejó por WhatsApp y cuántas cuentas tiene el teléfono.
 * - `mover_comprobante_a_cobros`: la operación, transaccional, en la base.
 */
import { supabase } from '@/integrations/supabase/client';

export interface CandidatoCobro {
  id: string;
  concept: string | null;
  amount: number;
  /** Lo que falta por pagar: amount − pronto pago − abonos. */
  saldo: number;
  status: string;
  due_date: string | null;
  period_year?: number | null;
  period_month?: number | null;
  payment_category?: string | null;
  persona: string | null;
  acudiente: string | null;
  /** Ligado al teléfono o a la familia del cobro de origen (no por búsqueda). */
  de_la_familia: boolean;
  /** Ya comparte este mismo archivo (un comprobante de varios cobros). */
  comparte_comprobante?: boolean;
  /** Ya tiene la huella/referencia de un comprobante (p. ej. un abono aprobado). */
  tiene_huella?: boolean;
}

export interface ReclamoFamilia {
  texto: string;
  at: string | null;
}

export interface CandidatosComprobante {
  telefono: string | null;
  cuentas: number;
  varias_identidades: boolean;
  /** Valor del comprobante (lectura propia o del grupo, o el confirmado). null = sin leer. */
  monto_comprobante: number | null;
  /** Lo que ese mismo archivo ya pagó en cobros aprobados. */
  ya_acreditado: number;
  cobros: CandidatoCobro[];
  reclamos: ReclamoFamilia[];
}

export interface ResultadoMover {
  ok: true;
  principal: string;
  destinos: string[];
  veredicto: string | null;
  monto_comprobante: number | null;
  acreditado_en_otros?: number;
  /** Lo que el comprobante había acreditado en el cobro de origen y se reversó al moverlo (libro). */
  reversado_en_origen?: number;
  disponible?: number;
  misma_familia?: boolean;
  aviso_familia?: boolean;
  suma_destinos: number;
  glosas_cerradas: string[];
}

// Las RPC nuevas aún no están en types.ts (se regeneran al final del lote).
const rpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>)(fn, args);

/**
 * Pura: ¿el error dice que la RPC NO EXISTE en la base (migración 20261127130509
 * sin aplicar, o PostgREST sin recargar el esquema)? El front puede subir antes
 * que la migración: en esa ventana el botón «Otro cobro» explica qué pasa en vez
 * de fallar con un error técnico.
 */
export function esRpcFaltante(err: { code?: string; message?: string; status?: number } | null | undefined): boolean {
  if (!err) return false;
  const m = String(err.message ?? '');
  return err.code === 'PGRST202' || err.code === '42883' || err.status === 404
    || /Could not find the function/i.test(m) || /function .* does not exist/i.test(m);
}

/** Mensaje para la escuela cuando la opción aún no está disponible en la base. */
export const MENSAJE_MOVER_NO_DISPONIBLE =
  'Esta opción todavía no está activa (falta una actualización del servidor). Mientras tanto, rechaza el comprobante '
  + 'con el motivo y pídele a la familia que lo envíe para el cobro correcto.';

export type EstadoCandidatos =
  | { estado: 'ok'; datos: CandidatosComprobante }
  | { estado: 'no_disponible' }
  | { estado: 'error' };

/** Nunca lanza. Distingue «la RPC no existe» de un error cualquiera. */
export async function cargarCandidatosConEstado(paymentId: string, buscar?: string): Promise<EstadoCandidatos> {
  try {
    const { data, error } = await rpc('cobros_candidatos_para_comprobante', {
      p_payment_id: paymentId,
      p_buscar: buscar && buscar.trim().length >= 3 ? buscar.trim() : null,
    });
    if (error) return esRpcFaltante(error) ? { estado: 'no_disponible' } : { estado: 'error' };
    if (!data) return { estado: 'error' };
    return { estado: 'ok', datos: normalizarCandidatos(data) };
  } catch (e) {
    return esRpcFaltante(e as { code?: string; message?: string }) ? { estado: 'no_disponible' } : { estado: 'error' };
  }
}

/** Nunca lanza: sin la RPC (migración sin aplicar) o con error, null. */
export async function cargarCandidatos(paymentId: string, buscar?: string): Promise<CandidatosComprobante | null> {
  const r = await cargarCandidatosConEstado(paymentId, buscar);
  return r.estado === 'ok' ? r.datos : null;
}

/** Pura: lo que devuelve la RPC → tipos seguros (números como número, listas siempre). */
export function normalizarCandidatos(data: unknown): CandidatosComprobante {
  const d = (data ?? {}) as Record<string, unknown>;
  const cobros = Array.isArray(d.cobros) ? (d.cobros as Record<string, unknown>[]) : [];
  const reclamos = Array.isArray(d.reclamos) ? (d.reclamos as Record<string, unknown>[]) : [];
  return {
    telefono: typeof d.telefono === 'string' ? d.telefono : null,
    cuentas: Number(d.cuentas) || 0,
    varias_identidades: d.varias_identidades === true,
    monto_comprobante: d.monto_comprobante == null || Number.isNaN(Number(d.monto_comprobante)) ? null : Number(d.monto_comprobante),
    ya_acreditado: Number(d.ya_acreditado) || 0,
    cobros: cobros.map((c) => ({
      id: String(c.id),
      concept: (c.concept as string | null) ?? null,
      amount: Number(c.amount) || 0,
      saldo: Number(c.saldo) || 0,
      status: String(c.status ?? ''),
      due_date: (c.due_date as string | null) ?? null,
      period_year: (c.period_year as number | null) ?? null,
      period_month: (c.period_month as number | null) ?? null,
      payment_category: (c.payment_category as string | null) ?? null,
      persona: (c.persona as string | null) ?? null,
      acudiente: (c.acudiente as string | null) ?? null,
      de_la_familia: c.de_la_familia === true,
      comparte_comprobante: c.comparte_comprobante === true,
      tiene_huella: c.tiene_huella === true,
    })),
    reclamos: reclamos
      .map((r) => ({ texto: textoDelReclamo(String(r.texto ?? '')), at: (r.at as string | null) ?? null }))
      .filter((r) => r.texto.length > 0),
  };
}

/**
 * Pura: el error_message de la bandeja trae el código adelante
 * («reclamo_del_cliente: la familia corrige … : «…» (tras …) | aviso_…»).
 * A la escuela se le muestra solo lo que dijo la familia.
 */
export function textoDelReclamo(em: string): string {
  let s = em.replace(/^reclamo_del_cliente:\s*/, '');
  const corte = s.indexOf(' | ');
  if (corte >= 0) s = s.slice(0, corte);
  return s.trim();
}

export async function moverComprobante(args: {
  origenId: string;
  destinos: string[];
  nota: string;
  montoConfirmado?: number | null;
}): Promise<{ ok: true; data: ResultadoMover } | { ok: false; message: string }> {
  try {
    const { data, error } = await rpc('mover_comprobante_a_cobros', {
      p_origen: args.origenId,
      p_destinos: args.destinos,
      p_nota: args.nota.trim(),
      p_monto_confirmado: args.montoConfirmado ?? null,
    });
    if (error) return { ok: false, message: mensajeDeErrorMover(error) };
    return { ok: true, data: data as ResultadoMover };
  } catch (e) {
    return { ok: false, message: mensajeDeErrorMover(e as { message?: string }) };
  }
}

/** Pura: el error de la RPC en palabras de la escuela. */
export function mensajeDeErrorMover(err: { code?: string; message?: string } | null | undefined): string {
  const m = String(err?.message ?? '');
  if (esRpcFaltante(err)) return MENSAJE_MOVER_NO_DISPONIBLE;
  if (m.startsWith('comprobante_ya_acreditado')) {
    return 'Ese comprobante ya se acreditó completo en otros cobros: no queda nada para mover.';
  }
  if (m.startsWith('comprobante_otra_familia')) {
    return 'Ese comprobante ya pagó cobros de otra familia. Muévelo desde el cobro donde quedó.';
  }
  if (m.startsWith('cobro_cambio')) return 'El cobro o su comprobante cambiaron mientras tanto. Actualiza la lista y vuelve a intentarlo.';
  if (m.startsWith('sin_comprobante')) return 'Este cobro ya no tiene comprobante (pudo moverse o rechazarse). Actualiza la lista.';
  if (m.startsWith('supera_monto')) return 'Los cobros elegidos suman más de lo que queda del comprobante. Desmarca alguno.';
  if (m.startsWith('sin_monto')) return 'El comprobante no tiene valor leído: escribe el valor del comprobante.';
  if (m.startsWith('comprobante_ya_aplicado')) return 'Ese comprobante ya se acreditó completo en otros cobros: no queda nada para mover.';
  if (m.startsWith('destino_con_huella')) return 'Los cobros elegidos ya tienen el comprobante de un abono aprobado. Elige también un cobro sin comprobante.';
  if (m.startsWith('destino_otra_escuela')) return 'Algún cobro elegido no es de esta escuela. Actualiza la lista.';
  if (m.startsWith('destino_invalido')) return 'Algún cobro elegido ya tiene otro comprobante o no está pendiente. Actualiza la lista.';
  if (m.startsWith('cobro_no_movible')) return 'Este cobro ya está aprobado: no se puede mover su comprobante desde aquí.';
  if (m.startsWith('nota_obligatoria')) return 'Escribe por qué el comprobante es de otro cobro.';
  if (m.startsWith('sin_destinos')) return 'Elige al menos un cobro.';
  if (m.startsWith('sin_permiso') || err?.code === '42501') return 'Solo la administración de la escuela puede mover comprobantes.';
  return m || 'No se pudo mover el comprobante.';
}

/**
 * Pura: ¿la nota de la escuela dice que el comprobante NO es de este cobro?
 * Caso real: «Se acepta el pago pero no corresponde a torneo, sino a
 * mensualidad de nov y uniformes de entreno».
 */
export function notaDiceQueNoCorresponde(nota: string | null | undefined): boolean {
  const s = (nota ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (!s.trim()) return false;
  return /\bno corresponde\b/.test(s)
    || /\bno es (del?|para)\b/.test(s)
    // «es de la mensualidad», «es de mi hija»… pero NO «el pago es de $150.000».
    || /\bes del? (la |el |los |las |mi |su )?(mensualidad|matricula|inscripcion|uniformes?|torneo|clinica|hij[oa]|herman[oa]|otr[oa]s?|mes|cobro)\b/.test(s)
    || /\bsino (a|al|de|del|para)\b/.test(s)
    || /\b(es|era) para (otr[oa]|el hij|la hij|su herman)/.test(s);
}

/** Pura: «Aprobar este cobro: Torneo — María Paula». */
export function textoAprobarEsteCobro(concepto: string | null | undefined, persona: string | null | undefined): string {
  const c = (concepto ?? '').trim() || 'este cobro';
  const p = (persona ?? '').trim();
  return `Aprobar este cobro: ${c}${p ? ` — ${p}` : ''}`;
}

/**
 * Pura: suma de lo elegido contra lo que QUEDA del comprobante (valor − lo que
 * ese archivo ya pagó en otros cobros), con la misma regla que la base
 * (mover_comprobante_a_cobros, tolerancia 0,5 %): con varios cobros, o con parte
 * del comprobante ya acreditada, no pueden pedir más de lo que queda. Un solo
 * cobro sin nada acreditado sí: queda como abono al aprobar.
 */
export function resumenSeleccion(
  cobros: ReadonlyArray<Pick<CandidatoCobro, 'id' | 'saldo'>>,
  elegidos: ReadonlyArray<string>,
  montoComprobante: number | null | undefined,
  yaAcreditado = 0,
): { suma: number; disponible: number; excede: boolean; falta: number; sobra: number } {
  const set = new Set(elegidos);
  const suma = cobros.filter((c) => set.has(c.id)).reduce((s, c) => s + (Number(c.saldo) || 0), 0);
  const monto = Number(montoComprobante) || 0;
  const acreditado = Math.max(Number(yaAcreditado) || 0, 0);
  const disponible = monto > 0 ? Math.max(monto - acreditado, 0) : 0;
  const excede = monto > 0 && (elegidos.length > 1 || acreditado > 0) && suma > disponible * 1.005;
  return {
    suma,
    disponible,
    excede,
    falta: monto > 0 ? Math.max(suma - disponible, 0) : 0,
    sobra: monto > 0 ? Math.max(disponible - suma, 0) : 0,
  };
}
