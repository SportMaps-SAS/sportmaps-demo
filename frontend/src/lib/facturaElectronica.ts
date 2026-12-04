/**
 * Preferencia y datos de factura electrónica del pagador — reglas compartidas
 * por el formulario de /p/:token y el de la app (Mis pagos).
 *
 * ESPEJO de bff/src/services/factura-pagador.service.ts y de la función SQL
 * factura_pagador_error_de_datos (migración 20261005133534). La validación que
 * manda es la de la base; esta es para avisar antes de enviar. Los rangos son
 * los de BillingDetailsForm (permisivos a propósito).
 */

export type PreferenciaFactura = 'quiere' | 'no_quiere' | 'sin_respuesta';

import {
    TIPOS_DOCUMENTO, errorDeNumeroDocumento, normalizarDocumento, normalizarDocumentoConAvisos,
    type AvisoDocumento, type TipoDocumento,
} from '@/lib/documentoColombia';

// Una sola implementación de documento (lib/documentoColombia): se re-exporta
// para no romper a quien ya importa de acá.
export { TIPOS_DOCUMENTO, normalizarDocumento };
export type { TipoDocumento, AvisoDocumento };

export const ETIQUETA_TIPO: Record<TipoDocumento, string> = {
    CC: 'Cédula de ciudadanía',
    CE: 'Cédula de extranjería',
    NIT: 'NIT (empresa)',
    PASAPORTE: 'Pasaporte',
    TI: 'Tarjeta de identidad',
    RC: 'Registro civil',
};

export function esTipoDocumento(t: unknown): t is TipoDocumento {
    return typeof t === 'string' && (TIPOS_DOCUMENTO as readonly string[]).includes(t);
}

/** Error del número YA normalizado (usar normalizarDocumento antes). */
export function errorDeDocumento(tipo: TipoDocumento, numero: string): string | null {
    return errorDeNumeroDocumento(tipo, numero);
}

/** Avisos al normalizar (NIT con DV pegado, DV que no cuadra, mayúsculas). */
export function avisosDeDocumento(tipo: TipoDocumento, escrito: string): AvisoDocumento[] {
    return normalizarDocumentoConAvisos(tipo, escrito).avisos;
}

export function correoValido(c: string): boolean {
    const v = c.trim();
    return v.length > 0 && v.length <= 254 && /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(v);
}

export interface DatosFactura {
    preferencia: PreferenciaFactura;
    tipoDocumento?: TipoDocumento | null;
    numeroDocumento?: string | null;
    nombre?: string | null;
    correo?: string | null;
    direccion?: string | null;
    ciudadDane?: string | null;
    departamento?: string | null;
}

/** Errores por campo; vacío = se puede enviar. */
export function erroresDeDatos(d: DatosFactura): Partial<Record<'tipoDocumento' | 'numeroDocumento' | 'nombre' | 'correo', string>> {
    if (d.preferencia !== 'quiere') return {};
    const e: Partial<Record<'tipoDocumento' | 'numeroDocumento' | 'nombre' | 'correo', string>> = {};
    if (!esTipoDocumento(d.tipoDocumento)) {
        e.tipoDocumento = 'Elige el tipo de documento.';
    } else {
        const err = errorDeDocumento(d.tipoDocumento, normalizarDocumento(d.tipoDocumento, d.numeroDocumento ?? ''));
        if (err) e.numeroDocumento = err;
    }
    const nombre = (d.nombre ?? '').trim();
    if (nombre.length < 3 || nombre.length > 200) e.nombre = 'Escribe el nombre completo o la razón social.';
    if (d.correo && !correoValido(d.correo)) e.correo = 'Revisa el correo (nombre@dominio.com).';
    return e;
}

/** Resumen que devuelve el enlace público: siempre enmascarado. */
export interface ResumenFacturaPublica {
    disponible: boolean;
    pagador: boolean;
    preferencia: PreferenciaFactura;
    tieneDatos: boolean;
    tipoDocumento: string | null;
    documentoTermina: string | null;
    correoEnmascarado: string | null;
    /**
     * La escuela precargó datos que la familia aún no confirma
     * (payer_billing_profiles.preference = 'por_confirmar'). En ese caso
     * `preferencia` llega como 'sin_respuesta'. Opcionales: un BFF anterior
     * no los manda.
     */
    porConfirmar?: boolean;
    faltan?: DatoFaltante[];
    nombreEnmascarado?: string | null;
    tieneDireccion?: boolean;
}

/** Lo que puede faltar en una precarga para emitir a nombre propio. */
export type DatoFaltante = 'documento' | 'nombre';

/** Resultado de «Sí, están bien» (RPC de la app o POST del enlace). */
// Sin unión discriminada: el tsconfig del front no es estricto y no la estrecha por `ok`.
export type ResultadoConfirmarFactura = { ok: boolean; faltan?: DatoFaltante[]; error?: string };

/** Solo lo que falta (documento = tipo + número; nombre). */
export interface DatosFaltantes {
    tipoDocumento?: TipoDocumento;
    numeroDocumento?: string;
    nombre?: string;
}

export function filtrarFaltantes(v: unknown): DatoFaltante[] {
    return Array.isArray(v) ? v.filter((x): x is DatoFaltante => x === 'documento' || x === 'nombre') : [];
}

/**
 * Mensaje claro para el usuario ante un error del BFF/red al guardar los datos
 * de factura. Nunca el `message` crudo del servidor (puede ser técnico o venir
 * en inglés). Mira solo `status` para no acoplarse a BFFError.
 */
export function mensajeErrorGuardarFactura(e: unknown): string {
    const status = (e as { status?: number } | null)?.status;
    if (status === 429) return 'Hiciste muchos intentos seguidos. Espera un momento e intenta de nuevo.';
    if (status === 404 || status === 410) return 'Este enlace ya no está disponible para guardar datos de factura.';
    if (status === 400 || status === 422) return 'Revisa los datos: alguno no es válido.';
    if (status === 401 || status === 403) return 'No tienes permiso para guardar estos datos.';
    if (typeof status === 'number' && status >= 500) return 'Tuvimos un problema de nuestro lado. Intenta de nuevo en unos minutos.';
    return 'No pudimos guardar tus datos. Revisa tu conexión e intenta de nuevo.';
}
