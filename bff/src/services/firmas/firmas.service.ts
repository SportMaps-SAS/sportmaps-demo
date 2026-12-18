/**
 * firmas.service — firma electrónica de documentos por enlace
 * (spec docs/specs/documentos-y-firmas.md §9; migración 20261217132828).
 *
 * Reparto: la BASE decide (un solo ganador por paso, 15 minutos, 5 intentos,
 * firmantes exigidos, cadena de eventos) con las funciones `firma_*__interno`;
 * este servicio arma archivos, envía mensajes y nunca guarda un token ni un
 * código en claro. Las tablas del módulo no son legibles desde el navegador:
 * todo lo que ve la escuela o el firmante sale de aquí, ya enmascarado.
 *
 * Quién puede llamar cada función lo decide la RUTA (administración de ESA
 * escuela, o el portador del token). Aquí no se vuelve a preguntar.
 */
import crypto from 'crypto';
import sharp from 'sharp';
import { supabase } from '../../config/supabase';
import { emailClient } from '../../utils/emailClient';
import { escapeHtml } from '../../utils/schoolBrandingResolver';
import { sendRawPayload } from '../whatsapp.service';
import { armarPayloadPlantilla, limpiarParametro } from '../whatsapp-plantillas.service';
import { integracionDePlataforma, leerCanal } from '../plataforma-wa.service';
import {
    armarTexto, cifrarDocumento, claveDeTitulo, correoEnmascarado, documentoEnmascarado, esMenorDeEdad, fechaLarga,
    firmantesExigidos, firmarSesion, hashDeCodigo, hashDeToken, limpiarLinea, llaveDeDocumento, normalizarCorreo,
    normalizarDocumento, normalizarTelefono, nuevoCodigo, nuevoToken, pngDeBase64, RUTA_FINAL, RUTA_FIRMA, RUTA_SNAPSHOT,
    sesionValida, sha256, telefonoEnmascarado, TIPOS_DE_DOCUMENTO, ultimos4, variablesDe,
    type QuienFirma, type RolDeFirmante,
} from './firmas.puro';
import { renderDocumentoCongelado, renderPdfFinal, type EventoDelPdf, type FirmanteDelPdf } from './firmas.pdf';

export const BUCKET_FIRMAS = 'school-documents';
const SEG_URL_FIRMADA = 300;
const DIAS_DE_VIGENCIA = 7;
const DIAS_DE_COPIA = 7;

export type Resultado<T> = ({ ok: true } & T) | { ok: false; status: number; error: string };
const falla = (status: number, error: string) => ({ ok: false as const, status, error });

/** Origen de producción para los enlaces. Nunca una variable local. */
export function urlDeFirma(ruta: string): string {
    const base = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
    const origen = /^https:\/\/[a-z0-9.-]+$/i.test(base) && !/localhost|127\.0\.0\.1/.test(base) ? base : 'https://app.sportmaps.co';
    return `${origen}${ruta}`;
}

function secretoDeSesion(): string {
    const propio = process.env.FIRMA_SESSION_SECRET;
    if (propio && propio.length >= 32) return propio;
    // Derivado, para no exigir una variable nueva: nadie fuera del BFF conoce la llave de servicio.
    return crypto.createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY || '').update('firma-sesion-v1').digest('hex');
}

const llaveDoc = () => llaveDeDocumento(process.env.FIRMA_DOC_KEY);
/** ¿Se puede pedir número de documento? Solo si hay llave para cifrarlo. */
export const puedePedirDocumento = (): boolean => llaveDoc() !== null;

async function urlFirmada(ruta: string, descargarComo?: string): Promise<string | null> {
    const { data } = await supabase.storage.from(BUCKET_FIRMAS)
        .createSignedUrl(ruta, SEG_URL_FIRMADA, descargarComo ? { download: descargarComo } : undefined);
    return data?.signedUrl ?? null;
}

// ═══ Plantillas ══════════════════════════════════════════════════════════════

export interface PlantillaNueva {
    titulo: string;
    cuerpo: string;
    declaracion: string;
    quienFirma: QuienFirma;
    firmaDibujada: boolean;
    pideDocumento: boolean;
    /** Si viene, es una versión nueva de esa plantilla. */
    docKey?: string | null;
}

const COLS_PLANTILLA = 'id, doc_key, version, title, body_text, statement_text, variables, requires_signer, '
    + 'requires_drawn_signature, requires_doc_number, status, created_at';

export async function listarPlantillas(schoolId: string) {
    const { data, error } = await supabase.from('document_templates').select(COLS_PLANTILLA)
        .eq('school_id', schoolId).order('doc_key').order('version', { ascending: false }).limit(300);
    if (error) throw error;
    return data ?? [];
}

export async function crearPlantilla(schoolId: string, actorId: string, p: PlantillaNueva): Promise<Resultado<{ plantilla: any }>> {
    const titulo = limpiarLinea(p.titulo);
    const cuerpo = String(p.cuerpo ?? '').replace(/\r\n/g, '\n').trim();
    const declaracion = String(p.declaracion ?? '').replace(/\s+/g, ' ').trim();
    if (titulo.length < 3) return falla(400, 'Ponle un título al documento.');
    if (cuerpo.length < 20) return falla(400, 'El texto del documento es muy corto.');
    if (cuerpo.length > 60000) return falla(400, 'El texto del documento es demasiado largo.');
    if (declaracion.length < 10) return falla(400, 'Escribe la frase que la persona acepta al firmar.');
    if (!['guardian', 'athlete', 'both'].includes(p.quienFirma)) return falla(400, 'Indica quién firma.');
    if (p.pideDocumento && !puedePedirDocumento()) {
        return falla(400, 'Pedir el número de documento aún no está disponible en este ambiente.');
    }
    const { usadas, desconocidas } = variablesDe(cuerpo);
    if (desconocidas.length > 0) {
        return falla(400, `Hay campos que no existen: ${desconocidas.map((d) => `{{${d}}}`).join(', ')}.`);
    }

    let docKey = p.docKey && /^[a-z][a-z0-9_]{1,39}$/.test(p.docKey) ? p.docKey : claveDeTitulo(titulo);
    const { data: previas, error: e1 } = await supabase.from('document_templates').select('id, version, status')
        .eq('school_id', schoolId).eq('doc_key', docKey).order('version', { ascending: false }).limit(1);
    if (e1) throw e1;
    const anterior = previas?.[0] as { id: string; version: number } | undefined;
    if (anterior && !p.docKey) docKey = `${docKey.slice(0, 33)}_${crypto.randomBytes(3).toString('hex')}`;
    const version = anterior && p.docKey ? anterior.version + 1 : 1;

    const { data, error } = await supabase.from('document_templates').insert({
        school_id: schoolId, doc_key: docKey, version, title: titulo, body_text: cuerpo, variables: usadas,
        statement_text: declaracion, body_sha256: sha256(cuerpo), statement_sha256: sha256(declaracion),
        requires_signer: p.quienFirma, requires_drawn_signature: !!p.firmaDibujada,
        requires_doc_number: !!p.pideDocumento, created_by: actorId,
    }).select(COLS_PLANTILLA).single();
    if (error) {
        if (error.code === '23505') return falla(409, 'Alguien acaba de guardar otra versión. Vuelve a intentarlo.');
        throw error;
    }
    // La versión anterior deja de ofrecerse; las solicitudes ya enviadas con ella no cambian.
    if (anterior && p.docKey) {
        await supabase.from('document_templates').update({ status: 'archived' }).eq('id', anterior.id).eq('school_id', schoolId);
    }
    return { ok: true, plantilla: data };
}

