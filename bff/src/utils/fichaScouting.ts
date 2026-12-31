/**
 * Ficha de scouting (una hoja) y hoja de firmas electrónicas, más el DOSSIER que las une con la ficha de
 * progreso: hojas 1-2 progreso (familia), hoja 3 scouting, hoja 4 firmas.
 *
 * Reglas de esta versión (salen de la revisión de un scout):
 *  - La media muestra su cuenta (pesos) y no se confunde con el promedio simple.
 *  - Lo que bajó lleva su porqué; las notas dicen sobre cuántas sesiones/partidos se basan.
 *  - Datos de la POSICIÓN y nivel de competencia, no solo goles y asistencias.
 *  - Percentil frente a pares SOLO si el grupo tiene el mínimo de deportistas (por defecto 30); si no, se dice.
 *  - Edad relativa (trimestre de nacimiento) y curva de talla.
 *  - Contacto: el del club, nunca el del menor. Compartida con autorización del acudiente, con vencimiento.
 *  - La fecha «firmada» es la de la ÚLTIMA firma, y el corte de datos va aparte.
 */
import type { FichaJugador } from '../services/ficha-jugador.service';
import {
    abrirDoc, cerrarDoc, pintarFicha, cabecera, texto, parrafo, titulo, pastilla, delta, dibujarQR, medallon, leyendaBandas,
    claro, oscuro, colorOk, numero, conSigno, colorDelta, fechaCorta, fechaLarga, rangoFechas, bandaDe, COLOR_BANDA, iniciales,
    INK, MUTED, GRIS, HAIRLINE, FONDO, M, NIVELES, COLOR_NIVEL, TEXTO_NIVEL, ORDEN_BANDA,
    type Doc, type MarcaFichaPdf, type OpcionesFichaPdf, type ExtrasFicha, type FirmaElectronicaPdf,
} from './fichaPdf';

export const MINIMO_PARES = 30;

export interface FilaMetrica {
    nombre: string;
    previo: number | null;
    actual: number | null;
    unidad?: string;
    baja_es_mejor?: boolean;
    /** Percentil frente al grupo (0-100). Solo se dibuja si el grupo llega al mínimo. */
    pct?: number | null;
}

export interface ScoutingDatos {
    ficha: FichaJugador;
    nacimiento: { mes: number; anio: number };
    posicion_secundaria?: string | null;
    perfil_pie?: string | null;
    resumen: string;
    videos: Array<{ titulo: string; duracion: string }>;
    video_url: string;
    datos_posicion: { titulo: string; base: string; previo: string; actual: string; filas: FilaMetrica[]; nota?: string };
    comparacion: { grupo: string; n: number } | null;
    competencia: {
        torneo: string; nivel: string; categoria: string; posicion_equipo: string | null;
        partidos: number; posibles: number; titular: number; minutos: number; goles: number; asistencias: number; rivales?: string;
        extra?: Array<[string, string]>;
        /** Reemplaza las filas de «Dónde compite» (deportes sin partidos, como natación). */
        filas?: Array<[string, string, boolean?]>;
        rol?: string;
    };
    curva_talla: Array<{ fecha: string; cm: number }>;
    aporta: string;
    mirar: string;
    situacion: { registrado_en: string; disponibilidad: string; carta_salida: string };
    contacto: { nombre: string; cargo: string; correo: string };
    compartida: { autorizada_por: string; autorizada_el: string; vence: string };
}

const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const trimestreDe = (mes: number) => Math.ceil(mes / 3);

/** Texto de edad relativa: nacer en el primer trimestre suele dar ventaja física frente a los del último. */
export function textoEdadRelativa(mes: number): string {
    const t = trimestreDe(mes);
    if (t === 1) return 'Nacido en el primer trimestre: puede tener ventaja física frente a los menores de su categoría.';
    if (t === 4) return 'Nacido en el último trimestre: compite con compañeros hasta casi un año mayores; mirar su físico con ese contexto.';
    return `Nacido en el trimestre ${t} del año: edad relativa intermedia dentro de su categoría.`;
}

/** ¿Se puede mostrar el percentil? Solo con el mínimo de pares. */
export const hayPercentil = (c: ScoutingDatos['comparacion']): boolean => !!c && c.n >= MINIMO_PARES;

