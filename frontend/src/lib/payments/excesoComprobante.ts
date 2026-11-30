/**
 * «Registrar pago» con más plata que la que dice el comprobante (quinta
 * auditoría de pagos seguros, B1/B3/B4; migración 20261127130504 v5).
 *
 * El libro de comprobantes no deja acreditar con un comprobante más de lo que
 * vale. Cuando la familia pagó con DOS transferencias (y solo se adjunta una) o
 * mandó el resto en efectivo, la escuela lo confirma explícitamente: escribe el
 * valor del comprobante y una nota en la MISMA operación, y lo que pasa del
 * comprobante queda en el libro como «otro medio» con esa nota.
 *   · Un cobro (UPDATE / INSERT directo): receipt_amount_confirmed = lectura +
 *     receipt_amount_change_reason = nota (camposConfirmacionComprobante).
 *   · Varios cobros (register_manual_payments[_familia]): p_nota_otro_medio.
 */

/** Mínimo de caracteres de la nota (la base pide lo mismo). */
export const NOTA_MINIMA = 5;

/** Pura: ¿la nota sirve? (la base exige al menos 5 caracteres sin espacios a los lados). */
export function notaValida(nota: string | null | undefined): boolean {
  return (nota ?? '').trim().length >= NOTA_MINIMA;
}

/**
 * Pura: cuánto pasa lo que se registra de lo que dice el comprobante (0 si no
 * pasa). Misma tolerancia que la base (0,5 % + $1). Sin lectura en pesos no se
 * sabe: 0 (la base usa lo que la escuela registra como valor).
 */
export function excesoSobreComprobante(montoRegistrado: number, lecturaCop: number | null | undefined): number {
  const lectura = Number(lecturaCop);
  const monto = Number(montoRegistrado);
  if (!Number.isFinite(lectura) || lectura <= 0 || !Number.isFinite(monto) || monto <= 0) return 0;
  if (monto <= lectura * 1.005 + 1) return 0;
  return Math.round(monto - lectura);
}

/** Pura: la lectura del comprobante en pesos colombianos, o null (otra moneda / sin lectura). */
export function lecturaEnPesos(monto: number | null | undefined, moneda: string | null | undefined): number | null {
  const m = Number(monto);
  if (monto === null || monto === undefined || !Number.isFinite(m) || m <= 0) return null;
  const cur = (moneda ?? '').trim().toUpperCase();
  return cur === '' || cur === 'COP' ? m : null;
}

/**
 * Pura: las columnas que confirman el valor del comprobante y la nota EN LA
 * MISMA sentencia que registra la plata (así la base autoriza el resto como
 * «otro medio»). Solo la administración puede escribirlas (la guarda las
 * ignora a cualquier otro rol).
 */
export function camposConfirmacionComprobante(lecturaCop: number, nota: string, userId: string, ahoraIso: string) {
  return {
    receipt_amount_confirmed: lecturaCop,
    receipt_amount_change_reason: nota.trim(),
    receipt_amount_confirmed_by: userId,
    receipt_amount_confirmed_at: ahoraIso,
  };
}

export interface ErrorRegistroPago {
  titulo: string;
  descripcion: string;
  /** La salida es confirmar que el resto llegó por otro medio (con nota). */
  pideConfirmar: boolean;
}

/**
 * Dónde está la salida «confirmo que el resto llegó por otro medio» cuando la
 * base responde supera_comprobante (sexta auditoría, UX):
 *   · casillaVisible: la casilla ya está en pantalla (el navegador vio que lo
 *     registrado pasa de la lectura);
 *   · puedeConfirmar: la casilla se puede mostrar ahora (varios cobros: la RPC
 *     recibe la nota; un cobro: hace falta la lectura del comprobante). Pasa
 *     cuando el comprobante ya acreditó una parte en este u otro cobro y lo que
 *     queda no alcanza: el navegador no lo sabe, la base sí.
 * Sin opciones se asume la casilla visible (comportamiento anterior).
 */
export interface OpcionesErrorRegistro {
  casillaVisible?: boolean;
  puedeConfirmar?: boolean;
}

/**
 * Pura: el error de la base al registrar un pago, en palabras de la escuela.
 * El trigger del libro manda el código en `details` (supera_comprobante) y un
 * mensaje ya legible; las RPC lo mandan como prefijo del mensaje. Nunca pide
 * marcar una casilla que no está en pantalla.
 */
export function mensajeErrorRegistroPago(
  err: { message?: string | null; details?: string | null } | null | undefined,
  opciones: OpcionesErrorRegistro = {},
): ErrorRegistroPago | null {
  const m = String(err?.message ?? '');
  const d = String(err?.details ?? '');
  const casillaVisible = opciones.casillaVisible ?? true;
  const puedeConfirmar = opciones.puedeConfirmar ?? casillaVisible;
  const esSupera = d === 'supera_comprobante' || m.startsWith('supera_comprobante') || m.startsWith('El comprobante trae');
  if (esSupera || m.startsWith('nota_obligatoria')) {
    const titulo = esSupera ? 'El comprobante dice menos de lo que vas a registrar' : 'Falta la nota';
    if (casillaVisible) {
      return {
        titulo,
        descripcion: esSupera
          ? 'Si el resto llegó por otro medio (otra transferencia o efectivo), marca «Confirmo que el resto llegó por otro medio» y escribe cómo llegó. Si no, registra solo el valor del comprobante.'
          : 'Escribe cómo llegó el resto (por ejemplo «dos transferencias» o «el resto en efectivo»).',
        pideConfirmar: true,
      };
    }
    if (puedeConfirmar) {
      return {
        titulo,
        descripcion: 'Ese comprobante ya acreditó una parte en este u otro cobro y lo que queda no alcanza. Si el resto llegó por otro medio, marca la casilla que apareció abajo («Confirmo que el resto llegó por otro medio») y escribe cómo llegó. Si no, registra solo lo que queda del comprobante.',
        pideConfirmar: true,
      };
    }
    return {
      titulo,
      descripcion: 'Ese comprobante ya acreditó una parte en este u otro cobro y lo que queda no alcanza. Registra solo lo que queda del comprobante, o apruébalo desde la hoja de aprobación del cobro, donde puedes confirmar que el resto llegó por otro medio.',
      pideConfirmar: false,
    };
  }
  if (m.startsWith('comprobante_ya_acreditado') || m.startsWith('comprobante_ya_aplicado')) {
    return {
      titulo: 'Ese comprobante ya se usó',
      descripcion: 'Ese comprobante ya pagó este u otro cobro. Pide el comprobante del pago nuevo o, si llegó más plata por otro medio, confírmalo con una nota.',
      pideConfirmar: false,
    };
  }
  if (m.startsWith('comprobante_otra_familia')) {
    return {
      titulo: 'Ese comprobante es de otra familia',
      descripcion: 'Ya pagó cobros de otra familia. Si en realidad es de este cobro, muévelo desde el cobro donde quedó («Este comprobante es de otro cobro»).',
      pideConfirmar: false,
    };
  }
  return null;
}

/**
 * Pura: ¿se muestra la casilla «confirmo otro medio»? Cuando lo registrado
 * pasa de la lectura que vio el navegador, o cuando la base ya dijo que el
 * comprobante no alcanza (forzada tras el error) y se puede confirmar aquí.
 */
export function mostrarConfirmacionOtroMedio(exceso: number, lecturaCop: number | null, forzada: boolean): boolean {
  return (exceso > 0 && lecturaCop !== null) || forzada;
}
