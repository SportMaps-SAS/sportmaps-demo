/**
 * Consultas de la pestaña Reportes: el resultado del año se agrega en el servidor
 * (finance_pnl_monthly), no se baja el libro crudo (PostgREST corta en 1.000 filas).
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { todayColombia } from '@/lib/dateUtils';
import { useYearInput } from '@/lib/accounting/year';
import { fetchStoreIncome } from '@/lib/accounting/income';
import { dineroKeys } from '@/lib/finanzas/queryKeys';
import { construirReporte, type PnlRow, type Reporte } from './reportesModel';

/** Constante local: los reportes son de la escuela. */
const OWNER_TYPE = 'school';

export function useReportes() {
  const { schoolId, activeBranchId } = useSchoolContext();
  const anioInput = useYearInput(Number(todayColombia().slice(0, 4)));
  const { year } = anioInput;

  const pnl = useQuery({
    queryKey: ['acc-report-pnl', schoolId, year, activeBranchId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('finance_pnl_monthly', {
        p_owner_type: OWNER_TYPE,
        p_owner_id: schoolId,
        p_year: year,
        p_branch_id: activeBranchId || null,
      });
      if (error) throw error;
      return (data ?? []) as PnlRow[];
    },
  });

  // Ventas de tienda por mes (no están en el libro). Sin tienda → null.
  const tienda = useQuery({
    queryKey: ['acc-report-store', schoolId, year, activeBranchId],
    enabled: !!schoolId,
    queryFn: async () => {
      const r = await fetchStoreIncome(supabase as any, {
        schoolId: schoolId as string,
        branchId: activeBranchId,
        from: `${year}-01-01`,
        to: `${year}-12-31`,
        group: 'month',
      });
      if (r.kind === 'error') throw new Error(r.message);
      return r.kind === 'ok' && r.hasStore ? r.buckets : null;
    },
  });

  const categorias = useQuery({
    queryKey: [...dineroKeys.categorias(schoolId), 'mapa'],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase.from('expense_categories')
        .select('id, name').or(`owner_id.is.null,owner_id.eq.${schoolId}`);
      if (error) throw error;
      const mapa: Record<string, string> = {};
      (data ?? []).forEach((c: { id: string; name: string }) => { mapa[c.id] = c.name; });
      return mapa;
    },
  });

  const reporte = useMemo<Reporte | null>(() => {
    if (pnl.data === undefined || tienda.data === undefined || categorias.data === undefined) return null;
    return construirReporte({ rows: pnl.data, categorias: categorias.data, tiendaPorMes: tienda.data, year });
  }, [pnl.data, tienda.data, categorias.data, year]);

  return { anioInput, pnl, tienda, categorias, reporte };
}
