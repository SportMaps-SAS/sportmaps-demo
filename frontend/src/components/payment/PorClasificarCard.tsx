/**
 * PorClasificarCard — comprobantes de WhatsApp con plata que el asistente no supo a qué cobro iban.
 *
 * Antes se quedaban en la «Bandeja» de WhatsApp, donde marcarlos resueltos no cambiaba ningún pago. Ahora
 * viven aquí, en Cobros, con lo que se sabe de cada uno, y la escuela decide:
 *   · «Crear cobro»      → servicio nuevo del catálogo (clínica, vacacional…): el cobro lo crea la base con el
 *                           precio del catálogo y el comprobante queda «En revisión».
 *   · «Aplicar a un cobro» → a un cobro abierto que ya existe; el comprobante queda «En revisión».
 *   · «Descartar»         → no es nuestro / repetido, con motivo.
 *   · «Ya lo registré en Pagos» → NO es un descarte: el comprobante se VINCULA al pago ya registrado, para que el
 *                           pago conserve su soporte y su referencia (Monster, 2026-12-08: 66 quedaron sin soporte).
 * NADA se aprueba aquí: la aprobación sigue siendo la de siempre, en «Cobros por Aprobar».
 *
 * Spec: docs/specs/whatsapp-comprobantes-nunca-en-la-bandeja.md. No pinta nada si no hay comprobantes (o si la
 * migración aún no está aplicada).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { bffClient } from '@/lib/api/bffClient';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { ArrowDown, ArrowUp, FileText, Inbox, Loader2, X } from 'lucide-react';
import { detalleLegible } from '@/lib/whatsapp/motivosLegibles';
import { convocatoriaSugerida } from './porClasificarConvocatoria';
import { ordenPorDefecto, repartoAutomatico, resumenReparto } from './repartoComprobante';
import { PROCESOS, procesoDeFila, type Proceso } from './porClasificarProceso';

export interface FilaPorClasificar {
    id: string;
    contacto: string | null;
    contacto_nombre: string | null;
    monto: number;
    referencia: string | null;
    fecha_comprobante: string | null;
    banco: string | null;
    etiqueta: string;
    propuesta: { detalle?: string | null; texto?: string | null; pagador?: string | null } | null;
    created_at: string;
    archivo_url: string | null;
    /** Nombre de la conversación de WhatsApp de ese contacto, si la hay. */
    chat_nombre?: string | null;
    /** Ficha de prospecto de la escuela con ese teléfono, si la hay. */
    prospecto?: { id: string; nombre: string } | null;
}
export interface ServicioDelCatalogo {
    id: string; nombre: string; tipo: string; precio: number; precio_afiliado: number | null;
    permite_abono: boolean; abono_minimo_pct: number | null;
    opciones: { clave: string; etiqueta: string; precio: number }[];
}
export interface FilaSinSoporte {
    id: string; contacto: string | null; contacto_nombre: string | null; monto: number; referencia: string | null;
    fecha_comprobante: string | null; banco: string | null; archivo_url: string | null;
}
interface PagoRegistrado {
    id: string; concepto: string; monto: number; pagado: number; estado: string; fecha_pago: string | null; tiene_soporte: boolean; dueno: string | null;
}
interface Dueno { tipo: 'child' | 'unregistered' | 'lead' | 'user'; id: string; nombre: string; detalle: string }
interface CobroAbierto { id: string; concepto: string; monto: number; estado: string; vence: string | null; /** Lo que falta por pagar. */ saldo?: number; /** «child:<id>» etc.: de quién es el cobro. */ dueno?: string | null }

export const ETIQUETA_DE: Record<string, string> = {
    abono_de_cobro: 'Posible abono', saldo_de_cobro: 'Posible saldo', servicio_nuevo: 'Servicio nuevo',
    inscripcion: 'Inscripción', clase_de_prueba: 'Clase de prueba', articulo: 'Artículo / uniforme',
    mensualidad: 'Mensualidad', exceso: 'Pagó de más', repetido: 'Posible repetido',
    por_identificar: 'Sin identificar', fuera_de_sportmaps: 'Fuera de SportMaps', otro: 'Por revisar',
};

const cop = (n: number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n);

export function diasEsperando(creado: string, ahora = Date.now()): number {
    return Math.max(0, Math.floor((ahora - new Date(creado).getTime()) / 86_400_000));
}

/**
 * Quién mandó el comprobante: el nombre que haya (fila → chat → prospecto → pagador leído) y el contacto COMPLETO.
 * Antes salía «Sin nombre · ···0145»: con cuatro dígitos la escuela no podía buscar el chat ni distinguir dos
 * contactos que terminan igual (Monster, 2026-11-20). Un contacto sin teléfono (usuario de Meta, alias «wau-…»)
 * no tiene número que mostrar.
 */
export function quienEnvio(f: Pick<FilaPorClasificar, 'contacto' | 'contacto_nombre' | 'chat_nombre' | 'prospecto' | 'propuesta'>): {
    nombre: string; telefono: string | null; enlace: string | null; esProspecto: boolean;
} {
    const limpio = (s: string | null | undefined) => String(s ?? '').trim();
    const nombre = limpio(f.contacto_nombre) || limpio(f.chat_nombre) || limpio(f.prospecto?.nombre) || limpio(f.propuesta?.pagador) || 'Sin nombre';
    const digitos = /^\d{10,15}$/.test(limpio(f.contacto)) ? limpio(f.contacto) : null;
    const telefono = !digitos ? null
        : digitos.length === 12 && digitos.startsWith('57')
            ? `+57 ${digitos.slice(2, 5)} ${digitos.slice(5, 8)} ${digitos.slice(8)}`
            : `+${digitos}`;
    return { nombre, telefono, enlace: digitos ? `https://wa.me/${digitos}` : null, esProspecto: !!f.prospecto };
}

