import { describe, it, expect } from 'vitest';
import { estadoFactura, ESTADOS_FACTURA_CONOCIDOS } from './estadosFactura';

describe('estadoFactura', () => {
  it('traduce cada estado conocido a su frase', () => {
    expect(estadoFactura('accepted').frase).toBe('Factura validada por la DIAN');
    expect(estadoFactura('sent').frase).toBe('Factura enviada a la DIAN');
    expect(estadoFactura('queued').frase).toBe('Factura por enviar');
    expect(estadoFactura('rejected').frase).toContain('La DIAN rechazó la factura');
    expect(estadoFactura('draft').frase).toBe('Borrador');
    expect(estadoFactura('void').frase).toBe('Factura anulada');
  });

  it('rechazada es el único rojo y propone corregir y reintentar', () => {
    const rojos = ESTADOS_FACTURA_CONOCIDOS.filter((c) => estadoFactura(c).tono === 'rojo');
    expect(rojos).toEqual(['rejected']);
    expect(estadoFactura('rejected').accion).toMatch(/Corrige los datos y reintenta/);
  });

  it('el fallback nunca muestra el código crudo', () => {
    const e = estadoFactura('pending_xyz_2');
    expect(e.frase).toBe('Estado en revisión');
    expect(`${e.frase} ${e.detalle} ${e.accion}`).not.toContain('pending_xyz_2');
    expect(e.codigo).toBe('pending_xyz_2');
  });

  it('null, undefined y vacío caen al fallback', () => {
    for (const v of [null, undefined, '']) expect(estadoFactura(v).frase).toBe('Estado en revisión');
  });

  it('no distingue mayúsculas', () => {
    expect(estadoFactura('ACCEPTED').tono).toBe('verde');
  });

  it('ninguna frase usa términos prohibidos del vocabulario', () => {
    for (const c of [...ESTADOS_FACTURA_CONOCIDOS, 'raro']) {
      const e = estadoFactura(c);
      expect(`${e.frase} ${e.detalle} ${e.accion ?? ''}`).not.toMatch(/\b(FE|e-?invoice|vos)\b/i);
    }
  });
});
