/**
 * «Adjuntar soporte» a un pago YA registrado (spec adjuntar-soporte-a-pago-registrado).
 *
 * Un pago pagado por transferencia sin comprobante («N/A» en la columna Soporte) recibe el archivo
 * después. El navegador sube el archivo a `payment-receipts` ({uid}/…) y manda solo la ruta: el BFF
 * lee el archivo guardado, calcula la huella y llama la RPC `adjuntar_soporte_a_pago` con la sesión
 * de la administración. No cambia plata, fecha, método ni estado.
 */
import { bffClient, BFFError } from '@/lib/api/bffClient';
import { metodoCorregible, type PagoCorregible } from '@/lib/payments/corregirMetodoPago';

export const NOTA_MAX = 200;

export interface PagoParaSoporte extends PagoCorregible {
  receipt_url?: string | null;
}

export type ElegibilidadSoporte =
  | { estado: 'listo' }
  | { estado: 'cambia_metodo' }
  | { estado: 'no' };

/**
 * Pura: ¿se ofrece «Adjuntar soporte» y en qué estado? Pagado, sin soporte, por transferencia (o en
 * efectivo: ahí se explica que primero se corrige el método). Pasarela, saldo a favor u otro medio: no.
 * La base es la que decide; esto solo evita ofrecer el botón donde no aplica.
 */
export function elegibilidadSoporte(p: PagoParaSoporte | null | undefined): ElegibilidadSoporte {
  if (!p || p.status !== 'paid' || p.receipt_url) return { estado: 'no' };
  const metodo = metodoCorregible(p);
  if (metodo === 'transfer') return { estado: 'listo' };
  if (metodo === 'cash') return { estado: 'cambia_metodo' };
  return { estado: 'no' };
}

/** Pura: solo la administración de la escuela ve el botón (owner, admin, school_admin, super_admin). */
export function puedeAdjuntarSoporte(rol: string | null | undefined): boolean {
  return rol === 'owner' || rol === 'admin' || rol === 'school_admin' || rol === 'super_admin';
}

/**
 * Pura: ¿se muestra el botón «Adjuntar soporte» en la fila del Historial? Solo la administración y solo
 * donde de verdad se puede (pagado, sin soporte, transferencia). En efectivo NO se ofrece: la base lo
 * rechaza (`efectivo_corrige_primero`) y el camino es «Corregir método», que ya tiene su botón.
 */
export function ofreceBotonAdjuntarSoporte(rol: string | null | undefined, p: PagoParaSoporte | null | undefined): boolean {
  return puedeAdjuntarSoporte(rol) && elegibilidadSoporte(p).estado === 'listo';
}

export interface RespuestaAdjuntar {
  ok: true;
  receiptUrl: string;
  valorLeido: number | null;
  valorPagado: number;
  aviso: string | null;
  mesCerrado: boolean;
}

export const MENSAJE_SOPORTE_REPETIDO =
  'Este soporte ya está vinculado a otro pago de la escuela. Revísalo en Validación de Cobros antes de adjuntarlo aquí.';

/** Pura: el error del BFF en palabras de la escuela. */
export function mensajeDeErrorAdjuntar(err: unknown): string {
  const status = err instanceof BFFError ? err.status : undefined;
  const code = err instanceof BFFError ? String((err.body as { code?: string } | null)?.code ?? '') : '';
  const msg = err instanceof Error ? err.message : '';
  if (code === 'soporte_ya_vinculado') return MENSAJE_SOPORTE_REPETIDO;
  if (code === 'comprobante_otra_familia') {
    return 'Este soporte ya respaldó un pago de otra familia. Si es de este cobro, muévelo desde el cobro donde quedó («Este comprobante es de otro cobro»).';
  }
  if (code === 'efectivo_corrige_primero') {
    return 'El pago figura en efectivo. Usa «Corregir método» para pasarlo a transferencia y luego adjunta el soporte.';
  }
  if (code === 'ya_tiene_soporte') return 'Este pago ya tiene un soporte adjunto. Actualiza la lista.';
  if (code === 'pago_no_pagado') return 'Solo se adjunta el soporte a pagos ya registrados como pagados. Actualiza la lista.';
  if (code === 'metodo_no_adjuntable') return 'Este pago no se registró como transferencia (pasarela, caja, saldo a favor u otro medio).';
  if (code === 'libro_ya_respalda') return 'El libro de comprobantes ya respalda lo pagado en este cobro. Revísalo en Validación de Cobros.';
  if (code === 'rpc_faltante') return 'Esta opción todavía no está activa (falta una actualización del servidor). Inténtalo más tarde.';
  if (status === 403 || code === 'sin_permiso') return 'Solo la administración de la escuela puede adjuntar el soporte.';
  if (status === 404) return 'No encontramos ese pago. Actualiza la lista.';
  if (status === 429) return 'Demasiados intentos. Espera un minuto e inténtalo de nuevo.';
  if (status && status < 500 && msg) return msg;
  return 'No se pudo adjuntar el soporte. Inténtalo de nuevo.';
}

/** POST /api/v1/payments/:id/attach-receipt. Nunca lanza: devuelve el mensaje listo para mostrar. */
export async function adjuntarSoporte(args: {
  paymentId: string;
  receiptUrl: string;
  nota?: string;
}): Promise<RespuestaAdjuntar | { ok: false; message: string }> {
  if (!args.receiptUrl) return { ok: false, message: 'Primero sube el archivo del soporte.' };
  const nota = (args.nota ?? '').trim();
  if (nota.length > NOTA_MAX) return { ok: false, message: `La nota no puede pasar de ${NOTA_MAX} caracteres.` };
  try {
    const r = await bffClient.post<RespuestaAdjuntar>(
      `/api/v1/payments/${encodeURIComponent(args.paymentId)}/attach-receipt`,
      { receipt_url: args.receiptUrl, ...(nota ? { nota } : {}) },
    );
    return r;
  } catch (err) {
    return { ok: false, message: mensajeDeErrorAdjuntar(err) };
  }
}
