import { useEffect, useMemo, useState } from 'react';
import { todayColombia } from '@/lib/dateUtils';
import { useYearInput } from '@/lib/accounting/year';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { useCanManageFinances } from '@/hooks/useCanManageFinances';
import { formatCurrency } from '@/lib/utils';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PieChart, Save, Loader2, AlertCircle, RefreshCw } from 'lucide-react';

interface Category { id: string; name: string; }
/** Clave del ejecutado de gastos sin categoría. */
const NO_CATEGORY = '__sin_categoria__';

export default function AccountingBudgetPage() {
    const { schoolId } = useSchoolContext();
    const { user } = useAuth();
    const { toast } = useToast();
    const queryClient = useQueryClient();
    const { year, text: yearText, setText: setYearText, onBlur: onYearBlur, invalid: yearInvalid } =
        useYearInput(Number(todayColombia().slice(0, 4)));
    const [amounts, setAmounts] = useState<Record<string, string>>({});
    // Contador = solo lectura (la base le rechaza guardar presupuestos).
    const canManage = useCanManageFinances(schoolId);

    const categoriesQuery = useQuery({
        queryKey: ['expense-categories', schoolId],
        enabled: !!schoolId,
        queryFn: async () => {
            const { data, error } = await supabase.from('expense_categories')
                .select('id, name').eq('active', true).or(`owner_id.is.null,owner_id.eq.${schoolId}`).order('name');
            if (error) throw error;
            return (data ?? []) as Category[];
        },
    });

    const budgetsQuery = useQuery({
        queryKey: ['budgets', schoolId, year],
        enabled: !!schoolId,
        queryFn: async () => {
            const { data, error } = await supabase.from('budgets')
                .select('category_id, amount')
                .eq('owner_type', 'school').eq('owner_id', schoolId)
                .eq('period_year', year).eq('period_month', 0);
            if (error) throw error;
            return (data ?? []) as { category_id: string; amount: number }[];
        },
    });

    const executedQuery = useQuery({
        queryKey: ['budget-executed', schoolId, year],
        enabled: !!schoolId,
        queryFn: async () => {
            // PostgREST corta en 1.000 filas: se pagina para no subestimar lo ejecutado.
            const map: Record<string, number> = {};
            const PAGE = 1000;
            for (let from = 0; ; from += PAGE) {
                const { data, error } = await supabase.from('expenses')
                    .select('category_id, amount')
                    .eq('owner_type', 'school').eq('owner_id', schoolId).eq('status', 'paid')
                    .gte('expense_date', `${year}-01-01`).lte('expense_date', `${year}-12-31`)
                    .order('id')
                    .range(from, from + PAGE - 1);
                if (error) throw error;
                (data ?? []).forEach((e: any) => {
                    const k = e.category_id ?? NO_CATEGORY;
                    map[k] = (map[k] || 0) + Number(e.amount);
                });
                if ((data ?? []).length < PAGE) break;
            }
            return map;
        },
    });

    // Sembrar el formulario SOLO en el primer load de cada año: un refetch
    // (foco de ventana, guardar) no debe pisar lo que la persona está digitando.
    const [seededYear, setSeededYear] = useState<number | null>(null);
    // Al cambiar de año se descartan los montos del año anterior: si no, hasta
    // que cargue el nuevo, Guardar escribiría los de 2026 con period_year 2027.
    useEffect(() => {
        setSeededYear(null);
        setAmounts({});
    }, [year]);
    useEffect(() => {
        if (budgetsQuery.data && seededYear !== year) {
            setSeededYear(year);
            const seed: Record<string, string> = {};
            budgetsQuery.data.forEach((b) => { seed[b.category_id] = String(Number(b.amount)); });
            setAmounts(seed);
        }
    }, [budgetsQuery.data, year, seededYear]);
    const listoParaGuardar = seededYear === year && !budgetsQuery.isFetching;

    const executedReady = !executedQuery.isLoading && !executedQuery.isError && !!executedQuery.data;
    const executed = useMemo(() => executedQuery.data ?? {}, [executedQuery.data]);
    const totals = useMemo(() => {
        const cats = categoriesQuery.data ?? [];
        let budget = 0;
        for (const c of cats) budget += Number(amounts[c.id] || 0);
        // El ejecutado total incluye lo que no tiene categoría.
        const exec = Object.values(executed).reduce((a, v) => a + v, 0);
        return { budget, exec };
    }, [categoriesQuery.data, amounts, executed]);

    const saveMutation = useMutation({
        mutationFn: async () => {
            if (!schoolId || !user?.id) throw new Error('Sin escuela/usuario');
            // Validación: montos numéricos y no negativos.
            for (const c of categoriesQuery.data ?? []) {
                const raw = amounts[c.id];
                if (raw === undefined || raw === '') continue;
                const n = Number(raw);
                if (!Number.isFinite(n) || n < 0) throw new Error(`"${c.name}": el presupuesto debe ser un número ≥ 0`);
            }
            // Una categoría que ya tenía presupuesto y ahora quedó vacía se guarda en 0
            // (antes se omitía y el valor viejo volvía al recargar).
            const saved = new Set((budgetsQuery.data ?? []).map((b) => b.category_id));
            const rows = (categoriesQuery.data ?? [])
                .filter((c) => (amounts[c.id] !== undefined && amounts[c.id] !== '') || saved.has(c.id))
                .map((c) => ({
                    owner_type: 'school', owner_id: schoolId, category_id: c.id,
                    period_year: year, period_month: 0, amount: Number(amounts[c.id]) || 0,
                    created_by: user.id,
                }));
            if (rows.length === 0) return;
            const { error } = await supabase.from('budgets')
                .upsert(rows, { onConflict: 'owner_type,owner_id,category_id,period_year,period_month' });
            if (error) throw error;
        },
        onError: (e: any) => toast({ title: 'No se pudo guardar', description: e.message, variant: 'destructive' }),
        onSuccess: async () => {
            toast({ title: 'Presupuesto guardado' });
            // Lo guardado ya es lo digitado: se vuelve a sembrar con lo de la base,
            // pero solo cuando el refetch ya trajo datos nuevos.
            await queryClient.invalidateQueries({ queryKey: ['budgets', schoolId, year] });
            setSeededYear(null);
        },
    });

    if (categoriesQuery.isError || budgetsQuery.isError || executedQuery.isError) {
        return (
            <div className="container mx-auto p-6 space-y-6">
                <h1 className="text-3xl font-bold flex items-center gap-2"><PieChart className="h-7 w-7 text-primary" /> Presupuesto</h1>
                <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle>No se pudo cargar</AlertTitle>
                    <AlertDescription className="mt-1 flex flex-col items-start gap-3">
                        <span>Error de conexión.</span>
                        <Button size="sm" variant="outline" onClick={() => { categoriesQuery.refetch(); budgetsQuery.refetch(); executedQuery.refetch(); }}>
                            <RefreshCw className="mr-2 h-4 w-4" /> Reintentar
                        </Button>
                    </AlertDescription>
                </Alert>
            </div>
        );
    }

    const cats = categoriesQuery.data ?? [];

    return (
        <div className="container mx-auto p-6 space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
                        <PieChart className="h-7 w-7 text-primary" /> Presupuesto anual
                    </h1>
                    <p className="text-muted-foreground">
                        {canManage
                            ? 'Define el presupuesto por categoría y compáralo con lo ejecutado.'
                            : 'Presupuesto por categoría frente a lo ejecutado (solo lectura).'}
                    </p>
                </div>
                <div className="flex items-end gap-2">
                    <div className="grid gap-1.5">
                        <Label className="text-xs">Año</Label>
                        <Input type="number" min={2000} max={2100} className="w-28" value={yearText} aria-invalid={yearInvalid}
                            onChange={(e) => setYearText(e.target.value)} onBlur={onYearBlur} />
                    </div>
                    {canManage && <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending || !listoParaGuardar}>
                        {saveMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Guardar
                    </Button>}
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Card><CardHeader className="pb-2"><CardTitle className="text-sm font-medium">Presupuestado</CardTitle></CardHeader>
                    <CardContent><div className="text-2xl font-bold">{formatCurrency(totals.budget)}</div></CardContent></Card>
                <Card><CardHeader className="pb-2"><CardTitle className="text-sm font-medium">Ejecutado</CardTitle></CardHeader>
                    <CardContent><div className="text-2xl font-bold">{executedReady ? formatCurrency(totals.exec) : '—'}</div></CardContent></Card>
                <Card><CardHeader className="pb-2"><CardTitle className="text-sm font-medium">Disponible</CardTitle></CardHeader>
                    <CardContent><div className={`text-2xl font-bold ${!executedReady || totals.budget - totals.exec >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{executedReady ? formatCurrency(totals.budget - totals.exec) : '—'}</div></CardContent></Card>
            </div>

            <Card>
                <CardHeader><CardTitle>Por categoría</CardTitle></CardHeader>
                <CardContent className="p-0">
                    {(categoriesQuery.isLoading || budgetsQuery.isLoading || executedQuery.isLoading) ? (
                        <div className="flex items-center justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Categoría</TableHead>
                                    <TableHead className="w-40">Presupuesto anual</TableHead>
                                    <TableHead className="text-right">Ejecutado</TableHead>
                                    <TableHead className="w-48">Avance</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {cats.map((c) => {
                                    const budget = Number(amounts[c.id] || 0);
                                    const exec = executed[c.id] || 0;
                                    const pctNum = budget > 0 ? (exec / budget) * 100 : 0;
                                    const over = budget > 0 && exec > budget;
                                    return (
                                        <TableRow key={c.id}>
                                            <TableCell className="font-medium">{c.name}</TableCell>
                                            <TableCell>
                                                {/* El contador (solo lectura) ve el monto, no un campo
                                                    editable que la base le iba a rechazar al guardar. */}
                                                {canManage ? (
                                                    <Input
                                                        type="number" min="0" step="1000" inputMode="numeric" className="h-8"
                                                        value={amounts[c.id] ?? ''}
                                                        onChange={(e) => setAmounts((p) => ({ ...p, [c.id]: e.target.value }))}
                                                        placeholder="0"
                                                    />
                                                ) : (
                                                    <span className="text-sm" data-testid="budget-readonly">
                                                        {amounts[c.id] ? formatCurrency(Number(amounts[c.id])) : '—'}
                                                    </span>
                                                )}
                                            </TableCell>
                                            <TableCell className="text-right">{formatCurrency(exec)}</TableCell>
                                            <TableCell>
                                                {budget > 0 ? (
                                                    <div className="space-y-1">
                                                        <Progress value={Math.min(pctNum, 100)} className={over ? '[&>div]:bg-red-500' : ''} />
                                                        <div className="flex items-center justify-between text-xs">
                                                            <span className="text-muted-foreground">{pctNum.toFixed(0)}%</span>
                                                            {over && <Badge variant="destructive" className="text-[10px]">Excedido</Badge>}
                                                        </div>
                                                    </div>
                                                ) : <span className="text-xs text-muted-foreground">Sin presupuesto</span>}
                                            </TableCell>
                                        </TableRow>
                                    );
                                })}
                                {(executed[NO_CATEGORY] ?? 0) > 0 && (
                                    <TableRow>
                                        <TableCell className="font-medium italic">Sin categoría</TableCell>
                                        <TableCell><span className="text-sm text-muted-foreground">—</span></TableCell>
                                        <TableCell className="text-right">{formatCurrency(executed[NO_CATEGORY])}</TableCell>
                                        <TableCell><span className="text-xs text-muted-foreground">Sin presupuesto</span></TableCell>
                                    </TableRow>
                                )}
                            </TableBody>
                        </Table>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
