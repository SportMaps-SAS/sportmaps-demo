/**
 * A qué cobro va un comprobante según el pie de la foto y si el monto cuadra.
 * Casos inventados, equivalentes a los de Dynasty del 2026-10-09.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../config/supabase', () => ({ supabase: {} }));
import {
    leerTextosDelComprobante, decidirCobroPorTexto, textoCuentaParaElPago, recordadoValido, nombraDeportista,
} from './whatsapp-cobro-por-texto.service';
import { nombresDePila, textoEntendido, hayNegacionODuda, diceYaPagado, PALABRAS_COMUNES, senalaSinNombrar } from './whatsapp-nombre-de-pila';
import { hijoNombrado } from './wa-cola-reglas';
import { interpretarEleccion } from './whatsapp-eleccion-de-pago.service';
import { revisarDestino } from './whatsapp-destino-seguro.service';
import { montoEscrito } from './whatsapp-eleccion-de-pago.service';
import type { PagoPendiente } from './whatsapp-receipt-matching.service';

const p = (id: string, mes: number, amount: number, child = 'c1'): PagoPendiente => ({
    id, amount, concept: `Mensualidad ${String(mes).padStart(2, '0')}/2026`,
    due_date: `2026-${String(mes).padStart(2, '0')}-10`, child_id: child, atleta: child === 'c1' ? 'Lucía Mora' : 'Pablo Mora',
});
const AGO = p('ago', 8, 200000);
const SEP = p('sep', 9, 200000);
const OCT = p('oct', 10, 200000);

const decidir = (o: Partial<Parameters<typeof decidirCobroPorTexto>[0]> & { pie?: string; chat?: string[] }) =>
    decidirCobroPorTexto({
        pendientes: o.pendientes ?? [AGO, SEP, OCT],
        parciales: o.parciales ?? [],
        monto: o.monto === undefined ? 200000 : o.monto,
        lectura: leerTextosDelComprobante(o.pie ?? null, o.chat ?? [], o.pendientes ?? [AGO, SEP, OCT]),
        permiteAbonos: o.permiteAbonos ?? false,
        recordados: o.recordados,
    });

describe('leerTextosDelComprobante', () => {
    it('periodo «sept 15 - oct 15», «saldo» y el monto con «mil» de más', () => {
        const l = leerTextosDelComprobante('Buenos días profe, envío saldo \nsept 15 - oct 15\n$90.000 mil gracias!', []);
        expect(l.meses).toEqual([9, 10]);
        expect(l.saldo).toBe(true);
        expect(l.montoEscrito).toBe(90000);
    });

    it('del chat solo cuenta lo que habla de pago', () => {
        expect(leerTextosDelComprobante(null, ['el sábado de octubre hay torneo']).meses).toEqual([]);
        expect(leerTextosDelComprobante(null, ['te mando el pago de octubre']).meses).toEqual([10]);
    });

    it('montoEscrito: «$80.000 mil» es 80.000; «150 mil» es 150.000', () => {
        expect(montoEscrito('$80.000 mil')).toBe(80000);
        expect(montoEscrito('son 150 mil')).toBe(150000);
    });
});

describe('decidirCobroPorTexto', () => {
    describe('excedente de un cobro parcial (Shara, 2026-11-12)', () => {
        const PARCIAL = { id: 'nov-parcial', amount: 145000, amount_paid: 20000, concept: 'Mensualidad 11/2026' };
        it('comprobante de $145.000 sobre un parcial con saldo $125.000 y sin pendientes → a la escuela, nunca «ya registrado»', () => {
            const d = decidir({ pendientes: [], parciales: [PARCIAL], monto: 145000 });
            expect(d).toMatchObject({ tipo: 'a_la_escuela', codigo: 'excedente_de_parcial', pagoId: 'nov-parcial' });
            expect((d as any).resumen).toContain('saldo de $125.000');
            expect((d as any).resumen).toContain('Excede el saldo en $20.000');
        });
        it('el comprobante por el saldo exacto con la palabra «saldo» sigue yendo como saldo_de_parcial', () => {
            const d = decidir({ pendientes: [], parciales: [PARCIAL], monto: 125000, pie: 'envío el saldo' });
            expect(d).toMatchObject({ tipo: 'a_la_escuela', codigo: 'saldo_de_parcial' });
        });
        it('un monto MENOR al saldo no es excedente', () => {
            const d = decidir({ pendientes: [], parciales: [PARCIAL], monto: 50000 });
            expect((d as any)?.codigo).not.toBe('excedente_de_parcial');
        });
        it('si el monto es el de un pendiente, manda el pendiente (no se desvía a la escuela)', () => {
            const d = decidir({ pendientes: [OCT], parciales: [PARCIAL], monto: 200000 });
            expect((d as any)?.codigo).not.toBe('excedente_de_parcial');
        });
        it('dos parciales que exceden: ambiguo, no se elige uno al azar', () => {
            const d = decidir({ pendientes: [], parciales: [PARCIAL, { ...PARCIAL, id: 'otro', concept: 'Otro' }], monto: 145000 });
            expect((d as any)?.codigo).not.toBe('excedente_de_parcial');
        });
    });

    it('«saldo» igual al que le falta a un cobro parcial → a la escuela (el worker no estampa parciales)', () => {
        const d = decidir({
            pendientes: [OCT], monto: 50000, pie: 'envío el resto de septiembre',
            parciales: [{ id: 'sep-parcial', amount: 200000, amount_paid: 150000, concept: 'Mensualidad 09/2026' }],
        });
        expect(d).toMatchObject({ tipo: 'a_la_escuela', codigo: 'saldo_de_parcial', pagoId: 'sep-parcial' });
        expect((d as any).resumen).toContain('$50.000 como saldo de Mensualidad 09/2026');
        expect((d as any).mensaje).toContain('para el saldo de *Mensualidad 09/2026*');
    });

    it('un solo cobro y el monto no cuadra, sin abonos → a la escuela, no se aplica', () => {
        const d = decidir({ pendientes: [OCT], monto: 90000, pie: 'envío saldo sept 15 - oct 15 $90.000' });
        expect(d).toMatchObject({ tipo: 'a_la_escuela', codigo: 'monto_no_cuadra', pagoId: 'oct' });
        expect((d as any).resumen).toContain('no cuadra con ningún cobro pendiente');
        expect((d as any).resumen).toContain('«envío saldo sept 15 - oct 15 $90.000»');
    });

    it('la escuela SÍ recibe abonos → no se opina por el monto (sigue lo de siempre)', () => {
        expect(decidir({ pendientes: [OCT], monto: 90000, permiteAbonos: true })).toBeNull();
    });

    it('varios cobros y el monto no cuadra → preguntar (entre los del mes que dice, si dice)', () => {
        expect(decidir({ monto: 150000 })).toMatchObject({ tipo: 'preguntar', opciones: [AGO, SEP, OCT] });
        expect(decidir({ monto: 150000, pie: 'pago sept y oct' })).toMatchObject({ tipo: 'preguntar', opciones: [SEP, OCT] });
    });

    it('una suma de cobros sí cuadra → no se opina (la combinación la propone resolverPago)', () => {
        expect(decidir({ monto: 400000 })).toBeNull();
    });

    it('el pie nombra el mes y cuadra → ese mes', () => {
        expect(decidir({ pie: 'mensualidad de octubre' })).toEqual({ tipo: 'aplicar', pago: OCT, motivo: 'mes_del_texto' });
    });

    it('(2026-11-27) mismo monto, mismo deportista, sin mes → se PREGUNTA (nunca el más antiguo en silencio)', () => {
        const d = decidir({});
        expect(d?.tipo).toBe('preguntar');
        // Lista COMPLETA, en orden de vencimiento (D2).
        expect(d?.tipo === 'preguntar' && d.opciones.map((o) => o.id)).toEqual([AGO.id, SEP.id, OCT.id]);
    });

    it('(2026-11-27) mismo monto, mismo deportista, sin mes, pero respondía al RECORDATORIO de uno → ese', () => {
        const d = decidir({ recordados: [{ id: OCT.id, cobros: [OCT.id], monto: 200000 }] });
        expect(d).toMatchObject({ tipo: 'aplicar', pago: { id: OCT.id }, motivo: 'recordatorio' });
    });

    it('(D1, auditoría 5) el recordatorio cubría VARIOS cobros (estado de cuenta familiar, líder el más antiguo) → se pregunta', () => {
        // Recordatorio manual de Mapi agrupado: los dos vencidos en el mismo escalón, el líder es agosto.
        const d = decidir({ pie: 'pago de mensualidad', recordados: [{ id: AGO.id, cobros: [AGO.id, SEP.id, OCT.id], monto: 600000 }] });
        expect(d).toMatchObject({ tipo: 'preguntar' });
        expect(d?.tipo === 'preguntar' && d.opciones.map((o) => o.id)).toEqual(['ago', 'sep', 'oct']);
    });

    it('(D1) dos «Sara» del mismo valor y el recordatorio familiar (líder Sara Valentina) → se pregunta', () => {
        const S1 = { ...p('s1', 11, 145000, 'c1'), atleta: 'Sara Valentina Gil' };
        const S2 = { ...p('s2', 11, 145000, 'c2'), atleta: 'Sara Lucía Gil' };
        // Deportistas distintos: la función no opina (null) y el worker pregunta; lo que importa es que NO aplica a s1.
        const d = decidir({ pendientes: [S1, S2], monto: 145000, pie: 'lo de Sara', recordados: [{ id: 's1', cobros: ['s1', 's2'], monto: 290000 }] });
        expect(d).toBeNull();
        // (Auditoría 7) Con el recordatorio de UN cobro por ese valor tampoco: «Sara» es el nombre de pila de las dos y no
        // viene la palabra que las distingue → dudoso → se pregunta.
        expect(decidir({ pendientes: [S1, S2], monto: 145000, pie: 'lo de Sara', recordados: [{ id: 's1', cobros: ['s1'], monto: 145000 }] }))
            .toMatchObject({ tipo: 'preguntar' });
        // Sin texto, el recordatorio de UNO decide (control).
        expect(decidir({ pendientes: [S1, S2], monto: 145000, recordados: [{ id: 's1', cobros: ['s1'], monto: 145000 }] }))
            .toMatchObject({ tipo: 'aplicar', pago: { id: 's1' }, motivo: 'recordatorio' });
        // «Sara Valentina» sí la distingue. (R1, auditoría 8) «Sara» es también del nombre de la otra: no avala el
        // recordatorio, pero nombra sin duda a Sara Valentina → se aplica a ella por lo escrito.
        expect(decidir({ pendientes: [S1, S2], monto: 145000, pie: 'lo de Sara Valentina', recordados: [{ id: 's1', cobros: ['s1'], monto: 145000 }] }))
            .toMatchObject({ tipo: 'aplicar', pago: { id: 's1' }, motivo: 'mes_del_texto' });
    });

    it('(D1) recordatorio de UN cobro pero por otro valor, o sin valor conocido → no cuenta', () => {
        expect(decidir({ recordados: [{ id: OCT.id, cobros: [OCT.id], monto: 210000 }] })).toMatchObject({ tipo: 'preguntar' });
        expect(decidir({ recordados: [{ id: OCT.id, cobros: [OCT.id], monto: null }] })).toMatchObject({ tipo: 'preguntar' });
        expect(decidir({ recordados: [{ id: OCT.id, cobros: [], monto: 200000 }] })).toMatchObject({ tipo: 'preguntar' });
    });

    it('(D2, auditoría 5) 3c: las opciones van de la que vence PRIMERO a la última (aunque cuadre la nueva)', () => {
        const OCT120 = { ...p('oct120', 10, 120000) };
        const NOV = p('nov', 11, 145000);
        const d = decidir({ pendientes: [NOV, OCT120], monto: 145000, pie: 'pago de mensualidad' });
        expect(d).toMatchObject({ tipo: 'preguntar' });
        expect(d?.tipo === 'preguntar' && d.opciones.map((o) => o.id)).toEqual(['oct120', 'nov']);
    });

    it('mismo monto pero deportistas distintos → no se adivina', () => {
        expect(decidir({ pendientes: [AGO, p('sep2', 9, 200000, 'c2')] })).toBeNull();
    });

    it('sin monto leído → no se opina por monto', () => {
        expect(decidir({ pendientes: [OCT], monto: null })).toBeNull();
    });
});

describe('auditoría Monster 19-20 nov 2026 (nombres inventados)', () => {
    // Cobro de $300.000 con un primer abono aprobado de $150.000 (el 10-nov); el 19-nov llegan otros $150.000.
    const PARCIAL = { id: 'nov-torneo', amount: 300000, amount_paid: 150000, concept: 'Torneo Copa Ficticia - Mateo Prueba' };

    it('(a)/(f) el segundo abono por el saldo exacto, SIN la palabra «saldo», va al mismo cobro parcial (no a «ya registrado»)', () => {
        const d = decidir({ pendientes: [], parciales: [PARCIAL], monto: 150000 });
        expect(d).toMatchObject({ tipo: 'a_la_escuela', codigo: 'saldo_de_parcial', pagoId: 'nov-torneo' });
        expect((d as any).resumen).toContain('abonado $150.000 de $300.000');
        expect((d as any).resumen).toContain('MISMO cobro');
        expect((d as any).resumen).toContain('$300.000)'); // 150.000 abonados + 150.000 = 300.000
    });

    it('(f) el saldo se calcula sobre lo ya abonado, no sobre un precio nuevo: otro monto no dispara la regla', () => {
        expect(decidir({ pendientes: [], parciales: [PARCIAL], monto: 140000 })).toBeNull();
    });

    it('el saldo descuenta el pronto pago congelado del parcial', () => {
        const conPronto = { ...PARCIAL, early_payment_discount_applied: 10000 };
        expect(decidir({ pendientes: [], parciales: [conPronto], monto: 140000 })).toMatchObject({ codigo: 'saldo_de_parcial' });
    });

    it('si hay un cobro pendiente por ese mismo monto, la regla del saldo no le gana (se decide como siempre)', () => {
        const d = decidir({ pendientes: [{ ...OCT, amount: 150000 }], parciales: [PARCIAL], monto: 150000 });
        expect(d?.tipo === 'a_la_escuela' && d.codigo === 'saldo_de_parcial').toBe(false);
    });

    it('(b) pagó el valor con 5 % de pronto pago ($332.500 de $350.000): cuadra, no es un abono ni «quedan $17.500»', () => {
        const conDescuento: PagoPendiente = { ...OCT, id: 'clinica', amount: 350000, descuento: 17500 };
        const d = decidir({ pendientes: [conDescuento], monto: 332500 });
        // `null` = sin opinión: sigue el camino normal y se estampa en ESE cobro (no `monto_no_cuadra`).
        expect(d).toBeNull();
        const sinDescuento: PagoPendiente = { ...OCT, id: 'clinica', amount: 350000 };
        expect(decidir({ pendientes: [sinDescuento], monto: 332500 })).toMatchObject({ tipo: 'a_la_escuela', codigo: 'monto_no_cuadra' });
    });
});

// ─── Mutaciones sobrevivientes de la auditoría 5 de pruebas (M05, M08, M09, M11, M14) ─────────────────────────────
describe('auditoría 5 de pruebas: huecos que dejaban vivas M05, M08, M09, M11 y M14', () => {
    const men = (id: string, amount: number, mes: number, atleta = 'Laura Peña', child = 'c1'): PagoPendiente => ({
        id, amount, concept: `Mensualidad ${String(mes).padStart(2, '0')}/2026`, due_date: `2026-${String(mes).padStart(2, '0')}-05`,
        child_id: child, atleta, categoria: 'mensualidad',
    });
    const O = men('oct', 150000, 10);
    const N = men('nov', 150000, 11);

    it('M05: dos cobros cuadran por el recargo del enlace y nada lo aclara → se PREGUNTA (nunca el más antiguo)', () => {
        const d = decidirCobroPorTexto({
            pendientes: [O, N], parciales: [], monto: 154500, lectura: leerTextosDelComprobante(null, [], [O, N]), permiteAbonos: false,
            recargos: new Map([['oct', [154500]], ['nov', [154500]]]), textos: [],
        });
        expect(d).toEqual({ tipo: 'preguntar', opciones: [O, N] });
        // Con el pie «noviembre», ese.
        const conMes = decidirCobroPorTexto({
            pendientes: [O, N], parciales: [], monto: 154500, lectura: leerTextosDelComprobante('noviembre', [], [O, N]), permiteAbonos: false,
            recargos: new Map([['oct', [154500]], ['nov', [154500]]]), textos: ['noviembre'],
        });
        expect(conMes).toEqual({ tipo: 'aplicar', pago: N, motivo: 'recargo' });
    });

    it('M08: CON abonos, monto mayor que los dos posibles y sin recordatorio → se pregunta (no «sin opinión»)', () => {
        const d = decidirCobroPorTexto({
            pendientes: [O, N], parciales: [], monto: 160000, lectura: leerTextosDelComprobante(null, [], [O, N]), permiteAbonos: true, textos: [],
        });
        expect(d).toEqual({ tipo: 'preguntar', opciones: [O, N] });
    });

    it('M09: «noviembre» y un monto que es la SUMA de otros dos cobros → no es un abono de noviembre', () => {
        const UNI: PagoPendiente = { id: 'uni', amount: 50000, concept: 'Uniforme — Laura Peña', due_date: '2026-12-10', child_id: 'c1', atleta: 'Laura Peña', categoria: 'articulos' };
        const TOR: PagoPendiente = { id: 'tor', amount: 60000, concept: 'Torneo — Laura Peña', due_date: '2026-12-12', child_id: 'c1', atleta: 'Laura Peña', categoria: 'torneo' };
        const N180 = men('nov', 180000, 11);
        const P = [N180, UNI, TOR];
        const d = decidirCobroPorTexto({ pendientes: P, parciales: [], monto: 110000, lectura: leerTextosDelComprobante('noviembre', [], P), permiteAbonos: true, textos: ['noviembre'] });
        expect(d).toBeNull(); // lo reparte la combinación (uniforme + torneo)
        // Control: un monto que NO es suma de otros sí es abono de noviembre.
        const abono = decidirCobroPorTexto({ pendientes: P, parciales: [], monto: 100000, lectura: leerTextosDelComprobante('noviembre', [], P), permiteAbonos: true, textos: ['noviembre'] });
        expect(abono).toEqual({ tipo: 'aplicar', pago: N180, motivo: 'mes_del_texto' });
    });

    it('M11: un texto LARGO sin palabra de pago que nombra al deportista y el mes cuenta; uno de contexto no', () => {
        expect(textoCuentaParaElPago('Laura Peña categoría menores del club noviembre', [O, N])).toBe(true);
        expect(textoCuentaParaElPago('el club categoría menores juega en noviembre otra vez', [O, N])).toBe(false);
    });

    it('M14: el texto nombra octubre Y noviembre y el destino es solo octubre → otro_mes', () => {
        expect(revisarDestino({ destinos: [O], pendientes: [O, N], textos: ['pago de octubre y noviembre'], monto: 150000 })?.codigo).toBe('otro_mes');
        // Control: solo octubre → no contradice.
        expect(revisarDestino({ destinos: [O], pendientes: [O, N], textos: ['pago de octubre'], monto: 150000 })).toBeNull();
    });
});

describe('auditoría 6: el recordatorio (D-A1) y lo escrito manda (D-A2)', () => {
    const SOF = { ...p('sof', 11, 145000, 'c1'), atleta: 'Sofia Ruiz' };
    const JUAN = { ...p('juan', 11, 145000, 'c2'), atleta: 'Juan Ruiz' };
    const ANA = { ...p('ana', 11, 145000, 'c3'), atleta: 'Ana Gil' };
    const rec = (id: string, monto = 145000, cobros = [id]) => ({ id, cobros, monto });
    const base = { pendientes: [SOF, JUAN], monto: 145000 };

    it('(N01) recordadoValido: solo un saliente de UN cobro (el mismo `payment_id`) y del monto del comprobante', () => {
        expect(recordadoValido(rec('sof'), 145000)).toBe(true);
        expect(recordadoValido(rec('sof', 145000, ['sof', 'juan']), 145000)).toBe(false);
        expect(recordadoValido(rec('sof', 145000, ['juan']), 145000)).toBe(false);
        expect(recordadoValido(rec('sof', 145000, []), 145000)).toBe(false);
        expect(recordadoValido(rec('sof', 146500), 145000)).toBe(false);
        expect(recordadoValido(rec('sof'), null)).toBe(false);
    });

    it('(D-A1) dos recordatorios válidos de cobros distintos → se pregunta entre ellos (no gana el más reciente)', () => {
        const d = decidir({ ...base, recordados: [rec('juan'), rec('sof')] });
        expect(d?.tipo).toBe('preguntar');
        expect(d?.tipo === 'preguntar' && d.opciones.map((o) => o.id).sort()).toEqual(['juan', 'sof']);
        // Tres hermanos, dos recordados: se pregunta SOLO entre los recordados.
        const d3 = decidir({ pendientes: [SOF, JUAN, ANA], monto: 145000, recordados: [rec('juan'), rec('sof')] });
        expect(d3?.tipo === 'preguntar' && d3.opciones.map((o) => o.id).sort()).toEqual(['juan', 'sof']);
    });

    it('(D-A1) el MISMO cobro recordado dos veces es uno → se aplica', () => {
        expect(decidir({ ...base, recordados: [rec('sof'), rec('sof')] })).toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' }, motivo: 'recordatorio' });
    });

    it('(D-A2) recordatorio de Sofía y lo escrito nombra a Juan → Juan (su cobro cuadra y es uno)', () => {
        for (const t of ['es de Juan', 'el de Juan', 'Juan', 'este es el de Juan', 'es el de Juan Ruiz']) {
            expect(decidirCobroPorTexto({ ...base, parciales: [], permiteAbonos: false, lectura: leerTextosDelComprobante(null, [t], base.pendientes), textos: [null, null, t], recordados: [rec('sof')] }))
                .toMatchObject({ tipo: 'aplicar', pago: { id: 'juan' } });
        }
    });

    it('(D-A2) lo escrito nombra a una persona del teléfono SIN cobro (personasExtra) → no se usa el recordatorio: se pregunta', () => {
        const d = decidirCobroPorTexto({
            ...base, parciales: [], permiteAbonos: false, lectura: leerTextosDelComprobante(null, [], base.pendientes),
            textos: ['es de Tomás'], personasExtra: [{ clave: 'c:c9', nombre: 'Tomás Ruiz' }], recordados: [rec('sof')],
        });
        expect(d?.tipo).toBe('preguntar');
    });

    it('(D-A2) lo escrito confirma al recordado («es de Sofía») → Sofía por el recordatorio', () => {
        expect(decidirCobroPorTexto({ ...base, parciales: [], permiteAbonos: false, lectura: leerTextosDelComprobante(null, [], base.pendientes), textos: ['es de Sofía'], recordados: [rec('sof')] }))
            .toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' }, motivo: 'recordatorio' });
    });

    it('(D-A2) quien PAGA nombrado (pagador) no cambia el destino del recordatorio', () => {
        const d = decidirCobroPorTexto({
            ...base, parciales: [], permiteAbonos: false, lectura: leerTextosDelComprobante(null, [], base.pendientes),
            textos: ['Marta'], personasExtra: [{ clave: 'p:mama', nombre: 'Marta Ruiz' }], pagador: 'p:mama', recordados: [rec('sof')],
        });
        expect(d).toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' }, motivo: 'recordatorio' });
    });

    it('(auditoría 7) textoCuentaParaElPago: un nombre suelto ya no cuenta (lo decide la ventana completa)', () => {
        expect(textoCuentaParaElPago('es de Juan', [SOF, JUAN])).toBe(false);
        expect(textoCuentaParaElPago('mañana Juan no va', [SOF, JUAN])).toBe(false);
        expect(textoCuentaParaElPago('Juan noviembre', [SOF, JUAN])).toBe(true);
        expect(textoCuentaParaElPago('pago de Juan', [SOF, JUAN])).toBe(true);
    });
});

// ─── Auditoría 7 (N1, N3, N4, N7 y las mutaciones sobrevivientes): dejar de adivinar texto libre ─────────────────────

describe('auditoría 7: regla del nombre de pila y del texto que se entiende', () => {
    const SOF = { ...p('sof', 11, 145000, 'c1'), atleta: 'Sofia Ruiz' };
    const JUAN = { ...p('juan', 11, 145000, 'c2'), atleta: 'Juan Ruiz' };
    const JB = { ...p('jb', 11, 145000, 'c2'), atleta: 'Juan Bueno' };
    const rec = (id: string, monto = 145000) => ({ id, cobros: [id], monto });
    const con = (pendientes: PagoPendiente[], ventana: (string | null)[], o: Partial<Parameters<typeof decidirCobroPorTexto>[0]> = {}) =>
        decidirCobroPorTexto({
            pendientes, parciales: [], monto: 145000, permiteAbonos: false,
            lectura: leerTextosDelComprobante(null, ventana, pendientes), textos: ventana, ventana, ...o,
        });

    it('nombresDePila: por nombre de pila como palabra completa; nunca por apellido ni palabra común; homónimos exigen la palabra que los distingue', () => {
        const ps = [{ clave: 'a', nombre: 'Sofía Ruiz' }, { clave: 'b', nombre: 'Juan Bueno' }, { clave: 'c', nombre: 'Paz Gómez' }];
        expect([...nombresDePila(['es de Sofia'], ps).nombradas]).toEqual(['a']);
        expect(nombresDePila(['Ruiz'], ps)).toEqual({ nombradas: new Set(), dudoso: false });
        expect(nombresDePila(['bueno gracias'], ps)).toEqual({ nombradas: new Set(), dudoso: false });
        expect(nombresDePila(['sofiaa'], ps).nombradas.size).toBe(0);
        expect(nombresDePila(['que la paz'], ps)).toEqual({ nombradas: new Set(), dudoso: true });
        const jj = [{ clave: 'j1', nombre: 'Juan Ruiz' }, { clave: 'j2', nombre: 'Juan David Ruiz' }];
        expect(nombresDePila(['Juan Ruiz'], jj)).toEqual({ nombradas: new Set(), dudoso: true });
        expect([...nombresDePila(['Juan David'], jj).nombradas]).toEqual(['j2']);
        expect(nombresDePila(['Abril'], [{ clave: 'x', nombre: 'Abril Gómez' }]).dudoso).toBe(true);
        expect(nombresDePila([null, ''], ps)).toEqual({ nombradas: new Set(), dudoso: false });
        for (const w of ['bueno', 'cruz', 'rico', 'franco', 'santos', 'alegria', 'paz', 'victoria', 'angel', 'luz', 'rosa', 'mercedes', 'gloria', 'dolores', 'consuelo', 'esperanza', 'fe', 'sol', 'mar', 'cielo', 'reina']) {
            expect(PALABRAS_COMUNES.has(w), w).toBe(true);
        }
        expect(nombraDeportista('Sofía', [SOF, JUAN])).toBe(true);
        expect(nombraDeportista('Ruiz', [SOF, JUAN])).toBe(false);
    });

    it('textoEntendido / hayNegacionODuda', () => {
        const ps = [{ clave: 'a', nombre: 'Sofía Ruiz' }];
        expect(textoEntendido('Buenas tardes profe, envío el pago de noviembre de Sofía Ruiz 🙏 $145.000', ps)).toBe(true);
        expect(textoEntendido('', ps)).toBe(true);
        expect(textoEntendido('Sofía viene mañana', ps)).toBe(false);
        expect(textoEntendido('ese no es de Sofía', ps)).toBe(false);
        expect(textoEntendido('creo que es de Sofía', ps)).toBe(false);
        for (const t of ['no', 'ese no', 'no es de Sofía', 'no sé', 'creo que de Juan', 'tal vez el de Juan', 'puede ser', 'quizás', 'ni idea']) {
            expect(hayNegacionODuda(t), t).toBe(true);
        }
        for (const t of ['es de Juan', 'noviembre', 'la 2', 'ninguno', 'todos']) expect(hayNegacionODuda(t), t).toBe(false);
    });

    it('(N1) un apellido que es palabra común no se lleva la plata: «bueno» con Juan Bueno → el recordatorio de Sofía', () => {
        for (const v of [['bueno'], ['ok bueno'], ['bueno gracias'], ['Bueno gracias'], ['listo gracias']]) {
            expect(con([SOF, JB], v, { recordados: [rec('sof')] }), v[0]).toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' }, motivo: 'recordatorio' });
        }
    });

    it('(N1) un nombre de pila que es palabra común (Paz, Victoria) no decide nada → se pregunta', () => {
        const LUZ = { ...p('luz', 11, 145000, 'c1'), atleta: 'Luz Gómez' };
        const PAZ = { ...p('paz', 11, 145000, 'c2'), atleta: 'Paz Gómez' };
        expect(con([LUZ, PAZ], ['que la paz'], { recordados: [rec('luz')] })?.tipo).toBe('preguntar');
        const VIC = { ...p('vic', 11, 145000, 'c2'), atleta: 'Victoria Gil' };
        expect(con([SOF, VIC], ['victoria!'], { recordados: [rec('sof')] })?.tipo).toBe('preguntar');
    });

    it('(N3) un texto entendido que nombra a OTRO por su nombre de pila → ese (su único cobro cuadra), nunca el recordado', () => {
        for (const t of ['es de Juan, gracias profe', 'buenas tardes es de juan', 'el de juan señora', 'el de juan porfavor', 'de juan bendiciones']) {
            expect(con([SOF, JUAN], [t], { recordados: [rec('sof')] }), t).toMatchObject({ tipo: 'aplicar', pago: { id: 'juan' } });
        }
    });

    it('(N3/N4) negación, duda o texto que no se entiende → ni el recordado ni el nombrado: se pregunta', () => {
        for (const t of ['no es de sofia es de juan', 'es de Juan no de Sofía', 'ese no es de sofia', 'eso no es de sofia', 'creo que no es de sofia',
            'no sé creo que de Juan', 'Juan viene mañana', 'saludos de juan, mañana no va', 'tal vez el de juan']) {
            const d = con([SOF, JUAN], [t], { recordados: [rec('sof')] });
            expect(d?.tipo, t).toBe('preguntar');
        }
    });

    it('(N7) «Juan Ruiz» con Juan Ruiz y Juan David Ruiz, y el recordatorio de Juan David → se pregunta (homónimo de pila)', () => {
        const JD = { ...p('jd', 11, 145000, 'c3'), atleta: 'Juan David Ruiz' };
        expect(con([JUAN, JD], ['Juan Ruiz'], { recordados: [rec('jd')] })?.tipo).toBe('preguntar');
        // «Juan David» sí lo distingue. (R1, auditoría 8) «Juan» es también del otro: no avala el recordatorio, pero nombra
        // sin duda a Juan David → se aplica a él por lo escrito.
        expect(con([JUAN, JD], ['Juan David'], { recordados: [rec('jd')] })).toMatchObject({ tipo: 'aplicar', pago: { id: 'jd' }, motivo: 'mes_del_texto' });
    });

    it('(regla 4) lo escrito avala al recordado solo si nombra EXACTAMENTE ese cobro: otro mes, otro concepto u otro valor → se pregunta', () => {
        expect(con([SOF, JUAN], ['pago de noviembre de Sofía'], { recordados: [rec('sof')] })).toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' }, motivo: 'recordatorio' });
        expect(con([SOF, JUAN], ['pago de octubre de Sofía'], { recordados: [rec('sof')] })?.tipo).toBe('preguntar');
        expect(con([SOF, JUAN], ['pago del torneo'], { recordados: [rec('sof')] })?.tipo).toBe('preguntar');
        // (R8-08) Un concepto que se entiende («mensualidad») pero el recordado es el torneo → no lo avala.
        const TOR = { id: 'tor', amount: 145000, concept: 'Torneo Copa Navidad', due_date: '2026-11-20', child_id: 'c1', atleta: 'Sofia Ruiz', categoria: 'torneo' } as PagoPendiente;
        const TOR2 = { ...TOR, id: 'tor2', child_id: 'c2', atleta: 'Juan Ruiz' } as PagoPendiente;
        expect(con([TOR, TOR2], ['pago mensualidad'], { recordados: [rec('tor')] })?.tipo).toBe('preguntar');
        expect(con([TOR, TOR2], [], { recordados: [rec('tor')] })).toMatchObject({ tipo: 'aplicar', pago: { id: 'tor' } });
        expect(con([SOF, JUAN], ['envío 290.000'], { recordados: [rec('sof')] })?.tipo).toBe('preguntar');
        expect(con([SOF, JUAN], ['envío 145.000'], { recordados: [rec('sof')] })).toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' } });
        // La nota del comprobante que nombra a otro también le quita el aval (y va al nombrado: su cobro cuadra).
        expect(con([SOF, JUAN], [], { recordados: [rec('sof')], nota: 'Pago Juan' })).toMatchObject({ tipo: 'aplicar', pago: { id: 'juan' } });
        // (M40) Una persona del teléfono sin cobro (personasExtra) también es «otro».
        expect(con([SOF, JUAN], ['es de Tomás'], { recordados: [rec('sof')], personasExtra: [{ clave: 'c:c9', nombre: 'Tomás Ruiz' }] })?.tipo).toBe('preguntar');
    });

    it('(M14/M17) el nombrado cuyo cobro NO cuadra no se aplica: se pregunta (también con abonos y monto que no cuadra)', () => {
        const J200 = { ...JUAN, amount: 200000 };
        const d = con([SOF, J200], ['es de Juan'], { monto: 170000, permiteAbonos: true, recordados: [rec('sof', 170000)] });
        expect(d?.tipo).toBe('preguntar');
        expect(d?.tipo === 'preguntar' && d.opciones.map((o) => o.id).sort()).toEqual(['juan', 'sof']);
    });

    it('(M15) el nombrado con VARIOS cobros → se pregunta solo entre los suyos', () => {
        const JOCT = { ...p('joct', 10, 145000, 'c2'), atleta: 'Juan Ruiz' };
        const d = con([SOF, JOCT, JUAN], ['es de Juan'], { recordados: [rec('sof')] });
        expect(d?.tipo === 'preguntar' && d.opciones.map((o) => o.id)).toEqual(['joct', 'juan']);
    });

    it('(M18) 3c: dos cobros del mismo deportista recordados → no confirma el mes: se pregunta', () => {
        const NOV = { ...p('nov', 11, 145000, 'c1'), atleta: 'Lucía Mora' };
        const OCTL = { ...p('octl', 10, 150000, 'c1'), atleta: 'Lucía Mora' };
        expect(con([NOV, OCTL], [], { recordados: [rec('nov')] })).toBeNull();
        const d = con([NOV, OCTL], [], { recordados: [rec('nov'), rec('octl')] });
        expect(d?.tipo).toBe('preguntar');
    });

    it('(M19) 3c: lo escrito nombra a otro → el recordatorio no confirma el mes: se pregunta', () => {
        const NOV = { ...p('nov', 11, 145000, 'c1'), atleta: 'Lucía Mora' };
        const OCTL = { ...p('octl', 10, 150000, 'c1'), atleta: 'Lucía Mora' };
        const PAB = { ...p('pab', 11, 90000, 'c2'), atleta: 'Pablo Mora' };
        expect(con([NOV, OCTL, PAB], ['es de Pablo'], { recordados: [rec('nov')] })?.tipo).toBe('preguntar');
        expect(con([NOV, OCTL, PAB], ['es de Lucía'], { recordados: [rec('nov')] })).toBeNull();
    });

    it('(M20) 1b: el nombrado por el monto con recargo → ese (motivo recargo)', () => {
        const recargos = new Map([['sof', [150000]], ['juan', [150000]]]);
        expect(con([SOF, JUAN], ['es de Juan'], { monto: 150000, recargos, recordados: [rec('sof', 150000)] }))
            .toMatchObject({ tipo: 'aplicar', pago: { id: 'juan' }, motivo: 'recargo' });
        expect(con([SOF, JUAN], [], { monto: 150000, recargos, recordados: [rec('sof', 150000)] }))
            .toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' }, motivo: 'recordatorio' });
    });
});

describe('auditoría 8: sondas convertidas en pruebas (R1, R2, E1, E2, E3)', () => {
    const SOF = { ...p('sof', 11, 145000, 'c1'), atleta: 'Sofia Ruiz' };
    const JUAN = { ...p('juan', 11, 145000, 'c2'), atleta: 'Juan Ruiz' };
    const JB = { ...p('jb', 11, 145000, 'c2'), atleta: 'Juan Bueno' };
    const MC = { ...p('mc', 11, 145000, 'c1'), atleta: 'Maria Camila Ruiz' };
    const JD = { ...p('jd', 11, 145000, 'c3'), atleta: 'Juan David Ruiz' };
    const rec = (id: string, monto = 145000) => ({ id, cobros: [id], monto });
    const con = (pendientes: PagoPendiente[], ventana: (string | null)[], o: Partial<Parameters<typeof decidirCobroPorTexto>[0]> = {}) =>
        decidirCobroPorTexto({
            pendientes, parciales: [], monto: 145000, permiteAbonos: false,
            lectura: leerTextosDelComprobante(null, ventana, pendientes), textos: ventana, ventana, ...o,
        });
    const ids = (d: any) => d?.tipo === 'aplicar' ? `aplicar ${d.pago.id}` : d?.tipo === 'preguntar' ? `preguntar ${d.opciones.map((x: any) => x.id).sort()}` : String(d?.tipo ?? d);

    it('(R1/R9-1) segundo nombre de un nombre de 3 palabras: «es de Camila» con María Camila Ruiz y Juan, recordatorio de Juan → se pregunta, nunca Juan', () => {
        // (R9-1, auditoría 9) En «Nombre Apellido1 Apellido2» la segunda palabra es un apellido: ya no nombra.
        for (const t of ['es de Camila', 'el de camila', 'pago de camila gracias', 'Camila Ruiz']) {
            expect(ids(con([MC, JUAN], [t], { recordados: [rec('juan')] })), t).toBe('preguntar juan,mc');
        }
        // Por el nombre de pila sí.
        expect(ids(con([MC, JUAN], ['es de Maria Camila'], { recordados: [rec('juan')] }))).toBe('aplicar mc');
        for (const t of ['es de David', 'pago de david']) {
            expect(ids(con([SOF, JD], [t], { recordados: [rec('sof')] })), t).toBe('preguntar jd,sof');
        }
        // Con 4+ palabras el segundo nombre sí nombra.
        const MC4 = { ...MC, atleta: 'Maria Camila Ruiz Lopez' };
        for (const t of ['es de Camila', 'pago de camila gracias']) {
            expect(ids(con([MC4, JUAN], [t], { recordados: [rec('juan')] })), t).toBe('aplicar mc');
        }
        const JD4 = { ...JD, atleta: 'Juan David Ruiz Gomez' };
        expect(ids(con([SOF, JD4], ['es de David'], { recordados: [rec('sof')] }))).toBe('aplicar jd');
    });

    it('(R9-1) el apellido de un hermano en el texto o en la nota → el recordado (Sofía) o se pregunta, NUNCA el hermano', () => {
        const SPL = { ...p('spl', 11, 145000, 'c1'), atleta: 'Sofia Perez Lopez' };
        const hermano = (n: string) => ({ ...p('jx', 11, 145000, 'c2'), atleta: n });
        const ok = (d: any, t: string) => expect(['aplicar spl', 'preguntar jx,spl'], t).toContain(ids(d));
        ok(con([SPL, hermano('Juan Mora Lopez')], ['pago con mora'], { recordados: [rec('spl')] }), 'mora');
        ok(con([SPL, hermano('Juan Mora Lopez')], ['pago de la mora'], { recordados: [rec('spl')] }), 'la mora');
        ok(con([SPL, hermano('Juan Plata Lopez')], ['le envío la plata'], { recordados: [rec('spl')] }), 'plata');
        ok(con([SPL, hermano('Juan Ruiz Lopez')], [], { recordados: [rec('spl')], nota: 'ANDRES RUIZ' }), 'nota sin texto');
        ok(con([SPL, hermano('Juan Ruiz Lopez')], ['pago mensualidad'], { recordados: [rec('spl')], nota: 'ANDRES RUIZ' }), 'nota + texto');
        ok(con([SPL, hermano('Juan Ruiz Lopez')], ['ruiz gracias'], { recordados: [rec('spl')] }), 'ruiz gracias');
        // Las funciones puras: el apellido en 2ª posición de un nombre de 3 palabras no nombra.
        const ps = [{ clave: 'spl', nombre: 'Sofia Perez Lopez' }, { clave: 'jx', nombre: 'Juan Mora Lopez' }];
        expect(nombresDePila(['pago con mora'], ps, { segundoNombre: true })).toEqual({ nombradas: new Set(), dudoso: false });
    });

    it('(auditoría 9) la NOTA con una palabra del nombre de OTRA persona (no del recordado ni del pagador) no avala el recordatorio', () => {
        // Cierra «nota "Camila" sin texto vuelve al recordado Juan».
        expect(ids(con([MC, JUAN], [], { recordados: [rec('juan')], nota: 'Camila' }))).toBe('preguntar juan,mc');
        expect(ids(con([MC, JUAN], ['listo gracias'], { recordados: [rec('juan')], nota: 'Camila' }))).toBe('preguntar juan,mc');
        // Una palabra que el recordado comparte («RUIZ» del papá de los dos) no le quita el aval.
        expect(con([SOF, JUAN], [], { recordados: [rec('sof')], nota: 'ANDRES RUIZ' })).toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' }, motivo: 'recordatorio' });
        // La del pagador tampoco.
        const SPL = { ...p('spl', 11, 145000, 'c1'), atleta: 'Sofia Perez Lopez' };
        const JRL = { ...p('jrl', 11, 145000, 'c2'), atleta: 'Juan Ruiz Lopez' };
        expect(con([SPL, JRL], [], { recordados: [rec('spl')], nota: 'ANDRES RUIZ', pagador: 'p:pa', personasExtra: [{ clave: 'p:pa', nombre: 'Andres Ruiz' }] }))
            .toMatchObject({ tipo: 'aplicar', pago: { id: 'spl' }, motivo: 'recordatorio' });
        // Sin pagador identificado, «RUIZ» es solo de Juan → se pregunta (nunca Juan).
        expect(ids(con([SPL, JRL], [], { recordados: [rec('spl')], nota: 'ANDRES RUIZ' }))).toBe('preguntar jrl,spl');
        // Vocabulario de pago en la nota no cuenta.
        expect(con([SOF, JUAN], [], { recordados: [rec('sof')], nota: 'Pago mensualidad noviembre' })).toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' } });
    });

    it('(M1, auditoría 9) pronombre en vez del nombre, o «2 mensualidades» con el monto de una → se pregunta con 2+ personas', () => {
        for (const t of ['es de él', 'el de el', 'es de este', 'de ese', 'es de ella', 'son 2 mensualidades', 'pago de 2 mensualidades', 'pago de dos cuotas']) {
            expect(ids(con([SOF, JUAN], [t], { recordados: [rec('juan')] })), t).toBe('preguntar juan,sof');
        }
        // «de este mes» señala el periodo, no a una persona.
        expect(con([SOF, JUAN], ['pago de este mes'], { recordados: [rec('juan')] })).toMatchObject({ tipo: 'aplicar', pago: { id: 'juan' }, motivo: 'recordatorio' });
        // Con una sola persona con cobros, el pronombre no tiene a quién más señalar.
        const SOFOCT = { ...p('sofOct', 10, 145000, 'c1'), atleta: 'Sofia Ruiz' };
        expect(con([SOFOCT, SOF], ['es de este'], { recordados: [rec('sof')] })).toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' }, motivo: 'recordatorio' });
        expect(senalaSinNombrar('pago de esta mensualidad')).toBe(false);
        expect(senalaSinNombrar('el de noviembre')).toBe(false);
        expect(senalaSinNombrar('es de el')).toBe(true);
    });

    it('(R1) una palabra del nombre de OTRA persona (aunque el recordado la comparta) no avala el recordatorio', () => {
        expect(ids(con([SOF, JUAN], ['Ruiz'], { recordados: [rec('sof')] }))).toBe('preguntar juan,sof');
        // El nombre completo del recordado sigue yendo a él (por lo escrito).
        expect(ids(con([SOF, JUAN], ['Sofia Ruiz'], { recordados: [rec('sof')] }))).toBe('aplicar sof');
        // Lo que no es de nadie (pago, cortesía) sigue avalando.
        expect(con([SOF, JUAN], ['listo gracias'], { recordados: [rec('sof')] })).toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' }, motivo: 'recordatorio' });
        // N1 sigue cerrado: «bueno» es vocabulario de pago, no el apellido de Juan Bueno.
        for (const t of ['bueno', 'ok bueno', 'bueno gracias']) {
            expect(con([SOF, JB], [t], { recordados: [rec('sof')] }), t).toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' }, motivo: 'recordatorio' });
        }
        expect(ids(con([SOF, JB], ['que rico'], { recordados: [rec('sof')] }))).toMatch(/^preguntar/);
    });

    it('(R8-06) con texto en la ventana, la NOTA del comprobante que nombra a otro también le quita el aval al recordado', () => {
        const d = con([SOF, JUAN], ['listo gracias'], { recordados: [rec('sof')], nota: 'Pago Juan' });
        expect(d?.tipo === 'aplicar' && d.pago.id === 'sof').toBe(false);
    });

    it('(R1) segundo nombre compartido, común, o que es el nombre de pila de otra → no nombra (y no se adivina)', () => {
        const ps = [{ clave: 'mc', nombre: 'Maria Camila Ruiz Lopez' }, { clave: 'j', nombre: 'Juan Ruiz' }];
        expect([...nombresDePila(['es de camila'], ps, { segundoNombre: true }).nombradas]).toEqual(['mc']);
        // (R9-1) Con 3 palabras («Maria Camila Ruiz») la segunda puede ser apellido: no nombra.
        expect([...nombresDePila(['es de camila'], [{ clave: 'mc', nombre: 'Maria Camila Ruiz' }, { clave: 'j', nombre: 'Juan Ruiz' }], { segundoNombre: true }).nombradas]).toEqual([]);
        // Sin la opción, la regla de siempre: solo el nombre de pila.
        expect([...nombresDePila(['es de camila'], ps).nombradas]).toEqual([]);
        // Apellido como segunda palabra de un nombre de dos: nunca.
        expect([...nombresDePila(['es de ruiz'], ps, { segundoNombre: true }).nombradas]).toEqual([]);
        expect([...nombresDePila(['es de perez'], [{ clave: 'mc', nombre: 'Maria Camila Ruiz' }, { clave: 'j', nombre: 'Juan Perez' }], { segundoNombre: true }).nombradas]).toEqual([]);
        // Compartido por dos (María Camila y Sara Camila) → nadie.
        const dos = [{ clave: 'mc', nombre: 'Maria Camila Ruiz Lopez' }, { clave: 'lc', nombre: 'Sara Camila Ruiz Lopez' }];
        expect([...nombresDePila(['camila'], dos, { segundoNombre: true }).nombradas]).toEqual([]);
        // Es el nombre de pila de otra persona → dudoso.
        const pila = [{ clave: 'mc', nombre: 'Maria Camila Ruiz Lopez' }, { clave: 'c', nombre: 'Camila Perez' }];
        expect(nombresDePila(['es de camila'], pila, { segundoNombre: true }).dudoso).toBe(true);
        // Palabra común como segundo nombre («María Paz») → no nombra.
        expect([...nombresDePila(['paz'], [{ clave: 'mp', nombre: 'Maria Paz Ruiz Lopez' }, { clave: 'j', nombre: 'Juan Ruiz' }], { segundoNombre: true }).nombradas]).toEqual([]);
    });

    it('(R2) el parentesco no avala el recordatorio con dos o más personas con cobros: se pregunta', () => {
        for (const t of ['es de mi hija', 'el de la niña', 'pago de la hermana', 'es del hermano', 'el del niño gracias', 'pago de mi hijo', 'pago del deportista']) {
            expect(ids(con([SOF, JUAN], [t], { recordados: [rec('juan')] })), `${t} / rec juan`).toBe('preguntar juan,sof');
            expect(ids(con([SOF, JUAN], [t], { recordados: [rec('sof')] })), `${t} / rec sof`).toBe('preguntar juan,sof');
        }
        // Con UNA sola persona con cobros, «mi hija» no tiene a quién más señalar: el recordatorio vale.
        const SOFOCT = { ...p('sofOct', 10, 145000, 'c1'), atleta: 'Sofia Ruiz' };
        expect(con([SOFOCT, SOF], ['es de mi hija'], { recordados: [rec('sof')] })).toMatchObject({ tipo: 'aplicar', pago: { id: 'sof' }, motivo: 'recordatorio' });
    });

    it('(sondas sin cambio) «pago de los 2», «ambos», «el anterior», «el del mes pasado», «el de diciembre» → no se aplica', () => {
        for (const t of ['pago de los 2', 'es de los dos', 'pago de ambos', 'el anterior', 'el del mes pasado', 'el de diciembre']) {
            expect(con([SOF, JUAN], [t], { recordados: [rec('sof')] })?.tipo, t).not.toBe('aplicar');
        }
    });

    it('(Ana/Eva/Luciana) tres letras nombran por su nombre de pila; #215 sigue preguntando', () => {
        const ANA = { ...p('ana', 11, 145000, 'c1'), atleta: 'Ana Ruiz' };
        const LUC = { ...p('luc', 11, 145000, 'c2'), atleta: 'Luciana Ruiz' };
        const EVA = { ...p('eva', 11, 145000, 'c4'), atleta: 'Eva Ruiz' };
        expect(ids(con([ANA, LUC], ['es de Ana'], { recordados: [rec('luc')] }))).toBe('aplicar ana');
        expect(ids(con([SOF, EVA], ['es de eva'], { recordados: [rec('sof')] }))).toBe('aplicar eva');
        const hijos = [{ id: 'a', nombre: 'Ana Ruiz' }, { id: 'l', nombre: 'Luciana Ruiz' }];
        expect(hijoNombrado(['1. ANA Nov $90.000'], hijos, ['1. ANA Nov $90.000', '2. LUCIANA $90.000'])).toBeNull();
        expect(hijoNombrado(['1. ANA Nov $90.000'], hijos)?.id).toBe('a');
    });

    it('(E3) «niña», «niño», «máximo», «simón» no nombran a una deportista Nina / Nino / Máximo / Simón', () => {
        for (const w of ['nina', 'nino', 'maximo', 'simon']) expect(PALABRAS_COMUNES.has(w), w).toBe(true);
        const NINA = { ...p('nina', 11, 145000, 'c5'), atleta: 'Nina Ruiz' };
        expect(ids(con([SOF, NINA], ['el de la niña'], { recordados: [rec('sof')] }))).toMatch(/^preguntar/);
        expect(interpretarEleccion('el de la niña', [SOF, NINA])).toEqual({ tipo: 'no_entendi' });
        const MAX = { ...p('max', 11, 145000, 'c6'), atleta: 'Maximo Ruiz' };
        expect(interpretarEleccion('máximo el viernes', [SOF, MAX]).tipo).not.toBe('elegido');
        const SIM = { ...p('sim', 11, 145000, 'c7'), atleta: 'Simon Ruiz' };
        expect(ids(con([SOF, SIM], ['simón, es de él'], { recordados: [rec('sof')] }))).toMatch(/^preguntar/);
        const VIC = { ...p('vic', 11, 145000, 'c6'), atleta: 'Victoria Gil' };
        expect(interpretarEleccion('victoria', [SOF, VIC])).toEqual({ tipo: 'no_entendi' });
    });

    it('(E1) negación, exclusión, descarte y duda escrita sin tilde → se repregunta', () => {
        const el = (t: string) => interpretarEleccion(t, [SOF, JUAN]);
        for (const t of ['todos menos el de juan', 'excepto el de sofia', 'menos el de sofia', 'sin contar el de sofia', 'nunca el de sofia',
            'jamas sofia', 'jamás el de sofía', 'salvo el de sofia', 'el de sofia ya esta pago, es el otro', 'el de sofia nop', 'nel, el de juan',
            'nose el de juan', 'nose si es el de juan', 'no se si es el de juan', 'ns, el de juan', 'es el otro', 'el otro', 'sofia ya pago, es de juan',
            'el de sofia ya lo pague', 'a sofia ya le pague', 'el de sofia ya está pagado']) {
            expect(el(t).tipo, t).not.toBe('elegido');
        }
        for (const t of ['nose', 'ns', 'ni idea', 'no recuerdo', 'nop', 'nel', 'menos', 'excepto', 'sin contar', 'nunca', 'jamás', 'el otro']) {
            expect(hayNegacionODuda(t), t).toBe(true);
        }
        expect(diceYaPagado('el de sofia ya esta pago')).toBe(true);
        expect(diceYaPagado('a sofia ya le pague')).toBe(true);
        expect(diceYaPagado('pague el de sofia')).toBe(false);
        // Lo afirmativo sigue eligiendo.
        expect(el('el de juan')).toMatchObject({ tipo: 'elegido', pagos: [JUAN], motivo: 'atleta' });
        expect(el('pague el de sofia')).toMatchObject({ tipo: 'elegido', pagos: [SOF], motivo: 'atleta' });
        expect(el('2')).toMatchObject({ tipo: 'elegido', pagos: [JUAN], motivo: 'numero' });
    });

    it('(D-A4 dentro de un mismo deportista) dos cobros suyos con el mismo vencimiento → «el pendiente» / «el último» no eligen por el orden', () => {
        const A1 = { ...p('a1', 11, 145000, 'c1'), atleta: 'Sofia Ruiz', concept: 'Mensualidad 11/2026' };
        const A2 = { ...p('a2', 11, 145000, 'c1'), atleta: 'Sofia Ruiz', concept: 'Uniforme' };
        for (const t of ['el pendiente', 'el último']) expect(interpretarEleccion(t, [A1, A2]), t).toEqual({ tipo: 'no_entendi' });
        const A0 = { ...p('a0', 10, 145000, 'c1'), atleta: 'Sofia Ruiz' };
        expect(interpretarEleccion('el último', [A0, A1, A2])).toEqual({ tipo: 'acotar', opciones: [A1, A2], dicePagado: [], motivo: 'ambiguo' });
    });

    it('(E2) «el pendiente», «la deuda», «el último», «el de este mes», «lo atrasado» entre dos deportistas → nunca elige', () => {
        const SOFOCT = { ...p('sofOct', 10, 145000, 'c1'), atleta: 'Sofia Ruiz' };
        for (const t of ['el pendiente', 'el ultimo', 'el último', 'el mas viejo', 'la deuda', 'lo atrasado', 'el atrasado', 'el de este mes', 'el actual']) {
            const r = interpretarEleccion(t, [SOFOCT, JUAN]);
            expect(r.tipo, t).not.toBe('elegido');
            expect(['acotar', 'no_entendi'], t).toContain(r.tipo);
        }
        // Dentro de un mismo deportista sí: el más antiguo / el más reciente.
        expect(interpretarEleccion('el pendiente', [SOFOCT, SOF])).toMatchObject({ tipo: 'elegido', pagos: [SOFOCT], motivo: 'mas_antiguo' });
        expect(interpretarEleccion('el último', [SOFOCT, SOF])).toMatchObject({ tipo: 'elegido', pagos: [SOF], motivo: 'mas_reciente' });
    });
});
