/** Fixture de ejemplo para las pruebas de la ficha en PDF. Datos ficticios; nunca reales. */
import type { FichaJugador } from '../services/ficha-jugador.service';

const banda = (v: number) => (v >= 75 ? 'Destacado' : v >= 50 ? 'Logrado' : v >= 25 ? 'En proceso' : 'Inicial') as FichaJugador['atributos'][number]['banda'];
const NOMBRES = ['Control', 'Pase', 'Visión', 'Remate', 'Defensa', 'Actitud'];

export function fichaEjemplo(over: Partial<FichaJugador> = {}): FichaJugador {
    const act = [70, 66, 72, 60, 64, 75];
    const ant = [62, 60, 66, 55, 60, 77];
    const atributos = NOMBRES.map((nombre, i) => ({ attr_key: `a${i}`, nombre, peso: 1, puntaje: act[i], banda: banda(act[i]) }));
    return {
        nivel: 'familia',
        modo: 'firmada',
        deportista: {
            nombre: 'Mateo Ejemplo Prueba', edad: 13, foto_url: null, numero: 8, categoria: 'Sub-14', deporte: 'futbol',
            posicion: { key: 'medio', sigla: 'MC', nombre: 'Mediocampista', zona_texto: null },
            lado_habil: 'derecho', medidas: { estatura_cm: 158, peso_kg: 47, envergadura_cm: null },
        },
        periodo: { id: 'b0000000-0000-4000-8000-0000000000a2', nombre: 'T3 2026', tipo: 'trimestre', inicio: '2026-07-01', fin: '2026-09-30', estado: 'cerrado', califica: true },
        periodos: [],
        atributos,
        media: { valor: 68, banda: 'Logrado' },
        media_oculta: false,
        serie: [
            { periodo_id: 'p0', nombre: 'T1 2026', tipo: 'trimestre', inicio: '2026-01-01', fin: '2026-03-31', media: 58, borrador: false },
            { periodo_id: 'p1', nombre: 'T2 2026', tipo: 'trimestre', inicio: '2026-04-01', fin: '2026-06-30', media: 63, borrador: false },
            { periodo_id: 'p2', nombre: 'T3 2026', tipo: 'trimestre', inicio: '2026-07-01', fin: '2026-09-30', media: 68, borrador: false },
        ],
        avance: {
            anterior: { periodo_id: 'p1', nombre: 'T2 2026' }, inicio: { periodo_id: 'p0', nombre: 'T1 2026' },
            media_vs_anterior: 5, media_vs_inicio: 10,
            cambios: atributos.map((a, i) => ({ attr_key: a.attr_key, nombre: a.nombre, actual: act[i], vs_anterior: act[i] - ant[i], vs_inicio: act[i] - ant[i] + 4 })),
            mas_mejoro: ['Control', 'Visión'], a_trabajar: ['Remate', 'Defensa'],
        },
        asistencia: { presentes: 20, tarde: 2, excusadas: 1, ausentes: 1, fuera_del_calculo: 0, total: 24, pct: 0.917 },
        estadisticas: [],
        temporada: 2026,
        pruebas: [],
        historial_manual: [],
        textos: { fortalezas: 'Buen manejo del balón.', a_mejorar: 'Definir con la pierna izquierda.', objetivos: 'Subir el remate.' },
        observaciones_club: null,
        firmas: [{ nombre: 'Entrenador Ejemplo', cargo: 'Entrenador', firmado_en: '2026-10-01T10:00:00Z' }],
        firmada_en: '2026-10-01T10:00:00Z',
        ...over,
    } as FichaJugador;
}

export const marcaEjemplo = { clubName: 'Club Ejemplo', primaryColor: '#1c5c34', secondaryColor: '#ff8833', logo: null };

/** Cuenta las páginas de un PDF de pdfkit (el diccionario /Type /Page va sin comprimir). */
export function paginasDe(pdf: Buffer): number {
    return (pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;
}
