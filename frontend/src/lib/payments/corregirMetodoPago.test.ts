import { describe, expect, it } from 'vitest';
import { mensajeDeErrorCorregir, metodoCorregible, metodoOpuesto, validarMotivo } from './corregirMetodoPago';

describe('metodoCorregible', () => {
  it('solo pagos pagados en efectivo o transferencia', () => {
    expect(metodoCorregible({ status: 'paid', payment_channel: 'cash', payment_method: 'cash' })).toBe('cash');
    expect(metodoCorregible({ status: 'paid', payment_channel: 'transfer', payment_method: 'transfer' })).toBe('transfer');
    expect(metodoCorregible({ status: 'pending', payment_channel: 'cash' })).toBeNull();
    expect(metodoCorregible({ status: 'partial', payment_channel: 'cash' })).toBeNull();
    expect(metodoCorregible(null)).toBeNull();
  });
  it('canal manual: vale el método; canal en línea o saldo a favor: no', () => {
    expect(metodoCorregible({ status: 'paid', payment_channel: 'manual', payment_method: 'transfer' })).toBe('transfer');
    expect(metodoCorregible({ status: 'paid', payment_channel: null, payment_method: 'cash' })).toBe('cash');
    expect(metodoCorregible({ status: 'paid', payment_channel: 'manual', payment_method: null })).toBeNull();
    expect(metodoCorregible({ status: 'paid', payment_channel: 'online', payment_method: 'card' })).toBeNull();
    expect(metodoCorregible({ status: 'paid', payment_channel: 'saldo_a_favor', payment_method: 'cash' })).toBeNull();
  });
  it('con huella de pasarela no se ofrece', () => {
    expect(metodoCorregible({ status: 'paid', payment_channel: 'transfer', wompi_transaction_id: 'w' })).toBeNull();
    expect(metodoCorregible({ status: 'paid', payment_channel: 'cash', provider_transaction_id: 'p' })).toBeNull();
  });
});

describe('metodoOpuesto y motivo', () => {
  it('opuesto', () => {
    expect(metodoOpuesto('cash')).toBe('transfer');
    expect(metodoOpuesto('transfer')).toBe('cash');
  });
  it('motivo de 3 a 200, recortado', () => {
    expect(validarMotivo('  ab ').ok).toBe(false);
    expect(validarMotivo('  abc ')).toEqual({ ok: true, motivo: 'abc' });
    expect(validarMotivo('x'.repeat(200)).ok).toBe(true);
    expect(validarMotivo('x'.repeat(201)).ok).toBe(false);
  });
});

describe('mensajeDeErrorCorregir', () => {
  it('traduce los bloqueos de la base', () => {
    expect(mensajeDeErrorCorregir({ message: 'factura_emitida: el pago ya tiene factura (F-1)' })).toMatch(/nota crédito/);
    expect(mensajeDeErrorCorregir({ message: 'caja_cerrada: x' })).toMatch(/sesión de caja/);
    expect(mensajeDeErrorCorregir({ message: 'mes_cerrado: x' })).toMatch(/Cierre de mes/);
    expect(mensajeDeErrorCorregir({ code: '42501', message: 'sin_permiso: x' })).toMatch(/administración/);
    expect(mensajeDeErrorCorregir({ code: 'PGRST202', message: 'Could not find the function' })).toMatch(/todavía no está activa/);
  });
});
