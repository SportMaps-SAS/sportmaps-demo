/**
 * «¿Quieres factura electrónica?» — Sí / No y, si sí, el formulario corto.
 *
 * UN solo componente para los dos lugares donde la familia lo responde:
 *   · /p/:token (sin login): guarda por el token (PUT /public/cobro/:token/factura).
 *   · Mis pagos (con sesión): guarda con la RPC factura_pagador_guardar_mio.
 * Quién guarda lo decide `onGuardar`; este componente solo pregunta y valida.
 *
 * En la página pública NO se precarga nada guardado (el enlace se puede
 * reenviar): se muestra solo el resumen enmascarado y, para cambiar, se
 * escribe de nuevo. En la app sí se precarga: son los datos de quien inició
 * sesión. Spec: docs/specs/factura-electronica-preferencia-y-datos-del-pagador.md
 *
 * Modo «por confirmar» (spec factura-electronica-precarga-y-confirmacion):
 * la escuela ya cargó datos (importación) y la familia no los ha confirmado.
 * Se muestran (enmascarados en el enlace, completos en la app) con «Sí, están
 * bien» / «Corregir» / «No quiero factura». Si falta el documento o el nombre,
 * se piden SOLO esos campos; lo demás ya lo tiene la escuela.
 */

import { useState } from 'react';
import { FileText, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { MunicipalitySelect, type MunicipalityValue } from '@/components/billing/MunicipalitySelect';
import {
    ETIQUETA_TIPO, TIPOS_DOCUMENTO, erroresDeDatos, errorDeDocumento, normalizarDocumento, esTipoDocumento, avisosDeDocumento,
    type DatoFaltante, type DatosFactura, type DatosFaltantes, type PreferenciaFactura,
    type ResultadoConfirmarFactura, type TipoDocumento,
} from '@/lib/facturaElectronica';

export interface PrecargaPorConfirmar {
    /** Líneas con lo que tiene la escuela (enmascaradas en la página pública). */
    lineas: string[];
    /** Lo que falta para poder facturar a nombre propio. Vacío = completo. */
    faltan: DatoFaltante[];
}

export interface FacturaElectronicaPreferenciaProps {
    preferencia: PreferenciaFactura;
    /** Línea con lo que ya hay guardado (enmascarado en la página pública). */
    resumenGuardado?: string | null;
    /** Precarga del formulario (solo en la app, con sesión). */
    iniciales?: Partial<DatosFactura> & { municipio?: MunicipalityValue | null };
    /** Guarda; devuelve el mensaje de error para mostrar, o null si salió bien. */
    onGuardar: (datos: DatosFactura) => Promise<string | null>;
    /** Abre directo el formulario (llegó desde el correo con #factura). */
    abrirFormulario?: boolean;
    /** Datos que la escuela precargó y la familia no ha confirmado. */
    porConfirmar?: PrecargaPorConfirmar | null;
    /** «Sí, están bien». */
    onConfirmar?: () => Promise<ResultadoConfirmarFactura>;
    /** Guarda SOLO lo que faltaba; devuelve el mensaje de error o null. */
    onCompletar?: (nuevo: DatosFaltantes) => Promise<string | null>;
}

type Campo = 'tipoDocumento' | 'numeroDocumento' | 'nombre' | 'correo';

export function FacturaElectronicaPreferencia({
    preferencia, resumenGuardado, iniciales, onGuardar, abrirFormulario,
    porConfirmar, onConfirmar, onCompletar,
}: FacturaElectronicaPreferenciaProps) {
    const enConfirmacion = !!porConfirmar && !!onConfirmar && !!onCompletar;
    const [editando, setEditando] = useState(!!abrirFormulario && preferencia !== 'quiere' && !enConfirmacion);
    const [guardando, setGuardando] = useState(false);
    const [mensaje, setMensaje] = useState<{ tono: 'ok' | 'error'; texto: string } | null>(null);
    const [errores, setErrores] = useState<Partial<Record<Campo, string>>>({});
    // Faltantes que devolvió el servidor al confirmar (puede saber más que el resumen).
    const [faltanServidor, setFaltanServidor] = useState<DatoFaltante[] | null>(null);

    const [tipo, setTipo] = useState<TipoDocumento>(esTipoDocumento(iniciales?.tipoDocumento) ? iniciales!.tipoDocumento as TipoDocumento : 'CC');
    const [numero, setNumero] = useState(iniciales?.numeroDocumento ?? '');
    const [nombre, setNombre] = useState(iniciales?.nombre ?? '');
    const [correo, setCorreo] = useState(iniciales?.correo ?? '');
    const [direccion, setDireccion] = useState(iniciales?.direccion ?? '');
    const [municipio, setMunicipio] = useState<MunicipalityValue | null>(iniciales?.municipio ?? null);

    // Campos del mini-formulario de faltantes: siempre vacíos (lo que falta
    // no está precargado, y en el enlace público no se precarga nada).
    const [tipoFalta, setTipoFalta] = useState<TipoDocumento>('CC');
    const [numeroFalta, setNumeroFalta] = useState('');
    const [nombreFalta, setNombreFalta] = useState('');

    const faltan = faltanServidor ?? porConfirmar?.faltan ?? [];

    const guardar = async (datos: DatosFactura) => {
        setMensaje(null);
        const e = erroresDeDatos(datos);
        setErrores(e);
        if (Object.keys(e).length > 0) return;
        setGuardando(true);
        try {
            const err = await onGuardar(datos);
            if (err) {
                setMensaje({ tono: 'error', texto: err });
            } else {
                setEditando(false);
                setMensaje({
                    tono: 'ok',
                    texto: datos.preferencia === 'quiere'
                        ? 'Listo: tus próximos pagos se facturan con estos datos.'
                        : 'Listo: no te pediremos datos de factura.',
                });
            }
        } finally {
            setGuardando(false);
        }
    };

    const confirmar = async () => {
        if (!onConfirmar) return;
        setMensaje(null);
        setGuardando(true);
        try {
            const r = await onConfirmar();
            if (r.ok) {
                setMensaje({ tono: 'ok', texto: 'Listo: tus próximos pagos se facturan con estos datos.' });
            } else if (r.faltan && r.faltan.length > 0) {
                setFaltanServidor(r.faltan);
                setMensaje({ tono: 'error', texto: 'Nos falta un dato para emitir la factura a tu nombre.' });
            } else {
                setMensaje({ tono: 'error', texto: r.error || 'No pudimos confirmar tus datos. Intenta de nuevo.' });
            }
        } finally {
            setGuardando(false);
        }
    };

    const completar = async (ev: React.FormEvent) => {
        ev.preventDefault();
        if (!onCompletar) return;
        setMensaje(null);
        const e: Partial<Record<Campo, string>> = {};
        const nuevo: DatosFaltantes = {};
        if (faltan.includes('documento')) {
            const n = normalizarDocumento(tipoFalta, numeroFalta);
            const err = errorDeDocumento(tipoFalta, n);
            if (err) e.numeroDocumento = err;
            nuevo.tipoDocumento = tipoFalta;
            nuevo.numeroDocumento = n;
        }
        if (faltan.includes('nombre')) {
            const n = nombreFalta.trim();
            if (n.length < 3 || n.length > 200) e.nombre = 'Escribe el nombre completo o la razón social.';
            nuevo.nombre = n;
        }
        setErrores(e);
        if (Object.keys(e).length > 0) return;
        setGuardando(true);
        try {
            const err = await onCompletar(nuevo);
            if (err) setMensaje({ tono: 'error', texto: err });
            else {
                setFaltanServidor(null);
                setMensaje({ tono: 'ok', texto: 'Listo: tus próximos pagos se facturan con estos datos.' });
            }
        } finally {
            setGuardando(false);
        }
    };

    const enviarFormulario = (ev: React.FormEvent) => {
        ev.preventDefault();
        void guardar({
            preferencia: 'quiere',
            tipoDocumento: tipo,
            numeroDocumento: normalizarDocumento(tipo, numero),
            nombre: nombre.trim(),
            correo: correo.trim() || null,
            direccion: direccion.trim() || null,
            ciudadDane: municipio?.code ?? null,
            departamento: municipio?.department ?? null,
        });
    };


    return (
        <div className="space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
                <FileText className="h-4 w-4" /> Factura electrónica
            </h2>

            {!editando && enConfirmacion && porConfirmar && (
                <>
                    <div className="space-y-1">
                        <p className="text-sm text-gray-700 dark:text-gray-300">La escuela ya tiene estos datos para tu factura:</p>
                        {porConfirmar.lineas.length > 0 ? (
                            <ul className="list-disc space-y-0.5 pl-5 text-sm text-gray-700 dark:text-gray-300">
                                {porConfirmar.lineas.map((l) => <li key={l}>{l}</li>)}
                            </ul>
                        ) : null}
                    </div>

                    {faltan.length > 0 ? (
                        <form onSubmit={completar} className="space-y-3" noValidate>
                            <p className="text-sm text-gray-700 dark:text-gray-300">
                                Para emitirla a tu nombre solo nos falta{' '}
                                {faltan.length === 2 ? 'tu documento y tu nombre' : faltan[0] === 'documento' ? 'tu documento' : 'tu nombre'}:
                            </p>
                            {faltan.includes('documento') && (
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <div className="space-y-1">
                                        <Label htmlFor="fe-falta-tipo">Tipo de documento</Label>
                                        <Select value={tipoFalta} onValueChange={(v) => setTipoFalta(v as TipoDocumento)}>
                                            <SelectTrigger id="fe-falta-tipo"><SelectValue /></SelectTrigger>
                                            <SelectContent>
                                                {TIPOS_DOCUMENTO.map((t) => <SelectItem key={t} value={t}>{ETIQUETA_TIPO[t]}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                    <div className="space-y-1">
                                        <Label htmlFor="fe-falta-numero">Número</Label>
                                        <Input id="fe-falta-numero" value={numeroFalta} onChange={(e) => setNumeroFalta(e.target.value)}
                                            inputMode={tipoFalta === 'CE' || tipoFalta === 'PASAPORTE' ? 'text' : 'numeric'}
                                            placeholder={tipoFalta === 'NIT' ? 'Sin dígito de verificación' : 'Sin puntos'} autoComplete="off" />
                                        {errores.numeroDocumento
                                            ? <p className="text-xs text-red-600">{errores.numeroDocumento}</p>
                                            : avisosDeDocumento(tipoFalta, numeroFalta).map((a) => (
                                                <p key={a.texto} className={a.tono === 'alerta' ? 'text-xs text-amber-700' : 'text-xs text-gray-500'}>{a.texto}</p>
                                            ))}
                                    </div>
                                </div>
                            )}
                            {faltan.includes('nombre') && (
                                <div className="space-y-1">
                                    <Label htmlFor="fe-falta-nombre">{faltan.includes('documento') && tipoFalta === 'NIT' ? 'Razón social' : 'Nombre completo'}</Label>
                                    <Input id="fe-falta-nombre" value={nombreFalta} onChange={(e) => setNombreFalta(e.target.value)} autoComplete="name" />
                                    {errores.nombre && <p className="text-xs text-red-600">{errores.nombre}</p>}
                                </div>
                            )}
                            <div className="flex flex-wrap gap-2">
                                <Button type="submit" size="sm" disabled={guardando}>
                                    {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Guardar datos
                                </Button>
                                <Button type="button" size="sm" variant="outline" disabled={guardando}
                                    onClick={() => { setMensaje(null); setErrores({}); setEditando(true); }}>
                                    Corregir todo
                                </Button>
                                <Button type="button" size="sm" variant="ghost" disabled={guardando}
                                    onClick={() => void guardar({ preferencia: 'no_quiere' })}>
                                    No quiero factura
                                </Button>
                            </div>
                        </form>
                    ) : (
                        <div className="flex flex-wrap gap-2">
                            <Button size="sm" disabled={guardando} onClick={() => void confirmar()}>
                                {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Sí, están bien
                            </Button>
                            <Button size="sm" variant="outline" disabled={guardando}
                                onClick={() => { setMensaje(null); setErrores({}); setEditando(true); }}>
                                Corregir
                            </Button>
                            <Button size="sm" variant="ghost" disabled={guardando}
                                onClick={() => void guardar({ preferencia: 'no_quiere' })}>
                                No quiero factura
                            </Button>
                        </div>
                    )}
                </>
            )}

            {!editando && !enConfirmacion && (
                <>
                    {preferencia === 'quiere' && (
                        <p className="text-sm text-gray-700 dark:text-gray-300">
                            Tus pagos se facturan a tu nombre{resumenGuardado ? ` (${resumenGuardado})` : ''}.
                        </p>
                    )}
                    {preferencia === 'no_quiere' && (
                        <p className="text-sm text-gray-700 dark:text-gray-300">Elegiste no recibir factura electrónica a tu nombre.</p>
                    )}
                    {preferencia === 'sin_respuesta' && (
                        <p className="text-sm text-gray-700 dark:text-gray-300">
                            ¿Quieres factura electrónica a tu nombre por tus pagos?
                            {resumenGuardado ? <span className="block text-xs text-gray-500">Tenemos {resumenGuardado}.</span> : null}
                        </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                        {preferencia !== 'quiere' ? (
                            <Button size="sm" onClick={() => { setMensaje(null); setEditando(true); }}>Sí, quiero factura</Button>
                        ) : (
                            <Button size="sm" variant="outline" onClick={() => { setMensaje(null); setEditando(true); }}>Actualizar datos</Button>
                        )}
                        {preferencia !== 'no_quiere' && (
                            <Button size="sm" variant="ghost" disabled={guardando}
                                onClick={() => void guardar({ preferencia: 'no_quiere' })}>
                                {preferencia === 'quiere' ? 'Ya no la necesito' : 'No, gracias'}
                            </Button>
                        )}
                    </div>
                </>
            )}

            {editando && (
                <form onSubmit={enviarFormulario} className="space-y-3" noValidate>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                            <Label htmlFor="fe-tipo">Tipo de documento</Label>
                            <Select value={tipo} onValueChange={(v) => setTipo(v as TipoDocumento)}>
                                <SelectTrigger id="fe-tipo"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    {TIPOS_DOCUMENTO.map((t) => <SelectItem key={t} value={t}>{ETIQUETA_TIPO[t]}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="fe-numero">Número</Label>
                            <Input id="fe-numero" value={numero} onChange={(e) => setNumero(e.target.value)}
                                inputMode={tipo === 'CE' || tipo === 'PASAPORTE' ? 'text' : 'numeric'}
                                placeholder={tipo === 'NIT' ? 'Sin dígito de verificación' : 'Sin puntos'} autoComplete="off" />
                            {errores.numeroDocumento
                                ? <p className="text-xs text-red-600">{errores.numeroDocumento}</p>
                                : avisosDeDocumento(tipo, numero).map((a) => (
                                    <p key={a.texto} className={a.tono === 'alerta' ? 'text-xs text-amber-700' : 'text-xs text-gray-500'}>{a.texto}</p>
                                ))}
                        </div>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="fe-nombre">{tipo === 'NIT' ? 'Razón social' : 'Nombre completo'}</Label>
                        <Input id="fe-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="name" />
                        {errores.nombre && <p className="text-xs text-red-600">{errores.nombre}</p>}
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="fe-correo">Correo para la factura</Label>
                        <Input id="fe-correo" type="email" value={correo} onChange={(e) => setCorreo(e.target.value)} autoComplete="email" />
                        {errores.correo && <p className="text-xs text-red-600">{errores.correo}</p>}
                    </div>
                    <div className="space-y-1">
                        <Label>Municipio <span className="font-normal text-gray-500">(opcional)</span></Label>
                        <MunicipalitySelect value={municipio} onChange={setMunicipio} />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="fe-dir">Dirección <span className="font-normal text-gray-500">(opcional)</span></Label>
                        <Input id="fe-dir" value={direccion} onChange={(e) => setDireccion(e.target.value)} autoComplete="street-address" />
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button type="submit" size="sm" disabled={guardando}>
                            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Guardar datos
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setEditando(false)} disabled={guardando}>Cancelar</Button>
                    </div>
                </form>
            )}

            {mensaje && (
                <p className={mensaje.tono === 'ok' ? 'text-sm text-green-700' : 'text-sm text-red-600'} role="status">{mensaje.texto}</p>
            )}
        </div>
    );
}
