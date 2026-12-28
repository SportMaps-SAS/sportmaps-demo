import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { formatearPesos } from '@/lib/payments/aplicarSaldoAFavor';
import { calcularUsoSaldo } from '@/lib/payments/usarSaldoAFavorApi';

export interface UsarSaldoDraft { on: boolean; monto: string }

interface Props {
    /** Saldo a favor disponible de la persona. */
    disponible: number;
    /** Total de los cobros nuevos que se crean. */
    total: number;
    value: UsarSaldoDraft;
    onChange: (v: UsarSaldoDraft) => void;
}

/** «Usar saldo a favor»: descuenta del saldo propio en los cobros que se crean. Se oculta sin saldo o sin cobros. */
export function UsarSaldoAFavor({ disponible, total, value, onChange }: Props) {
    if (!(disponible > 0) || !(total > 0)) return null;
    const calc = calcularUsoSaldo(disponible, total, value.monto);
    return (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs space-y-1.5 dark:border-emerald-900 dark:bg-emerald-950/30" data-testid="cyp-usar-saldo">
            <label className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-200">
                <Checkbox
                    checked={value.on}
                    onCheckedChange={(v) => onChange({ ...value, on: v === true })}
                    data-testid="cyp-usar-saldo-check"
                />
                Usar saldo a favor ({formatearPesos(disponible)} disponible)
            </label>
            {value.on && (
                <>
                    <div className="flex items-center gap-2">
                        <span>Monto a usar</span>
                        <Input
                            inputMode="numeric"
                            className="h-7 w-32 text-xs"
                            placeholder={formatearPesos(Math.min(disponible, total))}
                            value={value.monto}
                            onChange={(e) => onChange({ ...value, monto: e.target.value })}
                            aria-label="Monto de saldo a usar"
                            data-testid="cyp-usar-saldo-monto"
                        />
                    </div>
                    {calc.ok === true ? (
                        <p data-testid="cyp-usar-saldo-efecto">
                            Se descuentan <b>{formatearPesos(calc.usado)}</b> del saldo
                            {calc.cubreTodo
                                ? ' · cubre todo el cobro: no hace falta método de pago.'
                                : ` · el resto ${formatearPesos(calc.resto)} queda pendiente en el cobro (regístralo después con su pago).`}
                        </p>
                    ) : (
                        <p role="alert" className="text-destructive" data-testid="cyp-usar-saldo-error">{calc.error}</p>
                    )}
                </>
            )}
        </div>
    );
}