export async function archivarPlantilla(schoolId: string, id: string, archivar: boolean): Promise<boolean> {
    const { data, error } = await supabase.from('document_templates')
        .update({ status: archivar ? 'archived' : 'active' }).eq('id', id).eq('school_id', schoolId).select('id');
    if (error) throw error;
    return (data ?? []).length > 0;
}

// ═══ Deportistas ═════════════════════════════════════════════════════════════

export type TipoSujeto = 'child' | 'profile' | 'unregistered';
export interface Sujeto { tipo: TipoSujeto; id: string }

export interface FichaParaFirmar {
    nombre: string;
    /** null = no hay fecha de nacimiento: la escuela lo indica. */
    esMenor: boolean | null;
    deportista: { perfilId: string | null; correo: string | null; telefono: string | null };
    acudiente: { perfilId: string | null; nombre: string | null; correo: string | null; telefono: string | null };
}

/** Datos del deportista para precargar la solicitud. null si no es de esa escuela. */
export async function fichaParaFirmar(schoolId: string, s: Sujeto): Promise<FichaParaFirmar | null> {
    if (s.tipo === 'unregistered') {
        const { data } = await supabase.from('unregistered_athletes')
            .select('full_name, date_of_birth, email, phone, guardian_full_name, guardian_email, guardian_phone')
            .eq('id', s.id).eq('school_id', schoolId).maybeSingle();
        if (!data) return null;
        const d = data as any;
        return {
            nombre: d.full_name, esMenor: esMenorDeEdad(d.date_of_birth),
            deportista: { perfilId: null, correo: normalizarCorreo(d.email), telefono: normalizarTelefono(d.phone) },
            acudiente: {
                perfilId: null, nombre: d.guardian_full_name ?? null,
                correo: normalizarCorreo(d.guardian_email), telefono: normalizarTelefono(d.guardian_phone),
            },
        };
    }
    if (s.tipo === 'child') {
        const { data } = await supabase.from('children')
            .select('full_name, date_of_birth, school_id, parent_id, parent_name_temp, parent_email_temp, parent_phone_temp')
            .eq('id', s.id).maybeSingle();
        if (!data) return null;
        const c = data as any;
        if (c.school_id !== schoolId) {
            const e = await supabase.from('enrollments').select('id').eq('child_id', s.id).eq('school_id', schoolId).limit(1);
            if ((e.data ?? []).length === 0) return null;
        }
        let padre: any = null;
        if (c.parent_id) {
            const p = await supabase.from('profiles').select('id, full_name, email, phone').eq('id', c.parent_id).maybeSingle();
            padre = p.data;
        }
        return {
            // Un hijo registrado bajo un acudiente se trata como menor salvo que la fecha diga lo contrario.
            nombre: c.full_name, esMenor: esMenorDeEdad(c.date_of_birth) ?? true,
            deportista: { perfilId: null, correo: null, telefono: null },
            acudiente: {
                perfilId: padre?.id ?? null, nombre: padre?.full_name ?? c.parent_name_temp ?? null,
                correo: normalizarCorreo(padre?.email ?? c.parent_email_temp),
                telefono: normalizarTelefono(padre?.phone ?? c.parent_phone_temp),
            },
        };
    }
    const [perfil, inscrito, miembro] = await Promise.all([
        supabase.from('profiles').select('id, full_name, email, phone, date_of_birth').eq('id', s.id).maybeSingle(),
        supabase.from('enrollments').select('id').eq('user_id', s.id).eq('school_id', schoolId).limit(1),
        supabase.from('school_members').select('profile_id').eq('profile_id', s.id).eq('school_id', schoolId).eq('status', 'active').limit(1),
    ]);
    if (!perfil.data || ((inscrito.data ?? []).length === 0 && (miembro.data ?? []).length === 0)) return null;
    const p = perfil.data as any;
    return {
        nombre: p.full_name, esMenor: esMenorDeEdad(p.date_of_birth),
        deportista: { perfilId: p.id, correo: normalizarCorreo(p.email), telefono: normalizarTelefono(p.phone) },
        acudiente: { perfilId: null, nombre: null, correo: null, telefono: null },
    };
}

/** Busca deportistas de la escuela por nombre (tres lecturas en paralelo, 8 de cada una). */
export async function buscarDeportistas(schoolId: string, q: string): Promise<{ tipo: TipoSujeto; id: string; nombre: string }[]> {
    const texto = limpiarLinea(q).replace(/[%_,()\\]/g, ' ').trim();
    if (texto.length < 2) return [];
    const patron = `%${texto}%`;
    const [fichas, hijos, perfiles] = await Promise.all([
        supabase.from('unregistered_athletes').select('id, full_name').eq('school_id', schoolId)
            .is('linked_profile_id', null).ilike('full_name', patron).order('full_name').limit(8),
        supabase.from('children').select('id, full_name').eq('school_id', schoolId).ilike('full_name', patron).order('full_name').limit(8),
        supabase.from('profiles').select('id, full_name').ilike('full_name', patron).order('full_name').limit(40),
    ]);
    let adultos: { id: string; full_name: string }[] = [];
    const idsPerfil = ((perfiles.data ?? []) as any[]).map((p) => p.id);
    if (idsPerfil.length > 0) {
        const insc = await supabase.from('enrollments').select('user_id').eq('school_id', schoolId).in('user_id', idsPerfil);
        const deLaEscuela = new Set(((insc.data ?? []) as any[]).map((e) => e.user_id));
        adultos = ((perfiles.data ?? []) as any[]).filter((p) => deLaEscuela.has(p.id)).slice(0, 8);
    }
    return [
        ...((hijos.data ?? []) as any[]).map((h) => ({ tipo: 'child' as const, id: h.id, nombre: h.full_name })),
        ...adultos.map((a) => ({ tipo: 'profile' as const, id: a.id, nombre: a.full_name })),
        ...((fichas.data ?? []) as any[]).map((f) => ({ tipo: 'unregistered' as const, id: f.id, nombre: f.full_name })),
    ];
}

