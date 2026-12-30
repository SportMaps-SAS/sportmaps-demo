/**
 * Ficha del deportista — PDF (U5). Dibujo con pdfkit, sin I/O: recibe la ficha ya armada
 * (`armarFicha`, la misma que ve la familia) y la marca del club.
 *
 *  - Individual: 2 hojas carta verticales. Hoja 1 «cómo va»: identidad, media, perfil (radar),
 *    atributos con banda y cambio, lo que más mejoró, evolución. Hoja 2 «el detalle»: tabla
 *    inicio → anterior → actual, asistencia, estadísticas, pruebas físicas, historial, textos y firmas.
 *  - Por categoría: carta horizontal, hasta 40 deportistas, ORDEN ALFABÉTICO (nunca por nota:
 *    la ficha no hace ranking entre compañeros), con la distribución del grupo.
 *
 * Privacidad: nada de salud, documento, contacto ni lesiones. Menores de 10 (media_oculta): palabras
 * y peldaños, sin números. La foto solo sale si quien llama la pasa (autorización de imagen del club).
 * Fuente Helvetica (WinAnsi): acentos, ñ, «», · y — salen bien; las flechas, ≥ y − NO existen, por eso
 * los cambios se dibujan como triángulos y el signo menos es el guion.
 */
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { FichaJugador, Banda } from '../services/ficha-jugador.service';

export interface MarcaFichaPdf {
    clubName: string;
    primaryColor: string;
    secondaryColor: string;
    logo: Buffer | null;
}

/** Datos que la ficha armada todavía no trae; todos opcionales (sin ellos el PDF sale igual, solo sin ese bloque). */
export interface ExtrasFicha {
    /** QR del pie: apunta a /verificar-firma con la huella del documento. */
    verificacion?: { url: string; huella: string; version: number; corte: string };
    /** Por qué bajó un atributo (attr_key → texto del entrenador). Sin texto, el PDF avisa que falta. */
    explicaciones?: Record<string, string>;
    /** Sobre cuánto se observó: «14 sesiones y 6 partidos». */
    observado?: { sesiones: number; partidos: number };
    /** Resultado anterior de cada prueba física (metric_key → valor, fecha y si bajar es mejorar). */
    pruebasPrevias?: Record<string, { valor: number; fecha: string; baja_es_mejor?: boolean }>;
    /** Estado de la solicitud de firma electrónica (módulo de firmas), para la hoja de firmas. */
    firmaElectronica?: FirmaElectronicaPdf;
}
export interface FirmaElectronicaPdf {
    titulo: string;
    declaracion: string;
    estado: 'pendiente' | 'parcial' | 'completa';
    solicitud: string;
    huella: string | null;
    firmantes: Array<{ nombre: string; calidad: string; estado: 'firmado' | 'pendiente' | 'rechazado'; firmado_en: string | null; metodo: string; documento_ult4?: string | null }>;
}

export interface OpcionesFichaPdf {
    extras?: ExtrasFicha;
    /** Foto del deportista, SOLO si el club tiene la autorización de imagen. null = iniciales. */
    foto?: Buffer | null;
    /** ISO de cuándo se generó; por defecto ahora. */
    generadaEn?: string;
}

// ───────────────────────────── paleta y constantes ─────────────────────────────
export const INK = '#1f2937';
export const MUTED = '#6b7280';
export const GRIS = '#9ca3af';
export const HAIRLINE = '#e5e7eb';
export const FONDO = '#f3f4f6';
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
export const M = 36;

export const COLOR_BANDA: Record<Banda, string> = {
    Inicial: '#e07a5f',
    'En proceso': '#f2b138',
    Logrado: '#4fa66a',
    Destacado: '#1c5c34',
};
export const ORDEN_BANDA: Banda[] = ['Inicial', 'En proceso', 'Logrado', 'Destacado'];
export const NIVELES = ['bajo', 'medio', 'bueno', 'excelente'];
export const COLOR_NIVEL: Record<string, string> = { bajo: '#b7d4cf', medio: '#7fb8ae', bueno: '#3f9d8f', excelente: '#1c6f64' };
export const TEXTO_NIVEL: Record<string, string> = { bajo: 'Bajo', medio: 'Medio', bueno: 'Bueno', excelente: 'Excelente' };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MESES3 = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export function bandaDe(v: number): Banda {
    if (v >= 75) return 'Destacado';
    if (v >= 50) return 'Logrado';
    if (v >= 25) return 'En proceso';
    return 'Inicial';
}

// ───────────────────────────── utilidades puras ─────────────────────────────
export const colorOk = (c: string | null | undefined, por: string) => (c && HEX_RE.test(c) ? c : por);

