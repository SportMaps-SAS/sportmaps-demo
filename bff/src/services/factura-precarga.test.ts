/**
 * Precarga de datos de factura y confirmación (spec
 * factura-electronica-precarga-y-confirmacion). Puro: cero base, cero red.
 *
 * Lo que se blinda:
 *   · mientras corre el plazo, un dato precargado NO se factura (podría estar
 *     mal leído y gastar un número de la DIAN);
 *   · vencido el plazo: con lo precargado si está completo; si no, consumidor
 *     final solo con el flag de la escuela;
 *   · completar solo lo que falta nunca borra lo precargado, y lo escrito gana;
 *   · el archivo de la escuela se casa con el pagador por documento del
 *     deportista, luego nombre, celular y correo;
 *   · el bot muestra lo precargado ENMASCARADO y pide solo lo que falta.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/supabase', () => ({ supabase: { from: () => { throw new Error('sin base en pruebas'); }, rpc: async () => ({ data: null, error: null }) } }));

import {
    decidirClienteDeFactura, completarConPrecarga, faltanEnFila, esperandoConfirmacion,
    errorDeCamposDados, CONSUMIDOR_FINAL, type FilaFactura, type DuenoFactura,
} from './factura-pagador.service';
import {
    normalizarNombrePersona, normalizarDocLibre, tipoDocumentoLibre, casarFila,
} from './precarga-factura.service';
import {
    atenderTurnoFactura, nombreEnmascarado, textoPrecarga, BOTON_FE, VIGENCIA_FLUJO_MS,
    type AlmacenFlujo, type CtxFactura, type FlujoGuardado, type PasoFactura, type DatosFlujo,
} from './whatsapp-factura.service';

const AHORA = new Date('2026-12-04T15:00:00Z');
const MANANA = '2026-12-05T15:00:00Z';
const AYER = '2026-12-03T15:00:00Z';

function fila(over: Partial<FilaFactura> = {}): FilaFactura {
    return {
        preference: 'por_confirmar', document_type: 'CC', document_number: '1019003873',
        legal_name: 'Sandra Liliana Castillo Barrero', invoice_email: 'sandra@correo.com',
        address: 'Calle 1 # 2-3', city_dane: '11001', department: null, deadline_at: MANANA, ...over,
    };
}

describe('emisión con datos precargados', () => {
    it('mientras corre el plazo: espera, aunque los datos estén completos', () => {
        const r = decidirClienteDeFactura({ fila: fila(), clientePerfil: null, consumidorFinal: true, ahora: AHORA });
        expect(r).toEqual({ customer: null, origen: null, esperando: true });
    });
    it('vencido y completo: sale a su nombre con lo precargado', () => {
        const r = decidirClienteDeFactura({ fila: fila({ deadline_at: AYER }), clientePerfil: null, consumidorFinal: true, ahora: AHORA });
        expect(r.origen).toBe('precarga');
        expect(r.customer?.identification).toBe('1019003873');
        expect(r.customer?.name).toBe('Sandra Liliana Castillo Barrero');
        expect(r.customer?.municipalityCode).toBe('11001');
    });
    it('vencido e incompleto: consumidor final solo con el flag', () => {
        const f = fila({ deadline_at: AYER, document_number: null, document_type: null });
        expect(decidirClienteDeFactura({ fila: f, clientePerfil: null, consumidorFinal: true, ahora: AHORA }))
            .toEqual({ customer: { ...CONSUMIDOR_FINAL }, origen: 'consumidor_final' });
        expect(decidirClienteDeFactura({ fila: f, clientePerfil: null, consumidorFinal: false, ahora: AHORA }).customer).toBeNull();
    });
    it('confirmado (quiere) no espera ningún plazo', () => {
        const r = decidirClienteDeFactura({ fila: fila({ preference: 'quiere' }), clientePerfil: null, consumidorFinal: false, ahora: AHORA });
        expect(r.origen).toBe('preferencia');
    });
    it('sin fecha de plazo no se queda esperando para siempre', () => {
        expect(esperandoConfirmacion(fila({ deadline_at: null }), AHORA)).toBe(false);
    });
});

describe('completar solo lo que falta', () => {
    it('qué falta', () => {
        expect(faltanEnFila(fila())).toEqual([]);
        expect(faltanEnFila(fila({ document_number: null }))).toEqual(['documento']);
        expect(faltanEnFila(fila({ legal_name: null, document_type: null }))).toEqual(['documento', 'nombre']);
    });
    it('lo escrito gana y lo precargado se conserva', () => {
        const d = completarConPrecarga(fila({ document_number: null }), { tipoDocumento: 'CC', numeroDocumento: '52123456' });
        expect(d).toMatchObject({
            preferencia: 'quiere', tipoDocumento: 'CC', numeroDocumento: '52123456',
            nombre: 'Sandra Liliana Castillo Barrero', correo: 'sandra@correo.com', direccion: 'Calle 1 # 2-3', ciudadDane: '11001',
        });
    });
    it('si cambia el tipo de documento, el número precargado no se arrastra', () => {
        const d = completarConPrecarga(fila(), { tipoDocumento: 'NIT' });
        expect(d.numeroDocumento).toBeNull();
    });
    it('validación de lo que vino: rechaza lo mal escrito, deja pasar lo que falta', () => {
        expect(errorDeCamposDados({ preferencia: 'quiere', tipoDocumento: 'CC', numeroDocumento: '12' })).toBe('documento_invalido');
        expect(errorDeCamposDados({ preferencia: 'quiere', nombre: 'Ana María Pérez' })).toBeNull();
        expect(errorDeCamposDados({ preferencia: 'quiere', correo: 'no-es-correo' })).toBe('correo_invalido');
    });
});

describe('casar el archivo de la escuela con el pagador', () => {
    const d1 = { key: 'p:padre', profile_id: 'padre' };
    const d2 = { key: 't:3001112233', phone10: '3001112233' };
    const idx = {
        porDoc: new Map([['1031823013', d1]]),
        porNombre: new Map([[normalizarNombrePersona('Tomás Jacobo Mikán Rojas'), d2]]),
        porTel: new Map([['3001112233', d2]]),
        porCorreo: new Map([['papa@correo.com', d1]]),
        pagadores: new Map([[d1.key, d1], [d2.key, d2]]),
    };
    it('normaliza lo que llega de Excel', () => {
        expect(normalizarDocLibre('1031823013.0')).toBe('1031823013');
        expect(normalizarDocLibre('1.031.823.013')).toBe('1031823013');
        expect(tipoDocumentoLibre('Cédula de Ciudadanía')).toBe('CC');
        expect(tipoDocumentoLibre('Tarjeta de Identidad')).toBe('TI');
        expect(normalizarNombrePersona('Mikán Rojas Tomás  Jacobo')).toBe(normalizarNombrePersona('tomas jacobo mikan rojas'));
    });
    it('documento del deportista, luego nombre, celular y correo', () => {
        expect(casarFila(idx, { docDeportista: '1031823013.0' })).toBe(d1);
        expect(casarFila(idx, { nombreDeportista: 'TOMAS JACOBO MIKAN ROJAS' })).toBe(d2);
        expect(casarFila(idx, { telefono: '300 111 2233' })).toBe(d2);
        expect(casarFila(idx, { correo: 'Papa@Correo.com' })).toBe(d1);
        expect(casarFila(idx, { docDeportista: '999', nombreDeportista: 'Nadie' })).toBeNull();
    });
});

// ─── Bot ─────────────────────────────────────────────────────────────────────

const flujos = new Map<string, FlujoGuardado>();
const almacen: AlmacenFlujo = {
    async leer(id) { return flujos.get(id) ?? null; },
    async guardar(id, step: PasoFactura, data: DatosFlujo) {
        flujos.set(id, { step, data, expires_at: new Date(AHORA.getTime() + VIGENCIA_FLUJO_MS).toISOString() });
        return true;
    },
    async borrar(id) { flujos.delete(id); },
};
let enviados: { texto: string; paso: string; botones?: { id: string; title: string }[] }[] = [];
let filaBot: FilaFactura | null;
let guardar: ReturnType<typeof vi.fn>;
let confirmar: ReturnType<typeof vi.fn>;
const DUENO: DuenoFactura = { tipo: 'perfil', profileId: 'padre' };

function ctx(): CtxFactura {
    return {
        conversationId: 'c1', schoolId: 's1', dueno: DUENO, conCuenta: true,
        enviar: async (texto, paso, botones) => { enviados.push({ texto, paso, botones }); },
        enlaceFormulario: async () => null,
        almacen, ahora: () => AHORA,
        guardar: guardar as any, confirmar: confirmar as any,
        leerFila: async () => filaBot, escuelaFactura: async () => true,
    };
}
const ultimo = () => enviados[enviados.length - 1];

beforeEach(() => {
    flujos.clear(); enviados = [];
    filaBot = fila();
    guardar = vi.fn(async () => ({ ok: true }));
    confirmar = vi.fn(async () => ({ ok: true }));
});

describe('bot con datos precargados', () => {
    it('muestra lo precargado ENMASCARADO y pide confirmar', async () => {
        await atenderTurnoFactura(ctx(), 'factura', null);
        expect(ultimo().paso).toBe('factura_confirmar_precarga');
        expect(ultimo().texto).toContain('3873');
        expect(ultimo().texto).not.toContain('1019003873');
        expect(ultimo().texto).toContain('Sandra L. C. B.');
        expect(ultimo().texto).not.toContain('Castillo');
    });
    it('«Sí, están bien» confirma por la RPC y cierra', async () => {
        await atenderTurnoFactura(ctx(), 'factura', null);
        await atenderTurnoFactura(ctx(), '', BOTON_FE.CORRECTO);
        expect(confirmar).toHaveBeenCalledWith(DUENO, 'whatsapp');
        expect(ultimo().paso).toBe('factura_guardada');
        expect(flujos.size).toBe(0);
    });
    it('falta la cédula: pide SOLO el documento y guarda con lo precargado', async () => {
        filaBot = fila({ document_type: null, document_number: null });
        confirmar = vi.fn(async () => ({ ok: false, error: 'faltan_datos', faltan: ['documento'] }));
        await atenderTurnoFactura(ctx(), 'factura', null);
        expect(ultimo().texto).toContain('Solo nos falta');
        await atenderTurnoFactura(ctx(), '', BOTON_FE.SI);
        expect(ultimo().paso).toBe('factura_tipo_documento');
        await atenderTurnoFactura(ctx(), '', BOTON_FE.CC);
        await atenderTurnoFactura(ctx(), '52.123.456', null);
        expect(guardar).toHaveBeenCalledTimes(1);
        const [, datos] = guardar.mock.calls[0];
        expect(datos).toMatchObject({ preferencia: 'quiere', tipoDocumento: 'CC', numeroDocumento: '52123456', nombre: 'Sandra Liliana Castillo Barrero' });
        expect(ultimo().paso).toBe('factura_guardada');
    });
    it('«No quiero factura» registra el no', async () => {
        await atenderTurnoFactura(ctx(), 'factura', null);
        await atenderTurnoFactura(ctx(), '', BOTON_FE.NO);
        expect(guardar).toHaveBeenCalledWith(DUENO, { preferencia: 'no_quiere' }, 'whatsapp');
    });
    it('texto y nombre enmascarado', () => {
        expect(nombreEnmascarado('  sandra   liliana castillo ')).toBe('sandra l. c.');
        expect(textoPrecarga(fila({ legal_name: null }))).toContain('nombre completo');
    });
});
