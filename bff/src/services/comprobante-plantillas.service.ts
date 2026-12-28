/**
 * comprobante-plantillas.service — lector de comprobantes SIN IA, por plantilla de banco.
 *
 * POR QUÉ EXISTE. El 2026-12-09 los lectores de IA se cayeron a la vez (Anthropic sin crédito,
 * Gemini con 503) y los comprobantes quedaron sin leer. Esto es el RESPALDO: lee el monto con OCR
 * clásico (Tesseract) y plantillas por banco, sin llamar a ningún proveedor.
 *
 * QUÉ ES Y QUÉ NO ES.
 *  - Es un RESPALDO, solo para cuando TODOS los lectores de IA fallan (ver `comprobante-sellado`).
 *    No va antes de la IA: todavía no lee fecha ni destino, y sin ellos el veredicto no puede ser
 *    verde; ponerlo primero bajaría los verdes.
 *  - NO cuenta como lectura para la doble extracción de la aprobación automática: no está en
 *    `listConfiguredProviders`. Un comprobante leído por aquí nunca se aprueba solo.
 *  - Solo devuelve el MONTO (y el banco). La referencia solo si dos pasadas de OCR coinciden:
 *    en la medición contra 289 comprobantes históricos, la referencia leída por OCR falló en
 *    ~1 de cada 5 (códigos con mayúsculas/minúsculas y hexadecimales se confunden), así que no
 *    se usa como llave.
 *  - Medición (289 históricos, contra lo que antes leyó la IA): monto errado en 0 de 289. En imagen,
 *    monto correcto en 37 de 40 para Nequi, Davivienda y Bre-B (cada uno).
 *  - Sin soporte de PDF: los PDF de Davivienda son imágenes sin texto y convertirlos exige un
 *    rasterizador que el servidor no tiene. Un PDF devuelve null y sigue como antes.
 *
 * APAGADO POR DEFECTO. `OCR_PLANTILLAS_RESPALDO=true` lo enciende. Tesseract gasta memoria
 * (~200–300 MB con el idioma cargado): medirlo en Render antes de encenderlo en producción.
 *
 * Cumple G-IMAGEN: la imagen no se guarda; solo se procesa en memoria.
 */

import os from 'os';
import path from 'path';

// ── Interruptor ───────────────────────────────────────────────────────────────
export function plantillasActivo(env: NodeJS.ProcessEnv = process.env): boolean {
    return String(env.OCR_PLANTILLAS_RESPALDO ?? '').toLowerCase() === 'true';
}

/**
 * Bancos con plantilla probada: los seis midieron 0 montos errados contra los 289 históricos. Ojo:
 * el banco sale del TEXTO del comprobante, no de la etiqueta de la IA. Muchos comprobantes que la IA
 * marcó «Davivienda» dicen «Bancolombia» o «DaviPlata», y por eso van aquí. Los demás bancos (Movii,
 * Banco de Bogotá, Nu…) se dejan a la IA o a revisión manual.
 */
export const BANCOS_CON_PLANTILLA = ['Nequi', 'Davivienda', 'BreB', 'DaviPlata', 'Bancolombia', 'BBVA'] as const;
export type BancoPlantilla = typeof BANCOS_CON_PLANTILLA[number];

export interface LecturaPlantilla {
    bank: BancoPlantilla;
    amount: number;
    /** Solo si dos pasadas de OCR dieron la misma referencia; si no, null. */
    reference: string | null;
    /** Texto reconocido (recortado). Dato NO confiable. */
    rawText: string;
}

// ── Plantillas (puras, probadas con texto) ────────────────────────────────────
export function parseMoney(s: string | null | undefined): number | null {
    if (!s) return null;
    const t = String(s).replace(/[\s$]/g, '').replace(/[Oo]/g, '0');
    if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
    if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t)) return Number(t.replace(/,/g, ''));
    if (/^\d{1,3}(\.\d{3})+\.\d{2}$/.test(t)) {
        const i = t.lastIndexOf('.');
        return Number(t.slice(0, i).replace(/\./g, '') + '.' + t.slice(i + 1));
    }
    if (/^\d+,\d{1,2}$/.test(t)) return Number(t.replace(',', '.'));
    if (/^\d+(\.\d{1,2})?$/.test(t)) return Number(t);
    return null;
}

