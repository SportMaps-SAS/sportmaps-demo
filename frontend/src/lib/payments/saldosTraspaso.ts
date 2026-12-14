/**
 * «Saldos a favor»: separa los traspasos entre hermanas del «Pagó de más» y «Ya descontado».
 *
 * Desde la migración 20261214105320 la base (`_saldos_a_favor`) ya NO cuenta el crédito recibido de una
 * hermana ni su consumo inmediato: la destinataria no aparece como «pagó de más». Esta función ya no
 * resta nada; solo ANOTA, para mostrarlo en pantalla, cuánto recibió y cuánto pasó cada deportista
 * (el débito de la que cede el saldo sigue dentro de «Ya descontado»).
 * Distingue los traspasos por el texto fijo de la razón.
 */

export const RAZON_TRASPASO_RECIBIDO = 'Saldo recibido de una hermana';
export const RAZON_TRASPASO_ENVIADO = 'Saldo pasado a una hermana por la administración';

export interface FilaSaldo {
  dueno: string;
  nombre: string;
  generado: number;
  consumido: number;
  disponible: number;
  ultimo_movimiento: string | null;
}

export interface AjusteDeSaldo {
  id: string;
  payment_id: string;
  kind: string;
  amount: number | string | null;
  reason_text: string | null;
  reverts_id: string | null;
}

export interface FilaSaldoVista extends FilaSaldo {
  /** Saldo que esta deportista recibió de una hermana (la base ya lo excluye de generado/consumido). */
  recibidoDeHermana: number;
  /** Saldo que esta deportista pasó a una hermana (sigue dentro de «Ya descontado»). */
  pasadoAHermana: number;
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Pura. `duenoDePago` traduce el id de un cobro al «dueño» del saldo (`c:<child_id>`).
 * Los ajustes revertidos (los que otro ajuste revierte, y los que son una reversión) no cuentan.
 * Si algo no se puede ubicar, la fila queda como vino de la base.
 */
export function separarTraspasos(
  filas: FilaSaldo[],
  ajustes: AjusteDeSaldo[],
  duenoDePago: (paymentId: string) => string | null,
): FilaSaldoVista[] {
  const revertidos = new Set<string>();
  for (const a of ajustes) if (a.reverts_id) revertidos.add(a.reverts_id);

  const recibido = new Map<string, number>();
  const enviado = new Map<string, number>();
  for (const a of ajustes) {
    if (a.reverts_id || revertidos.has(a.id)) continue;
    const dueno = duenoDePago(a.payment_id);
    if (!dueno) continue;
    const monto = num(a.amount);
    if (monto <= 0) continue;
    if (a.kind === 'saldo_a_favor' && a.reason_text === RAZON_TRASPASO_RECIBIDO) {
      recibido.set(dueno, (recibido.get(dueno) ?? 0) + monto);
    } else if (a.kind === 'descuento' && a.reason_text === RAZON_TRASPASO_ENVIADO) {
      enviado.set(dueno, (enviado.get(dueno) ?? 0) + monto);
    }
  }

  return filas.map((f) => ({
    ...f,
    recibidoDeHermana: recibido.get(f.dueno) ?? 0,
    pasadoAHermana: Math.min(enviado.get(f.dueno) ?? 0, f.consumido),
  }));
}
