/**
 * Consultas livianas del Resumen (spec finanzas-v2-front §2.2). Cada tarjeta tiene su
 * propia consulta: si una falla, las demás siguen y la que falló muestra su error (nunca $0).
 * Usa las queryKeys de Dinero; donde la forma del dato difiere de la de la pantalla clásica,
 * la clave lleva un sufijo propio (invalidar por prefijo igual la refresca).
 */
import { useQuery } from '@tanstack/react-query';
import type { QueryLike } from '../MoneyState';
import { supabase } from '@/integrations/supabase/client';
import { fetchStoreIncome } from '@/lib/accounting/income';
import { dineroKeys } from '@/lib/finanzas/queryKeys';
import { rangoDe } from '@/lib/finanzas/periodo';
import {
  porPagarSemana, vencidas,
  type ConteoMonto, type FacturasProveedorMin, type NominaMin,
} from './FrasesAtencion';

/** Constante local: el Resumen es de la escuela. */
const OWNER_TYPE = 'school';

export interface TotalesMes {
  ingresos: number;
  gastos: number;
  /** Ventas de tienda del mes; null = la escuela no tiene tienda. */
  tienda: number | null;
  /** Cobros de la escuela sin la tienda. */
  cobros: number;
  resultado: number;
  /** Movimientos sin fecha: no son de ningún mes, se avisan aparte. */
  sinFechaN: number;
}

interface LedgerTotalsRow {
  direction: 'income' | 'expense';
  total: number | string;
  n: number | string;
  undated_total: number | string;
  undated_n: number | string;
}

export interface PorPagar {
  semana: ConteoMonto;
  vencidas: ConteoMonto;
}

export type PorCobrarVencido = ConteoMonto;

export function useResumenDinero(opts: { schoolId: string | null | undefined; branchId: string | null | undefined; mes: string; hoy: string }) {
  const { schoolId, branchId, mes, hoy } = opts;
  const activo = !!schoolId;
  const rango = rangoDe({ tipo: 'mes', mes });

  // Ingresos y gastos del mes: totales del servidor (finance_ledger_totals), nunca la suma de una página.
  const ledger = useQuery({
    queryKey: dineroKeys.totales(schoolId, branchId, mes),
    enabled: activo,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('finance_ledger_totals', {
        p_owner_type: OWNER_TYPE,
        p_owner_id: schoolId,
        p_from: rango.desde,
        p_to: rango.hasta,
        p_branch_id: branchId || null,
      });
      if (error) throw error;
      const out = { income: 0, expense: 0, incomeN: 0, expenseN: 0, undatedIncome: 0, undatedExpense: 0, undatedN: 0 };
      for (const t of (data ?? []) as LedgerTotalsRow[]) {
        if (t.direction === 'income') {
          out.income = Number(t.total); out.incomeN = Number(t.n); out.undatedIncome = Number(t.undated_total);
        } else {
          out.expense = Number(t.total); out.expenseN = Number(t.n); out.undatedExpense = Number(t.undated_total);
        }
        out.undatedN += Number(t.undated_n);
      }
      return out;
    },
  });

  // Tienda escolar: no está en el libro (contrato contabilidad v2 §6); null = sin tienda.
  const tienda = useQuery({
    queryKey: dineroKeys.tienda(schoolId, branchId, mes),
    enabled: activo,
    queryFn: async () => {
      const r = await fetchStoreIncome(supabase as any, {
        schoolId: schoolId as string, branchId, from: rango.desde, to: rango.hasta,
      });
      if (r.kind === 'error') throw new Error(r.message);
      return r.kind === 'ok' && r.hasStore ? r.total : null;
    },
  });

  // Facturas de proveedor abiertas (la tarjeta «Por pagar esta semana» y las filas de atención).
  const facturas = useQuery({
    queryKey: [...dineroKeys.facturasProveedor(schoolId), 'resumen'],
    enabled: activo,
    queryFn: async (): Promise<PorPagar> => {
      const { data, error } = await supabase.from('supplier_bills')
        .select('due_date, amount, amount_paid, status')
        .eq('owner_type', OWNER_TYPE).eq('owner_id', schoolId as string)
        .in('status', ['open', 'overdue', 'partially_paid'])
        .order('due_date', { ascending: true })
        .limit(1000);
      if (error) throw error;
      const lista = (data ?? []) as unknown as FacturasProveedorMin[];
      return { semana: porPagarSemana(lista, hoy), vencidas: vencidas(lista, hoy) };
    },
  });

  // Por cobrar vencido: lo calcula la base (school_payment_kpis), enlaza a /finances.
  const porCobrar = useQuery({
    queryKey: ['school-payment-kpis', schoolId, branchId, 'resumen'],
    enabled: activo,
    queryFn: async (): Promise<PorCobrarVencido> => {
      const { data, error } = await (supabase as any).rpc('school_payment_kpis', {
        p_school_id: schoolId,
        p_branch_id: branchId || null,
      });
      if (error) throw error;
      const n = Number(data?.debt_count);
      const monto = Number(data?.debt_amount);
      if (!Number.isFinite(n) || !Number.isFinite(monto)) throw new Error('Respuesta de por cobrar inválida');
      return { n, monto };
    },
  });

  const nominas = useQuery({
    queryKey: [...dineroKeys.nominas(schoolId), 'resumen'],
    enabled: activo,
    queryFn: async () => {
      const { data, error } = await supabase.from('payroll_runs')
        .select('period_year, period_month, status')
        .eq('owner_type', OWNER_TYPE).eq('owner_id', schoolId as string)
        .order('period_year', { ascending: false }).order('period_month', { ascending: false })
        .limit(24);
      if (error) throw error;
      return (data ?? []) as NominaMin[];
    },
  });

  // Misma forma que PayrollPage (number[]), así que comparte la clave.
  const configNomina = useQuery({
    queryKey: dineroKeys.configNomina(),
    queryFn: async () => {
      const { data, error } = await supabase.from('payroll_config').select('year');
      if (error) throw error;
      return (data ?? []).map((c: { year: number }) => Number(c.year));
    },
  });

  const totales = combinarConsultas(ledger, tienda, (l, t) => totalesDelMes(l, t));

  return { ledger, tienda, facturas, porCobrar, nominas, configNomina, totales };
}