/** Media ponderada con la regla de la ficha: se muestra la cuenta, no solo el resultado. */
export function cuentaMedia(f: FichaJugador): { suma: number; pesos: number; exacta: number; redondeada: number } | null {
    const c = f.atributos.filter((a) => a.puntaje !== null);
    const pesos = c.reduce((s, a) => s + a.peso, 0);
    if (!pesos) return null;
    const suma = c.reduce((s, a) => s + (a.puntaje as number) * a.peso, 0);
    return { suma, pesos, exacta: Math.round((suma / pesos) * 10) / 10, redondeada: Math.round(suma / pesos) };
}

const ficha1 = (n: number) => numero(Math.round(n * 10) / 10);

/** Dibuja UNA hoja de scouting en la página actual (en blanco). */
export function pintarScouting(doc: Doc, s: ScoutingDatos, marca: MarcaFichaPdf, opciones: OpcionesFichaPdf = {}): void {
    const c1 = colorOk(marca.primaryColor, '#1c5c34');
    const c2 = colorOk(marca.secondaryColor, '#ff8833');
    const ex = opciones.extras ?? {};
    const f = s.ficha;
    const d = f.deportista;
    const p = f.periodo;
    const W = doc.page.width;
    const CW = W - M * 2;
    const ultimaFirma = f.firmas.map((q) => q.firmado_en).filter(Boolean).sort().pop() ?? f.firmada_en;
    const corte = ex.verificacion?.corte ?? p?.fin ?? '';

    cabecera(doc, marca, c1, c2, { sub: 'FICHA DE SCOUTING', periodo: p?.nombre ?? '', rango: corte ? `Datos al ${fechaCorta(corte)}` : '', estado: '', lema: 'Compartida con autorización del acudiente' }, 66);

    // ---------------- identidad
    let y = 76;
    doc.roundedRect(M, y, CW, 94, 10).lineWidth(0.9).strokeColor(HAIRLINE).stroke();
    medallon(doc, M + 36, y + 30, 22, d.nombre, c1, opciones.foto);
    const xi = M + 70;
    texto(doc, d.nombre, xi, y + 9, { w: 330, size: 16, bold: true });
    const pos = [d.posicion?.nombre, s.posicion_secundaria ? `también ${s.posicion_secundaria}` : null].filter(Boolean).join(' · ');
    texto(doc, [pos, d.categoria].filter(Boolean).join(' · '), xi, y + 30, { w: 330, size: 9.5, color: MUTED });
    const chips = [`${MES[s.nacimiento.mes - 1]} ${s.nacimiento.anio}`, d.medidas.estatura_cm ? `${numero(d.medidas.estatura_cm)} cm` : null, d.medidas.peso_kg ? `${numero(d.medidas.peso_kg)} kg` : null,
        d.lado_habil ? `Pie ${d.lado_habil.toLowerCase()}` : null, s.perfil_pie ?? null].filter(Boolean) as string[];
    let cx = xi;
    for (const t of chips) {
        doc.font('Helvetica-Bold').fontSize(7.5);
        const w = doc.widthOfString(t) + 12;
        pastilla(doc, t, cx, y + 45, { bg: claro(c1, 0.9), fg: oscuro(c1, 0.2), size: 7.5, h: 14, padX: 6 });
        cx += w + 4;
    }
    parrafo(doc, s.resumen, M + 14, y + 64, 335, { size: 8.5, gap: 1.2, max: 27 });
    // video: solo si hay clips elegibles (en F1 viaja vacio; sin clips no se dibuja ni el QR ni el rotulo)
    if (s.videos.length > 0) {
        const vx = W - M - 168;
        doc.moveTo(vx - 10, y + 12).lineTo(vx - 10, y + 76).lineWidth(0.6).strokeColor(HAIRLINE).stroke();
        dibujarQR(doc, s.video_url, vx, y + 12, 62, c1);
        texto(doc, 'Ver video', vx + 72, y + 16, { size: 10, bold: true, color: c1 });
        s.videos.slice(0, 2).forEach((v, i) => {
            texto(doc, v.titulo, vx + 72, y + 32 + i * 22, { w: 92, size: 7.5, bold: true });
            texto(doc, v.duracion, vx + 72, y + 42 + i * 22, { w: 92, size: 7.5, color: MUTED });
        });
    }

    // ---------------- fila A: datos de la posición | dónde compite
    const wl = 292;
    const wr = CW - wl - 16;
    const xr = M + wl + 16;
    y = 180;
    const conPct = hayPercentil(s.comparacion);
    let ya = titulo(doc, s.datos_posicion.titulo, M, y, wl, c1, d.posicion?.nombre);
    const dp = s.datos_posicion;
    const cc = { nom: M, prev: M + 126, act: M + 164, cam: M + 202, pct: M + 252 };
    texto(doc, dp.base, M, ya - 5, { w: 125, size: 6.8, color: GRIS });
    ([[cc.prev, dp.previo], [cc.act, dp.actual], [cc.cam, 'Cambio']] as Array<[number, string]>).forEach(([x, t]) => texto(doc, t, x, ya - 5, { w: 38, size: 7, color: MUTED, align: 'center' }));
    if (conPct) texto(doc, 'Percentil', cc.pct, ya - 5, { w: 40, size: 7, color: MUTED, align: 'center' });
    ya += 6;
    dp.filas.slice(0, 6).forEach((r, i) => {
        const fy = ya + i * 15;
        if (i % 2 === 0) doc.rect(M, fy - 3, wl, 15).fill('#fafafa');
        texto(doc, r.nombre, M + 2, fy, { w: 122, size: 8.5 });
        const fmt = (v: number | null) => (v === null ? '-' : `${numero(v)}${r.unidad ?? ''}`);
        texto(doc, fmt(r.previo), cc.prev, fy, { w: 38, size: 8.5, color: MUTED, align: 'center' });
        texto(doc, fmt(r.actual), cc.act, fy, { w: 38, size: 8.5, bold: true, align: 'center' });
        if (r.previo !== null && r.actual !== null) {
            const dv = Math.round((r.actual - r.previo) * 10) / 10;
            const bien = r.baja_es_mejor ? -dv : dv;
            delta(doc, cc.cam + 10, fy + 4.5, dv === 0 ? 0 : bien, 3);
            texto(doc, conSigno(dv), cc.cam + 17, fy, { w: 34, size: 8.5, bold: true, color: colorDelta(dv === 0 ? 0 : bien) });
        }
        if (conPct && r.pct != null) texto(doc, `P${Math.round(r.pct)}`, cc.pct, fy, { w: 40, size: 8.5, bold: true, color: c1, align: 'center' });
    });
    ya += Math.min(dp.filas.length, 6) * 15 + 2;
    const notaPos = [dp.nota, s.comparacion
        ? (conPct ? `Percentil frente a ${s.comparacion.n} deportistas: ${s.comparacion.grupo}.` : `Sin percentil: el grupo (${s.comparacion.grupo}) tiene ${s.comparacion.n} y el mínimo es ${MINIMO_PARES}.`)
        : 'Sin comparación con otros deportistas: no hay grupo suficiente.'].filter(Boolean).join(' ');
    const hn = parrafo(doc, notaPos, M, ya, wl, { size: 6.8, color: MUTED, gap: 1, max: 30 });
    const finA1 = ya + hn;

    const co = s.competencia;
    let yr = titulo(doc, 'Dónde compite', xr, y, wr, c1, `Temporada ${f.temporada}`);
    const filasC: Array<[string, string, boolean?]> = co.filas ?? [
        ['Torneo', co.torneo, true], ['Nivel', co.nivel, true], ['Categoría', co.categoria], ['Posición del equipo', co.posicion_equipo ?? '-'],
        ['Partidos jugados', `${co.partidos} de ${co.posibles}`], ['Titular', String(co.titular)], ['Minutos', numero(co.minutos)], ['Goles / asistencias', `${co.goles} / ${co.asistencias}`],
        ...(co.extra ?? []),
    ];
    filasC.slice(0, 10).forEach(([k, v, fuerte], i) => {
        const fy = yr + i * 13.6;
        texto(doc, k, xr, fy, { w: wr * 0.5, size: 8.3, color: MUTED });
        texto(doc, v, xr + wr * 0.42, fy, { w: wr * 0.58, size: 8.3, bold: true, align: 'right', color: fuerte ? c1 : INK });
    });
    if (co.rivales) parrafo(doc, co.rivales, xr, yr + Math.min(filasC.length, 10) * 13.6 + 1, wr, { size: 6.8, color: MUTED, gap: 1, max: 18 });
    const finA2 = yr + Math.min(filasC.length, 10) * 13.6 + (co.rivales ? 20 : 0);

    // ---------------- fila B: valoración | físico
    y = Math.max(finA1, finA2) + 6;
    let yb = titulo(doc, 'Valoración del entrenador', M, y, wl, c1, ex.observado ? `${ex.observado.sesiones} sesiones y ${ex.observado.partidos} partidos observados` : 'Escala 0 a 100');
    const cb = { nom: M, peso: M + 116, t1: M + 150, t2: M + 186, t3: M + 222, cam: M + 252 };
    const sr = f.serie.filter((q) => q.media !== null).slice(-3);
    const cambios = new Map((f.avance?.cambios ?? []).map((q) => [q.attr_key, q]));
    const mismo = !f.avance?.inicio || f.avance.inicio.periodo_id === f.avance.anterior?.periodo_id;
    const nIni = mismo ? '' : (f.avance?.inicio?.nombre ?? 'Inicio').split(' · ')[0];
    const nAnt = (f.avance?.anterior?.nombre ?? 'Ant.').split(' · ')[0];
    const nAct = (p?.nombre ?? 'Hoy').split(' · ')[0];
    texto(doc, 'Atributo', cb.nom, yb - 5, { size: 7, color: MUTED });
    ([[cb.peso, 'Peso'], [cb.t1, nIni], [cb.t2, nAnt], [cb.t3, nAct], [cb.cam, 'Cambio']] as Array<[number, string]>).forEach(([x, t]) => texto(doc, t, x, yb - 5, { w: 34, size: 7, color: MUTED, align: 'center' }));
    yb += 6;
    const atrs = f.atributos.slice(0, 8);
    const marcas: string[] = [];
    atrs.forEach((a, i) => {
        const fy = yb + i * 13.4;
        if (i % 2 === 0) doc.rect(M, fy - 2.5, wl, 13.4).fill('#fafafa');
        const ch = cambios.get(a.attr_key);
        const act = a.puntaje;
        const ant = act !== null && ch?.vs_anterior != null ? act - ch.vs_anterior : null;
        const ini = !mismo && act !== null && ch?.vs_inicio != null ? act - ch.vs_inicio : null;
        const baja = (ch?.vs_anterior ?? 0) < 0;
        const lleva = baja ? `*` : '';
        if (baja) marcas.push(a.attr_key);
        texto(doc, `${a.nombre}${lleva}`, cb.nom + 2, fy, { w: 112, size: 8.3 });
        texto(doc, `x${numero(a.peso)}`, cb.peso, fy, { w: 34, size: 7.5, color: MUTED, align: 'center' });
        const num = (x: number, v: number | null, fuerte = false) => texto(doc, v === null ? '-' : String(v), x, fy, { w: 34, size: 8.3, bold: fuerte, color: fuerte ? INK : MUTED, align: 'center' });
        num(cb.t1, ini); num(cb.t2, ant); num(cb.t3, act, true);
        if (ch?.vs_anterior != null) {
            delta(doc, cb.cam + 9, fy + 4.5, ch.vs_anterior, 3);
            texto(doc, conSigno(ch.vs_anterior), cb.cam + 16, fy, { w: 34, size: 8.3, bold: true, color: colorDelta(ch.vs_anterior) });
        }
    });
    yb += atrs.length * 13.4;
    const cuenta = cuentaMedia(f);
    if (cuenta && f.media) {
        doc.moveTo(M, yb - 1).lineTo(M + wl, yb - 1).lineWidth(0.8).strokeColor('#cbd5e1').stroke();
        texto(doc, 'Media ponderada', cb.nom + 2, yb + 2, { size: 8.5, bold: true });
        const ant = f.avance?.media_vs_anterior != null ? f.media.valor - f.avance.media_vs_anterior : null;
        const ini = !mismo && f.avance?.media_vs_inicio != null ? f.media.valor - f.avance.media_vs_inicio : null;
        texto(doc, ini === null ? '-' : String(ini), cb.t1, yb + 2, { w: 34, size: 8.5, color: MUTED, align: 'center' });
        texto(doc, ant === null ? '-' : String(ant), cb.t2, yb + 2, { w: 34, size: 8.5, color: MUTED, align: 'center' });
        texto(doc, String(f.media.valor), cb.t3, yb + 1, { w: 34, size: 10, bold: true, color: COLOR_BANDA[f.media.banda], align: 'center' });
        if (f.avance?.media_vs_anterior != null) {
            delta(doc, cb.cam + 9, yb + 6.5, f.avance.media_vs_anterior, 3);
            texto(doc, conSigno(f.avance.media_vs_anterior), cb.cam + 16, yb + 2, { w: 34, size: 8.5, bold: true, color: colorDelta(f.avance.media_vs_anterior) });
        }
        yb += 15;
        yb += parrafo(doc, `Media = suma de (nota x peso) / suma de pesos = ${ficha1(cuenta.suma)} / ${numero(cuenta.pesos)} = ${ficha1(cuenta.exacta)}, redondeada a ${cuenta.redondeada}. No es el promedio simple: los atributos centrales de la posición pesan más.`, M, yb, wl, { size: 6.6, color: MUTED, gap: 1, italic: true, max: 28 });
    }
    marcas.slice(0, 2).forEach((k) => {
        const a = f.atributos.find((q) => q.attr_key === k);
        const dv = cambios.get(k)?.vs_anterior ?? 0;
        const por = ex.explicaciones?.[k];
        yb += 1 + parrafo(doc, `* ${a?.nombre} ${conSigno(dv)} vs ${nAnt}: ${por ?? 'sin motivo registrado por el entrenador.'}`, M, yb, wl, { size: 6.6, color: por ? INK : GRIS, gap: 1, max: 20 });
    });
    const finB1 = yb;

    // físico
    let yf = titulo(doc, 'Físico y crecimiento', xr, y, wr, c1, f.pruebas[0] ? `Medido el ${fechaCorta(f.pruebas[0].fecha)}` : undefined);
    const cf = { nom: xr, ant: xr + 66, act: xr + 98, niv: xr + 150 };
    texto(doc, 'Prueba', cf.nom, yf - 5, { size: 7, color: MUTED });
    texto(doc, 'Antes', cf.ant, yf - 5, { w: 30, size: 7, color: MUTED, align: 'center' });
    texto(doc, 'Hoy', cf.act, yf - 5, { w: 46, size: 7, color: MUTED, align: 'center' });
    texto(doc, 'Nivel', cf.niv, yf - 5, { w: wr - 150, size: 7, color: MUTED });
    yf += 6;
    f.pruebas.slice(0, 5).forEach((pr, i) => {
        const fy = yf + i * 14;
        const prev = ex.pruebasPrevias?.[pr.metric_key];
        texto(doc, pr.nombre.split(' (')[0], cf.nom, fy, { w: 64, size: 8.2 });
        texto(doc, prev ? numero(prev.valor) : '-', cf.ant, fy, { w: 30, size: 8.2, color: MUTED, align: 'center' });
        texto(doc, `${numero(pr.valor)}${pr.unidad ? ` ${pr.unidad}` : ''}`, cf.act, fy, { w: 46, size: 8.2, bold: true, align: 'center' });
        const idx = pr.nivel ? NIVELES.indexOf(pr.nivel) : -1;
        NIVELES.forEach((k, j) => doc.roundedRect(cf.niv + j * 9.5, fy + 1.5, 8.5, 7, 1.5).fill(idx >= j ? COLOR_NIVEL[k] : FONDO));
        texto(doc, pr.nivel ? TEXTO_NIVEL[pr.nivel] : 'Sin ref.', cf.niv + 40, fy + 0.5, { w: wr - 190, size: 7, bold: !!pr.nivel, color: pr.nivel ? oscuro(COLOR_NIVEL[pr.nivel], 0.45) : GRIS });
    });
    yf += Math.min(f.pruebas.length, 5) * 14 + 4;
    // curva de talla
    if (s.curva_talla.length >= 2) {
        const pts = s.curva_talla;
        const gx = xr + 4;
        const gw = wr - 60;
        const min = Math.min(...pts.map((q) => q.cm)) - 2;
        const max = Math.max(...pts.map((q) => q.cm)) + 2;
        texto(doc, 'Talla', xr, yf, { size: 7, color: MUTED });
        const xy = pts.map((q, i): [number, number] => [gx + 28 + (i / (pts.length - 1)) * (gw - 28), yf + 28 - ((q.cm - min) / (max - min)) * 22]);
        doc.moveTo(xy[0][0], xy[0][1]);
        xy.slice(1).forEach(([x2, y2]) => doc.lineTo(x2, y2));
        doc.lineWidth(1.4).strokeColor(c1).stroke();
        xy.forEach(([x2, y2], i) => {
            doc.circle(x2, y2, 2.4).fill(c1);
            texto(doc, `${pts[i].cm}`, x2 - 14, y2 - 11, { w: 28, size: 6.8, bold: true, align: 'center' });
            texto(doc, fechaCorta(pts[i].fecha).slice(2, 8).replace(/^\s/, ''), x2 - 18, yf + 33, { w: 36, size: 6.3, color: GRIS, align: 'center' });
        });
        const dif = pts[pts.length - 1].cm - pts[0].cm;
        texto(doc, `${conSigno(dif)} cm`, gx + gw + 6, yf + 8, { w: 50, size: 9, bold: true, color: c1 });
        texto(doc, 'en el periodo', gx + gw + 6, yf + 19, { w: 50, size: 6.5, color: MUTED });
        yf += 44;
    }
    yf += parrafo(doc, textoEdadRelativa(s.nacimiento.mes), xr, yf, wr, { size: 6.8, color: MUTED, gap: 1, max: 28 });
    y = Math.max(finB1, yf) + 8;

    // ---------------- aporta / mirar
    const mitad = (CW - 12) / 2;
    const caja = (x: number, t: string, tx: string, color: string) => {
        doc.roundedRect(x, y, mitad, 56, 8).fill(claro(color, 0.9));
        doc.rect(x, y + 8, 3, 40).fill(color);
        texto(doc, t, x + 12, y + 7, { size: 8.5, bold: true, color: oscuro(color, 0.3) });
        parrafo(doc, tx, x + 12, y + 21, mitad - 24, { size: 8, gap: 1.2, max: 30 });
    };
    caja(M, 'Lo que aporta', s.aporta, '#17803d');
    caja(M + mitad + 12, 'Lo que hay que mirar en cancha', s.mirar, '#d97706');
    y += 66;

    // ---------------- trayectoria | situación deportiva
    let yt = titulo(doc, 'Trayectoria', M, y, wl, c1, 'Registrada por el club');
    const tray = [...f.historial_manual, ...(f.historial_manual.length ? [] : [])];
    const actual = { anio: f.temporada, club: marca.clubName, categoria: d.categoria, rol: co.rol ?? (co.titular >= co.partidos * 0.8 ? 'Titular' : 'Rotación'), partidos: co.filas ? null : co.partidos };
    [...tray, actual].slice(-4).forEach((h, i) => {
        const fy = yt - 4 + i * 13;
        texto(doc, String(h.anio), M + 2, fy, { size: 8.3, bold: true, color: c1 });
        texto(doc, h.club, M + 34, fy, { w: 134, size: 8.3, bold: true });
        texto(doc, [h.categoria, h.rol].filter(Boolean).join(' · '), M + 170, fy, { w: 80, size: 8.3, color: MUTED });
        if (h.partidos !== null) texto(doc, `${h.partidos} PJ`, M + 250, fy, { w: 42, size: 8.3, color: MUTED, align: 'right' });
    });
    let ys = titulo(doc, 'Situación deportiva', xr, y, wr, c1);
    ([['Registrado en', s.situacion.registrado_en], ['Disponibilidad', s.situacion.disponibilidad], ['Carta de salida', s.situacion.carta_salida]] as Array<[string, string]>).forEach(([k, v], i) => {
        texto(doc, k, xr, ys - 4 + i * 13, { w: wr * 0.45, size: 8.3, color: MUTED });
        texto(doc, v, xr + wr * 0.4, ys - 4 + i * 13, { w: wr * 0.6, size: 8.3, bold: true, align: 'right' });
    });
    y += 88;

    // ---------------- contacto y consentimiento
    const hCaja = 62;
    doc.roundedRect(M, y, CW, hCaja, 10).fill(c1);
    texto(doc, `Contacto del club: ${s.contacto.nombre}`, M + 16, y + 10, { w: 230, size: 10, bold: true, color: '#ffffff' });
    texto(doc, s.contacto.cargo, M + 16, y + 24, { w: 230, size: 8.3, color: '#ffffff' });
    texto(doc, s.contacto.correo, M + 16, y + 36, { w: 230, size: 8.3, bold: true, color: claro(c2, 0.55) });
    texto(doc, d.edad !== null && d.edad < 18 ? 'Es menor: no lo contacte directamente' : 'Contacto a través del club', M + 262, y + 10, { w: 214, size: 9.5, bold: true, color: '#ffffff' });
    parrafo(doc, `Todo acercamiento pasa por el club y su acudiente. Compartida con autorización de ${s.compartida.autorizada_por} (${fechaCorta(s.compartida.autorizada_el)}). El enlace vence el ${fechaCorta(s.compartida.vence)} y queda registro de quién la vio.`, M + 262, y + 24, 214, { size: 7.5, color: '#ffffff', gap: 1, max: 36 });
    if (ex.verificacion) {
        doc.roundedRect(W - M - 52, y + 6, 46, 46, 4).fill('#ffffff');
        dibujarQR(doc, ex.verificacion.url, W - M - 49, y + 9, 40, c1);
    }
    y += hCaja + 6;
    texto(doc, `Evaluación firmada por completo el ${fechaCorta(ultimaFirma)} · datos al ${fechaCorta(corte)}. No incluye salud, documentos ni contacto del deportista.`, M, y, { w: CW, size: 6.6, color: GRIS });
}

