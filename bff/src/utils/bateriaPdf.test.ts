/**
 * Dibujo de los PDFs de la batería (spec bateria-de-pruebas §8.1, §8.2).
 * Fixture de ejemplo en el test (nunca datos reales). Sin red ni base.
 */
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import type { InformeBateria, ResumenJornada } from '../services/bateria-informe.service';
import {
    colorTextoSobre, crearDocBateria, diasJuntos, dibujarInformeIndividual, dibujarResumenJornada, fechaLarga, nombreCorto, numero, pct,
    type MarcaBateriaPdf,
} from './bateriaPdf';

function informe(over: Partial<InformeBateria> = {}): InformeBateria {
    return {
        resultado_id: 'r-1',
        estado: 'cerrado',
        borrador: false,
        bateria: { nombre: 'Evaluación técnica y física' },
        jornada: { nombre: 'T1 2027 · Sede Norte', tipo: 'trimestre', temporada: 2027, fecha_prueba: '2026-12-03' },
        deportista: { nombre: 'Mariana Peña Ejemplo', categoria: 'U15', posicion: 'Auxiliar', edad: 14 },
        tecnico: { pct: 0.68, calificacion: 'medio' },
        fisico: { pct: 0.73, calificacion: 'medio' },
        tecnicas: [
            { clave: 'saque', nombre: 'Saque con dirección', unidad: '%', valor: 0.7, nivel: 'medio', anterior: 0.6, tendencia: 'sube' },
            { clave: 'recepcion', nombre: 'Recepción', unidad: '%', valor: 0.6, nivel: 'medio', anterior: 0.6, tendencia: 'igual' },
            { clave: 'levantada', nombre: 'Levantada', unidad: '%', valor: 0.575, nivel: 'medio', anterior: null, tendencia: null },
            { clave: 'ataque', nombre: 'Ataque', unidad: '%', valor: 0.8, nivel: 'alto', anterior: 0.85, tendencia: 'baja' },
            { clave: 'defensa', nombre: 'Defensa', unidad: '%', valor: 0.3, nivel: 'bajo', anterior: null, tendencia: null },
        ],
        fisicas: [
            { clave: 'abdominales', nombre: 'Abdominales (1 min)', unidad: 'rep', valor: 40, nivel: 'alto', anterior: 35, tendencia: 'sube', orientativo: false },
            { clave: 'flexiones', nombre: 'Flexiones de brazos (1 min)', unidad: 'rep', valor: 22, nivel: 'medio', anterior: null, tendencia: null, orientativo: true },
            { clave: 'lumbares', nombre: 'Lumbares (1 min)', unidad: 'rep', valor: 18, nivel: 'sin_baremo', anterior: 18, tendencia: 'igual', orientativo: false },
            { clave: 'sentadillas', nombre: 'Sentadillas (1 min)', unidad: 'rep', valor: 30, nivel: 'bajo', anterior: null, tendencia: null, orientativo: false },
            { clave: 'flexibilidad', nombre: 'Flexibilidad', unidad: 'cm', valor: -5, nivel: 'falta_datos', anterior: -8, tendencia: 'sube', orientativo: false },
        ],
        medidas: [
            { clave: 'estatura', nombre: 'Estatura', unidad: 'cm', calculo: 'medida', valor: 162, derivado: null, nivel: null, anterior: 160, tendencia: 'sube' },
            { clave: 'alcance', nombre: 'Alcance', unidad: 'cm', calculo: 'medida', valor: 210, derivado: 48, nivel: null, anterior: 207, tendencia: 'sube' },
            { clave: 'salto_estatico', nombre: 'Salto estático', unidad: 'cm', calculo: 'diferencia', valor: 30, derivado: 240, nivel: null, anterior: 31, tendencia: 'baja' },
            { clave: 'salto_carrera', nombre: 'Salto con carrera', unidad: 'cm', calculo: 'diferencia', valor: 44, derivado: 254, nivel: null, anterior: null, tendencia: null },
            { clave: 'salto_bloqueo', nombre: 'Salto de bloqueo', unidad: 'cm', calculo: 'diferencia', valor: null, derivado: null, nivel: null, anterior: null, tendencia: null },
        ],
        fortalezas: ['Ataque', 'Abdominales (1 min)'],
        a_mejorar: ['Defensa', 'Sentadillas (1 min)'],
        observacion_general: 'Buena actitud en cancha. Trabajar la defensa en zona 5 y la técnica de la sentadilla. ¡Vamos con toda, niña!',
        cierre: { por: 'Metodólogo Ejemplo', en: '2026-12-04T02:30:00Z' },
        anterior: { jornada: 'T3 2026', fecha_prueba: '2026-09-10' },
        ...over,
    };
}

