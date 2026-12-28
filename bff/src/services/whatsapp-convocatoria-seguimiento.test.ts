/**
 * Seguimiento a quien recibió la convocatoria y no contestó (2026-12-01): recordatorio a ~2 h y a ~20 h, dentro de la
 * ventana de 24 h, en el horario de la Ley 2300, una vez por etapa. Ver whatsapp-convocatoria-seguimiento.service.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../config/supabase', () => ({ supabase: {} }));

import {
    etapaQueToca, runSeguimientoConvocatorias, type SalienteLigero, type ConversacionCandidata, type DepsSeguimientoConvocatoria,
} from './whatsapp-convocatoria-seguimiento.service';
import {
    PASO_PUERTA_OFERTA, PASO_SEGUIMIENTO_CONVOCATORIA_2H, PASO_SEGUIMIENTO_CONVOCATORIA_20H, FLUJO_PUERTA,
} from './whatsapp-puerta-desconocido';

// Miércoles 2 de diciembre de 2026, 10:00 hora de Colombia: dentro del horario.
const AHORA = new Date('2026-12-02T15:00:00Z');
const hace = (h: number) => new Date(AHORA.getTime() - h * 3600_000).toISOString();

/** La pregunta «¿Qué quieres hacer?» de la convocatoria, enviada `h` horas atrás. */
const accion = (h: number, extra: Partial<SalienteLigero> = {}): SalienteLigero => ({
    created_at: hace(h), ai_generated: true, type: 'interactive', step: PASO_PUERTA_OFERTA,
    flujo: FLUJO_PUERTA, paso_puerta: 'oferta', ultimo_paso: 'accion', ...extra,
});
const bot = (h: number, step: string): SalienteLigero => ({
    created_at: hace(h), ai_generated: true, type: 'text', step, flujo: null, paso_puerta: null, ultimo_paso: null,
});
const club = (h: number): SalienteLigero => ({
    created_at: hace(h), ai_generated: false, type: 'text', step: null, flujo: null, paso_puerta: null, ultimo_paso: null,
});
/** Su último mensaje fue hace `h` horas (la respuesta a la pregunta anterior; la acción salió segundos después). */
const conv = (h: number): Pick<ConversacionCandidata, 'lastInboundAt'> => ({ lastInboundAt: hace(h) });

describe('etapaQueToca (pura)', () => {
    it('a las ~2 h de recibir la convocatoria sin contestar: etapa 2 h', () => {
        expect(etapaQueToca(conv(2.5), [accion(2.499)], AHORA)).toEqual({ etapa: '2h', motivo: 'ok' });
    });
    it('a las ~20 h: etapa 20 h (la ventana de 24 h sigue abierta)', () => {
        expect(etapaQueToca(conv(20), [accion(19.999)], AHORA)).toEqual({ etapa: '20h', motivo: 'ok' });
    });
    it('antes de 2 h o entre 6 y 19 h: nada', () => {
        expect(etapaQueToca(conv(1), [accion(0.999)], AHORA).etapa).toBeNull();
        expect(etapaQueToca(conv(10), [accion(9.999)], AHORA).etapa).toBeNull();
        expect(etapaQueToca(conv(23.5), [accion(23.499)], AHORA).etapa).toBeNull();
    });
    it('una vez por etapa: con el de 2 h ya enviado no se repite; con el de 20 h ya enviado, ninguno', () => {
        expect(etapaQueToca(conv(3), [accion(2.999), bot(1, PASO_SEGUIMIENTO_CONVOCATORIA_2H)], AHORA)).toMatchObject({ etapa: null, motivo: 'ya_enviado' });
        // Con el de 2 h enviado, llegadas las 20 h sí va el segundo.
        expect(etapaQueToca(conv(20), [accion(19.999), bot(17, PASO_SEGUIMIENTO_CONVOCATORIA_2H)], AHORA).etapa).toBe('20h');
        expect(etapaQueToca(conv(20), [accion(19.999), bot(17, PASO_SEGUIMIENTO_CONVOCATORIA_2H), bot(0.1, PASO_SEGUIMIENTO_CONVOCATORIA_20H)], AHORA))
            .toMatchObject({ etapa: null, motivo: 'ya_enviado' });
    });
    it('si la persona contestó después de la pregunta: nada', () => {
        // Su último mensaje (hace 1 h) es POSTERIOR a la pregunta (hace 3 h).
        expect(etapaQueToca(conv(1), [accion(3)], AHORA).etapa).toBeNull();
        expect(etapaQueToca(conv(2.5), [accion(5)], AHORA)).toMatchObject({ etapa: null, motivo: 'ya_respondio' });
    });
    it('si el club escribió en la conversación: nada (una persona atiende)', () => {
        expect(etapaQueToca(conv(3), [accion(2.999), club(1)], AHORA)).toMatchObject({ etapa: null, motivo: 'escuela_atendiendo' });
    });
    it('si lo último del bot NO es la pregunta de la acción (la inscripción, «la escuela te escribe», una respuesta): nada', () => {
        expect(etapaQueToca(conv(3), [accion(2.999), bot(2.5, 'puerta_info_listo')], AHORA)).toMatchObject({ etapa: null, motivo: 'no_espera_la_accion' });
        // Se quedó a mitad de las preguntas (no recibió la convocatoria): este seguimiento no es para él.
        expect(etapaQueToca(conv(3), [accion(2.999, { ultimo_paso: 'anio' })], AHORA)).toMatchObject({ etapa: null, motivo: 'no_espera_la_accion' });
        expect(etapaQueToca(conv(3), [], AHORA)).toMatchObject({ etapa: null, motivo: 'no_espera_la_accion' });
    });
    it('Ley 2300: nunca fuera de lun–vie 7–19 ni sáb 8–15, nunca domingos ni festivos', () => {
        const caso = (iso: string) => {
            const t = new Date(iso);
            const h = (x: number) => new Date(t.getTime() - x * 3600_000).toISOString();
            return etapaQueToca({ lastInboundAt: h(3) }, [{ ...accion(0), created_at: h(2.999) }], t);
        };
        expect(caso('2026-12-02T15:00:00Z').etapa).toBe('2h');           // miércoles 10:00
        expect(caso('2026-12-03T00:30:00Z').motivo).toBe('fuera_de_horario'); // miércoles 19:30 (7:30 p. m.)
        expect(caso('2026-12-02T11:00:00Z').motivo).toBe('fuera_de_horario'); // miércoles 6:00 a. m.
        expect(caso('2026-12-05T17:00:00Z').etapa).toBe('2h');           // sábado 12:00
        expect(caso('2026-12-05T21:00:00Z').motivo).toBe('fuera_de_horario'); // sábado 16:00
        expect(caso('2026-12-06T17:00:00Z').motivo).toBe('fuera_de_horario'); // domingo
        expect(caso('2026-12-08T15:00:00Z').motivo).toBe('fuera_de_horario'); // martes 8 de diciembre: festivo
    });
});