/** Hoja de firmas electrónicas: lo que el módulo de firmas agrega al PDF congelado. */
export function pintarFirmas(doc: Doc, fe: FirmaElectronicaPdf, f: FichaJugador, marca: MarcaFichaPdf, opciones: OpcionesFichaPdf = {}): void {
    const c1 = colorOk(marca.primaryColor, '#1c5c34');
    const c2 = colorOk(marca.secondaryColor, '#ff8833');
    const W = doc.page.width;
    const CW = W - M * 2;
    const p = f.periodo;
    cabecera(doc, marca, c1, c2, { sub: 'CONSTANCIA DE FIRMA ELECTRÓNICA', periodo: p?.nombre ?? '', rango: p ? rangoFechas(p.inicio, p.fin) : '', estado: '' }, 46);
    let y = titulo(doc, fe.titulo, M, 62, CW, c1);
    parrafo(doc, fe.declaracion, M, y, CW, { size: 9.5, gap: 2 });
    y += 54;
    const estadoTxt = fe.estado === 'completa' ? 'COMPLETA · todos firmaron' : fe.estado === 'parcial' ? 'EN CURSO · faltan firmas' : 'PENDIENTE · nadie ha firmado';
    const col = fe.estado === 'completa' ? '#17803d' : fe.estado === 'parcial' ? '#d97706' : GRIS;
    doc.roundedRect(M, y, CW, 26, 7).fill(claro(col, 0.9));
    texto(doc, `SOLICITUD ${fe.solicitud}`, M + 12, y + 9, { size: 7.5, bold: true, color: MUTED, spacing: 0.7 });
    texto(doc, estadoTxt, M + 130, y + 8, { w: CW - 142, size: 10, bold: true, color: oscuro(col, 0.3), align: 'right' });
    y += 38;
    fe.firmantes.forEach((q, i) => {
        const h = 62;
        doc.roundedRect(M, y, CW, h, 8).lineWidth(0.8).strokeColor(HAIRLINE).stroke();
        const ok = q.estado === 'firmado';
        // firma: trazo ilustrativo (en producción es la imagen que dibujó la persona)
        doc.moveTo(M + 14, y + 44).lineTo(M + 190, y + 44).lineWidth(0.8).strokeColor(GRIS).stroke();
        if (ok) {
            doc.save().lineWidth(1.6).strokeColor('#1e3a8a');
            const x0 = M + 24 + ((i * 13) % 20);
            doc.moveTo(x0, y + 36).bezierCurveTo(x0 + 14, y + 8, x0 + 22, y + 46, x0 + 38, y + 24).bezierCurveTo(x0 + 52, y + 8, x0 + 58, y + 40, x0 + 80, y + 30).bezierCurveTo(x0 + 96, y + 24, x0 + 104, y + 38, x0 + 126, y + 28).stroke();
            doc.restore();
        } else {
            texto(doc, q.estado === 'rechazado' ? 'Rechazó firmar' : 'Pendiente de firma', M + 14, y + 30, { w: 176, size: 8.5, italic: true, color: q.estado === 'rechazado' ? '#b91c1c' : GRIS });
        }
        texto(doc, q.nombre, M + 14, y + 47, { w: 176, size: 9, bold: true });
        texto(doc, q.calidad, M + 210, y + 10, { size: 9, bold: true, color: c1 });
        texto(doc, ok ? `Firmó el ${fechaLarga(q.firmado_en)}` : q.estado === 'rechazado' ? 'Sin firma' : 'Esperando', M + 210, y + 24, { size: 8.5, color: ok ? '#17803d' : GRIS, bold: ok });
        texto(doc, q.metodo, M + 210, y + 37, { w: CW - 224, size: 8, color: MUTED });
        if (q.documento_ult4) texto(doc, `Documento terminado en ${q.documento_ult4}`, M + 210, y + 49, { w: CW - 224, size: 8, color: MUTED });
        pastilla(doc, ok ? 'FIRMADO' : q.estado === 'rechazado' ? 'RECHAZADO' : 'PENDIENTE', W - M - 84, y + 10, { bg: ok ? claro('#17803d', 0.85) : FONDO, fg: ok ? '#17803d' : MUTED, size: 7, h: 14, padX: 8 });
        y += h + 8;
    });
    // certificado de evidencia
    y += 6;
    y = titulo(doc, 'Certificado de evidencia', M, y, CW, c1);
    doc.roundedRect(M, y - 4, CW, 104, 8).fill(FONDO);
    parrafo(doc, 'Cada firmante abrió su enlace personal, verificó su identidad con un código enviado a su WhatsApp o correo, leyó el texto exacto de este documento y lo aceptó dibujando su firma. El texto, el PDF y cada firma quedan sellados con una huella (SHA-256): si algo cambia después, la huella no coincide. Si quien firma es menor de edad, firma su acudiente y el menor firma como asistido.', M + 12, y + 4, CW - 150, { size: 8, gap: 1.6 });
    texto(doc, 'HUELLA DEL DOCUMENTO', M + 12, y + 66, { size: 6.5, bold: true, color: MUTED, spacing: 0.7 });
    texto(doc, fe.huella ?? 'Se calcula al terminar de firmar.', M + 12, y + 77, { w: CW - 150, size: 7.5, color: fe.huella ? INK : GRIS });
    const v = opciones.extras?.verificacion;
    if (v) {
        doc.roundedRect(W - M - 118, y + 0, 104, 96, 6).fill('#ffffff');
        dibujarQR(doc, v.url, W - M - 105, y + 6, 78, c1);
        texto(doc, 'Verificar documento', W - M - 118, y + 87, { w: 104, size: 6.5, color: MUTED, align: 'center' });
    }
}