// ═══ Envíos ══════════════════════════════════════════════════════════════════

type Canal = 'whatsapp' | 'email';

function correoHtml(titulo: string, parrafos: string[], boton?: { texto: string; url: string }): string {
    const cuerpo = parrafos.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#1f2937">${p}</p>`).join('');
    const cta = boton
        ? `<p style="margin:22px 0"><a href="${escapeHtml(boton.url)}" style="background:#248223;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;font-size:15px;display:inline-block">${escapeHtml(boton.texto)}</a></p>`
        : '';
    return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:24px">`
        + `<h1 style="font-size:19px;color:#111827;margin:0 0 16px">${escapeHtml(titulo)}</h1>${cuerpo}${cta}`
        + `<p style="margin:24px 0 0;font-size:12px;color:#6b7280">Enviado por SportMaps a nombre de la escuela. Si no esperabas este mensaje, ignóralo.</p></div>`;
}

/** Envía el enlace de firma. false = no salió; la escuela puede copiarlo y compartirlo. */
async function enviarEnlace(p: { canal: Canal; correo: string | null; telefono: string | null; nombre: string; escuela: string; titulo: string; token: string }): Promise<boolean> {
    try {
        if (p.canal === 'email' && p.correo) {
            const r = await emailClient.send({
                to: p.correo,
                subject: `${p.escuela} te envió un documento para firmar`,
                html: correoHtml(`${p.escuela} te envió «${p.titulo}» para firmar`, [
                    `Hola ${escapeHtml(p.nombre)}, ábrelo desde tu celular o computador: lo lees, pides un código y firmas. Toma un par de minutos.`,
                    'El enlace es personal y vence en 7 días. No lo reenvíes.',
                ], { texto: 'Firmar', url: urlDeFirma(`/firma/${p.token}`) }),
            });
            return !!(r as any)?.success && !(r as any)?.simulated;
        }
        const plantilla = process.env.FIRMA_WA_PLANTILLA_ENLACE;
        if (p.canal === 'whatsapp' && p.telefono && plantilla) {
            const canal = await leerCanal();
            if (!canal) return false;
            // El token va SOLO como sufijo del botón: no entra al cuerpo ni al historial de mensajes.
            const payload = armarPayloadPlantilla({
                toWaId: p.telefono, plantilla, idioma: 'es_CO',
                variables: [p.nombre, p.escuela, p.titulo].map((v) => limpiarParametro(v).slice(0, 120) || '-'),
                tokenBoton: `firma/${p.token}`,
            });
            return (await sendRawPayload(integracionDePlataforma(canal), payload)).ok;
        }
    } catch { /* sin detalle: el mensaje lleva el token */ }
    return false;
}

/** Envía el código. No pasa por el historial de mensajes ni por la cola: el código no queda en ninguna tabla. */
async function enviarCodigo(canal: Canal, destino: string, codigo: string, nombre: string): Promise<boolean> {
    try {
        if (canal === 'email') {
            const r = await emailClient.send({
                to: destino,
                subject: `${codigo} es tu código para firmar`,
                html: correoHtml('Tu código para firmar', [
                    `Hola ${escapeHtml(nombre)}, este es tu código:`,
                    `<span style="font-size:30px;letter-spacing:6px;font-weight:700;color:#111827">${codigo}</span>`,
                    'Vence en 10 minutos. Nadie de la escuela ni de SportMaps te lo va a pedir.',
                ]),
            });
            return !!(r as any)?.success && !(r as any)?.simulated;
        }
        const plantilla = process.env.FIRMA_WA_PLANTILLA_OTP;
        if (!plantilla) return false;
        const cnl = await leerCanal();
        if (!cnl) return false;
        // Formato de las plantillas de AUTENTICACIÓN de Meta: el código en el cuerpo y en el botón.
        const payload = armarPayloadPlantilla({ toWaId: destino, plantilla, idioma: 'es_CO', variables: [codigo], tokenBoton: codigo });
        return (await sendRawPayload(integracionDePlataforma(cnl), payload)).ok;
    } catch { /* sin detalle: el mensaje lleva el código */ }
    return false;
}

/** ¿Está lista la plantilla de autenticación? Sin ella no hay código por WhatsApp. */
export const otpPorWhatsappDisponible = (): boolean => !!process.env.FIRMA_WA_PLANTILLA_OTP;

async function registrarEvento(e: { requestId: string; schoolId: string; signerId?: string | null; evento: string; detalle?: Record<string, unknown> }) {
    await supabase.from('signature_events').insert({
        request_id: e.requestId, school_id: e.schoolId, signer_id: e.signerId ?? null, event: e.evento, detail: e.detalle ?? {},
    });
}

// ═══ Solicitudes (escuela) ═══════════════════════════════════════════════════

export interface ContactoDeFirmante {
    nombre?: string | null;
    parentesco?: string | null;
    canal?: Canal | null;
    correo?: string | null;
    telefono?: string | null;
}

export interface SolicitudNueva {
    templateId: string;
    sujeto: Sujeto;
    /** Solo se usa cuando la ficha no tiene fecha de nacimiento. */
    esMenor?: boolean | null;
    acudiente?: ContactoDeFirmante | null;
    deportista?: ContactoDeFirmante | null;
}

export interface EnlaceCreado { firmanteId: string; nombre: string; rol: RolDeFirmante; canal: Canal; destino: string | null; enviado: boolean; url: string }

