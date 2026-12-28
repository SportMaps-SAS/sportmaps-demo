/**
 * MetricasMeta — pestaña «Métricas de Meta» de WhatsApp (spec
 * docs/specs/community-manager-y-metricas-meta.md §3). La ven el admin y la
 * community manager; conectar, elegir cuentas y desconectar son solo del admin
 * (el BFF lo dice en `puede_administrar` y es el gate real).
 *
 * Contrato: bff/src/routes/meta.routes.ts (base /api/v1/meta). Modelo puro y
 * textos: ./metaModelo.ts.
 *
 * D-CM4: ningún monto recaudado. Del embudo solo se muestran conteos; la única
 * plata en pantalla es el gasto en anuncios y los costos que salen de él.
 *
 * Gráficas (skill dataviz): una sola serie por gráfica y un solo eje (gasto y
 * conversaciones van en dos gráficas, nunca doble eje). Color: el slot 1 de la
 * paleta categórica validada (mismo azul de Metricas.tsx, validado en claro y
 * oscuro). Barras finas con punta redondeada, tooltip por barra y tabla.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { bffClient } from '@/lib/api/bffClient';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { AlertTriangle, CheckCircle2, ExternalLink, Info, Instagram, Loader2, Megaphone, RefreshCw, Unplug } from 'lucide-react';
import {
    ESTADOS_A_RECONECTAR, avisoDeRetorno, diaCorto, embudoPorCampana, errorDeRango, fechaHoraBogota, formatoDinero,
    formatoNumero, formatoPct, formatoVariacion, hayDatos, horaBogota, rangoDePreset, textoDeError,
    type EstadoMeta, type MetricasMeta as Metricas, type OpcionesMeta, type Preset,
} from './metaModelo';

const BASE = '/api/v1/meta';

type Aviso = { tono: 'ok' | 'info' | 'error'; texto: string; conectar?: boolean };

const codigoDe = (e: any): string | undefined => e?.body?.code;

// ─── Piezas chicas ──────────────────────────────────────────────────────────

function Kpi({ titulo, valor, detalle }: { titulo: string; valor: string; detalle?: string | null }) {
    return (
        <Card>
            <CardHeader className="p-4 pb-1">
                <CardDescription className="text-xs leading-tight">{titulo}</CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-0">
                <div className="text-xl md:text-2xl font-bold tabular-nums break-words">{valor}</div>
                {detalle && <p className="text-xs text-muted-foreground leading-snug mt-0.5">{detalle}</p>}
            </CardContent>
        </Card>
    );
}

function CajaAviso({ aviso, children }: { aviso: Aviso; children?: React.ReactNode }) {
    const estilo = aviso.tono === 'ok'
        ? 'border-green-300 bg-green-50 dark:bg-green-950/20'
        : aviso.tono === 'error' ? 'border-amber-300 bg-amber-50 dark:bg-amber-950/20' : 'border-sky-300 bg-sky-50 dark:bg-sky-950/20';
    const Icono = aviso.tono === 'ok' ? CheckCircle2 : aviso.tono === 'error' ? AlertTriangle : Info;
    return (
        <Card className={estilo} role="status" data-testid="meta-aviso">
            <CardContent className="pt-6 flex flex-col gap-3 sm:flex-row sm:items-center text-sm">
                <Icono className="h-5 w-5 shrink-0" />
                <p className="flex-1">{aviso.texto}</p>
                {children}
            </CardContent>
        </Card>
    );
}

/**
 * Una serie por día, en barras finas. Color: slot 1 validado (#2a78d6 claro /
 * #3987e5 oscuro). El título de la tarjeta nombra la serie: sin leyenda.
 */