/** Dossier completo: progreso (2 hojas) + scouting (1) + constancia de firmas (1, si hay solicitud). */
export function dibujarDossier(s: ScoutingDatos, marca: MarcaFichaPdf, opciones: OpcionesFichaPdf = {}): Promise<Buffer> {
    const f = s.ficha;
    const generada = opciones.generadaEn ?? new Date().toISOString();
    const { doc, fin } = abrirDoc({ Title: `Dossier del deportista · ${f.deportista.nombre}`, Author: marca.clubName, Subject: f.periodo?.nombre });
    pintarFicha(doc, f, marca, opciones);
    doc.addPage();
    pintarScouting(doc, s, marca, opciones);
    if (opciones.extras?.firmaElectronica) {
        doc.addPage();
        pintarFirmas(doc, opciones.extras.firmaElectronica, f, marca, opciones);
    }
    cerrarDoc(doc, marca, `Dossier de ${f.deportista.nombre}`, generada, { marcaDeAgua: f.modo === 'firmada' ? null : 'BORRADOR', verificacion: opciones.extras?.verificacion });
    return fin;
}

/** Solo la hoja de scouting. */
export function dibujarScouting(s: ScoutingDatos, marca: MarcaFichaPdf, opciones: OpcionesFichaPdf = {}): Promise<Buffer> {
    const generada = opciones.generadaEn ?? new Date().toISOString();
    const { doc, fin } = abrirDoc({ Title: `Ficha de scouting · ${s.ficha.deportista.nombre}`, Author: marca.clubName, Subject: s.ficha.periodo?.nombre });
    pintarScouting(doc, s, marca, opciones);
    cerrarDoc(doc, marca, `Scouting de ${s.ficha.deportista.nombre}`, generada, { marcaDeAgua: s.ficha.modo === 'firmada' ? null : 'BORRADOR', verificacion: opciones.extras?.verificacion });
    return fin;
}

export type { ExtrasFicha };
void iniciales; void ORDEN_BANDA; void bandaDe; void leyendaBandas;
