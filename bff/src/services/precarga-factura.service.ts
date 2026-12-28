/**
 * precarga-factura.service — la escuela sube lo que ya sabe de sus familias
 * (formulario de inscripción, documentos) y cada PAGADOR queda con sus datos de
 * factura precargados ('por_confirmar'). Spec:
 * docs/specs/factura-electronica-precarga-y-confirmacion.md
 *
 * Cada fila del archivo describe a un DEPORTISTA y a quien paga por él. Se casa
 * con el pagador real de los cobros de la escuela, en este orden:
 *   1. documento del deportista (children / unregistered_athletes / el perfil
 *      del adulto que paga por sí mismo),
 *   2. nombre del deportista (sin tildes ni orden),
 *   3. celular (10 dígitos que arrancan en 3) y 4. correo.
 *
 * El dueño de la preferencia es el mismo de la emisión (duenoDelCobro): el
 * perfil que paga, o (escuela, celular) del acudiente sin cuenta.
 *
 * Con `incluirSinDatos`, TODO pagador con cobros queda 'por_confirmar' aunque
 * el archivo no lo traiga: así a todos se les pide y a todos les corre el
 * mismo plazo antes de caer a consumidor final.
 */

import { supabase } from '../config/supabase';
import { celular10, precargar, type FilaPrecarga, type ResultadoPrecarga } from './factura-pagador.service';

export interface FilaArchivo {
    /** Documento del DEPORTISTA (TI, CC…). */
    docDeportista?: string | null;
    nombreDeportista?: string | null;
    telefono?: string | null;
    correo?: string | null;
    /** Datos de quien recibe la factura (acudiente, o el deportista adulto). */
    tipoDocumento?: string | null;
    numeroDocumento?: string | null;
    nombreFactura?: string | null;
    correoFactura?: string | null;
    direccion?: string | null;
    ciudadDane?: string | null;
}

export interface ReporteCasado {
    filas: number;
    casadas: number;
    sinCasar: Array<{ fila: number; deportista: string | null; motivo: string }>;
    pagadores: number;
    pagadoresConDatosCompletos: number;
    pagadoresSinDatos: number;
    resultado?: ResultadoPrecarga;
}