/** Une ledger + tienda en el total del mes. Solo se llama con las dos consultas ya resueltas. */
export function totalesDelMes(
  ledger: { income: number; expense: number; undatedN: number },
  tienda: number | null,
): TotalesMes {
  const ingresos = ledger.income + (tienda ?? 0); // palabras-lint: ok · null = sin tienda; totales solo se calcula con ambas consultas resueltas (combinarConsultas)
  return {
    ingresos,
    gastos: ledger.expense,
    tienda,
    cobros: ledger.income,
    resultado: ingresos - ledger.expense,
    sinFechaN: ledger.undatedN,
  };
}

/**
 * Dos consultas como una: error si cualquiera falla, pendiente si alguna carga, datos solo con las dos.
 * `data` jamás sale de un valor por defecto.
 */
export function combinarConsultas<A, B, R>(
  a: QueryLike<A>,
  b: QueryLike<B>,
  fn: (a: A, b: B) => R,
): QueryLike<R> {
  const refetch = (async () => {
    await Promise.all([a.refetch(), b.refetch()]);
    return undefined;
  }) as unknown as QueryLike<R>['refetch'];
  const base = { refetch, isFetching: a.isFetching || b.isFetching };
  if (a.status === 'error' || b.status === 'error') {
    return { ...base, status: 'error', data: undefined, error: (a.error ?? b.error) as Error } as unknown as QueryLike<R>;
  }
  if (a.status === 'pending' || b.status === 'pending' || a.data === undefined || b.data === undefined) {
    return { ...base, status: 'pending', data: undefined, error: null } as unknown as QueryLike<R>;
  }
  return { ...base, status: 'success', data: fn(a.data as A, b.data as B), error: null } as unknown as QueryLike<R>;
}
