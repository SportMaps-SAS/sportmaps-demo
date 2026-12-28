/**
 * Pestaña «Servicios» de Cobros y pagos: una tarjeta por servicio del catálogo (convocatorias, clínicas, torneos…)
 * con su precio y opciones, cuántos cobros hay por estado, lo recaudado y la lista de inscritos. Solo lectura.
 * Los comprobantes sin cobro se ven en «Por clasificar»; aquí solo se avisa cuántos cuadran con el servicio.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Loader2, Layers } from 'lucide-react';
import { bffClient } from '@/lib/api/bffClient';

interface Opcion { clave: string; etiqueta: string; precio: number; hasta: string | null }
interface Inscrito { id: string; nombre: string; detalle: string; estado: string; monto: number; creado: string }
interface Servicio {
    id: string; nombre: string; tipo: string; precio: number; opciones: Opcion[]; vence: string | null;
    cobros: { total: number; por_estado: Record<string, number>; recaudado: number };
    inscritos: Inscrito[]; por_clasificar_posibles: number;
}

const cop = (n: number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n);
const ESTADO: Record<string, { texto: string; clase: string }> = {
    paid: { texto: 'Pagado', clase: 'bg-green-50 text-green-700 border-green-200' },
    awaiting_approval: { texto: 'Por aprobar', clase: 'bg-amber-50 text-amber-700 border-amber-200' },
    pending: { texto: 'Pendiente', clase: 'bg-slate-50 text-slate-700 border-slate-200' },
    overdue: { texto: 'Vencido', clase: 'bg-red-50 text-red-700 border-red-200' },
    partial: { texto: 'Abonado', clase: 'bg-blue-50 text-blue-700 border-blue-200' },
};
const ORDEN = ['paid', 'awaiting_approval', 'partial', 'pending', 'overdue'];
const fecha = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : null);

export function ServiciosResumen({ schoolId, onVerPorClasificar }: { schoolId: string; onVerPorClasificar?: () => void }) {
    const [servicios, setServicios] = useState<Servicio[]>([]);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState(false);
    const [abierto, setAbierto] = useState<string | null>(null);

    const cargar = useCallback(async () => {
        setCargando(true); setError(false);
        try {
            const r = await bffClient.get<{ servicios: Servicio[] }>(`/api/v1/whatsapp/${schoolId}/servicios-resumen`);
            setServicios(r.servicios ?? []);
        } catch { setError(true); } finally { setCargando(false); }
    }, [schoolId]);
    useEffect(() => { void cargar(); }, [cargar]);

    if (cargando) return <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Cargando servicios…</div>;
    if (error) return (
        <Card><CardContent className="flex items-center justify-between gap-3 py-6 text-sm">
            <span>No se pudieron cargar los servicios.</span><Button size="sm" variant="outline" onClick={() => void cargar()}>Reintentar</Button>
        </CardContent></Card>
    );
    if (servicios.length === 0) return (
        <Card className="border-dashed"><CardContent className="py-8 text-sm text-muted-foreground">Esta escuela no tiene servicios activos en el catálogo.</CardContent></Card>
    );

    return (
        <div className="space-y-4" data-testid="servicios-resumen">
            <p className="text-sm text-muted-foreground">
                Cada servicio con quién se inscribió y cómo va el pago. Un comprobante sin cobro no aparece en la lista de inscritos hasta que se le crea el cobro en «Por clasificar».
            </p>
            {servicios.map((s) => {
                const estados = ORDEN.filter((e) => (s.cobros.por_estado[e] ?? 0) > 0);
                const abiertoEste = abierto === s.id;
                return (
                    <Card key={s.id} data-testid={`servicio-${s.id}`}>
                        <CardHeader>
                            <CardTitle className="flex flex-wrap items-center gap-2 text-base sm:text-lg">
                                <Layers className="h-5 w-5 shrink-0 text-muted-foreground" />
                                {s.nombre}
                                <span className="text-sm font-normal text-muted-foreground">{cop(s.precio)}</span>
                                {s.vence && <Badge variant="outline">hasta {fecha(s.vence)}</Badge>}
                            </CardTitle>
                            {s.opciones.length > 0 && (
                                <CardDescription>
                                    {s.opciones.map((o) => `${o.etiqueta}: ${cop(o.precio)}`).join(' · ')}
                                </CardDescription>
                            )}
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <div className="flex flex-wrap items-center gap-2 text-sm">
                                <Badge variant="secondary">{s.cobros.total} {s.cobros.total === 1 ? 'inscrito' : 'inscritos'}</Badge>
                                {estados.map((e) => (
                                    <Badge key={e} variant="outline" className={ESTADO[e]?.clase}>{ESTADO[e]?.texto ?? e}: {s.cobros.por_estado[e]}</Badge>
                                ))}
                                {s.cobros.recaudado > 0 && <span className="text-muted-foreground">Recaudado {cop(s.cobros.recaudado)}</span>}
                                {s.por_clasificar_posibles > 0 && (
                                    <button type="button" onClick={onVerPorClasificar} className="rounded-md border border-orange-300 bg-orange-50/50 px-2 py-0.5 text-orange-700 hover:bg-orange-50" data-testid={`servicio-${s.id}-por-clasificar`}>
                                        {s.por_clasificar_posibles} comprobante{s.por_clasificar_posibles === 1 ? '' : 's'} por clasificar con este valor →
                                    </button>
                                )}
                            </div>
                            {s.inscritos.length > 0 ? (
                                <>
                                    <Button size="sm" variant="ghost" onClick={() => setAbierto(abiertoEste ? null : s.id)}>
                                        {abiertoEste ? 'Ocultar inscritos' : `Ver inscritos (${s.inscritos.length})`}
                                    </Button>
                                    {abiertoEste && (
                                        <div className="divide-y rounded-lg border">
                                            {s.inscritos.map((i) => (
                                                <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                                                    <div className="min-w-0">
                                                        <div className="font-medium">{i.nombre}</div>
                                                        <div className="text-xs text-muted-foreground">{i.detalle.replace(s.nombre, '').replace(/^[\s·]+/, '') || '—'}</div>
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <span className="tabular-nums">{cop(i.monto)}</span>
                                                        <Badge variant="outline" className={ESTADO[i.estado]?.clase}>{ESTADO[i.estado]?.texto ?? i.estado}</Badge>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </>
                            ) : (
                                <p className="text-sm text-muted-foreground">Todavía no hay cobros de este servicio.</p>
                            )}
                        </CardContent>
                    </Card>
                );
            })}
        </div>
    );
}
