import { describe, it, expect } from 'vitest';
import { generarAtencion, porPagarSemana, sumarDias, vencidas, type EntradaAtencion } from './FrasesAtencion';
import { terminosProhibidosEn } from '@/lib/finanzas/palabras';

const base: EntradaAtencion = {
  hoy: '2026-12-04',
  vencidasProveedor: { n: 0, monto: 0 },
  porVencerProveedor: { n: 0, monto: 0 },
  carteraVencida: { n: 0, monto: 0 },
  nominas: [],
  aniosConfigNomina: [2026, 2027],
  puedeGestionar: true,
};

describe('generarAtencion', () => {
  it('sin pendientes: está al día', () => {
    const r = generarAtencion(base);
    expect(r.filas).toHaveLength(0);
    expect(r.frase).toBe('Estás al día: no hay nada por revisar esta semana.');
  });

  it('cuenta las cosas y pone lo urgente primero', () => {
    const r = generarAtencion({
      ...base,
      porVencerProveedor: { n: 2, monto: 300000 },
      vencidasProveedor: { n: 1, monto: 100000 },
      carteraVencida: { n: 5, monto: 900000 },
    });
    expect(r.frase).toBe('Esta semana tienes 3 cosas por revisar.');
    expect(r.filas.map((f) => f.clave)).toEqual(['vencidas', 'por-cobrar', 'por-vencer']);
    expect(r.filas.find((f) => f.clave === 'por-cobrar')?.to).toBe('/finances');
    expect(r.filas[0].texto).toContain('1 factura vencida');
  });

  it('un dato no leído NO se convierte en cero: la frase lo dice', () => {
    const r = generarAtencion({ ...base, vencidasProveedor: null });
    expect(r.filas).toHaveLength(0);
    expect(r.frase).toContain('No pudimos revisar todo');
    expect(r.frase).not.toContain('al día');
  });

  it('singular con una sola cosa y aviso de lo no leído', () => {
    const r = generarAtencion({ ...base, vencidasProveedor: { n: 1, monto: 5000 }, carteraVencida: null });
    expect(r.frase).toBe('Esta semana tienes 1 cosa por revisar. Hay datos que no se pudieron revisar.');
  });

  it('nómina: sin corridas no exige nada; en borrador avisa; pagada no avisa', () => {
    expect(generarAtencion({ ...base, hoy: '2026-12-28', nominas: [] }).filas).toHaveLength(0);
    const borrador = generarAtencion({ ...base, hoy: '2026-12-28', nominas: [{ period_year: 2026, period_month: 12, status: 'draft' }] });
    expect(borrador.filas[0]).toMatchObject({ clave: 'nomina', tono: 'urgente', to: '?tab=nomina' });
    const pagada = generarAtencion({ ...base, hoy: '2026-12-28', nominas: [{ period_year: 2026, period_month: 12, status: 'paid' }] });
    expect(pagada.filas).toHaveLength(0);
    const sinCorrida = generarAtencion({ ...base, hoy: '2026-12-21', nominas: [{ period_year: 2026, period_month: 11, status: 'paid' }] });
    expect(sinCorrida.filas[0].texto).toBe('Aún no hay nómina de diciembre de 2026.');
    expect(generarAtencion({ ...base, hoy: '2026-12-10', nominas: [{ period_year: 2026, period_month: 11, status: 'paid' }] }).filas).toHaveLength(0);
  });

  it('falta payroll_config del año siguiente solo desde el 1 de diciembre y a quien gestiona', () => {
    const falta = { ...base, aniosConfigNomina: [2026] };
    expect(generarAtencion(falta).filas[0]).toMatchObject({ clave: 'config-nomina', to: '/ayuda' });
    expect(generarAtencion({ ...falta, hoy: '2026-11-30' }).filas).toHaveLength(0);
    expect(generarAtencion({ ...falta, puedeGestionar: false }).filas).toHaveLength(0);
  });

  it('máximo 4 filas', () => {
    const r = generarAtencion({
      ...base,
      hoy: '2026-12-28',
      vencidasProveedor: { n: 1, monto: 1 },
      porVencerProveedor: { n: 1, monto: 1 },
      carteraVencida: { n: 1, monto: 1 },
      nominas: [{ period_year: 2026, period_month: 12, status: 'draft' }],
      aniosConfigNomina: [2026],
    });
    expect(r.filas).toHaveLength(4);
    expect(r.frase).toContain('5 cosas');
  });

  it('usa solo el vocabulario V2', () => {
    const r = generarAtencion({
      ...base, hoy: '2026-12-28',
      vencidasProveedor: { n: 2, monto: 1 }, porVencerProveedor: { n: 2, monto: 1 }, carteraVencida: { n: 2, monto: 1 },
      nominas: [{ period_year: 2026, period_month: 12, status: 'draft' }], aniosConfigNomina: [2026],
    });
    for (const t of [r.frase, ...r.filas.map((f) => f.texto)]) expect(terminosProhibidosEn(t)).toEqual([]);
  });
});

describe('facturas de proveedor', () => {
  const f = (due: string, amount: number, paid = 0, status = 'open') => ({ due_date: due, amount, amount_paid: paid, status });
  it('vencidas: saldo real, sin pagadas ni anuladas', () => {
    const r = vencidas([f('2026-12-01', 1000, 400), f('2026-12-03', 500, 0, 'paid'), f('2026-12-02', 700, 0, 'void'), f('2026-12-04', 99)], '2026-12-04');
    expect(r).toEqual({ n: 1, monto: 600 });
  });
  it('semana: hoy..hoy+7 inclusive, cruza de mes', () => {
    expect(sumarDias('2026-12-28', 7)).toBe('2027-01-04');
    const r = porPagarSemana([f('2026-12-28', 10), f('2027-01-04', 20), f('2027-01-05', 40), f('2026-12-27', 80)], '2026-12-28');
    expect(r).toEqual({ n: 2, monto: 30 });
  });
});