export function normalizarNombrePersona(n: string | null | undefined): string {
    return String(n ?? '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().replace(/[^a-z ]/g, ' ')
        .split(/\s+/).filter(Boolean).sort().join(' ');
}

export function normalizarDocLibre(d: string | null | undefined): string {
    let s = String(d ?? '').trim();
    if (/^\d+\.0$/.test(s)) s = s.slice(0, -2);           // 1031823013.0 (Excel)
    return s.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

/** "Cédula de Ciudadanía" → CC, etc. null si no se reconoce. */
export function tipoDocumentoLibre(t: string | null | undefined): string | null {
    const s = String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    if (!s.trim()) return null;
    if (/^(cc|c\.c\.?)$/.test(s.trim()) || s.includes('cedula de ciudadania')) return 'CC';
    if (/^ce$/.test(s.trim()) || s.includes('extranjeria')) return 'CE';
    if (s.includes('tarjeta de identidad') || /^ti$/.test(s.trim())) return 'TI';
    if (s.includes('registro civil') || /^rc$/.test(s.trim())) return 'RC';
    if (s.includes('pasaporte') || s.includes('ppt') || s.includes('permiso')) return 'PASAPORTE';
    if (s.includes('nit')) return 'NIT';
    return null;
}

type Dueno = { key: string; profile_id?: string; phone10?: string };

/**
 * Marca de un criterio COMPARTIDO: el mismo documento, nombre, celular o correo
 * apunta a más de un pagador (homónimos, hermanos con acudientes distintos, un
 * celular de familia). Antes «el primero gana» y la cédula de una familia
 * terminaba en otra, que luego se facturaba sin confirmación al vencer el plazo.
 */
export const DUENO_AMBIGUO: Dueno = { key: '__ambiguo__' };

export interface Indices {
    porDoc: Map<string, Dueno>;
    porNombre: Map<string, Dueno>;
    porTel: Map<string, Dueno>;
    porCorreo: Map<string, Dueno>;
    pagadores: Map<string, Dueno>;
}

async function enLotes<T>(tabla: string, col: string, ids: string[], cols: string): Promise<T[]> {
    const unicos = [...new Set(ids.filter(Boolean))];
    const out: T[] = [];
    for (let i = 0; i < unicos.length; i += 150) {
        const { data, error } = await supabase.from(tabla).select(cols).in(col, unicos.slice(i, i + 150));
        if (error) throw new Error(`${tabla}: ${error.message}`);
        out.push(...((data ?? []) as T[]));
    }
    return out;
}

/** Pagadores de los cobros de la escuela y cómo reconocerlos en un archivo. */
export async function indicesDePagadores(schoolId: string): Promise<Indices> {
    const pagos: any[] = [];
    for (let off = 0; ; off += 1000) {
        const { data, error } = await supabase.from('payments')
            .select('parent_id, user_id, child_id, unregistered_athlete_id')
            .eq('school_id', schoolId).neq('status', 'cancelled')
            .range(off, off + 999);
        if (error) throw new Error(`payments: ${error.message}`);
        pagos.push(...(data ?? []));
        if (!data || data.length < 1000) break;
    }

    const idx: Indices = { porDoc: new Map(), porNombre: new Map(), porTel: new Map(), porCorreo: new Map(), pagadores: new Map() };
    const poner = (m: Map<string, Dueno>, k: string | null | undefined, d: Dueno) => {
        if (!k) return;
        const previo = m.get(k);
        if (!previo) m.set(k, d);
        else if (previo.key !== d.key) m.set(k, DUENO_AMBIGUO);   // compartido: no se adivina
    };

    const perfiles = await enLotes<any>('profiles', 'id', pagos.flatMap((p) => [p.parent_id, p.user_id]),
        'id, full_name, email, phone, document_number');
    const P = new Map(perfiles.map((p) => [p.id, p]));
    const hijosDe = await enLotes<any>('children', 'parent_id', pagos.map((p) => p.parent_id),
        'parent_id, full_name, doc_number');
    const ninos = await enLotes<any>('children', 'id', pagos.filter((p) => !p.parent_id && !p.user_id).map((p) => p.child_id),
        'id, full_name, doc_number, parent_phone_temp, parent_email_temp');
    const N = new Map(ninos.map((c) => [c.id, c]));
    const sinReg = await enLotes<any>('unregistered_athletes', 'id', pagos.filter((p) => !p.parent_id && !p.user_id).map((p) => p.unregistered_athlete_id),
        'id, full_name, doc_number, email, phone, guardian_phone, guardian_email');
    const R = new Map(sinReg.map((u) => [u.id, u]));

    for (const p of pagos) {
        const perfil = p.parent_id || p.user_id;
        if (perfil) {
            const d: Dueno = { key: `p:${perfil}`, profile_id: perfil };
            idx.pagadores.set(d.key, d);
            const pr = P.get(perfil);
            poner(idx.porTel, celular10(pr?.phone), d);
            poner(idx.porCorreo, (pr?.email ?? '').toLowerCase() || null, d);
            if (p.user_id && !p.parent_id) {
                poner(idx.porDoc, normalizarDocLibre(pr?.document_number) || null, d);
                poner(idx.porNombre, normalizarNombrePersona(pr?.full_name) || null, d);
            }
            continue;
        }
        const c = p.child_id ? N.get(p.child_id) : null;
        const u = !c && p.unregistered_athlete_id ? R.get(p.unregistered_athlete_id) : null;
        const tel = celular10(c?.parent_phone_temp ?? u?.guardian_phone ?? u?.phone);
        if (!tel) continue;   // sin celular no hay dueño posible: lo cubre consumidor final
        const d: Dueno = { key: `t:${tel}`, phone10: tel };
        idx.pagadores.set(d.key, d);
        poner(idx.porTel, tel, d);
        const atleta = c ?? u;
        poner(idx.porDoc, normalizarDocLibre(atleta?.doc_number) || null, d);
        poner(idx.porNombre, normalizarNombrePersona(atleta?.full_name) || null, d);
        poner(idx.porCorreo, (c?.parent_email_temp ?? u?.guardian_email ?? u?.email ?? '').toLowerCase() || null, d);
    }
    // Hijos de acudientes con cuenta: su documento y nombre señalan al acudiente.
    for (const h of hijosDe) {
        if (!h.parent_id || !idx.pagadores.has(`p:${h.parent_id}`)) continue;
        const d = idx.pagadores.get(`p:${h.parent_id}`)!;
        poner(idx.porDoc, normalizarDocLibre(h.doc_number) || null, d);
        poner(idx.porNombre, normalizarNombrePersona(h.full_name) || null, d);
    }
    return idx;
}

/**
 * Casa una fila del archivo con UN pagador, o con ninguno. Conservador a
 * propósito: una cédula en la familia equivocada se factura sin que nadie la
 * confirme al vencer el plazo.
 *   1. documento exacto del deportista (si apunta a más de un pagador: nada);
 *   2. nombre (solo si el archivo NO trae documento: con documento que no
 *      casó, un nombre igual sería un homónimo), celular o correo, y
 *      únicamente cuando hay UN solo candidato. Compartido o contradictorio:
 *      null (queda en sinCasar).
 */
export function casarFila(idx: Indices, f: FilaArchivo): Dueno | null {
    const doc = normalizarDocLibre(f.docDeportista);
    if (doc) {
        const d = idx.porDoc.get(doc);
        if (d === DUENO_AMBIGUO) return null;
        if (d) {
            // Documento exacto, pero el celular o el correo del archivo señalan a
            // OTRO pagador: contradictorio, no gana el documento a ciegas.
            const tel = celular10(f.telefono);
            const otroTel = tel ? idx.porTel.get(tel) : undefined;
            if (otroTel && otroTel !== DUENO_AMBIGUO && otroTel.key !== d.key) return null;
            const mail = String(f.correo ?? '').trim().toLowerCase();
            const otroMail = mail ? idx.porCorreo.get(mail) : undefined;
            if (otroMail && otroMail !== DUENO_AMBIGUO && otroMail.key !== d.key) return null;
            return d;
        }
    }
    const unico = (m: Map<string, Dueno>, k: string): Dueno | null | 'ambiguo' => {
        const d = k ? m.get(k) : undefined;
        if (!d) return null;
        return d === DUENO_AMBIGUO ? 'ambiguo' : d;
    };
    // El nombre solo vale cuando el archivo no trae documento: si trae uno y no
    // casó, el nombre sería un homónimo de otra persona.
    const candidatos: Array<Dueno | null | 'ambiguo'> = [
        ...(doc ? [] : [unico(idx.porNombre, normalizarNombrePersona(f.nombreDeportista))]),
        unico(idx.porTel, celular10(f.telefono) ?? ''),
        unico(idx.porCorreo, String(f.correo ?? '').trim().toLowerCase()),
    ];
    if (candidatos.includes('ambiguo')) return null;
    const hallados = candidatos.filter((c): c is Dueno => !!c);
    if (hallados.length === 0) return null;
    // Criterios que señalan a pagadores distintos entre sí: se descarta.
    if (new Set(hallados.map((h) => h.key)).size > 1) return null;
    return hallados[0];
}

const completa = (f: FilaPrecarga) => !!(f.tipo && f.numero && f.nombre);

/**
 * Casa el archivo, arma una fila por pagador (si dos filas caen en el mismo
 * pagador —hermanos—, gana la más completa) y, salvo dryRun, precarga.
 */
export async function precargarDesdeArchivo(params: {
    schoolId: string;
    filas: FilaArchivo[];
    dryRun: boolean;
    plazoDias?: number;
    incluirSinDatos?: boolean;
    origen?: string;
}): Promise<ReporteCasado> {
    const idx = await indicesDePagadores(params.schoolId);
    const porPagador = new Map<string, FilaPrecarga>();
    const sinCasar: ReporteCasado['sinCasar'] = [];
    let casadas = 0;

    params.filas.forEach((f, i) => {
        const d = casarFila(idx, f);
        if (!d) {
            sinCasar.push({ fila: i + 1, deportista: f.nombreDeportista ?? null, motivo: 'no_es_pagador_de_la_escuela' });
            return;
        }
        casadas++;
        const tipo = tipoDocumentoLibre(f.tipoDocumento) ?? (f.tipoDocumento && /^(CC|CE|NIT|PASAPORTE|TI|RC)$/.test(f.tipoDocumento) ? f.tipoDocumento : null);
        const nueva: FilaPrecarga = {
            ...(d.profile_id ? { profile_id: d.profile_id } : { phone10: d.phone10 }),
            tipo,
            numero: normalizarDocLibre(f.numeroDocumento) || null,
            nombre: f.nombreFactura?.trim() || null,
            correo: (f.correoFactura ?? f.correo)?.trim().toLowerCase() || null,
            direccion: f.direccion?.trim() || null,
            ciudad: f.ciudadDane?.trim() || null,
        };
        const previa = porPagador.get(d.key);
        if (!previa || (!completa(previa) && completa(nueva))) {
            porPagador.set(d.key, previa ? { ...previa, ...Object.fromEntries(Object.entries(nueva).filter(([, v]) => v)) } : nueva);
        } else {
            // Completa huecos de la previa con lo que traiga esta fila.
            for (const [k, v] of Object.entries(nueva)) if (v && !(previa as any)[k]) (previa as any)[k] = v;
        }
    });

    if (params.incluirSinDatos) {
        for (const [key, d] of idx.pagadores) {
            if (!porPagador.has(key)) porPagador.set(key, d.profile_id ? { profile_id: d.profile_id } : { phone10: d.phone10 });
        }
    }

    const filas = [...porPagador.values()];
    const reporte: ReporteCasado = {
        filas: params.filas.length,
        casadas,
        sinCasar,
        pagadores: filas.length,
        pagadoresConDatosCompletos: filas.filter(completa).length,
        pagadoresSinDatos: filas.filter((f) => !f.tipo && !f.numero && !f.nombre && !f.direccion && !f.correo).length,
    };
    if (params.dryRun) return reporte;

    reporte.resultado = await precargar({
        schoolId: params.schoolId,
        filas,
        plazoDias: params.plazoDias,
        origen: params.origen,
    });
    return reporte;
}

/** Tablero: en qué está cada pagador de la escuela. */
export async function resumenPrecarga(schoolId: string): Promise<Record<string, number>> {
    const idx = await indicesDePagadores(schoolId);
    const perfiles = [...idx.pagadores.values()].filter((d) => d.profile_id).map((d) => d.profile_id!);
    const filasPerfil = await enLotes<any>('payer_billing_profiles', 'profile_id', perfiles,
        'preference, document_number, legal_name, deadline_at');
    const { data: filasTel } = await supabase.from('payer_billing_profiles')
        .select('preference, document_number, legal_name, deadline_at').eq('school_id', schoolId);
    const out: Record<string, number> = {
        pagadores: idx.pagadores.size, confirmados: 0, no_quieren: 0,
        por_confirmar_completos: 0, por_confirmar_incompletos: 0, sin_respuesta: 0,
    };
    for (const f of [...filasPerfil, ...((filasTel ?? []) as any[])]) {
        if (f.preference === 'quiere') out.confirmados++;
        else if (f.preference === 'no_quiere') out.no_quieren++;
        else if (f.preference === 'por_confirmar') {
            if (f.document_number && f.legal_name) out.por_confirmar_completos++;
            else out.por_confirmar_incompletos++;
        }
    }
    out.sin_respuesta = Math.max(0, out.pagadores - out.confirmados - out.no_quieren
        - out.por_confirmar_completos - out.por_confirmar_incompletos);
    return out;
}
