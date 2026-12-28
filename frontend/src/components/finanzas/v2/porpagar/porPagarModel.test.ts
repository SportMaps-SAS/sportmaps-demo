import { describe, it, expect } from 'vitest';
import {
  agingBuckets, BILLS_LIMIT, estadoDe, estaTruncada, filtrarFacturas, ordenarFacturas, saldoDe, sePuedePagar, sinPagos,
  sumarDias, textoVencimiento, totalesPorPagar, validarFactura, validarPago, validarProveedor, motivoValido, type FacturaProveedor,
} from './porPagarModel';

const HOY = '2026-12-04';
const f = (o: Partial<FacturaProveedor>): FacturaProveedor => ({
  id: 'x', supplier_id: 's', invoice_no: null, amount: 100000, amount_paid: 0, issue_date: '2026-11-01', due_date: '2026-12-10',
  status: 'open', category_id: null, ...o,
});

describe('totales y estado', () => {
  const bills = [
    f({ id: 'a', due_date: '2026-12-20', amount: 100000 }),
    f({ id: 'b', due_date: '2026-11-30', amount: 300000, amount_paid: 100000, status: 'partially_paid' }),
    f({ id: 'c', due_date: '2026-10-01', status: 'paid', amount_paid: 100000 }),
    f({ id: 'd', due_date: '2026-10-01', status: 'void' }),
  ];
  it('Por pagar suma saldos abiertos y Vencido solo los atrasados; pagadas/anuladas no cuentan', () => {
    expect(totalesPorPagar(bills, HOY)).toEqual({ porPagar: 300000, vencido: 200000 });
  });
  it('vencer hoy no es vencido', () => {
    expect(totalesPorPagar([f({ due_date: HOY })], HOY).vencido).toBe(0);
  });
  it('estadoDe: anulada, pagada, vencida (gana sobre abonada), abonada, abierta', () => {
    expect(estadoDe(bills[3], HOY)).toBe('anulada');
    expect(estadoDe(bills[2], HOY)).toBe('pagada');
    expect(estadoDe(bills[1], HOY)).toBe('vencida');
    expect(estadoDe(f({ status: 'partially_paid', due_date: '2026-12-30' }), HOY)).toBe('abonada');
    expect(estadoDe(bills[0], HOY)).toBe('abierta');
  });
  it('saldoDe acepta números como texto (numeric de PostgREST)', () => {
    expect(saldoDe({ amount: '1000.50' as unknown as number, amount_paid: '500' as unknown as number })).toBe(500.5);
  });
});

describe('aging (reutiliza lib/accounting/aging)', () => {
  it('reparte el saldo por días de atraso y excluye cerradas', () => {
    const a = agingBuckets([
      f({ due_date: '2026-12-10' }),
      f({ due_date: '2026-11-20' }),
      f({ due_date: '2026-10-20' }),
      f({ due_date: '2026-09-20' }),
      f({ due_date: '2026-06-01' }),
      f({ due_date: '2026-06-01', status: 'void' }),
    ], HOY);
    expect(a).toEqual({ alDia: 100000, d1_30: 100000, d31_60: 100000, d61_90: 100000, d90plus: 100000 });
  });
});

