import { describe, expect, it } from 'vitest';
import { detalleLegible } from './motivosLegibles';

describe('detalleLegible', () => {
    it('cambia la cadena de códigos del BFF por palabras', () => {
        expect(detalleLegible('otro_mes: la familia escribió «octubre» y el cobro es de noviembre'))
            .toBe('Parece de otro mes — la familia escribió «octubre» y el cobro es de noviembre');
        expect(detalleLegible('destino_dudoso: varias_personas: Sara y Juan'))
            .toBe('Es de varias personas — Sara y Juan');
        expect(detalleLegible('varios_meses')).toBe('Cubre varios meses');
        expect(detalleLegible('bot_apagado_comprobante: $150.000 sin aplicar'))
            .toBe('Llegó con el asistente apagado — $150.000 sin aplicar');
    });
    it('corta el estado interno después de « | »', () => {
        expect(detalleLegible('otra_persona: «es de mi sobrina» | aviso_en_curso')).toBe('Parece de otra persona — «es de mi sobrina»');
    });
    it('sin código conocido deja el texto', () => {
        expect(detalleLegible('Comprobante de $85.000')).toBe('Comprobante de $85.000');
        expect(detalleLegible('nota: algo')).toBe('nota: algo');
        expect(detalleLegible(null)).toBe('');
    });
    it('en una fila cerrada muestra cómo se cerró Y el motivo original', () => {
        expect(detalleLegible('cerrado_escuela: resuelto_auto — el comprobante se rechazó en Pagos (Torneo) | otra_persona: «es de mi sobrina» | aviso_en_curso'))
            .toBe('Cerrada — el comprobante se rechazó en Pagos (Torneo) · Motivo original: Parece de otra persona — «es de mi sobrina»');
        expect(detalleLegible('cerrado_escuela: comprobante movido por la escuela a un cobro de otra familia | '))
            .toBe('Cerrada — comprobante movido por la escuela a un cobro de otra familia');
    });
});
