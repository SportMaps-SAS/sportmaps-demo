import { describe, it, expect } from 'vitest';
import { rowTitle, contieneNombre, type Transaction } from './pagosModel';

const tx = (concept: string, child_name?: string) => ({ concept, child_name }) as unknown as Transaction;

describe('rowTitle — no repite el nombre de la deportista', () => {
  it('agrega el nombre cuando el concepto no lo trae', () => {
    expect(rowTitle(tx('Mensualidad de octubre', 'Sofía'))).toBe('Mensualidad de octubre · Sofía');
  });
  it('no lo repite si el concepto ya lo trae (caso Monster)', () => {
    const c = 'Torneo Copa Navidad - u17 Femenino Profundizacion — sara rocio muñoz palacio';
    expect(rowTitle(tx(c, 'sara rocio muñoz palacio'))).toBe(c);
    expect(rowTitle(tx('Mensualidad 01/2027 - sara rocio muñoz palacio', 'sara rocio muñoz palacio')))
      .toBe('Mensualidad 01/2027 - sara rocio muñoz palacio');
  });
  it('ignora mayúsculas y tildes', () => {
    expect(contieneNombre('Mensualidad — SOFIA', 'Sofía')).toBe(true);
  });
  it('sin hijo devuelve el concepto', () => {
    expect(rowTitle(tx('Tienda', undefined))).toBe('Tienda');
  });
});
