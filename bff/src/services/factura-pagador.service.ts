/**
 * factura-pagador.service — ¿el pagador quiere factura electrónica a su nombre?
 * y, si quiere, con qué datos. Spec:
 * docs/specs/factura-electronica-preferencia-y-datos-del-pagador.md
 *
 * Tabla `payer_billing_profiles` (migración 20261005133534). Dos dueños
 * posibles: un perfil (pagador con cuenta) o (escuela, celular) para el
 * acudiente SIN cuenta — 141 de ~490 pagadores de Dynasty pagan así.
 *
 * Qué NO hace: tocar `profiles.document_*` / `billing_*`. Esos los escribe el
 * checkout (BillingDetailsForm) y la emisión de hoy los sigue usando cuando la
 * preferencia no es 'quiere'. Un enlace público reenviado no puede cambiar el
 * documento del perfil de nadie.
 *
 * Toda escritura va por RPC (validación en un solo lugar, en SQL). Las reglas
 * de abajo la ESPEJAN para dar el mensaje amable antes de ir a la base (el bot
 * pide el dato otra vez sin gastar una ida y vuelta).
 *
 * Degradación: si la migración no está aplicada, toda lectura devuelve null y
 * la emisión sigue exactamente como antes.
 */

import { supabase } from '../config/supabase';
import type { InvoiceCustomer, ProviderConfig } from './invoicing/types';

/** Lo que el pagador puede ELEGIR. */
export type PreferenciaFactura = 'quiere' | 'no_quiere' | 'sin_respuesta';
export const PREFERENCIAS: readonly PreferenciaFactura[] = ['quiere', 'no_quiere', 'sin_respuesta'];
/**
 * Lo que puede tener la fila: además, 'por_confirmar' = datos precargados por la
 * escuela (migración 20261204124558) que el pagador aún no confirma. Nunca se
 * recibe de un canal: solo la escribe factura_pagador_precargar.
 */
export type EstadoFactura = PreferenciaFactura | 'por_confirmar';

export const TIPOS_DOCUMENTO = ['CC', 'CE', 'NIT', 'PASAPORTE', 'TI', 'RC'] as const;
export type TipoDocumento = (typeof TIPOS_DOCUMENTO)[number];

/** Mismos rangos que BillingDetailsForm y que factura_pagador_error_de_datos (SQL). */
export const REGLAS_DOCUMENTO: Record<TipoDocumento, { soloDigitos: boolean; min: number; max: number; nombre: string }> = {
    CC: { soloDigitos: true, min: 5, max: 10, nombre: 'La cédula' },
    TI: { soloDigitos: true, min: 6, max: 11, nombre: 'La tarjeta de identidad' },
    RC: { soloDigitos: true, min: 6, max: 11, nombre: 'El registro civil' },
    NIT: { soloDigitos: true, min: 6, max: 10, nombre: 'El NIT' },
    CE: { soloDigitos: false, min: 4, max: 15, nombre: 'La cédula de extranjería' },
    PASAPORTE: { soloDigitos: false, min: 5, max: 20, nombre: 'El pasaporte' },
};

export function esTipoDocumento(t: unknown): t is TipoDocumento {
    return typeof t === 'string' && (TIPOS_DOCUMENTO as readonly string[]).includes(t);
}

/**
 * Deja el número como se guarda: sin puntos, comas, apóstrofos ni espacios
 * (así se escribe a mano: "1.020.304.050"), en mayúscula, y el NIT sin su
 * dígito de verificación (lo calcula la DIAN). Mismo criterio que el SQL.
 */
