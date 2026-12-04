import { describe, it, expect } from 'vitest';
import {
  avisoConfigAnioSiguiente, contarLiquidaciones, costoCaja, etiquetaContrato, filtrarLiquidaciones, htmlDesprendible,
  htmlDesprendibleEmpleado, mensajeErrorCalculo, nombrePeriodo, ordenarLiquidaciones, totalesItems, validarEmpleado,
  validarFechaPagoNomina, type DatosEmpleado, type ItemNomina, type Liquidacion,
} from './nominaModel';

const run = (o: Partial<Liquidacion>): Liquidacion => ({
  id: 'r', period_year: 2026, period_month: 11, status: 'draft', employee_count: 2,
  total_gross: 3000000, total_deductions: 240000, total_net: 2760000, total_employer: 700000, total_provisions: 400000, ...o,
});
const item = (o: Partial<ItemNomina>): ItemNomina => ({
  id: 'i', employee_name: 'Ana', base_salary: 1500000, transport_aid: 162000, total_deductions: 60000,
  total_employer: 350000, total_provisions: 200000, net_pay: 1602000, exonerated: false, ...o,
});

describe('liquidaciones', () => {
  const runs = [
    run({ id: 'a', period_year: 2026, period_month: 3, status: 'paid' }),
    run({ id: 'b', period_year: 2026, period_month: 11 }),
    run({ id: 'c', period_year: 2025, period_month: 12, status: 'paid' }),
    run({ id: 'd', period_year: 2026, period_month: 10, status: 'calculated' }),
  ];
  it('orden: más reciente primero, sin mutar', () => {
    const copia = [...runs];
    expect(ordenarLiquidaciones(runs).map((r) => r.id)).toEqual(['b', 'd', 'a', 'c']);
    expect(runs).toEqual(copia);
  });
  it('borradores agrupa todo lo no pagado', () => {
    expect(filtrarLiquidaciones(runs, 'pagadas').map((r) => r.id)).toEqual(['a', 'c']);
    expect(filtrarLiquidaciones(runs, 'borradores').map((r) => r.id)).toEqual(['b', 'd']);
    expect(filtrarLiquidaciones(runs, 'todas')).toHaveLength(4);
    expect(contarLiquidaciones(runs)).toEqual({ todas: 4, pagadas: 2, borradores: 2 });
  });
  it('costo de caja = bruto + aportes del empleador (numeric llega como texto)', () => {
    expect(costoCaja(run({}))).toBe(3700000);
    expect(costoCaja({ total_gross: '1000' as unknown as number, total_employer: '250.5' as unknown as number })).toBe(1250.5);
  });
  it('nombre del período', () => {
    expect(nombrePeriodo(run({ period_month: 1, period_year: 2027 }))).toBe('Ene 2027');
  });
  it('totales de items vienen de la base, solo se suman', () => {
    expect(totalesItems([item({}), item({ net_pay: 1000000, total_deductions: 40000, total_employer: 1, total_provisions: 2 })]))
      .toEqual({ neto: 2602000, deducciones: 100000, aportes: 350001, provisiones: 200002 });
  });
});

describe('aviso de config del año siguiente (desde 1-dic)', () => {
  it('avisa en diciembre si falta el año siguiente', () => {
    expect(avisoConfigAnioSiguiente('2026-12-04', [2025, 2026])).toEqual({ falta: true, anio: 2027 });
  });
  it('no avisa si existe, si no es diciembre o si la consulta aún no respondió', () => {
    expect(avisoConfigAnioSiguiente('2026-12-04', [2027]).falta).toBe(false);
    expect(avisoConfigAnioSiguiente('2026-11-30', [2026]).falta).toBe(false);
    expect(avisoConfigAnioSiguiente('2026-12-04', undefined).falta).toBe(false);
  });
});

describe('validaciones', () => {
  it('fecha de pago obligatoria y real', () => {
    expect(validarFechaPagoNomina('')).toMatch(/Indica/);
    expect(validarFechaPagoNomina('2026-13-01')).toMatch(/válida/);
    expect(validarFechaPagoNomina('04/12/2026')).toMatch(/válida/);
    expect(validarFechaPagoNomina('2026-12-04')).toBeNull();
  });
  const ok: DatosEmpleado = { nombre: 'Ana', documento: '1020304050', contrato: 'indefinido', salario: '1500000', auxilio: true, arl: '1', eps: '', afp: '' };
  it('empleado válido', () => expect(validarEmpleado(ok)).toEqual({}));
  it('empleado: nombre, documento numérico, salario no negativo', () => {
    expect(validarEmpleado({ ...ok, nombre: ' ' }).nombre).toBeTruthy();
    expect(validarEmpleado({ ...ok, documento: '12' }).documento).toMatch(/corto/);
    expect(validarEmpleado({ ...ok, documento: 'abc123' }).documento).toMatch(/numérico/);
    expect(validarEmpleado({ ...ok, salario: '-1' }).salario).toMatch(/negativo/);
    expect(validarEmpleado({ ...ok, salario: '' }).salario).toBeTruthy();
    expect(validarEmpleado({ ...ok, salario: '0' })).toEqual({});
  });
  it('errores de run_payroll en frases', () => {
    expect(mensajeErrorCalculo('no_config_for_year', 2027)).toMatch(/2027/);
    expect(mensajeErrorCalculo('run_locked', 2026)).toMatch(/pagado y cerrado/);
    expect(mensajeErrorCalculo('otra', 2026)).toBe('otra');
    expect(etiquetaContrato('obra_labor')).toBe('Obra o labor');
  });
});

describe('desprendible (escapeHtml)', () => {
  const peligroso = item({ employee_name: '<img src=x onerror=alert(1)> & "Cía"' });
  it('escapa el nombre en la liquidación y en el desprendible individual', () => {
    const h1 = htmlDesprendible(run({}), [peligroso]);
    const h2 = htmlDesprendibleEmpleado(run({}), peligroso);
    for (const h of [h1, h2]) {
      expect(h).not.toContain('<img');
      expect(h).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Cía&quot;');
    }
  });
  it('incluye período, costo caja y neto', () => {
    const h = htmlDesprendible(run({}), [item({})]);
    expect(h).toContain('Desprendible Nov 2026');
    expect(h).toContain('2 empleados');
  });
});
