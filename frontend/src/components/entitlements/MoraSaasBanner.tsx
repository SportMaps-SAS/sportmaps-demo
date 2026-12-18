// Aviso de la gracia (factura vencida, todavía sin bloqueo). Solo lo ve el
// owner/admin: es quien debe. Staff, padres y atletas no ven nada hasta el bloqueo
// (y los padres, nunca). Spec: docs/specs/bloqueo-por-mora-saas.md
import { Link } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fechaLarga, textoDiasRestantes, type EstadoMora } from '@/lib/moraSaas';

export function MoraSaasBanner({ estado }: { estado: EstadoMora }) {
    if (estado.state !== 'warning') return null;

    return (
        <div
            role="status"
            className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 sm:mb-6 sm:p-6 dark:border-rose-900 dark:bg-rose-950/30"
        >
            <div className="flex items-start gap-4">
                <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-rose-100 dark:bg-rose-900/50">
                    <AlertCircle className="h-5 w-5 text-rose-600 dark:text-rose-400" />
                </div>
                <div className="min-w-0 flex-1">
                    <h2 className="text-lg font-bold leading-tight text-foreground sm:text-xl">
                        Tu factura {estado.invoice_number} está vencida
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground sm:text-base">
                        Venció el {fechaLarga(estado.due_date)}. Si no la pagas, la cuenta se suspende el{' '}
                        {fechaLarga(estado.block_date)} ({textoDiasRestantes(estado.days_left)}) y nadie de tu
                        escuela, salvo las familias, podrá usar la aplicación.
                    </p>
                    <div className="mt-3">
                        <Button asChild size="sm">
                            <Link to={`/facturacion/recibo/${estado.invoice_id}`}>Ver factura y pagar</Link>
                        </Button>
                    </div>
                </div>
            </div>
        </div>
    );
}