export function mezcla(hex: string, con: string, t: number): string {
    const a = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const b = [1, 3, 5].map((i) => parseInt(con.slice(i, i + 2), 16));
    return `#${a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}
export const claro = (hex: string, t = 0.88) => mezcla(hex, '#ffffff', t);
export const oscuro = (hex: string, t = 0.3) => mezcla(hex, '#000000', t);

export function fechaLarga(iso: string | null | undefined): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
    return m ? `${Number(m[3])} de ${MESES[Number(m[2]) - 1]} de ${m[1]}` : '';
}
export function fechaCorta(iso: string | null | undefined): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
    return m ? `${Number(m[3])} ${MESES3[Number(m[2]) - 1]} ${m[1]}` : '';
}
export function rangoFechas(a: string, b: string): string {
    const x = /^(\d{4})-(\d{2})-(\d{2})/.exec(a);
    const y = /^(\d{4})-(\d{2})-(\d{2})/.exec(b);
    if (!x || !y) return '';
    if (x[1] === y[1]) return `${Number(x[3])} ${MESES3[Number(x[2]) - 1]} - ${Number(y[3])} ${MESES3[Number(y[2]) - 1]} ${y[1]}`;
    return `${fechaCorta(a)} - ${fechaCorta(b)}`;
}
export const iniciales = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
export const miles = (n: string) => n.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
export const numero = (v: number): string => (Number.isInteger(v) ? miles(String(v)) : (Math.round(v * 10) / 10).toFixed(1).replace('.', ','));
export const conSigno = (v: number): string => (v > 0 ? `+${numero(v)}` : v < 0 ? `-${numero(Math.abs(v))}` : '0');

/** Nombre de archivo seguro: «Ficha - Mateo Herrera - T3 2026.pdf», sin caracteres raros. */
export function nombreArchivoFicha(f: Pick<FichaJugador, 'deportista' | 'periodo'>): string {
    const limpio = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 _-]+/g, '').replace(/\s+/g, ' ').trim();
    return `Ficha - ${limpio(f.deportista.nombre) || 'deportista'} - ${limpio(f.periodo?.nombre ?? 'sin periodo')}.pdf`;
}

/** Valor de un atributo en un periodo anterior, deducido del cambio (actual - delta). */
export function valorAnterior(actual: number | null, delta: number | null): number | null {
    return actual === null || delta === null ? null : actual - delta;
}

// ───────────────────────────── primitivas de dibujo ─────────────────────────────
export type Doc = PDFKit.PDFDocument;
type Alin = 'left' | 'center' | 'right';

export function texto(doc: Doc, t: string, x: number, y: number, o: { w?: number; size?: number; bold?: boolean; italic?: boolean; color?: string; align?: Alin; spacing?: number } = {}) {
    doc.fillColor(o.color ?? INK).font(o.bold ? 'Helvetica-Bold' : o.italic ? 'Helvetica-Oblique' : 'Helvetica').fontSize(o.size ?? 9)
        .text(t, x, y, { width: o.w, align: o.align ?? 'left', lineBreak: false, ellipsis: !!o.w, characterSpacing: o.spacing ?? 0 });
}

/** Párrafo que SÍ envuelve y se recorta con «…» si no cabe en `max`. Devuelve la altura usada. */
export function parrafo(doc: Doc, t: string, x: number, y: number, w: number, o: { size?: number; color?: string; italic?: boolean; max?: number; gap?: number } = {}): number {
    const size = o.size ?? 9;
    const gap = o.gap ?? 2;
    doc.font(o.italic ? 'Helvetica-Oblique' : 'Helvetica').fontSize(size);
    let h = doc.heightOfString(t, { width: w, lineGap: gap });
    const max = o.max ?? Infinity;
    if (h > max) {
        const palabras = t.split(/\s+/);
        while (palabras.length > 1 && doc.heightOfString(`${palabras.join(' ')}…`, { width: w, lineGap: gap }) > max) palabras.pop();
        t = `${palabras.join(' ')}…`;
        h = doc.heightOfString(t, { width: w, lineGap: gap });
    }
    doc.fillColor(o.color ?? INK).text(t, x, y, { width: w, lineGap: gap });
    return h;
}

export function titulo(doc: Doc, t: string, x: number, y: number, w: number, color: string, nota?: string): number {
    doc.rect(x, y + 1, 3, 12).fill(color);
    texto(doc, t, x + 9, y, { size: 11, bold: true });
    if (nota) texto(doc, nota, x, y + 2.5, { w, size: 7.5, color: MUTED, align: 'right' });
    doc.moveTo(x, y + 18).lineTo(x + w, y + 18).strokeColor(HAIRLINE).lineWidth(0.75).stroke();
    return y + 26;
}

/** Pastilla de texto; devuelve su ancho. */
export function pastilla(doc: Doc, t: string, x: number, y: number, o: { bg?: string; fg?: string; size?: number; padX?: number; h?: number } = {}): number {
    const size = o.size ?? 8;
    const padX = o.padX ?? 6;
    doc.font('Helvetica-Bold').fontSize(size);
    const w = doc.widthOfString(t) + padX * 2;
    const h = o.h ?? size + 7;
    doc.roundedRect(x, y, w, h, h / 2).fill(o.bg ?? FONDO);
    texto(doc, t, x + padX, y + (h - size) / 2 - 0.4, { size, bold: true, color: o.fg ?? INK });
    return w;
}
export const pastillaBanda = (doc: Doc, b: Banda, x: number, y: number, size = 7.5, h = 13, padX = 6) =>
    pastilla(doc, b, x, y, { bg: claro(COLOR_BANDA[b], 0.8), fg: oscuro(COLOR_BANDA[b], 0.35), size, h, padX });

/** Triángulo de cambio: arriba (mejoró), abajo (bajó) o rombo gris (igual). */
export function delta(doc: Doc, cx: number, cy: number, v: number | null, size = 4) {
    if (v === null) return;
    doc.save();
    if (v === 0) {
        doc.moveTo(cx - size, cy).lineTo(cx, cy - size).lineTo(cx + size, cy).lineTo(cx, cy + size).closePath().fill(GRIS);
    } else if (v > 0) {
        doc.moveTo(cx - size, cy + size * 0.8).lineTo(cx + size, cy + size * 0.8).lineTo(cx, cy - size).closePath().fill('#17803d');
    } else {
        doc.moveTo(cx - size, cy - size * 0.8).lineTo(cx + size, cy - size * 0.8).lineTo(cx, cy + size).closePath().fill('#c2410c');
    }
    doc.restore();
}
export const colorDelta = (v: number | null): string => (v === null ? GRIS : v > 0 ? '#17803d' : v < 0 ? '#c2410c' : MUTED);

/** Barra 0–100 con las cuatro bandas de fondo (suaves) y el relleno del color de su banda. */
export function barraBandas(doc: Doc, x: number, y: number, w: number, h: number, v: number | null) {
    ORDEN_BANDA.forEach((b, i) => doc.rect(x + (i * w) / 4, y, w / 4 - 0.8, h).fill(claro(COLOR_BANDA[b], 0.86)));
    if (v === null) return;
    const c = COLOR_BANDA[bandaDe(v)];
    const lleno = Math.max(2, (Math.max(0, Math.min(100, v)) / 100) * w);
    doc.save().rect(x, y, w, h).clip();
    doc.roundedRect(x, y, lleno, h, h / 2).fill(c);
    doc.restore();
    doc.circle(x + lleno, y + h / 2, h * 0.62).lineWidth(1.3).fillAndStroke('#ffffff', c);
}

/** Cuatro peldaños llenos hasta la banda: para quien no ve números. */
export function peldanos(doc: Doc, x: number, y: number, w: number, h: number, banda: Banda | null) {
    const n = banda ? ORDEN_BANDA.indexOf(banda) + 1 : 0;
    const ancho = (w - 9) / 4;
    for (let i = 0; i < 4; i++) {
        const alto = h * (0.45 + 0.18 * i);
        doc.roundedRect(x + i * (ancho + 3), y + h - alto, ancho, alto, 2).fill(i < n && banda ? COLOR_BANDA[banda] : FONDO);
    }
}

export function medallon(doc: Doc, cx: number, cy: number, r: number, nombre: string, color: string, foto?: Buffer | null) {
    doc.circle(cx, cy, r).fill(claro(color, 0.82));
    let conFoto = false;
    if (foto) {
        try {
            doc.save().circle(cx, cy, r).clip();
            doc.image(foto, cx - r, cy - r, { cover: [r * 2, r * 2], align: 'center', valign: 'center' });
            doc.restore();
            conFoto = true;
        } catch {
            doc.restore();
        }
    }
    if (!conFoto) texto(doc, iniciales(nombre), cx - r, cy - r * 0.36, { w: r * 2, size: r * 0.78, bold: true, color, align: 'center' });
    doc.circle(cx, cy, r).lineWidth(2).strokeColor(color).stroke();
}

// ───────────────────────────── gráficos ─────────────────────────────
/** Medidor semicircular 0–100 con las cuatro bandas. */
function medidor(doc: Doc, cx: number, cy: number, r: number, v: number) {
    const punto = (val: number): [number, number] => {
        const a = Math.PI - (val / 100) * Math.PI;
        return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
    };
    const arco = (de: number, a: number, color: string) => {
        const [x0, y0] = punto(de);
        const [x1, y1] = punto(a);
        doc.path(`M ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1}`).lineWidth(9).strokeColor(color).stroke();
    };
    doc.lineCap('butt');
    ORDEN_BANDA.forEach((b, i) => arco(i * 25 + 0.6, (i + 1) * 25 - 0.6, claro(COLOR_BANDA[b], 0.7)));
    const vv = Math.max(0.8, Math.min(100, v));
    ORDEN_BANDA.forEach((b, i) => {
        if (vv <= i * 25) return;
        const fin = Math.min(vv, (i + 1) * 25);
        arco(i * 25 + 0.6, fin >= (i + 1) * 25 ? fin - 0.6 : fin, COLOR_BANDA[b]);
    });
    const [px, py] = punto(vv);
    doc.circle(px, py, 6).lineWidth(2).fillAndStroke('#ffffff', COLOR_BANDA[bandaDe(v)]);
}

/** Radar: actual (relleno de marca) frente a un periodo anterior (línea punteada). */
export function radar(doc: Doc, cx: number, cy: number, R: number, ejes: Array<{ nombre: string; actual: number | null; anterior: number | null }>, marca: string, nomActual: string, nomAnterior: string | null) {
    const n = ejes.length;
    const ang = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const pt = (i: number, v: number): [number, number] => [cx + ((R * v) / 100) * Math.cos(ang(i)), cy + ((R * v) / 100) * Math.sin(ang(i))];
    const poligono = (valor: (i: number) => number) => {
        ejes.forEach((_, i) => { const [x, y] = pt(i, valor(i)); if (i === 0) doc.moveTo(x, y); else doc.lineTo(x, y); });
        doc.closePath();
    };
    [25, 50, 75, 100].forEach((v) => {
        doc.save();
        poligono(() => v);
        doc.lineWidth(v === 100 ? 0.9 : 0.5).strokeColor(v === 100 ? '#cbd5e1' : HAIRLINE).stroke();
        doc.restore();
    });
    ejes.forEach((_, i) => { const [x, y] = pt(i, 100); doc.moveTo(cx, cy).lineTo(x, y).lineWidth(0.5).strokeColor(HAIRLINE).stroke(); });
    [25, 50, 75].forEach((v) => texto(doc, String(v), cx + 2, cy - (R * v) / 100 - 7, { size: 6, color: GRIS }));
    if (nomAnterior && ejes.every((e) => e.anterior !== null)) {
        doc.save();
        poligono((i) => ejes[i].anterior as number);
        doc.dash(3, { space: 2.5 }).lineWidth(1.2).strokeColor('#94a3b8').stroke().undash();
        doc.restore();
    }
    if (ejes.every((e) => e.actual !== null)) {
        doc.save();
        poligono((i) => ejes[i].actual as number);
        doc.fillOpacity(0.2).fill(marca);
        doc.restore();
        doc.fillOpacity(1);
        doc.save();
        poligono((i) => ejes[i].actual as number);
        doc.lineWidth(1.8).strokeColor(marca).stroke();
        doc.restore();
        ejes.forEach((e, i) => { const [x, y] = pt(i, e.actual as number); doc.circle(x, y, 2.6).fill(marca); });
    }
    ejes.forEach((e, i) => {
        const [x, y] = pt(i, 100);
        const c = Math.cos(ang(i));
        const s = Math.sin(ang(i));
        const ancho = 58;
        doc.font('Helvetica').fontSize(7);
        const alto = doc.heightOfString(e.nombre, { width: ancho });
        const lx = c > 0.3 ? x + 5 : c < -0.3 ? x - 5 - ancho : x - ancho / 2;
        const ly = s < -0.5 ? y - alto - 2 : s > 0.5 ? y + 3 : y - alto / 2;
        doc.fillColor(INK).text(e.nombre, lx, ly, { width: ancho, align: c > 0.3 ? 'left' : c < -0.3 ? 'right' : 'center' });
    });
    const ly = cy + R + 24;
    doc.rect(cx - 70, ly + 2, 12, 6).fillOpacity(0.3).fill(marca).fillOpacity(1);
    doc.rect(cx - 70, ly + 2, 12, 6).lineWidth(1.2).strokeColor(marca).stroke();
    texto(doc, nomActual, cx - 54, ly, { size: 7.5 });
    if (nomAnterior) {
        doc.moveTo(cx + 8, ly + 5).lineTo(cx + 22, ly + 5).dash(3, { space: 2 }).lineWidth(1.2).strokeColor('#94a3b8').stroke().undash();
        texto(doc, nomAnterior, cx + 26, ly, { size: 7.5 });
    }
}

/** Línea de la media por periodo, con las bandas de fondo. */
export function lineaEvolucion(doc: Doc, x: number, y: number, w: number, h: number, serie: FichaJugador['serie'], marca: string, sinNumeros: boolean, actualId: string | null) {
    const padIzq = 30;
    const padDer = 58;
    const padSup = 8;
    const padInf = 26;
    const gx = x + padIzq;
    const gy = y + padSup;
    const gw = w - padIzq - padDer;
    const gh = h - padSup - padInf;
    const yDe = (v: number) => gy + gh - (v / 100) * gh;
    ORDEN_BANDA.forEach((b, i) => {
        doc.rect(gx, yDe((i + 1) * 25), gw, gh / 4).fill(claro(COLOR_BANDA[b], 0.9));
        texto(doc, b, gx + gw + 5, yDe(i * 25 + 12.5) - 3, { w: 52, size: 7, bold: true, color: oscuro(COLOR_BANDA[b], 0.1) });
    });
    [0, 25, 50, 75, 100].forEach((v) => {
        doc.moveTo(gx, yDe(v)).lineTo(gx + gw, yDe(v)).lineWidth(0.4).strokeColor('#d1d5db').stroke();
        if (!sinNumeros) texto(doc, String(v), x, yDe(v) - 3.5, { w: padIzq - 6, size: 7, color: MUTED, align: 'right' });
    });
    const n = serie.length;
    const px = (i: number) => (n === 1 ? gx + gw / 2 : gx + 18 + (i * (gw - 36)) / (n - 1));
    const con = serie.map((p, i) => ({ p, i })).filter((q) => q.p.media !== null);
    if (con.length > 1) {
        doc.save();
        con.forEach((q, k) => { const X = px(q.i); const Y = yDe(q.p.media as number); if (k === 0) doc.moveTo(X, Y); else doc.lineTo(X, Y); });
        doc.lineWidth(2).strokeColor(marca).lineJoin('round').stroke();
        doc.restore();
    }
    serie.forEach((p, i) => {
        const X = px(i);
        const esActual = p.periodo_id === actualId;
        texto(doc, p.nombre, X - 36, y + h - padInf + 8, { w: 72, size: 8, bold: esActual, color: esActual ? INK : MUTED, align: 'center' });
        if (p.media === null) {
            doc.moveTo(X, gy).lineTo(X, gy + gh).dash(2, { space: 3 }).lineWidth(0.6).strokeColor('#cbd5e1').stroke().undash();
            texto(doc, 'pendiente', X - 30, gy + gh - 13, { w: 60, size: 7, color: GRIS, italic: true, align: 'center' });
            return;
        }
        const Y = yDe(p.media);
        const c = COLOR_BANDA[bandaDe(p.media)];
        doc.circle(X, Y, esActual ? 5.5 : 4).lineWidth(2).fillAndStroke(p.borrador ? '#ffffff' : c, p.borrador ? c : '#ffffff');
        if (!sinNumeros) texto(doc, numero(p.media), X - 20, Y - 17, { w: 40, size: 9, bold: true, align: 'center' });
    });
}

/** Evolución en palabras (menores de 10): una tarjeta por periodo con sus peldaños, sin números. */
function evolucionPalabras(doc: Doc, x: number, y: number, w: number, serie: FichaJugador['serie'], actualId: string | null) {
    const n = Math.min(serie.length, 5);
    const ancho = (w - (n - 1) * 8) / n;
    serie.slice(-n).forEach((s, i) => {
        const cx = x + i * (ancho + 8);
        const actual = s.periodo_id === actualId;
        const b = s.media === null ? null : bandaDe(s.media);
        doc.roundedRect(cx, y, ancho, 86, 8).fill(b ? claro(COLOR_BANDA[b], actual ? 0.82 : 0.92) : FONDO);
        if (actual) doc.roundedRect(cx, y, ancho, 86, 8).lineWidth(1.2).strokeColor(COLOR_BANDA[b ?? 'Inicial']).stroke();
        texto(doc, s.nombre, cx, y + 8, { w: ancho, size: 8, bold: actual, color: actual ? INK : MUTED, align: 'center' });
        peldanos(doc, cx + ancho / 2 - 22, y + 24, 44, 30, b);
        texto(doc, b ?? 'Pendiente', cx, y + 62, { w: ancho, size: 10, bold: true, color: b ? oscuro(COLOR_BANDA[b], 0.25) : GRIS, align: 'center' });
        if (s.borrador) texto(doc, 'sin firmar', cx, y + 75, { w: ancho, size: 7, color: MUTED, italic: true, align: 'center' });
    });
}

// ───────────────────────────── encabezado y pie ─────────────────────────────
export function cabecera(doc: Doc, marca: MarcaFichaPdf, c1: string, c2: string, d: { sub: string; periodo: string; rango: string; estado: string; lema?: string }, alto: number) {
    const W = doc.page.width;
    const grande = alto > 60;
    doc.rect(0, 0, W, alto).fill(c1);
    doc.save().moveTo(W * 0.64, 0).lineTo(W * 0.64 + 62, 0).lineTo(W * 0.64 + 62 - alto * 0.5, alto).lineTo(W * 0.64 - alto * 0.5, alto).closePath().fill(c2);
    doc.restore();
    const lado = alto - 22;
    doc.roundedRect(M, 11, lado, lado, 8).fill('#ffffff');
    let conLogo = false;
    if (marca.logo) {
        try { doc.image(marca.logo, M + 4, 15, { fit: [lado - 8, lado - 8], align: 'center', valign: 'center' }); conLogo = true; } catch { /* sin escudo */ }
    }
    if (!conLogo) texto(doc, iniciales(marca.clubName), M, 11 + lado / 2 - 8, { w: lado, size: grande ? 17 : 13, bold: true, color: c1, align: 'center' });
    const x = M + lado + 12;
    texto(doc, d.sub, x, grande ? 14 : 11, { size: 7.5, bold: true, color: '#ffffff', spacing: 1.6 });
    texto(doc, marca.clubName, x, grande ? 27 : 23, { w: 330, size: grande ? 17 : 13, bold: true, color: '#ffffff' });
    if (grande) texto(doc, d.lema ?? 'Seguimiento del progreso deportivo', x, 50, { size: 8.5, color: '#ffffff' });
    const xr = W - M - 200;
    texto(doc, d.periodo, xr, grande ? 15 : 12, { w: 200, size: grande ? 15 : 11, bold: true, color: '#ffffff', align: 'right' });
    texto(doc, d.rango, xr, grande ? 35 : 28, { w: 200, size: 8.5, color: '#ffffff', align: 'right' });
    if (d.estado && grande) {
        doc.font('Helvetica-Bold').fontSize(7.5);
        const tw = doc.widthOfString(d.estado) + 18;
        doc.roundedRect(W - M - tw, 50, tw, 15, 7.5).fill('#ffffff');
        texto(doc, d.estado, W - M - tw, 54.5, { w: tw, size: 7.5, bold: true, color: c1, align: 'center', spacing: 0.4 });
    }
}

export function marcaDeAgua(doc: Doc, palabra: string) {
    const W = doc.page.width;
    const H = doc.page.height;
    doc.save();
    doc.rotate(-35, { origin: [W / 2, H / 2] });
    doc.fillOpacity(0.07).fillColor('#dc2626').font('Helvetica-Bold').fontSize(92)
        .text(palabra, -150, H / 2 - 46, { width: W + 300, align: 'center', lineBreak: false });
    doc.restore();
    doc.fillOpacity(1);
}

/** Dibuja un QR con rectángulos (sin imágenes). */
export function dibujarQR(doc: Doc, url: string, x: number, y: number, lado: number, color = INK) {
    const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    const data = qr.modules.data as unknown as ArrayLike<number>;
    const c = lado / n;
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (data[r * n + k]) doc.rect(x + k * c, y + r * c, c + 0.25, c + 0.25).fill(color);
}

export function pie(doc: Doc, marca: MarcaFichaPdf, quien: string, generada: string, verif?: ExtrasFicha['verificacion']) {
    const r = doc.bufferedPageRange();
    for (let i = r.start; i < r.start + r.count; i++) {
        doc.switchToPage(i);
        const bottom = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        const W = doc.page.width;
        const y = doc.page.height - 24;
        const hasta = verif && doc.page.layout === 'portrait' ? W - M - 44 : W - M;
        doc.moveTo(M, y - 8).lineTo(hasta, y - 8).strokeColor(HAIRLINE).lineWidth(0.75).stroke();
        const mitad = (hasta - M) / 2;
        texto(doc, `${marca.clubName} · ${quien}`, M, y, { w: mitad, size: 7.5, color: GRIS });
        const der = verif
            ? `Versión ${verif.version} · corte ${fechaCorta(verif.corte)} · generado ${fechaCorta(generada)} · hoja ${i - r.start + 1} de ${r.count}`
            : `Generado con SportMaps el ${fechaLarga(generada)} · hoja ${i - r.start + 1} de ${r.count}`;
        texto(doc, der, M + mitad, y, { w: mitad, size: 7.5, color: GRIS, align: 'right' });
        if (verif && doc.page.layout === 'portrait') {
            texto(doc, `Verifique con el QR · huella ${verif.huella.slice(0, 12)}`, M, y + 9, { size: 6.5, color: GRIS });
            dibujarQR(doc, verif.url, W - M - 34, doc.page.height - 44, 34);
        }
        doc.page.margins.bottom = bottom;
    }
}

export function leyendaBandas(doc: Doc, x: number, y: number, significado = false) {
    let cx = x;
    const sig: Record<Banda, string> = { Inicial: 'apenas empieza', 'En proceso': 'lo hace con ayuda', Logrado: 'lo hace con seguridad', Destacado: 'lo domina y lo aplica en partido' };
    for (const b of ORDEN_BANDA) {
        const rango = b === 'Inicial' ? '0-24' : b === 'En proceso' ? '25-49' : b === 'Logrado' ? '50-74' : '75-100';
        const t = significado ? `${b} ${rango}: ${sig[b]}` : `${b} (${rango})`;
        doc.roundedRect(cx, y + 1, 8, 8, 2).fill(COLOR_BANDA[b]);
        texto(doc, t, cx + 12, y, { size: significado ? 6.6 : 7.5, color: MUTED });
        doc.font('Helvetica').fontSize(significado ? 6.6 : 7.5);
        cx += 12 + doc.widthOfString(t) + (significado ? 9 : 14);
    }
}

// ───────────────────────────── ficha individual ─────────────────────────────
/** Abre un documento carta vertical con buffer de páginas; `fin` resuelve con el PDF al cerrar. */
export function abrirDoc(info: { Title: string; Author: string; Subject?: string }) {
    const doc = new PDFDocument({ size: 'LETTER', margin: M, bufferPages: true, info: { ...info, Creator: 'SportMaps' } });
    const trozos: Buffer[] = [];
    doc.on('data', (t: Buffer) => trozos.push(t));
    const fin = new Promise<Buffer>((ok, ko) => { doc.on('end', () => ok(Buffer.concat(trozos))); doc.on('error', ko); });
    return { doc, fin };
}

/** Marca de agua (si la hay), pie con QR de verificación y cierre. */
export function cerrarDoc(doc: Doc, marca: MarcaFichaPdf, quien: string, generada: string, o: { marcaDeAgua?: string | null; verificacion?: ExtrasFicha['verificacion'] } = {}) {
    if (o.marcaDeAgua) {
        const r = doc.bufferedPageRange();
        for (let i = r.start; i < r.start + r.count; i++) { doc.switchToPage(i); marcaDeAgua(doc, o.marcaDeAgua); }
    }
    pie(doc, marca, quien, generada, o.verificacion);
    doc.end();
}

export function dibujarFicha(f: FichaJugador, marca: MarcaFichaPdf, opciones: OpcionesFichaPdf = {}): Promise<Buffer> {
    const generada = opciones.generadaEn ?? new Date().toISOString();
    const { doc, fin } = abrirDoc({ Title: `Ficha del deportista · ${f.deportista.nombre}`, Author: marca.clubName, Subject: f.periodo ? `${f.periodo.nombre} · ${f.deportista.categoria ?? ''}`.trim() : 'Ficha del deportista' });
    pintarFicha(doc, f, marca, opciones);
    cerrarDoc(doc, marca, `Ficha de ${f.deportista.nombre}`, generada, { marcaDeAgua: f.modo === 'firmada' ? null : f.modo === 'borrador' ? 'BORRADOR' : 'VISTA PARCIAL', verificacion: f.modo === 'firmada' ? opciones.extras?.verificacion : undefined });
    return fin;
}

/** Dibuja las hojas de la ficha a partir de la página actual (la primera, en blanco). */
export function pintarFicha(doc: Doc, f: FichaJugador, marca: MarcaFichaPdf, opciones: OpcionesFichaPdf = {}): void {
    const c1 = colorOk(marca.primaryColor, '#1c5c34');
    const c2 = colorOk(marca.secondaryColor, '#ff8833');
    const ex = opciones.extras ?? {};
    const oculta = f.media_oculta;
    const d = f.deportista;
    const p = f.periodo;

    const W = doc.page.width;
    const CW = W - M * 2;
    const firmada = f.modo === 'firmada';
    const estadoTxt = firmada ? 'EVALUACIÓN FIRMADA' : f.modo === 'borrador' ? 'BORRADOR' : f.modo === 'calculada' ? 'CALCULADA' : 'SIN EVALUACIÓN';
    const mediaNum = f.media?.valor ?? null;
    const puntajes = f.atributos.map((a) => a.puntaje).filter((v): v is number => v !== null);
    const nivelGeneral: Banda | null = f.media?.banda ?? (puntajes.length ? bandaDe(Math.round(puntajes.reduce((s, v) => s + v, 0) / puntajes.length)) : null);
    const atrs = f.atributos;
    const cambios = new Map((f.avance?.cambios ?? []).map((c) => [c.attr_key, c]));

    // ============================== HOJA 1 ==============================
    cabecera(doc, marca, c1, c2, { sub: 'FICHA DEL DEPORTISTA', periodo: p?.nombre ?? 'Sin periodo', rango: p ? rangoFechas(p.inicio, p.fin) : '', estado: estadoTxt }, 76);

    // ---- identidad
    let y = 90;
    doc.roundedRect(M, y, CW, 96, 10).lineWidth(0.9).strokeColor(HAIRLINE).stroke();
    medallon(doc, M + 46, y + 48, 30, d.nombre, c1, opciones.foto);
    const xi = M + 92;
    texto(doc, d.nombre, xi, y + 12, { w: 300, size: 17, bold: true });
    const sub = [d.categoria, d.deporte, d.posicion ? `${d.posicion.nombre} (${d.posicion.sigla})` : null].filter(Boolean).join(' · ');
    texto(doc, sub, xi, y + 35, { w: 300, size: 9.5, color: MUTED });
    const datos: string[] = [];
    if (d.numero !== null) datos.push(`N.º ${d.numero}`);
    if (d.edad !== null) datos.push(`${d.edad} años`);
    if (d.lado_habil) datos.push(`Pie ${d.lado_habil.toLowerCase()}`);
    if (d.medidas.estatura_cm) datos.push(`${numero(d.medidas.estatura_cm)} cm`);
    if (d.medidas.peso_kg) datos.push(`${numero(d.medidas.peso_kg)} kg`);
    if (d.medidas.envergadura_cm) datos.push(`Envergadura ${numero(d.medidas.envergadura_cm)} cm`);
    if (d.posicion?.zona_texto) datos.push(d.posicion.zona_texto);
    let cx = xi;
    let cy = y + 54;
    for (const t of datos) {
        doc.font('Helvetica-Bold').fontSize(8);
        const w = doc.widthOfString(t) + 14;
        if (cx + w > xi + 300) { cx = xi; cy += 19; }
        pastilla(doc, t, cx, cy, { bg: claro(c1, 0.9), fg: oscuro(c1, 0.2) });
        cx += w + 5;
    }
    // medidor (o palabra) a la derecha
    const gx = W - M - 96;
    doc.moveTo(gx - 52, y + 12).lineTo(gx - 52, y + 84).lineWidth(0.6).strokeColor(HAIRLINE).stroke();
    if (mediaNum !== null && !oculta && f.media) {
        texto(doc, 'MEDIA DEL PERIODO', gx - 50, y + 9, { w: 108, size: 6.5, bold: true, color: GRIS, align: 'center', spacing: 0.8 });
        medidor(doc, gx + 4, y + 62, 37, mediaNum);
        texto(doc, numero(mediaNum), gx - 36, y + 38, { w: 80, size: 24, bold: true, align: 'center' });
        texto(doc, f.media.banda, gx - 50, y + 69, { w: 108, size: 9.5, bold: true, color: COLOR_BANDA[f.media.banda], align: 'center' });
        const dv = f.avance?.media_vs_anterior ?? null;
        if (dv !== null && f.avance?.anterior) {
            const txt = `${conSigno(dv)} vs ${f.avance.anterior.nombre.split(' ')[0]}`;
            doc.font('Helvetica-Bold').fontSize(7.5);
            const tw = doc.widthOfString(txt) + 10;
            const x0 = gx + 4 - tw / 2;
            delta(doc, x0 + 3, y + 88, dv, 3.2);
            texto(doc, txt, x0 + 10, y + 84.5, { size: 7.5, bold: true, color: colorDelta(dv) });
        }
    } else if (nivelGeneral) {
        texto(doc, 'NIVEL GENERAL', gx - 50, y + 12, { w: 108, size: 6.5, bold: true, color: GRIS, align: 'center', spacing: 0.8 });
        peldanos(doc, gx - 14, y + 27, 44, 30, nivelGeneral);
        texto(doc, nivelGeneral, gx - 50, y + 63, { w: 108, size: 11, bold: true, color: COLOR_BANDA[nivelGeneral], align: 'center' });
        texto(doc, 'Se muestra en palabras', gx - 50, y + 79, { w: 108, size: 7, color: MUTED, align: 'center' });
    } else {
        texto(doc, 'Sin media todavía', gx - 50, y + 44, { w: 108, size: 9, color: MUTED, italic: true, align: 'center' });
    }

    // ---- cómo va: radar + atributos
    y = 198;
    y = titulo(doc, p ? `Cómo va en ${p.nombre}` : 'Cómo va', M, y, CW, c1, oculta ? 'Niveles en palabras' : 'Escala de 0 a 100');
    const hayRadar = !oculta && atrs.length >= 3 && atrs.every((a) => a.puntaje !== null);
    const colRadar = hayRadar ? 232 : 0;
    if (hayRadar) {
        const ejes = atrs.map((a) => ({ nombre: a.nombre, actual: a.puntaje, anterior: valorAnterior(a.puntaje, cambios.get(a.attr_key)?.vs_anterior ?? null) }));
        radar(doc, M + colRadar / 2, y + 96, 60, ejes, c1, p?.nombre ?? 'Actual', f.avance?.anterior ? f.avance.anterior.nombre : null);
    }
    const xa = M + colRadar + (hayRadar ? 14 : 0);
    const wa = CW - colRadar - (hayRadar ? 14 : 0);
    const alturaFila = Math.min(oculta ? 34 : 27, Math.floor(206 / Math.max(atrs.length, 1)));
    atrs.forEach((a, i) => {
        const fy = y + i * alturaFila;
        const dv = cambios.get(a.attr_key)?.vs_anterior ?? null;
        texto(doc, a.nombre, xa, fy, { w: wa - 150, size: 9, bold: true });
        if (a.puntaje === null) {
            texto(doc, 'Sin calificar', xa + wa - 150, fy, { w: 150, size: 8.5, color: GRIS, italic: true, align: 'right' });
            barraBandas(doc, xa, fy + 13, wa, 6, null);
            return;
        }
        const b = a.banda ?? bandaDe(a.puntaje);
        doc.font('Helvetica-Bold').fontSize(7.5);
        const wb = doc.widthOfString(b) + 12;
        pastillaBanda(doc, b, xa + wa - wb, fy - 2);
        if (!oculta) {
            texto(doc, String(a.puntaje), xa + wa - 116, fy - 0.5, { w: 24, size: 10, bold: true, align: 'right' });
            if (dv !== null) {
                delta(doc, xa + wa - 82, fy + 5, dv, 3);
                texto(doc, conSigno(dv), xa + wa - 76, fy + 0.5, { size: 8, bold: true, color: colorDelta(dv) });
            }
            barraBandas(doc, xa, fy + 13, wa, 6, a.puntaje);
        } else {
            peldanos(doc, xa + wa - wb - 30, fy - 1, 22, 12, b);
            if (dv !== null) delta(doc, xa + wa - wb - 40, fy + 5, dv, 3);
            doc.rect(xa, fy + 14, wa, 3).fill(claro(COLOR_BANDA[b], 0.8));
        }
    });
    y += Math.max(colRadar ? 214 : 0, atrs.length * alturaFila) + 4;

    // ---- lo que más mejoró / a trabajar
    const mitad = (CW - 12) / 2;
    const items = (lista: string[]) => lista.map((n) => ({ n, v: f.avance?.cambios.find((x) => x.nombre === n)?.vs_anterior ?? null }));
    const caja = (x: number, t: string, lista: Array<{ n: string; v: number | null }>, color: string, vacio: string) => {
        doc.roundedRect(x, y, mitad, 64, 8).fill(claro(color, 0.9));
        doc.rect(x, y + 8, 3, 48).fill(color);
        texto(doc, t.toUpperCase(), x + 12, y + 8, { size: 7.5, bold: true, color: oscuro(color, 0.3), spacing: 0.9 });
        if (!lista.length) { texto(doc, vacio, x + 12, y + 26, { w: mitad - 24, size: 8.5, color: MUTED, italic: true }); return; }
        lista.slice(0, 3).forEach((it, k) => {
            texto(doc, it.n, x + 12, y + 23 + k * 12.5, { w: mitad - 70, size: 9.5, bold: true });
            if (it.v !== null && !oculta) {
                delta(doc, x + mitad - 40, y + 27 + k * 12.5, it.v, 3);
                texto(doc, conSigno(it.v), x + mitad - 33, y + 23 + k * 12.5, { size: 9, bold: true, color: colorDelta(it.v) });
            }
        });
    };
    if (f.avance && (f.avance.mas_mejoro.length || f.avance.a_trabajar.length)) {
        caja(M, 'Lo que más mejoró', items(f.avance.mas_mejoro), '#17803d', 'Aún no hay un periodo anterior con qué comparar.');
        caja(M + mitad + 12, 'Para seguir trabajando', items(f.avance.a_trabajar), '#d97706', 'Sin atributos por reforzar este periodo.');
        y += 74;
    } else {
        doc.roundedRect(M, y, CW, 40, 8).fill(FONDO);
        texto(doc, firmada ? 'Es la primera evaluación firmada: desde el próximo periodo aquí se verá cuánto avanzó cada atributo.' : 'Es la primera evaluación de este deportista: con el siguiente periodo aquí se verá su avance.', M + 14, y + 15, { w: CW - 28, size: 9, color: MUTED });
        y += 50;
    }

    // ---- evolución
    y = titulo(doc, 'Evolución de la media', M, y + 2, CW, c1, f.serie.length ? `${f.serie.length} periodo${f.serie.length === 1 ? '' : 's'}` : undefined);
    if (f.serie.length && oculta) {
        evolucionPalabras(doc, M, y + 4, CW, f.serie, p?.id ?? null);
        y += 4;
        doc.roundedRect(M, y + 102, CW, 44, 8).fill(claro(c2, 0.9));
        texto(doc, 'PARA LA FAMILIA', M + 14, y + 111, { size: 7, bold: true, color: oscuro(c2, 0.35), spacing: 0.8 });
        parrafo(doc, 'A esta edad mostramos el avance en palabras y no en números: lo importante es disfrutar, aprender y progresar a su ritmo. Si quieres conversar sobre la evaluación, habla con su entrenador.', M + 14, y + 123, CW - 28, { size: 8.5, gap: 1.5 });
        y += 150;
    } else if (f.serie.length) {
        lineaEvolucion(doc, M, y, CW, f.historial_manual.length ? 112 : 168, f.serie, c1, false, p?.id ?? null);
        y += f.historial_manual.length ? 112 : 168;
        if (f.serie.some((s) => s.borrador)) texto(doc, 'Círculo hueco = periodo todavía sin firmar.', M, y + 2, { size: 7.5, color: MUTED });
    } else {
        texto(doc, 'La línea de evolución aparece desde el segundo periodo calificado.', M, y + 8, { size: 9, color: MUTED, italic: true });
    }
    // ---- trayectoria previa (si el club la registró)
    if (f.historial_manual.length) {
        y = titulo(doc, 'Trayectoria previa', M, y + 8, CW, c1, 'Registrada por el club');
        f.historial_manual.slice(0, 3).forEach((h, i) => {
            const fy = y - 4 + i * 13;
            texto(doc, String(h.anio), M + 4, fy, { size: 9, bold: true, color: c1 });
            texto(doc, h.club, M + 40, fy, { w: 220, size: 9, bold: true });
            texto(doc, [h.categoria, h.rol].filter(Boolean).join(' · '), M + 270, fy, { w: 170, size: 9, color: MUTED });
            if (h.partidos !== null) texto(doc, `${h.partidos} partidos`, M + 450, fy, { w: 86, size: 9, align: 'right', color: MUTED });
        });
    }
    leyendaBandas(doc, M, 740);

    // ============================== HOJA 2 ==============================
    doc.addPage();
    cabecera(doc, marca, c1, c2, { sub: `FICHA · ${d.nombre.toUpperCase()}`, periodo: p?.nombre ?? '', rango: p ? rangoFechas(p.inicio, p.fin) : '', estado: '' }, 46);
    y = 62;

    // ---- tabla atributo a atributo
    const hayCambios = (f.avance?.cambios ?? []).some((c) => c.vs_anterior !== null || c.vs_inicio !== null);
    y = titulo(doc, 'Atributo por atributo', M, y, CW, c1, ex.observado ? `Notas de 0 a 100 · base: ${ex.observado.sesiones} sesiones y ${ex.observado.partidos} partidos observados` : (hayCambios ? 'Inicio de la temporada · periodo anterior · hoy' : 'Primera evaluación firmada'));
    const col = { nombre: M, ini: M + 188, ant: M + 256, act: M + 324, vsa: M + 394, vsi: M + 468 };
    const corto = (n: string | undefined, por: string) => (n ? n.split(' · ')[0] : por);
    const mismo = !f.avance?.inicio || f.avance.inicio.periodo_id === f.avance.anterior?.periodo_id;   // con 2 periodos «inicio» y «anterior» son el mismo
    const nIni = corto(f.avance?.inicio?.nombre, 'Inicio');
    const nAnt = corto(f.avance?.anterior?.nombre, 'Anterior');
    const nAct = corto(p?.nombre, 'Hoy');
    doc.rect(M, y - 2, CW, 16).fill(FONDO);
    texto(doc, 'ATRIBUTO', col.nombre + 6, y + 2, { size: 7, bold: true, color: MUTED, spacing: 0.8 });
    if (!oculta) texto(doc, 'PESO', col.nombre + 140, y + 2, { w: 34, size: 6.8, bold: true, color: MUTED, align: 'right', spacing: 0.4 });
    ([[col.ini, mismo ? '' : nIni], [col.ant, nAnt], [col.act, nAct.length > 9 ? 'Hoy' : `${nAct} (hoy)`], [col.vsa, `vs ${nAnt}`], [col.vsi, mismo ? '' : `vs ${nIni}`]] as Array<[number, string]>)
        .forEach(([x, t]) => texto(doc, t.toUpperCase(), x, y + 2, { w: 68, size: 6.8, bold: true, color: MUTED, align: 'center', spacing: 0.4 }));
    y += 16;
    atrs.forEach((a, i) => {
        const ch = cambios.get(a.attr_key);
        const act = a.puntaje;
        const ant = valorAnterior(act, ch?.vs_anterior ?? null);
        const ini = mismo ? null : valorAnterior(act, ch?.vs_inicio ?? null);
        if (i % 2 === 1) doc.rect(M, y - 2, CW, 14.8).fill('#fafafa');
        texto(doc, a.nombre, col.nombre + 6, y + 1.5, { w: oculta ? 176 : 132, size: 9, bold: true });
        if (!oculta) texto(doc, `x${numero(a.peso)}`, col.nombre + 140, y + 2.5, { w: 34, size: 7.5, color: MUTED, align: 'right' });
        const celda = (x: number, v: number | null, fuerte = false) => {
            if (v === null && mismo && x === col.ini) return;
            if (v === null) { texto(doc, '—', x, y + 1.5, { w: 68, size: 9, color: GRIS, align: 'center' }); return; }
            if (oculta) {
                const b = bandaDe(v);
                doc.font('Helvetica-Bold').fontSize(6.5);
                const ww = doc.widthOfString(b) + 10;
                pastillaBanda(doc, b, x + 34 - ww / 2, y - 0.5, 6.5, 12, 5);
                return;
            }
            texto(doc, String(v), x, y + 1, { w: 68, size: fuerte ? 10.5 : 9.5, bold: fuerte, color: fuerte ? COLOR_BANDA[bandaDe(v)] : INK, align: 'center' });
        };
        celda(col.ini, ini);
        celda(col.ant, ant);
        celda(col.act, act, true);
        ([[col.vsa, ch?.vs_anterior ?? null], [col.vsi, mismo ? null : (ch?.vs_inicio ?? null)]] as Array<[number, number | null]>).forEach(([x, v]) => {
            if (v === null) { if (!(mismo && x === col.vsi)) texto(doc, '—', x, y + 1.5, { w: 68, size: 9, color: GRIS, align: 'center' }); return; }
            delta(doc, x + (oculta ? 34 : 22), y + 6, v, 3);
            if (!oculta) texto(doc, conSigno(v), x + 28, y + 1.5, { size: 9, bold: true, color: colorDelta(v) });
        });
        y += 14.8;
    });
    if (mediaNum !== null && !oculta && f.media) {
        doc.moveTo(M, y - 1).lineTo(M + CW, y - 1).lineWidth(0.8).strokeColor('#cbd5e1').stroke();
        texto(doc, 'Media ponderada', col.nombre + 6, y + 3, { size: 9, bold: true });
        const ant = f.avance?.media_vs_anterior != null ? mediaNum - f.avance.media_vs_anterior : null;
        const ini = !mismo && f.avance?.media_vs_inicio != null ? mediaNum - f.avance.media_vs_inicio : null;
        ([[col.ini, ini], [col.ant, ant]] as Array<[number, number | null]>)
            .forEach(([x, v]) => texto(doc, v === null ? '—' : numero(v), x, y + 3, { w: 68, size: 9.5, align: 'center', color: v === null ? GRIS : INK }));
        texto(doc, numero(mediaNum), col.act, y + 2, { w: 68, size: 11, bold: true, color: COLOR_BANDA[f.media.banda], align: 'center' });
        ([[col.vsa, f.avance?.media_vs_anterior ?? null], [col.vsi, mismo ? null : (f.avance?.media_vs_inicio ?? null)]] as Array<[number, number | null]>).forEach(([x, v]) => {
            if (v === null) return;
            delta(doc, x + 22, y + 8, v, 3);
            texto(doc, conSigno(v), x + 28, y + 3, { size: 9.5, bold: true, color: colorDelta(v) });
        });
        y += 20;
        // La media NO es el promedio simple: se muestra la cuenta para que cualquiera la pueda rehacer.
        const conNota = atrs.filter((a) => a.puntaje !== null);
        const sumaPesos = conNota.reduce((sm, a) => sm + a.peso, 0);
        const sumaPond = conNota.reduce((sm, a) => sm + (a.puntaje as number) * a.peso, 0);
        if (sumaPesos > 0) {
            texto(doc, `Media = suma de (nota x peso) / suma de pesos = ${numero(Math.round(sumaPond * 10) / 10)} / ${numero(sumaPesos)} = ${numero(Math.round((sumaPond / sumaPesos) * 10) / 10)}, redondeada a ${mediaNum}. No es el promedio simple: cada atributo pesa según su importancia en la posición.`, M + 6, y - 5, { w: CW - 12, size: 6.8, color: MUTED, italic: true });
            y += 8;
        }
        // Lo que bajó, con su porqué (o el aviso de que falta).
        const bajas = atrs.filter((a) => (cambios.get(a.attr_key)?.vs_anterior ?? 0) < 0);
        bajas.slice(0, 2).forEach((a) => {
            const dv = cambios.get(a.attr_key)?.vs_anterior as number;
            const por = ex.explicaciones?.[a.attr_key];
            delta(doc, M + 9, y + 5, dv, 3);
            texto(doc, `${a.nombre} ${conSigno(dv)} vs ${nAnt}:`, M + 17, y + 1, { size: 7.5, bold: true, color: '#c2410c' });
            doc.font('Helvetica-Bold').fontSize(7.5);
            const anch = doc.widthOfString(`${a.nombre} ${conSigno(dv)} vs ${nAnt}:`) + 22;
            texto(doc, por ?? 'el entrenador no dejó el motivo (se le pide al firmar).', M + anch, y + 1, { w: CW - anch, size: 7.5, color: por ? INK : GRIS, italic: !por });
            y += 11;
        });
    }
    y += 6;

    // ---- asistencia + estadísticas
    const colW = (CW - 16) / 2;
    const yTop = y;
    y = titulo(doc, 'Asistencia', M, yTop, colW, c1, p ? `${fechaCorta(p.inicio)} a ${fechaCorta(p.fin)}` : undefined);
    const as = f.asistencia;
    if (as.total > 0) {
        const pctTxt = as.pct === null ? '—' : `${Math.round(as.pct <= 1 ? as.pct * 100 : as.pct)} %`;
        texto(doc, pctTxt, M, y - 3, { size: 26, bold: true, color: c1 });
        texto(doc, `de ${as.total} entrenamientos`, M + 84, y + 1, { size: 9, color: MUTED });
        texto(doc, 'cuenta presentes y llegadas tarde', M + 84, y + 12, { size: 7.5, color: GRIS });
        const partes: Array<[string, number, string]> = [['Presente', as.presentes, '#2f9e6a'], ['Tarde', as.tarde, '#7fc8a0'], ['Excusado', as.excusadas, '#f2b138'], ['Ausente', as.ausentes, '#e07a5f']];
        const tot = partes.reduce((s, q) => s + q[1], 0) || 1;
        let bx = M;
        partes.forEach(([, n, c]) => { const w = (n / tot) * colW; if (w > 0) { doc.rect(bx, y + 30, w, 11).fill(c); bx += w; } });
        let lx = M;
        partes.forEach(([nom, n, c]) => {
            const t = `${nom} ${n}`;
            doc.roundedRect(lx, y + 49, 7, 7, 2).fill(c);
            texto(doc, t, lx + 10, y + 48, { size: 7.5, color: MUTED });
            doc.font('Helvetica').fontSize(7.5);
            lx += 10 + doc.widthOfString(t) + 9;
        });
        if (as.fuera_del_calculo) texto(doc, `${as.fuera_del_calculo} fuera del cálculo (clima o suspendido).`, M, y + 62, { size: 7, color: GRIS, italic: true });
    } else {
        texto(doc, 'Sin entrenamientos registrados en el periodo.', M, y + 6, { size: 9, color: MUTED, italic: true });
    }
    const xe = M + colW + 16;
    titulo(doc, `Estadísticas · temporada ${f.temporada}`, xe, yTop, colW, c1);
    if (f.estadisticas.length) {
        const tw = (colW - 8) / 2;
        f.estadisticas.slice(0, 4).forEach((s, i) => {
            const tx = xe + (i % 2) * (tw + 8);
            const ty = yTop + 26 + Math.floor(i / 2) * 38;
            doc.roundedRect(tx, ty, tw, 32, 7).fill(FONDO);
            texto(doc, s.valor === null ? '—' : `${numero(s.valor)}${s.unidad ? ` ${s.unidad}` : ''}`, tx + 10, ty + 4, { w: tw - 14, size: 14, bold: true, color: s.valor === null ? GRIS : INK });
            texto(doc, s.nombre, tx + 10, ty + 21, { w: tw - 14, size: 7.5, color: MUTED });
        });
    } else {
        texto(doc, 'Este deporte aún no tiene estadísticas de temporada.', xe, yTop + 32, { w: colW, size: 9, color: MUTED, italic: true });
    }
    y = yTop + 106;

    // ---- pruebas físicas
    y = titulo(doc, 'Pruebas físicas', M, y, CW, c1, f.pruebas.length ? 'Nivel según baremo por edad y sexo, cuando existe' : undefined);
    if (f.pruebas.length) {
        f.pruebas.slice(0, 5).forEach((pr, i) => {
            const fy = y + i * 15;
            const prev = ex.pruebasPrevias?.[pr.metric_key] ?? null;
            texto(doc, pr.nombre, M + 4, fy + 1, { w: 118, size: 9, bold: true });
            texto(doc, `${numero(pr.valor)}${pr.unidad ? ` ${pr.unidad}` : ''}`, M + 118, fy + 1, { w: 58, size: 9.5, bold: true, align: 'right' });
            if (prev) {
                texto(doc, `antes ${numero(prev.valor)} (${fechaCorta(prev.fecha).slice(0, -5)})`, M + 184, fy + 2, { w: 92, size: 7.5, color: MUTED });
                const dv = Math.round((pr.valor - prev.valor) * 10) / 10;
                const mejora = prev.baja_es_mejor ? -dv : dv;
                delta(doc, M + 286, fy + 6, dv === 0 ? 0 : mejora, 3);
                texto(doc, conSigno(dv), M + 293, fy + 1.5, { w: 30, size: 8.5, bold: true, color: colorDelta(dv === 0 ? 0 : mejora) });
            } else {
                texto(doc, 'primera medición', M + 184, fy + 2, { w: 92, size: 7.5, color: GRIS, italic: true });
            }
            texto(doc, fechaCorta(pr.fecha), M + 330, fy + 2, { w: 52, size: 7.5, color: MUTED });
            const idx = pr.nivel ? NIVELES.indexOf(pr.nivel) : -1;
            NIVELES.forEach((k, j) => doc.roundedRect(M + 388 + j * 24, fy + 1, 22, 9, 2).fill(idx >= j ? COLOR_NIVEL[k] : FONDO));
            texto(doc, pr.nivel ? TEXTO_NIVEL[pr.nivel] : 'Sin referencia', M + 488, fy + 1.5, { w: 52, size: 8, bold: !!pr.nivel, color: pr.nivel ? oscuro(COLOR_NIVEL[pr.nivel], 0.45) : GRIS });
        });
        y += Math.min(f.pruebas.length, 5) * 15 + 4;
        if (f.pruebas.some((x) => x.nivel === null)) {
            texto(doc, 'Sin referencia: aún no hay baremo publicado para esa edad o sexo; se sigue su progreso, no se le inventa un nivel. En la velocidad, bajar el tiempo es mejorar.', M + 4, y, { size: 7, color: GRIS, italic: true });
            y += 11;
        }
    } else {
        texto(doc, 'Todavía no hay pruebas físicas registradas en esta temporada.', M + 4, y + 2, { size: 9, color: MUTED, italic: true });
        y += 24;
    }
    y += 6;

    // ---- textos del entrenador (si no caben completos, siguen en una hoja 3: nunca se cortan en silencio)
    const t = f.textos;
    let sigueEnHoja3 = false;
    if (t && (t.fortalezas || t.a_mejorar || t.objetivos)) {
        y = titulo(doc, 'Lo que dice el entrenador', M, y, CW, c1);
        const bloques: Array<[string, string | null, string]> = [['Fortalezas', t.fortalezas, '#17803d'], ['A mejorar', t.a_mejorar, '#d97706'], ['Objetivos del próximo periodo', t.objetivos, c1]];
        const existentes = bloques.filter(([, tx]) => !!tx);
        doc.font('Helvetica').fontSize(8.5);
        const altos = existentes.map(([, tx]) => doc.heightOfString(tx as string, { width: CW - 30, lineGap: 1.5 }) + 25);
        const necesario = altos.reduce((sum, h) => sum + h + 5, 0);
        if (necesario <= 664 - y) {
            // Caben completos a todo el ancho: lo normal.
            existentes.forEach(([ti, tx, colr], i) => {
                doc.roundedRect(M, y, CW, altos[i], 7).fill(claro(colr, 0.92));
                doc.rect(M, y + 6, 3, altos[i] - 12).fill(colr);
                texto(doc, ti.toUpperCase(), M + 12, y + 7, { size: 6.8, bold: true, color: oscuro(colr, 0.3), spacing: 0.5 });
                parrafo(doc, tx as string, M + 12, y + 19, CW - 30, { size: 8.5, gap: 1.5 });
                y += altos[i] + 5;
            });
            y -= 1;
        } else {
            // No caben: tres columnas recortadas y el texto completo en la hoja 3.
            const tw = (CW - 20) / 3;
            const alto = Math.max(50, Math.min(92, 664 - y));
            bloques.forEach(([ti, tx, colr], i) => {
                const bx = M + i * (tw + 10);
                doc.roundedRect(bx, y, tw, alto, 7).fill(claro(colr, 0.92));
                doc.rect(bx, y + 6, 3, alto - 12).fill(colr);
                texto(doc, ti.toUpperCase(), bx + 11, y + 7, { w: tw - 16, size: 6.8, bold: true, color: oscuro(colr, 0.3), spacing: 0.5 });
                doc.font('Helvetica').fontSize(8.5);
                if (tx && doc.heightOfString(tx, { width: tw - 20, lineGap: 1.5 }) > alto - 26) sigueEnHoja3 = true;
                parrafo(doc, tx ?? 'Sin comentarios este periodo.', bx + 11, y + 20, tw - 20, { size: 8.5, color: tx ? INK : GRIS, italic: !tx, max: alto - 26, gap: 1.5 });
            });
            y += alto;
        }
        y += 4;
        if (sigueEnHoja3) { texto(doc, 'El texto completo sigue en la hoja 3.', M, y, { size: 7.5, color: MUTED, italic: true }); y += 8; }
        y += 6;
    }
    if (f.observaciones_club) {
        doc.roundedRect(M, y, CW, 40, 7).fill(FONDO);
        texto(doc, 'OBSERVACIÓN DEL CLUB', M + 10, y + 6, { size: 6.8, bold: true, color: MUTED, spacing: 0.6 });
        doc.font('Helvetica').fontSize(8.5);
        if (doc.heightOfString(f.observaciones_club, { width: CW - 20 }) > 20) sigueEnHoja3 = true;
        parrafo(doc, f.observaciones_club, M + 10, y + 17, CW - 20, { size: 8.5, max: 20 });
        y += 48;
    }

    // ---- firmas
    const yf = Math.max(y + 4, 668);
    if (firmada && f.firmas.length) {
        const n = Math.min(f.firmas.length, 3);
        const fw = (CW - (n - 1) * 20) / n;
        texto(doc, 'FIRMADA', M, yf, { size: 7, bold: true, color: c1, spacing: 1 });
        const ultima = f.firmas.map((q) => q.firmado_en).filter(Boolean).sort().pop() ?? f.firmada_en;
        const primera = f.firmas.map((q) => q.firmado_en).filter(Boolean).sort()[0] ?? f.firmada_en;
        texto(doc, `Firmada por completo el ${fechaLarga(ultima)}${primera && primera !== ultima ? ` (primera firma el ${fechaCorta(primera)})` : ''}. Una vez firmada no se modifica.`, M + 50, yf, { size: 7.5, color: MUTED });
        f.firmas.slice(0, 3).forEach((s, i) => {
            const fx = M + i * (fw + 20);
            doc.moveTo(fx, yf + 20).lineTo(fx + fw, yf + 20).lineWidth(0.8).strokeColor(GRIS).stroke();
            texto(doc, s.nombre, fx, yf + 24, { w: fw, size: 9.5, bold: true });
            texto(doc, `${s.cargo} · firmó el ${fechaCorta(s.firmado_en)}`, fx, yf + 36, { w: fw, size: 8, color: MUTED });
        });
    } else if (!firmada) {
        doc.roundedRect(M, yf, CW, 30, 7).fill('#fef2f2');
        texto(doc, 'Esta ficha todavía no está firmada: es una vista de trabajo y puede cambiar.', M + 12, yf + 11, { w: CW - 24, size: 9, bold: true, color: '#b91c1c' });
    }
    leyendaBandas(doc, M, 733, true);
    texto(doc, 'No incluye datos de salud, documentos ni contacto del deportista.', M, 744, { w: CW, size: 6.5, color: GRIS });

    // ============================== HOJA 3 (solo si hay texto largo) ==============================
    if (sigueEnHoja3) {
        doc.addPage();
        cabecera(doc, marca, c1, c2, { sub: `FICHA · ${d.nombre.toUpperCase()}`, periodo: p?.nombre ?? '', rango: p ? rangoFechas(p.inicio, p.fin) : '', estado: '' }, 46);
        y = titulo(doc, 'Comentarios completos del entrenador', M, 62, CW, c1);
        const todos: Array<[string, string | null, string]> = [['Fortalezas', t?.fortalezas ?? null, '#17803d'], ['A mejorar', t?.a_mejorar ?? null, '#d97706'], ['Objetivos del próximo periodo', t?.objetivos ?? null, c1]];
        if (f.observaciones_club) todos.push(['Observación del club', f.observaciones_club, MUTED]);
        todos.forEach(([ti, tx, colr]) => {
            if (!tx) return;
            doc.font('Helvetica').fontSize(10);
            const h = doc.heightOfString(tx, { width: CW - 28, lineGap: 2.5 });
            doc.roundedRect(M, y, CW, h + 34, 8).fill(claro(colr, 0.93));
            doc.rect(M, y + 8, 3, h + 18).fill(colr);
            texto(doc, ti.toUpperCase(), M + 14, y + 9, { size: 7.5, bold: true, color: oscuro(colr, 0.3), spacing: 0.7 });
            parrafo(doc, tx, M + 14, y + 23, CW - 28, { size: 10, gap: 2.5 });
            y += h + 44;
        });
    }

}

// ───────────────────────────── por categoría ─────────────────────────────
export interface FilaCategoria {
    nombre: string;
    numero: number | null;
    posicion: string | null;
    media: number | null;
    banda: Banda | null;
    vs_anterior: number | null;
    /** Fracción 0–1. */
    asistencia_pct: number | null;
    estado: 'firmada' | 'borrador' | 'sin_evaluar';
    firmada_en: string | null;
    serie: Array<number | null>;
}
export interface CategoriaPdf {
    equipo: string;
    deporte: string | null;
    periodo: { nombre: string; inicio: string; fin: string };
    entrenadores: string[];
    filas: FilaCategoria[];
    /** Promedio del grupo por atributo común (solo si todos comparten plantilla). */
    promedios: Array<{ nombre: string; valor: number }>;
}
export const TOPE_CATEGORIA = 40;

export function dibujarCategoria(c: CategoriaPdf, marca: MarcaFichaPdf, opciones: OpcionesFichaPdf = {}): Promise<Buffer> {
    const c1 = colorOk(marca.primaryColor, '#1c5c34');
    const c2 = colorOk(marca.secondaryColor, '#ff8833');
    const generada = opciones.generadaEn ?? new Date().toISOString();
    const doc = new PDFDocument({
        size: 'LETTER', layout: 'landscape', margin: M, bufferPages: true,
        info: { Title: `Resumen del equipo · ${c.equipo} · ${c.periodo.nombre}`, Author: marca.clubName, Creator: 'SportMaps' },
    });
    const trozos: Buffer[] = [];
    doc.on('data', (t: Buffer) => trozos.push(t));
    const fin = new Promise<Buffer>((ok, ko) => { doc.on('end', () => ok(Buffer.concat(trozos))); doc.on('error', ko); });
    const W = doc.page.width;
    const CW = W - M * 2;
    // Orden alfabético a propósito: nunca por nota (sin ranking entre compañeros).
    const filas = [...c.filas].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).slice(0, TOPE_CATEGORIA);
    const recortado = c.filas.length > TOPE_CATEGORIA;
    const firmadas = filas.filter((f) => f.estado === 'firmada').length;
    const conMedia = filas.filter((f) => f.media !== null);
    const mediaGrupo = conMedia.length ? Math.round(conMedia.reduce((s, f) => s + (f.media as number), 0) / conMedia.length) : null;

    cabecera(doc, marca, c1, c2, { sub: 'RESUMEN DEL EQUIPO', periodo: c.periodo.nombre, rango: rangoFechas(c.periodo.inicio, c.periodo.fin), estado: '' }, 62);
    let y = 76;
    const tarjetas: Array<[string, string, string]> = [
        [c.equipo, [c.deporte, c.entrenadores.length ? `Entrena: ${c.entrenadores.join(', ')}` : null].filter(Boolean).join(' · ') || ' ', c1],
        [`${firmadas} de ${filas.length}`, 'evaluaciones firmadas', firmadas === filas.length ? '#17803d' : '#d97706'],
        [mediaGrupo === null ? '—' : String(mediaGrupo), mediaGrupo === null ? 'media del grupo' : `media del grupo · ${bandaDe(mediaGrupo)}`, mediaGrupo === null ? GRIS : COLOR_BANDA[bandaDe(mediaGrupo)]],
    ];
    const aw = [CW * 0.4, CW * 0.3, CW * 0.3];
    let tx = M;
    tarjetas.forEach(([g, s, color], i) => {
        doc.roundedRect(tx, y, aw[i] - 8, 52, 8).fill(claro(color, 0.92));
        doc.rect(tx, y + 8, 3, 36).fill(color);
        texto(doc, g, tx + 14, y + 8, { w: aw[i] - 30, size: i === 0 ? 14 : 20, bold: true, color: oscuro(color, 0.25) });
        texto(doc, s, tx + 14, y + 34, { w: aw[i] - 30, size: 8.5, color: MUTED });
        tx += aw[i];
    });
    y += 64;

    texto(doc, 'CÓMO SE DISTRIBUYE EL GRUPO', M, y, { size: 7, bold: true, color: MUTED, spacing: 0.9 });
    doc.rect(M, y + 12, CW, 14).fill(FONDO);
    let bx = M;
    ORDEN_BANDA.forEach((b) => {
        const n = conMedia.filter((f) => f.banda === b).length;
        const w = (n / (conMedia.length || 1)) * CW;
        if (w <= 0) return;
        doc.rect(bx, y + 12, w, 14).fill(COLOR_BANDA[b]);
        if (w > 40) texto(doc, `${b} · ${n}`, bx, y + 15.5, { w, size: 7.5, bold: true, color: '#ffffff', align: 'center' });
        bx += w;
    });
    y += 38;

    const col = { n: M, nombre: M + 26, pos: M + 220, media: M + 286, banda: M + 336, vs: M + 420, asis: M + 482, evol: M + 546, estado: M + 626 };
    const cabeceraTabla = (yy: number) => {
        doc.rect(M, yy - 3, CW, 17).fill(c1);
        const h = (t: string, x: number, w: number, al: Alin = 'left') => texto(doc, t, x, yy + 1, { w, size: 7, bold: true, color: '#ffffff', align: al, spacing: 0.5 });
        h('N.º', col.n + 4, 22); h('DEPORTISTA', col.nombre, 190); h('POSICIÓN', col.pos, 64);
        h('MEDIA', col.media, 44, 'center'); h('NIVEL', col.banda, 76); h('VS ANTERIOR', col.vs, 58, 'center');
        h('ASISTENCIA', col.asis, 60, 'center'); h('EVOLUCIÓN', col.evol, 76, 'center'); h('ESTADO', col.estado, 90);
        return yy + 18;
    };
    y = cabeceraTabla(y);
    const alto = 12.6;
    filas.forEach((f, i) => {
        if (y + alto > doc.page.height - 44) {
            doc.addPage({ size: 'LETTER', layout: 'landscape', margin: M });
            doc.rect(0, 0, W, 6).fill(c1);
            y = cabeceraTabla(26);
        }
        if (i % 2 === 1) doc.rect(M, y - 2, CW, alto).fill('#fafafa');
        texto(doc, f.numero === null ? '' : String(f.numero), col.n + 4, y, { w: 22, size: 8, color: MUTED });
        texto(doc, f.nombre, col.nombre, y, { w: 190, size: 8.5, bold: true });
        texto(doc, f.posicion ?? '—', col.pos, y, { w: 64, size: 8, color: MUTED });
        if (f.media !== null && f.banda) {
            texto(doc, String(f.media), col.media, y - 0.5, { w: 44, size: 9, bold: true, align: 'center' });
            doc.roundedRect(col.banda, y + 1, 7, 7, 2).fill(COLOR_BANDA[f.banda]);
            texto(doc, f.banda, col.banda + 11, y, { w: 64, size: 8 });
            if (f.vs_anterior !== null) {
                delta(doc, col.vs + 18, y + 4.5, f.vs_anterior, 2.8);
                texto(doc, conSigno(f.vs_anterior), col.vs + 25, y, { size: 8, bold: true, color: colorDelta(f.vs_anterior) });
            } else texto(doc, '—', col.vs, y, { w: 58, size: 8, color: GRIS, align: 'center' });
        } else {
            texto(doc, '—', col.media, y, { w: 44, size: 8, color: GRIS, align: 'center' });
            texto(doc, 'Sin media', col.banda, y, { w: 76, size: 8, color: GRIS, italic: true });
            texto(doc, '—', col.vs, y, { w: 58, size: 8, color: GRIS, align: 'center' });
        }
        texto(doc, f.asistencia_pct === null ? '—' : `${Math.round(f.asistencia_pct * 100)} %`, col.asis, y, { w: 60, size: 8, align: 'center', color: f.asistencia_pct !== null && f.asistencia_pct < 0.7 ? '#c2410c' : INK });
        const validos = f.serie.map((v, k) => ({ v, k })).filter((q): q is { v: number; k: number } => q.v !== null);
        if (f.serie.length > 1 && validos.length) {
            const sx = col.evol + 8;
            const xs = (k: number) => sx + (k * 60) / (f.serie.length - 1);
            const ys = (v: number) => y + 9.5 - (v / 100) * 9;
            if (validos.length > 1) {
                doc.save();
                validos.forEach((q, k) => { if (k === 0) doc.moveTo(xs(q.k), ys(q.v)); else doc.lineTo(xs(q.k), ys(q.v)); });
                doc.lineWidth(1.1).strokeColor(c1).stroke();
                doc.restore();
            }
            validos.forEach((q) => doc.circle(xs(q.k), ys(q.v), 1.5).fill(c1));
        } else texto(doc, '—', col.evol, y, { w: 76, size: 8, color: GRIS, align: 'center' });
        const [etq, color] = f.estado === 'firmada' ? ['Firmada', '#17803d'] : f.estado === 'borrador' ? ['Borrador', '#d97706'] : ['Sin evaluar', GRIS];
        doc.circle(col.estado + 3, y + 4.2, 2.8).fill(color);
        texto(doc, f.estado === 'firmada' && f.firmada_en ? `Firmada ${fechaCorta(f.firmada_en).slice(0, -5)}` : etq, col.estado + 10, y, { w: 88, size: 8, color: color === GRIS ? GRIS : INK });
        y += alto;
    });
    y += 8;
    if (c.promedios.length && y < doc.page.height - 84) {
        texto(doc, 'PROMEDIO DEL GRUPO POR ATRIBUTO', M, y, { size: 7, bold: true, color: MUTED, spacing: 0.9 });
        let px = M;
        c.promedios.slice(0, 8).forEach((pr) => {
            const b = bandaDe(pr.valor);
            px += pastilla(doc, `${pr.nombre} ${pr.valor}`, px, y + 11, { bg: claro(COLOR_BANDA[b], 0.82), fg: oscuro(COLOR_BANDA[b], 0.35), size: 7.5, h: 14 }) + 5;
        });
    }
    texto(doc, recortado ? `Se muestran los primeros ${TOPE_CATEGORIA} por orden alfabético (el equipo tiene ${c.filas.length}).` : 'Orden alfabético: este resumen no ordena ni compara a los deportistas por nota.', M, doc.page.height - 62, { w: CW, size: 7.5, color: MUTED, italic: true });
    pie(doc, marca, `Resumen de ${c.equipo}`, generada);
    doc.end();
    return fin;
}
