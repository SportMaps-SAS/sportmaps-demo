import { describe, expect, it } from 'vitest';
import {
  esCobroAplicable, formatearPesos, mensajeDeErrorAplicar, mensajeExito, normalizarResultado,
  normalizarSaldoInfo, parsearMonto, puedeOfrecerAplicar, validarMontoAplicar,
} from './aplicarSaldoAFavor';

describe('formatearPesos', () => {
  it('separa miles con punto', () => {
    expect(formatearPesos(0)).toBe('$0');
    expect(formatearPesos(12500)).toBe('$12.500');
    expect(formatearPesos(1250000)).toBe('$1.250.000');
  });
});

describe('normalizarSaldoInfo / normalizarResultado', () => {
  it('lee los campos del contrato y nunca devuelve negativos ni NaN', () => {
    expect(normalizarSaldoInfo({ habilitado: true, saldo_disponible: '50000', tope_aplicable: 30000 }))
      .toEqual({ habilitado: true, saldoDisponible: 50000, topeAplicable: 30000 });
    expect(normalizarSaldoInfo(null)).toEqual({ habilitado: false, saldoDisponible: 0, topeAplicable: 0 });
    expect(normalizarSaldoInfo({ habilitado: 'si', saldo_disponible: -5, tope_aplicable: 'x' }))
      .toEqual({ habilitado: false, saldoDisponible: 0, topeAplicable: 0 });
    expect(normalizarResultado({ monto_aplicado: 20000, saldo_restante: 5000, estado: 'paid' }))
      .toEqual({ montoAplicado: 20000, saldoRestante: 5000, estado: 'paid' });
    expect(normalizarResultado({ monto_aplicado: 1, saldo_restante: 0, estado_nuevo: 'paid' }).estado).toBe('paid');
    expect(normalizarResultado(undefined)).toEqual({ montoAplicado: 0, saldoRestante: 0, estado: null });
  });
});

describe('esCobroAplicable / puedeOfrecerAplicar', () => {
  const info = { habilitado: true, saldoDisponible: 10000, topeAplicable: 10000 };
  it('mensualidad (o sin categoría) nunca: se descuenta sola', () => {
    expect(esCobroAplicable({ payment_category: 'mensualidad', status: 'pending' })).toBe(false);
    expect(esCobroAplicable({ payment_category: null, status: 'overdue' })).toBe(false);
  });
  it('otras categorías abiertas sí; cerradas o en revisión no', () => {
    expect(esCobroAplicable({ payment_category: 'copa', status: 'pending' })).toBe(true);
    expect(esCobroAplicable({ payment_category: 'torneo', status: 'overdue' })).toBe(true);
    expect(esCobroAplicable({ payment_category: 'torneo', status: 'partial' })).toBe(true);
    expect(esCobroAplicable({ payment_category: 'copa', status: 'paid' })).toBe(false);
    expect(esCobroAplicable({ payment_category: 'copa', status: 'awaiting_approval' })).toBe(false);
  });
  it('el botón exige interruptor y saldo', () => {
    const copa = { payment_category: 'copa', status: 'pending' };
    expect(puedeOfrecerAplicar(info, copa)).toBe(true);
    expect(puedeOfrecerAplicar({ ...info, habilitado: false }, copa)).toBe(false);
    expect(puedeOfrecerAplicar({ ...info, saldoDisponible: 0 }, copa)).toBe(false);
    expect(puedeOfrecerAplicar(null, copa)).toBe(false);
    expect(puedeOfrecerAplicar(info, { payment_category: 'mensualidad', status: 'pending' })).toBe(false);
  });
});

describe('parsearMonto', () => {
  it('acepta formatos colombianos y simples', () => {
    expect(parsearMonto('12500')).toBe(12500);
    expect(parsearMonto('12.500')).toBe(12500);
    expect(parsearMonto('$ 1.250.000')).toBe(1250000);
    expect(parsearMonto('12.500,00')).toBe(12500);
    expect(parsearMonto('12500.50')).toBe(12501);
    expect(parsearMonto('12,500')).toBe(12500);
  });
  it('rechaza vacío y texto', () => {
    expect(parsearMonto('')).toBeNull();
    expect(parsearMonto('abc')).toBeNull();
    expect(parsearMonto('-5')).toBeNull();
  });
});

