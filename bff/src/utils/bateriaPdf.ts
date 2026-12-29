/**
 * Batería de pruebas — dibujo de los PDFs (spec docs/specs/bateria-de-pruebas.md §8.1 y §8.2).
 *
 *  - Individual: UNA página carta, vertical. Banda con los colores y el escudo del club,
 *    las dos cajas TÉCNICO / FÍSICO, técnicas en barras con semáforo, físicas con su
 *    nivel, medidas y saltos con flecha frente a la jornada anterior cerrada,
 *    fortalezas / a mejorar, observación general, quién cerró y el pie.
 *  - Resumen de la jornada: carta horizontal, tabla de hasta 60 deportistas.
 *
 * Sin I/O: recibe el informe ya armado (services/bateria-informe.service.ts) y la marca.
 * Fuente Helvetica (WinAnsi), como los demás PDFs: acentos, ñ, «», · y — salen bien;
 * las flechas NO existen en esa fuente, por eso se dibujan como triángulos.
 *
 * ALTO / MEDIO / BAJO SÍ son semáforo en esta batería (§3.5): verde, ámbar y rojo
 * solo para esos tres; «Sin baremo» y «Falta edad/sexo» van en gris.
 */
import PDFDocument from 'pdfkit';
import type {
    Calificacion, FilaResumen, InformeBateria, LineaFisica, LineaMedida, LineaPrueba, NivelBateria, ResumenJornada, Tendencia,
} from '../services/bateria-informe.service';

export interface MarcaBateriaPdf {
    clubName: string;
    primaryColor: string;
    secondaryColor: string;
    /** Escudo del club (PNG/JPG). null = sin escudo: solo el nombre en la banda. */
    logo: Buffer | null;
}

const INK = '#1f2937';
const MUTED = '#6b7280';
const HAIRLINE = '#e5e7eb';
const GRIS = '#9ca3af';
const FONDO_BARRA = '#f3f4f6';
export const SEMAFORO: Record<Calificacion, string> = { alto: '#16a34a', medio: '#d97706', bajo: '#dc2626' };
const ETIQUETA: Record<NivelBateria, string> = {
    alto: 'ALTO', medio: 'MEDIO', bajo: 'BAJO', sin_baremo: 'Sin baremo', falta_datos: 'Falta edad/sexo',
};
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

// ─────────────────────────────── utilidades puras ───────────────────────────────

/** «70 %» / «57,5 %» a partir de una fracción (mismo criterio que pct() del frontend). */
export function pct(v: number | null | undefined): string {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    const n = Math.round(v * 1000) / 10;
    return `${Number.isInteger(n) ? n : n.toFixed(1).replace('.', ',')} %`;
}

/** Número con coma decimal y signo menos de verdad («-5» en Helvetica: el «−» no existe en WinAnsi). */
export function numero(v: number | null | undefined): string {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    const n = Math.round(v * 10) / 10;
    return Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',');
}

/** «2026-12-03» (o un timestamptz) → «3 de diciembre de 2026», en hora de Colombia (UTC−5, sin horario de verano). */
export function fechaLarga(valor: string | null | undefined): string {
    if (!valor) return '';
    let ymd = valor.slice(0, 10);
    if (valor.length > 10) {
        const t = Date.parse(valor);
        if (Number.isFinite(t)) ymd = new Date(t - 5 * 3600 * 1000).toISOString().slice(0, 10);
    }
    const [a, m, d] = ymd.split('-').map(Number);
    if (!a || !m || !d) return valor;
    return `${d} de ${MESES[m - 1]} de ${a}`;
}

/**
 * Varios días en una frase: «16 y 17 de diciembre de 2026», «30 de noviembre y 1 de diciembre de 2026».
 * Entra AAAA-MM-DD; lo que no sea fecha se ignora.
 */
