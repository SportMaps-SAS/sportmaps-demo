/**
 * Mis pagos → «Factura electrónica»: el acudiente (o el atleta adulto) dice si
 * quiere factura a su nombre y deja/actualiza los datos. Mismo componente que
 * /p/:token (FacturaElectronicaPreferencia); acá guarda con la RPC
 * factura_pagador_guardar_mio, que toma la identidad de auth.uid() (nunca de
 * un parámetro) y valida en SQL.
 *
 * Precarga: lo que ya dejó en payer_billing_profiles (RLS: solo su fila) y, si
 * no hay, el documento del checkout (profiles) — así no re-teclea nada.
 * Si la migración no está aplicada (tabla inexistente: 42P01 / PGRST205) la
 * tarjeta no aparece, por diseño. Cualquier otro error de la consulta (red,
 * permiso) se muestra con «Reintentar»: no se oculta en silencio.
 *
 * Por confirmar (importación de la escuela, spec
 * factura-electronica-precarga-y-confirmacion): se muestra la fila completa
 * (es la suya) con «Sí, están bien» → factura_pagador_confirmar_mio. Si falta
 * documento o nombre se piden solo esos y se guarda con guardar_mio, que
 * REEMPLAZA todos los campos: por eso se manda lo precargado + lo nuevo.
 */

import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { FacturaElectronicaPreferencia } from '@/components/billing/FacturaElectronicaPreferencia';
import type { MunicipalityValue } from '@/components/billing/MunicipalitySelect';
import {
    ETIQUETA_TIPO, esTipoDocumento, filtrarFaltantes,
    type DatosFactura, type DatosFaltantes, type PreferenciaFactura, type ResultadoConfirmarFactura,
} from '@/lib/facturaElectronica';

interface FilaPropia {
    preference: PreferenciaFactura | 'por_confirmar';
    document_type: string | null;
    document_number: string | null;
    legal_name: string | null;
    invoice_email: string | null;
    address: string | null;
    city_dane: string | null;
    department: string | null;
}

const MENSAJES: Record<string, string> = {
    tipo_documento_invalido: 'Elige el tipo de documento.',
    documento_invalido: 'Revisa el número de documento.',
    nombre_invalido: 'Escribe el nombre completo o la razón social.',
    correo_invalido: 'Revisa el correo electrónico.',
    municipio_invalido: 'Elige el municipio de la lista.',
    faltan_datos: 'Nos falta un dato para emitir la factura a tu nombre.',
};

const ERROR_GENERICO = 'No pudimos guardar tus datos. Intenta de nuevo.';
const ERROR_RED = 'No pudimos conectar. Revisa tu internet e intenta de nuevo.';
const ERROR_PERMISO = 'Tu sesión no tiene permiso para esto. Cierra sesión, vuelve a entrar e intenta de nuevo.';

type ErrorRpc = { code?: string; message?: string; status?: number } | null | undefined;

/** Distingue red / permiso / otro para no decir «intenta de nuevo» cuando no sirve. */
function mensajeDeErrorRpc(error: ErrorRpc, porDefecto: string): string {
    const code = String(error?.code ?? '');
    const msg = String(error?.message ?? '').toLowerCase();
    if (code === '42501' || code === 'PGRST301' || error?.status === 401 || error?.status === 403) return ERROR_PERMISO;
    if (!code && (msg.includes('fetch') || msg.includes('network') || msg.includes('failed to'))) return ERROR_RED;
    return porDefecto;
}

/** La tabla aún no existe en esta base (migración sin aplicar): ocultar es lo diseñado. */
function esTablaInexistente(error: ErrorRpc): boolean {
    const code = String(error?.code ?? '');
    return code === '42P01' || code === 'PGRST205' || code === 'PGRST200';
}

/** Lo que tiene la escuela, completo (es la fila del propio usuario). */
function lineasDe(f: FilaPropia): string[] {
    const l: string[] = [];
    if (f.document_number) {
        l.push(`${esTipoDocumento(f.document_type) ? ETIQUETA_TIPO[f.document_type] : 'Documento'} ${f.document_number}`);
    }
    if (f.legal_name) l.push(`A nombre de ${f.legal_name}`);
    if (f.invoice_email) l.push(`Correo ${f.invoice_email}`);
    if (f.address) l.push(`Dirección ${f.address}`);
    return l;
}

/** Espejo de factura_pagador_faltan: documento = tipo + número; nombre. */
function faltanDe(f: FilaPropia): Array<'documento' | 'nombre'> {
    const out: Array<'documento' | 'nombre'> = [];
    if (!esTipoDocumento(f.document_type) || !f.document_number) out.push('documento');
    if (!f.legal_name || f.legal_name.trim().length < 3) out.push('nombre');
    return out;
}

