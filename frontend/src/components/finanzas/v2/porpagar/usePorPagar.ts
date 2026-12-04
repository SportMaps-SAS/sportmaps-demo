/**
 * Datos y escrituras de «Por pagar». Mismas consultas y RPC que AccountingSuppliersPage
 * (claves compartidas en dineroKeys para que invalidar desde una pantalla refresque la otra).
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useAuth } from '@/contexts/AuthContext';
import { useCanManageFinances } from '@/hooks/useCanManageFinances';
import { dineroKeys } from '@/lib/finanzas/queryKeys';
import {
  BILLS_LIMIT, OWNER_TYPE, type Categoria, type FacturaProveedor, type MetodoPago, type Proveedor,
} from './porPagarModel';

/** RPC sin tipos generados todavía (update/void de factura). */
type RpcSinTipos = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };
const rpcSinTipos = supabase as unknown as RpcSinTipos;

const mensaje = (e: unknown) => (e instanceof Error ? e.message : 'Intenta de nuevo.');

export interface DatosProveedor { nombre: string; nit: string; contacto: string; email: string; telefono: string }
export interface DatosFactura {
  proveedorId: string; categoriaId: string; numero: string; monto: number; emision: string; vence: string; notas?: string;
}

export function usePorPagar() {
  const { schoolId } = useSchoolContext();
  const { user } = useAuth();
  const qc = useQueryClient();
  // Contador = solo lectura (la base le rechaza registrar y pagar).
  const canManage = useCanManageFinances(schoolId);

  const proveedores = useQuery({
    queryKey: dineroKeys.proveedores(schoolId),
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase.from('suppliers')
        .select('id, name, nit, contact_name, email, phone')
        .eq('owner_type', OWNER_TYPE).eq('owner_id', schoolId as string).eq('active', true)
        .order('name');
      if (error) throw error;
      return (data ?? []) as Proveedor[];
    },
  });

  const facturas = useQuery({
    queryKey: dineroKeys.facturasProveedor(schoolId),
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase.from('supplier_bills')
        .select('id, supplier_id, invoice_no, amount, amount_paid, issue_date, due_date, status, category_id, notes, void_reason, suppliers(name)')
        .eq('owner_type', OWNER_TYPE).eq('owner_id', schoolId as string)
        .order('due_date', { ascending: true })
        .limit(BILLS_LIMIT);
      if (error) throw error;
      return (data ?? []) as unknown as FacturaProveedor[];
    },
  });

  const categorias = useQuery({
    queryKey: dineroKeys.categorias(schoolId),
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase.from('expense_categories')
        .select('id, name').eq('active', true)
        .or(`owner_id.is.null,owner_id.eq.${schoolId}`).order('name');
      if (error) throw error;
      return (data ?? []) as Categoria[];
    },
  });

  const refrescarFacturas = () => {
    void qc.invalidateQueries({ queryKey: dineroKeys.facturasProveedor(schoolId) });
    void qc.invalidateQueries({ queryKey: dineroKeys.ledgerAll(schoolId) });
  };

  const guardarProveedor = useMutation({
    mutationFn: async ({ id, datos }: { id?: string; datos: DatosProveedor }) => {
      if (!schoolId) throw new Error('Sin escuela');
      const fila = {
        name: datos.nombre.trim(), nit: datos.nit.trim() || null, contact_name: datos.contacto.trim() || null,
        email: datos.email.trim() || null, phone: datos.telefono.trim() || null,
      };
      const { error } = id
        ? await supabase.from('suppliers').update(fila).eq('id', id)
        : await supabase.from('suppliers').insert({ owner_type: OWNER_TYPE, owner_id: schoolId, ...fila });
      if (error) throw error;
      return !!id;
    },
    onError: (e) => toast.error(`No se pudo guardar el proveedor. ${mensaje(e)}`),
    onSuccess: (editado) => {
      toast.success(editado ? 'Proveedor actualizado' : 'Proveedor agregado');
      void qc.invalidateQueries({ queryKey: dineroKeys.proveedores(schoolId) });
      // El nombre viaja en el join de las facturas.
      if (editado) void qc.invalidateQueries({ queryKey: dineroKeys.facturasProveedor(schoolId) });
    },
  });

  const crearFactura = useMutation({
    mutationFn: async (d: DatosFactura) => {
      if (!schoolId || !user?.id) throw new Error('Sin escuela o usuario');
      const { error } = await supabase.from('supplier_bills').insert({
        owner_type: OWNER_TYPE, owner_id: schoolId, supplier_id: d.proveedorId, category_id: d.categoriaId || null,
        invoice_no: d.numero.trim() || null, amount: d.monto, issue_date: d.emision, due_date: d.vence, created_by: user.id,
      });
      if (error) throw error;
    },
    onError: (e) => toast.error(`No se pudo registrar la factura. ${mensaje(e)}`),
    onSuccess: () => { toast.success('Factura registrada'); refrescarFacturas(); },
  });

  /** update_supplier_bill: con pagos la base la rechaza (BILL_NOT_EDITABLE). */
  const editarFactura = useMutation({
    mutationFn: async ({ id, datos }: { id: string; datos: DatosFactura }) => {
      const { error } = await rpcSinTipos.rpc('update_supplier_bill', {
        p_bill_id: id, p_supplier_id: datos.proveedorId, p_invoice_no: datos.numero.trim() || null,
        p_amount: datos.monto, p_issue_date: datos.emision, p_due_date: datos.vence,
        p_category_id: datos.categoriaId || null, p_notes: datos.notas?.trim() || null,
      });
      if (error) throw error;
    },
    onError: (e) => toast.error(`No se pudo editar la factura. ${mensaje(e)}`),
    onSuccess: () => { toast.success('Factura actualizada'); refrescarFacturas(); },
  });

  /** void_supplier_bill: solo sin pagos, con motivo. No se borra: queda anulada. */
  const anularFactura = useMutation({
    mutationFn: async ({ id, motivo }: { id: string; motivo: string }) => {
      const { error } = await rpcSinTipos.rpc('void_supplier_bill', { p_bill_id: id, p_reason: motivo.trim() });
      if (error) throw error;
    },
    onError: (e) => toast.error(`No se pudo anular la factura. ${mensaje(e)}`),
    onSuccess: () => { toast.success('Factura anulada. Para recuperarla, regístrala otra vez.'); refrescarFacturas(); },
  });

  /** pay_supplier_bill: el servidor rechaza fecha nula o futura; se valida antes en el cliente. */
  const pagarFactura = useMutation({
    mutationFn: async (p: { id: string; monto: number; fecha: string; metodo: MetodoPago; referencia: string }) => {
      const { data, error } = await supabase.rpc('pay_supplier_bill', {
        p_bill_id: p.id, p_amount: p.monto, p_paid_date: p.fecha, p_payment_method: p.metodo, p_reference: p.referencia.trim() || null,
      });
      if (error) throw error;
      const res = data as { ok?: boolean; error?: string } | null;
      if (res && res.ok === false) throw new Error(res.error || 'Error');
    },
    onError: (e) => toast.error(`No se pudo registrar el pago. ${mensaje(e)}`),
    onSuccess: () => { toast.success('Pago registrado. Quedó como gasto en Movimientos.'); refrescarFacturas(); },
  });

  return { schoolId, canManage, proveedores, facturas, categorias, guardarProveedor, crearFactura, editarFactura, anularFactura, pagarFactura };
}

export type UsePorPagar = ReturnType<typeof usePorPagar>;
