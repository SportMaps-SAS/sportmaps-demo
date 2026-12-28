import { describe, expect, it } from 'vitest';
import { textoHorariosSoloConvocatorias, type OfertaBot } from './bot-ofertas.service';

const oferta = (o: Partial<OfertaBot>): OfertaBot => ({
    id: 'o1', tipo: 'convocatoria', titulo: 'Convocatoria Sede Suba', descripcion: null, sede: null, publico: null, genero: null,
    prioridad: 0, cupos: null, requiereInscripcion: true, requierePago: true, valor: 145000, cta: null, mensajeSinCupos: null,
    vigenteHasta: null, anioDesde: null, anioHasta: null, requiereTrayectoria: false, sesiones: [], ...o,
});
const sesion = (fecha: string, horaInicio = '13:00', lugar: string | null = 'Parque Pinar de Suba') =>
    ({ id: fecha, fecha, horaInicio, horaFin: '15:00', lugar, genero: null, publico: null, notas: null });

describe('textoHorariosSoloConvocatorias (2026-12-04: «solo convocatorias»)', () => {
    it('sin convocatorias con sesiones por venir → null (manda el horario de siempre)', () => {
        expect(textoHorariosSoloConvocatorias({ hoy: '2026-12-04', ofertas: [] })).toBeNull();
        expect(textoHorariosSoloConvocatorias({ hoy: '2026-12-04', ofertas: [oferta({ sesiones: [] })] })).toBeNull();
        expect(textoHorariosSoloConvocatorias({ hoy: '2026-12-04', ofertas: [oferta({ tipo: 'clase_prueba' as any, sesiones: [sesion('2026-12-05')] })] })).toBeNull();
    });

    it('con convocatorias: solo sus fechas, jamás el horario semanal de los equipos', () => {
        const t = textoHorariosSoloConvocatorias(
            { hoy: '2026-12-04', ofertas: [oferta({ sesiones: [sesion('2026-12-05'), sesion('2026-12-06')] })] }, 'Monster´s Volley Club')!;
        expect(t).toContain('únicos horarios son los de las *convocatorias de Monster´s Volley Club*');
        expect(t).toContain('*Convocatoria Sede Suba*');
        expect(t).toContain('Parque Pinar de Suba');
        expect(t).not.toMatch(/entrenan:/);
        expect(t).toContain('la escuela lo avisa por aquí');
    });

    it('si hoy hay sesión, la destaca arriba', () => {
        const t = textoHorariosSoloConvocatorias(
            { hoy: '2026-12-04', ofertas: [oferta({ sesiones: [sesion('2026-12-04'), sesion('2026-12-11')] })] })!;
        expect(t).toContain('hay convocatoria:');
        expect(t.indexOf('hay convocatoria:')).toBeLessThan(t.indexOf('*Convocatoria Sede Suba*'));
    });

    it('sin sesión hoy, no dice «hoy hay convocatoria»', () => {
        const t = textoHorariosSoloConvocatorias({ hoy: '2026-12-04', ofertas: [oferta({ sesiones: [sesion('2026-12-11')] })] })!;
        expect(t).not.toContain('hay convocatoria:');
    });
});