export function normalizarDocumento(tipo: TipoDocumento, escrito: string | null | undefined): string {
    let v = String(escrito ?? '').trim().replace(/[\s.,'’]/g, '').toUpperCase();
    if (tipo === 'NIT') {
        const conDv = v.match(/^(\d+)[-–—/](\d)$/);
        if (conDv) v = conDv[1];
        else if (/^[89]\d{9}$/.test(v)) v = v.slice(0, 9);
    }
    return v.replace(/[-–—]/g, '');
}

/** null = válido; si no, el mensaje para la familia (español de Colombia). */
export function errorDeDocumento(tipo: TipoDocumento, numero: string): string | null {
    const r = REGLAS_DOCUMENTO[tipo];
    if (!numero) return 'Escribe el número de documento.';
    if (r.soloDigitos && !/^\d+$/.test(numero)) {
        return `${r.nombre} debe tener solo números, sin letras ni símbolos.`;
    }
    if (!r.soloDigitos && !/^[0-9A-Z]+$/.test(numero)) {
        return `${r.nombre} solo admite letras y números.`;
    }
    if (numero.length < r.min || numero.length > r.max) {
        return `${r.nombre} debe tener entre ${r.min} y ${r.max} ${r.soloDigitos ? 'dígitos' : 'caracteres'}; escribiste ${numero.length}.`;
    }
    return null;
}

/** Mismo patrón que el CHECK de la tabla. Laxo a propósito: el que vale es el buzón real. */
const CORREO_RE = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;
export function correoValido(correo: string | null | undefined): boolean {
    const c = String(correo ?? '').trim();
    return c.length > 0 && c.length <= 254 && CORREO_RE.test(c);
}

export function normalizarNombre(n: string | null | undefined): string {
    return String(n ?? '').trim().replace(/\s+/g, ' ');
}
export function nombreValido(n: string | null | undefined): boolean {
    const v = normalizarNombre(n);
    return v.length >= 3 && v.length <= 200;
}

/** "juan.perez@gmail.com" → "ju•••@gmail.com" (igual que el SQL de por_token). */
export function enmascararCorreo(c: string | null | undefined): string | null {
    const v = String(c ?? '').trim();
    const at = v.indexOf('@');
    if (at < 1) return null;
    return `${v.slice(0, 2)}•••@${v.slice(at + 1)}`;
}

/**
 * Los 10 dígitos SOLO si es un celular colombiano (arranca en 3). Un fijo
 * no se cruza: sus 10 dígitos podrían chocar con el celular de otra familia
 * (misma regla que wa_identify_by_phone / wa_normalize_phone10_co).
 *
 * Y solo con 10 dígitos pelados o con el indicativo 57 (12 dígitos): los
 * últimos 10 de un número extranjero también pueden arrancar en 3 — un
 * +1 310 123 4567 de EE. UU. terminaba en «3101234567», el celular de una
 * familia colombiana (auditoría de privacidad del bot, 2026-10-08).
 */
export function celular10(raw: string | null | undefined): string | null {
    const todos = String(raw ?? '').replace(/\D/g, '');
    const d = todos.length === 10 ? todos
        : todos.length === 12 && todos.startsWith('57') ? todos.slice(2)
        : '';
    return /^3\d{9}$/.test(d) ? d : null;
}

/**
 * Adquiriente genérico de la DIAN para quien no pide factura a su nombre:
 * identificación 222222222222 con tipo CC, persona natural. NO se usa salvo
 * que el facturador lo active (`config.consumidor_final === true`): es una
 * decisión de cada escuela (y de su contador), y no está verificado contra el
 * sandbox de Factus V2.
 */
export const CONSUMIDOR_FINAL: InvoiceCustomer = Object.freeze({
    documentType: 'CC',
    identification: '222222222222',
    name: 'Consumidor final',
    email: null,
    phone: null,
    address: null,
    department: null,
    city: null,
    municipalityCode: null,
});

export function consumidorFinalHabilitado(cfg: ProviderConfig | null | undefined): boolean {
    return cfg?.config?.consumidor_final === true;
}

/** ¿Factus debe mandarle la factura por correo a quien la pidió? Apagado por defecto. */
export function envioPorCorreoHabilitado(cfg: ProviderConfig | null | undefined): boolean {
    return cfg?.config?.enviar_factura_por_correo === true;
}

// ─── Lectura ───────────────────────────────────────────────────────────────

export interface FilaFactura {
    preference: EstadoFactura;
    document_type: string | null;
    document_number: string | null;
    legal_name: string | null;
    invoice_email: string | null;
    address: string | null;
    city_dane: string | null;
    department: string | null;
    /** Solo con 'por_confirmar': hasta cuándo la emisión espera la confirmación. */
    deadline_at?: string | null;
}

export type DuenoFactura =
    | { tipo: 'perfil'; profileId: string }
    | { tipo: 'telefono'; schoolId: string; phone10: string };

const COLS = 'preference, document_type, document_number, legal_name, invoice_email, address, city_dane, department, deadline_at';
// Sin la migración 20261204124558 la columna deadline_at no existe: se reintenta
// con las columnas de siempre para que la emisión siga como antes.
const COLS_V1 = 'preference, document_type, document_number, legal_name, invoice_email, address, city_dane, department';

/** null si no hay fila o si la tabla todavía no existe (migración sin aplicar). */
export async function filaDe(dueno: DuenoFactura): Promise<FilaFactura | null> {
    try {
        const leer = (cols: string) => {
            const q = supabase.from('payer_billing_profiles').select(cols);
            return dueno.tipo === 'perfil'
                ? q.eq('profile_id', dueno.profileId).limit(1).maybeSingle()
                : q.eq('school_id', dueno.schoolId).eq('phone10', dueno.phone10).limit(1).maybeSingle();
        };
        let { data, error } = await leer(COLS);
        if (error && /deadline_at/.test(error.message ?? '')) ({ data, error } = await leer(COLS_V1));
        if (error || !data) return null;
        return data as unknown as FilaFactura;
    } catch {
        return null;
    }
}

/**
 * Dueño de la preferencia para un cobro: la cascada de los cuatro caminos
 * (memoria "quién paga"): parent_id → user_id → celular del acudiente sin
 * cuenta (children.parent_phone_temp) → celular del atleta sin invitar.
 */
export async function duenoDelCobro(p: {
    parent_id?: string | null; user_id?: string | null; child_id?: string | null;
    unregistered_athlete_id?: string | null; school_id?: string | null;
}): Promise<DuenoFactura | null> {
    const perfil = p.parent_id || p.user_id;
    if (perfil) return { tipo: 'perfil', profileId: perfil };
    if (!p.school_id) return null;
    try {
        let tel: string | null = null;
        if (p.child_id) {
            const { data } = await supabase.from('children').select('parent_phone_temp').eq('id', p.child_id).maybeSingle();
            tel = celular10((data as any)?.parent_phone_temp);
        } else if (p.unregistered_athlete_id) {
            const { data } = await supabase.from('unregistered_athletes')
                .select('guardian_phone, phone').eq('id', p.unregistered_athlete_id).maybeSingle();
            tel = celular10((data as any)?.guardian_phone || (data as any)?.phone);
        }
        return tel ? { tipo: 'telefono', schoolId: p.school_id, phone10: tel } : null;
    } catch {
        return null;
    }
}

// ─── Decisión de la emisión (pura, probada) ────────────────────────────────

export type OrigenCliente = 'preferencia' | 'precarga' | 'perfil' | 'consumidor_final';

/** Qué le falta a una fila para facturar a nombre propio (mismo criterio que el SQL). */
export function faltanEnFila(
    fila: Pick<FilaFactura, 'document_type' | 'document_number' | 'legal_name'> | null,
): Array<'documento' | 'nombre'> {
    const f: Array<'documento' | 'nombre'> = [];
    if (!fila || !esTipoDocumento(fila.document_type) || !fila.document_number) f.push('documento');
    if (!fila || !nombreValido(fila.legal_name)) f.push('nombre');
    return f;
}

/** ¿La fila está precargada y su plazo de confirmación sigue corriendo? */
export function esperandoConfirmacion(fila: FilaFactura | null, ahora: Date = new Date()): boolean {
    if (fila?.preference !== 'por_confirmar' || !fila.deadline_at) return false;
    const d = new Date(fila.deadline_at);
    return !Number.isNaN(d.getTime()) && d > ahora;
}

function clienteDesdeFila(fila: FilaFactura, clientePerfil: InvoiceCustomer | null): InvoiceCustomer {
    const ciudad = (fila.city_dane ?? '').trim();
    return {
        documentType: fila.document_type as TipoDocumento,
        identification: String(fila.document_number).replace(/\s+/g, ''),
        name: normalizarNombre(fila.legal_name),
        email: fila.invoice_email || clientePerfil?.email || null,
        phone: clientePerfil?.phone ?? null,
        address: fila.address || clientePerfil?.address || null,
        department: fila.department || (ciudad ? null : clientePerfil?.department) || null,
        city: ciudad || clientePerfil?.city || null,
        municipalityCode: ciudad || clientePerfil?.municipalityCode || null,
    };
}

/**
 * A nombre de quién sale la factura.
 *
 *   quiere + datos completos → con los datos que dejó (nombre/razón social y
 *                              correo de la factura); dirección y municipio
 *                              caen a los del perfil si no los dio.
 *   no_quiere                → consumidor final SI el facturador lo activó;
 *                              si no, exactamente como hoy (perfil).
 *   sin_respuesta / sin fila → como hoy: el perfil si tiene documento; si no,
 *                              consumidor final solo con el flag; si no, nada
 *                              (el pago queda en "datos fiscales faltantes").
 *   por_confirmar (precarga) → mientras corre el plazo: ESPERA (esperando=true,
 *                              sin cliente), así el pagador alcanza a confirmar
 *                              o corregir antes de gastar un número de la DIAN.
 *                              Vencido: con lo precargado si está completo; si
 *                              no, las mismas reglas de sin_respuesta.
 */
export function decidirClienteDeFactura(p: {
    fila: FilaFactura | null;
    clientePerfil: InvoiceCustomer | null;
    consumidorFinal: boolean;
    ahora?: Date;
}): { customer: InvoiceCustomer | null; origen: OrigenCliente | null; esperando?: boolean } {
    const { fila, clientePerfil, consumidorFinal } = p;
    const completa = !!fila && faltanEnFila(fila).length === 0;

    if (fila?.preference === 'quiere' && completa) {
        return { origen: 'preferencia', customer: clienteDesdeFila(fila, clientePerfil) };
    }
    if (fila?.preference === 'por_confirmar') {
        if (esperandoConfirmacion(fila, p.ahora)) return { customer: null, origen: null, esperando: true };
        if (completa) return { origen: 'precarga', customer: clienteDesdeFila(fila, clientePerfil) };
    }

    if (fila?.preference === 'no_quiere' && consumidorFinal) {
        return { customer: { ...CONSUMIDOR_FINAL }, origen: 'consumidor_final' };
    }
    if (clientePerfil) return { customer: clientePerfil, origen: 'perfil' };
    if (consumidorFinal) return { customer: { ...CONSUMIDOR_FINAL }, origen: 'consumidor_final' };
    return { customer: null, origen: null };
}

/**
 * ¿La escuela factura electrónicamente (o está por empezar)? Facturador
 * activo, o el módulo de facturación contratado. Lo segundo es para que bot,
 * app y correo pidan y confirmen datos ANTES de prender el facturador (la
 * escuela espera el rango de la DIAN): si no, el primer mes de facturas sale
 * sin datos (spec factura-electronica-precarga-y-confirmacion, P7).
 */
export async function escuelaFacturaElectronicamente(schoolId: string): Promise<boolean> {
    try {
        const { data } = await supabase.from('electronic_invoice_providers')
            .select('id').eq('owner_type', 'school').eq('owner_id', schoolId).eq('enabled', true)
            .limit(1).maybeSingle();
        if (data) return true;
        const { data: ent } = await supabase.from('v_school_entitlements')
            .select('has_invoicing').eq('school_id', schoolId).maybeSingle();
        return (ent as any)?.has_invoicing === true;
    } catch {
        return false;
    }
}

// ─── Escritura ─────────────────────────────────────────────────────────────

export interface DatosFactura {
    preferencia: PreferenciaFactura;
    tipoDocumento?: string | null;
    numeroDocumento?: string | null;
    nombre?: string | null;
    correo?: string | null;
    direccion?: string | null;
    ciudadDane?: string | null;
    departamento?: string | null;
}

export type ResultadoGuardar = { ok: true } | { ok: false; error: string };

/** Validación del lado del BFF (la definitiva es la del SQL). */
export function errorDeDatos(d: DatosFactura): string | null {
    if (!PREFERENCIAS.includes(d.preferencia)) return 'preferencia_invalida';
    if (d.preferencia !== 'quiere') return null;
    if (!esTipoDocumento(d.tipoDocumento)) return 'tipo_documento_invalido';
    if (errorDeDocumento(d.tipoDocumento, normalizarDocumento(d.tipoDocumento, d.numeroDocumento))) return 'documento_invalido';
    if (!nombreValido(d.nombre)) return 'nombre_invalido';
    if (d.correo && !correoValido(d.correo)) return 'correo_invalido';
    if (d.ciudadDane && !/^\d{4,5}$/.test(d.ciudadDane)) return 'municipio_invalido';
    return null;
}

/**
 * Como errorDeDatos, pero solo sobre los campos que vinieron: con datos
 * precargados el formulario manda únicamente lo que faltaba.
 */
export function errorDeCamposDados(d: DatosFactura): string | null {
    if (!PREFERENCIAS.includes(d.preferencia)) return 'preferencia_invalida';
    if (d.preferencia !== 'quiere') return null;
    if (d.tipoDocumento && !esTipoDocumento(d.tipoDocumento)) return 'tipo_documento_invalido';
    if (d.numeroDocumento) {
        if (!esTipoDocumento(d.tipoDocumento)) return 'tipo_documento_invalido';
        if (errorDeDocumento(d.tipoDocumento, normalizarDocumento(d.tipoDocumento, d.numeroDocumento))) return 'documento_invalido';
    }
    if (d.nombre && !nombreValido(d.nombre)) return 'nombre_invalido';
    if (d.correo && !correoValido(d.correo)) return 'correo_invalido';
    if (d.ciudadDane && !/^\d{4,5}$/.test(d.ciudadDane)) return 'municipio_invalido';
    return null;
}

function paramsRpc(d: DatosFactura) {
    const tipo = esTipoDocumento(d.tipoDocumento) ? d.tipoDocumento : null;
    return {
        p_preferencia: d.preferencia,
        p_tipo: tipo,
        p_numero: tipo ? normalizarDocumento(tipo, d.numeroDocumento) : null,
        p_nombre: d.nombre ? normalizarNombre(d.nombre) : null,
        p_correo: d.correo ? String(d.correo).trim().toLowerCase() : null,
        p_direccion: d.direccion?.trim() || null,
        p_ciudad: d.ciudadDane?.trim() || null,
        p_depto: d.departamento?.trim() || null,
    };
}

function resultadoRpc(data: any, error: any): ResultadoGuardar {
    if (error) return { ok: false, error: 'no_disponible' };
    const r = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; error?: string } | null;
    return r?.ok ? { ok: true } : { ok: false, error: r?.error || 'no_disponible' };
}

/** Guardar desde el bot (service_role): el dueño lo resolvió el bot por teléfono. */
export async function guardarParaDueno(dueno: DuenoFactura, d: DatosFactura, fuente: 'whatsapp' | 'escuela'): Promise<ResultadoGuardar> {
    const err = errorDeDatos(d);
    if (err) return { ok: false, error: err };
    try {
        const { data, error } = await supabase.rpc('factura_pagador_upsert', {
            p_profile_id: dueno.tipo === 'perfil' ? dueno.profileId : null,
            p_school_id: dueno.tipo === 'telefono' ? dueno.schoolId : null,
            p_phone10: dueno.tipo === 'telefono' ? dueno.phone10 : null,
            ...paramsRpc(d),
            p_fuente: fuente,
        });
        return resultadoRpc(data, error);
    } catch {
        return { ok: false, error: 'no_disponible' };
    }
}

export interface ResumenPorToken {
    disponible: boolean;
    /** false = el cobro no tiene a quién atribuirle la preferencia. */
    pagador: boolean;
    preferencia: PreferenciaFactura;
    tieneDatos: boolean;
    tipoDocumento: string | null;
    documentoTermina: string | null;
    correoEnmascarado: string | null;
    /** La escuela precargó datos que el pagador aún no confirma. */
    porConfirmar: boolean;
    /** Lo que falta para facturar a su nombre (solo con porConfirmar). */
    faltan: Array<'documento' | 'nombre'>;
    /** «Sandra L. C. B.» — para reconocerse sin exponer el nombre completo. */
    nombreEnmascarado: string | null;
    tieneDireccion: boolean;
}

const SIN_RESUMEN: ResumenPorToken = {
    disponible: false, pagador: false, preferencia: 'sin_respuesta', tieneDatos: false,
    tipoDocumento: null, documentoTermina: null, correoEnmascarado: null,
    porConfirmar: false, faltan: [], nombreEnmascarado: null, tieneDireccion: false,
};

/**
 * Lo que ve /p/<token>: un resumen ENMASCARADO. El enlace se puede reenviar,
 * así que nunca sale el documento ni el correo completos.
 * null = token inválido/vencido.
 */
export async function resumenPorToken(token: string): Promise<ResumenPorToken | null> {
    try {
        const { data, error } = await supabase.rpc('factura_pagador_por_token', { p_token: token });
        if (error) return { ...SIN_RESUMEN };   // migración sin aplicar → se esconde el bloque
        const r = (Array.isArray(data) ? data[0] : data) as any;
        if (!r?.ok) return null;
        if (!r.pagador) return { ...SIN_RESUMEN, disponible: true };
        return {
            disponible: true,
            pagador: true,
            preferencia: PREFERENCIAS.includes(r.preferencia) ? r.preferencia : 'sin_respuesta',
            tieneDatos: !!r.tieneDatos,
            tipoDocumento: r.tipoDocumento ?? null,
            documentoTermina: r.documentoTermina ?? null,
            correoEnmascarado: r.correoEnmascarado ?? null,
            porConfirmar: r.porConfirmar === true,
            faltan: Array.isArray(r.faltan) ? r.faltan.filter((x: unknown) => x === 'documento' || x === 'nombre') : [],
            nombreEnmascarado: typeof r.nombreEnmascarado === 'string' && r.nombreEnmascarado ? r.nombreEnmascarado : null,
            tieneDireccion: r.tieneDireccion === true,
        };
    } catch {
        return { ...SIN_RESUMEN };
    }
}

// ─── Confirmar lo precargado (migración 20261204124558) ────────────────────

export type ResultadoConfirmar =
    | { ok: true }
    | { ok: false; error: string; faltan?: Array<'documento' | 'nombre'> };

function resultadoConfirmar(data: any, error: any): ResultadoConfirmar {
    if (error) return { ok: false, error: 'no_disponible' };
    const r = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; error?: string; faltan?: unknown } | null;
    if (r?.ok) return { ok: true };
    const faltan = Array.isArray(r?.faltan)
        ? (r!.faltan as unknown[]).filter((x): x is 'documento' | 'nombre' => x === 'documento' || x === 'nombre')
        : undefined;
    return { ok: false, error: r?.error || 'no_disponible', ...(faltan ? { faltan } : {}) };
}

