/**
 * Frase de atención y filas «lo que necesita de ti» del Resumen (spec finanzas-v2-front §2.2).
 * Lógica pura: recibe lo que ya se pudo calcular y devuelve texto. Un dato que no se pudo leer
 * llega como `null` (nunca como 0): no genera fila y la frase lo dice.
 */
import { formatCurrency } from '@/lib/utils';
import { nombreMes } from '@/lib/finanzas/periodo';

export interface ConteoMonto {
  n: number;
  monto: number;
}

export interface FacturasProveedorMin {
  /** due_date «AAAA-MM-DD». */
  due_date: string;
  amount: number | string;
  amount_paid: number | string;
  status: string;
}

export interface NominaMin {
  period_year: number;
  period_month: number;
  status: string;
}

export interface EntradaAtencion {
  /** «AAAA-MM-DD» de hoy en Bogotá. */
  hoy: string;
  /** null = no se pudo leer. */
  vencidasProveedor: ConteoMonto | null;
  porVencerProveedor: ConteoMonto | null;
  carteraVencida: ConteoMonto | null;
  /** Corridas de nómina de la escuela; null = no se pudo leer. */
  nominas: readonly NominaMin[] | null;
  /** Años con payroll_config; null = no se pudo leer. */
  aniosConfigNomina: readonly number[] | null;
  /** Solo quien gestiona finanzas ve la fila de parámetros de nómina. */
  puedeGestionar: boolean;
}

export interface FilaAtencion {
  clave: 'vencidas' | 'por-vencer' | 'por-cobrar' | 'nomina' | 'config-nomina';
  texto: string;
  /** Pestaña de Dinero o ruta. */
  to: string;
  tono: 'urgente' | 'aviso';
}

export interface Atencion {
  frase: string;
  filas: FilaAtencion[];
}

const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios);

/** Suma el saldo (monto − abonado) de las facturas de proveedor con vencimiento en el rango [desde, hasta]. Anuladas y pagadas no cuentan. */
export function agruparFacturas(
  facturas: readonly FacturasProveedorMin[],
  filtro: (due: string) => boolean,
): ConteoMonto {
  let n = 0;
  let monto = 0;
  for (const f of facturas) {
    if (f.status === 'paid' || f.status === 'void') continue;
    if (!filtro(f.due_date)) continue;
    const saldo = Number(f.amount) - Number(f.amount_paid);
    if (!Number.isFinite(saldo) || saldo <= 0) continue;
    n += 1;
    monto += saldo;
  }
  return { n, monto };
}

/** «AAAA-MM-DD» + `dias` días (cálculo en UTC sobre la fecha, sin husos). */
export function sumarDias(dia: string, dias: number): string {
  const [y, m, d] = dia.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + dias));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

export function vencidas(facturas: readonly FacturasProveedorMin[], hoy: string): ConteoMonto {
  return agruparFacturas(facturas, (due) => due < hoy);
}

/** Vencen hoy o en los próximos 7 días (la cuarta tarjeta: «Por pagar esta semana»). */
export function porPagarSemana(facturas: readonly FacturasProveedorMin[], hoy: string): ConteoMonto {
  const fin = sumarDias(hoy, 7);
  return agruparFacturas(facturas, (due) => due >= hoy && due <= fin);
}

function filaNomina(nominas: readonly NominaMin[], hoy: string): FilaAtencion | null {
  // Solo si la escuela ya usa nómina: sin corridas no se le exige nada.
  if (nominas.length === 0) return null;
  const mes = hoy.slice(0, 7);
  const anio = Number(hoy.slice(0, 4));
  const m = Number(hoy.slice(5, 7));
  const dia = Number(hoy.slice(8, 10));
  const deEsteMes = nominas.filter((r) => r.period_year === anio && r.period_month === m);
  const nombre = nombreMes(mes);
  if (deEsteMes.some((r) => r.status === 'paid')) return null;
  if (deEsteMes.length > 0) {
    return { clave: 'nomina', texto: `La nómina de ${nombre} está sin pagar.`, to: '?tab=nomina', tono: dia >= 25 ? 'urgente' : 'aviso' };
  }
  if (dia >= 20) {
    return { clave: 'nomina', texto: `Aún no hay nómina de ${nombre}.`, to: '?tab=nomina', tono: 'aviso' };
  }
  return null;
}

export function generarAtencion(e: EntradaAtencion): Atencion {
  const filas: FilaAtencion[] = [];

  if (e.vencidasProveedor && e.vencidasProveedor.n > 0) {
    const { n, monto } = e.vencidasProveedor;
    filas.push({
      clave: 'vencidas',
      texto: `${n} ${plural(n, 'factura vencida', 'facturas vencidas')} por pagar (${formatCurrency(monto)}).`,
      to: '?tab=por-pagar&filtro=vencidas',
      tono: 'urgente',
    });
  }
  if (e.carteraVencida && e.carteraVencida.n > 0) {
    const { n, monto } = e.carteraVencida;
    filas.push({
      clave: 'por-cobrar',
      texto: `${n} ${plural(n, 'cobro vencido', 'cobros vencidos')} por cobrar (${formatCurrency(monto)}).`,
      to: '/finances',
      tono: 'urgente',
    });
  }
  if (e.porVencerProveedor && e.porVencerProveedor.n > 0) {
    const { n, monto } = e.porVencerProveedor;
    filas.push({
      clave: 'por-vencer',
      texto: `${n} ${plural(n, 'factura vence', 'facturas vencen')} esta semana (${formatCurrency(monto)}).`,
      to: '?tab=por-pagar&filtro=semana',
      tono: 'aviso',
    });
  }
  if (e.nominas) {
    const f = filaNomina(e.nominas, e.hoy);
    if (f) filas.push(f);
  }
  if (e.puedeGestionar && e.aniosConfigNomina && e.hoy.slice(5, 7) === '12') {
    const siguiente = Number(e.hoy.slice(0, 4)) + 1;
    if (!e.aniosConfigNomina.includes(siguiente)) {
      filas.push({
        clave: 'config-nomina',
        texto: `Faltan los parámetros de nómina de ${siguiente}: pídelos al equipo de SportMaps antes de fin de año.`,
        to: '/ayuda',
        tono: 'aviso',
      });
    }
  }

  // Prioridad: urgentes primero, máximo 4 filas.
  const ordenadas = [...filas].sort((a, b) => (a.tono === b.tono ? 0 : a.tono === 'urgente' ? -1 : 1)).slice(0, 4);

  const noLeidas = [e.vencidasProveedor, e.porVencerProveedor, e.carteraVencida, e.nominas].filter((x) => x === null).length
    + (e.puedeGestionar && e.aniosConfigNomina === null ? 1 : 0);
  const total = filas.length;

  let frase: string;
  if (total > 0) {
    frase = `Esta semana tienes ${total} ${plural(total, 'cosa', 'cosas')} por revisar.`;
    if (noLeidas > 0) frase += ' Hay datos que no se pudieron revisar.';
  } else if (noLeidas > 0) {
    frase = 'No pudimos revisar todo. Esto no significa que no haya pendientes.';
  } else {
    frase = 'Estás al día: no hay nada por revisar esta semana.';
  }
  return { frase, filas: ordenadas };
}
