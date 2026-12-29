/**
 * «Informe» por WhatsApp: el aspirante lo pide y el bot responde con su PDF.
 * Cero red y cero base: todo entra por `io`. Datos de ejemplo, nunca reales.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
    DETALLE_PEDIDO, MAX_INFORMES_POR_PEDIDO, MAX_PEDIDOS_24H, TEXTO_INFORME_FALLO, TEXTO_INFORME_PENDIENTE,
    TEXTO_INFORME_TOPE, atenderPedidoDeInforme, elegirResultados, esPedidoDeInforme, variantesDeTelefono,
    type IoPedidoDeInforme,
} from './bateria-informe-por-pedido.service';

type Fila = Record<string, any>;

const ESCUELA = 'e0000000-0000-4000-8000-000000000001';
const OTRA = 'e0000000-0000-4000-8000-000000000002';
const JOR = 'a1000000-0000-4000-8000-000000000001';
const WA = '573001112233';

let tablas: Record<string, Fila[]>;
let rpcs: { fn: string; args: any }[];
let textos: { texto: string; step: string }[];
let avisos: string[];
let payloads: any[];
let subidas: number;

function fakeDb() {
    return {
        from(tabla: string) {
            let filas = [...(tablas[tabla] ?? [])];
            const b: any = {
                select() { return b; },
                eq(c: string, v: any) { filas = filas.filter((f) => f[c] === v); return b; },
                in(c: string, vs: any[]) { filas = filas.filter((f) => vs.includes(f[c])); return b; },
                gte(c: string, v: any) { filas = filas.filter((f) => f[c] >= v); return b; },
                limit(n: number) { filas = filas.slice(0, n); return b; },
                insert(fila: Fila) {
                    (tablas[tabla] ??= []).push({ created_at: new Date().toISOString(), ...fila });
                    return Promise.resolve({ error: null });
                },
                then(ok: any, ko: any) { return Promise.resolve({ data: filas, error: null }).then(ok, ko); },
            };
            return b;
        },
        rpc(fn: string, args: any) { rpcs.push({ fn, args }); return Promise.resolve({ data: null, error: null }); },
    };
}

function io(cambios: Partial<IoPedidoDeInforme> = {}): IoPedidoDeInforme {
    return {
        db: fakeDb(),
        deliver: async (texto, step) => { textos.push({ texto, step }); },
        avisarEscuela: async (d) => { avisos.push(d); },
        enSimulacion: false,
        enviaSolo: async () => true,
        armarInforme: async (id) => ({
            deportista: { nombre: `Deportista ${id}` }, jornada: { nombre: 'Convocatoria Suba', fecha_prueba: '2026-12-05' },
        } as any),
        marca: async () => ({ clubName: 'Club de Prueba' } as any),
        nombreArchivo: (inf) => `pruebas-${inf.deportista.nombre}.pdf`,
        pdf: async () => Buffer.from('%PDF-1.4 prueba'),
        subir: async () => { subidas += 1; return { ok: true, mediaId: `media-${subidas}` }; },
        enviar: async (p) => { payloads.push(p); return { ok: true, waMessageId: `wamid.${payloads.length}` }; },
        ...cambios,
    };
}

const PEDIDO = { integrationId: 'i-1', schoolId: ESCUELA, conversationId: 'conv-1', contactWaId: WA };

function aspirante(id: string, extra: Fila = {}): Fila {
    return { id, school_id: ESCUELA, jornada_id: JOR, nombre: `Aspirante ${id}`, telefono: '3001112233', lead_id: null, convertido_a: null, ...extra };
}
function resultado(id: string, sid: string, estado = 'cerrado', extra: Fila = {}): Fila {
    return { id, school_id: ESCUELA, jornada_id: JOR, subject_type: 'aspirante', subject_id: sid, estado, created_at: '2026-12-06T15:00:00Z', ...extra };
}

beforeEach(() => {
    tablas = { bateria_aspirantes: [], bateria_resultados: [], bateria_envios: [], school_signup_leads: [] };
    rpcs = []; textos = []; avisos = []; payloads = []; subidas = 0;
});

describe('esPedidoDeInforme', () => {
    it.each(['informe', 'Informe', 'INFORME ', 'mi informe', 'Quiero el informe de las pruebas', 'informe por favor', '¡Informe!', 'informes'])(
        'sí: %s', (t) => expect(esPedidoDeInforme(t)).toBe(true));
    it.each([
        '', null, 'hola', 'no quiero el informe', 'informe de pagos', 'necesito el informe de mi cuenta', 'información',
        'me informe usted cuándo empiezan las clases porque llevo esperando varios días y nadie responde',
    ])('no: %s', (t) => expect(esPedidoDeInforme(t as any)).toBe(false));
});

describe('variantesDeTelefono', () => {
    it('celular colombiano: con y sin 57, con y sin +', () => {
        expect(variantesDeTelefono('573001112233')).toEqual(['573001112233', '+573001112233', '3001112233']);
    });
    it('otro país: solo con y sin +', () => expect(variantesDeTelefono('5215512345678')).toEqual(['5215512345678', '+5215512345678']));
    it('un alias no es un celular', () => expect(variantesDeTelefono('wau-abc')).toEqual([]));
});

describe('elegirResultados', () => {
    it('toma el cerrado, cuenta el borrador y no cruza jornadas', () => {
        const a = aspirante('a1') as any;
        const b = aspirante('a2') as any;
        const r = elegirResultados([a, b], [
            resultado('r1', 'a1') as any,
            resultado('r2', 'a2', 'borrador') as any,
            resultado('r3', 'a2', 'cerrado', { jornada_id: 'otra-jornada' }) as any,
            resultado('r4', 'a1', 'anulado') as any,
        ]);
        expect(r.cerrados.map((c) => c.resultadoId)).toEqual(['r1']);
        expect(r.enBorrador).toBe(1);
    });
    it('admitido: vale el resultado que pasó al deportista', () => {
        const a = aspirante('a1', { convertido_a: { subject_type: 'unregistered', subject_id: 'u1' } }) as any;
        const r = elegirResultados([a], [resultado('r9', 'u1', 'cerrado', { subject_type: 'unregistered' }) as any]);
        expect(r.cerrados.map((c) => c.resultadoId)).toEqual(['r9']);
    });
});

describe('atenderPedidoDeInforme', () => {
    it('envía el PDF al número que escribió y lo deja registrado', async () => {
        tablas.bateria_aspirantes = [aspirante('a1')];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        expect(await atenderPedidoDeInforme(PEDIDO, io())).toBe(true);
        expect(payloads).toHaveLength(1);
        expect(payloads[0]).toMatchObject({ to: WA, type: 'document', document: { id: 'media-1' } });
        expect(tablas.bateria_envios).toHaveLength(1);
        expect(tablas.bateria_envios[0]).toMatchObject({
            aspirante_id: 'a1', resultado_id: 'r1', via: 'ventana', estado: 'enviado', enviado_por: null,
            detalle: DETALLE_PEDIDO, wa_message_id: 'wamid.1',
        });
        expect(rpcs[0]).toMatchObject({ fn: 'wa_record_outbound_message', args: { p_conversation_id: 'conv-1', p_type: 'document', p_to_wa_id: WA } });
        expect(textos).toEqual([]);
    });

    it('el número guardado con +57 también se reconoce', async () => {
        tablas.bateria_aspirantes = [aspirante('a1', { telefono: '+573001112233' })];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        expect(await atenderPedidoDeInforme(PEDIDO, io())).toBe(true);
        expect(payloads).toHaveLength(1);
    });

    it('inscrito por el bot: se reconoce por el celular del prospecto', async () => {
        tablas.school_signup_leads = [{ id: 'l1', school_id: ESCUELA, phone: WA }];
        tablas.bateria_aspirantes = [aspirante('a1', { telefono: null, lead_id: 'l1' })];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        expect(await atenderPedidoDeInforme(PEDIDO, io())).toBe(true);
        expect(payloads).toHaveLength(1);
    });

    it('hermanos con el mismo celular: un PDF por cada uno, con tope', async () => {
        const n = MAX_INFORMES_POR_PEDIDO + 1;
        tablas.bateria_aspirantes = Array.from({ length: n }, (_, i) => aspirante(`a${i}`));
        tablas.bateria_resultados = Array.from({ length: n }, (_, i) => resultado(`r${i}`, `a${i}`));
        expect(await atenderPedidoDeInforme(PEDIDO, io())).toBe(true);
        expect(payloads).toHaveLength(MAX_INFORMES_POR_PEDIDO);
    });

    it('un número que no es de un aspirante no es de este flujo', async () => {
        tablas.bateria_aspirantes = [aspirante('a1', { telefono: '3009998877' })];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        expect(await atenderPedidoDeInforme(PEDIDO, io())).toBe(false);
        expect(payloads).toEqual([]);
        expect(textos).toEqual([]);
    });

    it('el aspirante de OTRA escuela no recibe nada por este canal', async () => {
        tablas.bateria_aspirantes = [aspirante('a1', { school_id: OTRA })];
        tablas.bateria_resultados = [resultado('r1', 'a1', 'cerrado', { school_id: OTRA })];
        expect(await atenderPedidoDeInforme(PEDIDO, io())).toBe(false);
        expect(payloads).toEqual([]);
    });

    it('en borrador: le dice que todavía no está listo y no manda nada', async () => {
        tablas.bateria_aspirantes = [aspirante('a1')];
        tablas.bateria_resultados = [resultado('r1', 'a1', 'borrador')];
        expect(await atenderPedidoDeInforme(PEDIDO, io())).toBe(true);
        expect(textos).toEqual([{ texto: TEXTO_INFORME_PENDIENTE, step: 'bateria_informe_pendiente' }]);
        expect(payloads).toEqual([]);
    });

    it('aspirante sin pruebas anotadas: el turno sigue su camino', async () => {
        tablas.bateria_aspirantes = [aspirante('a1')];
        expect(await atenderPedidoDeInforme(PEDIDO, io())).toBe(false);
        expect(textos).toEqual([]);
    });

    it('batería que la familia no ve: no sale por fuera', async () => {
        tablas.bateria_aspirantes = [aspirante('a1')];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        expect(await atenderPedidoDeInforme(PEDIDO, io({ armarInforme: async () => null }))).toBe(false);
        expect(payloads).toEqual([]);
    });

    it('modo asistido: no envía solo y suelta el turno', async () => {
        tablas.bateria_aspirantes = [aspirante('a1')];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        expect(await atenderPedidoDeInforme(PEDIDO, io({ enviaSolo: async () => false }))).toBe(false);
        expect(payloads).toEqual([]);
        expect(tablas.bateria_envios).toEqual([]);
    });

    it('simulación: no toca Meta ni la base', async () => {
        tablas.bateria_aspirantes = [aspirante('a1')];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        expect(await atenderPedidoDeInforme(PEDIDO, io({ enSimulacion: true }))).toBe(true);
        expect(payloads).toEqual([]);
        expect(subidas).toBe(0);
        expect(tablas.bateria_envios).toEqual([]);
        expect(textos[0].step).toBe('bateria_informe_enviado');
    });

    it('tope de 24 h: avisa y no vuelve a dibujar el PDF', async () => {
        tablas.bateria_aspirantes = [aspirante('a1')];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        tablas.bateria_envios = Array.from({ length: MAX_PEDIDOS_24H }, () => ({
            school_id: ESCUELA, aspirante_id: 'a1', estado: 'enviado', detalle: DETALLE_PEDIDO, created_at: new Date().toISOString(),
        }));
        expect(await atenderPedidoDeInforme(PEDIDO, io())).toBe(true);
        expect(textos).toEqual([{ texto: TEXTO_INFORME_TOPE, step: 'bateria_informe_tope' }]);
        expect(subidas).toBe(0);
    });

    it('los envíos del botón de la escuela no gastan el tope del aspirante', async () => {
        tablas.bateria_aspirantes = [aspirante('a1')];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        tablas.bateria_envios = Array.from({ length: MAX_PEDIDOS_24H }, () => ({
            school_id: ESCUELA, aspirante_id: 'a1', estado: 'enviado', detalle: null, created_at: new Date().toISOString(),
        }));
        expect(await atenderPedidoDeInforme(PEDIDO, io())).toBe(true);
        expect(payloads).toHaveLength(1);
    });

    it('Meta rechaza: queda el fallido, se le dice y se avisa a la escuela', async () => {
        tablas.bateria_aspirantes = [aspirante('a1')];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        const ok = await atenderPedidoDeInforme(PEDIDO, io({ enviar: async () => ({ ok: false, error: 'graph 131047' }) }));
        expect(ok).toBe(true);
        expect(tablas.bateria_envios[0]).toMatchObject({ estado: 'fallido' });
        expect(textos).toEqual([{ texto: TEXTO_INFORME_FALLO, step: 'bateria_informe_fallo' }]);
        expect(avisos).toHaveLength(1);
        expect(rpcs).toEqual([]);
    });

    it('no se puede subir el PDF: mismo camino que un rechazo', async () => {
        tablas.bateria_aspirantes = [aspirante('a1')];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        expect(await atenderPedidoDeInforme(PEDIDO, io({ subir: async () => ({ ok: false, error: 'archivo_vacio' }) }))).toBe(true);
        expect(payloads).toEqual([]);
        expect(avisos).toHaveLength(1);
    });

    it('una falla inesperada no tumba el turno del bot', async () => {
        tablas.bateria_aspirantes = [aspirante('a1')];
        tablas.bateria_resultados = [resultado('r1', 'a1')];
        expect(await atenderPedidoDeInforme(PEDIDO, io({ armarInforme: async () => { throw new Error('boom'); } }))).toBe(false);
    });
});