/** Lo que se le explica a la escuela cuando la base no creó el cobro. */
export function explicarErrorDeCreacion(e: { error?: string; precio?: number | null; abono_minimo?: number | null }, monto: number): string {
    switch (e.error) {
        case 'monto_no_coincide':
            return `El comprobante es de ${cop(monto)} y el precio del catálogo hoy es ${e.precio != null ? cop(e.precio) : 'otro'}`
                + (e.abono_minimo != null ? ` (abono mínimo ${cop(e.abono_minimo)})` : '')
                + '. Aplícalo a un cobro que ya exista o regístralo en Pagos.';
        case 'ya_tiene_cobro': return 'Esa persona ya tiene un cobro de este servicio. Usa «Aplicar a un cobro».';
        case 'sin_cupos': return 'El servicio ya no tiene cupos.';
        case 'opcion_requerida': return 'Este servicio tiene opciones: elige una.';
        case 'opcion_invalida': return 'La opción elegida no existe.';
        case 'item_vencido': return 'El servicio ya venció.';
        case 'referencia_ya_usada': return 'Esa referencia de banco ya está en otro pago: este comprobante es un repetido.';
        case 'sin_lectura': return 'El comprobante no tiene lectura guardada: regístralo a mano en Pagos.';
        default: return 'No se pudo crear el cobro.';
    }
}

/** Errores de «Aplicar a un cobro» (uno o varios cobros). */
export function explicarErrorDeAplicar(e: { error?: string; suma?: number; monto?: number; diferencia?: number }): string {
    switch (e.error) {
        case 'suma_no_cuadra': {
            const dif = Number(e.diferencia ?? 0);
            return `Los cobros marcados suman ${cop(Number(e.suma ?? 0))} y el comprobante es de ${cop(Number(e.monto ?? 0))}`
                + (dif > 0 ? ` (faltan ${cop(dif)}: marca el cobro que falta o créalo primero).` : ` (sobran ${cop(-dif)}: quita algún cobro).`);
        }
        case 'varios_duenos': return 'Los cobros tienen que ser de la misma persona: un comprobante no se reparte entre familias.';
        case 'cobro_con_comprobante': return 'Uno de los cobros ya tiene un comprobante. Aplícalo uno por uno o resuelve ese primero.';
        case 'cobro_no_abierto': return 'Uno de los cobros ya no está abierto (se pagó, se anuló o está en revisión). Vuelve a buscar.';
        case 'cobro_cambio': return 'Un cobro cambió mientras se aplicaba. El comprobante sigue en Por clasificar: reintenta.';
        case 'cubrir_incompleto': return 'El comprobante quedó en el cobro más antiguo pero no en todos. Revisa Pagos antes de reintentar.';
        case 'referencia_ya_usada': return 'Esa referencia de banco ya está en otro pago: este comprobante es un repetido.';
        case 'sin_lectura': return 'El comprobante no tiene lectura guardada: aplícalo a mano en Pagos.';
        case 'ya_cerrada': return 'Este comprobante ya se cerró.';
        default: return 'No se pudo aplicar. Intenta de nuevo.';
    }
}

/** Errores de «Repartir comprobante». */
export function explicarErrorDeRepartir(codigo?: string): string {
    switch (codigo) {
        case 'sin_permiso': return 'No tienes permiso para repartir comprobantes en esta escuela.';
        case 'cola_cerrada': return 'Este comprobante ya se cerró: otra persona lo resolvió. Actualiza la lista.';
        case 'suma_excede': return 'Lo repartido pasa del valor del comprobante. Baja algún monto.';
        case 'monto_invalido': return 'Hay un monto inválido: cada cobro debe llevar más de $0 y no pasar de su saldo.';
        case 'varios_duenos': return 'Los cobros tienen que ser de la misma persona: un comprobante no se reparte entre familias.';
        case 'cobro_no_abierto': return 'Uno de los cobros ya no está abierto (se pagó, se anuló o está en revisión). Vuelve a buscar.';
        case 'pago_cambio': return 'Un cobro cambió mientras se repartía. No se guardó nada: reintenta.';
        case 'sin_archivo': return 'Este comprobante no tiene archivo guardado.';
        default: return 'No se pudo repartir. Intenta de nuevo.';
    }
}

