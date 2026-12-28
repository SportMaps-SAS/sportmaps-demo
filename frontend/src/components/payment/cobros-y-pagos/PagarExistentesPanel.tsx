import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Banknote, Building2, CheckCircle2, Loader2, Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FileUpload } from '@/components/common/FileUpload';
import type { ReceiptValidationResult } from '@/hooks/useReceiptValidator';
import { buildReceiptOcrFields, isDuplicateReceiptError } from '@/lib/receiptOcrFields';
import { cn } from '@/lib/utils';
import { formatPesos } from '@/lib/cobrosYPagos';
import { avisoReparto, excedenteDeGrupo, repartirExcedente } from '@/lib/payments/pagoFamilia';
import { todayColombia } from '@/lib/dateUtils';
import { formatPeriodLabel } from '@/lib/paymentPeriod';
import type { PreviewSkipped } from '@/lib/api/chargeBatches';
import {
    armarLineas, clasificarCobros, familiaUnica, sumaNeto, validarPago,
    type ChargeAbierto, type InfoFamilia,
} from '@/lib/pagoExistentes';
import {
    DescuentoError, aplicarDescuentos, cargarCobrosAbiertos, cargarInfoFamilia, cotizarHermanos, registrarPagoFamilia,
} from '@/lib/api/pagoExistentes';

export interface PagarExistentesPanelProps {
    schoolId: string;
    /** Omitidas por «ya tiene la mensualidad de ese mes» (todas del mismo periodo). */
    skipped: PreviewSkipped[];
    period: { year: number; month: number } | null;
    /** Cuando el pago quedó registrado: refresca la cartera (onSuccess del modal). */
    onDone: () => void;
}

const athleteId = (s: PreviewSkipped) => (typeof s.athlete === 'string' ? s.athlete : s.athlete.id);
const athleteName = (s: PreviewSkipped) => (typeof s.athlete === 'string' ? '' : s.athlete.name ?? '');
// Un omitido sin tipo (string) se trata como menor, igual que athleteRefOf.
const isChild = (s: PreviewSkipped) => typeof s.athlete === 'string' || !s.athlete.type || s.athlete.type === 'child';

const mesDe = (p: { year: number; month: number } | null) => (p ? formatPeriodLabel(p.year, p.month).split(' ')[0].toLowerCase() : 'ese mes');

/**
 * «Pagar noviembre de estas N»: en «Varios atletas», lo que se omite porque ya
 * tiene la mensualidad de ese mes NO es un callejón sin salida — se puede PAGAR
 * ese cobro que ya existe (meses pasados incluidos), con UN comprobante para
 * todas las hermanas. Orden al confirmar: 0) se valida TODO lo que la RPC va a
 * rechazar (estado, abonos, máximo 12, misma familia), 1) descuento de hermanos
 * como ajuste, 2) se recargan los cobros y se compara la suma, 3) pago familiar.
 * Si el 1 falla (o lanza) no se registra ningún pago.
 */
export function PagarExistentesPanel({ schoolId, skipped, period, onDone }: PagarExistentesPanelProps) {
    const [open, setOpen] = useState(false);
    const unicos = useMemo(() => {
        const vistos = new Set<string>();
        return skipped.filter((s) => (vistos.has(athleteId(s)) ? false : (vistos.add(athleteId(s)), true)));
    }, [skipped]);
    const menores = unicos.filter(isChild);
    const noMenores = unicos.filter((s) => !isChild(s));
    const childIds = useMemo(() => menores.map(athleteId), [menores]);

    return (
        <div className="space-y-1.5" data-testid="cyp-pagar-existentes">
            <Button
                type="button" size="sm" className="h-9 text-sm font-semibold w-full"
                onClick={() => setOpen(true)} data-testid="cyp-pagar-existentes-abrir"
            >
                <Banknote className="h-3.5 w-3.5 mr-1.5" /> Pagar {mesDe(period)} de {unicos.length === 1 ? 'esta' : 'estas'} {unicos.length}
            </Button>
            {open && (
                <PagarDialog
                    open={open} onOpenChange={setOpen} schoolId={schoolId} period={period}
                    childIds={childIds} noMenores={noMenores.map((s) => athleteName(s) || athleteId(s))}
                    nombres={Object.fromEntries(menores.map((s) => [athleteId(s), athleteName(s)]))}
                    onDone={onDone}
                />
            )}
        </div>
    );
}