function deps(convs: ConversacionCandidata[], salientes: Record<string, SalienteLigero[]>, p: Partial<DepsSeguimientoConvocatoria> = {}) {
    const llamadas = { enviados: [] as { id: string; etapa: string }[], lecturasDeMensajes: 0, ventanas: [] as [string, string][] };
    const d: Partial<DepsSeguimientoConvocatoria> = {
        conversaciones: async (desde, hasta) => { llamadas.ventanas.push([desde, hasta]); return convs; },
        salientes: async (ids) => {
            llamadas.lecturasDeMensajes++;
            return new Map(ids.map((id) => [id, salientes[id] ?? []]));
        },
        conComprobante: async () => new Set<string>(),
        puedeHablar: async () => true,
        esProspecto: async () => true,
        reservar: async () => true,
        integracion: async () => ({ id: 'i1', school_id: 's1' } as any),
        enviar: async (_i, id, _w, etapa) => { llamadas.enviados.push({ id, etapa }); return true; },
        ...p,
    };
    return { d, llamadas };
}
const candidata = (id: string, h: number): ConversacionCandidata => ({ id, integrationId: 'i1', contactWaId: `57300${id}`, lastInboundAt: hace(h) });

describe('runSeguimientoConvocatorias', () => {
    it('envía el de 2 h a quien recibió la convocatoria y no contestó; y el de 20 h a quien lleva 20 h', async () => {
        const { d, llamadas } = deps([candidata('1', 2.5), candidata('2', 20)], {
            '1': [accion(2.499)], '2': [accion(19.999)],
        });
        const r = await runSeguimientoConvocatorias({ ahora: AHORA, deps: d });
        expect(r).toMatchObject({ candidatas: 2, enviados: 2, omitidos: 0 });
        expect(llamadas.enviados).toEqual([{ id: '1', etapa: '2h' }, { id: '2', etapa: '20h' }]);
    });

    it('Disk IO: UNA lectura de mensajes para todas las conversaciones (sin N+1) y la ventana es 2–23 h', async () => {
        const { d, llamadas } = deps([candidata('1', 3), candidata('2', 4), candidata('3', 5)], {});
        await runSeguimientoConvocatorias({ ahora: AHORA, deps: d });
        expect(llamadas.lecturasDeMensajes).toBe(1);
        expect(llamadas.ventanas[0]).toEqual([hace(23), hace(2)]);
    });

    it('fuera del horario de la Ley 2300 no lee nada ni envía', async () => {
        const domingo = new Date('2026-12-06T17:00:00Z');
        const lectura = vi.fn(async () => []);
        const { d, llamadas } = deps([candidata('1', 3)], {}, { conversaciones: lectura });
        const r = await runSeguimientoConvocatorias({ ahora: domingo, deps: d });
        expect(r.enviados).toBe(0);
        expect(lectura).not.toHaveBeenCalled();
        expect(llamadas.enviados).toEqual([]);
    });

    it('bot apagado, conversación tomada o número dado de baja («No recibir más»): no se envía', async () => {
        const { d, llamadas } = deps([candidata('1', 3)], { '1': [accion(2.999)] }, { puedeHablar: async () => false });
        const r = await runSeguimientoConvocatorias({ ahora: AHORA, deps: d });
        expect(r).toMatchObject({ enviados: 0, omitidos: 1 });
        expect(llamadas.enviados).toEqual([]);
    });

    it('la convocatoria ya no aplica (estado o ofertas vencidas): `enviar` devuelve false y no cuenta como enviado', async () => {
        const { d } = deps([candidata('1', 3)], { '1': [accion(2.999)] }, { enviar: async () => false });
        const r = await runSeguimientoConvocatorias({ ahora: AHORA, deps: d });
        expect(r).toMatchObject({ enviados: 0, omitidos: 1 });
    });

    it('un fallo en una conversación no frena a las demás', async () => {
        let n = 0;
        const { d } = deps([candidata('1', 3), candidata('2', 3)], { '1': [accion(2.999)], '2': [accion(2.999)] }, {
            enviar: async () => { if (n++ === 0) throw new Error('Meta caída'); return true; },
        });
        const r = await runSeguimientoConvocatorias({ ahora: AHORA, deps: d });
        expect(r).toMatchObject({ fallidos: 1, enviados: 1 });
    });

    it('M1 · reserva antes de enviar: una segunda corrida (u otra instancia) no repite el recordatorio', async () => {
        const tomadas = new Set<string>();
        const reservar = async (id: string, etapa: string) => { const k = `${id}|${etapa}`; if (tomadas.has(k)) return false; tomadas.add(k); return true; };
        const { d, llamadas } = deps([candidata('1', 3)], { '1': [accion(2.999)] }, { reservar });
        await runSeguimientoConvocatorias({ ahora: AHORA, deps: d });
        const r2 = await runSeguimientoConvocatorias({ ahora: AHORA, deps: d });
        expect(llamadas.enviados).toEqual([{ id: '1', etapa: '2h' }]);
        expect(r2).toMatchObject({ enviados: 0, omitidos: 1 });
    });

    it('B2 · staff, proveedor o contacto personal (no es un prospecto desconocido): no se envía ni se reserva', async () => {
        const reservar = vi.fn(async () => true);
        const { d, llamadas } = deps([candidata('1', 3)], { '1': [accion(2.999)] }, { esProspecto: async () => false, reservar });
        const r = await runSeguimientoConvocatorias({ ahora: AHORA, deps: d });
        expect(r).toMatchObject({ enviados: 0, omitidos: 1 });
        expect(reservar).not.toHaveBeenCalled();
        expect(llamadas.enviados).toEqual([]);
    });

    it('B3 · si ya salió el seguimiento de 20 h de leads, este no se suma', () => {
        const lead: SalienteLigero = { created_at: hace(0.5), ai_generated: true, type: 'text', step: 'prospecto_seguimiento_20h', flujo: null, paso_puerta: null, ultimo_paso: null };
        expect(etapaQueToca(conv(20), [accion(19.999), lead], AHORA)).toMatchObject({ etapa: null, motivo: 'ya_hubo_seguimiento_de_lead' });
    });

    it('…0810: una conversación que alguna vez mandó un comprobante (imagen/documento) NO recibe el recordatorio; las demás sí', async () => {
        const consultadas: string[][] = [];
        const { d, llamadas } = deps([candidata('810', 2.5), candidata('2', 2.5)], { '810': [accion(2.499)], '2': [accion(2.499)] }, {
            conComprobante: async (ids) => { consultadas.push(ids); return new Set(['810']); },
        });
        const r = await runSeguimientoConvocatorias({ ahora: AHORA, deps: d });
        expect(llamadas.enviados).toEqual([{ id: '2', etapa: '2h' }]);
        expect(r).toMatchObject({ enviados: 1, omitidos: 1 });
        expect(consultadas).toEqual([['810', '2']]);   // UNA consulta por lote
    });

    it('si la lectura de comprobantes falla (devuelve todas), no se escribe a nadie', async () => {
        const { d, llamadas } = deps([candidata('1', 2.5)], { '1': [accion(2.499)] }, { conComprobante: async (ids) => new Set(ids) });
        await runSeguimientoConvocatorias({ ahora: AHORA, deps: d });
        expect(llamadas.enviados).toEqual([]);
    });

    it('tope por corrida', async () => {
        const convs = Array.from({ length: 40 }, (_, i) => candidata(String(i), 3));
        const sal = Object.fromEntries(convs.map((c) => [c.id, [accion(2.999)]]));
        const { d, llamadas } = deps(convs, sal);
        await runSeguimientoConvocatorias({ ahora: AHORA, deps: d });
        expect(llamadas.enviados.length).toBe(25);
    });
});
