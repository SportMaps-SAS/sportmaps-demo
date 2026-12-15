import { describe, it, expect } from 'vitest';
import { separarTraspasos, RAZON_TRASPASO_RECIBIDO, RAZON_TRASPASO_ENVIADO, type FilaSaldo, type AjusteDeSaldo } from './saldosTraspaso';

const fila = (dueno: string, nombre: string, generado: number, consumido: number): FilaSaldo => ({
  dueno, nombre, generado, consumido, disponible: generado - consumido, ultimo_movimiento: null,
});
const dueno = (m: Record<string, string>) => (id: string) => m[id] ?? null;

describe('separarTraspasos', () => {
  // La base ya excluye lo recibido de una hermana: Ana generó 70.000 y pasó 45.000 (su débito cuenta
  // como consumido); Bea no figura con plata pagada de más y aquí solo se anota lo recibido.
  const filas = [fila('c:ana', 'Ana', 70000, 70000), fila('c:bea', 'Bea', 5000, 0)];
  const ajustes: AjusteDeSaldo[] = [
    { id: 'a1', payment_id: 'pAna', kind: 'saldo_a_favor', amount: 70000, reason_text: 'Pagó de más', reverts_id: null },
    { id: 'a2', payment_id: 'pAna', kind: 'descuento', amount: 25000, reason_text: 'Saldo aplicado', reverts_id: null },
    { id: 'a3', payment_id: 'pAna', kind: 'descuento', amount: 45000, reason_text: RAZON_TRASPASO_ENVIADO, reverts_id: null },
    { id: 'a4', payment_id: 'pBea', kind: 'saldo_a_favor', amount: 45000, reason_text: RAZON_TRASPASO_RECIBIDO, reverts_id: null },
  ];
  const mapa = dueno({ pAna: 'c:ana', pBea: 'c:bea' });

  it('solo anota: no resta nada de lo que dice la base', () => {
    const [ana, bea] = separarTraspasos(filas, ajustes, mapa);
    expect(bea).toMatchObject({ generado: 5000, consumido: 0, recibidoDeHermana: 45000 });
    expect(ana).toMatchObject({ generado: 70000, consumido: 70000, pasadoAHermana: 45000 });
  });

  it('el disponible nunca cambia', () => {
    for (const f of separarTraspasos(filas, ajustes, mapa)) {
      expect(f.disponible).toBe(filas.find((x) => x.dueno === f.dueno)!.disponible);
    }
  });

  it('un traspaso revertido no cuenta', () => {
    const rev: AjusteDeSaldo[] = [...ajustes, { id: 'a5', payment_id: 'pBea', kind: 'descuento', amount: 45000, reason_text: 'rev', reverts_id: 'a4' }];
    const [, bea] = separarTraspasos(filas, rev, mapa);
    expect(bea.recibidoDeHermana).toBe(0);
  });

  it('sin traspasos la fila queda igual', () => {
    const sola = [fila('c:eva', 'Eva', 10000, 0)];
    const [eva] = separarTraspasos(sola, [{ id: 'x', payment_id: 'pEva', kind: 'saldo_a_favor', amount: 10000, reason_text: 'Pagó de más', reverts_id: null }], dueno({ pEva: 'c:eva' }));
    expect(eva).toMatchObject({ generado: 10000, consumido: 0, recibidoDeHermana: 0, pasadoAHermana: 0 });
  });

  it('si no se puede ubicar el cobro, no se anota nada', () => {
    const [, bea] = separarTraspasos(filas, ajustes, () => null);
    expect(bea.recibidoDeHermana).toBe(0);
  });
});