interface DialogProps {
    open: boolean;
    onOpenChange: (o: boolean) => void;
    schoolId: string;
    period: { year: number; month: number } | null;
    childIds: string[];
    noMenores: string[];
    nombres: Record<string, string>;
    onDone: () => void;
}

const redondo = (n: number) => Math.round(Number(n) || 0);

function PagarDialog({ open, onOpenChange, schoolId, period, childIds, noMenores, nombres, onDone }: DialogProps) {
    const hoy = todayColombia();
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [charges, setCharges] = useState<ChargeAbierto[]>([]);
    const [familiaInfo, setFamiliaInfo] = useState<InfoFamilia | null>(null);
    const [pct, setPct] = useState<Record<string, string>>({});
    const [elegidas, setElegidas] = useState<Record<string, boolean>>({});
    const [condonar, setCondonar] = useState<Record<string, boolean>>({});
    const [confirmaSinPrevio, setConfirmaSinPrevio] = useState<Record<string, boolean>>({});
    const [metodo, setMetodo] = useState<'cash' | 'transfer'>('cash');
    const [fecha, setFecha] = useState(hoy);
    const [referencia, setReferencia] = useState('');
    const [recibidoPor, setRecibidoPor] = useState('');
    const [recibidoTxt, setRecibidoTxt] = useState('');
    // Soporte de la transferencia (comprobante que la familia envió por WhatsApp): opcional, solo con transferencia.
    const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
    const [ocrResult, setOcrResult] = useState<ReceiptValidationResult | null>(null);
    const [uploadKey, setUploadKey] = useState(0); // remonta el FileUpload al quitar el soporte
    const recibidoTocado = useRef(false);
    const enVuelo = useRef(false); // doble clic: el estado `submitting` llega tarde, el ref no
    const exitoRef = useRef(false);      // hubo un pago registrado
    const notificado = useRef(false);    // onDone ya se llamó
    const onDoneRef = useRef(onDone);
    onDoneRef.current = onDone;
    const avisarExito = () => {
        if (!exitoRef.current || notificado.current) return;
        notificado.current = true;
        onDoneRef.current();
    };
    // Si el padre desmonta el diálogo con el éxito a la vista, igual se refresca la cartera (una sola vez).
    useEffect(() => () => avisarExito(), []); // eslint-disable-line react-hooks/exhaustive-deps
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [aviso, setAviso] = useState<string | null>(null);
    const [descuentoAplicado, setDescuentoAplicado] = useState(false);
    const [hecho, setHecho] = useState<{ total: number; n: number; constanciaFallo: boolean; transferencia: boolean; soporte: boolean } | null>(null);

    const { pagables, excluidos } = useMemo(() => clasificarCobros(charges), [charges]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            setLoading(true); setLoadError(null);
            try {
                if (childIds.length === 0) { setCharges([]); return; }
                const cobros = await cargarCobrosAbiertos(schoolId, childIds, period);
                if (cancelled) return;
                setCharges(cobros);
                setElegidas(Object.fromEntries(clasificarCobros(cobros).pagables.map((c) => [c.child_id, true])));
                let cot: Record<string, number> = {};
                try { cot = await cotizarHermanos(schoolId, cobros.map((c) => c.child_id)); } catch { /* sin cotización: descuento en 0, editable */ }
                if (cancelled) return;
                setPct(Object.fromEntries(Object.entries(cot).map(([k, v]) => [k, String(v ?? 0)])));
                try { const fam = await cargarInfoFamilia(schoolId, cobros.map((c) => c.child_id)); if (!cancelled) setFamiliaInfo(fam); } catch { if (!cancelled) setFamiliaInfo(null); }
            } catch (e) {
                if (!cancelled) setLoadError(e instanceof Error ? e.message : 'No se pudieron cargar los cobros.');
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [schoolId, childIds.join('|'), period?.year, period?.month]);

    // % que de verdad se aplica: 0 mientras no se pueda verificar que el cobro no tiene ya descuento de hermanos.
    const pctNum = useMemo(() => {
        const out: Record<string, number> = {};
        for (const [k, v] of Object.entries(pct)) out[k] = Math.min(100, Math.max(0, Number(v) || 0));
        for (const c of pagables) {
            if (c.descuento_no_verificado && !confirmaSinPrevio[c.id]) out[c.child_id] = 0;
        }
        return out;
    }, [pct, pagables, confirmaSinPrevio]);
    const lineasTodas = useMemo(() => armarLineas(pagables, pctNum, { condonar }), [pagables, pctNum, condonar]);
    const lineas = useMemo(() => lineasTodas.filter((l) => elegidas[l.charge.child_id]), [lineasTodas, elegidas]);
    const suma = sumaNeto(lineas);
    const familia = useMemo(() => familiaUnica(lineas.map((l) => l.charge.child_id), familiaInfo), [lineas, familiaInfo]);

    // El monto recibido sigue a la suma mientras no lo toquen.
    useEffect(() => {
        if (!recibidoTocado.current) setRecibidoTxt(String(redondo(suma)));
    }, [suma]);
    const recibido = Number(recibidoTxt) || 0;

    const conSoporte = metodo === 'transfer' && !!receiptUrl;
    const clearReceipt = () => { setReceiptUrl(null); setOcrResult(null); setUploadKey((k) => k + 1); };
    // Razones del veredicto que ameritan avisar a la admin (duplicado, destino que no coincide, fecha...). NO bloquean.
    const verdictWarnings: string[] = (() => {
        if (!ocrResult?.verdict || ocrResult.verdict === 'verde') return [];
        const reasons = Array.isArray(ocrResult.verdictReasons) ? ocrResult.verdictReasons : [];
        return reasons
            .map((r) => (r as { message?: string })?.message)
            .filter((m): m is string => typeof m === 'string' && m.length > 0);
    })();

    const problema = lineasTodas.length === 0
        ? null
        : lineas.length === 0
            ? 'Marca al menos una atleta para registrar su pago.'
            : validarPago({ lineas, recibido, metodo, recibidoPor, fecha, familia, conComprobante: conSoporte });
    // Aviso previo del reparto: «Sobran $5.500: quedan $2.750 a favor de cada una» (misma regla que la RPC familiar).
    const avisoDeReparto = (() => {
        if (lineas.length === 0 || problema) return null;
        const ids = lineas.map((l) => l.charge.child_id);
        const exc = excedenteDeGrupo(recibido, redondo(suma));
        const nombresDeLineas = Object.fromEntries(lineas.map((l) => [l.charge.child_id, l.charge.athlete_name || 'una deportista']));
        return avisoReparto(repartirExcedente(exc, ids, ids[0]), nombresDeLineas, exc);
    })();
    const sinCobro = childIds.filter((id) => !charges.some((c) => c.child_id === id));
    const nombreDe = (id: string) => charges.find((c) => c.child_id === id)?.athlete_name || nombres[id] || 'una atleta';

    const recargar = async (): Promise<ChargeAbierto[]> => {
        const frescos = await cargarCobrosAbiertos(schoolId, childIds, period);
        setCharges(frescos);
        return frescos;
    };

    const confirmar = async () => {
        if (enVuelo.current || submitting || problema || lineas.length === 0) return;
        enVuelo.current = true;
        setSubmitting(true); setError(null); setAviso(null);
        try {
            const sumaMostrada = redondo(suma);
            const idsElegidos = new Set(lineas.map((l) => l.charge.id));
            const hijasElegidas = new Set(lineas.map((l) => l.charge.child_id));

            // Paso 1: descuento (y recargo condonado) como ajuste formal. Si falla, NO se paga nada.
            const aplicables = lineas.filter((l) => (l.pct > 0 && !l.yaConDescuento) || l.condonaRecargo);
            let descuentoOk = descuentoAplicado;
            if (aplicables.length > 0 && !descuentoAplicado) {
                try {
                    await aplicarDescuentos(aplicables);
                    descuentoOk = true;
                    setDescuentoAplicado(true);
                } catch (e) {
                    const msg = e instanceof Error && e.message ? e.message : 'No se pudo aplicar el descuento.';
                    const quien = e instanceof DescuentoError ? nombreDe(e.childId) : '';
                    const yaAplicados = e instanceof DescuentoError ? e.aplicados.map((r) => nombreDe(r.childId)) : [];
                    setError(
                        `No se aplicó el descuento${quien ? ` de ${quien}` : ''}, así que NO se registró ningún pago. ${msg}`
                        + (yaAplicados.length > 0 ? ` El descuento de ${yaAplicados.join(', ')} sí quedó aplicado.` : ''),
                    );
                    if (yaAplicados.length > 0) { try { await recargar(); } catch { /* se ve al reabrir */ } }
                    return;
                }
            }

            // Paso 2: recargar y comparar. El saldo real puede haber cambiado (saldo a favor consumido, otro pago).
            const frescos = await recargar();
            const listos = clasificarCobros(frescos).pagables.filter((c) => hijasElegidas.has(c.child_id));
            const mismos = listos.length === idsElegidos.size && listos.every((c) => idsElegidos.has(c.id));
            if (!mismos) {
                setPct({}); setCondonar({});
                setError('Los cobros cambiaron mientras confirmabas (se pagaron, se anularon o tienen un abono). Revisa la lista y vuelve a confirmar.');
                return;
            }
            const lineasFrescas = armarLineas(listos, {});
            const sumaFinal = redondo(sumaNeto(lineasFrescas));
            if (sumaFinal !== sumaMostrada) {
                setPct({}); setCondonar({});
                if (!recibidoTocado.current) setRecibidoTxt(String(sumaFinal));
                setAviso(`La suma final cambió a ${formatPesos(sumaFinal)} (antes ${formatPesos(sumaMostrada)}). Revísala y vuelve a confirmar.`);
                return;
            }

            // Paso 3: el pago. Se envía la suma recargada (o lo recibido si el operador lo subió).
            const recibidoEnvio = recibidoTocado.current && recibido >= sumaFinal ? recibido : sumaFinal;
            let resultado: Awaited<ReturnType<typeof registrarPagoFamilia>> | undefined;
            try {
                resultado = await registrarPagoFamilia({
                    schoolId,
                    paymentIds: listos.map((c) => c.id),
                    method: metodo,
                    paymentDate: fecha,
                    referenceBase: referencia.trim(),
                    recibido: recibidoEnvio,
                    anclaChild: listos[0].child_id,
                    recibidoPor: recibidoPor.trim(),
                    ...(conSoporte ? { receiptUrl, receiptFields: buildReceiptOcrFields(ocrResult) } : {}),
                });
            } catch (e) {
                const err = e as { code?: string; message?: string } | null;
                const detalle = isDuplicateReceiptError(err)
                    ? 'Este soporte ya está vinculado a otro pago de la escuela. Revísalo en Validación de Cobros antes de volver a registrarlo.'
                    : (typeof err?.message === 'string' ? err.message : '');
                setError(`${descuentoOk ? 'El descuento YA quedó aplicado, pero el pago no se registró. Vuelve a confirmar para reintentar solo el pago. ' : ''}${detalle}`.trim());
                return;
            }
            exitoRef.current = true;
            setHecho({ total: resultado?.total ?? recibidoEnvio, n: listos.length, constanciaFallo: !!resultado?.constanciaFallo, transferencia: metodo === 'transfer', soporte: conSoporte });
            // OJO: aquí NO se llama onDone(). onDone refresca la cartera y el modal padre se cierra/desmonta, y la
            // confirmación «Pago registrado» no llegaría a verse. Se avisa UNA vez al cerrar esta pantalla (cerrar()).
        } catch (e) {
            setError(e instanceof Error && e.message ? e.message : 'No se pudo completar el pago. Revisa los cobros y vuelve a intentar.');
        } finally {
            enVuelo.current = false;
            setSubmitting(false);
        }
    };

    const mes = mesDe(period);
    // Un pago registrado se avisa al padre (refrescar cartera) UNA sola vez, cuando la admin cierra la pantalla de éxito
    // (botón «Listo», la X, Esc) o si el diálogo se desmonta con el éxito a la vista.
    const cerrar = (o: boolean) => {
        if (submitting) return;
        if (!o) avisarExito();
        onOpenChange(o);
    };
    return (
        <Dialog open={open} onOpenChange={cerrar}>
            <DialogContent className="max-w-none sm:max-w-xl w-full max-h-[100dvh] sm:max-h-[90vh] overflow-y-auto" data-testid="cyp-pagar-existentes-dialog">
                <DialogHeader className="text-left">
                    <DialogTitle>Pagar {mes} · un solo comprobante</DialogTitle>
                    <DialogDescription>
                        Esto registra el pago de cobros que ya existen. No crea cobros nuevos.
                    </DialogDescription>
                </DialogHeader>

                {hecho ? (
                    <div className="space-y-3" data-testid="cyp-pagar-existentes-ok">
                        <p className="flex items-start gap-2 text-sm">
                            <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />
                            <span>Pago registrado{hecho.soporte ? ' con soporte' : ''}: {hecho.n} {hecho.n === 1 ? 'cobro' : 'cobros'} por <b>{formatPesos(hecho.total)}</b>.</span>
                        </p>
                        {hecho.transferencia && !hecho.soporte && (
                            <p className="text-xs text-muted-foreground" data-testid="cyp-pe-sin-comprobante">
                                Queda sin comprobante adjunto: si tienes la imagen de la transferencia, guárdala aparte.
                            </p>
                        )}
                        {hecho.constanciaFallo && (
                            <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 flex items-start gap-1.5" role="alert" data-testid="cyp-pe-constancia">
                                <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> El pago quedó registrado, pero no se pudo anotar quién lo recibió: anótalo a mano en las notas del pago.
                            </p>
                        )}
                        <Button className="w-full sm:w-auto" onClick={() => cerrar(false)} data-testid="cyp-pe-listo">Listo</Button>
                    </div>
                ) : loading ? (
                    <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Buscando los cobros…</p>
                ) : loadError ? (
                    <p className="text-sm text-destructive" role="alert" data-testid="cyp-pe-load-error">{loadError}</p>
                ) : (
                    <div className="space-y-3">
                        {lineasTodas.length === 0 ? (
                            <p className="text-sm text-muted-foreground" data-testid="cyp-pagar-existentes-vacio">
                                Ninguna de estas atletas tiene un cobro de {mes} que se pueda pagar desde aquí.
                            </p>
                        ) : (
                            <div className="space-y-2">
                                {lineasTodas.map((l) => {
                                    const id = l.charge.child_id;
                                    const sinVerificar = !!l.charge.descuento_no_verificado && !l.yaConDescuento;
                                    return (
                                        <div key={l.charge.id} className={cn('rounded-lg border p-2.5 space-y-1.5', !elegidas[id] && 'opacity-60')} data-testid={`cyp-pe-linea-${id}`}>
                                            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                                                <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                                                    <Checkbox
                                                        checked={!!elegidas[id]} disabled={descuentoAplicado}
                                                        onCheckedChange={(v) => setElegidas((p) => ({ ...p, [id]: v === true }))}
                                                        aria-label={`Pagar a ${l.charge.athlete_name || nombres[id] || 'la atleta'}`}
                                                        data-testid={`cyp-pe-elegir-${id}`}
                                                    />
                                                    {l.charge.athlete_name || nombres[id] || 'Atleta'}
                                                </label>
                                                <p className="text-xs text-muted-foreground">
                                                    {l.charge.concept}{l.charge.status === 'overdue' ? ' · vencida' : ''}
                                                </p>
                                            </div>
                                            <div className="flex flex-wrap items-end gap-3">
                                                <div className="text-xs text-muted-foreground">Valor (sin recargo)<p className="text-sm font-medium text-foreground tabular-nums" data-testid={`cyp-pe-saldo-${id}`}>{formatPesos(l.saldoBase)}</p></div>
                                                <div className="space-y-1">
                                                    <Label htmlFor={`pe-pct-${id}`} className="text-xs">Descuento hermanos %</Label>
                                                    <Input
                                                        id={`pe-pct-${id}`} type="number" inputMode="decimal" min={0} max={100}
                                                        className="h-9 w-24 text-sm tabular-nums" value={pct[id] ?? '0'}
                                                        disabled={descuentoAplicado || !!l.yaConDescuento || (sinVerificar && !confirmaSinPrevio[l.charge.id])}
                                                        onChange={(e) => setPct((p) => ({ ...p, [id]: e.target.value }))}
                                                        data-testid={`cyp-pe-pct-${id}`}
                                                    />
                                                </div>
                                                {l.yaConDescuento && (
                                                    <p className="text-xs text-muted-foreground basis-full sm:basis-auto" data-testid={`cyp-pe-ya-${id}`}>Ya tiene descuento de hermanos: no se aplica otro.</p>
                                                )}
                                                <div className="text-xs text-muted-foreground ml-auto text-right">Neto<p className="text-sm font-bold text-foreground tabular-nums" data-testid={`cyp-pe-neto-${id}`}>{formatPesos(l.neto)}</p></div>
                                            </div>
                                            {sinVerificar && (
                                                <label className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400 cursor-pointer" data-testid={`cyp-pe-sinverificar-${id}`}>
                                                    <Checkbox
                                                        checked={!!confirmaSinPrevio[l.charge.id]} disabled={descuentoAplicado}
                                                        onCheckedChange={(v) => setConfirmaSinPrevio((p) => ({ ...p, [l.charge.id]: v === true }))}
                                                        data-testid={`cyp-pe-confirma-${id}`}
                                                    />
                                                    <span>No se pudo verificar si ya tiene descuento de hermanos. Confirmo que no lo tiene para poder aplicarlo.</span>
                                                </label>
                                            )}
                                            {l.recargo > 0 && (
                                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs" data-testid={`cyp-pe-recargo-${id}`}>
                                                    <span className="text-muted-foreground">Incluye recargo por mora de <b className="text-foreground tabular-nums">{formatPesos(l.recargo)}</b> (no se descuenta)</span>
                                                    <label className="flex items-center gap-1.5 cursor-pointer">
                                                        <Checkbox
                                                            checked={!!condonar[l.charge.id]} disabled={descuentoAplicado}
                                                            onCheckedChange={(v) => setCondonar((p) => ({ ...p, [l.charge.id]: v === true }))}
                                                            data-testid={`cyp-pe-condonar-${id}`}
                                                        />
                                                        Condonar recargo
                                                    </label>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                                <p className="text-sm text-right">Suma a pagar: <b data-testid="cyp-pe-suma">{formatPesos(suma)}</b></p>
                            </div>
                        )}

                        {excluidos.length > 0 && (
                            <p className="text-xs text-amber-700 dark:text-amber-400" role="status" data-testid="cyp-pe-excluidos">
                                Se dejan por fuera: {excluidos.map((x) => `${x.charge.athlete_name || 'una atleta'} (${x.motivo})`).join('; ')}.
                            </p>
                        )}
                        {(sinCobro.length > 0 || noMenores.length > 0) && (
                            <p className="text-xs text-muted-foreground" data-testid="cyp-pe-no-pagables">
                                No se puede pagar desde aquí: {[...sinCobro.map((id) => nombres[id] || id), ...noMenores].join(', ')}
                                {' '}(sin cobro abierto de {mes}, o no es menor con acudiente).
                            </p>
                        )}

                        {lineasTodas.length > 0 && (
                            <div className="rounded-xl border p-2.5 space-y-2.5">
                                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Método de pago">
                                    {([['cash', 'Efectivo', Banknote], ['transfer', 'Transferencia', Building2]] as const).map(([m, label, Icon]) => (
                                        <button
                                            key={m} type="button" role="radio" aria-checked={metodo === m}
                                            onClick={() => { setMetodo(m); if (m === 'cash') clearReceipt(); }}
                                            className={cn(
                                                'flex items-center justify-center gap-2 rounded-lg border-2 h-9 text-sm font-semibold transition-colors',
                                                metodo === m ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:border-foreground/30',
                                            )}
                                        >
                                            <Icon className="h-4 w-4" /> {label}
                                        </button>
                                    ))}
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <div className="space-y-1">
                                        <Label htmlFor="pe-fecha" className="text-xs">Fecha del pago</Label>
                                        <Input id="pe-fecha" type="date" max={hoy} value={fecha} onChange={(e) => setFecha(e.target.value)} className="h-9 text-sm" />
                                    </div>
                                    <div className="space-y-1">
                                        <Label htmlFor="pe-ref" className="text-xs">Referencia (opcional)</Label>
                                        <Input id="pe-ref" value={referencia} onChange={(e) => setReferencia(e.target.value)} className="h-9 text-sm" maxLength={60} />
                                    </div>
                                    <div className="space-y-1">
                                        <Label htmlFor="pe-recibido" className="text-xs">Monto recibido</Label>
                                        <Input
                                            id="pe-recibido" type="number" inputMode="numeric" min={0} value={recibidoTxt}
                                            onChange={(e) => { recibidoTocado.current = true; setRecibidoTxt(e.target.value); }}
                                            className="h-9 text-sm tabular-nums" data-testid="cyp-pe-recibido"
                                        />
                                    </div>
                                    <div className="space-y-1">
                                        <Label htmlFor="pe-quien" className="text-xs">¿Quién lo recibió?{conSoporte ? ' (opcional con soporte)' : ''}</Label>
                                        <Input id="pe-quien" value={recibidoPor} onChange={(e) => setRecibidoPor(e.target.value)} placeholder="Nombre de quien lo recibió" className="h-9 text-sm" maxLength={80} data-testid="cyp-pe-quien" />
                                    </div>
                                </div>
                                {metodo === 'transfer' && (
                                    <div className="space-y-2" data-testid="cyp-pe-soporte">
                                        <Label className="text-xs flex items-center gap-1.5">
                                            <Paperclip className="h-3.5 w-3.5" /> Soporte de la transferencia
                                            <span className="font-normal text-muted-foreground">(opcional)</span>
                                        </Label>
                                        {receiptUrl ? (
                                            <div className="rounded-lg border border-blue-500/30 bg-blue-500/5 p-2.5 space-y-2" data-testid="cyp-pe-soporte-adjunto">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="flex items-center gap-1.5 text-xs font-bold text-blue-500">
                                                        <CheckCircle2 className="h-4 w-4 shrink-0" /> Soporte adjunto
                                                    </span>
                                                    <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={clearReceipt} data-testid="cyp-pe-soporte-quitar">
                                                        Quitar
                                                    </Button>
                                                </div>
                                                {/* Sugerencias del OCR: la admin decide si las aplica. */}
                                                {((ocrResult?.extractedAmount != null && redondo(ocrResult.extractedAmount) !== redondo(Number(recibidoTxt) || 0)) || (ocrResult?.extractedDate && ocrResult.extractedDate !== fecha)) && (
                                                    <div className="flex flex-wrap gap-2">
                                                        {ocrResult?.extractedAmount != null && redondo(ocrResult.extractedAmount) !== redondo(Number(recibidoTxt) || 0) && (
                                                            <Button
                                                                type="button" variant="outline" size="sm" className="h-7 text-xs"
                                                                onClick={() => { recibidoTocado.current = true; setRecibidoTxt(String(redondo(ocrResult.extractedAmount as number))); }}
                                                                data-testid="cyp-pe-usar-monto"
                                                            >
                                                                Usar monto {formatPesos(ocrResult.extractedAmount)}
                                                            </Button>
                                                        )}
                                                        {ocrResult?.extractedDate && ocrResult.extractedDate !== fecha && (
                                                            <Button
                                                                type="button" variant="outline" size="sm" className="h-7 text-xs"
                                                                onClick={() => setFecha(ocrResult.extractedDate as string)}
                                                                data-testid="cyp-pe-usar-fecha"
                                                            >
                                                                Usar fecha {ocrResult.extractedDate}
                                                            </Button>
                                                        )}
                                                    </div>
                                                )}
                                                {verdictWarnings.length > 0 && (
                                                    <div className="flex items-start gap-2 rounded-md border border-amber-400/40 bg-amber-500/10 p-2" data-testid="cyp-pe-veredicto">
                                                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-500" />
                                                        <div className="space-y-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                                                            <p className="font-bold">Revisa antes de confirmar:</p>
                                                            {verdictWarnings.map((msg, i) => <p key={i}>{msg}</p>)}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        ) : (
                                            <FileUpload
                                                key={uploadKey}
                                                bucket="payment-receipts"
                                                accept="image/*,application/pdf"
                                                validateReceipt
                                                // El soporte ya le llegó a la escuela (por WhatsApp, días antes): no se valida la fecha.
                                                dateMode="any"
                                                // La admin ya vio la plata: un rojo se le muestra pero no le bloquea el registro.
                                                blockOnRedVerdict={false}
                                                schoolId={schoolId || undefined}
                                                expectedAmount={suma > 0 ? redondo(suma) : undefined}
                                                onUploadComplete={(url) => setReceiptUrl(url)}
                                                onValidationResult={(r) => setOcrResult(r)}
                                            />
                                        )}
                                    </div>
                                )}
                                {avisoDeReparto && (
                                    <p className="text-xs text-emerald-700 dark:text-emerald-400" data-testid="cyp-pe-reparto">
                                        {avisoDeReparto} Se aplican solos a su próxima mensualidad.
                                    </p>
                                )}
                                {problema && (
                                    <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 flex items-start gap-1.5" role="alert" data-testid="cyp-pe-problema">
                                        <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> {problema}
                                    </p>
                                )}
                            </div>
                        )}

                        {aviso && (
                            <p className="text-sm text-amber-700 dark:text-amber-400 flex items-start gap-1.5" role="status" data-testid="cyp-pe-aviso">
                                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /> {aviso}
                            </p>
                        )}
                        {error && (
                            <p className="text-sm text-destructive flex items-start gap-1.5" role="alert" data-testid="cyp-pe-error">
                                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /> {error}
                            </p>
                        )}

                        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>{lineasTodas.length === 0 ? 'Cerrar' : 'Cancelar'}</Button>
                            {lineasTodas.length > 0 && (
                                <Button onClick={() => void confirmar()} disabled={submitting || !!problema} data-testid="cyp-pe-registrar">
                                    {submitting && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
                                    Registrar pago
                                </Button>
                            )}
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
