import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: vi.fn() } }));

import { hayHistorial, normalizarHistorial, textoMotivo, tocaOtraFamilia } from './historialComprobante';

describe('historial del comprobante (libro)', () => {
  it('normaliza la respuesta de la RPC', () => {
    const h = normalizarHistorial({
      valor: 90000, acreditado: '90000.00', disponible: 0,
      movimientos: [{ fecha: '2026-11-27T10:00:00Z', motivo: 'aprobacion', monto: '90000.00', cobro_id: 'p1',
                      este_cobro: true, concepto: 'Mensualidad', misma_familia: true, actor: 'Admin', nota: null }],
    });
    expect(h.valor).toBe(90000);
    expect(h.acreditado).toBe(90000);
    expect(h.disponible).toBe(0);
    expect(h.movimientos[0]).toMatchObject({ motivo: 'aprobacion', monto: 90000, esteCobro: true, mismaFamilia: true });
    expect(hayHistorial(h)).toBe(true);
  });

  it('tolera null y respuestas vacías', () => {
    const h = normalizarHistorial(null);
    expect(h).toEqual({ valor: null, acreditado: 0, disponible: null, movimientos: [] });
    expect(hayHistorial(h)).toBe(false);
    expect(hayHistorial(null)).toBe(false);
  });

  it('alerta cuando el comprobante ya pagó a otra familia (y no por un reverso)', () => {
    const base = { fecha: '', cobro_id: 'x', este_cobro: false, concepto: 'Torneo' };
    expect(tocaOtraFamilia(normalizarHistorial({ movimientos: [{ ...base, motivo: 'aprobacion', monto: 50000, misma_familia: false }] }))).toBe(true);
    expect(tocaOtraFamilia(normalizarHistorial({ movimientos: [{ ...base, motivo: 'mover', monto: -50000, misma_familia: false }] }))).toBe(false);
    expect(tocaOtraFamilia(normalizarHistorial({ movimientos: [{ ...base, motivo: 'aprobacion', monto: 50000, misma_familia: true }] }))).toBe(false);
  });

  it('v5: la alerta se apaga cuando lo de la otra familia ya se reversó (neto por cobro)', () => {
    const otra = { fecha: '', cobro_id: 'fam2', este_cobro: false, concepto: 'Torneo', misma_familia: false };
    // +50.000 y luego −50.000 (movido / anulado): neto 0 → sin alerta.
    expect(tocaOtraFamilia(normalizarHistorial({ movimientos: [
      { ...otra, motivo: 'aprobacion', monto: 50000 },
      { ...otra, motivo: 'mover', monto: -50000 },
    ] }))).toBe(false);
    // Reverso parcial: todavía quedan 20.000 en la otra familia → alerta.
    expect(tocaOtraFamilia(normalizarHistorial({ movimientos: [
      { ...otra, motivo: 'aprobacion', monto: 50000 },
      { ...otra, motivo: 'despago', monto: -30000 },
    ] }))).toBe(true);
    // Un cobro de la otra familia reversado y OTRO cobro suyo vivo → alerta.
    expect(tocaOtraFamilia(normalizarHistorial({ movimientos: [
      { ...otra, motivo: 'aprobacion', monto: 50000 },
      { ...otra, motivo: 'anulacion', monto: -50000 },
      { ...otra, cobro_id: 'fam2-b', motivo: 'aprobacion', monto: 10000 },
    ] }))).toBe(true);
    // «Otro medio» (sin comprobante) no es plata de este comprobante.
    expect(tocaOtraFamilia(normalizarHistorial({ movimientos: [
      { ...otra, motivo: 'otro_medio', monto: 30000, sin_comprobante: true },
    ] }))).toBe(false);
  });

  it('v5: sin el dato de familia no se asume «misma familia» (falla cerrado)', () => {
    const h = normalizarHistorial({ movimientos: [{ fecha: '', cobro_id: 'x', motivo: 'aprobacion', monto: 10000 }] });
    expect(h.movimientos[0].mismaFamilia).toBe(false);
    expect(tocaOtraFamilia(h)).toBe(true);
  });

  it('pone los motivos del libro en palabras de la escuela', () => {
    expect(textoMotivo('borrado')).toBe('Reversado: cobro borrado');
    expect(textoMotivo('mover')).toBe('Reversado: comprobante movido');
    expect(textoMotivo('otro_medio')).toBe('Confirmado por la escuela (otro medio)');
    expect(textoMotivo('desconocido')).toBe('desconocido');
  });
});
