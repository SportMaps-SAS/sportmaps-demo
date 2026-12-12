import { describe, it, expect } from 'vitest';
import { separarTraspasos, RAZON_TRASPASO_RECIBIDO, RAZON_TRASPASO_ENVIADO, type FilaSaldo, type AjusteDeSaldo } from './saldosTraspaso';

const fila = (dueno: string, nombre: string, generado: number, consumido: number): FilaSaldo => ({
  dueno, nombre, generado, consumido, disponible: generado - consumido, ultimo_movimiento: null,
});
const dueno = (m: Record<string, string>) => (id: string) => m[id] ?? null;

describe('separarTraspasos', () => {
  // Ana generó $70.000 y pasó $45.000 a Bea; Bea recibió $45.000 (crédito + su consumo en el cobro destino).
  const filas = [fila('c:ana', 'Ana', 70000, 70000), fila('c:bea', 'Bea', 45000, 45000)];
  const ajustes: AjusteDeSaldo[] = [
    { id: 'a1', payment_id: 'pAna', kind: 'saldo_a_favor', amount: 70000, reason_text: 'Pagó de más', reverts_id: null },
    { id: 'a2', payment_id: 'pAna', kind: 'descuento', amount: 25000, reason_text: 'Saldo aplicado', reverts_id: null },
    { id: 'a3', payment_id: 'pAna', kind: 'descuento', amount: 45000, reason_text: RAZON_TRASPASO_ENVIADO, reverts_id: null },
    { id: 'a4', payment_id: 'pBea', kind: 'saldo_a_favor', amount: 45000, reason_text: RAZON_TRASPASO_RECIBIDO, reverts_id: null },
  ];
  const mapa = dueno({ pAna: 'c:ana', pBea: 'c:bea' });

  it('la destinataria deja de aparecer como «pagó de más»', () => {
    const [ana, bea] = separarTraspasos(filas, ajustes, mapa);
    expect(bea.generado).toBe(0);
    expect(bea.consumido).toBe(0);
    expect(bea.recibidoDeHermana).toBe(45000);
    expect(bea.disponible).toBe(0);
    // la de origen no cambia sus cifras, solo se anota lo que pasó
    expect(ana.generado).toBe(70000);
    expect(ana.consumido).toBe(70000);
    expect(ana.pasadoAHermana).toBe(45000);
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
    expect(bea.generado).toBe(45000);
  });

  it('sin traspasos la fila queda igual', () => {
    const sola = [fila('c:eva', 'Eva', 10000, 0)];
    const [eva] = separarTraspasos(sola, [{ id: 'x', payment_id: 'pEva', kind: 'saldo_a_favor', amount: 10000, reason_text: 'Pagó de más', reverts_id: null }], dueno({ pEva: 'c:eva' }));
    expect(eva).toMatchObject({ generado: 10000, consumido: 0, recibidoDeHermana: 0, pasadoAHermana: 0 });
  });

  it('si no se puede ubicar el cobro, no se toca la fila', () => {
    const [, bea] = separarTraspasos(filas, ajustes, () => null);
    expect(bea.generado).toBe(45000);
    expect(bea.recibidoDeHermana).toBe(0);
  });

  it('nunca deja cifras negativas', () => {
    const f = [fila('c:bea', 'Bea', 10000, 0)];
    const [bea] = separarTraspasos(f, [{ id: 'z', payment_id: 'pBea', kind: 'saldo_a_favor', amount: 45000, reason_text: RAZON_TRASPASO_RECIBIDO, reverts_id: null }], dueno({ pBea: 'c:bea' }));
    expect(bea.generado).toBeGreaterThanOrEqual(0);
    expect(bea.consumido).toBeGreaterThanOrEqual(0);
  });
});
