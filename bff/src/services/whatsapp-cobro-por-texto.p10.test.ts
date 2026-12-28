import { describe, expect, it, vi } from 'vitest';
vi.mock('../config/supabase', () => ({ supabase: {} }));
import { decidirCobroPorTexto, leerTextosDelComprobante } from './whatsapp-cobro-por-texto.service';

// (P10-1, auditoría 10) El titular del banco que se llama como el SEGUNDO nombre de un hijo de 4+ palabras
// («CARLOS MORA» paga; hijo «Juan Carlos Mora Ruiz») nunca le quita el pago al hermano recordado ni lo aplica a
// ese hijo: el segundo nombre solo nombra desde lo que escribió la familia.
const p = (id: string, atleta: string, child: string) =>
    ({ id, amount: 145000, concept: 'Mensualidad 11/2026', due_date: '2026-11-05', child_id: child, atleta }) as any;
const rec = (id: string) => ({ id, cobros: [id], monto: 145000 });
const decidir = (pend: any[], ventana: string[], o: any = {}) => decidirCobroPorTexto({
    pendientes: pend, parciales: [], monto: 145000, permiteAbonos: false,
    lectura: leerTextosDelComprobante(null, ventana, pend), textos: ventana, ventana, ...o,
} as any);

describe('P10-1: nota del banco con el segundo nombre de un hijo', () => {
    const SOFIA = p('sm', 'Sofia Mora Ruiz', 'c1');
    const JUAN_CARLOS = p('jc', 'Juan Carlos Mora Ruiz', 'c2');
    const casos: [string[], string][] = [
        [[], 'CARLOS MORA'],
        [['pago mensualidad'], 'CARLOS MORA'],
        [['listo gracias'], 'Transferencia Carlos'],
        [[], 'CARLOS'],
    ];
    for (const [ventana, nota] of casos) {
        it(`nota «${nota}» con ventana ${JSON.stringify(ventana)} y recordatorio de Sofía: nunca aplica a Juan Carlos`, () => {
            const d: any = decidir([SOFIA, JUAN_CARLOS], ventana, { recordados: [rec('sm')], nota });
            expect(d?.tipo === 'aplicar' && d.pago.id === 'jc').toBe(false);
        });
    }
    it('control: lo ESCRITO por la familia «es de carlos» sí nombra a Juan Carlos', () => {
        const d: any = decidir([SOFIA, JUAN_CARLOS], ['es de carlos'], { recordados: [rec('sm')] });
        expect(d?.tipo).toBe('aplicar');
        expect(d.pago.id).toBe('jc');
    });
});
