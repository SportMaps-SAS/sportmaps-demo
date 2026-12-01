/**
 * Caso 9 (2026-12-01): el vigilante de lo que quedó sin dueño no veía «me pasas…», «me envías…», «me mandas…» como
 * pedido, ni «mandé / envié el comprobante» como aviso de pago. Con y sin tilde.
 */
import { describe, it, expect } from 'vitest';
import { esPreguntaQueEsperaRespuesta, esAvisoDePago } from './whatsapp-silencio-conversacion';

describe('PIDE_UNA_RESPUESTA', () => {
    for (const t of ['me pasas el link de pago', 'Me pasan la info porfa', 'me envías el horario', 'me envias el horario',
        'me mandas la ubicación', 'Me mandan los datos']) {
        it(`«${t}» espera respuesta`, () => expect(esPreguntaQueEsperaRespuesta(t)).toBe(true));
    }
    it('un cierre no', () => expect(esPreguntaQueEsperaRespuesta('gracias')).toBe(false));
});

describe('AVISA_UN_PAGO', () => {
    for (const t of ['Ya mandé el comprobante', 'ya mande el comprobante', 'te envié el soporte', 'le envie el pago',
        'Ya envié', 'mandé la transferencia']) {
        it(`«${t}» avisa un pago`, () => expect(esAvisoDePago({ type: 'text', text_body: t })).toBe(true));
    }
    it('«mándame la info» no', () => expect(esAvisoDePago({ type: 'text', text_body: 'mándame la info' })).toBe(false));
});