export async function crearSolicitud(schoolId: string, actorId: string, p: SolicitudNueva): Promise<Resultado<{ id: string; enlaces: EnlaceCreado[] }>> {
    const [{ data: tpl }, ficha, { data: escuela }] = await Promise.all([
        supabase.from('document_templates').select('id, title, body_text, requires_signer, status')
            .eq('id', p.templateId).eq('school_id', schoolId).maybeSingle(),
        fichaParaFirmar(schoolId, p.sujeto),
        supabase.from('schools').select('name').eq('id', schoolId).maybeSingle(),
    ]);
    const t = tpl as any;
    if (!t || t.status !== 'active') return falla(404, 'Esa plantilla no existe o está archivada.');
    if (!ficha) return falla(404, 'No encontramos a ese deportista en esta escuela.');

    const esMenor = ficha.esMenor ?? p.esMenor ?? null;
    if (esMenor === null) return falla(400, 'Indica si el deportista es menor de edad: la ficha no tiene fecha de nacimiento.');

    const exigidos = firmantesExigidos(t.requires_signer as QuienFirma, esMenor);
    const requestId = crypto.randomUUID();
    const escuelaNombre = (escuela as any)?.name ?? 'La escuela';
    const firmantes: any[] = [];
    const enlaces: (EnlaceCreado & { token: string })[] = [];
    let acudienteId: string | null = null;
    let acudienteNombre = '';
    let parentesco = '';

    for (const ex of exigidos.filter((e) => !e.asistido)) {
        const base = ex.rol === 'guardian' ? ficha.acudiente : { ...ficha.deportista, nombre: ficha.nombre };
        const dado = (ex.rol === 'guardian' ? p.acudiente : p.deportista) ?? {};
        const nombre = limpiarLinea(dado.nombre || base.nombre || '');
        const correo = normalizarCorreo(dado.correo ?? base.correo);
        const telefono = normalizarTelefono(dado.telefono ?? base.telefono);
        const quien = ex.rol === 'guardian' ? 'del acudiente' : 'del deportista';
        if (nombre.length < 2) return falla(400, `Falta el nombre ${quien}.`);
        if (!correo && !telefono) return falla(400, `Falta un correo o un celular ${quien} para enviarle el enlace.`);
        const canal: Canal = dado.canal === 'email' && correo ? 'email'
            : dado.canal === 'whatsapp' && telefono ? 'whatsapp'
                : telefono ? 'whatsapp' : 'email';
        if (ex.rol === 'guardian') {
            parentesco = limpiarLinea(dado.parentesco || '').slice(0, 60);
            if (parentesco.length < 2) return falla(400, 'Indica el parentesco del acudiente (madre, padre, tutor…).');
            acudienteNombre = nombre;
        }
        const id = crypto.randomUUID();
        const token = nuevoToken();
        if (ex.rol === 'guardian') acudienteId = id;
        firmantes.push({
            id, role: ex.rol, full_name: nombre, relationship: ex.rol === 'guardian' ? parentesco : null,
            profile_id: base.perfilId, contact_channel: canal, contact_email: correo, contact_phone: telefono,
            token_hash: hashDeToken(token),
        });
        enlaces.push({
            firmanteId: id, nombre, rol: ex.rol, canal, destino: canal === 'email' ? correoEnmascarado(correo) : telefonoEnmascarado(telefono),
            enviado: false, url: urlDeFirma(`/firma/${token}`), token,
        });
    }
    for (const ex of exigidos.filter((e) => e.asistido)) {
        firmantes.push({ id: crypto.randomUUID(), role: ex.rol, full_name: ficha.nombre, assisted_by: acudienteId });
    }

    const texto = armarTexto(t.body_text, {
        athlete_name: ficha.nombre, guardian_name: acudienteNombre, guardian_relationship: parentesco,
        school_name: escuelaNombre, date: fechaLarga(new Date()),
    });
    const pdf = await renderDocumentoCongelado({ escuela: escuelaNombre, titulo: t.title, texto });
    const ruta = RUTA_SNAPSHOT(schoolId, requestId);
    const subida = await supabase.storage.from(BUCKET_FIRMAS).upload(ruta, pdf, { contentType: 'application/pdf', upsert: false });
    if (subida.error) throw subida.error;

    const { error } = await supabase.rpc('firma_crear_solicitud__interno', {
        p: {
            id: requestId, school_id: schoolId, template_id: t.id, subject_kind: p.sujeto.tipo, subject_id: p.sujeto.id,
            subject_name: limpiarLinea(ficha.nombre), subject_is_minor: esMenor, snapshot_path: ruta,
            snapshot_sha256: sha256(pdf), rendered_text: texto,
            expires_at: new Date(Date.now() + DIAS_DE_VIGENCIA * 86_400_000).toISOString(),
            created_by: actorId, signers: firmantes,
        },
    });
    if (error) {
        await supabase.storage.from(BUCKET_FIRMAS).remove([ruta]);   // no quedó solicitud: el archivo no es evidencia de nada
        if (error.code === '22023') return falla(400, 'No se pudo crear la solicitud: revisa quién debe firmar.');
        throw error;
    }

    for (const e of enlaces) {
        const f = firmantes.find((x) => x.id === e.firmanteId);
        e.enviado = await enviarEnlace({
            canal: e.canal, correo: f.contact_email, telefono: f.contact_phone, nombre: e.nombre,
            escuela: escuelaNombre, titulo: t.title, token: e.token,
        });
        if (e.enviado) await registrarEvento({ requestId, schoolId, signerId: e.firmanteId, evento: 'sent', detalle: { canal: e.canal } });
    }
    return { ok: true, id: requestId, enlaces: enlaces.map(({ token: _t, ...resto }) => resto) };
}

function firmanteParaPanel(s: any) {
    return {
        id: s.id, rol: s.signer_role, nombre: s.full_name, parentesco: s.relationship, canal: s.contact_channel,
        correo: correoEnmascarado(s.contact_email), telefono: telefonoEnmascarado(s.contact_phone),
        documento: s.doc_number_last4 ? `${s.doc_type ?? ''} ${documentoEnmascarado(s.doc_number_last4)}`.trim() : null,
        estado: s.status, asistido: !!s.assisted_by, verificado_por: s.verified_channel, firmado_en: s.signed_at,
        rechazado_en: s.declined_at, motivo_rechazo: s.decline_reason,
    };
}

const COLS_FIRMANTE = 'id, request_id, signer_role, full_name, relationship, contact_channel, contact_email, contact_phone, '
    + 'doc_type, doc_number_last4, status, assisted_by, verified_channel, signed_at, declined_at, decline_reason';

export async function listarSolicitudes(schoolId: string) {
    await supabase.rpc('firma_vencer__interno', { p_school: schoolId });
    const { data: reqs, error } = await supabase.from('signature_requests')
        .select('id, template_id, template_version, subject_name, subject_is_minor, status, expires_at, created_at, completed_at, sealed_at')
        .eq('school_id', schoolId).order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    const filas = (reqs ?? []) as any[];
    if (filas.length === 0) return [];
    const [firmantes, plantillas] = await Promise.all([
        supabase.from('signature_signers').select(COLS_FIRMANTE).in('request_id', filas.map((r) => r.id)),
        supabase.from('document_templates').select('id, title').in('id', [...new Set(filas.map((r) => r.template_id))]),
    ]);
    const titulo = new Map(((plantillas.data ?? []) as any[]).map((t) => [t.id, t.title]));
    return filas.map((r) => ({
        id: r.id, titulo: titulo.get(r.template_id) ?? 'Documento', version: r.template_version, deportista: r.subject_name,
        es_menor: r.subject_is_minor, estado: r.status, vence_en: r.expires_at, creada_en: r.created_at,
        completada_en: r.completed_at, sellada: !!r.sealed_at,
        firmantes: ((firmantes.data ?? []) as any[]).filter((s) => s.request_id === r.id).map(firmanteParaPanel),
    }));
}

