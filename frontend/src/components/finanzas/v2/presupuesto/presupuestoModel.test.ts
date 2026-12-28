import { describe, it, expect } from 'vitest';
import {
  SIN_CATEGORIA, acumularEjecutado, filasParaGuardar, filasPorCategoria, hayCambios, sembrarMontos, totalesPresupuesto, validarMontos,
} from './presupuestoModel';

const cats = [{ id: 'a', name: 'Arriendo' }, { id: 'b', name: 'Servicios' }];

describe('presupuestoModel', () => {
  it('siembra los montos guardados como texto', () => {
    expect(sembrarMontos([{ category_id: 'a', amount: '1500000.00' }])).toEqual({ a: '1500000' });
  });

  it('validar: vacío pasa; negativo y texto no', () => {
    expect(validarMontos(cats, { a: '', b: '1000' })).toEqual({ ok: true });
    expect(validarMontos(cats, { a: '-5' })).toMatchObject({ ok: false });
    expect(validarMontos(cats, { b: 'abc' })).toMatchObject({ ok: false, mensaje: expect.stringContaining('Servicios') });
  });

  it('vaciar una categoría que ya tenía presupuesto la guarda en 0', () => {
    const filas = filasParaGuardar({
      categorias: cats, montos: { a: '', b: '2000' }, guardadas: [{ category_id: 'a', amount: 900 }],
      schoolId: 's1', userId: 'u1', anio: 2026,
    });
    expect(filas.map((f) => [f.category_id, f.amount])).toEqual([['a', 0], ['b', 2000]]);
    expect(filas[0]).toMatchObject({ owner_type: 'school', owner_id: 's1', period_year: 2026, period_month: 0, created_by: 'u1' });
  });

  it('categoría vacía sin presupuesto previo no se envía', () => {
    expect(filasParaGuardar({ categorias: cats, montos: {}, guardadas: [], schoolId: 's', userId: 'u', anio: 2026 })).toEqual([]);
  });

  it('acumula ejecutado y manda los gastos sin categoría a su clave', () => {
    const m = acumularEjecutado({}, [{ category_id: 'a', amount: '100' }, { category_id: null, amount: 50 }, { category_id: 'a', amount: 25 }]);
    expect(m).toEqual({ a: 125, [SIN_CATEGORIA]: 50 });
    acumularEjecutado(m, [{ category_id: null, amount: 10 }]);
    expect(m[SIN_CATEGORIA]).toBe(60);
  });

  it('ejecutado en error (null) → «—» (null), nunca 0', () => {
    const t = totalesPresupuesto(cats, { a: '1000' }, null);
    expect(t).toEqual({ presupuestado: 1000, ejecutado: null, disponible: null });
  });

  it('ejecutado total incluye lo sin categoría; disponible puede ser negativo', () => {
    const t = totalesPresupuesto(cats, { a: '1000', b: '500' }, { a: 800, [SIN_CATEGORIA]: 900 });
    expect(t).toEqual({ presupuestado: 1500, ejecutado: 1700, disponible: -200 });
  });

  it('filas: avance, excedido y fila propia sin categoría', () => {
    const f = filasPorCategoria(cats, { a: '1000', b: '' }, { a: 1200, [SIN_CATEGORIA]: 300 });
    expect(f[0]).toMatchObject({ nombre: 'Arriendo', pct: 120, excedido: true });
    expect(f[1]).toMatchObject({ presupuesto: 0, ejecutado: 0, excedido: false, pct: 0 });
    expect(f[2]).toMatchObject({ id: SIN_CATEGORIA, nombre: 'Sin categoría', ejecutado: 300, sinCategoria: true });
    expect(filasPorCategoria(cats, {}, {}).some((x) => x.sinCategoria)).toBe(false);
  });

  it('hayCambios compara con lo guardado', () => {
    const g = [{ category_id: 'a', amount: 1000 }];
    expect(hayCambios({ a: '1000' }, g, cats)).toBe(false);
    expect(hayCambios({ a: '1200' }, g, cats)).toBe(true);
    expect(hayCambios({ a: '' }, g, cats)).toBe(true);
  });
});
