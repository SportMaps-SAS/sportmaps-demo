/**
 * Datos y acciones de Movimientos. Porta el comportamiento de pages/AccountingPage.tsx:
 * libro paginado por cursor (finance_ledger_page), totales del servidor (finance_ledger_totals),
 * ventas de tienda aparte, comprobantes, registrar gasto, anular (void_expense) y exportar CSV.
 * Las claves de caché salen de lib/finanzas/queryKeys.ts (compartidas con el Resumen).
 */
import { useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { useCanManageFinances } from '@/hooks/useCanManageFinances';
import { comprimirParaSubir } from '@/lib/imageCompression';
import { fetchStoreIncome, fetchStoreIncomeLines } from '@/lib/accounting/income';
import {
  downloadCsv, ledgerCsvRows, incomeCategoryLabel, storeLinesToLedgerExport, sortLedgerExport,
  type LedgerExportLine,
} from '@/lib/accounting/csv';
import { dineroKeys } from '@/lib/finanzas/queryKeys';
import { rangoDe } from '@/lib/finanzas/periodo';
import type { QueryLike } from '../MoneyState';
import {
  agruparTotales, nombreArchivoCsv, siguienteCursor, TAMANO_PAGINA, TAMANO_PAGINA_EXPORT,
  type CursorLibro, type DireccionLibro, type MovimientoFila, type TotalesFilaServidor, type TotalesLibro,
} from './movimientosModel';

/**
 * Dueño de los movimientos. Hoy siempre la escuela; el multi-dueño (vendor/organizer) queda para
 * cuando exista `useAccountingOwner` (spec §4). Es el ÚNICO lugar donde se fija.
 */
export const OWNER = 'school' as const;

export interface Categoria {
  id: string;
  name: string;
  is_system: boolean;
}

export interface GastoNuevo {
  category_id: string;
  concept: string;
  amount: number;
  expense_date: string;
  payment_method: 'pse' | 'card' | 'transfer' | 'cash' | 'other';
  reference: string;
  notes: string;
  file: File | null;
}

export interface ResultadoGasto {
  /** Mensaje si el gasto se creó pero el comprobante no subió. */
  comprobanteFallo?: string;
}

export interface Comprobante {
  nombre: string;
  url: string;
}

export interface UseMovimientosParams {
  mes: string;
  direccion: DireccionLibro | null;
  incluirSinFecha: boolean;
}

const mensaje = (e: unknown, def: string) => (e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? def);

export function useMovimientos({ mes, direccion, incluirSinFecha }: UseMovimientosParams) {
  const { schoolId, activeBranchId } = useSchoolContext();
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const canManage = useCanManageFinances(schoolId);
  const rango = useMemo(() => {
    const r = rangoDe({ tipo: 'mes', mes });
    return { from: r.desde, to: r.hasta };
  }, [mes]);
  const sede = activeBranchId || null;

  const invalidarLibro = () => {
    void queryClient.invalidateQueries({ queryKey: dineroKeys.ledgerAll(schoolId) });
    void queryClient.invalidateQueries({ queryKey: dineroKeys.comprobantes(schoolId) });
  };

  const libro = useInfiniteQuery({
    queryKey: dineroKeys.ledger(schoolId, sede, mes, direccion ?? 'todos', incluirSinFecha),
    enabled: !!schoolId,
    initialPageParam: null as CursorLibro | null,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await (supabase as any).rpc('finance_ledger_page', {
        p_owner_type: OWNER,
        p_owner_id: schoolId,
        p_from: rango.from,
        p_to: rango.to,
        p_branch_id: sede,
        p_direction: direccion,
        p_cursor_date: pageParam?.date ?? null,
        p_cursor_id: pageParam?.id ?? null,
        p_limit: TAMANO_PAGINA,
        p_include_undated: incluirSinFecha,
      });
      if (error) throw error;
      return (data ?? []) as MovimientoFila[];
    },
    getNextPageParam: (ultima: MovimientoFila[]) => siguienteCursor(ultima),
  });

  const filas = useMemo(() => (libro.data?.pages ?? []).flat(), [libro.data]);

  /** El libro visto como consulta simple, para <MoneyState>. */
  const listaQuery = {
    status: libro.status,
    data: libro.status === 'success' ? filas : undefined,
    error: libro.error,
    isFetching: libro.isFetching && !libro.isFetchingNextPage,
    refetch: () => libro.refetch(),
  } as unknown as QueryLike<MovimientoFila[]>;

  const totales = useQuery({
    queryKey: dineroKeys.totales(schoolId, sede, mes),
    enabled: !!schoolId,
    queryFn: async (): Promise<TotalesLibro> => {
      const { data, error } = await (supabase as any).rpc('finance_ledger_totals', {
        p_owner_type: OWNER,
        p_owner_id: schoolId,
        p_from: rango.from,
        p_to: rango.to,
        p_branch_id: sede,
      });
      if (error) throw error;
      return agruparTotales((data ?? []) as TotalesFilaServidor[]);
    },
  });

  // La tienda no está en el libro (contrato contabilidad v2 §6): se lee aparte. null = sin tienda.
  const tienda = useQuery({
    queryKey: dineroKeys.tienda(schoolId, sede, mes),
    enabled: !!schoolId,
    queryFn: async (): Promise<number | null> => {
      const r = await fetchStoreIncome(supabase as any, { schoolId: schoolId as string, branchId: activeBranchId, from: rango.from, to: rango.to });
      if (r.kind === 'error') throw new Error(r.message);
      return r.kind === 'ok' && r.hasStore ? r.total : null;
    },
  });

  const categorias = useQuery({
    queryKey: dineroKeys.categorias(schoolId),
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('expense_categories')
        .select('id, name, is_system')
        .eq('active', true)
        .or(`owner_id.is.null,owner_id.eq.${schoolId}`)
        .order('name');
      if (error) throw error;
      return (data ?? []) as Categoria[];
    },
  });

  // El clip solo aparece si el gasto TIENE comprobante: una consulta por las filas cargadas.
  const idsGasto = useMemo(() => filas.filter((r) => r.direction === 'expense').map((r) => r.id).sort(), [filas]);
  const adjuntos = useQuery({
    queryKey: dineroKeys.comprobantes(schoolId, idsGasto),
    enabled: !!schoolId && idsGasto.length > 0,
    queryFn: async () => {
      const con = new Set<string>();
      for (let i = 0; i < idsGasto.length; i += 100) {
        const { data, error } = await supabase.from('expense_attachments').select('expense_id').in('expense_id', idsGasto.slice(i, i + 100));
        if (error) throw error;
        (data ?? []).forEach((a: { expense_id: string }) => con.add(a.expense_id));
      }
      return con;
    },
  });
  const tieneComprobante = (id: string) => adjuntos.data?.has(id) ?? false;

  // ─── Registrar gasto ──────────────────────────────────────────────────────
  const registrarGasto = async (g: GastoNuevo): Promise<ResultadoGasto> => {
    if (!schoolId || !user?.id) throw new Error('Sesión o escuela no disponible. Recarga la página.');
    const { data: creado, error } = await supabase.from('expenses').insert({
      owner_type: OWNER,
      owner_id: schoolId,
      school_id: schoolId,
      branch_id: sede,
      category_id: g.category_id,
      kind: 'manual',
      status: 'paid',
      concept: g.concept,
      amount: g.amount,
      expense_date: g.expense_date,
      paid_date: g.expense_date,
      payment_method: g.payment_method || null,
      reference: g.reference || null,
      notes: g.notes || null,
      created_by: user.id,
    }).select('id').single();
    // Lanzar: la hoja conserva el formulario y muestra el error.
    if (error || !creado) throw new Error(error?.message ?? 'No se pudo crear el gasto.');

    // El gasto YA existe: un fallo del comprobante no puede decir «no se pudo registrar».
    let resultado: ResultadoGasto = {};
    if (g.file) {
      try {
        const archivo = await comprimirParaSubir(g.file, 'documento');
        const nombreSeguro = archivo.name.replace(/[^\w.-]/g, '_');
        const ruta = `${creado.id}/${Date.now()}-${nombreSeguro}`;
        const subida = await supabase.storage.from('accounting-receipts').upload(ruta, archivo, { upsert: false, contentType: archivo.type || undefined });
        if (subida.error) throw subida.error;
        const att = await supabase.from('expense_attachments').insert({
          expense_id: creado.id,
          storage_path: ruta,
          file_name: g.file.name,
          mime_type: g.file.type || null,
          size_bytes: g.file.size,
          uploaded_by: user.id,
        });
        if (att.error) throw att.error;
      } catch (e) {
        resultado = { comprobanteFallo: mensaje(e, 'Error al subir el archivo') };
      }
    }
    invalidarLibro();
    return resultado;
  };

  // ─── Anular gasto (void_expense: motivo ≥ 10; NO reversible, sin Deshacer) ──
  const anular = useMutation({
    mutationFn: async ({ id, motivo }: { id: string; motivo: string }) => {
      const { error } = await (supabase as any).rpc('void_expense', { p_expense_id: id, p_reason: motivo.trim() });
      if (error) throw error;
    },
    onSuccess: () => {
      toast({ title: 'Gasto anulado', description: 'Para recuperarlo, regístralo otra vez.' });
      invalidarLibro();
      void queryClient.invalidateQueries({ queryKey: dineroKeys.facturasProveedor(schoolId) });
    },
    onError: (e) => toast({ title: 'No se pudo anular', description: mensaje(e, 'Error desconocido'), variant: 'destructive' }),
  });

  // ─── Comprobantes: URL firmada (bucket privado) ────────────────────────────
  /** Devuelve los comprobantes firmados de un gasto; [] si no tiene. Lanza si falla la lectura. */
  const firmarComprobantes = async (expenseId: string, segundos = 120): Promise<Comprobante[]> => {
    const { data, error } = await supabase.from('expense_attachments').select('storage_path, file_name').eq('expense_id', expenseId);
    if (error) throw error;
    const out: Comprobante[] = [];
    for (const a of data ?? []) {
      const firmada = await supabase.storage.from('accounting-receipts').createSignedUrl(a.storage_path, segundos);
      if (firmada.data?.signedUrl) out.push({ nombre: a.file_name ?? 'Comprobante', url: firmada.data.signedUrl });
    }
    return out;
  };

  // ─── Exportar CSV ──────────────────────────────────────────────────────────
  const [exportando, setExportando] = useState(false);
  const exportandoRef = useRef(false);
  const exportar = async () => {
    if (!schoolId || exportandoRef.current) return;
    exportandoRef.current = true;
    setExportando(true);
    try {
      const todas: MovimientoFila[] = [];
      let cursor: CursorLibro | null = null;
      for (;;) {
        const { data, error } = await (supabase as any).rpc('finance_ledger_page', {
          p_owner_type: OWNER,
          p_owner_id: schoolId,
          p_from: rango.from,
          p_to: rango.to,
          p_branch_id: sede,
          p_direction: null,
          p_cursor_date: cursor?.date ?? null,
          p_cursor_id: cursor?.id ?? null,
          p_limit: TAMANO_PAGINA_EXPORT,
          p_include_undated: incluirSinFecha,
        });
        if (error) throw error;
        const pagina = (data ?? []) as MovimientoFila[];
        todas.push(...pagina);
        const sig = siguienteCursor(pagina, TAMANO_PAGINA_EXPORT);
        if (!sig) break;
        cursor = sig;
      }

      // Tercero/método/referencia no están en el libro: se completan desde la fila de origen (si no se lee, queda vacío).
      const extra = new Map<string, { tercero: string | null; method: string | null; reference: string | null }>();
      const idsGastos = todas.filter((r) => r.source === 'expense').map((r) => r.id);
      const idsPagos = todas.filter((r) => r.source === 'payment').map((r) => r.id);
      for (let i = 0; i < idsGastos.length; i += 100) {
        const { data, error } = await (supabase as any).from('expenses')
          .select('id, payment_method, reference, suppliers(name)')
          .in('id', idsGastos.slice(i, i + 100));
        if (error) throw error;
        for (const e of data ?? []) extra.set(e.id, { tercero: e.suppliers?.name ?? null, method: e.payment_method, reference: e.reference });
      }
      for (let i = 0; i < idsPagos.length; i += 100) {
        const { data, error } = await (supabase as any).from('payments')
          .select('id, payment_method, reference, children(full_name), unregistered_athletes(full_name), '
            + 'payer:profiles!payments_parent_id_fkey(full_name), athlete:profiles!payments_user_id_fkey(full_name)')
          .in('id', idsPagos.slice(i, i + 100));
        if (error) throw error;
        for (const p of data ?? []) {
          extra.set(p.id, {
            tercero: p.payer?.full_name ?? p.athlete?.full_name ?? p.children?.full_name ?? p.unregistered_athletes?.full_name ?? null,
            method: p.payment_method,
            reference: p.reference,
          });
        }
      }
      const nombreCat = new Map((categorias.data ?? []).map((c) => [c.id, c.name]));
      const lineasLibro: LedgerExportLine[] = todas.map((r) => {
        const x = extra.get(r.id);
        return {
          date: r.movement_date,
          tercero: x?.tercero ?? null,
          concept: r.concept,
          category: r.direction === 'income' ? incomeCategoryLabel(r.payment_category, r.concept) : (r.category_id ? (nombreCat.get(r.category_id) ?? null) : null),
          method: x?.method ?? null,
          reference: x?.reference ?? null,
          direction: r.direction,
          amount: Number(r.amount),
        };
      });
      // Ventas de tienda del mes (no están en el libro), netas de reembolsos.
      const lineasTienda = storeLinesToLedgerExport(await fetchStoreIncomeLines(supabase as any, {
        schoolId, branchId: activeBranchId, from: rango.from, to: rango.to,
      }));
      const lineas = lineasTienda.length > 0 ? sortLedgerExport([...lineasLibro, ...lineasTienda]) : lineasLibro;
      downloadCsv(nombreArchivoCsv(mes), ledgerCsvRows(lineas));
      toast({ title: 'Movimientos exportados', description: `${lineas.length} movimiento(s) de ${mes}.` });
    } catch (e) {
      toast({ title: 'No se pudo exportar', description: mensaje(e, 'Error desconocido'), variant: 'destructive' });
    } finally {
      exportandoRef.current = false;
      setExportando(false);
    }
  };

  return {
    schoolId, canManage,
    libro, filas, listaQuery, totales, tienda, categorias, adjuntos, tieneComprobante,
    registrarGasto, anular, firmarComprobantes, exportar, exportando,
  };
}