const NOMBRE_DE_EVENTO: Record<string, string> = {
    created: 'Solicitud creada', sent: 'Enlace enviado', resent: 'Enlace reenviado', opened: 'Documento visto',
    otp_sent: 'Código enviado', otp_ok: 'Código verificado', otp_fail: 'Código incorrecto', signed: 'Firmado',
    declined: 'Rechazado', expired: 'Venció', cancelled: 'Cancelada por la escuela', link_revoked: 'Enlace revocado',
    sealed: 'Documento sellado', copy_sent: 'Copia entregada al firmante',
};

export async function detalleDeSolicitud(schoolId: string, id: string) {
    const { data: r } = await supabase.from('signature_requests')
        .select('id, template_id, template_version, subject_name, subject_is_minor, status, expires_at, created_at, completed_at, '
            + 'sealed_at, snapshot_path, snapshot_sha256, final_pdf_path, final_pdf_sha256, cancel_reason')
        .eq('id', id).eq('school_id', schoolId).maybeSingle();
    if (!r) return null;
    let req = r as any;
    // Firmada pero sin sellar (el BFF cayó entre los dos pasos): se sella al abrirla.
    if (req.status === 'signed' && !req.final_pdf_sha256) {
        await sellarSolicitud(id).catch(() => undefined);
        const otra = await supabase.from('signature_requests')
            .select('sealed_at, final_pdf_path, final_pdf_sha256').eq('id', id).maybeSingle();
        req = { ...req, ...(otra.data as any ?? {}) };
    }
    const [firmantes, eventos, plantilla, cadena, urlDoc, urlFinal] = await Promise.all([
        supabase.from('signature_signers').select(COLS_FIRMANTE).eq('request_id', id),
        supabase.from('signature_events').select('seq, signer_id, event, at, ip, user_agent, detail').eq('request_id', id).order('seq'),
        supabase.from('document_templates').select('title, statement_text').eq('id', req.template_id).maybeSingle(),
        supabase.rpc('firma_cadena_ok__interno', { p_request: id }),
        urlFirmada(req.snapshot_path),
        req.final_pdf_path ? urlFirmada(req.final_pdf_path, 'documento-firmado.pdf') : Promise.resolve(null),
    ]);
    const fs = ((firmantes.data ?? []) as any[]);
    const nombreDe = new Map(fs.map((s) => [s.id, s.full_name]));
    return {
        id: req.id, titulo: (plantilla.data as any)?.title ?? 'Documento', version: req.template_version,
        declaracion: (plantilla.data as any)?.statement_text ?? '', deportista: req.subject_name, es_menor: req.subject_is_minor,
        estado: req.status, vence_en: req.expires_at, creada_en: req.created_at, completada_en: req.completed_at,
        sellada_en: req.sealed_at, motivo_cancelacion: req.cancel_reason,
        huella_documento: req.snapshot_sha256, huella_final: req.final_pdf_sha256,
        cadena_integra: cadena.data === true,
        url_documento: urlDoc, url_final: urlFinal,
        firmantes: fs.map(firmanteParaPanel),
        eventos: ((eventos.data ?? []) as any[]).map((e) => ({
            que: NOMBRE_DE_EVENTO[e.event] ?? e.event, tipo: e.event, quien: e.signer_id ? nombreDe.get(e.signer_id) ?? null : null,
            cuando: e.at, ip: e.ip, dispositivo: e.user_agent, canal: e.detail?.canal ?? null,
        })),
    };
}

export async function cancelarSolicitud(schoolId: string, id: string, actorId: string, motivo: string | null): Promise<Resultado<{}>> {
    const { data, error } = await supabase.rpc('firma_cancelar__interno', { p_request: id, p_school: schoolId, p_actor: actorId, p_reason: motivo });
    if (error) throw error;
    if ((data as any)?.ok) return { ok: true };
    return (data as any)?.motivo === 'no_existe' ? falla(404, 'No encontramos esa solicitud.') : falla(409, 'Esa solicitud ya no se puede cancelar.');
}

export async function reenviarEnlace(schoolId: string, signerId: string, actorId: string): Promise<Resultado<{ enlace: EnlaceCreado }>> {
    const token = nuevoToken();
    const { data, error } = await supabase.rpc('firma_reenviar__interno', {
        p_signer: signerId, p_school: schoolId, p_token_hash: hashDeToken(token), p_actor: actorId,
    });
    if (error) throw error;
    const r = data as any;
    if (!r?.ok) return r?.motivo === 'no_existe' ? falla(404, 'No encontramos a ese firmante.') : falla(409, 'Ese enlace ya no se puede reenviar.');
    const [{ data: s }, { data: req }] = await Promise.all([
        supabase.from('signature_signers').select('id, signer_role, full_name, contact_channel, contact_email, contact_phone').eq('id', signerId).maybeSingle(),
        supabase.from('signature_requests').select('template_id, school_id').eq('id', r.request_id).maybeSingle(),
    ]);
    const f = s as any;
    const [{ data: tpl }, { data: esc }] = await Promise.all([
        supabase.from('document_templates').select('title').eq('id', (req as any).template_id).maybeSingle(),
        supabase.from('schools').select('name').eq('id', schoolId).maybeSingle(),
    ]);
    const enviado = await enviarEnlace({
        canal: f.contact_channel, correo: f.contact_email, telefono: f.contact_phone, nombre: f.full_name,
        escuela: (esc as any)?.name ?? 'La escuela', titulo: (tpl as any)?.title ?? 'un documento', token,
    });
    if (enviado) await registrarEvento({ requestId: r.request_id, schoolId, signerId, evento: 'sent', detalle: { canal: f.contact_channel } });
    return {
        ok: true,
        enlace: {
            firmanteId: f.id, nombre: f.full_name, rol: f.signer_role, canal: f.contact_channel,
            destino: f.contact_channel === 'email' ? correoEnmascarado(f.contact_email) : telefonoEnmascarado(f.contact_phone),
            enviado, url: urlDeFirma(`/firma/${token}`),
        },
    };
}