/** «Sí, mis datos están bien» desde el bot (el dueño lo resolvió el bot). */
export async function confirmarParaDueno(dueno: DuenoFactura, fuente: 'whatsapp' | 'escuela'): Promise<ResultadoConfirmar> {
    try {
        const { data, error } = await supabase.rpc('factura_pagador_confirmar', {
            p_profile_id: dueno.tipo === 'perfil' ? dueno.profileId : null,
            p_school_id: dueno.tipo === 'telefono' ? dueno.schoolId : null,
            p_phone10: dueno.tipo === 'telefono' ? dueno.phone10 : null,
            p_fuente: fuente,
        });
        return resultadoConfirmar(data, error);
    } catch {
        return { ok: false, error: 'no_disponible' };
    }
}

/** «Sí, mis datos están bien» desde /p/<token>. */
export async function confirmarPorToken(token: string): Promise<ResultadoConfirmar> {
    try {
        const { data, error } = await supabase.rpc('factura_pagador_confirmar_por_token', { p_token: token });
        return resultadoConfirmar(data, error);
    } catch {
        return { ok: false, error: 'no_disponible' };
    }
}

/**
 * Completa SOLO lo que falta: toma la fila precargada y le pone encima lo que
 * el pagador acaba de escribir, para guardarla como 'quiere' sin pedirle lo que
 * ya estaba. Lo que el pagador escribe siempre gana.
 */
