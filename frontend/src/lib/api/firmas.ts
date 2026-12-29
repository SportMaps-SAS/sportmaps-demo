/**
 * Cliente de la firma electrónica de documentos.
 * Contratos: bff/src/routes/firmas.routes.ts (panel de la escuela, con sesión) y
 * bff/src/routes/firmas-publico.routes.ts (página de firma, sin sesión: el token es la credencial).
 */
import { bffClient } from '@/lib/api/bffClient';

const enc = encodeURIComponent;

// ─── Panel de la escuela ─────────────────────────────────────────────────────

export type QuienFirma = 'guardian' | 'athlete' | 'both';
export type TipoSujeto = 'child' | 'profile' | 'unregistered';
export type CanalDeFirma = 'whatsapp' | 'email';

export interface Plantilla {
    id: string;
    doc_key: string;
    version: number;
    title: string;
    body_text: string;
    statement_text: string;
    variables: string[];
    requires_signer: QuienFirma;
    requires_drawn_signature: boolean;
    requires_doc_number: boolean;
    status: 'active' | 'archived';
    created_at: string;
}

export interface RespuestaPlantillas {
    plantillas: Plantilla[];
    campos: { campo: string; etiqueta: string }[];
    puede_pedir_documento: boolean;
    codigo_por_whatsapp: boolean;
}

export interface PlantillaNueva {
    titulo: string;
    cuerpo: string;
    declaracion: string;
    quien_firma: QuienFirma;
    firma_dibujada: boolean;
    pide_documento: boolean;
    doc_key?: string | null;
}

export interface DeportistaEncontrado { tipo: TipoSujeto; id: string; nombre: string }

export interface FichaParaFirmar {
    nombre: string;
    es_menor: boolean | null;
    deportista: { correo: string | null; telefono: string | null };
    acudiente: { nombre: string | null; correo: string | null; telefono: string | null };
}

export interface ContactoDeFirmante {
    nombre?: string | null;
    parentesco?: string | null;
    canal?: CanalDeFirma | null;
    correo?: string | null;
    telefono?: string | null;
}

export interface SolicitudNueva {
    template_id: string;
    sujeto: { tipo: TipoSujeto; id: string };
    es_menor?: boolean | null;
    acudiente?: ContactoDeFirmante | null;
    deportista?: ContactoDeFirmante | null;
}

export interface EnlaceCreado {
    firmanteId: string;
    nombre: string;
    rol: 'guardian' | 'athlete';
    canal: CanalDeFirma;
    destino: string | null;
    enviado: boolean;
    url: string;
}

export type EstadoDeSolicitud = 'pending' | 'viewed' | 'signed' | 'declined' | 'expired' | 'cancelled';
export type EstadoDeFirmante = 'pending' | 'viewed' | 'verified' | 'signed' | 'declined' | 'revoked';

export interface FirmanteDelPanel {
    id: string;
    rol: 'guardian' | 'athlete';
    nombre: string;
    parentesco: string | null;
    canal: CanalDeFirma | 'assisted';
    correo: string | null;
    telefono: string | null;
    documento: string | null;
    estado: EstadoDeFirmante;
    asistido: boolean;
    verificado_por: CanalDeFirma | null;
    firmado_en: string | null;
    rechazado_en: string | null;
    motivo_rechazo: string | null;
}

export interface SolicitudDelPanel {
    id: string;
    titulo: string;
    version: number;
    deportista: string;
    es_menor: boolean;
    estado: EstadoDeSolicitud;
    vence_en: string;
    creada_en: string;
    completada_en: string | null;
    sellada: boolean;
    firmantes: FirmanteDelPanel[];
}

export interface DetalleDeSolicitud extends Omit<SolicitudDelPanel, 'sellada'> {
    declaracion: string;
    sellada_en: string | null;
    motivo_cancelacion: string | null;
    huella_documento: string;
    huella_final: string | null;
    cadena_integra: boolean;
    url_documento: string | null;
    url_final: string | null;
    eventos: { que: string; tipo: string; quien: string | null; cuando: string; ip: string | null; dispositivo: string | null; canal: string | null }[];
}

const base = (schoolId: string) => `/api/v1/firmas/${enc(schoolId)}`;