// ═══ Firmante (público, por token) ═══════════════════════════════════════════

export interface Origen { ip: string | null; ua: string | null }

const ipValida = (ip: string | null): string | null => (ip && /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : null);

/** Lo que ve la página de firma. null = enlace que no sirve (no se dice por qué). */
export async function abrirEnlace(token: string, o: Origen) {
    const { data, error } = await supabase.rpc('firma_abrir__interno', { p_token_hash: hashDeToken(token), p_ip: ipValida(o.ip), p_ua: o.ua });
    if (error) throw error;
    const d = data as any;
    if (!d) return null;
    const canales: Canal[] = [];
    if (d.contact_phone && otpPorWhatsappDisponible()) canales.push('whatsapp');
    if (d.contact_email) canales.push('email');
    // El canal del enlace va primero.
    canales.sort((a, b) => Number(b === d.contact_channel) - Number(a === d.contact_channel));
    return {
        escuela: d.school_name, titulo: d.title, deportista: d.subject_name, firmante: d.signer_name,
        calidad: d.signer_role, declaracion: d.statement_text, declaracion_sha256: d.statement_sha256,
        pide_firma_dibujada: d.requires_drawn_signature, pide_documento: d.requires_doc_number,
        tipos_de_documento: d.requires_doc_number ? TIPOS_DE_DOCUMENTO : [],
        firma_del_menor: d.assisted_name ? { nombre: d.assisted_name } : null,
        canales: canales.map((c) => ({ canal: c, destino: c === 'email' ? correoEnmascarado(d.contact_email) : telefonoEnmascarado(d.contact_phone) })),
        verificado: !!d.verified, vence_en: d.expires_at,
        texto: d.rendered_text as string,
        url_documento: await urlFirmada(d.snapshot_path),
        huella_documento: d.snapshot_sha256,
    };
}

export async function enviarCodigoDeFirma(token: string, canal: Canal, o: Origen): Promise<Resultado<{ destino: string | null }>> {
    if (canal === 'whatsapp' && !otpPorWhatsappDisponible()) return falla(400, 'Ese canal no está disponible. Prueba con el otro.');
    const tokenHash = hashDeToken(token);
    const codigo = nuevoCodigo();
    const { data, error } = await supabase.rpc('firma_otp_emitir__interno', {
        p_token_hash: tokenHash, p_channel: canal, p_code_hash: hashDeCodigo(codigo, tokenHash), p_ip: ipValida(o.ip),
    });
    if (error) throw error;
    const r = data as any;
    if (!r?.ok) {
        if (r?.motivo === 'limite') return falla(429, 'Ya te enviamos varios códigos. Espera una hora o pídele a la escuela que reenvíe el enlace.');
        if (r?.motivo === 'canal') return falla(400, 'Ese canal no está disponible. Prueba con el otro.');
        return falla(404, 'Este enlace ya no está disponible.');
    }
    const salio = await enviarCodigo(canal, r.destino, codigo, r.nombre);
    if (!salio) return falla(502, 'No pudimos enviar el código. Inténtalo de nuevo en un momento.');
    return { ok: true, destino: canal === 'email' ? correoEnmascarado(r.destino) : telefonoEnmascarado(r.destino) };
}

/** null = código que no sirve (mal, vencido o agotado: no se distingue). */
export async function verificarCodigoDeFirma(token: string, codigo: string, o: Origen): Promise<string | null> {
    const tokenHash = hashDeToken(token);
    const { data, error } = await supabase.rpc('firma_otp_verificar__interno', {
        p_token_hash: tokenHash, p_code_hash: hashDeCodigo(codigo, tokenHash), p_ip: ipValida(o.ip), p_ua: o.ua,
    });
    if (error) throw error;
    const r = data as any;
    return r?.ok ? firmarSesion(r.signer_id, tokenHash, secretoDeSesion()) : null;
}

/** La firma dibujada, reprocesada: lo que se guarda es un PNG limpio generado aquí, no el archivo recibido. */
async function pngLimpio(valor: unknown): Promise<Buffer | null> {
    const crudo = pngDeBase64(valor);
    if (!crudo) return null;
    try {
        return await sharp(crudo, { limitInputPixels: 4_000_000 })
            .resize({ width: 800, height: 320, fit: 'inside', withoutEnlargement: true })
            .flatten({ background: '#ffffff' }).png({ compressionLevel: 9 }).toBuffer();
    } catch {
        return null;
    }
}

export interface DatosDeFirma {
    sesion: unknown;
    acepta: unknown;
    firmaPng?: unknown;
    firmaDelMenorPng?: unknown;
    tipoDocumento?: unknown;
    numeroDocumento?: unknown;
}

const MENSAJE_DE_MOTIVO: Record<string, { status: number; error: string }> = {
    enlace: { status: 404, error: 'Este enlace ya no está disponible.' },
    verificacion: { status: 401, error: 'Tu verificación venció. Pide un código nuevo.' },
    declaracion: { status: 409, error: 'El documento cambió. Vuelve a abrir el enlace.' },
    falta_firma: { status: 400, error: 'Falta tu firma.' },
    falta_firma_menor: { status: 400, error: 'Falta la firma del deportista.' },
    falta_documento: { status: 400, error: 'Falta tu número de documento.' },
};

