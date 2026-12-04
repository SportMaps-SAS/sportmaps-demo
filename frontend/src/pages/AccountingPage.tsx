import { useMemo, useState } from 'react';
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useCanManageFinances } from '@/hooks/useCanManageFinances';
import { formatCurrency } from '@/lib/utils';
import { dayToLocalDate, todayColombia } from '@/lib/dateUtils';
import { monthBounds, fetchStoreIncome, fetchStoreIncomeLines } from '@/lib/accounting/income';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
    Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
    Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
    BookOpen, TrendingUp, TrendingDown, Scale, Plus, Loader2, AlertCircle, RefreshCw, Paperclip, Lock,
    Download, Ban,
} from 'lucide-react';
import { InvoicingTab } from '@/components/accounting/InvoicingTab';
import { StatFilterBar } from '@/components/common/StatFilterBar';
import { TableRefreshBar } from '@/components/common/TableRefreshBar';
import { z } from 'zod';
import { validate, zRequiredText, zAmountPositive } from '@/lib/formValidation';
import { comprimirParaSubir } from '@/lib/imageCompression';
import {
    downloadCsv, ledgerCsvRows, incomeCategoryLabel, storeLinesToLedgerExport, sortLedgerExport,
    type LedgerExportLine,
} from '@/lib/accounting/csv';

const expenseSchema = z.object({
    category_id: zRequiredText('La categoría'),
    concept: zRequiredText('El concepto'),
    amount: zAmountPositive('El monto'),
});
const ExpErr = ({ msg }: { msg?: string }) => (msg ? <p className="text-xs text-destructive mt-1">{msg}</p> : null);

interface LedgerRow {
    direction: 'income' | 'expense';
    id: string;
    school_id: string;
    branch_id: string | null;
    concept: string;
    category_id: string | null;
    amount: number;
    movement_date: string | null;
    source: string;
    status: string;
    payment_category?: string | null;
}

interface LedgerTotalsRow {
    direction: 'income' | 'expense';
    total: number | string;
    n: number;
    undated_total: number | string;
    undated_n: number;
}

/** Cursor keyset de finance_ledger_page: (fecha DESC NULLS LAST, id DESC). */
interface LedgerCursor {
    date: string | null;
    id: string;
}

const LEDGER_PAGE_SIZE = 50;
/** Export: finance_ledger_page devuelve hasta 200 filas por llamada. */
const EXPORT_PAGE_SIZE = 200;
const MIN_VOID_REASON = 10;

interface Category {
    id: string;
    name: string;
    is_system: boolean;
}

// Fecha de hoy en Bogotá (toISOString daba el día siguiente después de las 7 p. m.).
const todayIso = () => todayColombia();