export const firmasApi = {
    plantillas: (s: string) => bffClient.get<RespuestaPlantillas>(`${base(s)}/plantillas`),
    crearPlantilla: (s: string, p: PlantillaNueva) => bffClient.post<{ plantilla: Plantilla }>(`${base(s)}/plantillas`, p),
    archivarPlantilla: (s: string, id: string, archivar: boolean) =>
        bffClient.post<{ ok: true }>(`${base(s)}/plantillas/${enc(id)}/archivar`, { archivar }),
    buscarDeportistas: (s: string, q: string) =>
        bffClient.get<{ deportistas: DeportistaEncontrado[] }>(`${base(s)}/deportistas?q=${enc(q)}`),
    ficha: (s: string, tipo: TipoSujeto, id: string) => bffClient.get<FichaParaFirmar>(`${base(s)}/deportistas/${tipo}/${enc(id)}`),
    solicitudes: (s: string) => bffClient.get<{ solicitudes: SolicitudDelPanel[] }>(`${base(s)}/solicitudes`),
    crearSolicitud: (s: string, p: SolicitudNueva) => bffClient.post<{ id: string; enlaces: EnlaceCreado[] }>(`${base(s)}/solicitudes`, p),
    detalle: (s: string, id: string) => bffClient.get<DetalleDeSolicitud>(`${base(s)}/solicitudes/${enc(id)}`),
    cancelar: (s: string, id: string, motivo: string | null) =>
        bffClient.post<{ ok: true }>(`${base(s)}/solicitudes/${enc(id)}/cancelar`, { motivo }),
    reenviar: (s: string, firmanteId: string) => bffClient.post<{ enlace: EnlaceCreado }>(`${base(s)}/firmantes/${enc(firmanteId)}/reenviar`, {}),
};

// ─── Página pública de firma ─────────────────────────────────────────────────

export interface VistaDeFirma {
    escuela: string;
    titulo: string;
    deportista: string;
    firmante: string;
    calidad: 'guardian' | 'athlete';
    texto: string;
    declaracion: string;
    pide_firma_dibujada: boolean;
    pide_documento: boolean;
    tipos_de_documento: string[];
    firma_del_menor: { nombre: string } | null;
    canales: { canal: CanalDeFirma; destino: string | null }[];
    verificado: boolean;
    vence_en: string;
    url_documento: string | null;
    huella_documento: string;
}

export interface DatosParaFirmar {
    acepta: boolean;
    firma?: string | null;
    firma_del_menor?: string | null;
    tipo_documento?: string | null;
    numero_documento?: string | null;
}

const pub = (token: string) => `/api/v1/public/firma/${enc(token)}`;

export const firmaPublicaApi = {
    abrir: (token: string) => bffClient.get<VistaDeFirma>(pub(token), undefined, 'public'),
    pedirCodigo: (token: string, canal: CanalDeFirma) =>
        bffClient.post<{ enviado: true; destino: string | null }>(`${pub(token)}/codigo`, { canal }, undefined, 'public'),
    verificarCodigo: (token: string, codigo: string) =>
        bffClient.post<{ sesion: string; minutos: number }>(`${pub(token)}/verificar`, { codigo }, undefined, 'public'),
    // La sesión va en una cabecera y vive solo en la memoria de la página (nunca en localStorage).
    firmar: (token: string, sesion: string, datos: DatosParaFirmar) =>
        bffClient.post<{ firmado: true; completa: boolean; faltan: number; url_copia: string | null }>(
            `${pub(token)}/firmar`, datos, { 'X-Firma-Sesion': sesion }, 'public'),
    rechazar: (token: string, sesion: string, motivo: string | null) =>
        bffClient.post<{ rechazado: true }>(`${pub(token)}/rechazar`, { motivo }, { 'X-Firma-Sesion': sesion }, 'public'),
    copia: (token: string) => bffClient.get<{ url: string }>(`/api/v1/public/firma/copia/${enc(token)}`, undefined, 'public'),
    verificarHuella: (huella: string) =>
        bffClient.post<{ coincide: boolean; sellado_en?: string }>('/api/v1/public/firma/verificar-huella', { huella }, undefined, 'public'),
};

/** SHA-256 de un archivo, calculado en el navegador: el archivo no sale del dispositivo. */
export async function huellaDeArchivo(archivo: Blob): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', await archivo.arrayBuffer());
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const fechaBogota = (iso: string | null | undefined): string => (iso
    ? new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '');