export function PorClasificarCard({ schoolId, onCambio, enPestana = false }: { schoolId: string; onCambio?: () => void; /** true = vive en su propia pestaña: sin filas muestra «todo al día» en vez de ocultarse. */ enPestana?: boolean }) {
    const { toast } = useToast();
    const [filas, setFilas] = useState<FilaPorClasificar[]>([]);
    const [servicios, setServicios] = useState<ServicioDelCatalogo[]>([]);
    const [cargando, setCargando] = useState(true);
    const [crear, setCrear] = useState<FilaPorClasificar | null>(null);
    const [aplicar, setAplicar] = useState<FilaPorClasificar | null>(null);
    const [descartar, setDescartar] = useState<FilaPorClasificar | null>(null);
    const [vincular, setVincular] = useState<{ id: string; monto: number; referencia: string | null; archivo_url: string | null } | null>(null);
    const [sinSoporte, setSinSoporte] = useState<FilaSinSoporte[]>([]);
    const [filtro, setFiltro] = useState<Proceso | 'todos'>('todos');

    const cargar = useCallback(async () => {
        try {
            const r = await bffClient.get<{ filas: FilaPorClasificar[]; servicios: ServicioDelCatalogo[] }>(
                `/api/v1/whatsapp/${schoolId}/por-clasificar`);
            setFilas(r.filas ?? []); setServicios(r.servicios ?? []);
        } catch {
            setFilas([]); // sin permiso o sin migración: la tarjeta no aparece
        } finally { setCargando(false); }
        // Comprobantes que se descartaron como «ya registrado» y cuyo pago no tiene el soporte. Si falla, no estorba.
        try {
            const s = await bffClient.get<{ filas: FilaSinSoporte[] }>(`/api/v1/whatsapp/${schoolId}/por-clasificar/sin-soporte`);
            setSinSoporte(s?.filas ?? []);
        } catch { setSinSoporte([]); }
    }, [schoolId]);

    useEffect(() => { void cargar(); }, [cargar]);

    const alResolver = async (titulo: string) => {
        toast({ title: titulo });
        await cargar();
        onCambio?.();
    };

    if (cargando) return null;
    if (filas.length === 0 && sinSoporte.length === 0) {
        if (!enPestana) return null;
        return (
            <Card className="border-dashed" data-testid="por-clasificar-vacio">
                <CardContent className="flex items-center gap-3 py-8 text-sm text-muted-foreground">
                    <Inbox className="h-5 w-5 shrink-0" />
                    Todo al día: no hay comprobantes esperando que los clasifiques. Los que el asistente no pueda aplicar solo aparecerán aquí.
                </CardContent>
            </Card>
        );
    }
    const total = filas.reduce((s, f) => s + Number(f.monto), 0);
    // De qué proceso es cada comprobante (convocatoria, servicio nuevo, abono…): para repartirse la lista.
    const procesoDe = new Map(filas.map((f) => [f.id, procesoDeFila(f, servicios)] as const));
    const cuenta = (p: Proceso) => filas.filter((f) => procesoDe.get(f.id) === p).length;
    const visibles = filtro === 'todos' ? filas : filas.filter((f) => procesoDe.get(f.id) === filtro);

    return (
        <>
            {filas.length > 0 && (
            <Card className={enPestana ? 'border-orange-300 bg-orange-50/10' : 'mb-4 border-orange-300 bg-orange-50/10'} data-testid="por-clasificar">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
                        <Inbox className="h-5 w-5 text-orange-600 shrink-0" />
                        Comprobantes por clasificar
                        <Badge variant="secondary">{filas.length}</Badge>
                        <span className="text-sm font-normal text-muted-foreground">{cop(total)}</span>
                    </CardTitle>
                    <CardDescription>
                        Llegaron por WhatsApp con plata y el asistente no supo a qué cobro van. Decide tú: nada se aprueba solo.
                        Lo que crees o apliques aquí queda en «Cobros por Aprobar».
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                    <div className="flex flex-wrap gap-2 pb-1" role="group" aria-label="Filtrar por proceso" data-testid="pc-filtros">
                        <Button size="sm" variant={filtro === 'todos' ? 'default' : 'outline'} onClick={() => setFiltro('todos')}>Todos ({filas.length})</Button>
                        {PROCESOS.filter((p) => cuenta(p.clave) > 0).map((p) => (
                            <Button key={p.clave} size="sm" variant={filtro === p.clave ? 'default' : 'outline'} onClick={() => setFiltro(p.clave)} data-testid={`pc-filtro-${p.clave}`}>
                                {p.etiqueta} ({cuenta(p.clave)})
                            </Button>
                        ))}
                    </div>
                    {visibles.map((f) => {
                        const dias = diasEsperando(f.created_at);
                        const quien = quienEnvio(f);
                        return (
                            <div key={f.id} className="flex flex-col gap-3 rounded-lg border bg-background p-3 sm:flex-row sm:items-center" data-testid={`pc-${f.id}`}>
                                {f.archivo_url ? (
                                    <a href={f.archivo_url} target="_blank" rel="noreferrer" aria-label="Ver comprobante" className="shrink-0">
                                        <img src={f.archivo_url} alt="Comprobante" className="h-16 w-16 rounded object-cover border" loading="lazy" />
                                    </a>
                                ) : (
                                    <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded border bg-muted"><FileText className="h-6 w-6 text-muted-foreground" /></div>
                                )}
                                <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-semibold">{cop(Number(f.monto))}</span>
                                        <Badge variant="outline">{ETIQUETA_DE[f.etiqueta] ?? 'Por revisar'}</Badge>
                                        {dias >= 1 && <span className={`text-xs ${dias >= 2 ? 'text-red-600 font-medium' : 'text-muted-foreground'}`}>hace {dias} {dias === 1 ? 'día' : 'días'}</span>}
                                    </div>
                                    <div className="text-xs text-muted-foreground">
                                        <span className="font-medium text-foreground">{quien.nombre}</span>
                                        {quien.esProspecto ? ' (prospecto)' : ''}
                                        {quien.telefono && quien.enlace ? (
                                            <> · <a href={quien.enlace} target="_blank" rel="noreferrer" className="underline underline-offset-2" aria-label={`Abrir el chat de WhatsApp de ${quien.telefono}`}>{quien.telefono}</a></>
                                        ) : f.contacto ? ' · sin teléfono (usuario de WhatsApp)' : ''}
                                        {f.referencia ? ` · ref. ${f.referencia}` : ''}
                                        {f.fecha_comprobante ? ` · ${f.fecha_comprobante}` : ''}
                                        {f.banco ? ` · ${f.banco}` : ''}
                                    </div>
                                    {(f.propuesta?.texto || f.propuesta?.detalle) && (
                                        <div className="line-clamp-2 text-xs italic text-muted-foreground">{detalleLegible(f.propuesta?.texto || f.propuesta?.detalle)}</div>
                                    )}
                                </div>
                                <div className="flex flex-wrap gap-2 sm:justify-end">
                                    <Button size="sm" variant={f.etiqueta === 'servicio_nuevo' ? 'default' : 'outline'} onClick={() => setCrear(f)}>Crear cobro</Button>
                                    <Button size="sm" variant="outline" onClick={() => setAplicar(f)}>Aplicar a un cobro</Button>
                                    <Button size="sm" variant="ghost" onClick={() => setDescartar(f)}>Descartar</Button>
                                </div>
                            </div>
                        );
                    })}
                </CardContent>
            </Card>
            )}

            {sinSoporte.length > 0 && (
                <SinSoporteCard filas={sinSoporte} enPestana={enPestana} onVincular={(f) => setVincular(f)} />
            )}

            {crear && (
                <CrearCobroDialog schoolId={schoolId} fila={crear} servicios={servicios}
                    onClose={() => setCrear(null)}
                    onListo={async () => { setCrear(null); await alResolver('Cobro creado: el comprobante quedó en «Cobros por Aprobar»'); }} />
            )}
            {aplicar && (
                <AplicarDialog schoolId={schoolId} fila={aplicar}
                    onClose={() => setAplicar(null)}
                    onListo={async (titulo) => { setAplicar(null); await alResolver(titulo); }} />
            )}
            {descartar && (
                <DescartarDialog fila={descartar}
                    onClose={() => setDescartar(null)}
                    onYaRegistrado={() => { const d = descartar; setDescartar(null); setVincular(d); }}
                    onListo={async () => { setDescartar(null); await alResolver('Comprobante descartado'); }} />
            )}
            {vincular && (
                <VincularDialog schoolId={schoolId} fila={vincular}
                    onClose={() => setVincular(null)}
                    onListo={async () => { setVincular(null); await alResolver('Soporte vinculado al pago: ya queda la imagen y la referencia'); }} />
            )}
        </>
    );
}

