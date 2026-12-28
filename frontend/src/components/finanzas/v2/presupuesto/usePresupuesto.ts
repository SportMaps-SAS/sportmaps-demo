/**
 * Estado y escritura del presupuesto anual (spec §2.7: guardar presupuesto lleva Deshacer 8 s).
 * La escritura se programa; Deshacer cancela sin escribir y devuelve los campos a lo guardado.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useAuth } from '@/contexts/AuthContext';
import { todayColombia } from '@/lib/dateUtils';
import { useYearInput } from '@/lib/accounting/year';
import { dineroKeys } from '@/lib/finanzas/queryKeys';
import { useDeshacerDinero } from '../useDeshacerDinero';
import {
  acumularEjecutado, filasParaGuardar, filasPorCategoria, hayCambios, sembrarMontos, totalesPresupuesto, validarMontos,
  type Categoria, type Montos, type PresupuestoGuardado,
} from './presupuestoModel';

const OWNER_TYPE = 'school';
const PAGINA = 1000;

export function usePresupuesto() {
  const { schoolId } = useSchoolContext();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { programar } = useDeshacerDinero();
  const anioInput = useYearInput(Number(todayColombia().slice(0, 4)));
  const { year } = anioInput;
  const [montos, setMontos] = useState<Montos>({});
  const [pendiente, setPendiente] = useState(false);

  const categorias = useQuery({
    queryKey: [...dineroKeys.categorias(schoolId), 'presupuesto'],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase.from('expense_categories')
        .select('id, name').eq('active', true).or(`owner_id.is.null,owner_id.eq.${schoolId}`).order('name');
      if (error) throw error;
      return (data ?? []) as Categoria[];
    },
  });

  const guardado = useQuery({
    queryKey: dineroKeys.presupuestos(schoolId, year),
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase.from('budgets')
        .select('category_id, amount')
        .eq('owner_type', OWNER_TYPE).eq('owner_id', schoolId as string)
        .eq('period_year', year).eq('period_month', 0);
      if (error) throw error;
      return (data ?? []) as PresupuestoGuardado[];
    },
  });

  const ejecutado = useQuery({
    queryKey: dineroKeys.presupuestoEjecutado(schoolId, year),
    enabled: !!schoolId,
    queryFn: async () => {
      // PostgREST corta en 1.000 filas: se pagina para no subestimar lo ejecutado.
      const mapa: Record<string, number> = {};
      for (let desde = 0; ; desde += PAGINA) {
        const { data, error } = await supabase.from('expenses')
          .select('category_id, amount')
          .eq('owner_type', OWNER_TYPE).eq('owner_id', schoolId as string).eq('status', 'paid')
          .gte('expense_date', `${year}-01-01`).lte('expense_date', `${year}-12-31`)
          .order('id')
          .range(desde, desde + PAGINA - 1);
        if (error) throw error;
        const filas = (data ?? []) as { category_id: string | null; amount: number | string }[];
        acumularEjecutado(mapa, filas);
        if (filas.length < PAGINA) break;
      }
      return mapa;
    },
  });

  // Sembrar el formulario SOLO en el primer load de cada año: un refetch no debe pisar lo que se está digitando.
  const sembrado = useRef<number | null>(null);
  useEffect(() => {
    if (guardado.data && sembrado.current !== year) {
      sembrado.current = year;
      setMontos(sembrarMontos(guardado.data));
    }
  }, [guardado.data, year]);

  const cats = categorias.data;
  const totales = useMemo(
    () => totalesPresupuesto(cats ?? [], montos, ejecutado.status === 'success' ? ejecutado.data : null),
    [cats, montos, ejecutado.status, ejecutado.data],
  );
  const filas = useMemo(
    () => (cats && ejecutado.status === 'success' && ejecutado.data ? filasPorCategoria(cats, montos, ejecutado.data) : null),
    [cats, montos, ejecutado.status, ejecutado.data],
  );

  const cambiarMonto = useCallback((id: string, valor: string) => setMontos((p) => ({ ...p, [id]: valor })), []);

  const guardar = useCallback(() => {
    if (!schoolId || !user?.id) {
      toast.error('No se pudo guardar. Intenta de nuevo.');
      return;
    }
    const lista = cats ?? [];
    const v = validarMontos(lista, montos);
    if ('mensaje' in v) {
      toast.error(v.mensaje);
      return;
    }
    const previo = guardado.data ?? [];
    const rows = filasParaGuardar({ categorias: lista, montos, guardadas: previo, schoolId, userId: user.id, anio: year });
    if (rows.length === 0 || !hayCambios(montos, previo, lista)) {
      toast.info('No hay cambios que guardar');
      return;
    }
    setPendiente(true);
    programar({
      id: `presupuesto-${schoolId}-${year}`,
      mensaje: 'Presupuesto guardado',
      mensajeError: 'No se pudo guardar el presupuesto. Intenta de nuevo.',
      run: async () => {
        try {
          const { error } = await supabase.from('budgets')
            .upsert(rows, { onConflict: 'owner_type,owner_id,category_id,period_year,period_month' });
          if (error) throw error;
          // Lo guardado ya es lo digitado: se vuelve a sembrar con lo de la base.
          sembrado.current = null;
          await queryClient.invalidateQueries({ queryKey: dineroKeys.presupuestos(schoolId, year) });
        } finally {
          setPendiente(false);
        }
      },
      // Deshacer: no se escribió nada; los campos vuelven a la versión previa (guardada).
      onDeshacer: () => {
        setMontos(sembrarMontos(previo));
        setPendiente(false);
      },
    });
  }, [schoolId, user?.id, cats, montos, guardado.data, year, programar, queryClient]);

  return { anioInput, categorias, guardado, ejecutado, montos, cambiarMonto, totales, filas, guardar, pendiente };
}