describe('orden y filtros', () => {
  const lista = [
    f({ id: 'pagada', status: 'paid', due_date: '2026-11-01' }),
    f({ id: 'lejos', due_date: '2026-12-30' }),
    f({ id: 'vencida', due_date: '2026-11-15' }),
    f({ id: 'anulada', status: 'void', due_date: '2026-12-01' }),
  ];
  it('abiertas primero por vencimiento; cerradas al final (más recientes primero)', () => {
    expect(ordenarFacturas(lista).map((b) => b.id)).toEqual(['vencida', 'lejos', 'anulada', 'pagada']);
  });
  it('no muta la lista original', () => {
    const copia = [...lista];
    ordenarFacturas(lista);
    expect(lista).toEqual(copia);
  });
  it('filtro vencidas y esta semana (hoy + 7, incluye vencidas)', () => {
    expect(filtrarFacturas(lista, 'vencidas', HOY).map((b) => b.id)).toEqual(['vencida']);
    const l2 = [...lista, f({ id: 'prox', due_date: '2026-12-10' }), f({ id: 'borde', due_date: '2026-12-11' })];
    expect(filtrarFacturas(l2, 'semana', HOY).map((b) => b.id).sort()).toEqual(['borde', 'prox', 'vencida'].sort());
    expect(filtrarFacturas(l2, 'todas', HOY)).toHaveLength(6);
  });
  it('sumarDias cruza mes y año sin zona horaria', () => {
    expect(sumarDias('2026-12-28', 7)).toBe('2027-01-04');
    expect(sumarDias('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('truncamiento a 1000', () => {
    expect(estaTruncada(BILLS_LIMIT - 1)).toBe(false);
    expect(estaTruncada(BILLS_LIMIT)).toBe(true);
  });
  it('textoVencimiento', () => {
    expect(textoVencimiento(f({ due_date: HOY }), HOY)).toBe('Vence hoy');
    expect(textoVencimiento(f({ due_date: '2026-12-03' }), HOY)).toBe('Venció hace 1 día');
    expect(textoVencimiento(f({ due_date: '2026-12-09' }), HOY)).toBe('Vence en 5 días');
    expect(textoVencimiento(f({ status: 'paid' }), HOY)).toBeNull();
  });
});

describe('permisos de fila', () => {
  it('editar/anular solo sin pagos y abierta/vencida; pagar mientras no esté cerrada', () => {
    expect(sinPagos(f({}))).toBe(true);
    expect(sinPagos(f({ amount_paid: 1 }))).toBe(false);
    expect(sinPagos(f({ status: 'partially_paid' }))).toBe(false);
    expect(sinPagos(f({ status: 'void' }))).toBe(false);
    expect(sePuedePagar(f({ status: 'partially_paid' }))).toBe(true);
    expect(sePuedePagar(f({ status: 'paid' }))).toBe(false);
  });
});

describe('validarPago (fecha de Bogotá)', () => {
  const base = { montoTexto: '', saldo: 250000, fecha: HOY, hoy: HOY };
  it('vacío = saldo total', () => {
    expect(validarPago(base)).toEqual({ ok: true, monto: 250000, errores: {} });
  });
  it('parcial válido', () => {
    expect(validarPago({ ...base, montoTexto: '100000' }).monto).toBe(100000);
  });
  it('rechaza monto 0, negativo, texto y mayor al saldo', () => {
    for (const m of ['0', '-5', 'abc']) expect(validarPago({ ...base, montoTexto: m }).errores.monto).toBeTruthy();
    expect(validarPago({ ...base, montoTexto: '250001' }).errores.monto).toMatch(/supera/);
  });
  it('rechaza fecha nula, futura o inválida; acepta hoy y pasadas', () => {
    expect(validarPago({ ...base, fecha: '' }).errores.fecha).toMatch(/Indica/);
    expect(validarPago({ ...base, fecha: '2026-12-05' }).errores.fecha).toMatch(/futura/);
    expect(validarPago({ ...base, fecha: '2026-02-30' }).errores.fecha).toMatch(/válida/);
    expect(validarPago({ ...base, fecha: '2026-11-01' }).ok).toBe(true);
  });
});

describe('validarFactura / proveedor / motivo', () => {
  const ok = { proveedorId: 'p1', monto: '1000', emision: '2026-12-01', vence: '2026-12-31' };
  it('pasa limpia', () => expect(validarFactura(ok)).toEqual({}));
  it('exige proveedor, monto > 0 y vencimiento >= emisión', () => {
    expect(validarFactura({ ...ok, proveedorId: '' }).proveedor).toBeTruthy();
    expect(validarFactura({ ...ok, monto: '0' }).monto).toBeTruthy();
    expect(validarFactura({ ...ok, monto: '' }).monto).toBeTruthy();
    expect(validarFactura({ ...ok, vence: '2026-11-30' }).vence).toMatch(/antes/);
    expect(validarFactura({ ...ok, vence: '' }).vence).toBeTruthy();
  });
  it('proveedor: nombre obligatorio, NIT numérico, email y teléfono', () => {
    expect(validarProveedor({ nombre: '', nit: '', email: '', telefono: '' }).nombre).toBeTruthy();
    expect(validarProveedor({ nombre: 'A', nit: '12x', email: 'mal', telefono: '12' })).toMatchObject({ nit: expect.any(String), email: expect.any(String), telefono: expect.any(String) });
    expect(validarProveedor({ nombre: 'A', nit: '900.123-4', email: 'a@b.co', telefono: '3001234567' })).toEqual({});
  });
  it('motivo de anulación ≥ 10 caracteres sin contar espacios de los bordes', () => {
    expect(motivoValido('123456789')).toBe(false);
    expect(motivoValido('  1234567890  ')).toBe(true);
  });
});