const MONEY = String.raw`\$?\s*([\d][\d.,]*)`;
const LABELS_MONTO = [
    String.raw`valor\s+(?:de\s+la\s+)?transferencia`, String.raw`valor\s+transferido`, String.raw`usted\s+envi[oó]`,
    String.raw`¿?\s*cu[aá]nto\s*\??`, String.raw`valor\s+de\s+venta`, String.raw`valor\s+pagado`, String.raw`valor\s+del\s+pago`,
    String.raw`monto(?:\s+transferido)?`, String.raw`valor(?:\s+total)?`,
];

export function detectarBanco(texto: string): string | null {
    const s = texto.toLowerCase();
    if (/bre-?\s?b/.test(s)) return 'BreB';
    if (/daviplata|davi\s*plata/.test(s)) return 'DaviPlata';
    if (/nequi/.test(s)) return 'Nequi';
    if (/davivienda/.test(s)) return 'Davivienda';
    if (/bancolombia/.test(s)) return 'Bancolombia';
    if (/bbva/.test(s)) return 'BBVA';
    return null;
}

export function parsearMonto(texto: string): number | null {
    const joined = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('\n');
    for (const lab of LABELS_MONTO) {
        const re = new RegExp(`(?:^|\\n|\\s)${lab}\\s*[:\\n ]*\\s*${MONEY}`, 'i');
        const m = joined.match(re);
        if (m) {
            const v = parseMoney(m[1]);
            if (v && v >= 1000 && v <= 100_000_000) return v;
        }
    }
    return null;
}

const REF_LABELS = [
    String.raw`n[uú]mero\s+de\s+aprobaci[oó]n`, String.raw`n[uú]mero\s+de\s+comprobante(?:\s*\(ID\s*MOL\))?`, String.raw`n[uú]mero\s+de\s+operaci[oó]n`,
    String.raw`n[uú]mero\s+de\s+confirmaci[oó]n`, String.raw`n[uú]mero\s+de\s+transacci[oó]n`, String.raw`comprobante\s+no\.?`, String.raw`referencia`, String.raw`cus`,
];

export function parsearReferencia(texto: string): string | null {
    const nequi = texto.match(/\b(M\d{6,10})\b/);
    if (nequi) return nequi[1];
    const joined = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('\n');
    const uu = texto.match(/n[uú]mero\s+de\s+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-?)\s*comprobante\s+([0-9a-f]{8,12})/i);
    if (uu) return uu[1] + uu[2];
    const uu2 = texto.match(/\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i);
    if (uu2) return uu2[1];
    for (const lab of REF_LABELS) {
        const re = new RegExp(`${lab}\\s*[:\\n ]*\\s*([A-Za-z0-9][A-Za-z0-9-]{3,40})`, 'i');
        const m = joined.match(re);
        if (m) return m[1];
    }
    return null;
}

const normRef = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Une las lecturas de una o dos pasadas de OCR.
 *  - Monto: si dos pasadas dan montos DISTINTOS, no se devuelve nada (conflicto → mejor no leer).
 *  - Referencia: solo si dos pasadas coinciden.
 *  - Solo bancos con plantilla probada.
 */
