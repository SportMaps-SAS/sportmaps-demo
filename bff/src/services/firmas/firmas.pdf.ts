/**
 * firmas.pdf — los dos PDF de una firma, con pdfkit (sin navegador, sin pdf-lib).
 *
 *   · Documento congelado: lo que el firmante lee. Se genera al crear la solicitud.
 *   · PDF final: el mismo texto + un bloque por firmante + el certificado de
 *     evidencias. Se genera cuando firman todos.
 *
 * Todo el contenido entra como TEXTO: nada de lo que escribe la escuela o la
 * familia se interpreta como formato.
 */
import PDFDocument from 'pdfkit';
import { documentoEnmascarado, correoEnmascarado, telefonoEnmascarado, fechaDoble, fechaLarga } from './firmas.puro';

const TINTA = '#1f2937';
const GRIS = '#6b7280';
const LINEA = '#e5e7eb';
const VERDE = '#248223';

/**
 * Las fuentes estándar de PDF (Helvetica) cubren Latin-1: tildes y ñ sí, emojis
 * y otros alfabetos no. Lo que no cabe se cambia por «?» para que el PDF nunca
 * se rompa ni salga con símbolos corridos.
 */
export function textoSeguro(s: string): string {
    return String(s ?? '')
        .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
        .replace(/…/g, '...').replace(/•/g, '-').replace(/ /g, ' ')
        // eslint-disable-next-line no-control-regex
        .replace(/[^\u0009\u000a\u000d -~¡-ÿ]/gu, '?');
}

function aBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const partes: Buffer[] = [];
        doc.on('data', (c: Buffer) => partes.push(c));
        doc.on('end', () => resolve(Buffer.concat(partes)));
        doc.on('error', reject);
        doc.end();
    });
}

function nuevoDocumento(titulo: string): PDFKit.PDFDocument {
    return new PDFDocument({
        size: 'LETTER', margins: { top: 64, bottom: 64, left: 64, right: 64 },
        info: { Title: textoSeguro(titulo), Producer: 'SportMaps', Creator: 'SportMaps' },
    });
}

function encabezado(doc: PDFKit.PDFDocument, escuela: string, titulo: string): void {
    doc.font('Helvetica').fontSize(9).fillColor(GRIS).text(textoSeguro(escuela), { align: 'left' });
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(16).fillColor(TINTA).text(textoSeguro(titulo), { align: 'left' });
    doc.moveDown(0.4);
    const y = doc.y;
    doc.moveTo(doc.page.margins.left, y).lineTo(doc.page.width - doc.page.margins.right, y).lineWidth(1).strokeColor(VERDE).stroke();
    doc.moveDown(1);
}

function cuerpo(doc: PDFKit.PDFDocument, texto: string): void {
    doc.font('Helvetica').fontSize(11).fillColor(TINTA);
    for (const parrafo of textoSeguro(texto).replace(/\r\n/g, '\n').split('\n')) {
        if (parrafo.trim() === '') doc.moveDown(0.6);
        else doc.text(parrafo, { align: 'justify', lineGap: 2 });
    }
}

export interface DatosDeDocumento {
    escuela: string;
    titulo: string;
    texto: string;
}

/** El documento congelado: lo que se le muestra al firmante. */
export function renderDocumentoCongelado(d: DatosDeDocumento): Promise<Buffer> {
    const doc = nuevoDocumento(d.titulo);
    encabezado(doc, d.escuela, d.titulo);
    cuerpo(doc, d.texto);
    return aBuffer(doc);
}

export interface FirmanteDelPdf {
    nombre: string;
    calidad: string;                 // «Acudiente (madre)», «Deportista»
    metodo: string;                  // «Enlace con código por WhatsApp»
    firmadoEn: string;
    firmaPng: Buffer | null;
    documentoUlt4: string | null;
    tipoDocumento: string | null;
    correo: string | null;
    telefono: string | null;
}

export interface EventoDelPdf {
    cuando: string;
    que: string;
    quien: string | null;
    ip: string | null;
    dispositivo: string | null;
}

export interface DatosDelPdfFinal extends DatosDeDocumento {
    solicitudId: string;
    deportista: string;
    hashCongelado: string;
    declaracion: string;
    versionPlantilla: number;
    firmantes: FirmanteDelPdf[];
    eventos: EventoDelPdf[];
    ultimoHashDeCadena: string | null;
}

function renglon(doc: PDFKit.PDFDocument, etiqueta: string, valor: string): void {
    doc.font('Helvetica-Bold').fontSize(9).fillColor(GRIS).text(textoSeguro(etiqueta), { continued: true });
    doc.font('Helvetica').fillColor(TINTA).text(`  ${textoSeguro(valor)}`);
}