const MONSTER_LIKE: MarcaBateriaPdf = { clubName: 'Club Ejemplo Voleibol', primaryColor: '#111111', secondaryColor: '#F0E000', logo: null };

function renderizar(dibujar: (doc: PDFKit.PDFDocument) => void, horizontal = false): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const doc = crearDocBateria(horizontal);
        const partes: Buffer[] = [];
        doc.on('data', (c: Buffer) => partes.push(c));
        doc.on('end', () => resolve(Buffer.concat(partes)));
        doc.on('error', reject);
        dibujar(doc);
        doc.end();
    });
}

const esPdf = (b: Buffer) => b.length > 0 && b.subarray(0, 5).toString('latin1') === '%PDF-' && b.toString('latin1').trimEnd().endsWith('%%EOF');
const paginas = (b: Buffer) => (b.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;

async function escudo(): Promise<Buffer> {
    return sharp({ create: { width: 120, height: 120, channels: 4, background: { r: 240, g: 224, b: 0, alpha: 1 } } }).png().toBuffer();
}

describe('utilidades', () => {
    it('pct, numero y fecha en español', () => {
        expect(pct(0.7)).toBe('70 %');
        expect(pct(0.575)).toBe('57,5 %');
        expect(pct(null)).toBe('—');
        expect(numero(-5)).toBe('-5');
        expect(numero(44.25)).toBe('44,3');
        expect(fechaLarga('2026-12-03')).toBe('3 de diciembre de 2026');
        // 02:30 UTC del 4 es todavía el 3 en Colombia.
        expect(fechaLarga('2026-12-04T02:30:00Z')).toBe('3 de diciembre de 2026');
    });

    it('varios días en una frase', () => {
        expect(diasJuntos([])).toBe('');
        expect(diasJuntos(['2026-12-16'])).toBe('16 de diciembre de 2026');
        expect(diasJuntos(['2026-12-17', '2026-12-16', '2026-12-16'])).toBe('16 y 17 de diciembre de 2026');
        expect(diasJuntos(['2026-12-16', '2026-12-17', '2026-12-18'])).toBe('16, 17 y 18 de diciembre de 2026');
        expect(diasJuntos(['2026-11-30', '2026-12-01'])).toBe('30 de noviembre y 1 de diciembre de 2026');
        expect(diasJuntos(['2026-12-30', '2027-01-02'])).toBe('30 de diciembre de 2026 y 2 de enero de 2027');
        expect(diasJuntos(['no-es-fecha'])).toBe('');
    });

    it('contraste del texto sobre la banda', () => {
        expect(colorTextoSobre('#111111')).toBe('#ffffff');
        expect(colorTextoSobre('#F0E000')).toBe('#111111');
        expect(colorTextoSobre('#ffffff')).toBe('#111111');
        expect(colorTextoSobre('#248223')).toBe('#ffffff');
        expect(colorTextoSobre('no-es-color')).toBe('#ffffff');
    });

    it('nombres cortos para la tabla', () => {
        expect(nombreCorto('Saque con dirección')).toBe('Saque');
        expect(nombreCorto('Salto con carrera')).toBe('Carrera');
        expect(nombreCorto('Salto de bloqueo')).toBe('Bloqueo');
        expect(nombreCorto('Abdominales (1 min)')).toBe('Abdominales');
    });
});

describe('informe individual', () => {
    it('cerrado, colores oscuros y con escudo → PDF válido de UNA página', async () => {
        const pdf = await renderizar((doc) => dibujarInformeIndividual(doc, informe(), { ...MONSTER_LIKE, logo: null as any }));
        expect(esPdf(pdf)).toBe(true);
        expect(paginas(pdf)).toBe(1);
        const conEscudo = await escudo();
        const pdf2 = await renderizar((doc) => dibujarInformeIndividual(doc, informe(), { ...MONSTER_LIKE, logo: conEscudo }));
        expect(esPdf(pdf2)).toBe(true);
        expect(paginas(pdf2)).toBe(1);
        expect(pdf2.length).toBeGreaterThan(pdf.length); // lleva la imagen
    });

    it('sin escudo y con colores claros (banda blanca / amarilla)', async () => {
        for (const primaryColor of ['#ffffff', '#F0E000', '#fefefe']) {
            const pdf = await renderizar((doc) => dibujarInformeIndividual(doc, informe(), { clubName: 'Club Claro', primaryColor, secondaryColor: '#ffffff', logo: null }));
            expect(esPdf(pdf)).toBe(true);
            expect(paginas(pdf)).toBe(1);
        }
    });

    it('escudo corrupto no tumba el PDF', async () => {
        const pdf = await renderizar((doc) => dibujarInformeIndividual(doc, informe(), { ...MONSTER_LIKE, logo: Buffer.from('no es una imagen') }));
        expect(esPdf(pdf)).toBe(true);
    });

    it('borrador (marca de agua), sin jornada anterior, observación de 1000 caracteres → sigue en una página', async () => {
        const pdf = await renderizar((doc) => dibujarInformeIndividual(doc, informe({
            estado: 'borrador', borrador: true, cierre: null, anterior: null,
            observacion_general: 'Observación larga con tildes y eñes: ñandú, acción, pingüino. '.repeat(17).slice(0, 1000),
            deportista: { nombre: 'Nombre Muy Largo De Deportista Que No Cabe En Una Sola Línea Del Informe', categoria: null, posicion: null, edad: null },
            tecnico: { pct: null, calificacion: null },
        }), MONSTER_LIKE));
        expect(esPdf(pdf)).toBe(true);
        expect(paginas(pdf)).toBe(1);
    });

    it('con asistencia marcada (asistió / no asistió) y la página llena → sigue en una página', async () => {
        for (const asistio of [true, false]) {
            const pdf = await renderizar((doc) => dibujarInformeIndividual(doc, informe({
                asistencia: { asistio },
                dias_de_prueba: ['2026-12-16', '2026-12-17', '2026-12-18'],
                asistencia_dias: asistio ? Array.from({ length: 12 }, (_, i) => ({ fecha: `2026-12-${String(i + 1).padStart(2, '0')}`, asistio: i % 3 !== 0 })) : undefined,
                observacion_general: 'Observación larga con tildes y eñes: ñandú, acción, pingüino. '.repeat(17).slice(0, 1000),
            }), MONSTER_LIKE));
            expect(esPdf(pdf)).toBe(true);
            expect(paginas(pdf)).toBe(1);
        }
    });

    it('vacío (sin mediciones) también dibuja', async () => {
        const pdf = await renderizar((doc) => dibujarInformeIndividual(doc, informe({
            tecnicas: [], fisicas: [], medidas: [], fortalezas: [], a_mejorar: [], observacion_general: null,
        }), MONSTER_LIKE));
        expect(esPdf(pdf)).toBe(true);
        expect(paginas(pdf)).toBe(1);
    });
});

describe('resumen de la jornada', () => {
    function resumen(n: number): ResumenJornada {
        return {
            bateria: { nombre: 'Evaluación técnica y física' },
            jornada: { nombre: 'Convocatoria diciembre 2026 · Sede Norte', tipo: 'convocatoria', temporada: 2027, fecha_inicio: '2026-12-03', fecha_fin: '2026-12-05' },
            columnas: {
                tecnicas: ['Saque con dirección', 'Recepción', 'Armado', 'Levantada', 'Ataque', 'Defensa'].map((nombre, i) => ({ clave: `t${i}`, nombre })),
                saltos: ['Salto estático', 'Salto con carrera', 'Salto de bloqueo'].map((nombre, i) => ({ clave: `s${i}`, nombre })),
            },
            filas: Array.from({ length: n }, (_, i) => ({
                resultado_id: `r-${i}`, nombre: `Deportista Ejemplo ${i + 1}`, posicion: i % 2 ? 'Central' : null, categoria: 'U17', edad: 16,
                estado: i % 3 ? 'cerrado' : 'borrador',
                tecnicas: Object.fromEntries(Array.from({ length: 6 }, (_, k) => [`t${k}`, k === 2 ? { pct: null, nivel: null } : { pct: (i * 7 + k * 13) % 100 / 100, nivel: (['alto', 'medio', 'bajo'] as const)[(i + k) % 3] }])),
                tecnico: { pct: 0.64, calificacion: 'medio' as const },
                fisico: { pct: 0.8, calificacion: 'alto' as const },
                saltos: { s0: 30, s1: 44.5, s2: null },
            })),
            pagina: 1, paginas: 1, total: n, desde: n ? 1 : 0, hasta: n,
        };
    }

    it('60 deportistas → PDF válido horizontal (varias hojas dentro del mismo PDF)', async () => {
        const pdf = await renderizar((doc) => dibujarResumenJornada(doc, resumen(60), MONSTER_LIKE), true);
        expect(esPdf(pdf)).toBe(true);
        expect(paginas(pdf)).toBeGreaterThanOrEqual(2);
        expect(pdf.toString('latin1')).toMatch(/\/MediaBox \[0 0 792 612\]/);
    });

    it('vacío y con colores claros sin escudo', async () => {
        const pdf = await renderizar((doc) => dibujarResumenJornada(doc, resumen(0), { clubName: 'Club Claro', primaryColor: '#ffffff', secondaryColor: '#F0E000', logo: null }), true);
        expect(esPdf(pdf)).toBe(true);
        expect(paginas(pdf)).toBe(1);
    });
});