export function completarConPrecarga(fila: FilaFactura | null, nuevo: Omit<DatosFactura, 'preferencia'>): DatosFactura {
    const pre = fila?.preference === 'por_confirmar' || fila?.preference === 'quiere' ? fila : null;
    const tipoNuevo = nuevo.tipoDocumento || null;
    return {
        preferencia: 'quiere',
        tipoDocumento: tipoNuevo || pre?.document_type || null,
        // El número va con SU tipo: si cambió el tipo, el número viejo no sirve.
        numeroDocumento: nuevo.numeroDocumento || (!tipoNuevo || tipoNuevo === pre?.document_type ? pre?.document_number : null) || null,
        nombre: nuevo.nombre || pre?.legal_name || null,
        correo: nuevo.correo || pre?.invoice_email || null,
        direccion: nuevo.direccion || pre?.address || null,
        ciudadDane: nuevo.ciudadDane || pre?.city_dane || null,
        departamento: nuevo.departamento || pre?.department || null,
    };
}

// ─── Precarga de la escuela ─────────────────────────────────────────────────

export interface FilaPrecarga {
    profile_id?: string | null;
    phone10?: string | null;
    tipo?: string | null;
    numero?: string | null;
    nombre?: string | null;
    correo?: string | null;
    direccion?: string | null;
    ciudad?: string | null;
    depto?: string | null;
}