export function diasJuntos(fechas: string[] | null | undefined): string {
    const ds = [...new Set((fechas ?? []).map((f) => String(f).slice(0, 10)).filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f)))].sort()
        .map((f) => { const [a, m, d] = f.split('-').map(Number); return { a, m, d }; });
    if (!ds.length) return '';
    const unir = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}` : xs[0]);
    // Se agrupa por mes: dentro de un mes solo van los números.
    const grupos: { a: number; m: number; dias: number[] }[] = [];
    for (const x of ds) {
        const g = grupos[grupos.length - 1];
        if (g && g.a === x.a && g.m === x.m) g.dias.push(x.d); else grupos.push({ a: x.a, m: x.m, dias: [x.d] });
    }
    const unAnio = grupos.every((g) => g.a === grupos[0].a);
    const partes = grupos.map((g) => `${unir(g.dias.map(String))} de ${MESES[g.m - 1]}${unAnio ? '' : ` de ${g.a}`}`);
    return unAnio ? `${unir(partes)} de ${grupos[0].a}` : unir(partes);
}

function hex(c: string, fallback: string): string {
    return HEX_RE.test(c) ? c : fallback;
}

function luminancia(c: string): number {
    const h = hex(c, '#000000');
    const canal = (i: number) => {
        const v = parseInt(h.slice(i, i + 2), 16) / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * canal(1) + 0.7152 * canal(3) + 0.0722 * canal(5);
}

/** Texto sobre un fondo: blanco o casi negro, el que tenga MÁS contraste (WCAG). */
export function colorTextoSobre(fondo: string): '#ffffff' | '#111111' {
    const l = luminancia(fondo);
    const conBlanco = 1.05 / (l + 0.05);
    const conNegro = (l + 0.05) / (luminancia('#111111') + 0.05);
    return conBlanco >= conNegro ? '#ffffff' : '#111111';
}

const colorNivel = (n: NivelBateria | null | undefined) =>
    n === 'alto' || n === 'medio' || n === 'bajo' ? SEMAFORO[n] : GRIS;

/** Nombre corto para cabeceras de tabla: sin «(1 min)», sin «Salto », primera palabra. */
export function nombreCorto(nombre: string): string {
    const limpio = nombre.replace(/\s*\(.*?\)\s*/g, ' ').replace(/^salto\s+(con\s+|de\s+)?/i, '').trim();
    const primera = limpio.split(/\s+/)[0] ?? limpio;
    return primera.charAt(0).toUpperCase() + primera.slice(1);
}

/** Documento base: carta, márgenes de 36 pt, páginas en búfer (para el pie al final). */
export function crearDocBateria(horizontal = false): PDFKit.PDFDocument {
    return new PDFDocument({ size: 'LETTER', layout: horizontal ? 'landscape' : 'portrait', margin: 36, bufferPages: true });
}

// ─────────────────────────────── primitivas ───────────────────────────────

/** Triángulo ↑ / ↓ (la fuente no tiene flechas) o «=». Centrado en (x, y). */
function flecha(doc: PDFKit.PDFDocument, x: number, y: number, t: Tendencia | null) {
    if (!t) return;
    if (t === 'igual') {
        doc.fillColor(GRIS).font('Helvetica-Bold').fontSize(9).text('=', x - 3, y - 5, { width: 8, lineBreak: false });
        return;
    }
    const s = 3.6;
    doc.save();
    if (t === 'sube') doc.polygon([x - s, y + s * 0.8], [x + s, y + s * 0.8], [x, y - s]).fill(SEMAFORO.alto);
    else doc.polygon([x - s, y - s * 0.8], [x + s, y - s * 0.8], [x, y + s]).fill(SEMAFORO.bajo);
    doc.restore();
}

/** Banda superior con color y escudo del club. Devuelve el y donde sigue el contenido. */
function banda(doc: PDFKit.PDFDocument, marca: MarcaBateriaPdf, alto: number, titulo: string, subtitulo: string, derecha: string[], anchoDerecha = 170): number {
    const W = doc.page.width;
    const M = 36;
    const fondo = hex(marca.primaryColor, '#248223');
    const acento = hex(marca.secondaryColor, fondo);
    const tinta = colorTextoSobre(fondo);
    doc.rect(0, 0, W, alto).fill(fondo);
    // Filete del color secundario (amarillo en Monster). Si es el mismo color de la banda, no aporta nada.
    if (acento.toLowerCase() !== fondo.toLowerCase()) doc.rect(0, alto, W, 4).fill(acento);

    let xTexto = M;
    const lado = alto - 24;
    if (marca.logo) {
        try {
            doc.image(marca.logo, M, 12, { fit: [lado, lado], align: 'center', valign: 'center' });
            xTexto = M + lado + 12;
        } catch {
            // Escudo ilegible: sigue solo con el nombre.
        }
    }
    const anchoTexto = W - M - xTexto - anchoDerecha - 8;
    doc.fillColor(tinta).font('Helvetica-Bold').fontSize(alto > 80 ? 18 : 15)
        .text(titulo, xTexto, alto > 80 ? 22 : 14, { width: anchoTexto, lineBreak: false, ellipsis: true });
    doc.font('Helvetica').fontSize(9.5)
        .text(subtitulo, xTexto, alto > 80 ? 46 : 34, { width: anchoTexto, height: alto > 80 ? 36 : 24, ellipsis: true });
    let yd = alto > 80 ? 24 : 14;
    derecha.forEach((linea, i) => {
        doc.font(i === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(i === 0 ? 8 : 9.5)
            .text(linea, W - M - anchoDerecha, yd, { width: anchoDerecha, align: 'right', lineBreak: false, ellipsis: true, characterSpacing: i === 0 ? 0.5 : 0 });
        yd += i === 0 ? 13 : 14;
    });
    doc.fillColor(INK);
    return alto + 4;
}

/** Marca de agua «BORRADOR» en diagonal, debajo del contenido. */
function marcaDeAgua(doc: PDFKit.PDFDocument) {
    const W = doc.page.width;
    const H = doc.page.height;
    doc.save();
    doc.rotate(-35, { origin: [W / 2, H / 2] });
    // Ancho de sobra: en diagonal la palabra cabe, pero en horizontal es más ancha que la hoja.
    doc.fillOpacity(0.08).fillColor(SEMAFORO.bajo).font('Helvetica-Bold').fontSize(100)
        .text('BORRADOR', -150, H / 2 - 50, { width: W + 300, align: 'center', lineBreak: false });
    doc.restore();
    doc.fillOpacity(1);
}

/** Pie «Generado con SportMaps» en todas las páginas (dentro del margen, sin paginar). */
function pie(doc: PDFKit.PDFDocument, extra?: string) {
    const r = doc.bufferedPageRange();
    for (let i = r.start; i < r.start + r.count; i++) {
        doc.switchToPage(i);
        const bottom = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        const W = doc.page.width;
        const y = doc.page.height - 26;
        doc.moveTo(36, y - 8).lineTo(W - 36, y - 8).strokeColor(HAIRLINE).lineWidth(0.75).stroke();
        doc.fillColor(GRIS).font('Helvetica').fontSize(7.5)
            .text('Generado con SportMaps', 36, y, { width: W - 72, align: 'center', lineBreak: false });
        if (extra) {
            doc.text(`${extra} · hoja ${i - r.start + 1} de ${r.count}`, 36, y, { width: W - 72, align: 'right', lineBreak: false });
        }
        doc.page.margins.bottom = bottom;
    }
}

function tituloSeccion(doc: PDFKit.PDFDocument, texto: string, x: number, y: number, ancho: number): number {
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(10.5).text(texto, x, y, { width: ancho, lineBreak: false });
    doc.moveTo(x, y + 15).lineTo(x + ancho, y + 15).strokeColor(HAIRLINE).lineWidth(0.75).stroke();
    return y + 21;
}

// ─────────────────────────────── informe individual ───────────────────────────────

function cajaResultado(doc: PDFKit.PDFDocument, x: number, y: number, w: number, h: number, etiqueta: string, v: { pct: number | null; calificacion: Calificacion | null }) {
    const color = v.calificacion ? SEMAFORO[v.calificacion] : GRIS;
    doc.save();
    doc.roundedRect(x, y, w, h, 8).fillOpacity(0.08).fill(color);
    doc.restore();
    doc.roundedRect(x, y, w, h, 8).lineWidth(1.2).strokeColor(color).stroke();
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(9)
        .text(etiqueta, x, y + 10, { width: w, align: 'center', characterSpacing: 1, lineBreak: false });
    const valor = v.pct === null ? 'Sin datos' : `${pct(v.pct)}${v.calificacion ? ` · ${ETIQUETA[v.calificacion]}` : ''}`;
    doc.fillColor(color).font('Helvetica-Bold').fontSize(22)
        .text(valor, x, y + 26, { width: w, align: 'center', lineBreak: false });
}

function filaTecnica(doc: PDFKit.PDFDocument, l: LineaPrueba, x: number, y: number, W: number) {
    const anchoNombre = 128;
    const anchoBarra = W - anchoNombre - 8 - 100 - 18;
    const xBarra = x + anchoNombre + 8;
    doc.fillColor(INK).font('Helvetica').fontSize(9.5)
        .text(l.nombre, x, y + 1, { width: anchoNombre, lineBreak: false, ellipsis: true });
    doc.roundedRect(xBarra, y + 1, anchoBarra, 10, 3).fill(FONDO_BARRA);
    if (l.valor !== null) {
        const lleno = Math.max(0, Math.min(1, l.valor)) * anchoBarra;
        if (lleno > 0.5) doc.roundedRect(xBarra, y + 1, lleno, 10, 3).fill(colorNivel(l.nivel));
    }
    const texto = l.valor === null ? 'Sin dato'
        : `${pct(l.valor)}${l.nivel && l.nivel in ETIQUETA ? ` · ${ETIQUETA[l.nivel]}` : ''}`;
    doc.fillColor(l.valor === null ? GRIS : colorNivel(l.nivel)).font(l.valor === null ? 'Helvetica' : 'Helvetica-Bold').fontSize(9)
        .text(texto, xBarra + anchoBarra + 8, y + 1.5, { width: 100, lineBreak: false });
    flecha(doc, x + W - 6, y + 6, l.tendencia);
}

function textoNivelFisica(l: LineaFisica): { texto: string; color: string } {
    if (l.valor === null) return { texto: 'Sin dato', color: GRIS };
    if (l.nivel === 'sin_baremo') return { texto: 'Sin baremo · se mide su progreso', color: MUTED };
    if (l.nivel === 'falta_datos') return { texto: 'Falta edad/sexo para el nivel', color: MUTED };
    if (!l.nivel) return { texto: '', color: MUTED };
    return { texto: `${ETIQUETA[l.nivel]}${l.orientativo ? ' · orientativo' : ''}`, color: colorNivel(l.nivel) };
}

function unidad(u: string): string {
    return u === 'rep' ? 'rep.' : u;
}

function filaDoble(doc: PDFKit.PDFDocument, x: number, y: number, w: number, nombre: string, valor: string, detalle: { texto: string; color: string }, t: Tendencia | null) {
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(9.5)
        .text(nombre, x, y, { width: w - 90, lineBreak: false, ellipsis: true });
    doc.fillColor(INK).font('Helvetica').fontSize(9.5)
        .text(valor, x + w - 90, y, { width: 72, align: 'right', lineBreak: false });
    flecha(doc, x + w - 6, y + 5, t);
    if (detalle.texto) {
        doc.fillColor(detalle.color).font(detalle.color === MUTED ? 'Helvetica' : 'Helvetica-Bold').fontSize(8)
            .text(detalle.texto, x, y + 12, { width: w - 18, lineBreak: false, ellipsis: true });
    }
}

function detalleMedida(l: LineaMedida): { texto: string; color: string } {
    if (l.valor === null) return { texto: l.derivado !== null && l.calculo === 'diferencia' ? `Tocó ${numero(l.derivado)} cm · falta el alcance` : 'Sin dato', color: GRIS };
    if (l.calculo === 'diferencia') return { texto: l.derivado !== null ? `Tocó ${numero(l.derivado)} cm` : '', color: MUTED };
    if (l.derivado !== null) return { texto: `${numero(l.derivado)} cm sobre la estatura`, color: MUTED };
    return { texto: '', color: MUTED };
}

function valorMedida(l: LineaMedida): string {
    if (l.valor === null) return '—';
    return l.calculo === 'diferencia' ? `${numero(l.valor)} cm saltados` : `${numero(l.valor)} ${l.unidad}`;
}

function lista(doc: PDFKit.PDFDocument, titulo: string, color: string, items: string[], vacio: string, x: number, y: number, w: number, alto: number) {
    doc.fillColor(color).font('Helvetica-Bold').fontSize(10).text(titulo, x, y, { width: w, lineBreak: false });
    const cuerpo = items.length ? items.map((i) => `•  ${i}`).join('\n') : vacio;
    doc.fillColor(items.length ? INK : GRIS).font(items.length ? 'Helvetica' : 'Helvetica-Oblique').fontSize(9.5)
        .text(cuerpo, x, y + 15, { width: w, height: alto - 15, ellipsis: true, lineGap: 1 });
}

/** Dibuja el informe individual en `doc` (creado con crearDocBateria()). Siempre UNA página. */
export function dibujarInformeIndividual(doc: PDFKit.PDFDocument, inf: InformeBateria, marca: MarcaBateriaPdf) {
    const M = 36;
    const PW = doc.page.width;
    const W = PW - 2 * M;
    // Una página por diseño: todo va con coordenadas explícitas y alturas acotadas;
    // sin margen inferior pdfkit no abre páginas fantasma al acercarse al borde.
    doc.page.margins.bottom = 0;
    if (inf.borrador) marcaDeAgua(doc);

    let y = banda(doc, marca, 96, marca.clubName, `${inf.bateria.nombre}\n${inf.jornada.nombre}`,
        ['INFORME DE PRUEBAS', fechaLarga(inf.jornada.fecha_prueba)]);

    // ── Deportista ──
    y += 16;
    const anchoNombre = inf.borrador ? W - 130 : W;
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(20)
        .text(inf.deportista.nombre, M, y, { width: anchoNombre, lineBreak: false, ellipsis: true });
    if (inf.borrador) {
        doc.roundedRect(PW - M - 120, y + 2, 120, 18, 9).fill(SEMAFORO.bajo);
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5)
            .text('BORRADOR · sin cerrar', PW - M - 120, y + 7, { width: 120, align: 'center', lineBreak: false });
    }
    y += 27;
    const meta = [
        inf.deportista.categoria ? `Categoría ${inf.deportista.categoria}` : null,
        inf.deportista.posicion,
        inf.deportista.edad !== null ? `${inf.deportista.edad} años` : null,
        `Prueba del ${fechaLarga(inf.jornada.fecha_prueba)}`,
    ].filter(Boolean).join('   ·   ');
    doc.fillColor(MUTED).font('Helvetica').fontSize(10).text(meta, M, y, { width: W, lineBreak: false, ellipsis: true });
    // Días en que presentó pruebas (una convocatoria dura varios días).
    const dias = diasJuntos(inf.dias_de_prueba);
    if (dias) {
        y += 15;
        const n = (inf.dias_de_prueba ?? []).length;
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(9.5)
            .text(n > 1 ? `Presentó pruebas en ${n} jornadas: ` : 'Presentó pruebas el ', M, y, { continued: true, lineBreak: false })
            .font('Helvetica').text(dias, { width: W, lineBreak: false, ellipsis: true });
    }
    // Asistencia día por día: una pastilla por jornada (verde asistió, roja no asistió).
    const porDia = [...(inf.asistencia_dias ?? [])].filter((a) => /^\d{4}-\d{2}-\d{2}/.test(String(a?.fecha)))
        .sort((a, b) => a.fecha.localeCompare(b.fecha));
    if (porDia.length) {
        y += 16;
        const fueron = porDia.filter((a) => a.asistio).length;
        const titulo = `Asistencia a las jornadas: ${fueron} de ${porDia.length}`;
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(9.5).text(titulo, M, y, { lineBreak: false });
        let x = M + doc.widthOfString(titulo) + 10;
        const MAX = 9;
        for (const a of porDia.slice(0, MAX)) {
            const [, m, d] = a.fecha.slice(0, 10).split('-').map(Number);
            const txt = `${d} ${MESES[m - 1].slice(0, 3)} · ${a.asistio ? 'Sí' : 'No'}`;
            doc.font('Helvetica-Bold').fontSize(8);
            const w = doc.widthOfString(txt) + 12;
            if (x + w > M + W) break;
            doc.roundedRect(x, y - 3, w, 14, 7).fill(a.asistio ? SEMAFORO.alto : SEMAFORO.bajo);
            doc.fillColor('#ffffff').text(txt, x + 6, y + 0.5, { lineBreak: false });
            x += w + 5;
        }
    }
    // Asistencia a la jornada, en su propia línea (solo si el personal la marcó y no hay detalle por día).
    if (inf.asistencia && !porDia.length) {
        y += 15;
        const asistio = inf.asistencia.asistio;
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(9.5).text('Asistencia a la jornada: ', M, y, { continued: true, lineBreak: false })
            .fillColor(asistio ? SEMAFORO.alto : SEMAFORO.bajo).text(asistio ? 'Asistió' : 'No asistió', { lineBreak: false });
    }
    y += 22;

    // ── Las dos cajas grandes ──
    const gap = 12;
    const cajaW = (W - gap) / 2;
    cajaResultado(doc, M, y, cajaW, 62, 'TÉCNICO', inf.tecnico);
    cajaResultado(doc, M + cajaW + gap, y, cajaW, 62, 'FÍSICO', inf.fisico);
    y += 62 + 14;

    // ── Técnicas ──
    y = tituloSeccion(doc, 'Pruebas técnicas · % bien', M, y, W);
    if (inf.tecnicas.length === 0) {
        doc.fillColor(GRIS).font('Helvetica-Oblique').fontSize(9.5).text('Sin pruebas técnicas anotadas.', M, y, { width: W, lineBreak: false });
        y += 16;
    }
    for (const l of inf.tecnicas.slice(0, 8)) {
        filaTecnica(doc, l, M, y, W);
        y += 18;
    }
    y += 8;

    // ── Físicas | Medidas y saltos ──
    const colW = (W - 18) / 2;
    const xDer = M + colW + 18;
    const yCols = y;
    let yIzq = tituloSeccion(doc, 'Pruebas físicas · 1 minuto', M, yCols, colW);
    if (inf.fisicas.length === 0) {
        doc.fillColor(GRIS).font('Helvetica-Oblique').fontSize(9.5).text('Sin pruebas físicas anotadas.', M, yIzq, { width: colW, lineBreak: false });
        yIzq += 16;
    }
    for (const l of inf.fisicas.slice(0, 7)) {
        const valor = l.valor === null ? '—' : `${numero(l.valor)} ${unidad(l.unidad)}`;
        filaDoble(doc, M, yIzq, colW, l.nombre, valor, textoNivelFisica(l), l.tendencia);
        yIzq += 25;
    }
    let yDer = tituloSeccion(doc, 'Medidas y saltos · contra sí mismo', xDer, yCols, colW);
    if (inf.medidas.length === 0) {
        doc.fillColor(GRIS).font('Helvetica-Oblique').fontSize(9.5).text('Sin medidas anotadas.', xDer, yDer, { width: colW, lineBreak: false });
        yDer += 16;
    }
    for (const l of inf.medidas.slice(0, 7)) {
        filaDoble(doc, xDer, yDer, colW, l.nombre, valorMedida(l), detalleMedida(l), l.tendencia);
        yDer += 25;
    }
    y = Math.max(yIzq, yDer) + 6;

    // ── Fortalezas | A mejorar ──
    const altoListas = 64;
    lista(doc, 'Fortalezas', SEMAFORO.alto, inf.fortalezas, 'Todavía ninguna prueba en ALTO.', M, y, colW, altoListas);
    lista(doc, 'Tiene que mejorar', SEMAFORO.bajo, inf.a_mejorar, 'Ninguna prueba en BAJO.', xDer, y, colW, altoListas);
    y += altoListas + 6;

    // ── Observación general ──
    const limite = doc.page.height - 66; // deja sitio a la línea de cierre y al pie
    if (inf.observacion_general) {
        const yObs = y;
        doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(8)
            .text('OBSERVACIÓN GENERAL', M + 8, y, { width: W - 8, characterSpacing: 0.4, lineBreak: false });
        const altoTexto = Math.max(14, Math.min(110, limite - (y + 13) - 6));
        doc.fillColor(INK).font('Helvetica').fontSize(9.5)
            .text(inf.observacion_general, M + 8, y + 13, { width: W - 8, height: altoTexto, ellipsis: true, lineGap: 1.5 });
        const fin = Math.min(doc.y, y + 13 + altoTexto);
        // Barra de acento del color del club; si es muy claro (blanco, amarillo pálido) no se vería sobre el papel.
        const primario = hex(marca.primaryColor, INK);
        doc.rect(M, yObs, 2.5, fin - yObs).fill(luminancia(primario) > 0.7 ? INK : primario);
        y = fin + 8;
    }

    // ── Cierre y comparación ──
    const yCierre = Math.min(Math.max(y, limite - 8), limite + 2);
    const cierre = inf.cierre
        ? `Cerrado por ${inf.cierre.por ?? 'el club'} el ${fechaLarga(inf.cierre.en)}`
        : 'Borrador: todavía no lo cierra el entrenador ni el metodólogo.';
    doc.fillColor(inf.cierre ? INK : SEMAFORO.bajo).font('Helvetica-Bold').fontSize(9)
        .text(cierre, M, yCierre, { width: W, lineBreak: false, ellipsis: true });
    const comparacion = inf.anterior
        ? `Las flechas comparan con «${inf.anterior.jornada}» (${fechaLarga(inf.anterior.fecha_prueba)}).`
        : 'Primera evaluación cerrada en esta batería: las flechas aparecen desde la próxima.';
    doc.fillColor(MUTED).font('Helvetica').fontSize(8)
        .text(comparacion, M, yCierre + 13, { width: W, lineBreak: false, ellipsis: true });

    pie(doc);
}

// ─────────────────────────────── resumen de la jornada ───────────────────────────────

interface Columna { titulo: string; ancho: number; alinear: 'left' | 'center'; celda: (f: FilaResumen, i: number) => { texto: string; color?: string; nivel?: NivelBateria | null } }

/** Dibuja el resumen de la jornada en `doc` (creado con crearDocBateria(true)). */
export function dibujarResumenJornada(doc: PDFKit.PDFDocument, rs: ResumenJornada, marca: MarcaBateriaPdf) {
    const M = 30;
    const PW = doc.page.width;
    const PH = doc.page.height;
    const W = PW - 2 * M;
    const FILA = 12.5;
    const fechas = rs.jornada.fecha_fin && rs.jornada.fecha_fin !== rs.jornada.fecha_inicio
        ? `${fechaLarga(rs.jornada.fecha_inicio)} al ${fechaLarga(rs.jornada.fecha_fin)}`
        : fechaLarga(rs.jornada.fecha_inicio);
    const rango = rs.total === 0 ? 'Sin deportistas'
        : `Deportistas ${rs.desde}–${rs.hasta} de ${rs.total}${rs.paginas > 1 ? ` · PDF ${rs.pagina} de ${rs.paginas}` : ''}`;

    const fijas = { num: 20, nombre: 150, pos: 62, cat: 52, tec: 52, fis: 52, estado: 50 };
    const variables = rs.columnas.tecnicas.length + rs.columnas.saltos.length;
    const libre = W - Object.values(fijas).reduce((a, b) => a + b, 0);
    const anchoVar = variables ? Math.max(28, libre / variables) : 0;
    // Si sobra espacio (pocas pruebas), se lo lleva el nombre.
    const nombreW = fijas.nombre + (variables ? Math.max(0, libre - anchoVar * variables) : libre);

    const pctCelda = (v: { pct: number | null; nivel?: NivelBateria | null; calificacion?: Calificacion | null }) => ({
        texto: v.pct === null ? '—' : pct(v.pct).replace(' %', '%'),
        nivel: v.nivel ?? v.calificacion ?? null,
    });
    const columnas: Columna[] = [
        { titulo: '#', ancho: fijas.num, alinear: 'center', celda: (_f, i) => ({ texto: String(rs.desde + i), color: GRIS }) },
        { titulo: 'Deportista', ancho: nombreW, alinear: 'left', celda: (f) => ({ texto: f.nombre }) },
        { titulo: 'Posición', ancho: fijas.pos, alinear: 'left', celda: (f) => ({ texto: f.posicion ?? '—', color: f.posicion ? INK : GRIS }) },
        { titulo: 'Categoría', ancho: fijas.cat, alinear: 'left', celda: (f) => ({ texto: f.categoria ?? '—', color: f.categoria ? INK : GRIS }) },
        ...rs.columnas.tecnicas.map((c): Columna => ({
            titulo: nombreCorto(c.nombre), ancho: anchoVar, alinear: 'center', celda: (f) => pctCelda(f.tecnicas[c.clave] ?? { pct: null }),
        })),
        { titulo: 'TÉCNICO', ancho: fijas.tec, alinear: 'center', celda: (f) => pctCelda(f.tecnico) },
        { titulo: 'FÍSICO', ancho: fijas.fis, alinear: 'center', celda: (f) => pctCelda(f.fisico) },
        ...rs.columnas.saltos.map((c): Columna => ({
            titulo: `${nombreCorto(c.nombre)} (cm)`, ancho: anchoVar, alinear: 'center',
            celda: (f) => ({ texto: numero(f.saltos[c.clave] ?? null), color: f.saltos[c.clave] == null ? GRIS : INK }),
        })),
        {
            titulo: 'Estado', ancho: fijas.estado, alinear: 'center',
            celda: (f) => ({ texto: f.estado === 'cerrado' ? 'Cerrado' : 'Borrador', color: f.estado === 'cerrado' ? INK : SEMAFORO.bajo }),
        },
    ];

    const encabezado = (): number => {
        doc.page.margins.bottom = 0;
        let y = banda(doc, marca, 64, marca.clubName, `Resumen de la jornada · ${rs.jornada.nombre} · ${rs.bateria.nombre}`, ['RESUMEN DE PRUEBAS', fechas, rango], 260);
        y += 10;
        // Cabecera de la tabla
        doc.rect(M, y, W, 24).fill(FONDO_BARRA);
        let x = M;
        for (const c of columnas) {
            // Letra que quepa sin partir palabras (el ancho de las columnas de prueba es angosto).
            doc.font('Helvetica-Bold');
            const palabraMasLarga = c.titulo.split(/\s+/).reduce((m, w) => Math.max(m, doc.fontSize(1).widthOfString(w)), 0);
            const tam = Math.max(5.5, Math.min(7.5, (c.ancho - 4) / Math.max(palabraMasLarga, 0.01)));
            doc.fillColor(INK).fontSize(tam)
                .text(c.titulo, x + 2, y + 4, { width: c.ancho - 4, height: 18, align: c.alinear, ellipsis: true });
            x += c.ancho;
        }
        return y + 24;
    };

    let y = encabezado();
    const limite = PH - 44;
    if (rs.filas.length === 0) {
        doc.fillColor(GRIS).font('Helvetica-Oblique').fontSize(10)
            .text('Todavía no hay resultados en esta jornada.', M, y + 12, { width: W, lineBreak: false });
        y += 30;
    }
    rs.filas.forEach((f, i) => {
        if (y + FILA > limite) {
            doc.addPage({ size: 'LETTER', layout: 'landscape', margin: 36 });
            y = encabezado();
        }
        if (i % 2 === 1) doc.rect(M, y, W, FILA).fill('#fafafa');
        let x = M;
        for (const c of columnas) {
            const v = c.celda(f, i);
            if (v.nivel === 'alto' || v.nivel === 'medio' || v.nivel === 'bajo') {
                doc.save();
                doc.rect(x + 1, y + 1, c.ancho - 2, FILA - 2).fillOpacity(0.12).fill(SEMAFORO[v.nivel]);
                doc.restore();
            }
            const color = v.nivel === 'alto' || v.nivel === 'medio' || v.nivel === 'bajo' ? SEMAFORO[v.nivel] : (v.color ?? INK);
            doc.fillColor(color).font(v.nivel ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5)
                .text(v.texto, x + 3, y + 3, { width: c.ancho - 6, align: c.alinear, lineBreak: false, ellipsis: true });
            x += c.ancho;
        }
        doc.moveTo(M, y + FILA).lineTo(M + W, y + FILA).strokeColor(HAIRLINE).lineWidth(0.5).stroke();
        y += FILA;
    });

    // Leyenda
    if (y + 26 > limite) {
        doc.addPage({ size: 'LETTER', layout: 'landscape', margin: 36 });
        y = encabezado();
    }
    y += 8;
    let x = M;
    for (const [c, t] of [['alto', 'ALTO'], ['medio', 'MEDIO'], ['bajo', 'BAJO']] as [Calificacion, string][]) {
        doc.rect(x, y + 1, 8, 8).fill(SEMAFORO[c]);
        doc.fillColor(INK).font('Helvetica').fontSize(7.5).text(t, x + 11, y + 1.5, { width: 40, lineBreak: false });
        x += 52;
    }
    doc.fillColor(MUTED).font('Helvetica').fontSize(7.5)
        .text('Técnicas en % bien · FÍSICO = puntos de las pruebas con nivel · saltos en cm saltados sobre el mejor alcance · «Borrador» = todavía sin cerrar.',
            x + 6, y + 1.5, { width: W - (x - M) - 6, lineBreak: false, ellipsis: true });

    pie(doc, rs.jornada.nombre);
}
