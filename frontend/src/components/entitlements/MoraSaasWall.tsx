// ============================================================================
// MoraSaasWall — el muro que reemplaza TODO el contenido cuando la escuela está
// bloqueada por una factura vencida de SportMaps (docs/specs/bloqueo-por-mora-saas.md).
//
//   · owner/admin → ven la factura, el monto y cómo pagar. Es lo único accesible.
//   · staff (coach, contador, CM…) → mensaje neutro, SIN montos ni nombre de la deuda.
//   · padres y atletas → nunca llegan aquí (la BD responde «none»).
//
// Es la cara del bloqueo; quien de verdad corta es el BFF (402 billing_overdue).
// Este componente no decide nada: comunica el veredicto de la BD.
// ============================================================================
import { Link } from 'react-router-dom';
import { FileText, Lock, MessageCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { salesWhatsappLink } from '@/lib/salesContact';
import { fechaLarga, formatCopMora, type EstadoMora } from '@/lib/moraSaas';

export function MoraSaasWall({ estado, schoolName }: { estado: EstadoMora; schoolName?: string | null }) {
    if (estado.state !== 'blocked') return null;

    if (estado.level === 'staff') {
        return (
            <section role="alert" className="mx-auto max-w-lg py-16 text-center">
                <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-rose-100 dark:bg-rose-900/50">
                    <Lock className="h-8 w-8 text-rose-600 dark:text-rose-400" />
                </div>
                <h1 className="text-2xl font-bold text-foreground">
                    El servicio de {schoolName || 'tu escuela'} está suspendido
                </h1>
                <p className="mt-3 text-muted-foreground">
                    Por ahora no puedes usar la aplicación. Habla con la administración de tu escuela.
                    Tu información no se pierde: todo vuelve cuando el servicio se reactive.
                </p>
            </section>
        );
    }

    const enlaceWa = salesWhatsappLink(
        `Hola, soy de ${schoolName || 'mi escuela'}. Quiero ponerme al día con la factura ${estado.invoice_number} de SportMaps.`,
    );

    return (
        <section role="alert" className="mx-auto max-w-xl py-10 sm:py-16">
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 sm:p-8 dark:border-rose-900 dark:bg-rose-950/30">
                <div className="flex items-start gap-4">
                    <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-rose-100 dark:bg-rose-900/50">
                        <Lock className="h-6 w-6 text-rose-600 dark:text-rose-400" />
                    </div>
                    <div className="min-w-0">
                        <h1 className="text-xl font-bold leading-tight text-foreground sm:text-2xl">
                            Tu cuenta está suspendida por una factura vencida
                        </h1>
                        <p className="mt-2 text-sm text-muted-foreground sm:text-base">
                            Para volver a usar SportMaps, paga tu factura. Es lo único disponible mientras tanto.
                            Tus datos están a salvo y no se borra nada.
                        </p>
                    </div>
                </div>

                <dl className="mt-6 grid grid-cols-2 gap-4 rounded-xl bg-background/70 p-4 text-sm sm:text-base">
                    <div>
                        <dt className="text-muted-foreground">Factura</dt>
                        <dd className="font-semibold text-foreground">{estado.invoice_number}</dd>
                    </div>
                    <div>
                        <dt className="text-muted-foreground">Valor</dt>
                        <dd className="font-semibold text-foreground">{formatCopMora(estado.amount_cents)}</dd>
                    </div>
                    <div>
                        <dt className="text-muted-foreground">Venció el</dt>
                        <dd className="font-semibold text-foreground">{fechaLarga(estado.due_date)}</dd>
                    </div>
                    <div>
                        <dt className="text-muted-foreground">Días de atraso</dt>
                        <dd className="font-semibold text-foreground">{estado.days_overdue}</dd>
                    </div>
                </dl>

                <div className="mt-6 flex flex-wrap gap-3">
                    <Button asChild>
                        <Link to={`/facturacion/recibo/${estado.invoice_id}`}>
                            <FileText className="mr-2 h-4 w-4" />
                            Ver factura y cómo pagar
                        </Link>
                    </Button>
                    <Button asChild variant="outline">
                        <a href={enlaceWa} target="_blank" rel="noopener noreferrer">
                            <MessageCircle className="mr-2 h-4 w-4" />
                            Ya pagué / necesito ayuda
                        </a>
                    </Button>
                </div>
            </div>
        </section>
    );
}
