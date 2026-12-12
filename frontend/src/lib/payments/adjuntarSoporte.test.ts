import { describe, it, expect, vi, beforeEach } from 'vitest';

// `post` es una función común (no vi.fn) para poder simular un rechazo: vitest 4 da por fallida una prueba cuya
// vi.fn() lanza, aunque el código la atrape. Las llamadas se anotan a mano.
const llamadas = vi.hoisted(() => ({ calls: [] as unknown[][], impl: (async () => ({})) as (...a: unknown[]) => Promise<unknown> }));
vi.mock('@/lib/api/bffClient', () => {
  class BFFError extends Error {
    status: number; body?: unknown;
    constructor(status: number, message: string, body?: unknown) { super(message); this.status = status; this.body = body; }
  }
  return { bffClient: { post: (...a: unknown[]) => { llamadas.calls.push(a); return llamadas.impl(...a); } }, BFFError };
});
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { BFFError } from '@/lib/api/bffClient';
import {
  elegibilidadSoporte, puedeAdjuntarSoporte, ofreceBotonAdjuntarSoporte, mensajeDeErrorAdjuntar, adjuntarSoporte,
  MENSAJE_SOPORTE_REPETIDO, NOTA_MAX,
} from './adjuntarSoporte';

describe('elegibilidadSoporte', () => {
  it('pagado por transferencia y sin soporte → listo', () => {
    expect(elegibilidadSoporte({ status: 'paid', payment_channel: 'transfer', receipt_url: null })).toEqual({ estado: 'listo' });
    expect(elegibilidadSoporte({ status: 'paid', payment_channel: 'manual', payment_method: 'transfer' })).toEqual({ estado: 'listo' });
  });
  it('en efectivo → cambia_metodo (se explica, no se sube)', () => {
    expect(elegibilidadSoporte({ status: 'paid', payment_channel: 'cash', receipt_url: null })).toEqual({ estado: 'cambia_metodo' });
  });
  it('ya tiene soporte, no está pagado o es de pasarela → no', () => {
    expect(elegibilidadSoporte({ status: 'paid', payment_channel: 'transfer', receipt_url: 'u/a.png' })).toEqual({ estado: 'no' });
    expect(elegibilidadSoporte({ status: 'pending', payment_channel: 'transfer' })).toEqual({ estado: 'no' });
    expect(elegibilidadSoporte({ status: 'paid', payment_channel: 'transfer', wompi_transaction_id: 'w1' })).toEqual({ estado: 'no' });
    expect(elegibilidadSoporte({ status: 'paid', payment_channel: 'saldo_a_favor' })).toEqual({ estado: 'no' });
    expect(elegibilidadSoporte(null)).toEqual({ estado: 'no' });
  });
});

describe('puedeAdjuntarSoporte', () => {
  it('solo la administración', () => {
    for (const r of ['owner', 'admin', 'school_admin', 'super_admin']) expect(puedeAdjuntarSoporte(r)).toBe(true);
    for (const r of ['coach', 'accountant', 'parent', 'athlete', null, undefined]) expect(puedeAdjuntarSoporte(r as any)).toBe(false);
  });
});

describe('ofreceBotonAdjuntarSoporte', () => {
  it('se ofrece en transferencia pagada sin soporte, a la administración', () => {
    expect(ofreceBotonAdjuntarSoporte('owner', { status: 'paid', payment_channel: 'transfer' })).toBe(true);
  });
  it('NO se ofrece en efectivo (primero «Corregir método»)', () => {
    expect(ofreceBotonAdjuntarSoporte('owner', { status: 'paid', payment_channel: 'cash' })).toBe(false);
  });
  it('no se ofrece a quien no administra, con soporte o sin pagar', () => {
    expect(ofreceBotonAdjuntarSoporte('coach', { status: 'paid', payment_channel: 'transfer' })).toBe(false);
    expect(ofreceBotonAdjuntarSoporte('owner', { status: 'paid', payment_channel: 'transfer', receipt_url: 'u/a.png' })).toBe(false);
    expect(ofreceBotonAdjuntarSoporte('owner', { status: 'pending', payment_channel: 'transfer' })).toBe(false);
  });
});

describe('mensajeDeErrorAdjuntar', () => {
  const e = (status: number, code: string, msg = 'x') => new BFFError(status, msg, { code });
  it('traduce los códigos', () => {
    expect(mensajeDeErrorAdjuntar(e(409, 'soporte_ya_vinculado'))).toBe(MENSAJE_SOPORTE_REPETIDO);
    expect(mensajeDeErrorAdjuntar(e(409, 'comprobante_otra_familia'))).toMatch(/otra familia/);
    expect(mensajeDeErrorAdjuntar(e(409, 'efectivo_corrige_primero'))).toMatch(/Corregir método/);
    expect(mensajeDeErrorAdjuntar(e(409, 'ya_tiene_soporte'))).toMatch(/ya tiene un soporte/);
    expect(mensajeDeErrorAdjuntar(e(403, 'sin_permiso'))).toMatch(/administración/);
    expect(mensajeDeErrorAdjuntar(e(500, 'rpc_faltante'))).toMatch(/todavía no está activa/);
  });
  it('un error cualquiera no filtra detalles del servidor', () => {
    expect(mensajeDeErrorAdjuntar(new Error('boom'))).toBe('No se pudo adjuntar el soporte. Inténtalo de nuevo.');
    expect(mensajeDeErrorAdjuntar(e(500, 'error', 'stack interno'))).toBe('No se pudo adjuntar el soporte. Inténtalo de nuevo.');
  });
});

describe('adjuntarSoporte', () => {
  beforeEach(() => { llamadas.calls.length = 0; llamadas.impl = async () => ({}); });

  it('sin archivo no llama al servidor', async () => {
    const r = await adjuntarSoporte({ paymentId: 'p1', receiptUrl: '' });
    expect(r).toMatchObject({ ok: false });
    expect(llamadas.calls).toHaveLength(0);
  });
  it('nota demasiado larga no llama al servidor', async () => {
    const r = await adjuntarSoporte({ paymentId: 'p1', receiptUrl: 'u/a.png', nota: 'x'.repeat(NOTA_MAX + 1) });
    expect(r).toMatchObject({ ok: false });
    expect(llamadas.calls).toHaveLength(0);
  });
  it('manda solo la ruta y la nota (nunca huella ni lectura) al endpoint del pago', async () => {
    llamadas.impl = async () => ({ ok: true, receiptUrl: 'u/a.png', valorLeido: 1, valorPagado: 1, aviso: null, mesCerrado: false });
    const r = await adjuntarSoporte({ paymentId: 'p 1', receiptUrl: 'u/a.png', nota: '  por WhatsApp ' });
    expect(r).toMatchObject({ ok: true });
    expect(llamadas.calls).toEqual([['/api/v1/payments/p%201/attach-receipt', { receipt_url: 'u/a.png', nota: 'por WhatsApp' }]]);
  });
  it('un rechazo del servidor vuelve como mensaje, sin lanzar', async () => {
    llamadas.impl = async () => { throw new BFFError(409, 'x', { code: 'soporte_ya_vinculado' }); };
    const r = await adjuntarSoporte({ paymentId: 'p1', receiptUrl: 'u/a.png' });
    expect(r).toEqual({ ok: false, message: MENSAJE_SOPORTE_REPETIDO });
  });
});
