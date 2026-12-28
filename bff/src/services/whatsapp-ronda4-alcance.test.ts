/**
 * Ronda 4 · alcance (2026-11-30): la lista blanca por TEMA de dinero (y las demás reglas de esta rama en el camino de
 * prospectos y de venta de servicios) corre SOLO en escuelas con ofertas vigentes o embudo activo. En las demás
 * (Dynasty…) el camino queda exactamente como develop (HEAD): el modelo puede dar precios, con el verificador de montos.
 * La parte «Dynasty» de este archivo da el mismo resultado corrida contra HEAD (verificado con una copia de HEAD).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const fila = vi.hoisted(() => ({ settings: null as Record<string, unknown> | null }));
vi.mock('../config/supabase', () => ({
    supabase: {
        from: (tabla: string) => ({
            select: () => ({
                eq: () => ({
                    maybeSingle: async () => ({ data: tabla === 'school_settings' ? fila.settings : null, error: null }),
                }),
            }),
        }),
    },
}));
const llm = vi.hoisted(() => ({ chatWithTools: vi.fn() }));
vi.mock('./llm.service', () => llm);
vi.mock('./whatsapp-anuncio-destino', async (orig) => ({
    ...(await orig<typeof import('./whatsapp-anuncio-destino')>()),
    serviciosDeAnuncio: vi.fn(async () => []),
}));
vi.mock('./whatsapp-medios-de-pago.service', () => ({ mediosDePago: vi.fn(async () => ({ cuentas: [] })) }));
const of = vi.hoisted(() => ({ conOfertas: false, guiada: false }));
vi.mock('./bot-ofertas.service', async (orig) => {
    const real = await orig<typeof import('./bot-ofertas.service')>();
    const FILAS = {
        ofertas: [{ id: 'suba', tipo: 'convocatoria', titulo: 'Convocatorias Sede Suba', sede: 'Sede Suba', estado: 'activa', prioridad: 10,
            descripcion: 'Grupos de proyección.', cta: '¡Anímate!', anio_nacimiento_desde: 2009, anio_nacimiento_hasta: 2022, requiere_pago: true, valor: 145000 }],
        sesiones: [{ id: 's1', oferta_id: 'suba', fecha: '2026-12-11', hora_inicio: '13:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto' }],
        bloqueos: [], ajustesClasePrueba: null, mensajeSinOfertas: null,
    };
    const conPreguntas = () => ({ ...FILAS, preguntasOfertas: of.guiada ? '¡Queremos conocerte!\n\n- Año' : null });
    return {
        ...real,
        estadoDeOfertas: vi.fn(async (schoolId: string) => of.conOfertas
            ? real.armarEstado(schoolId, conPreguntas() as any, Date.parse('2026-12-03T15:00:00Z'))
            : real.armarEstado(schoolId, { ofertas: [], sesiones: [], bloqueos: [], ajustesClasePrueba: null, mensajeSinOfertas: null })),
    };
});

import { redactarRespuestaDeProspecto } from './whatsapp-prospecto-ia.service';
import { responderPreguntaDeServicio } from './whatsapp-servicio-ia';

const PRECIO = 'La mensualidad cuesta $165.000 al mes y se paga por Nequi.';
const base = {
    schoolId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', conversationId: 'c1', escuela: 'Dynasty',
    nuevo: '¿Cuánto vale la mensualidad?',
    recientes: [{ direction: 'inbound', text_body: '¿Cuánto vale la mensualidad?', created_at: new Date().toISOString() }] as any[],
    grupos: null, precios: '• Mensualidad: *$165.000*', enlace: null,
    textos: { nombre: 'clase de cortesía', nombreInicial: 'Clase de cortesía', gratis: true, precio: null } as any,
};

beforeEach(() => {
    llm.chatWithTools.mockReset();
    llm.chatWithTools.mockResolvedValue({ text: PRECIO, provider: 'claude' });
    fila.settings = { wa_ficha_prospectos: 'Dynasty: mensualidad $165.000.' };
    of.conOfertas = false;
    of.guiada = false;
});

describe('ronda 4 · alcance · Dynasty (sin ofertas ni embudo) = develop', () => {
    it('«¿cuánto vale la mensualidad?»: el precio del modelo sale como en develop (verificador de montos de HEAD)', async () => {
        expect(await redactarRespuestaDeProspecto(base)).toBe(PRECIO);
        expect(llm.chatWithTools).toHaveBeenCalledTimes(1);
    });
    it('el prompt no trae las reglas de esta rama (DINERO, español, nombre vacío, datos de la convocatoria)', async () => {
        await redactarRespuestaDeProspecto(base);
        const system: string = llm.chatWithTools.mock.calls[0][0].system;
        for (const linea of ['- DINERO:', 'Escribe SIEMPRE en español', 'Si no sabes el nombre de la persona', '<datos_de_la_convocatoria>']) {
            expect(system).not.toContain(linea);
        }
    });
    it('venta de servicios sin `estricto`: la respuesta con valor y cuenta sale como en develop', async () => {
        const item = { id: 'i1', name: 'Clínica', kind: 'clase_extra', price: 300000, active: true, event_id: null, starts_at: null, ends_at: null,
            allow_installments: false, precio_afiliado: null, precios_por_fecha: null, abono_minimo_pct: null, opciones: null, description: 'Clínica.' } as any;
        llm.chatWithTools.mockResolvedValueOnce({ text: 'El valor es $300.000 por Nequi.', provider: 'claude' });
        const p = { schoolId: 's', conversationId: 'c', item, pregunta: '¿cuánto vale?', recientes: [], afiliado: false,
            cuentas: [{ tipo: 'Nequi', numero: '3000000000', titular: 'X' }], hoy: '2026-11-08' };
        expect(await responderPreguntaDeServicio(p as any)).toEqual({ tipo: 'respuesta', texto: 'El valor es $300.000 por Nequi.' });
    });
});

describe('ronda 4 · alcance · escuela con ofertas o embudo: lista blanca por tema', () => {
    it('con ofertas vigentes: el precio del modelo NO sale (lo pone el código) y el prompt trae la regla DINERO', async () => {
        of.conOfertas = true;
        expect(await redactarRespuestaDeProspecto({ ...base, escuela: 'Monster' })).toBeNull();
        expect(llm.chatWithTools.mock.calls[0][0].system).toContain('- DINERO:');
    });
    it('con embudo activo (sin ofertas): igual', async () => {
        fila.settings = { wa_ficha_prospectos: 'Ficha.', wa_preguntas_prospecto: [{ clave: 'nombre', texto: '¿Nombre?', tipo: 'texto' }] };
        expect(await redactarRespuestaDeProspecto(base)).toBeNull();
    });
    it('venta de servicios con `estricto`: el valor no sale del modelo', async () => {
        const item = { id: 'i1', name: 'Clínica', kind: 'clase_extra', price: 300000, active: true, event_id: null, starts_at: null, ends_at: null,
            allow_installments: false, precio_afiliado: null, precios_por_fecha: null, abono_minimo_pct: null, opciones: null, description: 'Clínica.' } as any;
        llm.chatWithTools.mockResolvedValueOnce({ text: 'El valor es $300.000 por Nequi.', provider: 'claude' });
        const p = { schoolId: 's', conversationId: 'c', item, pregunta: '¿cuánto vale?', recientes: [], afiliado: false,
            cuentas: [{ tipo: 'Nequi', numero: '3000000000', titular: 'X' }], hoy: '2026-11-08', estricto: true };
        expect((await responderPreguntaDeServicio(p as any)).tipo).toBe('no_se');
    });
});

describe('auditoría 4 · 2 · con convocatoria guiada el modelo no inscribe', () => {
    const MARCA = '¡Listo! Ya le pasé la inscripción de Laura Gómez a la convocatoria.\n[INSCRIPCION] Laura Gómez | 12/03/2015 | todas las fechas';
    it('«Laura Gómez, ¿cuándo pago?» → sin reglas de inscripción en el prompt, la marca no registra nada y la afirmación no sale', async () => {
        of.conOfertas = true; of.guiada = true;
        llm.chatWithTools.mockResolvedValue({ text: MARCA, provider: 'claude' });
        const alInscribirse = vi.fn(async () => {});
        const r = await redactarRespuestaDeProspecto({ ...base, escuela: 'Monster', nuevo: 'Laura Gómez, ¿cuándo pago?', alInscribirse });
        expect(r).toBeNull();
        expect(alInscribirse).not.toHaveBeenCalled();
        const system: string = llm.chatWithTools.mock.calls[0][0].system;
        expect(system).not.toContain('[INSCRIPCION] nombre completo');
    });
    it('sin preguntas de la escuela (ofertas sin flujo guiado): la inscripción por la marca sigue como antes', async () => {
        of.conOfertas = true; of.guiada = false;
        llm.chatWithTools.mockResolvedValue({ text: 'Listo, la escuela te confirma el cupo por aquí.\n[INSCRIPCION] Laura Gómez | 12/03/2015 | todas las fechas', provider: 'claude' });
        const alInscribirse = vi.fn(async () => {});
        await redactarRespuestaDeProspecto({ ...base, escuela: 'Monster', nuevo: 'Laura Gómez, 12/03/2015', alInscribirse });
        expect(alInscribirse).toHaveBeenCalledTimes(1);
        expect(llm.chatWithTools.mock.calls[0][0].system).toContain('[INSCRIPCION] nombre completo');
    });
});
