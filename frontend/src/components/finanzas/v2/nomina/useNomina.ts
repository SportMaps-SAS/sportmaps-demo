/**
 * Datos y escrituras de «Nómina». Mismas consultas y RPC que PayrollPage; el cálculo (`run_payroll`)
 * y el pago (`post_payroll_run`) siguen siendo RPC: aquí no se calcula nada de nómina.
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useCanManageFinances } from '@/hooks/useCanManageFinances';
import { dineroKeys } from '@/lib/finanzas/queryKeys';
import { formatCurrency } from '@/lib/utils';
import {
  OWNER_TYPE, mensajeErrorCalculo, ordenarLiquidaciones, type DatosEmpleado, type Empleado, type ItemNomina, type Liquidacion,
} from './nominaModel';

const mensaje = (e: unknown) => (e instanceof Error ? e.message : 'Intenta de nuevo.');

export function useNomina(runSeleccionada: string | null) {
  const { schoolId } = useSchoolContext();
  const qc = useQueryClient();
  // Contador = solo lectura: ve nómina y desprendibles, no liquida ni paga.
  const canManage = useCanManageFinances(schoolId);

  const empleados = useQuery({
    queryKey: dineroKeys.empleados(schoolId),
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase.from('payroll_employees')
        .select('id, full_name, document_id, contract_type, base_salary, transport_aid_eligible, arl_class, eps, afp, active')
        .eq('owner_type', OWNER_TYPE).eq('owner_id', schoolId as string).eq('active', true).order('full_name');
      if (error) throw error;
      return (data ?? []) as Empleado[];
    },
  });

  const liquidaciones = useQuery({
    queryKey: dineroKeys.nominas(schoolId),
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase.from('payroll_runs')
        .select('id, period_year, period_month, status, employee_count, total_gross, total_deductions, total_net, total_employer, total_provisions')
        .eq('owner_type', OWNER_TYPE).eq('owner_id', schoolId as string)
        .order('period_year', { ascending: false }).order('period_month', { ascending: false });
      if (error) throw error;
      return ordenarLiquidaciones((data ?? []) as Liquidacion[]);
    },
  });

  const items = useQuery({
    queryKey: dineroKeys.nominaItems(runSeleccionada),
    enabled: !!runSeleccionada,
    queryFn: async () => {
      const { data, error } = await supabase.from('payroll_items')
        .select('id, employee_name, base_salary, transport_aid, total_deductions, total_employer, total_provisions, net_pay, exonerated')
        .eq('run_id', runSeleccionada as string).order('employee_name');
      if (error) throw error;
      return (data ?? []) as ItemNomina[];
    },
  });

  // Aviso: desde el 1 de diciembre debe existir la config del año siguiente.
  const configAnios = useQuery({
    queryKey: dineroKeys.configNomina(),
    queryFn: async () => {
      const { data, error } = await supabase.from('payroll_config').select('year');
      if (error) throw error;
      return (data ?? []).map((c: { year: number }) => Number(c.year));
    },
  });

  const refrescarLiquidaciones = () => void qc.invalidateQueries({ queryKey: dineroKeys.nominas(schoolId) });

  const guardarEmpleado = useMutation({
    mutationFn: async ({ id, datos }: { id?: string; datos: DatosEmpleado }) => {
      if (!schoolId) throw new Error('Sin escuela');
      const fila = {
        full_name: datos.nombre.trim(), document_id: datos.documento.trim(), contract_type: datos.contrato,
        base_salary: Number(datos.salario), transport_aid_eligible: datos.auxilio, arl_class: Number(datos.arl),
        eps: datos.eps.trim() || null, afp: datos.afp.trim() || null,
      };
      const { error } = id
        ? await supabase.from('payroll_employees').update(fila).eq('id', id)
        : await supabase.from('payroll_employees').insert({ owner_type: OWNER_TYPE, owner_id: schoolId, ...fila });
      if (error) throw error;
      return !!id;
    },
    onError: (e) => toast.error(`No se pudo guardar el empleado. ${mensaje(e)}`),
    onSuccess: (editado) => {
      toast.success(editado ? 'Empleado actualizado' : 'Empleado agregado');
      void qc.invalidateQueries({ queryKey: dineroKeys.empleados(schoolId) });
    },
  });

  /** Inactivar NO borra: cambia un estado. Se aplica de inmediato; «Deshacer» lo reactiva (así recargar no pierde la acción). */
  const inactivarEmpleado = async (id: string): Promise<void> => {
    const { error } = await supabase.from('payroll_employees').update({ active: false }).eq('id', id);
    if (error) throw error;
    void qc.invalidateQueries({ queryKey: dineroKeys.empleados(schoolId) });
  };

  const reactivarEmpleado = async (id: string): Promise<void> => {
    const { error } = await supabase.from('payroll_employees').update({ active: true }).eq('id', id);
    if (error) throw error;
    void qc.invalidateQueries({ queryKey: dineroKeys.empleados(schoolId) });
  };

  const calcular = useMutation({
    mutationFn: async ({ anio, mes }: { anio: number; mes: number }) => {
      const { data, error } = await supabase.rpc('run_payroll', { p_owner_type: OWNER_TYPE, p_owner_id: schoolId as string, p_year: anio, p_month: mes });
      if (error) throw error;
      const res = data as { ok?: boolean; error?: string; run_id?: string; employees?: number; total_net?: number } | null;
      if (res?.ok === false) throw new Error(mensajeErrorCalculo(res.error, anio));
      return res;
    },
    onError: (e) => toast.error(`No se pudo calcular la nómina. ${mensaje(e)}`),
    onSuccess: (res) => {
      toast.success(res?.employees != null && res?.total_net != null
        ? `Nómina calculada: ${res.employees} empleados · neto ${formatCurrency(Number(res.total_net))}`
        : 'Nómina calculada.');
      refrescarLiquidaciones();
    },
  });

  /** post_payroll_run: NO reversible desde esta pantalla. La confirmación con monto la pide PagarNominaSheet. */
  const pagar = useMutation({
    mutationFn: async ({ runId, fecha }: { runId: string; fecha: string }) => {
      if (!fecha) throw new Error('Indica la fecha de pago');
      const { data, error } = await supabase.rpc('post_payroll_run', { p_run_id: runId, p_paid_date: fecha });
      if (error) throw error;
      const res = data as { ok?: boolean; error?: string; amount?: number } | null;
      if (res?.ok === false) throw new Error(res.error);
      return res;
    },
    onError: (e) => toast.error(`No se pudo pagar la nómina. ${mensaje(e)}`),
    onSuccess: (res) => {
      toast.success(res?.amount != null
        ? `Nómina pagada: ${formatCurrency(Number(res.amount))} quedó como gasto en Movimientos.`
        : 'Nómina pagada. Quedó como gasto en Movimientos.');
      refrescarLiquidaciones();
      void qc.invalidateQueries({ queryKey: dineroKeys.ledgerAll(schoolId) });
    },
  });

  return { schoolId, canManage, empleados, liquidaciones, items, configAnios, guardarEmpleado, inactivarEmpleado, reactivarEmpleado, calcular, pagar };
}

export type UseNomina = ReturnType<typeof useNomina>;
