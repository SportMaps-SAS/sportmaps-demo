import { useMemo, useState } from 'react';
import { Minus, Plus, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { CHARGE_CATEGORY_LABEL, type PaymentChargeCategory } from '@/lib/payment-accounts';
import { MANUAL_CHARGE_CATEGORY_OPTIONS } from '@/lib/manualPaymentCharge';
import { currentPeriodBogota, formatPeriodLabel, parsePeriodKey, periodKey, shiftPeriod } from '@/lib/paymentPeriod';
import { formatPesos, monthsFromToday, newLineDraft, type LineCalc, type MultiLineCalc, type NewLineDraft } from '@/lib/cobrosYPagos';
import type { ChargeSuggestions } from '@/lib/api/chargeBatches';
import { CANTIDAD_MAXIMA, articuloElegido, conceptoDeArticulo, tallasDe, valorPorCantidad, type ArticuloDeCatalogo } from '@/lib/catalogoDeArticulos';
import { agruparCatalogo, detalleDeRepetido, nombresRepetidos, ofreceBuscador, tienePrecio, valorAlElegir } from './catalogoArticulos';
import { DiscountControl } from './DiscountControl';
import { HorasAdicionalesLine } from './HorasAdicionalesLine';
import { DiscountTags } from './DiscountTags';

interface NewChargeLinesProps {
    mode: 'single' | 'multi';
    lines: NewLineDraft[];
    onChange: (lines: NewLineDraft[]) => void;
    calcByRef: Map<string, LineCalc | MultiLineCalc>;
    paymentOn: boolean;
    canDiscount: boolean;
    canOverage: boolean;
    suggestions?: ChargeSuggestions | null;
    defaultDue: string;
    minDue: string;
    /** Atleta nuevo: sin plan, sin mensualidad (§16.2). */
    noMonthly?: boolean;
    /** Líneas que la vista previa omitió (índice → motivo en texto), p. ej. «ya tiene la mensualidad de ese mes». */
    skippedByLine?: Map<number, string>;
    /** Recargo por mora con el que nacería cada mensualidad vencida (índice de línea → valor y si la escuela lo desmarcó). */
    moraPorLinea?: Map<number, { potencial: number; omitida: boolean }>;
    /** Ítems activos del catálogo de Artículos Deportivos: se ofrecen en las líneas «Artículos / uniformes». */
    articulos?: readonly ArticuloDeCatalogo[];
    /** Rediseño: en celular la línea se apila (tipo + quitar / detalle / valor + fecha) y nada desborda. */
    compact?: boolean;
}

/** Mes con mensualidad: hasta 12 atrás y 3 adelante (Q4). */
function monthOptions() {
    const today = currentPeriodBogota();
    const out = [];
    for (let i = -12; i <= 3; i++) out.push(shiftPeriod(today, i));
    return out;
}

/**
 * «+ Nuevo cobro» (§10.2): N líneas con tipo, detalle, valor, vence, descuento,
 * nota y —con «Ya lo pagaron»— la casilla «Pagar». En el celular cada línea se
 * apila (tipo / detalle / valor+vence / descuento / nota).
 */
export function NewChargeLines({
    mode, lines, onChange, calcByRef, paymentOn, canDiscount, canOverage, suggestions, defaultDue, minDue, noMonthly, skippedByLine, moraPorLinea, articulos = [], compact = false,
}: NewChargeLinesProps) {
    const [openDiscount, setOpenDiscount] = useState<Record<string, boolean>>({});
    // La nota interna se esconde tras un botón (rara vez se usa) y se muestra sola si ya trae texto.
    const [openNote, setOpenNote] = useState<Record<string, boolean>>({});
    // Catálogo de artículos: lista reabierta con «Cambiar» y el homónimo elegido, por línea.
    const [listaAbierta, setListaAbierta] = useState<Record<string, boolean>>({});
    const [picked, setPicked] = useState<Record<string, string>>({});
    const today = currentPeriodBogota();
    const months = monthOptions();

    const categories = MANUAL_CHARGE_CATEGORY_OPTIONS.filter((o) =>
        (o.value !== 'excedente' || (canOverage && mode === 'single'))
        && (o.value !== 'mensualidad' || !noMonthly));

    const update = (idx: number, patch: Partial<NewLineDraft>) => {
        const next = [...lines];
        next[idx] = { ...next[idx], ...patch };
        onChange(next);
    };

    const suggestedMonthly = suggestions?.suggested_monthly?.amount ?? null;
    const primaryEnrollment = suggestions?.enrollments?.find((e) => e.is_primary) ?? suggestions?.enrollments?.[0] ?? null;

    const changeCategory = (idx: number, category: PaymentChargeCategory) => {
        const l = lines[idx];
        const patch: Partial<NewLineDraft> = { category, concept: CHARGE_CATEGORY_LABEL[category], overage_charge_id: null, extra_hours: null, horas_modo: null };
        if (category === 'excedente') {
            // «Horas adicionales» puede ser cobrar lo que ya usó o vender por adelantado: no se elige
            // por el usuario. La línea nace sin modo y HorasAdicionalesLine lo pide (sin banco de horas
            // pasa sola a «Ya las usó»).
            patch.period = null;
            patch.enrollment_id = null;
            if (l.category === 'mensualidad') patch.amount = null;
        } else if (category === 'mensualidad') {
            const p = suggestions?.next_period ?? today;
            patch.period = p;
            patch.concept = `Mensualidad ${formatPeriodLabel(p.year, p.month)}`;
            patch.enrollment_id = primaryEnrollment?.enrollment_id ?? null;
            patch.amount = mode === 'single' ? (suggestedMonthly ?? primaryEnrollment?.monthly_amount ?? l.amount) : null;
        } else {
            patch.period = null;
            patch.enrollment_id = null;
            if (l.category === 'mensualidad') patch.amount = null;
        }
        update(idx, patch);
    };

    const addLine = () => {
        onChange([...lines, newLineDraft({ category: 'torneo', due_date: defaultDue, amount: null, pay: paymentOn })]);
    };

    // Atajo «+ Horas adicionales»: abre la línea de horas (sin modo: el usuario elige «Ya las usó» o
    // «Por adelantado»; sin banco de horas pasa sola a «Ya las usó») en vez de la fila de Torneo vacía.
    // Solo el dueño, un atleta, y una línea de horas por operación.
    const puedeVenderHoras = canOverage && mode === 'single'
        && !lines.some((l) => l.category === 'excedente');
    const addHoras = () => {
        onChange([...lines, newLineDraft({ category: 'excedente', due_date: defaultDue, pay: paymentOn })]);
    };

    return (
        <div className="space-y-1.5" data-testid="cyp-new-lines">
            {lines.map((l, idx) => {
                const calc = calcByRef.get(`new:${idx}`);
                const single = calc && 'amountAfter' in calc ? (calc as LineCalc) : null;
                const multi = calc && 'perAthlete' in calc ? (calc as MultiLineCalc) : null;
                const showDiscount = openDiscount[l.key] || !!l.discount || !!l.exonerate;
                const isMonthly = l.category === 'mensualidad';
                const pastMonth = isMonthly && l.period && monthsFromToday(l.period, today) < 0;
                const errors = single?.errors ?? multi?.errors ?? [];
                const ofreceCatalogo = l.category === 'articulos' && articulos.length > 0;
                const elegidoBase = ofreceCatalogo ? articuloElegido(l.concept, articulos) : null;
                // Con homónimos manda el que se tocó en la lista (si todavía coincide con el detalle).
                const pickedItem = elegidoBase ? articulos.find((a) => a.id === picked[l.key] && a.name === elegidoBase.item.name) : undefined;
                const elegido = elegidoBase ? { ...elegidoBase, item: pickedItem ?? elegidoBase.item } : null;
                const tallasDelElegido = elegido ? tallasDe(elegido.item) : [];
                return (
                    <div key={l.key} className="rounded-xl border p-2.5 space-y-1.5 bg-background" data-testid={`cyp-line-${idx}`}>
                        <div className="grid gap-1.5 grid-cols-2 md:flex md:flex-wrap md:items-center [&>*]:min-w-0">
                            <Select value={l.category} onValueChange={(v) => changeCategory(idx, v as PaymentChargeCategory)}>
                                <SelectTrigger className={compact ? 'h-9 min-w-0 text-sm order-1 md:order-none md:w-44 md:shrink-0' : 'h-9 text-sm md:w-44 md:shrink-0'} aria-label="Tipo de cobro"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    {categories.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                                </SelectContent>
                            </Select>
                            {isMonthly ? (
                                <Select
                                    value={l.period ? periodKey(l.period) : undefined}
                                    onValueChange={(v) => {
                                        const p = parsePeriodKey(v);
                                        if (p) update(idx, { period: p, concept: `Mensualidad ${formatPeriodLabel(p.year, p.month)}` });
                                    }}
                                >
                                    <SelectTrigger className={compact ? 'h-9 min-w-0 text-sm order-3 col-span-2 md:order-none md:col-span-1 md:flex-1 md:basis-44' : 'h-9 text-sm md:flex-1 md:basis-44'} aria-label="Mes de la mensualidad"><SelectValue placeholder="Mes" /></SelectTrigger>
                                    <SelectContent className="max-h-72">
                                        {months.map((p) => <SelectItem key={periodKey(p)} value={periodKey(p)}>{formatPeriodLabel(p.year, p.month)}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            ) : (
                                <Input
                                    aria-label="Detalle del cobro"
                                    className={compact ? 'h-9 min-w-0 text-sm order-3 col-span-2 md:order-none md:col-span-1 md:flex-1 md:basis-44' : 'h-9 text-sm md:flex-1 md:basis-44'}
                                    value={compact && l.concept === CHARGE_CATEGORY_LABEL[l.category] ? '' : l.concept}
                                    placeholder={compact ? 'Detalle opcional (ej. Copa Pony 2026)' : 'Ej. Copa Pony 2026 — Sub-12'}
                                    maxLength={120}
                                    readOnly={l.category === 'excedente' && l.extra_hours != null}
                                    onChange={(e) => update(idx, { concept: e.target.value === '' && compact ? CHARGE_CATEGORY_LABEL[l.category] : e.target.value })}
                                />
                            )}
                            {mode === 'multi' && isMonthly && l.amount == null ? (
                                <div className="h-9 flex items-center text-xs text-muted-foreground px-2 rounded-md border border-dashed truncate md:w-28 md:shrink-0" title="Cada atleta paga el valor de su plan">El de su plan</div>
                            ) : (
                                <Input
                                    aria-label="Valor"
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    className={compact ? 'h-9 min-w-0 text-sm tabular-nums order-4 md:order-none md:w-28 md:shrink-0' : 'h-9 text-sm tabular-nums md:w-28 md:shrink-0'}
                                    placeholder="Valor"
                                    value={l.amount ?? ''}
                                    onChange={(e) => update(idx, { amount: e.target.value === '' ? null : Number(e.target.value) })}
                                />
                            )}
                            <Input
                                aria-label="Vence"
                                type="date"
                                className={compact ? 'h-9 w-full min-w-0 max-w-full appearance-none text-sm py-0 leading-none [&::-webkit-date-and-time-value]:min-h-0 [&::-webkit-date-and-time-value]:text-left order-5 md:order-none md:w-[8.5rem] md:shrink-0' : 'h-9 text-sm md:w-[8.5rem] md:shrink-0'}
                                min={isMonthly ? undefined : minDue}
                                value={l.due_date}
                                onChange={(e) => update(idx, { due_date: e.target.value })}
                            />
                            <Button
                                type="button" variant="ghost" size="icon" className={compact ? 'h-9 w-9 justify-self-end order-2 md:order-none md:ml-auto md:shrink-0' : 'h-9 w-9 justify-self-end md:ml-auto md:shrink-0'}
                                aria-label="Quitar línea" onClick={() => onChange(lines.filter((_, i) => i !== idx))}
                            >
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </div>

                        {ofreceCatalogo && (
                            <div className="space-y-1.5" data-testid={`cyp-articulos-${idx}`}>
                                {elegido && (
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-muted/40 px-2.5 py-1.5" data-testid={`cyp-articulos-resumen-${idx}`}>
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate text-sm font-medium">{elegido.item.name}</p>
                                            <p className="text-[11px] text-muted-foreground tabular-nums">
                                                {l.amount != null && l.amount > 0
                                                    ? formatPesos(l.amount)
                                                    : <span className="font-medium text-amber-700 dark:text-amber-400">Sin precio: escribe el valor</span>}
                                                {elegido.talla ? ` · Talla ${elegido.talla}` : ''}
                                                {` · Cantidad ${elegido.cantidad}`}
                                            </p>
                                        </div>
                                        <Button
                                            type="button" variant="outline" size="sm" className="h-7 px-2 text-xs"
                                            data-testid={`cyp-articulos-cambiar-${idx}`}
                                            onClick={() => setListaAbierta((o) => ({ ...o, [l.key]: !o[l.key] }))}
                                        >
                                            {listaAbierta[l.key] ? 'Cerrar lista' : 'Cambiar'}
                                        </Button>
                                    </div>
                                )}
                                {(!elegido || listaAbierta[l.key]) && (
                                    <ListaCatalogo
                                        articulos={articulos}
                                        elegidoId={elegido?.item.id ?? null}
                                        onElegir={(a) => {
                                            setPicked((p) => ({ ...p, [l.key]: a.id }));
                                            setListaAbierta((o) => ({ ...o, [l.key]: false }));
                                            update(idx, { concept: conceptoDeArticulo(a, tallasDe(a)[0] ?? null), amount: valorAlElegir(a) });
                                        }}
                                    />
                                )}
                                {elegido && tallasDelElegido.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-[11px] text-muted-foreground">Talla:</span>
                                        {tallasDelElegido.map((t) => (
                                            <Button
                                                key={t} type="button" size="sm" className="h-7 px-2 text-xs"
                                                variant={elegido.talla === t ? 'secondary' : 'ghost'}
                                                aria-pressed={elegido.talla === t}
                                                onClick={() => update(idx, { concept: conceptoDeArticulo(elegido.item, t, elegido.cantidad) })}
                                            >
                                                {t}
                                            </Button>
                                        ))}
                                    </div>
                                )}
                                {elegido && (() => {
                                    const cambiarCantidad = (nueva: number) => {
                                        const valor = valorPorCantidad(l.amount, elegido.cantidad, nueva, elegido.item.price);
                                        update(idx, {
                                            concept: conceptoDeArticulo(elegido.item, elegido.talla, nueva),
                                            // Sin precio no se inventa un $0: el valor sigue vacío hasta que lo escriban.
                                            amount: valor > 0 ? valor : null,
                                        });
                                    };
                                    return (
                                        <div className="flex flex-wrap items-center gap-1.5" data-testid={`cyp-articulos-cantidad-${idx}`}>
                                            <span className="text-[11px] text-muted-foreground">Cantidad:</span>
                                            <Button
                                                type="button" variant="outline" size="icon" className="h-7 w-7"
                                                aria-label="Quitar una unidad" disabled={elegido.cantidad <= 1}
                                                onClick={() => cambiarCantidad(elegido.cantidad - 1)}
                                            >
                                                <Minus className="h-3.5 w-3.5" />
                                            </Button>
                                            <span className="min-w-[1.5rem] text-center text-sm font-medium tabular-nums" aria-label="Cantidad">{elegido.cantidad}</span>
                                            <Button
                                                type="button" variant="outline" size="icon" className="h-7 w-7"
                                                aria-label="Agregar una unidad" disabled={elegido.cantidad >= CANTIDAD_MAXIMA}
                                                onClick={() => cambiarCantidad(elegido.cantidad + 1)}
                                            >
                                                <Plus className="h-3.5 w-3.5" />
                                            </Button>
                                            {elegido.cantidad > 1 && l.amount != null && l.amount > 0 && (
                                                <span className="text-[11px] text-muted-foreground tabular-nums">
                                                    {formatPesos(Math.round(l.amount / elegido.cantidad))} c/u
                                                </span>
                                            )}
                                            {/* Otro artículo distinto = otra línea (cada uno queda como su propio cobro). */}
                                            <Button
                                                type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs ml-auto"
                                                data-testid={`cyp-articulos-otro-${idx}`}
                                                onClick={() => onChange([...lines, newLineDraft({
                                                    category: 'articulos', concept: CHARGE_CATEGORY_LABEL.articulos,
                                                    due_date: l.due_date || defaultDue, amount: null, pay: paymentOn,
                                                })])}
                                            >
                                                <Plus className="h-3.5 w-3.5 mr-1" /> Otro artículo
                                            </Button>
                                        </div>
                                    );
                                })()}
                            </div>
                        )}
                        {isMonthly && mode === 'single' && (suggestions?.enrollments?.length ?? 0) > 1 && (
                            <Select value={l.enrollment_id ?? undefined} onValueChange={(v) => {
                                const e = suggestions!.enrollments.find((x) => x.enrollment_id === v);
                                update(idx, { enrollment_id: v, amount: e?.monthly_amount ?? l.amount });
                            }}>
                                <SelectTrigger className="h-9 text-sm" aria-label="Plan de la mensualidad"><SelectValue placeholder="¿De cuál plan?" /></SelectTrigger>
                                <SelectContent>
                                    {suggestions!.enrollments.map((e) => (
                                        <SelectItem key={e.enrollment_id} value={e.enrollment_id}>
                                            {[e.plan_name, e.team_name].filter(Boolean).join(' · ') || 'Inscripción'}{e.monthly_amount ? ` — ${formatPesos(e.monthly_amount)}` : ''}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}
                        {isMonthly && mode === 'single' && suggestedMonthly != null && (
                            <p className="text-[11px] text-muted-foreground">
                                Sugerido {formatPesos(suggestedMonthly)} ({suggestions?.suggested_monthly?.source === 'team' ? 'equipo' : 'plan'})
                                {suggestions?.suggested_monthly?.sibling_discount_pct
                                    ? ` · incluye hermanos −${suggestions.suggested_monthly.sibling_discount_pct} %`
                                    : ''}
                                {l.amount !== suggestedMonthly && (
                                    <Button type="button" variant="link" size="sm" className="h-auto p-0 ml-1 text-[11px]" onClick={() => update(idx, { amount: suggestedMonthly })}>Usar</Button>
                                )}
                            </p>
                        )}
                        {isMonthly && mode === 'multi' && (
                            <div className="flex items-center gap-2">
                                <Checkbox
                                    id={`fixed-${l.key}`}
                                    checked={l.amount != null}
                                    onCheckedChange={(v) => update(idx, { amount: v === true ? 0 : null })}
                                />
                                <Label htmlFor={`fixed-${l.key}`} className="text-xs font-normal">Mismo valor para todos (si no, cada uno con el de su plan)</Label>
                            </div>
                        )}
                        {skippedByLine?.has(idx) ? (
                            <p className="text-xs font-medium text-destructive" role="alert" data-testid={`cyp-line-skipped-${idx}`}>
                                No se creará: {skippedByLine.get(idx)}. Elige otro mes o quita esta línea.
                            </p>
                        ) : pastMonth && <p className="text-[11px] text-amber-700 dark:text-amber-400">Ese mes ya pasó: se crea solo si no existe. Pon el vencimiento real (puede ser una fecha pasada) y, si la escuela tiene recargo por mora, lo verás abajo para decidir si lo cobras.</p>}
                        {l.category === 'excedente' && mode === 'single' && (
                            <HorasAdicionalesLine line={l} suggestions={suggestions} onPatch={(patch) => update(idx, patch)} />
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline" className="text-[10px]">{isMonthly ? 'Mensualidad · da vigencia' : 'Pago único · no genera mora'}</Badge>
                            {single && single.status !== 'not_created' && (
                                <span className="text-xs text-muted-foreground tabular-nums">
                                    Neto <b className="text-foreground">{formatPesos(single.amountAfter)}</b>
                                </span>
                            )}
                            {multi && multi.perAthlete != null && (
                                <span className="text-xs text-muted-foreground tabular-nums">Neto <b className="text-foreground">{formatPesos(multi.perAthlete)}</b> por atleta</span>
                            )}
                            {single?.status === 'not_created' && <span className="text-xs text-violet-700 dark:text-violet-300">No se crea</span>}
                            {mode === 'single' && paymentOn && !l.exonerate && (
                                <div className="flex items-center gap-1.5 ml-auto">
                                    <Checkbox id={`pay-${l.key}`} checked={l.pay} onCheckedChange={(v) => update(idx, { pay: v === true })} />
                                    <Label htmlFor={`pay-${l.key}`} className="text-xs">Pagar</Label>
                                </div>
                            )}
                        </div>
                        {isMonthly && moraPorLinea?.has(idx) && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-300/60 bg-amber-50 px-2.5 py-1.5 dark:border-amber-500/30 dark:bg-amber-950/20" data-testid={`cyp-mora-${idx}`}>
                                <Checkbox
                                    id={`mora-${l.key}`}
                                    checked={l.cobrar_mora !== false}
                                    onCheckedChange={(v) => update(idx, { cobrar_mora: v === true })}
                                />
                                <Label htmlFor={`mora-${l.key}`} className="text-xs font-normal">
                                    Cobrar recargo por mora <b className="tabular-nums">{formatPesos(moraPorLinea.get(idx)!.potencial)}</b>
                                </Label>
                                <span className="text-[11px] text-muted-foreground">
                                    {l.cobrar_mora !== false ? 'Se suma al cobro.' : 'No se cobra: el cobro nace sin recargo.'}
                                </span>
                            </div>
                        )}
                        <DiscountTags tags={single?.tags ?? multi?.tags ?? []} ratio={single?.discountRatio} over50={single?.over50 ?? multi?.over50} />

                        <div className="flex flex-wrap gap-1.5">
                            {canDiscount && !showDiscount && (
                                <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => setOpenDiscount((o) => ({ ...o, [l.key]: true }))}>
                                    Descuento
                                </Button>
                            )}
                            {(openNote[l.key] || !!l.notes) ? (
                                <Input
                                    aria-label="Nota interna"
                                    className="h-8 text-xs flex-1 min-w-[10rem]"
                                    placeholder="Nota interna (la familia no la ve)"
                                    maxLength={500}
                                    value={l.notes}
                                    onChange={(e) => update(idx, { notes: e.target.value })}
                                />
                            ) : (
                                <Button type="button" variant="ghost" size="sm" className="h-8 text-xs text-muted-foreground" onClick={() => setOpenNote((o) => ({ ...o, [l.key]: true }))}>
                                    + Nota interna
                                </Button>
                            )}
                        </div>
                        {canDiscount && showDiscount && (
                            <DiscountControl
                                idPrefix={`line-${l.key}`}
                                value={l.discount}
                                onChange={(next) => {
                                    update(idx, { discount: next });
                                    if (!next) setOpenDiscount((o) => ({ ...o, [l.key]: false }));
                                }}
                                effect={single?.lineDiscount ?? multi?.lineDiscount}
                                resulting={single ? single.amountAfter : multi?.perAthlete ?? undefined}
                                exonerate={l.exonerate}
                                onExonerateChange={mode === 'single' ? (next) => {
                                    update(idx, { exonerate: next, discount: null });
                                    if (!next) setOpenDiscount((o) => ({ ...o, [l.key]: false }));
                                } : undefined}
                                exonerateHint={isMonthly ? 'beca del mes: queda pagada en $0 y cuenta para la vigencia' : 'esta línea no se crea'}
                            />
                        )}
                        {errors.map((e, i) => <p key={i} className="text-xs text-destructive" role="alert">{e}</p>)}
                    </div>
                );
            })}
            <div className="flex flex-wrap items-center gap-1">
                <Button type="button" variant="ghost" size="sm" onClick={addLine} data-testid="cyp-add-line">
                    <Plus className="h-4 w-4 mr-1" /> Agregar cobro
                </Button>
                {puedeVenderHoras && (
                    <Button type="button" variant="ghost" size="sm" onClick={addHoras} data-testid="cyp-add-horas">
                        <Plus className="h-4 w-4 mr-1" /> Horas adicionales
                    </Button>
                )}
            </div>
        </div>
    );
}

/** Lista del catálogo: buscador (solo con muchos artículos), grupos «Con precio» / «Sin precio» y homónimos distinguibles. */
function ListaCatalogo({ articulos, elegidoId, onElegir }: {
    articulos: readonly ArticuloDeCatalogo[];
    elegidoId: string | null;
    onElegir: (a: ArticuloDeCatalogo) => void;
}) {
    const [consulta, setConsulta] = useState('');
    const conBuscador = ofreceBuscador(articulos.length);
    const grupos = useMemo(() => agruparCatalogo(articulos, conBuscador ? consulta : ''), [articulos, consulta, conBuscador]);
    const repetidos = useMemo(() => nombresRepetidos(articulos), [articulos]);
    return (
        <div className="space-y-1.5" data-testid="cyp-articulos-lista">
            <p className="text-[11px] text-muted-foreground">Del catálogo (puedes cambiar el detalle y el valor):</p>
            {conBuscador && (
                <div className="relative">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        aria-label="Buscar artículo" placeholder="Buscar artículo…" className="h-8 pl-7 text-xs"
                        value={consulta} onChange={(e) => setConsulta(e.target.value)}
                    />
                </div>
            )}
            {grupos.length === 0 && <p className="text-xs text-muted-foreground">Ningún artículo coincide con «{consulta}».</p>}
            <div className={conBuscador ? 'max-h-56 space-y-1.5 overflow-y-auto pr-1' : 'space-y-1.5'}>
                {grupos.map((g) => (
                    <div key={g.clave} className="space-y-1" data-testid={`cyp-articulos-grupo-${g.clave}`}>
                        <p className={`text-[10px] font-semibold uppercase tracking-wide ${g.clave === 'sin-precio' ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
                            {g.titulo}{g.clave === 'sin-precio' ? ' · tendrás que escribir el valor' : ''}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                            {g.items.map((a) => {
                                const extra = detalleDeRepetido(a, repetidos);
                                const activo = elegidoId === a.id;
                                return (
                                    <Button
                                        key={a.id} type="button" size="sm" className="h-8 text-xs"
                                        variant={activo ? 'default' : 'outline'}
                                        aria-pressed={activo}
                                        onClick={() => onElegir(a)}
                                    >
                                        {a.name} · {tienePrecio(a) ? formatPesos(a.price) : 'Sin precio'}{extra ? ` · ${extra}` : ''}
                                    </Button>
                                );
                            })}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