function GraficaDiaria({ titulo, descripcion, datos, formato, testId }: {
    titulo: string; descripcion?: string; datos: { fecha: string; valor: number }[];
    formato: (v: number) => string; testId: string;
}) {
    return (
        <Card data-testid={testId}>
            <CardHeader className="p-4 pb-2">
                <CardTitle className="text-base">{titulo}</CardTitle>
                {descripcion && <CardDescription>{descripcion}</CardDescription>}
            </CardHeader>
            <CardContent className="p-2 pt-0 sm:p-4 sm:pt-0">
                <div className="h-52 w-full [--meta-serie:#2a78d6] dark:[--meta-serie:#3987e5]">
                    <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={datos} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap={2}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-muted" />
                            <XAxis dataKey="fecha" tickFormatter={diaCorto} tick={{ fontSize: 11 }} minTickGap={16}
                                className="fill-muted-foreground" />
                            <YAxis tick={{ fontSize: 11 }} width={56} tickFormatter={(v: number) => formato(v)} allowDecimals={false} />
                            <Tooltip labelFormatter={(d: string) => diaCorto(d)} formatter={(v: number) => [formato(v), titulo]}
                                cursor={{ fillOpacity: 0.08 }} contentStyle={{ fontSize: 12 }} />
                            <Bar dataKey="valor" name={titulo} fill="var(--meta-serie)" radius={[4, 4, 0, 0]} maxBarSize={18} />
                        </BarChart>
                    </ResponsiveContainer>
                </div>
                <details className="mt-2 px-2 text-sm">
                    <summary className="cursor-pointer text-muted-foreground">Ver tabla</summary>
                    <div className="mt-2 max-h-60 overflow-auto">
                        <table className="w-full text-xs tabular-nums">
                            <thead className="text-muted-foreground">
                                <tr><th className="text-left py-1">Día</th><th className="text-right">{titulo}</th></tr>
                            </thead>
                            <tbody>
                                {datos.map((d) => (
                                    <tr key={d.fecha} className="border-t">
                                        <td className="py-1">{diaCorto(d.fecha)}</td>
                                        <td className="text-right">{formato(d.valor)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </details>
            </CardContent>
        </Card>
    );
}

// ─── Componente ─────────────────────────────────────────────────────────────

export function MetricasMeta({ schoolId }: { schoolId: string }) {
    const { toast } = useToast();
    const [searchParams, setSearchParams] = useSearchParams();

    const [estado, setEstado] = useState<EstadoMeta | null>(null);
    const [errorEstado, setErrorEstado] = useState<string | null>(null);
    const [metricas, setMetricas] = useState<Metricas | null>(null);
    const [cargandoMetricas, setCargandoMetricas] = useState(false);
    const [avisoMetricas, setAvisoMetricas] = useState<Aviso | null>(null);
    const [avisoRetorno, setAvisoRetorno] = useState<Aviso | null>(null);
    const [avisoAccion, setAvisoAccion] = useState<Aviso | null>(null);
    const [ocupado, setOcupado] = useState<null | 'conectar' | 'desconectar' | 'sincronizar' | 'seleccion'>(null);
    const [bloqueadoHasta, setBloqueadoHasta] = useState<string | null>(null);

    const [preset, setPreset] = useState<Preset>('30d');
    const [personalizado, setPersonalizado] = useState(() => rangoDePreset('30d'));
    const rango = useMemo(() => (preset === 'personalizado' ? personalizado : rangoDePreset(preset)), [preset, personalizado]);
    const errorRango = preset === 'personalizado' ? errorDeRango(rango.desde, rango.hasta) : null;

    // ── Vuelta de Meta: ?meta=ok|elegir|error&motivo=… → aviso, y se limpia la URL.
    const retornoLeido = useRef(false);
    useEffect(() => {
        if (retornoLeido.current) return;
        const meta = searchParams.get('meta');
        if (!meta) return;
        retornoLeido.current = true;
        setAvisoRetorno(avisoDeRetorno(meta, searchParams.get('motivo')));
        const limpio = new URLSearchParams(searchParams);
        limpio.delete('meta');
        limpio.delete('motivo');
        setSearchParams(limpio, { replace: true });
    }, [searchParams, setSearchParams]);

    const cargarEstado = useCallback(async () => {
        try {
            const e = await bffClient.get<EstadoMeta>(`${BASE}/${schoolId}/estado`);
            setEstado(e);
            setErrorEstado(null);
            setBloqueadoHasta(e.sync_manual_disponible_en);
        } catch (e: any) {
            setErrorEstado(textoDeError(codigoDe(e)) ?? e?.message ?? 'No se pudo leer la conexión con Meta.');
        }
    }, [schoolId]);

    const cargarMetricas = useCallback(async () => {
        if (errorRango) return;
        setCargandoMetricas(true);
        try {
            const m = await bffClient.get<Metricas>(
                `${BASE}/${schoolId}/metricas?desde=${rango.desde}&hasta=${rango.hasta}`);
            setMetricas(m);
            setAvisoMetricas(null);
        } catch (e: any) {
            const code = codigoDe(e);
            setAvisoMetricas({ tono: 'error', texto: textoDeError(code) ?? 'No se pudieron cargar las métricas de Meta.', conectar: code === 'reconectar' });
        } finally {
            setCargandoMetricas(false);
        }
    }, [schoolId, rango.desde, rango.hasta, errorRango]);

    useEffect(() => { void cargarEstado(); }, [cargarEstado]);
    const conectada = estado?.conectada === true;
    useEffect(() => { if (conectada) void cargarMetricas(); }, [conectada, cargarMetricas]);

    // El botón «Actualizar ahora» se vuelve a habilitar solo, a la hora indicada.
    useEffect(() => {
        if (!bloqueadoHasta) return;
        const falta = Date.parse(bloqueadoHasta) - Date.now();
        if (!(falta > 0)) { setBloqueadoHasta(null); return; }
        const t = setTimeout(() => setBloqueadoHasta(null), Math.min(falta, 2_147_000_000));
        return () => clearTimeout(t);
    }, [bloqueadoHasta]);

    const conectar = async () => {
        setOcupado('conectar');
        try {
            const r = await bffClient.get<{ url: string }>(`${BASE}/${schoolId}/conectar`);
            window.location.assign(r.url);
        } catch (e: any) {
            setAvisoAccion({ tono: 'error', texto: textoDeError(codigoDe(e)) ?? e?.message ?? 'No se pudo abrir Meta.' });
            setOcupado(null);
        }
    };

    const desconectar = async () => {
        setOcupado('desconectar');
        try {
            await bffClient.delete(`${BASE}/${schoolId}`);
            toast({ title: 'Meta desconectada', description: 'Las métricas que ya llegaron se conservan.' });
            setMetricas(null);
            await cargarEstado();
        } catch (e: any) {
            toast({ title: 'No se pudo desconectar', description: e?.message, variant: 'destructive' });
        } finally {
            setOcupado(null);
        }
    };

    const sincronizar = async () => {
        setOcupado('sincronizar');
        try {
            await bffClient.post(`${BASE}/${schoolId}/sincronizar`, {});
            toast({ title: 'Datos actualizados', description: 'Ya ves lo último que mandó Meta.' });
            setAvisoAccion(null);
            await Promise.all([cargarEstado(), cargarMetricas()]);
        } catch (e: any) {
            const code = codigoDe(e);
            if (e?.status === 429 && code === 'espera') {
                const hasta = e?.body?.reintentar_en as string | undefined;
                if (hasta) setBloqueadoHasta(hasta);
                setAvisoAccion({ tono: 'info', texto: hasta ? `Podrás actualizar de nuevo a las ${horaBogota(hasta)}.` : 'Espera un rato antes de actualizar de nuevo.' });
            } else {
                setAvisoAccion({ tono: 'error', texto: textoDeError(code) ?? 'No se pudo actualizar.', conectar: code === 'reconectar' });
                if (code === 'reconectar') void cargarEstado();
            }
        } finally {
            setOcupado(null);
        }
    };

    // ─── Render ─────────────────────────────────────────────────────────────

    if (errorEstado) {
        return <CajaAviso aviso={{ tono: 'error', texto: errorEstado }}>
            <Button variant="outline" size="sm" onClick={() => void cargarEstado()}>Reintentar</Button>
        </CajaAviso>;
    }
    if (!estado) {
        return <div className="space-y-3" data-testid="meta-cargando"><Skeleton className="h-24 w-full" /><Skeleton className="h-48 w-full" /></div>;
    }

    const admin = estado.puede_administrar;
    const botonConectar = (texto = 'Conectar con Meta') => (
        <Button onClick={() => void conectar()} disabled={ocupado !== null} className="shrink-0">
            {ocupado === 'conectar' && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {texto}
        </Button>
    );

    const avisos = (
        <>
            {avisoRetorno && <CajaAviso aviso={avisoRetorno} />}
            {avisoAccion && (
                <CajaAviso aviso={avisoAccion}>
                    {avisoAccion.conectar && admin && estado.configurado && botonConectar('Volver a conectar')}
                </CajaAviso>
            )}
        </>
    );

    // 1) Meta no habilitada en SportMaps: sin botón.
    if (!estado.configurado && !conectada) {
        return (
            <div className="space-y-4">
                {avisos}
                <CajaAviso aviso={{ tono: 'info', texto: 'La conexión con Meta todavía no está habilitada en SportMaps.' }} />
            </div>
        );
    }

    // 2) Venció o la revocaron.
    if (ESTADOS_A_RECONECTAR.has(estado.estado)) {
        return (
            <div className="space-y-4">
                {avisos}
                <CajaAviso aviso={{ tono: 'error', texto: 'La conexión con Meta venció. Un administrador debe volver a conectarla.' }}>
                    {admin && estado.configurado && botonConectar('Volver a conectar')}
                </CajaAviso>
            </div>
        );
    }

    // 3) Conectó pero falta elegir cuentas.
    if (estado.debe_elegir) {
        return (
            <div className="space-y-4">
                {avisos}
                {admin
                    ? <SelectorDeCuentas schoolId={schoolId} onListo={(e) => { setEstado(e); setAvisoRetorno(null); }}
                        ocupado={ocupado === 'seleccion'} setOcupado={(v) => setOcupado(v ? 'seleccion' : null)} />
                    : <CajaAviso aviso={{ tono: 'info', texto: 'Un administrador está terminando de elegir las cuentas de Meta de la escuela.' }} />}
            </div>
        );
    }

    // 4) Sin conexión (nunca, desconectada o sin cuentas).
    if (!conectada) {
        const sinCuentas = estado.estado === 'error' && (estado.ultimo_error ?? '').startsWith('sin_cuentas');
        return (
            <div className="space-y-4">
                {avisos}
                <Card data-testid="meta-sin-conexion">
                    <CardHeader>
                        <CardTitle className="text-base flex items-center gap-2"><Megaphone className="h-4 w-4" /> Métricas de Meta</CardTitle>
                        <CardDescription>
                            Gasto, alcance y conversaciones de tus anuncios, y cómo le va a tu Instagram, en un solo lugar.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                        {sinCuentas && (
                            <p className="text-amber-700">
                                La última vez Meta no mostró ninguna cuenta publicitaria ni Instagram. Revisa que tu usuario de
                                Facebook tenga acceso a ellas.
                            </p>
                        )}
                        {admin ? (
                            <>
                                <p className="text-muted-foreground">
                                    Te pedimos acceso de <strong>solo lectura</strong> a tus <strong>anuncios</strong> y a tu{' '}
                                    <strong>Instagram</strong>. SportMaps no publica, no edita ni gasta nada en tu nombre.
                                </p>
                                {botonConectar()}
                            </>
                        ) : (
                            <p className="text-muted-foreground">Pídele a un administrador que conecte la cuenta de Meta.</p>
                        )}
                    </CardContent>
                </Card>
            </div>
        );
    }

    // 5) Conectada: tablero.
    const moneda = metricas?.anuncios.totales.moneda ?? estado.cuenta_publicitaria?.moneda ?? 'COP';
    const ultimoSync = metricas?.ultimo_sync ?? estado.ultimo_sync;
    const syncBloqueado = !!bloqueadoHasta && Date.parse(bloqueadoHasta) > Date.now();

    return (
        <div className="space-y-4 md:space-y-6">
            {avisos}

            {/* Estado de la conexión */}
            <Card data-testid="meta-conectada">
                <CardContent className="pt-6 flex flex-col gap-3 sm:flex-row sm:items-center text-sm">
                    <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />
                    <div className="flex-1 min-w-0">
                        <p className="font-medium">Meta conectada</p>
                        <p className="text-muted-foreground break-words">
                            {[
                                estado.cuenta_publicitaria && `Anuncios: ${estado.cuenta_publicitaria.nombre ?? estado.cuenta_publicitaria.id}`,
                                estado.instagram && `Instagram: @${estado.instagram.usuario ?? estado.instagram.id}`,
                            ].filter(Boolean).join(' · ') || 'Sin cuentas elegidas'}
                        </p>
                    </div>
                    {admin && (
                        <AlertDialog>
                            <AlertDialogTrigger asChild>
                                <Button variant="outline" size="sm" disabled={ocupado !== null} className="shrink-0">
                                    <Unplug className="h-4 w-4 mr-1" /> Desconectar
                                </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                                <AlertDialogHeader>
                                    <AlertDialogTitle>¿Desconectar Meta?</AlertDialogTitle>
                                    <AlertDialogDescription>
                                        SportMaps deja de traer datos nuevos de tus anuncios e Instagram. Lo que ya llegó se
                                        conserva. Puedes volver a conectar cuando quieras.
                                    </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                    <AlertDialogCancel>Cancelar</AlertDialogCancel>
                                    <AlertDialogAction onClick={() => void desconectar()}>Desconectar</AlertDialogAction>
                                </AlertDialogFooter>
                            </AlertDialogContent>
                        </AlertDialog>
                    )}
                </CardContent>
            </Card>

            {/* Rango */}
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end" data-testid="meta-rango">
                <div className="flex flex-wrap gap-2">
                    {([['7d', '7 días'], ['30d', '30 días'], ['mes', 'Este mes'], ['personalizado', 'Personalizado']] as const).map(([p, t]) => (
                        <Button key={p} size="sm" variant={preset === p ? 'default' : 'outline'} onClick={() => setPreset(p)}>{t}</Button>
                    ))}
                </div>
                {preset === 'personalizado' && (
                    <div className="flex flex-wrap items-end gap-2">
                        <div>
                            <Label htmlFor="meta-desde" className="text-xs">Desde</Label>
                            <Input id="meta-desde" type="date" className="h-9 w-40" value={personalizado.desde}
                                onChange={(e) => setPersonalizado((r) => ({ ...r, desde: e.target.value }))} />
                        </div>
                        <div>
                            <Label htmlFor="meta-hasta" className="text-xs">Hasta</Label>
                            <Input id="meta-hasta" type="date" className="h-9 w-40" value={personalizado.hasta}
                                onChange={(e) => setPersonalizado((r) => ({ ...r, hasta: e.target.value }))} />
                        </div>
                    </div>
                )}
                {errorRango && <p className="text-xs text-destructive">{errorRango}</p>}
            </div>

            {avisoMetricas && (
                <CajaAviso aviso={avisoMetricas}>
                    {avisoMetricas.conectar && admin && estado.configurado && botonConectar('Volver a conectar')}
                </CajaAviso>
            )}

            {cargandoMetricas && !metricas && (
                <div className="space-y-3" data-testid="meta-cargando"><Skeleton className="h-24 w-full" /><Skeleton className="h-48 w-full" /></div>
            )}

            {metricas && !hayDatos(metricas) && (
                <Card data-testid="meta-vacio">
                    <CardContent className="pt-6 text-sm text-muted-foreground">
                        Todavía no hay datos de este periodo. Los datos llegan una vez al día; usa <strong>Actualizar ahora</strong> si
                        no quieres esperar.
                    </CardContent>
                </Card>
            )}

            {metricas && hayDatos(metricas) && <Tablero m={metricas} moneda={moneda} />}

            {/* Pie */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-sm" data-testid="meta-pie">
                <p className="text-muted-foreground">
                    {ultimoSync ? `Última actualización: ${fechaHoraBogota(ultimoSync)}` : 'Todavía no hay una primera actualización.'}
                    {syncBloqueado && bloqueadoHasta && ` · Podrás actualizar de nuevo a las ${horaBogota(bloqueadoHasta)}.`}
                </p>
                <Button variant="outline" size="sm" onClick={() => void sincronizar()}
                    disabled={ocupado !== null || syncBloqueado || !estado.configurado}>
                    <RefreshCw className={`h-4 w-4 mr-1 ${ocupado === 'sincronizar' ? 'animate-spin' : ''}`} /> Actualizar ahora
                </Button>
            </div>
        </div>
    );
}

// ─── Selector de cuentas (admin, estado «pendiente») ────────────────────────

function SelectorDeCuentas({ schoolId, onListo, ocupado, setOcupado }: {
    schoolId: string; onListo: (e: EstadoMeta) => void; ocupado: boolean; setOcupado: (v: boolean) => void;
}) {
    const { toast } = useToast();
    const [opciones, setOpciones] = useState<OpcionesMeta | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cuenta, setCuenta] = useState('');
    const [ig, setIg] = useState('');

    useEffect(() => {
        let vivo = true;
        bffClient.get<OpcionesMeta>(`${BASE}/${schoolId}/opciones`)
            .then((o) => {
                if (!vivo) return;
                setOpciones(o);
                if (o.cuentas_publicitarias.length === 1) setCuenta(o.cuentas_publicitarias[0].id);
                if (o.instagram.length === 1) setIg(o.instagram[0].id);
            })
            .catch((e: any) => { if (vivo) setError(textoDeError(codigoDe(e)) ?? 'No se pudieron traer tus cuentas de Meta.'); });
        return () => { vivo = false; };
    }, [schoolId]);

    const guardar = async () => {
        setOcupado(true);
        try {
            const elegido = opciones?.instagram.find((x) => x.id === ig);
            const e = await bffClient.post<EstadoMeta & { sync?: string }>(`${BASE}/${schoolId}/seleccion`, {
                ad_account_id: cuenta || undefined,
                ig_user_id: ig || undefined,
                page_id: elegido?.page_id || undefined,
            });
            toast({ title: 'Cuentas guardadas', description: 'Estamos trayendo los datos: tarda unos minutos.' });
            onListo(e);
        } catch (e: any) {
            toast({ title: 'No se pudo guardar', description: textoDeError(codigoDe(e)) ?? e?.message, variant: 'destructive' });
        } finally {
            setOcupado(false);
        }
    };

    if (error) return <CajaAviso aviso={{ tono: 'error', texto: error }} />;
    if (!opciones) return <Skeleton className="h-40 w-full" />;

    return (
        <Card data-testid="meta-selector">
            <CardHeader>
                <CardTitle className="text-base">Elige las cuentas de la escuela</CardTitle>
                <CardDescription>Tu usuario de Meta tiene acceso a varias. Elige las de esta escuela.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
                <div className="space-y-1">
                    <Label htmlFor="meta-cuenta">Cuenta publicitaria</Label>
                    <select id="meta-cuenta" className="w-full border rounded-md h-10 px-2 bg-background text-sm"
                        value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
                        <option value="">Ninguna</option>
                        {opciones.cuentas_publicitarias.map((c) => (
                            <option key={c.id} value={c.id}>{c.nombre ?? c.id}{c.moneda ? ` · ${c.moneda}` : ''}</option>
                        ))}
                    </select>
                </div>
                <div className="space-y-1">
                    <Label htmlFor="meta-ig">Instagram</Label>
                    <select id="meta-ig" className="w-full border rounded-md h-10 px-2 bg-background text-sm"
                        value={ig} onChange={(e) => setIg(e.target.value)}>
                        <option value="">Ninguno</option>
                        {opciones.instagram.map((x) => (
                            <option key={x.id} value={x.id}>@{x.usuario ?? x.id}{x.page_nombre ? ` · ${x.page_nombre}` : ''}</option>
                        ))}
                    </select>
                </div>
                <Button onClick={() => void guardar()} disabled={ocupado || (!cuenta && !ig)}>
                    {ocupado && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Guardar y traer datos
                </Button>
            </CardContent>
        </Card>
    );
}

// ─── Tablero ────────────────────────────────────────────────────────────────

function Tablero({ m, moneda }: { m: Metricas; moneda: string }) {
    const t = m.anuncios.totales;
    const dinero = (v: number | null) => formatoDinero(v, moneda);
    const embudo = m.anuncios.embudo_disponible;
    const porCampana = useMemo(() => embudoPorCampana(m.anuncios.por_campana, m.anuncios.por_anuncio), [m]);
    const ig = m.instagram;
    const hayAnuncios = m.anuncios.por_dia.length > 0 || m.anuncios.por_anuncio.length > 0;
    const hayIg = ig.por_dia.length > 0 || m.publicaciones.length > 0;

    return (
        <div className="space-y-4 md:space-y-6">
            {/* ── Anuncios ── */}
            <section className="space-y-3" data-testid="meta-anuncios">
                <h3 className="text-base font-semibold flex items-center gap-2"><Megaphone className="h-4 w-4" /> Anuncios</h3>
                {!hayAnuncios ? (
                    <p className="text-sm text-muted-foreground">Sin anuncios activos en este periodo.</p>
                ) : (
                    <>
                        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
                            <Kpi titulo="Gasto" valor={dinero(t.gasto)} />
                            <Kpi titulo="Alcance" valor={formatoNumero(t.alcance)} detalle="personas distintas" />
                            <Kpi titulo="Clics" valor={formatoNumero(t.clics)} />
                            <Kpi titulo="CTR" valor={formatoPct(t.ctr)} detalle="clics sobre impresiones" />
                            <Kpi titulo="Conversaciones" valor={formatoNumero(t.conversaciones)} detalle="chats que abrió el anuncio" />
                            <Kpi titulo="Costo por conversación" valor={dinero(t.costo_por_conversacion)} />
                        </div>

                        {m.anuncios.por_dia.length > 0 && (
                            <div className="grid gap-4 lg:grid-cols-2">
                                <GraficaDiaria titulo="Gasto por día" testId="meta-grafica-gasto"
                                    datos={m.anuncios.por_dia.map((d) => ({ fecha: d.fecha, valor: d.gasto }))} formato={dinero} />
                                <GraficaDiaria titulo="Conversaciones por día" testId="meta-grafica-conversaciones"
                                    datos={m.anuncios.por_dia.map((d) => ({ fecha: d.fecha, valor: d.conversaciones }))} formato={formatoNumero} />
                            </div>
                        )}

                        {!embudo && (
                            <p className="text-xs text-muted-foreground" data-testid="meta-sin-embudo">
                                El embudo de SportMaps (quién contestó, agendó, pagó y se matriculó) no está disponible para este
                                periodo; por eso no se muestran esas columnas.
                            </p>
                        )}

                        <TablaCampanas campanas={m.anuncios.por_campana} embudo={embudo ? porCampana : null} dinero={dinero} />
                        <TablaAnuncios anuncios={m.anuncios.por_anuncio} embudo={embudo} dinero={dinero} />
                    </>
                )}
            </section>

            {/* ── Instagram ── */}
            <section className="space-y-3" data-testid="meta-instagram">
                <h3 className="text-base font-semibold flex items-center gap-2"><Instagram className="h-4 w-4" /> Instagram</h3>
                {!hayIg ? (
                    <p className="text-sm text-muted-foreground">Sin datos de Instagram en este periodo.</p>
                ) : (
                    <>
                        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                            <Kpi titulo="Seguidores" valor={formatoNumero(ig.resumen.seguidores)}
                                detalle={formatoVariacion(ig.resumen.variacion_seguidores)} />
                            <Kpi titulo="Alcance" valor={formatoNumero(ig.resumen.alcance)} />
                            <Kpi titulo="Vistas" valor={formatoNumero(ig.resumen.vistas)} />
                            <Kpi titulo="Interacciones" valor={formatoNumero(ig.resumen.interacciones)} />
                            <Kpi titulo="Visitas al perfil" valor={formatoNumero(ig.resumen.visitas_perfil)} />
                        </div>
                        {ig.por_dia.length > 0 && (
                            <GraficaDiaria titulo="Alcance de Instagram por día" testId="meta-grafica-ig"
                                datos={ig.por_dia.map((d) => ({ fecha: d.fecha, valor: d.alcance ?? 0 }))} formato={formatoNumero} />
                        )}
                        {m.publicaciones.length > 0 && <TopPublicaciones publicaciones={m.publicaciones} />}
                    </>
                )}
            </section>
        </div>
    );
}

const th = 'px-2 py-2 text-right font-medium whitespace-nowrap';
const td = 'px-2 py-2 text-right whitespace-nowrap tabular-nums';

function TablaCampanas({ campanas, embudo, dinero }: {
    campanas: Metricas['anuncios']['por_campana'];
    embudo: ReturnType<typeof embudoPorCampana> | null;
    dinero: (v: number | null) => string;
}) {
    if (campanas.length === 0) return null;
    return (
        <Card>
            <CardHeader className="p-4 pb-2"><CardTitle className="text-base">Por campaña</CardTitle></CardHeader>
            <CardContent className="p-0 sm:p-2">
                <div className="overflow-x-auto" data-testid="meta-tabla-campanas">
                    <table className="w-full text-xs">
                        <thead className="text-muted-foreground">
                            <tr>
                                <th className="px-2 py-2 text-left font-medium sticky left-0 bg-card">Campaña</th>
                                <th className={th}>Gasto</th><th className={th}>Alcance</th><th className={th}>Clics</th>
                                <th className={th}>CTR</th><th className={th}>Conversaciones</th><th className={th}>Costo/conv.</th>
                                {embudo && <ColumnasEmbudo />}
                            </tr>
                        </thead>
                        <tbody>
                            {campanas.map((c) => {
                                const e = embudo?.get(c.campaign_id);
                                return (
                                    <tr key={c.campaign_id} className="border-t">
                                        <td className="px-2 py-2 sticky left-0 bg-card max-w-[12rem] truncate">{c.campaign_nombre ?? c.campaign_id}</td>
                                        <td className={td}>{dinero(c.gasto)}</td><td className={td}>{formatoNumero(c.alcance)}</td>
                                        <td className={td}>{formatoNumero(c.clics)}</td><td className={td}>{formatoPct(c.ctr)}</td>
                                        <td className={td}>{formatoNumero(c.conversaciones)}</td><td className={td}>{dinero(c.costo_por_conversacion)}</td>
                                        {embudo && <CeldasEmbudo e={e ?? null} dinero={dinero} />}
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </CardContent>
        </Card>
    );
}

function TablaAnuncios({ anuncios, embudo, dinero }: {
    anuncios: Metricas['anuncios']['por_anuncio']; embudo: boolean; dinero: (v: number | null) => string;
}) {
    if (anuncios.length === 0) return null;
    return (
        <Card>
            <CardHeader className="p-4 pb-2"><CardTitle className="text-base">Por anuncio</CardTitle></CardHeader>
            <CardContent className="p-0 sm:p-2">
                <div className="overflow-x-auto" data-testid="meta-tabla-anuncios">
                    <table className="w-full text-xs">
                        <thead className="text-muted-foreground">
                            <tr>
                                <th className="px-2 py-2 text-left font-medium sticky left-0 bg-card">Anuncio</th>
                                <th className={th}>Gasto</th><th className={th}>Alcance</th><th className={th}>Frecuencia</th>
                                <th className={th}>Clics</th><th className={th}>CTR</th><th className={th}>Conversaciones</th>
                                <th className={th}>Costo/conv.</th>
                                {embudo && <ColumnasEmbudo />}
                            </tr>
                        </thead>
                        <tbody>
                            {anuncios.map((a) => (
                                <tr key={a.ad_id} className="border-t">
                                    <td className="px-2 py-2 sticky left-0 bg-card max-w-[12rem]">
                                        <div className="truncate font-medium">{a.ad_nombre ?? a.ad_id}</div>
                                        {a.campaign_nombre && <div className="truncate text-muted-foreground">{a.campaign_nombre}</div>}
                                    </td>
                                    <td className={td}>{dinero(a.gasto)}</td><td className={td}>{formatoNumero(a.alcance)}</td>
                                    <td className={td}>{formatoNumero(a.frecuencia)}</td><td className={td}>{formatoNumero(a.clics)}</td>
                                    <td className={td}>{formatoPct(a.ctr)}</td><td className={td}>{formatoNumero(a.conversaciones)}</td>
                                    <td className={td}>{dinero(a.costo_por_conversacion)}</td>
                                    {embudo && <CeldasEmbudo e={a} dinero={dinero} />}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </CardContent>
        </Card>
    );
}

/** Columnas del embudo de SportMaps: SOLO conteos y costo por inscrito (D-CM4). */
function ColumnasEmbudo() {
    return (
        <>
            <th className={`${th} border-l`}>Chats en SportMaps</th><th className={th}>Contestaron</th>
            <th className={th}>Agendaron o separaron</th><th className={th}>Pagaron</th>
            <th className={th}>Matriculados</th><th className={th}>Costo por inscrito</th>
        </>
    );
}

function CeldasEmbudo({ e, dinero }: {
    e: { conversaciones_sportmaps: number | null; contestaron: number | null; separaron_o_agendaron: number | null;
        pagaron: number | null; matriculados: number | null; costo_por_inscrito: number | null } | null;
    dinero: (v: number | null) => string;
}) {
    return (
        <>
            <td className={`${td} border-l`}>{formatoNumero(e?.conversaciones_sportmaps)}</td>
            <td className={td}>{formatoNumero(e?.contestaron)}</td>
            <td className={td}>{formatoNumero(e?.separaron_o_agendaron)}</td>
            <td className={td}>{formatoNumero(e?.pagaron)}</td>
            <td className={td}>{formatoNumero(e?.matriculados)}</td>
            <td className={td}>{dinero(e?.costo_por_inscrito ?? null)}</td>
        </>
    );
}

function TopPublicaciones({ publicaciones }: { publicaciones: Metricas['publicaciones'] }) {
    return (
        <Card>
            <CardHeader className="p-4 pb-2">
                <CardTitle className="text-base">Publicaciones con más alcance</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0">
                <ul className="divide-y" data-testid="meta-publicaciones">
                    {publicaciones.map((p, i) => {
                        const texto = (p.texto ?? '').trim();
                        return (
                            <li key={p.media_id ?? p.permalink ?? i} className="flex gap-3 py-3">
                                {p.miniatura_url
                                    ? <img src={p.miniatura_url} alt="" loading="lazy" className="h-16 w-16 rounded object-cover shrink-0 bg-muted" />
                                    : <div className="h-16 w-16 rounded bg-muted shrink-0" />}
                                <div className="min-w-0 flex-1 text-sm">
                                    <p className="line-clamp-2 break-words">{texto ? (texto.length > 140 ? `${texto.slice(0, 140)}…` : texto) : 'Sin texto'}</p>
                                    <p className="text-xs text-muted-foreground mt-1 tabular-nums">
                                        {p.publicado_en ? `${fechaHoraBogota(p.publicado_en)} · ` : ''}
                                        Alcance {formatoNumero(p.alcance)} · Interacciones {formatoNumero(p.interacciones)}
                                    </p>
                                    {p.permalink && (
                                        <a href={p.permalink} target="_blank" rel="noopener noreferrer"
                                            className="text-xs text-primary inline-flex items-center gap-1 mt-1">
                                            Ver en Instagram <ExternalLink className="h-3 w-3" />
                                        </a>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </CardContent>
        </Card>
    );
}
