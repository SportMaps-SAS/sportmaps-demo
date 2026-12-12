import { describe, expect, it } from 'vitest';
import { armarSaldoFamilia, duenoDeHija, hayQueMostrarFamilia, textoSaldoFamilia } from './saldoFamilia';

const miembros = [
  { child_id: 'a', full_name: 'Manuela', active: true },
  { child_id: 'b', full_name: 'Valeria', active: true },
  { child_id: 'c', full_name: 'Inactiva', active: false },
];

describe('armarSaldoFamilia', () => {
  it('suma el saldo de las hermanas y separa lo de las otras', () => {
    const s = armarSaldoFamilia(miembros, [
      { dueno: duenoDeHija('a'), disponible: 2750 },
      { dueno: duenoDeHija('b'), disponible: '2750' },
    ], 'a');
    expect(s.total).toBe(5500);
    expect(s.deOtras).toBe(2750);
    expect(s.hermanas.map((h) => h.childId)).toEqual(['a', 'b']);
    expect(s.hermanas[0].esActual).toBe(true);
    expect(textoSaldoFamilia(s)).toBe('Saldo de la familia: $5.500');
  });

  it('la actual siempre sale (aunque sea 0); las otras solo con saldo y activas', () => {
    const s = armarSaldoFamilia(miembros, [{ dueno: duenoDeHija('c'), disponible: 900 }], 'a');
    expect(s.hermanas.map((h) => h.childId)).toEqual(['a']);
    expect(s.total).toBe(0);
    expect(hayQueMostrarFamilia(s)).toBe(false);
  });

  it('ignora negativos, NaN, filas raras y duplicados', () => {
    const s = armarSaldoFamilia(
      [...miembros, { child_id: 'b', full_name: 'Repetida' }],
      [{ dueno: duenoDeHija('b'), disponible: -50 }, { dueno: duenoDeHija('a'), disponible: 'x' }, { dueno: 'u:zzz', disponible: 99 }],
      'a',
    );
    expect(s.total).toBe(0);
    expect(s.hermanas).toHaveLength(1);
  });

  it('muestra el bloque solo si otra hermana tiene saldo', () => {
    const s = armarSaldoFamilia(miembros, [{ dueno: duenoDeHija('b'), disponible: 100 }], 'a');
    expect(hayQueMostrarFamilia(s)).toBe(true);
    expect(hayQueMostrarFamilia(null)).toBe(false);
  });
});