/** El PDF final: documento + bloques de firma + certificado de evidencias. */
export function renderPdfFinal(d: DatosDelPdfFinal): Promise<Buffer> {
    const doc = nuevoDocumento(d.titulo);
    const ancho = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    encabezado(doc, d.escuela, d.titulo);
    cuerpo(doc, d.texto);

    // ── Firmas ──
    doc.moveDown(1.5);
    for (const f of d.firmantes) {
        if (doc.y > doc.page.height - doc.page.margins.bottom - 150) doc.addPage();
        const y0 = doc.y;
        if (f.firmaPng) {
            try { doc.image(f.firmaPng, doc.page.margins.left, y0, { fit: [200, 70] }); } catch { /* imagen ilegible: queda la evidencia escrita */ }
        }
        doc.y = y0 + 74;
        doc.moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.margins.left + 240, doc.y).lineWidth(0.7).strokeColor(TINTA).stroke();
        doc.moveDown(0.3);
        doc.font('Helvetica-Bold').fontSize(10).fillColor(TINTA).text(textoSeguro(f.nombre));
        doc.font('Helvetica').fontSize(9).fillColor(GRIS).text(textoSeguro(f.calidad));
        doc.text(textoSeguro(`Firmado electrónicamente el ${fechaDoble(f.firmadoEn)}`));
        doc.text(textoSeguro(f.metodo));
        doc.moveDown(1);
    }

    // ── Certificado de evidencias ──
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(14).fillColor(TINTA).text('Certificado de evidencias de firma electrónica');
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(9).fillColor(GRIS).text(
        'Firma electrónica simple. Este certificado hace parte del documento y describe cómo se identificó a cada firmante y qué aceptó.',
        { width: ancho });
    doc.moveDown(0.8);

    renglon(doc, 'Solicitud', d.solicitudId);
    renglon(doc, 'Escuela', d.escuela);
    renglon(doc, 'Documento', `${d.titulo} (versión ${d.versionPlantilla})`);
    renglon(doc, 'Deportista', d.deportista);
    renglon(doc, 'Huella SHA-256 del documento presentado', d.hashCongelado);
    renglon(doc, 'Generado', fechaLarga(new Date()));
    doc.moveDown(0.8);

    doc.font('Helvetica-Bold').fontSize(10).fillColor(TINTA).text('Declaración aceptada por cada firmante');
    doc.font('Helvetica').fontSize(9).fillColor(TINTA).text(textoSeguro(`«${d.declaracion}»`), { width: ancho });
    doc.moveDown(0.8);

    doc.font('Helvetica-Bold').fontSize(10).fillColor(TINTA).text('Firmantes');
    doc.moveDown(0.2);
    for (const f of d.firmantes) {
        doc.font('Helvetica-Bold').fontSize(9).fillColor(TINTA).text(textoSeguro(`${f.nombre} · ${f.calidad}`));
        const datos = [
            f.documentoUlt4 ? `${f.tipoDocumento ?? 'Documento'} ${documentoEnmascarado(f.documentoUlt4)}` : null,
            f.correo ? `Correo ${correoEnmascarado(f.correo)}` : null,
            f.telefono ? `Teléfono ${telefonoEnmascarado(f.telefono)}` : null,
        ].filter(Boolean).join(' · ');
        doc.font('Helvetica').fontSize(9).fillColor(GRIS);
        if (datos) doc.text(textoSeguro(datos));
        doc.text(textoSeguro(`${f.metodo} · ${fechaDoble(f.firmadoEn)}`));
        doc.moveDown(0.4);
    }
    doc.moveDown(0.4);

    doc.font('Helvetica-Bold').fontSize(10).fillColor(TINTA).text('Línea de tiempo');
    doc.moveDown(0.2);
    for (const e of d.eventos) {
        if (doc.y > doc.page.height - doc.page.margins.bottom - 40) doc.addPage();
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(TINTA)
            .text(textoSeguro(`${e.que}${e.quien ? ` · ${e.quien}` : ''}`));
        const pie = [fechaDoble(e.cuando), e.ip ? `IP ${e.ip}` : null, e.dispositivo ? e.dispositivo.slice(0, 110) : null]
            .filter(Boolean).join(' · ');
        doc.font('Helvetica').fontSize(8).fillColor(GRIS).text(textoSeguro(pie), { width: ancho });
        doc.moveDown(0.25);
    }

    doc.moveDown(0.6);
    const y = doc.y;
    doc.moveTo(doc.page.margins.left, y).lineTo(doc.page.width - doc.page.margins.right, y).lineWidth(0.5).strokeColor(LINEA).stroke();
    doc.moveDown(0.5);
    doc.font('Helvetica').fontSize(8).fillColor(GRIS).text(textoSeguro(
        `Huella del último evento de la cadena: ${d.ultimoHashDeCadena ?? 'no disponible'}. `
        + 'Para comprobar que este archivo no fue alterado, súbelo en app.sportmaps.co/verificar-firma: '
        + 'la página compara su huella con la registrada al sellarlo.'), { width: ancho });

    return aBuffer(doc);
}
