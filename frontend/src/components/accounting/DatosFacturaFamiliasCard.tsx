/**
 * Contabilidad → Facturación electrónica → «Datos de factura de tus familias».
 *
 * Tablero de en qué va cada pagador (confirmó, por confirmar, no quiere…) y el
 * botón «Importar datos»: la escuela sube su planilla (.xlsx con varias hojas
 * o .csv), se mapean las columnas por encabezado, el BFF la casa con sus
 * pagadores en modo simulación (dryRun) y solo al «Aplicar» se escriben como
 * 'por_confirmar'. Nada se factura con esos datos hasta que la familia los
 * confirme o venza el plazo.
 *
 * Spec: docs/specs/factura-electronica-precarga-y-confirmacion.md
 */

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Upload, Users, CheckCircle2, AlertCircle } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
    invoicingApi, type ReportePrecargaFactura, type ResultadoPrecargaFactura,
} from '@/lib/api/invoicing';
import { BFFError } from '@/lib/api/bffClient';
import {
    filasDeHojas, leerHojas, MAX_FILAS_PRECARGA, type ArchivoLeido,
} from '@/lib/precargaFacturaArchivo';

const PLAZO_POR_DEFECTO = 10;

const MOTIVO_SIN_CASAR: Record<string, string> = {
    no_es_pagador_de_la_escuela: 'No coincide con ningún pagador con cobros en la escuela',
};

const ERROR_PRECARGA: Record<string, string> = {
    no_disponible: 'El servicio no está disponible en este momento. Intenta más tarde.',
    sin_permiso: 'No tienes permiso para cargar datos de esta escuela.',
};

export function DatosFacturaFamiliasCard({ schoolId }: { schoolId: string }) {
    const [abierto, setAbierto] = useState(false);
    const resumenQuery = useQuery({
        queryKey: ['einv-precarga-resumen', schoolId],
        enabled: !!schoolId,
        queryFn: () => invoicingApi.resumenDatosFactura(schoolId),
    });
    const r = resumenQuery.data;

    const cifras: Array<{ etiqueta: string; valor: number | undefined; ayuda?: string }> = [
        { etiqueta: 'Pagadores con cobros', valor: r?.pagadores },
        { etiqueta: 'Confirmaron sus datos', valor: r?.confirmados },
        { etiqueta: 'Por confirmar, datos completos', valor: r?.por_confirmar_completos, ayuda: 'Al vencer el plazo se factura a su nombre.' },
        { etiqueta: 'Por confirmar, les falta documento o nombre', valor: r?.por_confirmar_incompletos },
        { etiqueta: 'No quieren factura', valor: r?.no_quieren },
        { etiqueta: 'Sin respuesta', valor: r?.sin_respuesta },
    ];

    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div>
                    <CardTitle className="flex items-center gap-2">
                        <Users className="h-5 w-5 text-primary" /> Datos de factura de tus familias
                    </CardTitle>
                    <CardDescription>
                        Si ya tienes los datos de tus familias en una planilla, impórtalos: a cada familia se le
                        muestran para que los confirme y solo se le pide lo que falta.
                    </CardDescription>
                </div>
                <Button variant="outline" onClick={() => setAbierto(true)}>
                    <Upload className="mr-2 h-4 w-4" /> Importar datos
                </Button>
            </CardHeader>
            <CardContent>
                {resumenQuery.isLoading ? (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Loader2 className="h-4 w-4 animate-spin" /> Cargando…
                    </div>
                ) : resumenQuery.isError ? (
                    <p className="text-sm text-muted-foreground">No pudimos cargar el resumen.</p>
                ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        {cifras.map((c) => (
                            <div key={c.etiqueta} className="rounded-lg border px-3 py-2">
                                <p className="text-xl font-semibold">{c.valor ?? 0}</p>
                                <p className="text-xs text-muted-foreground">{c.etiqueta}</p>
                                {c.ayuda && <p className="text-[10px] text-muted-foreground">{c.ayuda}</p>}
                            </div>
                        ))}
                    </div>
                )}
            </CardContent>
            {abierto && (
                <ImportarDatosFacturaDialog schoolId={schoolId} open={abierto} onOpenChange={setAbierto} />
            )}
        </Card>
    );
}

function mensajeDeError(e: unknown): string {
    if (e instanceof BFFError) {
        const body = e.body as Partial<ReportePrecargaFactura> & { error?: string } | undefined;
        const code = body?.resultado?.error ?? body?.error;
        if (code && ERROR_PRECARGA[code]) return ERROR_PRECARGA[code];
        if (e.status === 403) return ERROR_PRECARGA.sin_permiso;
        if (code) return `No se pudo procesar (${code}).`;
    }
    return (e as Error)?.message || 'No se pudo procesar el archivo.';
}