export interface ResultadoPrecarga {
    ok: boolean;
    error?: string;
    insertadas?: number;
    actualizadas?: number;
    respetadas?: number;
    ajenas?: number;
    invalidas?: number;
    doc_descartado?: number;
}

/** Plazo de confirmación por defecto (spec P4). */
export const PLAZO_CONFIRMACION_DIAS = 10;

export async function precargar(params: {
    schoolId: string;
    filas: FilaPrecarga[];
    plazoDias?: number;
    origen?: string;
}): Promise<ResultadoPrecarga> {
    const dias = Math.min(Math.max(Math.round(params.plazoDias ?? PLAZO_CONFIRMACION_DIAS), 1), 60);
    const deadline = new Date(Date.now() + dias * 86_400_000).toISOString();
    try {
        const { data, error } = await supabase.rpc('factura_pagador_precargar', {
            p_school_id: params.schoolId,
            p_filas: params.filas,
            p_deadline: deadline,
            p_origen: params.origen ?? null,
        });
        if (error) return { ok: false, error: 'no_disponible' };
        return (Array.isArray(data) ? data[0] : data) as ResultadoPrecarga;
    } catch {
        return { ok: false, error: 'no_disponible' };
    }
}

/** Dueño de la preferencia del cobro de un token vigente (service_role). */
async function duenoPorToken(token: string): Promise<DuenoFactura | null> {
    try {
        const { data: pago } = await supabase.rpc('factura_pagador_cobro_del_token', { p_token: token });
        if (!pago) return null;
        const { data } = await supabase.rpc('factura_pagador_de_cobro', { p_payment_id: pago });
        const d = (Array.isArray(data) ? data[0] : data) as { profile_id?: string; school_id?: string; phone10?: string } | null;
        if (d?.profile_id) return { tipo: 'perfil', profileId: d.profile_id };
        if (d?.school_id && d?.phone10) return { tipo: 'telefono', schoolId: d.school_id, phone10: d.phone10 };
        return null;
    } catch {
        return null;
    }
}