// ── Crear cobro de un servicio del catálogo ─────────────────────────────────

function CrearCobroDialog({ schoolId, fila, servicios, onClose, onListo }: {
    schoolId: string; fila: FilaPorClasificar; servicios: ServicioDelCatalogo[];
    onClose: () => void; onListo: () => void | Promise<void>;
}) {
    // (2026-12-01) «Llegó el pago de convocatoria»: si el detalle dice «coincide con Convocatorias…», arranca con el
    // ítem de convocatoria, la opción que cuadra con el monto y el prospecto de ese teléfono (todo se puede cambiar).
    const [sugerida] = useState(() => convocatoriaSugerida(fila, servicios));
    const [servicioId, setServicioId] = useState<string>(sugerida?.servicioId ?? '');
    const [opcion, setOpcion] = useState<string>(sugerida?.opcion ?? '');
    // Si el contacto ya tiene ficha de prospecto, la búsqueda arranca con su nombre (se puede cambiar).
    const [q, setQ] = useState(fila.prospecto?.nombre ?? '');
    const [resultados, setResultados] = useState<Dueno[]>([]);
    const [dueno, setDueno] = useState<Dueno | null>(() => (sugerida && fila.prospecto
        ? { tipo: 'lead', id: fila.prospecto.id, nombre: fila.prospecto.nombre, detalle: 'prospecto con este teléfono' }
        : null));
    const [enviando, setEnviando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const servicio = servicios.find((s) => s.id === servicioId) ?? null;
    const monto = Number(fila.monto);
    const temporizador = useRef<ReturnType<typeof setTimeout>>();

    useEffect(() => {
        clearTimeout(temporizador.current);
        if (q.trim().length < 2) { setResultados([]); return; }
        temporizador.current = setTimeout(async () => {
            try {
                const r = await bffClient.get<{ resultados: { tipo: Dueno['tipo']; id: string; nombre: string; detalle: string }[] }>(
                    `/api/v1/whatsapp/${schoolId}/por-clasificar/duenos?q=${encodeURIComponent(q.trim())}`);
                setResultados(r.resultados ?? []);
            } catch { setResultados([]); }
        }, 250);
        return () => clearTimeout(temporizador.current);
    }, [q, schoolId]);

    const confirmar = async () => {
        if (!servicio || !dueno) return;
        setEnviando(true); setError(null);
        try {
            await bffClient.post(`/api/v1/whatsapp/${schoolId}/por-clasificar/${fila.id}/crear-servicio`, {
                item_id: servicio.id, ...(opcion ? { opcion } : {}), dueno: { tipo: dueno.tipo, id: dueno.id },
            });
            await onListo();
        } catch (e: any) {
            setError(explicarErrorDeCreacion(e?.body ?? e?.data ?? { error: e?.code ?? e?.message }, monto));
        } finally { setEnviando(false); }
    };

    const puedeConfirmar = !!servicio && !!dueno && (servicio.opciones.length === 0 || !!opcion);

    return (
        <Dialog open onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>Crear cobro desde este comprobante</DialogTitle>
                    <DialogDescription>
                        Comprobante de {cop(monto)}{fila.referencia ? ` · ref. ${fila.referencia}` : ''}. El cobro se crea con el precio del catálogo
                        y el comprobante queda «En revisión»: tú lo apruebas después.
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    {sugerida && (
                        <p className="rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200" data-testid="pc-sugerencia-convocatoria">
                            El comprobante coincide con una convocatoria: dejé elegidos el servicio{sugerida.opcion ? ', la opción' : ''}{fila.prospecto ? ' y el prospecto de este teléfono' : ''}. Revísalo antes de crear.
                        </p>
                    )}
                    <div className="space-y-2">
                        <Label>Servicio</Label>
                        <div className="grid gap-2">
                            {servicios.map((s) => (
                                <button type="button" key={s.id} onClick={() => { setServicioId(s.id); setOpcion(''); }}
                                    className={`rounded-lg border p-2 text-left text-sm ${servicioId === s.id ? 'border-primary bg-primary/5' : ''}`}>
                                    <div className="font-medium">{s.nombre}</div>
                                    <div className="text-xs text-muted-foreground">
                                        {s.opciones.length ? `desde ${cop(Math.min(...s.opciones.map((o) => o.precio)))}` : cop(s.precio)}
                                        {s.precio_afiliado != null && !s.opciones.length ? ` · afiliados ${cop(s.precio_afiliado)}` : ''}
                                        {s.permite_abono && s.abono_minimo_pct ? ` · abono desde ${s.abono_minimo_pct} %` : ''}
                                    </div>
                                </button>
                            ))}
                            {servicios.length === 0 && <p className="text-sm text-muted-foreground">No hay servicios activos en el catálogo.</p>}
                        </div>
                    </div>
                    {servicio && servicio.opciones.length > 0 && (
                        <div className="space-y-2">
                            <Label>Opción</Label>
                            <div className="flex flex-wrap gap-2">
                                {servicio.opciones.map((o) => (
                                    <Button key={o.clave} type="button" size="sm" variant={opcion === o.clave ? 'default' : 'outline'} onClick={() => setOpcion(o.clave)}>
                                        {o.etiqueta} · {cop(o.precio)}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    )}
                    <div className="space-y-2">
                        <Label htmlFor="pc-dueno">¿De quién es? (deportista o prospecto)</Label>
                        <Input id="pc-dueno" value={q} onChange={(e) => { setQ(e.target.value); setDueno(null); }} placeholder="Escribe al menos 2 letras del nombre" />
                        {dueno ? (
                            <p className="text-sm">Elegido: <b>{dueno.nombre}</b> <span className="text-muted-foreground">({dueno.detalle})</span></p>
                        ) : resultados.length > 0 ? (
                            <div className="max-h-40 space-y-1 overflow-auto rounded border p-1">
                                {resultados.map((r) => (
                                    <button type="button" key={`${r.tipo}-${r.id}`} onClick={() => setDueno(r)} className="flex w-full justify-between rounded px-2 py-1 text-left text-sm hover:bg-muted">
                                        <span>{r.nombre}</span><span className="text-xs text-muted-foreground">{r.detalle}</span>
                                    </button>
                                ))}
                            </div>
                        ) : q.trim().length >= 2 ? (
                            <p className="text-xs text-muted-foreground">Sin resultados. Si no está en la plataforma, regístralo en Pagos.</p>
                        ) : null}
                    </div>
                    {error && <p role="alert" className="rounded border border-red-300 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
                </div>
                <DialogFooter>
                    <Button variant="ghost" onClick={onClose} disabled={enviando}>Cancelar</Button>
                    <Button onClick={confirmar} disabled={!puedeConfirmar || enviando}>
                        {enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Crear cobro y dejarlo en revisión
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

// ── Repartir un comprobante entre uno o varios cobros ───────────────────────

function AplicarDialog({ schoolId, fila, onClose, onListo }: {
    schoolId: string; fila: FilaPorClasificar; onClose: () => void; onListo: (titulo: string) => void | Promise<void>;
}) {
    const [q, setQ] = useState('');
    const [resultados, setResultados] = useState<CobroAbierto[]>([]);
    // Cobros marcados, EN el orden en que se reparte el comprobante.
    const [elegidos, setElegidos] = useState<CobroAbierto[]>([]);
    // Montos que la escuela escribió a mano (el resto lo calcula el reparto automático).
    const [manuales, setManuales] = useState<Record<string, number>>({});
    const [ordenManual, setOrdenManual] = useState(false);
    const [enviando, setEnviando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const temporizador = useRef<ReturnType<typeof setTimeout>>();

    useEffect(() => {
        clearTimeout(temporizador.current);
        if (q.trim().length < 2) { setResultados([]); return; }
        temporizador.current = setTimeout(async () => {
            try {
                const r = await bffClient.get<{ resultados: CobroAbierto[] }>(
                    `/api/v1/whatsapp/${schoolId}/por-clasificar/cobros-abiertos?q=${encodeURIComponent(q.trim())}`);
                setResultados(r.resultados ?? []);
            } catch { setResultados([]); }
        }, 250);
        return () => clearTimeout(temporizador.current);
    }, [q, schoolId]);

    const monto = Number(fila.monto);
    const saldoDe = (c: CobroAbierto) => c.saldo ?? c.monto;
    const paraReparto = elegidos.map((c) => ({ id: c.id, saldo: saldoDe(c) }));
    const montos = repartoAutomatico(paraReparto, monto, manuales);
    const duenos = new Set(elegidos.map((c) => c.dueno ?? c.id));
    const mezcla = elegidos.length > 1 && duenos.size > 1;
    const resumen = resumenReparto(paraReparto, montos, monto, mezcla);
    const estaElegido = (c: CobroAbierto) => elegidos.some((e) => e.id === c.id);

    const alternar = (c: CobroAbierto) => {
        if (estaElegido(c)) { quitar(c.id); return; }
        setElegidos((prev) => {
            const sig: CobroAbierto[] = [...prev, { ...c, saldo: saldoDe(c) }];
            return ordenManual ? sig : ordenPorDefecto(sig.map((x) => ({ ...x, saldo: saldoDe(x) })));
        });
    };
    const quitar = (id: string) => {
        setElegidos((prev) => prev.filter((e) => e.id !== id));
        setManuales((prev) => { const { [id]: _omitido, ...resto } = prev; return resto; });
    };
    const mover = (i: number, d: -1 | 1) => {
        setOrdenManual(true);
        setElegidos((prev) => {
            const j = i + d;
            if (j < 0 || j >= prev.length) return prev;
            const sig = [...prev]; [sig[i], sig[j]] = [sig[j], sig[i]];
            return sig;
        });
    };
    const editar = (id: string, valor: string) => {
        const n = valor.trim() === '' ? 0 : Number(valor);
        setManuales((prev) => ({ ...prev, [id]: Number.isFinite(n) ? n : 0 }));
    };

    const confirmar = async () => {
        if (!resumen.valido) return;
        setEnviando(true); setError(null);
        try {
            // Un solo cobro y el comprobante cubre justo su valor: el camino de siempre (/aplicar) como respaldo.
            if (elegidos.length === 1 && resumen.asignaciones.length === 1 && Math.abs(monto - resumen.asignaciones[0].monto) <= 1) {
                await bffClient.post(`/api/v1/whatsapp/${schoolId}/por-clasificar/${fila.id}/aplicar`, { payment_id: elegidos[0].id });
                await onListo('Comprobante aplicado: quedó en «Cobros por Aprobar»');
                return;
            }
            const r = await bffClient.post<{ ok?: boolean; codigo?: string; aplicados?: { payment_id: string; monto: number }[]; sobrante?: number }>(
                `/api/v1/whatsapp/${schoolId}/por-clasificar/${fila.id}/repartir`, { allocations: resumen.asignaciones });
            if (r && r.ok === false) { setError(explicarErrorDeRepartir(r.codigo)); return; }
            const n = r?.aplicados?.length ?? resumen.asignaciones.length;
            const sobra = Number(r?.sobrante ?? resumen.sobrante);
            await onListo(`Comprobante repartido en ${n} ${n === 1 ? 'cobro' : 'cobros'}: quedaron en «Cobros por Aprobar»`
                + (sobra > 0 ? ` y quedaron ${cop(sobra)} de saldo a favor` : ''));
        } catch (e: any) {
            const cuerpo = e?.body ?? e?.data ?? {};
            setError(explicarErrorDeRepartir(cuerpo.codigo ?? e?.code ?? cuerpo.error));
        } finally { setEnviando(false); }
    };

    return (
        <Dialog open onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>Repartir comprobante</DialogTitle>
                    <DialogDescription>
                        Comprobante de {cop(monto)}. Busca por el nombre del deportista o el concepto y marca los cobros que paga. Se reparte en orden
                        (primero lo vencido) y puedes cambiar el orden o el monto de cada cobro. Lo que sobre queda como saldo a favor de la familia.
                        Queda «En revisión» y tú lo apruebas después.
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ej.: Mariana, Mensualidad noviembre, Clínica…" aria-label="Buscar cobro" />
                    {resultados.length > 0 ? (
                        <div className="max-h-40 space-y-1 overflow-auto rounded border p-1" role="group" aria-label="Cobros abiertos">
                            {resultados.map((c) => (
                                <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-muted">
                                    <input type="checkbox" checked={estaElegido(c)} onChange={() => alternar(c)} aria-label={`${c.concepto} ${cop(saldoDe(c))}`} />
                                    <span className="min-w-0 flex-1 truncate">{c.concepto}</span>
                                    <span className="shrink-0 text-xs text-muted-foreground">{cop(saldoDe(c))}{c.estado === 'partial' ? ' · con abono' : ''}{c.estado === 'overdue' ? ' · vencido' : ''}</span>
                                </label>
                            ))}
                        </div>
                    ) : q.trim().length >= 2 ? (
                        <p className="text-xs text-muted-foreground">No hay cobros abiertos con ese texto.</p>
                    ) : null}
                    {elegidos.length > 0 && (
                        <div className="rounded border bg-muted/40 p-2 text-sm" data-testid="pc-marcados">
                            <ul className="space-y-1" data-testid="pc-reparto-lista">
                                {elegidos.map((c, i) => (
                                    <li key={c.id} className="flex items-center gap-1" data-testid={`pc-reparto-${c.id}`}>
                                        <span className="min-w-0 flex-1 truncate">{c.concepto}<span className="ml-1 text-xs text-muted-foreground">(saldo {cop(saldoDe(c))})</span></span>
                                        <Input type="number" min={0} max={saldoDe(c)} step={1000} className="h-8 w-28 shrink-0 px-2 text-right"
                                            value={montos[c.id] ?? 0} onChange={(e) => editar(c.id, e.target.value)}
                                            aria-label={`Monto para ${c.concepto}`} data-testid={`pc-reparto-monto-${c.id}`} />
                                        <Button type="button" size="icon" variant="ghost" className="h-7 w-7" disabled={i === 0} onClick={() => mover(i, -1)} aria-label={`Subir ${c.concepto}`}><ArrowUp className="h-4 w-4" /></Button>
                                        <Button type="button" size="icon" variant="ghost" className="h-7 w-7" disabled={i === elegidos.length - 1} onClick={() => mover(i, 1)} aria-label={`Bajar ${c.concepto}`}><ArrowDown className="h-4 w-4" /></Button>
                                        <Button type="button" size="icon" variant="ghost" className="h-7 w-7" onClick={() => quitar(c.id)} aria-label={`Quitar ${c.concepto}`}><X className="h-4 w-4" /></Button>
                                    </li>
                                ))}
                            </ul>
                            <p className={`mt-1 border-t pt-1 font-medium ${!resumen.valido ? 'text-amber-700' : 'text-green-700'}`} data-testid="pc-reparto-contador">
                                {mezcla
                                    ? 'Son de personas distintas: marca solo los de una persona.'
                                    : resumen.excedeSaldo
                                        ? 'Un monto pasa del saldo de su cobro: bájalo.'
                                        : resumen.excedeComprobante
                                            ? `Repartido ${cop(resumen.repartido)} de ${cop(monto)}: te pasaste del comprobante.`
                                            : `Repartido ${cop(resumen.repartido)} de ${cop(monto)} · Sobrante ${cop(resumen.sobrante)}${resumen.sobrante > 0 ? ' → saldo a favor de la familia' : ''}`}
                            </p>
                        </div>
                    )}
                    {error && <p role="alert" className="rounded border border-red-300 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
                </div>
                <DialogFooter>
                    <Button variant="ghost" onClick={onClose} disabled={enviando}>Cancelar</Button>
                    <Button onClick={confirmar} disabled={!resumen.valido || enviando} data-testid="pc-reparto-confirmar">
                        {enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        {resumen.asignaciones.length > 1 ? `Repartir en ${resumen.asignaciones.length} cobros y dejar en revisión` : 'Aplicar y dejar en revisión'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

// ── Descartar ───────────────────────────────────────────────────────────────

// «Ya lo registré en Pagos» ya NO está aquí: descartar pierde el soporte del pago. Se vincula (ver VincularDialog).
const MOTIVOS_RAPIDOS = ['No es un pago de la escuela', 'Repetido (ya está aplicado)', 'Pago por fuera de la escuela'];

function DescartarDialog({ fila, onClose, onListo, onYaRegistrado }: { fila: FilaPorClasificar; onClose: () => void; onListo: () => void | Promise<void>; onYaRegistrado: () => void }) {
    const [motivo, setMotivo] = useState('');
    const [enviando, setEnviando] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const confirmar = async () => {
        setEnviando(true); setError(null);
        try {
            const { data, error: e } = await supabase.rpc('wa_comprobante_por_clasificar_descartar' as any, { p_id: fila.id, p_motivo: motivo.trim() });
            if (e) throw e;
            if (!(data as any)?.ok) throw new Error((data as any)?.codigo ?? 'no_se_pudo');
            await onListo();
        } catch (e: any) {
            setError(e?.message === 'ya_cerrado' ? 'Este comprobante ya estaba cerrado.' : 'No se pudo descartar. Intenta de nuevo.');
        } finally { setEnviando(false); }
    };

    return (
        <Dialog open onOpenChange={(o) => !o && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Descartar comprobante</DialogTitle>
                    <DialogDescription>{cop(Number(fila.monto))}{fila.referencia ? ` · ref. ${fila.referencia}` : ''}. No toca ningún pago; queda el motivo.</DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    <div className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="pc-ya-registrado">
                        <b>¿Ya lo registraste en Pagos?</b> No lo descartes: así el pago se queda sin su comprobante.
                        <div className="mt-1"><Button type="button" size="sm" onClick={onYaRegistrado}>Vincular el comprobante al pago</Button></div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {MOTIVOS_RAPIDOS.map((m) => <Button key={m} type="button" size="sm" variant="outline" onClick={() => setMotivo(m)}>{m}</Button>)}
                    </div>
                    <Label htmlFor="pc-motivo">Motivo</Label>
                    <Textarea id="pc-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} maxLength={200} />
                    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                </div>
                <DialogFooter>
                    <Button variant="ghost" onClick={onClose} disabled={enviando}>Cancelar</Button>
                    <Button variant="destructive" onClick={confirmar} disabled={motivo.trim().length < 3 || enviando}>
                        {enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Descartar
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

// ── Vincular el comprobante a pagos YA registrados ──────────────────────────

/** Errores de «Vincular soporte». */
export function explicarErrorDeVincular(e: { error?: string; suma?: number; monto?: number; diferencia?: number }): string {
    switch (e.error) {
        case 'suma_no_cuadra': {
            const dif = Number(e.diferencia ?? 0);
            return `Los pagos marcados suman ${cop(Number(e.suma ?? 0))} y el comprobante es de ${cop(Number(e.monto ?? 0))}`
                + (dif > 0 ? ` (faltan ${cop(dif)}: marca el pago que falta).` : ` (sobran ${cop(-dif)}: quita algún pago).`);
        }
        case 'ya_tiene_soporte': return 'Uno de esos pagos ya tiene un soporte. No se reemplaza: elige otro.';
        case 'varios_duenos': return 'Los pagos tienen que ser de la misma persona.';
        case 'pago_no_registrado': return 'Solo se vincula a pagos ya registrados. Para un cobro abierto usa «Aplicar a un cobro».';
        case 'pago_cambio': return 'Un pago cambió mientras se vinculaba. No se guardó nada: reintenta.';
        case 'ya_cerrada': return 'Este comprobante ya quedó aplicado a un cobro.';
        case 'sin_archivo': return 'Este comprobante no tiene archivo guardado.';
        default: return 'No se pudo vincular. Intenta de nuevo.';
    }
}

function VincularDialog({ schoolId, fila, onClose, onListo }: {
    schoolId: string; fila: { id: string; monto: number; referencia: string | null; archivo_url: string | null };
    onClose: () => void; onListo: () => void | Promise<void>;
}) {
    const [q, setQ] = useState('');
    const [resultados, setResultados] = useState<PagoRegistrado[]>([]);
    const [elegidos, setElegidos] = useState<PagoRegistrado[]>([]);
    const [forzar, setForzar] = useState(false);
    const [enviando, setEnviando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const temporizador = useRef<ReturnType<typeof setTimeout>>();
    const monto = Number(fila.monto);

    // Al abrir: los pagos de ESE valor. Después, por nombre o concepto.
    useEffect(() => {
        clearTimeout(temporizador.current);
        const consulta = q.trim().length >= 2 ? `q=${encodeURIComponent(q.trim())}` : `monto=${monto}`;
        temporizador.current = setTimeout(async () => {
            try {
                const r = await bffClient.get<{ resultados: PagoRegistrado[] }>(
                    `/api/v1/whatsapp/${schoolId}/por-clasificar/pagos-registrados?${consulta}`);
                setResultados(r?.resultados ?? []);
            } catch { setResultados([]); }
        }, 250);
        return () => clearTimeout(temporizador.current);
    }, [q, schoolId, monto]);

    const suma = elegidos.reduce((s, c) => s + c.pagado, 0);
    const diferencia = monto - suma;
    const cuadra = Math.abs(diferencia) <= 1;
    const estaElegido = (c: PagoRegistrado) => elegidos.some((e) => e.id === c.id);
    const alternar = (c: PagoRegistrado) => setElegidos((prev) => (prev.some((e) => e.id === c.id) ? prev.filter((e) => e.id !== c.id) : [...prev, c]));
    const duenos = new Set(elegidos.map((c) => c.dueno ?? c.id));
    const mezcla = elegidos.length > 1 && duenos.size > 1;
    const ocupado = elegidos.some((c) => c.tiene_soporte);
    const puede = elegidos.length > 0 && !mezcla && !ocupado && (cuadra || forzar);

    const confirmar = async () => {
        setEnviando(true); setError(null);
        try {
            await bffClient.post(`/api/v1/whatsapp/${schoolId}/por-clasificar/${fila.id}/vincular-soporte`,
                { payment_ids: elegidos.map((c) => c.id), ...(forzar && !cuadra ? { forzar: true } : {}) });
            await onListo();
        } catch (e: any) {
            setError(explicarErrorDeVincular(e?.body ?? e?.data ?? { error: e?.code ?? e?.message }));
        } finally { setEnviando(false); }
    };

    return (
        <Dialog open onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>Vincular el comprobante al pago</DialogTitle>
                    <DialogDescription>
                        Comprobante de {cop(monto)}{fila.referencia ? ` · ref. ${fila.referencia}` : ''}. Marca el pago (o los pagos) que cubre, mirando la imagen:
                        el pago conserva el soporte y la referencia. No cambia valores ni estados.
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    {fila.archivo_url && (
                        <a href={fila.archivo_url} target="_blank" rel="noreferrer" className="block">
                            <img src={fila.archivo_url} alt="Comprobante" className="max-h-40 rounded border object-contain" />
                        </a>
                    )}
                    <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Por nombre o concepto (si no, se listan los pagos de ${cop(monto)})`} aria-label="Buscar pago" />
                    {resultados.length > 0 ? (
                        <div className="max-h-52 space-y-1 overflow-auto rounded border p-1" role="group" aria-label="Pagos registrados">
                            {resultados.map((c) => (
                                <label key={c.id} className={`flex items-center gap-2 rounded px-2 py-1 text-sm ${c.tiene_soporte ? 'opacity-50' : 'cursor-pointer hover:bg-muted'}`}>
                                    <input type="checkbox" disabled={c.tiene_soporte} checked={estaElegido(c)} onChange={() => alternar(c)} aria-label={`${c.concepto} ${cop(c.pagado)}`} />
                                    <span className="min-w-0 flex-1 truncate">{c.concepto}</span>
                                    <span className="shrink-0 text-xs text-muted-foreground">{cop(c.pagado)}{c.fecha_pago ? ` · ${c.fecha_pago}` : ''}{c.tiene_soporte ? ' · ya tiene soporte' : ''}</span>
                                </label>
                            ))}
                        </div>
                    ) : (
                        <p className="text-xs text-muted-foreground">No hay pagos registrados con ese valor o texto. Busca por el nombre del deportista.</p>
                    )}
                    {elegidos.length > 0 && (
                        <div className="rounded border bg-muted/40 p-2 text-sm" data-testid="pv-marcados">
                            <p className={`font-medium ${mezcla || !cuadra ? 'text-amber-700' : 'text-green-700'}`}>
                                {mezcla ? 'Son de personas distintas: marca solo los de una persona.'
                                    : cuadra ? `Suman ${cop(suma)}: cuadra con el comprobante.`
                                    : diferencia > 0 ? `Suman ${cop(suma)}; faltan ${cop(diferencia)} para el comprobante.`
                                    : `Suman ${cop(suma)}; sobran ${cop(-diferencia)}.`}
                            </p>
                            {!cuadra && !mezcla && (
                                <label className="mt-1 flex items-center gap-2 text-xs">
                                    <input type="checkbox" checked={forzar} onChange={(e) => setForzar(e.target.checked)} />
                                    Lo revisé: este es el comprobante de ese pago aunque el valor no coincida.
                                </label>
                            )}
                        </div>
                    )}
                    {error && <p role="alert" className="rounded border border-red-300 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
                </div>
                <DialogFooter>
                    <Button variant="ghost" onClick={onClose} disabled={enviando}>Cancelar</Button>
                    <Button onClick={confirmar} disabled={!puede || enviando}>
                        {enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        {elegidos.length > 1 ? `Vincular a ${elegidos.length} pagos` : 'Vincular al pago'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

/** Los descartados como «ya registrado» cuyo pago no tiene el soporte: hay que vincularlos uno por uno. */
function SinSoporteCard({ filas, enPestana, onVincular }: {
    filas: FilaSinSoporte[]; enPestana: boolean; onVincular: (f: FilaSinSoporte) => void;
}) {
    return (
        <Card className={enPestana ? 'border-amber-400 bg-amber-50/20' : 'mb-4 border-amber-400 bg-amber-50/20'} data-testid="sin-soporte">
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
                    <FileText className="h-5 w-5 shrink-0 text-amber-600" />
                    Pagos registrados sin su comprobante
                    <Badge variant="secondary">{filas.length}</Badge>
                </CardTitle>
                <CardDescription>
                    Estos comprobantes se descartaron como «ya lo registré en Pagos», pero el pago quedó sin la imagen ni la referencia.
                    Vincula cada uno al pago que cubre para que el dinero quede respaldado. Mira la imagen antes de elegir.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
                {filas.map((f) => (
                    <div key={f.id} className="flex flex-col gap-3 rounded-lg border bg-background p-3 sm:flex-row sm:items-center" data-testid={`ss-${f.id}`}>
                        {f.archivo_url ? (
                            <a href={f.archivo_url} target="_blank" rel="noreferrer" aria-label="Ver comprobante" className="shrink-0">
                                <img src={f.archivo_url} alt="Comprobante" className="h-16 w-16 rounded border object-cover" loading="lazy" />
                            </a>
                        ) : (
                            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded border bg-muted"><FileText className="h-6 w-6 text-muted-foreground" /></div>
                        )}
                        <div className="min-w-0 flex-1 text-xs text-muted-foreground">
                            <div className="text-sm font-semibold text-foreground">{cop(Number(f.monto))}</div>
                            {(f.contacto_nombre || f.contacto) ? <span className="font-medium text-foreground">{f.contacto_nombre ?? f.contacto}</span> : null}
                            {f.referencia ? ` · ref. ${f.referencia}` : ''}{f.fecha_comprobante ? ` · ${f.fecha_comprobante}` : ''}{f.banco ? ` · ${f.banco}` : ''}
                        </div>
                        <Button size="sm" onClick={() => onVincular(f)}>Vincular al pago</Button>
                    </div>
                ))}
            </CardContent>
        </Card>
    );
}
