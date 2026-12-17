/**
 * Informe de la batería por WhatsApp — lo puro: destino, vía y payloads.
 * Datos de ejemplo, nunca reales.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
    LIMITES_ENVIO, PLANTILLA_INFORME, aWaId, candidatosDeConversacion, elegirVia, enlaceWaMe, payloadDeDocumento,
    payloadDePlantillaInforme, plantillaCompatible, reiniciarCuposEnvio, soloDigitos, textoDelInforme, tomarCupoEnvio,
    variablesDePlantilla, ventanaAbierta, type ContextoVia,
} from './bateria-envio-whatsapp.service';

const AHORA = Date.parse('2026-12-17T15:00:00Z');
const hace = (h: number) => new Date(AHORA - h * 3600_000).toISOString();

const base: ContextoVia = {
    integracionActiva: true, toWaId: '573001112233',
    conversacion: { lastInboundAt: hace(2), personal: false },
    plantillaAprobada: true, consentimiento: 'ok',
};

describe('destino', () => {
    it('un celular colombiano de 10 dígitos lleva el 57', () => {
        expect(aWaId('300 111 2233')).toBe('573001112233');
        expect(aWaId('+57 300 111 2233')).toBe('573001112233');
    });
    it('un alias de WhatsApp o un fijo corto no es un celular', () => {
        expect(soloDigitos('wau-CO.-b-c-a')).toBeNull();
        expect(aWaId('wau-CO.-b-c-a')).toBeNull();
        expect(aWaId('6012345')).toBeNull();
        expect(aWaId(null)).toBeNull();
    });
    it('candidatos: celular del aspirante, el del bot y el alias, sin repetir', () => {
        expect(candidatosDeConversacion('3001112233', '573001112233')).toEqual(['573001112233']);
        expect(candidatosDeConversacion(null, 'wau-CO.-b-c-a')).toEqual(['wau-CO.-b-c-a']);
        expect(candidatosDeConversacion('3001112233', '3109998877')).toEqual(['573001112233', '573109998877']);
        expect(candidatosDeConversacion(null, null)).toEqual([]);
    });
    it('wa.me solo con un celular de verdad', () => {
        expect(enlaceWaMe('3001112233', 'Hola ñ')).toBe('https://wa.me/573001112233?text=Hola%20%C3%B1');
        expect(enlaceWaMe('wau-x', 'Hola')).toBeNull();
    });
});

describe('elegirVia', () => {
    it('ventana abierta: documento directo, aunque no haya plantilla ni consentimiento', () => {
        expect(elegirVia({ ...base, plantillaAprobada: false, consentimiento: 'sin_consentimiento' }, AHORA)).toEqual({ via: 'ventana' });
    });
    it('ventana cerrada con plantilla y consentimiento: plantilla', () => {
        expect(elegirVia({ ...base, conversacion: { lastInboundAt: hace(30), personal: false } }, AHORA)).toEqual({ via: 'plantilla' });
        expect(elegirVia({ ...base, conversacion: null }, AHORA)).toEqual({ via: 'plantilla' });
    });
    it('ventana cerrada sin plantilla aprobada: manual', () => {
        expect(elegirVia({ ...base, conversacion: null, plantillaAprobada: false }, AHORA)).toEqual({ via: 'manual', motivo: 'sin_plantilla' });
    });
    it('ventana cerrada sin consentimiento: manual (nunca se le escribe en frío)', () => {
        expect(elegirVia({ ...base, conversacion: null, consentimiento: 'sin_consentimiento' }, AHORA))
            .toEqual({ via: 'manual', motivo: 'sin_consentimiento' });
        expect(elegirVia({ ...base, conversacion: null, consentimiento: 'consulta_fallida' }, AHORA))
            .toEqual({ via: 'manual', motivo: 'consulta_fallida' });
    });
    it('una baja o un bloqueo se respetan también con la ventana abierta', () => {
        expect(elegirVia({ ...base, consentimiento: 'dado_de_baja' }, AHORA)).toEqual({ via: 'manual', motivo: 'dado_de_baja' });
        expect(elegirVia({ ...base, consentimiento: 'bloqueado' }, AHORA)).toEqual({ via: 'manual', motivo: 'bloqueado' });
    });
    it('sin canal, sin celular o chat personal: manual', () => {
        expect(elegirVia({ ...base, integracionActiva: false }, AHORA)).toEqual({ via: 'manual', motivo: 'sin_integracion' });
        expect(elegirVia({ ...base, toWaId: null, conversacion: null }, AHORA)).toEqual({ via: 'manual', motivo: 'sin_telefono' });
        expect(elegirVia({ ...base, conversacion: { lastInboundAt: hace(1), personal: true } }, AHORA))
            .toEqual({ via: 'manual', motivo: 'contacto_personal' });
    });
    it('la ventana vence a las 24 h exactas', () => {
        expect(ventanaAbierta(hace(23.9), AHORA)).toBe(true);
        expect(ventanaAbierta(hace(24), AHORA)).toBe(false);
        expect(ventanaAbierta(null, AHORA)).toBe(false);
    });
});

describe('payloads', () => {
    const datos = { deportista: 'Mariana\nGómez', escuela: 'Club de Prueba', jornada: 'Convocatoria  Suba' };

    it('las variables salen limpias (sin saltos ni dobles espacios) y nunca vacías', () => {
        expect(variablesDePlantilla(datos)).toEqual(['Mariana Gómez', 'Club de Prueba', 'Convocatoria Suba']);
        expect(variablesDePlantilla({ deportista: '', escuela: ' ', jornada: 'x' })).toEqual(['—', '—', 'x']);
    });
    it('el texto no trae teléfono ni documento: solo nombre, escuela y jornada', () => {
        const t = textoDelInforme(datos);
        expect(t).toContain('Mariana Gómez');
        expect(t).toContain('Club de Prueba');
        expect(t).not.toMatch(/\d{7,}/);
    });
    it('documento: el archivo va por id de Meta, no por enlace', () => {
        const p: any = payloadDeDocumento('573001112233', 'm-1', 'pruebas.pdf', 'pie');
        expect(p.type).toBe('document');
        expect(p.document).toEqual({ id: 'm-1', filename: 'pruebas.pdf', caption: 'pie' });
        expect(JSON.stringify(p)).not.toContain('http');
    });
    it('plantilla: encabezado con el documento y las 3 variables en el cuerpo', () => {
        const p: any = payloadDePlantillaInforme({
            toWaId: '573001112233', idioma: 'es_CO', variables: ['a', 'b', 'c'], mediaId: 'm-1', nombreArchivo: 'pruebas.pdf',
        });
        expect(p.type).toBe('template');
        expect(p.template.name).toBe(PLANTILLA_INFORME);
        expect(p.template.language).toEqual({ code: 'es_CO' });
        expect(p.template.components[0]).toEqual({
            type: 'header', parameters: [{ type: 'document', document: { id: 'm-1', filename: 'pruebas.pdf' } }],
        });
        expect(p.template.components[1].parameters.map((x: any) => x.text)).toEqual(['a', 'b', 'c']);
    });
    it('solo sirve la plantilla con encabezado DOCUMENTO y 3 variables', () => {
        const body = { type: 'BODY', text: 'Informe de {{1}} en {{2}} ({{3}}).' };
        expect(plantillaCompatible([{ type: 'HEADER', format: 'DOCUMENT' }, body])).toBe(true);
        expect(plantillaCompatible([body])).toBe(false);
        expect(plantillaCompatible([{ type: 'HEADER', format: 'TEXT' }, body])).toBe(false);
        expect(plantillaCompatible([{ type: 'HEADER', format: 'DOCUMENT' }, { type: 'BODY', text: 'Hola {{1}}' }])).toBe(false);
        expect(plantillaCompatible(null)).toBe(false);
    });
});

describe('freno de abuso', () => {
    beforeEach(() => reiniciarCuposEnvio());
    it('corta al pasar el tope por persona y vuelve a dejar pasada la ventana', () => {
        for (let i = 0; i < LIMITES_ENVIO.porUsuario.max; i++) expect(tomarCupoEnvio('u', 'e', AHORA)).toBeNull();
        expect(tomarCupoEnvio('u', 'e', AHORA)).toMatch(/muchos informes/);
        expect(tomarCupoEnvio('otro', 'e', AHORA)).toBeNull();
        expect(tomarCupoEnvio('u', 'e', AHORA + LIMITES_ENVIO.porUsuario.ventanaMs + 1)).toBeNull();
    });
});