export async function guardarPorToken(token: string, entrada: DatosFactura): Promise<ResultadoGuardar> {
    // Con datos precargados el formulario solo pide lo que falta (no ve el
    // resto: el enlace es reenviable). Se completa acá, del lado del servidor.
    // Lo que SÍ vino tiene que estar bien escrito antes de ir a la base.
    const errDados = errorDeCamposDados(entrada);
    if (errDados) return { ok: false, error: errDados };
    let d = entrada;
    if (entrada.preferencia === 'quiere') {
        const dueno = await duenoPorToken(token);
        const fila = dueno ? await filaDe(dueno) : null;
        if (fila && (fila.preference === 'por_confirmar' || fila.preference === 'quiere')) {
            d = completarConPrecarga(fila, entrada);
        }
    }
    const err = errorDeDatos(d);
    if (err) return { ok: false, error: err };
    try {
        const { data, error } = await supabase.rpc('factura_pagador_guardar_por_token', {
            p_token: token, ...paramsRpc(d),
        });
        return resultadoRpc(data, error);
    } catch {
        return { ok: false, error: 'no_disponible' };
    }
}

/** Mensajes para la familia por código de error (BFF y SQL usan los mismos). */
export const MENSAJE_ERROR: Record<string, string> = {
    preferencia_invalida: 'Elige si quieres o no factura electrónica.',
    tipo_documento_invalido: 'Elige el tipo de documento.',
    documento_invalido: 'Revisa el número de documento.',
    nombre_invalido: 'Escribe el nombre completo o la razón social.',
    correo_invalido: 'Revisa el correo electrónico.',
    municipio_invalido: 'Elige el municipio de la lista.',
    sin_pagador: 'Este cobro no tiene un pagador registrado. Pídele a la escuela que lo revise.',
    faltan_datos: 'Nos falta un dato para emitir la factura a tu nombre.',
    token_invalido: 'Este enlace ya no está disponible.',
    no_disponible: 'No pudimos guardar tus datos en este momento. Intenta de nuevo más tarde.',
};