export async function firmar(token: string, p: DatosDeFirma, o: Origen): Promise<Resultado<{ completa: boolean; url_copia: string | null; faltan: number }>> {
    const tokenHash = hashDeToken(token);
    const { data: abierto, error: e0 } = await supabase.rpc('firma_abrir__interno', { p_token_hash: tokenHash, p_ip: ipValida(o.ip), p_ua: o.ua });
    if (e0) throw e0;
    const d = abierto as any;
    if (!d) return falla(404, 'Este enlace ya no está disponible.');
    // Antes de guardar ningún archivo: ¿quien llama pasó el código en ESTE enlace?
    if (!d.verified || !sesionValida(p.sesion, d.signer_id, tokenHash, secretoDeSesion())) {
        return falla(401, 'Tu verificación venció. Pide un código nuevo.');
    }
    if (p.acepta !== true) return falla(400, 'Marca que leíste y aceptas el documento.');

    const cuerpo: Record<string, unknown> = { statement_sha256: d.statement_sha256, ip: ipValida(o.ip), user_agent: o.ua };

    if (d.requires_doc_number) {
        const llave = llaveDoc();
        const numero = normalizarDocumento(p.numeroDocumento);
        const tipo = (TIPOS_DE_DOCUMENTO as readonly string[]).includes(String(p.tipoDocumento)) ? String(p.tipoDocumento) : null;
        if (!llave) return falla(503, 'No podemos recibir tu documento en este momento.');
        if (!numero || !tipo) return falla(400, 'Revisa el tipo y el número de tu documento.');
        cuerpo.doc_type = tipo;
        cuerpo.doc_number_enc = cifrarDocumento(numero, llave);
        cuerpo.doc_number_last4 = ultimos4(numero);
    }

    const subidas: string[] = [];
    const subir = async (png: Buffer, firmanteId: string): Promise<string> => {
        const ruta = RUTA_FIRMA(d.school_id, d.request_id, firmanteId);
        // upsert: un reintento del mismo firmante (todavía sin firmar) reemplaza su propio trazo.
        const r = await supabase.storage.from(BUCKET_FIRMAS).upload(ruta, png, { contentType: 'image/png', upsert: true });
        if (r.error) throw r.error;
        subidas.push(ruta);
        return ruta;
    };
    if (d.requires_drawn_signature) {
        const png = await pngLimpio(p.firmaPng);
        if (!png) return falla(400, 'Falta tu firma. Dibújala en el recuadro.');
        cuerpo.signature_image_path = await subir(png, d.signer_id);
        cuerpo.signature_image_sha256 = sha256(png);
        if (d.assisted_name) {
            const pngMenor = await pngLimpio(p.firmaDelMenorPng);
            if (!pngMenor) return falla(400, `Falta la firma de ${d.assisted_name}.`);
            const { data: asistido } = await supabase.from('signature_signers').select('id').eq('assisted_by', d.signer_id).maybeSingle();
            cuerpo.assisted_image_path = await subir(pngMenor, (asistido as any)?.id ?? `${d.signer_id}-asistido`);
            cuerpo.assisted_image_sha256 = sha256(pngMenor);
        }
    }

    const { data, error } = await supabase.rpc('firma_completar__interno', { p_token_hash: tokenHash, p: cuerpo });
    if (error) throw error;
    const r = data as any;
    if (!r?.ok) {
        if (subidas.length > 0) await supabase.storage.from(BUCKET_FIRMAS).remove(subidas);   // no se firmó: el trazo no es evidencia
        const m = MENSAJE_DE_MOTIVO[r?.motivo] ?? MENSAJE_DE_MOTIVO.enlace;
        return falla(m.status, m.error);
    }

    let urlCopia: string | null = null;
    if (r.sellar) {
        const sellada = await sellarSolicitud(r.request_id).catch(() => false);
        if (sellada) urlCopia = await entregarCopias(r.request_id, r.signer_id);
        await avisarALaEscuela(d.school_id, r.request_id, d.subject_name, d.title, 'firmado');
    }
    const { count } = await supabase.from('signature_signers').select('id', { count: 'exact', head: true })
        .eq('request_id', r.request_id).neq('status', 'signed');
    return { ok: true, completa: !!r.sellar, url_copia: urlCopia, faltan: count ?? 0 };
}

export async function rechazar(token: string, sesion: unknown, motivo: string | null, o: Origen): Promise<Resultado<{}>> {
    const tokenHash = hashDeToken(token);
    const { data: abierto } = await supabase.rpc('firma_abrir__interno', { p_token_hash: tokenHash, p_ip: ipValida(o.ip), p_ua: o.ua });
    const d = abierto as any;
    if (!d) return falla(404, 'Este enlace ya no está disponible.');
    if (!d.verified || !sesionValida(sesion, d.signer_id, tokenHash, secretoDeSesion())) {
        return falla(401, 'Tu verificación venció. Pide un código nuevo.');
    }
    const { data, error } = await supabase.rpc('firma_rechazar__interno', { p_token_hash: tokenHash, p_reason: motivo, p_ip: ipValida(o.ip), p_ua: o.ua });
    if (error) throw error;
    if (!(data as any)?.ok) return falla(409, 'No se pudo registrar. Vuelve a abrir el enlace.');
    await avisarALaEscuela(d.school_id, d.request_id, d.subject_name, d.title, 'rechazado');
    return { ok: true };
}

// ═══ Sellado, copias y avisos ════════════════════════════════════════════════

const CALIDAD = (s: any): string => (s.signer_role === 'guardian' ? `Acudiente${s.relationship ? ` (${s.relationship})` : ''}` : 'Deportista');
const METODO = (s: any, asistidoPor: string | null): string => (s.assisted_by
    ? `Firma asistida en la sesión verificada de ${asistidoPor ?? 'su acudiente'}`
    : `Enlace personal con código por ${s.verified_channel === 'whatsapp' ? 'WhatsApp' : 'correo'}`);

/** Genera el PDF final, lo guarda y registra su huella. Idempotente. true = quedó sellada. */
export async function sellarSolicitud(requestId: string): Promise<boolean> {
    const { data: r } = await supabase.from('signature_requests')
        .select('id, school_id, template_id, template_version, subject_name, snapshot_sha256, rendered_text, status, final_pdf_sha256')
        .eq('id', requestId).maybeSingle();
    const req = r as any;
    if (!req || req.status !== 'signed') return false;
    if (req.final_pdf_sha256) return true;

    const [{ data: tpl }, { data: esc }, { data: fs }, { data: evs }] = await Promise.all([
        supabase.from('document_templates').select('title, statement_text').eq('id', req.template_id).maybeSingle(),
        supabase.from('schools').select('name').eq('id', req.school_id).maybeSingle(),
        supabase.from('signature_signers').select('*').eq('request_id', requestId).order('created_at'),
        supabase.from('signature_events').select('seq, signer_id, event, at, ip, user_agent, event_hash').eq('request_id', requestId).order('seq'),
    ]);
    const firmantes = (fs ?? []) as any[];
    if (firmantes.some((s) => s.status !== 'signed')) return false;
    const nombreDe = new Map(firmantes.map((s) => [s.id, s.full_name as string]));

    const delPdf: FirmanteDelPdf[] = [];
    for (const s of firmantes) {
        let png: Buffer | null = null;
        if (s.signature_image_path) {
            const bajada = await supabase.storage.from(BUCKET_FIRMAS).download(s.signature_image_path);
            if (bajada.data) {
                png = Buffer.from(await bajada.data.arrayBuffer());
                // La imagen debe ser la misma que se registró al firmar.
                if (sha256(png) !== s.signature_image_sha256) return false;
            }
        }
        delPdf.push({
            nombre: s.full_name, calidad: CALIDAD(s), metodo: METODO(s, s.assisted_by ? nombreDe.get(s.assisted_by) ?? null : null),
            firmadoEn: s.signed_at, firmaPng: png, documentoUlt4: s.doc_number_last4, tipoDocumento: s.doc_type,
            correo: s.contact_email, telefono: s.contact_phone,
        });
    }
    const eventos = (evs ?? []) as any[];
    const delCertificado: EventoDelPdf[] = eventos
        .filter((e) => e.event !== 'otp_fail')
        .map((e) => ({
            cuando: e.at, que: NOMBRE_DE_EVENTO[e.event] ?? e.event, quien: e.signer_id ? nombreDe.get(e.signer_id) ?? null : null,
            ip: e.ip, dispositivo: e.user_agent,
        }));

    const pdf = await renderPdfFinal({
        escuela: (esc as any)?.name ?? 'La escuela', titulo: (tpl as any)?.title ?? 'Documento', texto: req.rendered_text,
        solicitudId: req.id, deportista: req.subject_name, hashCongelado: req.snapshot_sha256,
        declaracion: (tpl as any)?.statement_text ?? '', versionPlantilla: req.template_version,
        firmantes: delPdf, eventos: delCertificado, ultimoHashDeCadena: eventos.length ? eventos[eventos.length - 1].event_hash : null,
    });

    const ruta = RUTA_FINAL(req.school_id, requestId);
    let definitivo = pdf;
    const subida = await supabase.storage.from(BUCKET_FIRMAS).upload(ruta, pdf, { contentType: 'application/pdf', upsert: false });
    if (subida.error) {
        // Ya existe (un intento anterior subió y no alcanzó a registrar): manda el que está guardado.
        const previo = await supabase.storage.from(BUCKET_FIRMAS).download(ruta);
        if (!previo.data) throw subida.error;
        definitivo = Buffer.from(await previo.data.arrayBuffer());
    }
    const { data, error } = await supabase.rpc('firma_sellar__interno', {
        p_request: requestId, p_final_path: ruta, p_final_sha256: sha256(definitivo),
    });
    if (error) throw error;
    return !!(data as any)?.ok;
}