export function MiFacturaElectronicaCard() {
    const { user } = useAuth();
    const [estado, setEstado] = useState<'cargando' | 'oculto' | 'error' | 'listo'>('cargando');
    const [fila, setFila] = useState<FilaPropia | null>(null);
    const [iniciales, setIniciales] = useState<Partial<DatosFactura> & { municipio?: MunicipalityValue | null }>({});

    const cargar = useCallback(async () => {
        if (!user?.id) { setEstado('oculto'); return; }
        // La tabla todavía no está en los tipos generados de Supabase.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase as any)
            .from('payer_billing_profiles')
            .select('preference, document_type, document_number, legal_name, invoice_email, address, city_dane, department')
            .eq('profile_id', user.id)
            .maybeSingle();
        // Si ya hay datos en pantalla (recarga tras guardar/confirmar) un fallo no desmonta la tarjeta ni borra el «Listo…».
        if (error) { setEstado((previo) => esTablaInexistente(error) ? 'oculto' : previo === 'listo' ? 'listo' : 'error'); return; }
        const propia = (data ?? null) as FilaPropia | null;
        setFila(propia);

        const { data: perfil } = await supabase
            .from('profiles')
            .select('full_name, email, document_type, document_number, billing_address, billing_city_dane, billing_state_dane')
            .eq('id', user.id)
            .maybeSingle();
        const tipo = propia?.document_type ?? perfil?.document_type ?? null;
        // Un código DANE de 4 dígitos (p. ej. 5001) es el de 5 sin el cero inicial: se completa.
        const daneDelPerfil = /^\d{4,5}$/.test(String(perfil?.billing_city_dane ?? '')) ? String(perfil?.billing_city_dane).padStart(5, '0') : null;
        const ciudad = propia?.city_dane ?? daneDelPerfil;
        let municipio: MunicipalityValue | null = null;
        if (ciudad) {
            // El selector muestra nombre y departamento: se resuelve el código
            // contra el mismo catálogo diferido que usa MunicipalitySelect.
            try {
                const mod = await import('@/data/dane-municipios.json');
                const lista = (mod.default ?? mod) as Array<{ c: string; n: string; d: string }>;
                const m = lista.find((x) => x.c === ciudad);
                if (m) municipio = { code: m.c, name: m.n, department: m.d };
            } catch { /* sin catálogo: se pide de nuevo, no se pierde nada guardado */ }
        }
        setIniciales({
            tipoDocumento: esTipoDocumento(tipo) ? tipo : null,
            numeroDocumento: propia?.document_number ?? perfil?.document_number ?? '',
            nombre: propia?.legal_name ?? perfil?.full_name ?? '',
            correo: propia?.invoice_email ?? perfil?.email ?? '',
            direccion: propia?.address ?? perfil?.billing_address ?? '',
            municipio,
        });
        setEstado('listo');
    }, [user?.id]);

    useEffect(() => { void cargar(); }, [cargar]);

    if (estado === 'error') {
        return (
            <Card id="factura">
                <CardContent className="pt-6 space-y-2">
                    <p className="text-sm text-gray-700 dark:text-gray-300">
                        No pudimos cargar tus datos de factura electrónica.
                    </p>
                    <Button type="button" variant="outline" size="sm" onClick={() => { setEstado('cargando'); void cargar(); }}>
                        Reintentar
                    </Button>
                </CardContent>
            </Card>
        );
    }
    if (estado !== 'listo') return null;

    const guardarMio = async (d: DatosFactura): Promise<string | null> => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase.rpc as any)('factura_pagador_guardar_mio', {
            p_preferencia: d.preferencia,
            p_tipo: d.tipoDocumento ?? null,
            p_numero: d.numeroDocumento ?? null,
            p_nombre: d.nombre ?? null,
            p_correo: d.correo ?? null,
            p_direccion: d.direccion ?? null,
            p_ciudad: d.ciudadDane ?? null,
            p_depto: d.departamento ?? null,
        });
        if (error) return mensajeDeErrorRpc(error, ERROR_GENERICO);
        const r = data as { ok?: boolean; error?: string } | null;
        if (!r?.ok) return MENSAJES[r?.error ?? ''] ?? ERROR_GENERICO;
        await cargar();
        return null;
    };

    const porConfirmar = fila?.preference === 'por_confirmar'
        ? { lineas: lineasDe(fila), faltan: faltanDe(fila) }
        : null;

    const confirmar = async (): Promise<ResultadoConfirmarFactura> => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase.rpc as any)('factura_pagador_confirmar_mio');
        if (error) return { ok: false, error: mensajeDeErrorRpc(error, 'No pudimos confirmar tus datos. Intenta de nuevo.') };
        const r = data as { ok?: boolean; error?: string; faltan?: unknown } | null;
        if (r?.ok) { await cargar(); return { ok: true }; }
        const faltan = filtrarFaltantes(r?.faltan);
        if (faltan.length > 0) return { ok: false, faltan };
        return { ok: false, error: MENSAJES[r?.error ?? ''] ?? 'No pudimos confirmar tus datos. Intenta de nuevo.' };
    };

    // guardar_mio reemplaza la fila entera: lo precargado + lo que faltaba.
    const completar = (nuevo: DatosFaltantes) => guardarMio({
        preferencia: 'quiere',
        tipoDocumento: nuevo.tipoDocumento ?? (esTipoDocumento(fila?.document_type) ? fila!.document_type as DatosFactura['tipoDocumento'] : null),
        numeroDocumento: nuevo.numeroDocumento ?? fila?.document_number ?? null,
        nombre: nuevo.nombre ?? fila?.legal_name ?? null,
        correo: fila?.invoice_email ?? null,
        direccion: fila?.address ?? null,
        ciudadDane: fila?.city_dane ?? null,
        departamento: fila?.department ?? null,
    });

    const resumen = fila?.preference === 'quiere' && fila.document_number
        ? `${esTipoDocumento(fila.document_type) ? ETIQUETA_TIPO[fila.document_type] : 'Documento'} ${fila.document_number}, ${fila.legal_name ?? ''}${fila.invoice_email ? ` · ${fila.invoice_email}` : ''}`
        : null;

    return (
        <Card id="factura">
            <CardContent className="pt-6">
                <FacturaElectronicaPreferencia
                    preferencia={!fila || fila.preference === 'por_confirmar' ? 'sin_respuesta' : fila.preference}
                    resumenGuardado={resumen}
                    iniciales={iniciales}
                    abrirFormulario={typeof window !== 'undefined' && window.location.hash === '#factura'}
                    onGuardar={guardarMio}
                    porConfirmar={porConfirmar}
                    onConfirmar={confirmar}
                    onCompletar={completar}
                />
            </CardContent>
        </Card>
    );
}