function ImportarDatosFacturaDialog({
    schoolId, open, onOpenChange,
}: { schoolId: string; open: boolean; onOpenChange: (v: boolean) => void }) {
    const queryClient = useQueryClient();
    const [archivo, setArchivo] = useState<string | null>(null);
    const [leido, setLeido] = useState<ArchivoLeido | null>(null);
    const [reporte, setReporte] = useState<ReportePrecargaFactura | null>(null);
    const [resultado, setResultado] = useState<ResultadoPrecargaFactura | null>(null);
    const [plazo, setPlazo] = useState(String(PLAZO_POR_DEFECTO));
    const [incluirSinDatos, setIncluirSinDatos] = useState(true);
    const [trabajando, setTrabajando] = useState<null | 'leyendo' | 'simulando' | 'aplicando'>(null);
    const [error, setError] = useState<string | null>(null);

    const plazoNum = Number(plazo);
    const plazoValido = Number.isInteger(plazoNum) && plazoNum >= 1 && plazoNum <= 60;

    const simular = async (l: ArchivoLeido, incluir: boolean) => {
        setTrabajando('simulando');
        setError(null);
        setReporte(null);
        try {
            setReporte(await invoicingApi.precargarDatosFactura(schoolId, {
                filas: l.filas.map((f) => f.fila),
                dryRun: true,
                incluirSinDatos: incluir,
            }));
        } catch (e) {
            setError(mensajeDeError(e));
        } finally {
            setTrabajando(null);
        }
    };

    const elegirArchivo = async (file: File | undefined) => {
        if (!file) return;
        setArchivo(file.name);
        setLeido(null);
        setReporte(null);
        setResultado(null);
        setError(null);
        setTrabajando('leyendo');
        let l: ArchivoLeido;
        try {
            l = filasDeHojas(await leerHojas(file));
        } catch {
            setTrabajando(null);
            setError('No pudimos leer el archivo. Usa un .xlsx o un .csv.');
            return;
        }
        setTrabajando(null);
        if (l.filas.length === 0) {
            setError('No encontramos filas con datos de deportistas. Revisa que la primera fila tenga encabezados como «Nombre completo del deportista» o «Número de documento del deportista».');
            return;
        }
        if (l.filas.length > MAX_FILAS_PRECARGA) {
            setError(`El archivo tiene ${l.filas.length} filas; el máximo por carga es ${MAX_FILAS_PRECARGA}. Divídelo en varias cargas.`);
            return;
        }
        setLeido(l);
        await simular(l, incluirSinDatos);
    };

    const aplicar = async () => {
        if (!leido || !plazoValido) return;
        setTrabajando('aplicando');
        setError(null);
        try {
            const r = await invoicingApi.precargarDatosFactura(schoolId, {
                filas: leido.filas.map((f) => f.fila),
                dryRun: false,
                plazoDias: plazoNum,
                incluirSinDatos,
                origen: (archivo ?? 'archivo').slice(0, 120),
            });
            setReporte(r);
            setResultado(r.resultado ?? { ok: true });
            queryClient.invalidateQueries({ queryKey: ['einv-precarga-resumen', schoolId] });
        } catch (e) {
            setError(mensajeDeError(e));
        } finally {
            setTrabajando(null);
        }
    };

    const origenDe = (fila: number) => {
        const o = leido?.filas[fila - 1];
        return o ? `${o.hoja}, fila ${o.numero}` : `Fila ${fila}`;
    };

    return (
        <Dialog open={open} onOpenChange={(v) => { if (!trabajando) onOpenChange(v); }}>
            <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Importar datos de factura</DialogTitle>
                    <DialogDescription>
                        Sube tu planilla (.xlsx, con todas sus hojas, o .csv). Las columnas se reconocen por su
                        encabezado: documento y nombre completo del deportista, celular y correo del acudiente,
                        dirección y, si los tienes, tipo de documento, documento y nombre del acudiente o pagador.
                        Si el deportista tiene cédula, la factura va a su nombre.
                    </DialogDescription>
                </DialogHeader>

                <Alert>
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>
                        <strong>Nada se factura todavía.</strong> Los datos quedan «por confirmar»: cada familia
                        los ve y los confirma o corrige. Si no responde, al vencer el plazo se factura con lo
                        importado (si está completo). Los datos que una familia ya confirmó no se tocan.
                    </AlertDescription>
                </Alert>

                <div className="grid gap-4 py-2">
                    <div className="grid gap-2">
                        <Label htmlFor="precarga-archivo">Archivo</Label>
                        <Input
                            id="precarga-archivo"
                            type="file"
                            accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                            disabled={!!trabajando}
                            onChange={(e) => void elegirArchivo(e.target.files?.[0])}
                        />
                    </div>

                    <div className="flex items-start gap-2">
                        <Checkbox
                            id="precarga-incluir"
                            checked={incluirSinDatos}
                            disabled={!!trabajando || !!resultado}
                            onCheckedChange={(v) => {
                                const incluir = v === true;
                                setIncluirSinDatos(incluir);
                                if (leido) void simular(leido, incluir);
                            }}
                        />
                        <Label htmlFor="precarga-incluir" className="text-sm font-normal leading-snug">
                            Pedirles los datos también a los pagadores que no están en el archivo
                        </Label>
                    </div>

                    {trabajando && trabajando !== 'aplicando' && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            {trabajando === 'leyendo' ? 'Leyendo el archivo…' : 'Cruzando con tus pagadores…'}
                        </div>
                    )}

                    {error && (
                        <Alert variant="destructive">
                            <AlertCircle className="h-4 w-4" />
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    )}

                    {leido && (
                        <p className="text-xs text-muted-foreground">
                            {leido.filas.length} filas en {leido.hojasUsadas.length === 1 ? '1 hoja' : `${leido.hojasUsadas.length} hojas`}
                            {leido.hojasIgnoradas.length > 0 && ` · sin encabezado de deportista (no se usan): ${leido.hojasIgnoradas.join(', ')}`}
                        </p>
                    )}

                    {reporte && (
                        <div className="space-y-3 rounded-lg border p-3">
                            <p className="text-sm font-medium">{resultado ? 'Resultado' : 'Simulación (todavía no se guardó nada)'}</p>
                            <ul className="space-y-1 text-sm">
                                <li><strong>{reporte.casadas}</strong> de {reporte.filas} filas coinciden con un pagador de la escuela.</li>
                                <li><strong>{reporte.pagadores}</strong> pagadores quedarían «por confirmar».</li>
                                <li><strong>{reporte.pagadoresConDatosCompletos}</strong> con datos completos (documento y nombre): solo tienen que confirmar.</li>
                                <li><strong>{reporte.pagadores - reporte.pagadoresConDatosCompletos}</strong> sin documento o nombre: se les pedirá solo lo que falta.</li>
                                {reporte.pagadoresSinDatos > 0 && (
                                    <li className="text-muted-foreground">{reporte.pagadoresSinDatos} de ellos sin ningún dato en el archivo.</li>
                                )}
                            </ul>
                            {reporte.sinCasar.length > 0 && (
                                <div className="space-y-1">
                                    <p className="text-sm font-medium">{reporte.sinCasar.length} filas sin casar</p>
                                    <ul className="max-h-40 space-y-0.5 overflow-y-auto text-xs text-muted-foreground">
                                        {reporte.sinCasar.map((s) => (
                                            <li key={s.fila}>
                                                {origenDe(s.fila)}: {s.deportista || 'sin nombre'} — {MOTIVO_SIN_CASAR[s.motivo] ?? s.motivo}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                        </div>
                    )}

                    {resultado && (
                        <Alert>
                            <CheckCircle2 className="h-4 w-4" />
                            <AlertDescription>
                                Listo: {resultado.insertadas ?? 0} nuevos y {resultado.actualizadas ?? 0} actualizados.
                                {(resultado.respetadas ?? 0) > 0 && ` ${resultado.respetadas} ya habían respondido y no se tocaron.`}
                                {(resultado.invalidas ?? 0) > 0 && ` ${resultado.invalidas} filas no se pudieron guardar por datos inválidos.`}
                                {(resultado.doc_descartado ?? 0) > 0 && ` A ${resultado.doc_descartado} se les descartó el documento por no ser válido (se les pedirá).`}
                            </AlertDescription>
                        </Alert>
                    )}

                    {reporte && !resultado && (
                        <div className="grid gap-2 sm:max-w-xs">
                            <Label htmlFor="precarga-plazo">Plazo para confirmar (días)</Label>
                            <Input
                                id="precarga-plazo"
                                type="number"
                                min={1}
                                max={60}
                                value={plazo}
                                onChange={(e) => setPlazo(e.target.value)}
                            />
                            {!plazoValido && <p className="text-xs text-red-600">Entre 1 y 60 días.</p>}
                        </div>
                    )}
                </div>

                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)} disabled={!!trabajando}>
                        {resultado ? 'Cerrar' : 'Cancelar'}
                    </Button>
                    {!resultado && (
                        <Button onClick={() => void aplicar()} disabled={!reporte || !!trabajando || !plazoValido}>
                            {trabajando === 'aplicando' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Aplicar
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