/** Deja a cada firmante con enlace su copia (7 días) y devuelve la URL corta del que acaba de firmar. */
async function entregarCopias(requestId: string, quienAcabaDeFirmar: string): Promise<string | null> {
    const [{ data: r }, { data: fs }] = await Promise.all([
        supabase.from('signature_requests').select('school_id, template_id, final_pdf_path').eq('id', requestId).maybeSingle(),
        supabase.from('signature_signers').select('id, full_name, contact_channel, contact_email').eq('request_id', requestId).neq('contact_channel', 'assisted'),
    ]);
    const req = r as any;
    if (!req?.final_pdf_path) return null;
    const [{ data: tpl }, { data: esc }] = await Promise.all([
        supabase.from('document_templates').select('title').eq('id', req.template_id).maybeSingle(),
        supabase.from('schools').select('name').eq('id', req.school_id).maybeSingle(),
    ]);
    const vence = new Date(Date.now() + DIAS_DE_COPIA * 86_400_000).toISOString();
    for (const s of (fs ?? []) as any[]) {
        const token = nuevoToken();
        await supabase.from('signature_signers').update({ copy_token_hash: hashDeToken(token), copy_expires_at: vence }).eq('id', s.id);
        let porCorreo = false;
        if (s.contact_email) {
            const envio = await emailClient.send({
                to: s.contact_email,
                subject: `Tu copia de «${(tpl as any)?.title ?? 'documento'}»`,
                html: correoHtml('Aquí está tu copia', [
                    `Hola ${escapeHtml(s.full_name)}, el documento «${escapeHtml((tpl as any)?.title ?? '')}» de ${escapeHtml((esc as any)?.name ?? 'la escuela')} ya quedó firmado.`,
                    'Puedes descargarlo durante 7 días.',
                ], { texto: 'Descargar', url: urlDeFirma(`/firma/copia/${token}`) }),
            }).catch(() => null);
            porCorreo = !!(envio as any)?.success && !(envio as any)?.simulated;
        }
        await registrarEvento({
            requestId, schoolId: req.school_id, signerId: s.id, evento: 'copy_sent',
            detalle: { por: porCorreo ? 'correo' : (s.id === quienAcabaDeFirmar ? 'pantalla' : 'pendiente') },
        });
    }
    return urlFirmada(req.final_pdf_path, 'documento-firmado.pdf');
}

/** Canjea el enlace de copia por una URL corta del PDF final. null si no sirve. */
export async function urlDeCopia(token: string): Promise<string | null> {
    const { data: s } = await supabase.from('signature_signers').select('request_id, copy_expires_at')
        .eq('copy_token_hash', hashDeToken(token)).maybeSingle();
    const f = s as any;
    if (!f || !f.copy_expires_at || new Date(f.copy_expires_at).getTime() <= Date.now()) return null;
    const { data: r } = await supabase.from('signature_requests').select('final_pdf_path').eq('id', f.request_id).maybeSingle();
    const ruta = (r as any)?.final_pdf_path;
    return ruta ? urlFirmada(ruta, 'documento-firmado.pdf') : null;
}

export async function verificarHuella(huella: string): Promise<{ coincide: boolean; sellado_en?: string }> {
    const { data, error } = await supabase.rpc('firma_verificar_hash__interno', { p_sha256: huella });
    if (error) throw error;
    return (data as any) ?? { coincide: false };
}

/** Aviso in-app al dueño y a la administración activa de la escuela (un solo insert). */
async function avisarALaEscuela(schoolId: string, requestId: string, deportista: string, titulo: string, que: 'firmado' | 'rechazado') {
    try {
        const [{ data: esc }, { data: miembros }] = await Promise.all([
            supabase.from('schools').select('owner_id').eq('id', schoolId).maybeSingle(),
            supabase.from('school_members').select('profile_id').eq('school_id', schoolId).eq('status', 'active')
                .in('role', ['owner', 'admin', 'school_admin']).limit(20),
        ]);
        const destinatarios = new Set<string>([(esc as any)?.owner_id, ...((miembros ?? []) as any[]).map((m) => m.profile_id)].filter(Boolean));
        if (destinatarios.size === 0) return;
        await supabase.from('notifications').insert([...destinatarios].map((uid) => ({
            user_id: uid, school_id: schoolId, type: 'firma_documento', category: 'system',
            title: que === 'firmado' ? 'Documento firmado' : 'Firma rechazada',
            message: que === 'firmado' ? `${deportista}: «${titulo}» quedó firmado.` : `${deportista}: no aceptaron «${titulo}».`,
            link: `/school/firmas?solicitud=${requestId}`,
        })));
    } catch { /* el aviso no decide nada */ }
}