export default function AccountingPage() {
    const { schoolId, activeBranchId } = useSchoolContext();
    const { user } = useAuth();
    const { toast } = useToast();
    const { hasAddon, isLoading: entLoading } = useEntitlements();
    const queryClient = useQueryClient();
    const [dialogOpen, setDialogOpen] = useState(false);

    // Fase 1: abrir comprobantes de un gasto (signed URLs; bucket privado).
    const viewReceipts = async (expenseId: string) => {
        const { data, error } = await supabase
            .from('expense_attachments')
            .select('storage_path, file_name')
            .eq('expense_id', expenseId);
        if (error) {
            toast({ title: 'Error', description: error.message, variant: 'destructive' });
            return;
        }
        if (!data || data.length === 0) {
            toast({ title: 'Sin comprobante', description: 'Este gasto no tiene soporte adjunto.' });
            return;
        }
        for (const a of data) {
            const signed = await supabase.storage
                .from('accounting-receipts')
                .createSignedUrl(a.storage_path, 60);
            if (signed.data?.signedUrl) window.open(signed.data.signedUrl, '_blank');
        }
    };

    // ─── Libro de caja (ingresos + egresos), paginado en el servidor ─────────
    // Contabilidad v2 F0 (plan §4 F4): antes se leía cash_ledger ENTERO y
    // PostgREST lo cortaba en 1.000 filas (H7); los totales se sumaban sobre lo
    // que había llegado. Ahora: un mes a la vez, páginas por cursor
    // (finance_ledger_page) y totales del servidor (finance_ledger_totals), que
    // nunca son la suma de la página. La sede incluye los movimientos SIN sede
    // (regla de la base). Los cobros sin fecha (importaciones viejas) se ven
    // aparte y se pueden incluir en la lista.
    const [month, setMonth] = useState(() => todayColombia().slice(0, 7));
    const [includeUndated, setIncludeUndated] = useState(false);
    const [directionFilter, setDirectionFilter] = useState<string | null>(null);
    const range = useMemo(() => monthBounds(`${month}-01`), [month]);

    const ledgerQuery = useInfiniteQuery({
        queryKey: ['cash-ledger', schoolId, activeBranchId, month, directionFilter, includeUndated],
        enabled: !!schoolId,
        initialPageParam: null as LedgerCursor | null,
        queryFn: async ({ pageParam }) => {
            const { data, error } = await (supabase as any).rpc('finance_ledger_page', {
                p_owner_type: 'school',
                p_owner_id: schoolId,
                p_from: range.from,
                p_to: range.to,
                p_branch_id: activeBranchId || null,
                p_direction: directionFilter,
                p_cursor_date: pageParam?.date ?? null,
                p_cursor_id: pageParam?.id ?? null,
                p_limit: LEDGER_PAGE_SIZE,
                p_include_undated: includeUndated,
            });
            if (error) throw error;
            return (data ?? []) as LedgerRow[];
        },
        getNextPageParam: (last: LedgerRow[]): LedgerCursor | undefined =>
            last.length < LEDGER_PAGE_SIZE
                ? undefined
                : { date: last[last.length - 1].movement_date, id: last[last.length - 1].id },
    });

    const totalsQuery = useQuery({
        queryKey: ['cash-ledger', schoolId, activeBranchId, month, 'totals'],
        enabled: !!schoolId,
        queryFn: async () => {
            const { data, error } = await (supabase as any).rpc('finance_ledger_totals', {
                p_owner_type: 'school',
                p_owner_id: schoolId,
                p_from: range.from,
                p_to: range.to,
                p_branch_id: activeBranchId || null,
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

    // ─── Ventas de la tienda escolar del mes ─────────────────────────────────
    // La tienda no está en cash_ledger ni en payments (contrato contabilidad v2
    // §6): se lee aparte (store_income_summary, mismo permiso que el libro) y se
    // suma al ingreso con su desglose. Sin tienda → la pantalla queda igual.
    const storeQuery = useQuery({
        queryKey: ['cash-ledger', schoolId, activeBranchId, month, 'store'],
        enabled: !!schoolId,
        queryFn: async () => {
            const r = await fetchStoreIncome(supabase as any, {
                schoolId: schoolId as string,
                branchId: activeBranchId,
                from: range.from,
                to: range.to,
            });
            if (r.kind === 'error') throw new Error(r.message);
            return r.kind === 'ok' && r.hasStore ? r.total : null;
        },
    });
    /** Ventas de tienda del mes; null = sin tienda. */
    const storeIncome = storeQuery.data ?? null;

    // ¿Puede registrar gastos? Lo decide la base (can_manage_finances, lo mismo
    // que exige la policy de INSERT): el contador no ve el botón.
    const canManage = useCanManageFinances(schoolId);

    // ─── Categorías (sistema + de la escuela) ──────────────────────────────────
    const categoriesQuery = useQuery({
        queryKey: ['expense-categories', schoolId],
        enabled: !!schoolId,
        queryFn: async () => {
            const { data, error } = await supabase
                .from('expense_categories')
                .select('id, name, is_system')
                .eq('active', true)
                .or(`owner_id.is.null,owner_id.eq.${schoolId}`)
                .order('name');
            if (error) throw error;
            return (data ?? []) as Category[];
        },
    });

    const rows = useMemo(() => (ledgerQuery.data?.pages ?? []).flat(), [ledgerQuery.data]);
    const filteredRows = rows;

    // El clip solo aparece si el gasto TIENE comprobante: una consulta por las
    // filas cargadas, no una por clic (antes salía en todos los gastos y la
    // mayoría respondía "Sin comprobante").
    const expenseIds = useMemo(
        () => rows.filter((r) => r.direction === 'expense').map((r) => r.id).sort(),
        [rows],
    );
    const attachmentsQuery = useQuery({
        queryKey: ['expense-attachments-exist', schoolId, expenseIds],
        enabled: !!schoolId && expenseIds.length > 0,
        queryFn: async () => {
            const withFile = new Set<string>();
            for (let i = 0; i < expenseIds.length; i += 100) {
                const { data, error } = await supabase
                    .from('expense_attachments')
                    .select('expense_id')
                    .in('expense_id', expenseIds.slice(i, i + 100));
                if (error) throw error;
                (data ?? []).forEach((a: { expense_id: string }) => withFile.add(a.expense_id));
            }
            return withFile;
        },
    });
    const hasReceipt = (id: string) => attachmentsQuery.data?.has(id) ?? false;
    const attachmentsFailed = attachmentsQuery.isError;

    // ─── Anular gasto (void_expense: motivo ≥ 10, permiso 'void') ───────────
    // Lo decide la base; el contador no ve el botón (canManage) y si lo forzara,
    // la RPC le responde 42501.
    const [voidTarget, setVoidTarget] = useState<LedgerRow | null>(null);
    const [voidReason, setVoidReason] = useState('');
    const voidMutation = useMutation({
        mutationFn: async () => {
            if (!voidTarget) return;
            const { error } = await (supabase as any).rpc('void_expense', {
                p_expense_id: voidTarget.id,
                p_reason: voidReason.trim(),
            });
            if (error) throw error;
        },
        onError: (e: any) => toast({ title: 'No se pudo anular', description: e.message, variant: 'destructive' }),
        onSuccess: () => {
            toast({ title: 'Gasto anulado', description: 'Salió del libro de caja y quedó registrado con su motivo.' });
            setVoidTarget(null);
            setVoidReason('');
            queryClient.invalidateQueries({ queryKey: ['cash-ledger', schoolId] });
            queryClient.invalidateQueries({ queryKey: ['supplier-bills', schoolId] });
        },
    });

    // ─── Exportar el libro del mes, línea por línea ─────────────────────────
    // Mismo filtro que la pantalla (mes, sede, sin fecha si se incluyen), todas
    // las páginas de finance_ledger_page. Tercero/método/referencia no están en
    // cash_ledger: se completan desde la fila de origen con la misma RLS de
    // lectura financiera (si algo no se puede leer, la celda queda vacía).
    const [exporting, setExporting] = useState(false);
    const exportLedger = async () => {
        if (!schoolId) return;
        setExporting(true);
        try {
            const all: LedgerRow[] = [];
            let cursor: LedgerCursor | null = null;
            for (;;) {
                const { data, error } = await (supabase as any).rpc('finance_ledger_page', {
                    p_owner_type: 'school',
                    p_owner_id: schoolId,
                    p_from: range.from,
                    p_to: range.to,
                    p_branch_id: activeBranchId || null,
                    p_direction: null,
                    p_cursor_date: cursor?.date ?? null,
                    p_cursor_id: cursor?.id ?? null,
                    p_limit: EXPORT_PAGE_SIZE,
                    p_include_undated: includeUndated,
                });
                if (error) throw error;
                const page = (data ?? []) as LedgerRow[];
                all.push(...page);
                if (page.length < EXPORT_PAGE_SIZE) break;
                cursor = { date: page[page.length - 1].movement_date, id: page[page.length - 1].id };
            }

            const extra = new Map<string, { tercero: string | null; method: string | null; reference: string | null }>();
            const expIds = all.filter((r) => r.source === 'expense').map((r) => r.id);
            const payIds = all.filter((r) => r.source === 'payment').map((r) => r.id);
            for (let i = 0; i < expIds.length; i += 100) {
                const { data, error } = await (supabase as any).from('expenses')
                    .select('id, payment_method, reference, suppliers(name)')
                    .in('id', expIds.slice(i, i + 100));
                if (error) throw error;
                for (const e of data ?? []) {
                    extra.set(e.id, { tercero: e.suppliers?.name ?? null, method: e.payment_method, reference: e.reference });
                }
            }
            for (let i = 0; i < payIds.length; i += 100) {
                const { data, error } = await (supabase as any).from('payments')
                    .select('id, payment_method, reference, children(full_name), unregistered_athletes(full_name), '
                        + 'payer:profiles!payments_parent_id_fkey(full_name), athlete:profiles!payments_user_id_fkey(full_name)')
                    .in('id', payIds.slice(i, i + 100));
                if (error) throw error;
                for (const p of data ?? []) {
                    extra.set(p.id, {
                        tercero: p.payer?.full_name ?? p.athlete?.full_name ?? p.children?.full_name
                            ?? p.unregistered_athletes?.full_name ?? null,
                        method: p.payment_method,
                        reference: p.reference,
                    });
                }
            }
            const catName = new Map((categoriesQuery.data ?? []).map((c) => [c.id, c.name]));
            const ledgerLines: LedgerExportLine[] = all.map((r) => {
                const x = extra.get(r.id);
                return {
                    date: r.movement_date,
                    tercero: x?.tercero ?? null,
                    concept: r.concept,
                    category: r.direction === 'income'
                        ? incomeCategoryLabel(r.payment_category, r.concept)
                        : (r.category_id ? (catName.get(r.category_id) ?? null) : null),
                    method: x?.method ?? null,
                    reference: x?.reference ?? null,
                    direction: r.direction,
                    amount: Number(r.amount),
                };
            });
            // Ventas de la tienda del mes (no están en el libro): mismas reglas de
            // sede y mes que el indicador, neto de reembolsos.
            const storeLines = storeLinesToLedgerExport(await fetchStoreIncomeLines(supabase as any, {
                schoolId,
                branchId: activeBranchId,
                from: range.from,
                to: range.to,
            }));
            const lines = storeLines.length > 0 ? sortLedgerExport([...ledgerLines, ...storeLines]) : ledgerLines;
            downloadCsv(`libro-caja-${month}.csv`, ledgerCsvRows(lines));
            toast({ title: 'Libro exportado', description: `${lines.length} movimiento(s) de ${month}.` });
        } catch (e: any) {
            toast({ title: 'No se pudo exportar', description: e?.message ?? String(e), variant: 'destructive' });
        } finally {
            setExporting(false);
        }
    };
    const totals = useMemo(() => {
        const t = totalsQuery.data;
        if (!t) return null;
        // Los sin fecha solo suman cuando el usuario los incluye en la lista.
        const cobros = t.income + (includeUndated ? t.undatedIncome : 0);
        const income = cobros + (storeIncome ?? 0);
        const expense = t.expense + (includeUndated ? t.undatedExpense : 0);
        return { income, cobros, expense, net: income - expense };
    }, [totalsQuery.data, includeUndated, storeIncome]);
    const directionCounts = {
        income: totalsQuery.data?.incomeN ?? 0,
        expense: totalsQuery.data?.expenseN ?? 0,
    };
    const undatedN = totalsQuery.data?.undatedN ?? 0;
    const undatedAmount = (totalsQuery.data?.undatedIncome ?? 0) + (totalsQuery.data?.undatedExpense ?? 0);
    const expectedRows =
        (directionFilter === 'income' ? directionCounts.income
            : directionFilter === 'expense' ? directionCounts.expense
                : directionCounts.income + directionCounts.expense)
        + (includeUndated ? undatedN : 0);

    // Módulo de pago: requiere el add-on 'accounting' (incluido en Elite).
    if (!entLoading && !hasAddon('accounting')) {
        return (
            <div className="container mx-auto p-6">
                <div className="max-w-lg mx-auto text-center rounded-2xl border bg-card p-10 mt-8">
                    <div className="mx-auto h-14 w-14 rounded-2xl bg-primary/10 flex items-center justify-center mb-4">
                        <Lock className="h-7 w-7 text-primary" />
                    </div>
                    <h1 className="text-2xl font-bold">Contabilidad</h1>
                    <p className="text-muted-foreground mt-2">
                        Este módulo no está activo en tu plan. La <strong>Contabilidad</strong> viene incluida en el plan <strong>Elite</strong>, o se activa como módulo aparte.
                    </p>
                    <a href="/mi-plan" className="inline-flex mt-6 items-center justify-center rounded-lg bg-primary text-primary-foreground px-5 py-2.5 text-sm font-semibold hover:opacity-90">
                        Ver planes y activar
                    </a>
                </div>
            </div>
        );
    }

    if (ledgerQuery.isError || totalsQuery.isError || storeQuery.isError) {
        return (
            <div className="container mx-auto p-6 space-y-6">
                <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
                    <BookOpen className="h-7 w-7 text-primary" /> Contabilidad
                </h1>
                <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle>No se pudo cargar el libro de caja</AlertTitle>
                    <AlertDescription className="mt-1 flex flex-col items-start gap-3">
                        <span>Ocurrió un error de conexión. Esto <strong>no</strong> significa que no haya movimientos.</span>
                        <Button size="sm" variant="outline" onClick={() => { ledgerQuery.refetch(); totalsQuery.refetch(); storeQuery.refetch(); }}>
                            <RefreshCw className="mr-2 h-4 w-4" /> Reintentar
                        </Button>
                    </AlertDescription>
                </Alert>
            </div>
        );
    }

    return (
        <div className="container mx-auto p-6 space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
                        <BookOpen className="h-7 w-7 text-primary" /> Contabilidad
                    </h1>
                    <p className="text-muted-foreground">Libro de caja — ingresos y egresos</p>
                </div>
                {canManage && <RegisterExpenseDialog
                    open={dialogOpen}
                    onOpenChange={setDialogOpen}
                    categories={categoriesQuery.data ?? []}
                    disabled={!schoolId}
                    onSubmit={async (payload) => {
                        if (!schoolId || !user?.id) throw new Error('Sesión o escuela no disponible. Recarga la página.');
                        const { data: created, error } = await supabase.from('expenses').insert({
                            owner_type: 'school',
                            owner_id: schoolId,
                            school_id: schoolId,
                            branch_id: activeBranchId || null,
                            category_id: payload.category_id,
                            kind: 'manual',
                            status: 'paid',
                            concept: payload.concept,
                            amount: payload.amount,
                            expense_date: payload.expense_date,
                            paid_date: payload.paid_date || payload.expense_date,
                            payment_method: payload.payment_method || null,
                            reference: payload.reference || null,
                            notes: payload.notes || null,
                            created_by: user.id,
                        }).select('id').single();
                        if (error || !created) {
                            // Lanzar: el diálogo conserva el formulario y muestra el error.
                            throw new Error(error?.message ?? 'No se pudo crear el gasto.');
                        }
                        // Fase 1: subir comprobante opcional y registrar el puntero.
                        // El gasto YA existe: un fallo aquí no debe decir "no se pudo registrar".
                        if (payload.file) {
                            try {
                                const fileC = await comprimirParaSubir(payload.file, 'documento');
                                const safeName = fileC.name.replace(/[^\w.-]/g, '_');
                                const path = `${created.id}/${Date.now()}-${safeName}`;
                                const up = await supabase.storage
                                    .from('accounting-receipts')
                                    .upload(path, fileC, { upsert: false, contentType: fileC.type || undefined });
                                if (up.error) throw up.error;
                                const att = await supabase.from('expense_attachments').insert({
                                    expense_id: created.id,
                                    storage_path: path,
                                    file_name: payload.file.name,
                                    mime_type: payload.file.type || null,
                                    size_bytes: payload.file.size,
                                    uploaded_by: user.id,
                                });
                                if (att.error) throw att.error;
                            } catch (e: any) {
                                toast({
                                    title: 'Gasto registrado, pero el comprobante falló',
                                    description: `${e?.message ?? 'Error al subir el archivo'}. Anula el gasto y vuelve a registrarlo con el comprobante, o adjúntalo de otra forma.`,
                                    variant: 'destructive',
                                });
                                setDialogOpen(false);
                                queryClient.invalidateQueries({ queryKey: ['cash-ledger', schoolId] });
                                queryClient.invalidateQueries({ queryKey: ['expense-attachments-exist', schoolId] });
                                return;
                            }
                        }
                        toast({ title: 'Gasto registrado', description: `${payload.concept} · ${formatCurrency(payload.amount)}` });
                        setDialogOpen(false);
                        // Prefijo: invalida todas las páginas, meses, sedes y los totales.
                        queryClient.invalidateQueries({ queryKey: ['cash-ledger', schoolId] });
                        queryClient.invalidateQueries({ queryKey: ['expense-attachments-exist', schoolId] });
                    }}
                />}
            </div>

            <Tabs defaultValue="ledger" className="space-y-6">
                <TabsList>
                    <TabsTrigger value="ledger">Libro de caja</TabsTrigger>
                    <TabsTrigger value="einvoicing">Facturación electrónica</TabsTrigger>
                </TabsList>
                <TabsContent value="ledger" className="space-y-6">
            {/* Periodo */}
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                <div className="grid gap-1">
                    <Label htmlFor="ledger-month">Mes</Label>
                    <Input
                        id="ledger-month"
                        type="month"
                        className="w-full sm:w-48"
                        value={month}
                        onChange={(e) => { if (e.target.value) setMonth(e.target.value); }}
                    />
                </div>
                <Button variant="outline" onClick={exportLedger} disabled={exporting || !schoolId}>
                    {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
                    Exportar libro (CSV)
                </Button>
                {undatedN > 0 && (
                    <label className="flex items-center gap-2 text-sm text-muted-foreground">
                        <input
                            type="checkbox"
                            checked={includeUndated}
                            onChange={(e) => setIncludeUndated(e.target.checked)}
                        />
                        Incluir {undatedN} movimiento(s) sin fecha ({formatCurrency(undatedAmount)})
                    </label>
                )}
            </div>
            {/* KPIs */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium">Ingresos</CardTitle>
                        <TrendingUp className="h-4 w-4 text-emerald-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-emerald-600" data-testid="accounting-income-total">{totals ? formatCurrency(totals.income) : '—'}</div>
                        {totals && storeIncome !== null && (
                            <p className="text-xs text-muted-foreground mt-1" data-testid="accounting-income-breakdown">
                                Cobros de la escuela {formatCurrency(totals.cobros)} · Tienda {formatCurrency(storeIncome)}
                            </p>
                        )}
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium">Egresos</CardTitle>
                        <TrendingDown className="h-4 w-4 text-red-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-red-600">{totals ? formatCurrency(totals.expense) : '—'}</div>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium">Flujo neto</CardTitle>
                        <Scale className="h-4 w-4 text-primary" />
                    </CardHeader>
                    <CardContent>
                        <div className={`text-2xl font-bold ${!totals || totals.net >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                            {totals ? formatCurrency(totals.net) : '—'}
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* Movimientos */}
            <Card>
                <CardHeader>
                    <CardTitle>Movimientos</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                    <div className="px-6 pb-4">
                        <StatFilterBar
                            columns={3}
                            value={directionFilter}
                            onChange={setDirectionFilter}
                            items={[
                                { key: null, label: 'Todos', value: directionCounts.income + directionCounts.expense, tone: 'neutral' },
                                { key: 'income', label: 'Ingresos', value: directionCounts.income, tone: 'emerald' },
                                { key: 'expense', label: 'Egresos', value: directionCounts.expense, tone: 'rose' },
                            ]}
                        />
                    </div>
                    {attachmentsFailed && (
                        <div className="px-6 pb-3">
                            <Alert variant="destructive">
                                <AlertCircle className="h-4 w-4" />
                                <AlertDescription>
                                    No se pudo verificar qué gastos tienen comprobante; el clip puede no aparecer aunque exista.
                                    <Button size="sm" variant="link" className="px-1" onClick={() => attachmentsQuery.refetch()}>Reintentar</Button>
                                </AlertDescription>
                            </Alert>
                        </div>
                    )}
                    {ledgerQuery.isLoading ? (
                        <div className="flex items-center justify-center py-12">
                            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                        </div>
                    ) : filteredRows.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-12 gap-2 text-muted-foreground">
                            <BookOpen className="h-10 w-10 opacity-30" />
                            <p className="text-sm">
                                {directionFilter
                                    ? `No hay ${directionFilter === 'income' ? 'ingresos' : 'egresos'} en este periodo.`
                                    : 'Aún no hay movimientos. Registra un gasto o confirma un pago.'}
                            </p>
                        </div>
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Fecha</TableHead>
                                    <TableHead>Tipo</TableHead>
                                    <TableHead>Concepto</TableHead>
                                    <TableHead>Origen</TableHead>
                                    <TableHead className="text-right">Monto</TableHead>
                                    {canManage && <TableHead className="w-10" />}
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {filteredRows.map((r) => (
                                    <TableRow key={`${r.source}-${r.id}`}>
                                        <TableCell className="text-sm">
                                            {/* `movement_date` es `date`: con `new Date()` se parsea
                                                en UTC y el movimiento se veía un día antes. */}
                                            {r.movement_date ? dayToLocalDate(r.movement_date).toLocaleDateString('es-CO') : '—'}
                                        </TableCell>
                                        <TableCell>
                                            {r.direction === 'income' ? (
                                                <Badge className="bg-emerald-500 text-white">Ingreso</Badge>
                                            ) : (
                                                <Badge variant="destructive">Egreso</Badge>
                                            )}
                                        </TableCell>
                                        <TableCell className="font-medium">
                                            {r.concept}
                                            {r.direction === 'expense' && hasReceipt(r.id) && (
                                                <button
                                                    type="button"
                                                    onClick={() => viewReceipts(r.id)}
                                                    title="Ver comprobante"
                                                    aria-label="Ver comprobante"
                                                    className="ml-2 align-middle text-muted-foreground hover:text-primary"
                                                >
                                                    <Paperclip className="inline h-3.5 w-3.5" />
                                                </button>
                                            )}
                                        </TableCell>
                                        <TableCell className="text-xs text-muted-foreground">
                                            {r.source === 'payment' ? 'Pago' : 'Gasto'}
                                            {/* Categoría del ingreso (mensualidad, inscripción, seguro…):
                                                cada cobro es UNA fila, así que se ve una sola vez y
                                                con su etiqueta, igual que en el CSV. */}
                                            {r.source === 'payment' && incomeCategoryLabel(r.payment_category, r.concept) && (
                                                <span className="block">{incomeCategoryLabel(r.payment_category, r.concept)}</span>
                                            )}
                                        </TableCell>
                                        <TableCell className={`text-right font-bold ${r.direction === 'income' ? 'text-emerald-600' : 'text-red-600'}`}>
                                            {r.direction === 'income' ? '+' : '−'}{formatCurrency(Number(r.amount))}
                                        </TableCell>
                                        {canManage && (
                                            <TableCell className="text-right">
                                                {r.source === 'expense' && (
                                                    <Button
                                                        size="sm" variant="ghost"
                                                        className="h-7 px-2 text-muted-foreground hover:text-destructive"
                                                        title="Anular gasto"
                                                        onClick={() => { setVoidTarget(r); setVoidReason(''); }}
                                                    >
                                                        <Ban className="h-3.5 w-3.5 mr-1" /> Anular
                                                    </Button>
                                                )}
                                            </TableCell>
                                        )}
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    )}
                    {ledgerQuery.hasNextPage && (
                        <div className="flex justify-center py-3">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => ledgerQuery.fetchNextPage()}
                                disabled={ledgerQuery.isFetchingNextPage}
                            >
                                {ledgerQuery.isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                Cargar más
                            </Button>
                        </div>
                    )}
                    <TableRefreshBar
                        onRefresh={() => { ledgerQuery.refetch(); totalsQuery.refetch(); }}
                        loading={ledgerQuery.isFetching || totalsQuery.isFetching}
                        summary={`${rows.length} de ${expectedRows} movimiento(s)`}
                    />
                </CardContent>
            </Card>
                </TabsContent>

                <TabsContent value="einvoicing">
                    {!hasAddon('invoicing') ? (
                        <div className="max-w-lg mx-auto text-center rounded-2xl border bg-card p-8">
                            <div className="mx-auto h-12 w-12 rounded-2xl bg-primary/10 flex items-center justify-center mb-3">
                                <Lock className="h-6 w-6 text-primary" />
                            </div>
                            <h3 className="text-lg font-bold">Facturación electrónica</h3>
                            <p className="text-muted-foreground text-sm mt-2">
                                Módulo no activo en esta escuela. La integración de facturación electrónica DIAN es gratis en todos los planes; solo pagas el paquete según la cantidad de facturas. Actívala desde tu plan.
                            </p>
                            <a href="/mi-plan" className="inline-flex mt-5 items-center justify-center rounded-lg bg-primary text-primary-foreground px-5 py-2.5 text-sm font-semibold hover:opacity-90">
                                Ver planes y activar
                            </a>
                        </div>
                    ) : schoolId
                        ? <InvoicingTab ownerType="school" ownerId={schoolId} />
                        : <p className="text-sm text-muted-foreground">Selecciona una escuela para configurar la facturación.</p>}
                </TabsContent>
            </Tabs>

            <Dialog open={!!voidTarget} onOpenChange={(v) => { if (!v) { setVoidTarget(null); setVoidReason(''); } }}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Anular gasto</DialogTitle>
                        <DialogDescription>
                            {voidTarget?.concept} · {voidTarget ? formatCurrency(Number(voidTarget.amount)) : ''}.
                            El gasto no se borra: sale del libro y queda registrado quién lo anuló y por qué.
                            Si es un pago a proveedor, ese saldo de la factura vuelve a quedar pendiente; si es
                            una nómina, se anula la liquidación del mes completa (se puede volver a liquidar).
                        </DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-2 py-2">
                        <Label htmlFor="void-reason">Motivo <span className="text-destructive">*</span></Label>
                        <Textarea
                            id="void-reason" rows={3} value={voidReason}
                            onChange={(e) => setVoidReason(e.target.value)}
                            placeholder="Ej. Se registró dos veces el arriendo de octubre"
                        />
                        <p className={`text-xs ${voidReason.trim().length >= MIN_VOID_REASON ? 'text-muted-foreground' : 'text-destructive'}`}>
                            Mínimo {MIN_VOID_REASON} caracteres ({voidReason.trim().length}/{MIN_VOID_REASON}).
                        </p>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setVoidTarget(null)} disabled={voidMutation.isPending}>Cancelar</Button>
                        <Button
                            variant="destructive"
                            onClick={() => voidMutation.mutate()}
                            disabled={voidMutation.isPending || voidReason.trim().length < MIN_VOID_REASON}
                        >
                            {voidMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Ban className="mr-2 h-4 w-4" />}
                            Anular gasto
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}

// ─── Modal: registrar gasto ─────────────────────────────────────────────────
interface ExpensePayload {
    category_id: string;
    concept: string;
    amount: number;
    expense_date: string;
    paid_date: string;
    // El enum pay_method de la base, no un string libre: `expenses.payment_method`
    // lo rechaza si no es uno de estos.
    payment_method: '' | 'pse' | 'card' | 'transfer' | 'cash' | 'other';
    reference: string;
    notes: string;
    file: File | null;
}

function RegisterExpenseDialog({
    open, onOpenChange, categories, disabled, onSubmit,
}: {
    open: boolean;
    onOpenChange: (v: boolean) => void;
    categories: Category[];
    disabled?: boolean;
    onSubmit: (p: ExpensePayload) => Promise<void>;
}) {
    const { toast } = useToast();
    const [categoryId, setCategoryId] = useState('');
    const [concept, setConcept] = useState('');
    const [amount, setAmount] = useState('');
    const [expenseDate, setExpenseDate] = useState(todayIso());
    // El enum pay_method de la base, igual que en el pago a proveedores.
    type MetodoPago = 'pse' | 'card' | 'transfer' | 'cash' | 'other';
    const [paymentMethod, setPaymentMethod] = useState<MetodoPago>('transfer');
    const [reference, setReference] = useState('');
    const [notes, setNotes] = useState('');
    const [file, setFile] = useState<File | null>(null);
    const [errors, setErrors] = useState<Record<string, string>>({});

    const mutation = useMutation({
        mutationFn: async () => {
            await onSubmit({
                category_id: categoryId,
                concept: concept.trim(),
                amount: Number(amount),
                expense_date: expenseDate,
                paid_date: expenseDate,
                payment_method: paymentMethod,
                reference,
                notes,
                file,
            });
        },
        onError: (err: any) => {
            toast({ title: 'No se pudo registrar', description: err.message, variant: 'destructive' });
        },
        onSuccess: () => {
            setCategoryId(''); setConcept(''); setAmount(''); setExpenseDate(todayIso());
            setPaymentMethod('transfer'); setReference(''); setNotes(''); setFile(null); setErrors({});
        },
    });

    const handleSubmit = () => {
        if (mutation.isPending) return; // evita doble clic
        const r = validate(expenseSchema, { category_id: categoryId, concept, amount });
        const errs: Record<string, string> = { ...(r.errors ?? {}) };
        if (!expenseDate) errs.expense_date = 'Indica la fecha del gasto';
        if (Object.keys(errs).length > 0) { setErrors(errs); return; }
        setErrors({}); mutation.mutate();
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogTrigger asChild>
                <Button disabled={disabled}>
                    <Plus className="mr-2 h-4 w-4" /> Registrar gasto
                </Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Registrar gasto</DialogTitle>
                    <DialogDescription>Queda registrado como egreso pagado en el libro de caja.</DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 py-2">
                    <div className="grid gap-2">
                        <Label>Categoría <span className="text-destructive">*</span></Label>
                        <Select value={categoryId} onValueChange={setCategoryId}>
                            <SelectTrigger aria-invalid={!!errors.category_id}><SelectValue placeholder="Selecciona categoría" /></SelectTrigger>
                            <SelectContent>
                                {categories.map((c) => (
                                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <ExpErr msg={errors.category_id} />
                    </div>
                    <div className="grid gap-2">
                        <Label>Concepto <span className="text-destructive">*</span></Label>
                        <Input value={concept} onChange={(e) => setConcept(e.target.value)} placeholder="Ej. Arriendo julio sede norte" aria-invalid={!!errors.concept} />
                        <ExpErr msg={errors.concept} />
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label>Monto (COP) <span className="text-destructive">*</span></Label>
                            <Input type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" aria-invalid={!!errors.amount} />
                            <ExpErr msg={errors.amount} />
                        </div>
                        <div className="grid gap-2">
                            <Label>Fecha</Label>
                            <Input type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} aria-invalid={!!errors.expense_date} />
                            <ExpErr msg={errors.expense_date} />
                        </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label>Método de pago</Label>
                            <Select value={paymentMethod} onValueChange={(v) => setPaymentMethod(v as MetodoPago)}>
                                <SelectTrigger><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="transfer">Transferencia</SelectItem>
                                    <SelectItem value="cash">Efectivo</SelectItem>
                                    <SelectItem value="card">Tarjeta</SelectItem>
                                    <SelectItem value="pse">PSE</SelectItem>
                                    <SelectItem value="other">Otro</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="grid gap-2">
                            <Label>Referencia (opcional)</Label>
                            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="# comprobante" />
                        </div>
                    </div>
                    <div className="grid gap-2">
                        <Label>Notas (opcional)</Label>
                        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
                    </div>
                    <div className="grid gap-2">
                        <Label>Comprobante (opcional)</Label>
                        <Input
                            type="file"
                            accept="application/pdf,image/png,image/jpeg,image/webp"
                            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                        />
                        {file && <span className="text-xs text-muted-foreground">{file.name}</span>}
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>Cancelar</Button>
                    <Button onClick={handleSubmit} disabled={mutation.isPending}>
                        {mutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                        Guardar gasto
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