describe('validarMontoAplicar', () => {
  it('válido hasta el tope inclusive', () => {
    expect(validarMontoAplicar('30000', 30000)).toEqual({ ok: true, monto: 30000 });
    expect(validarMontoAplicar('1', 30000)).toEqual({ ok: true, monto: 1 });
  });
  it('rechaza cero, vacío, pasarse del tope y tope cero', () => {
    expect(validarMontoAplicar('0', 30000).ok).toBe(false);
    expect(validarMontoAplicar('', 30000).ok).toBe(false);
    const r = validarMontoAplicar('30001', 30000);
    expect(r.ok).toBe(false);
    if (r.ok === false) expect(r.error).toContain('$30.000');
    expect(validarMontoAplicar('100', 0).ok).toBe(false);
  });
});

describe('mensajes', () => {
  it('éxito', () => {
    expect(mensajeExito({ montoAplicado: 20000, saldoRestante: 5000, estado: 'paid' }))
      .toBe('Se aplicaron $20.000 de saldo a favor. El cobro quedó pagado. Quedan $5.000 a favor.');
    expect(mensajeExito({ montoAplicado: 20000, saldoRestante: 0, estado: 'partial' }))
      .toBe('Se aplicaron $20.000 de saldo a favor. Ya no queda saldo a favor.');
  });
  it('errores: RPC faltante, permisos y mensaje en español de la base', () => {
    expect(mensajeDeErrorAplicar({ code: 'PGRST202', message: 'Could not find the function' })).toContain('todavía no está activa');
    expect(mensajeDeErrorAplicar({ code: '42501', message: 'x' })).toContain('administración');
    expect(mensajeDeErrorAplicar({ message: 'tope_excedido: El monto supera el saldo aplicable.' })).toBe('El monto supera el saldo aplicable.');
    expect(mensajeDeErrorAplicar({ message: 'La escuela no tiene activo el saldo a favor.' })).toBe('La escuela no tiene activo el saldo a favor.');
    expect(mensajeDeErrorAplicar(null)).toBe('No se pudo aplicar el saldo a favor.');
  });
});

import { mensajeExitoHermana, puedeOfrecerAplicarConHermanas, topeDeHermana } from './aplicarSaldoAFavor';

describe('saldo de una hermana', () => {
  const copa = { payment_category: 'torneo', status: 'pending' };
  const sinSaldoPropio = { habilitado: true, saldoDisponible: 0, topeAplicable: 0 };

  it('ofrece aplicar si no hay saldo propio pero una hermana sí tiene', () => {
    expect(puedeOfrecerAplicarConHermanas(sinSaldoPropio, copa, 30_000)).toBe(true);
    expect(puedeOfrecerAplicarConHermanas(sinSaldoPropio, copa, 0)).toBe(false);
  });

  it('con saldo propio sigue ofreciéndolo, y respeta habilitación y categoría', () => {
    expect(puedeOfrecerAplicarConHermanas({ ...sinSaldoPropio, saldoDisponible: 5_000 }, copa, 0)).toBe(true);
    expect(puedeOfrecerAplicarConHermanas({ ...sinSaldoPropio, habilitado: false }, copa, 30_000)).toBe(false);
    expect(puedeOfrecerAplicarConHermanas(sinSaldoPropio, { payment_category: 'mensualidad', status: 'pending' }, 30_000)).toBe(false);
    expect(puedeOfrecerAplicarConHermanas(null, copa, 30_000)).toBe(false);
  });

  it('el tope es lo menor entre el saldo de la hermana y lo pendiente (nunca negativo)', () => {
    expect(topeDeHermana(30_000, 100_000)).toBe(30_000);
    expect(topeDeHermana(30_000, 10_000)).toBe(10_000);
    expect(topeDeHermana(30_000, undefined)).toBe(30_000);
    expect(topeDeHermana(-5, 10_000)).toBe(0);
    expect(topeDeHermana(30_000, 0)).toBe(0);
    expect(topeDeHermana(12_500.9, 99_999)).toBe(12_500);
  });

  it('el mensaje nombra a la hermana y dice si el cobro quedó pagado', () => {
    const r = { montoAplicado: 10_000, saldoRestante: 0, estado: 'paid' };
    expect(mensajeExitoHermana(r, 'Hermana Uno')).toBe('Se aplicaron $10.000 del saldo a favor de Hermana Uno. El cobro quedó pagado.');
    expect(mensajeExitoHermana({ ...r, estado: 'pending' }, null)).toBe('Se aplicaron $10.000 del saldo a favor de su hermana.');
  });
});