export function combinarPasadas(textos: string[]): LecturaPlantilla | null {
    const limpios = textos.filter((t) => t && t.trim().length > 0);
    if (limpios.length === 0) return null;

    const bancos = limpios.map(detectarBanco).filter((b): b is string => !!b);
    const banco = bancos[0];
    if (!banco || !(BANCOS_CON_PLANTILLA as readonly string[]).includes(banco)) return null;

    const montos = limpios.map(parsearMonto).filter((m): m is number => m !== null);
    if (montos.length === 0) return null;
    if (new Set(montos).size > 1) return null; // conflicto entre pasadas

    const refs = limpios.map(parsearReferencia).filter((r): r is string => !!r).map(normRef);
    const reference = limpios.length >= 2 && refs.length >= 2 && new Set(refs).size === 1 ? parsearReferencia(limpios[0]) ?? parsearReferencia(limpios[1]) : null;

    return {
        bank: banco as BancoPlantilla,
        amount: montos[0],
        reference,
        rawText: limpios[0].slice(0, 2000),
    };
}

// ── Motor de OCR (Tesseract) ──────────────────────────────────────────────────
const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const IDLE_MS = 60_000;

type Worker = {
    recognize: (img: Buffer) => Promise<{ data: { text: string } }>;
    setParameters: (p: Record<string, string>) => Promise<unknown>;
    terminate: () => Promise<unknown>;
};

let workerP: Promise<Worker> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let cola: Promise<unknown> = Promise.resolve();

async function obtenerWorker(): Promise<Worker> {
    workerP ??= (async () => {
        const { createWorker } = await import('tesseract.js');
        return (await createWorker('spa', 1, { cachePath: path.join(os.tmpdir(), 'tess-cache') })) as unknown as Worker;
    })();
    return workerP;
}

async function soltarWorker(): Promise<void> {
    const p = workerP;
    workerP = null;
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    if (p) { try { await (await p).terminate(); } catch { /* ya caído */ } }
}

function armarReposo(): void {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { void soltarWorker(); }, IDLE_MS);
    idleTimer.unref?.();
}

/** Apaga el worker (para pruebas y para el cierre del proceso). */
export async function _apagarPlantillas(): Promise<void> { await soltarWorker(); }

async function reconocer(buf: Buffer, psm: '3' | '11'): Promise<string> {
    const w = await obtenerWorker();
    await w.setParameters({ tessedit_pageseg_mode: psm });
    const { data } = await w.recognize(buf);
    return data.text;
}

/**
 * Lee un comprobante por plantilla. null si: está apagado, es PDF, es demasiado grande, el banco no
 * tiene plantilla, el monto no se pudo leer, o hubo cualquier error. NUNCA lanza.
 *
 * Pasada 1: imagen tal cual. Pasada 2 (solo si falta el monto o para confirmar la referencia):
 * escala de grises, ampliada, modo de texto disperso (recupera el monto en letra grande de Bre-B).
 */
export async function leerComprobantePorPlantilla(
    base64: string,
    mime: string,
    opts: { env?: NodeJS.ProcessEnv } = {},
): Promise<LecturaPlantilla | null> {
    if (!plantillasActivo(opts.env)) return null;
    if (!mime.startsWith('image/')) return null;
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;

    const trabajo = async (): Promise<LecturaPlantilla | null> => {
        const sharp = (await import('sharp')).default;
        const normal = await sharp(bytes).rotate().png().toBuffer();
        const t1 = await reconocer(normal, '3');
        const primera = combinarPasadas([t1]);
        // Con el monto en la primera pasada se devuelve (la referencia sale null: no se confirmó).
        if (primera) return primera;
        const ampliada = await sharp(bytes).rotate().grayscale().normalise().resize({ width: 1800 }).png().toBuffer();
        const t2 = await reconocer(ampliada, '11');
        return combinarPasadas([t1, t2]) ?? combinarPasadas([t2]);
    };

    // Una lectura a la vez (un solo worker) y con tope de tiempo.
    const turno = cola.then(async () => {
        try {
            return await Promise.race([
                trabajo(),
                new Promise<null>((resolve) => setTimeout(() => resolve(null), TIMEOUT_MS).unref?.()),
            ]);
        } catch (err: any) {
            console.warn('[plantillas] falló la lectura:', err?.message ?? err);
            await soltarWorker();
            return null;
        } finally {
            armarReposo();
        }
    });
    cola = turno.catch(() => undefined);
    return turno;
}
