/**
 * La respuesta del acudiente a «¿a cuál de tus cobros lo aplico?».
 *
 * Los casos vienen del caso real que motivó la regla: Sharik y Nathaly Zambra,
 * hermanas en Dynasty, el mismo teléfono para las dos.
 */
import { describe, it, expect } from 'vitest';
import { interpretarEleccion, loQueQueda, resumenParaLaEscuela, mesesDelTexto } from './whatsapp-eleccion-de-pago.service';
import type { PagoPendiente } from './whatsapp-receipt-matching.service';

/** Del más viejo al más nuevo, como los entrega `pagosPendientesDe`. */
const SHARIK_AGO: PagoPendiente = {
    id: 'p1', amount: 150000, concept: 'Mensualidad 08/2026 - SHARIK NICOLLE ZAMBRA HIDALGO',
    due_date: '2026-08-10', child_id: 'c-sharik', atleta: 'SHARIK NICOLLE ZAMBRA HIDALGO',
};
const NATHALY_SEP: PagoPendiente = {
    id: 'p2', amount: 150000, concept: 'Mensualidad 09/2026 - Nathaly Valenzuela',
    due_date: '2026-09-10', child_id: 'c-nathaly', atleta: 'Nathaly Valenzuela',
};
const SHARIK_SEP: PagoPendiente = {
    id: 'p3', amount: 150000, concept: 'Mensualidad 09/2026 - SHARIK NICOLLE ZAMBRA HIDALGO',
    due_date: '2026-09-10', child_id: 'c-sharik', atleta: 'SHARIK NICOLLE ZAMBRA HIDALGO',
};

const OPCIONES = [SHARIK_AGO, NATHALY_SEP, SHARIK_SEP];

describe('interpretarEleccion', () => {
    it('un número elige esa opción', () => {
        expect(interpretarEleccion('2', OPCIONES)).toEqual(
            { tipo: 'elegido', pagos: [NATHALY_SEP], motivo: 'numero' });
        expect(interpretarEleccion('la 1 por favor', OPCIONES)).toEqual(
            { tipo: 'elegido', pagos: [SHARIK_AGO], motivo: 'numero' });
    });

    it('varios números eligen varios', () => {
        const r = interpretarEleccion('1 y 3', OPCIONES);
        expect(r).toMatchObject({ tipo: 'elegido', motivo: 'numero' });
        expect((r as any).pagos.map((p: any) => p.id)).toEqual(['p1', 'p3']);
    });

    it('un monto NO se lee como número de opción', () => {
        // «pagué 150000» traía un número; leerlo como la opción 1 sería aplicar
        // plata al cobro equivocado sin que el padre lo eligiera.
        expect(interpretarEleccion('pagué 150000', OPCIONES).tipo).toBe('no_entendi');
    });

    it('«los dos» aplica a todas', () => {
        expect(interpretarEleccion('los dos', OPCIONES)).toMatchObject(
            { tipo: 'elegido', motivo: 'todos' });
        expect(interpretarEleccion('ambos porfa', OPCIONES)).toMatchObject({ motivo: 'todos' });
    });

    it('«el pendiente» entre DOS deportistas (E2, auditoría 8) → no elige: acota al más antiguo y vuelve a preguntar', () => {
        for (const frase of ['el pendiente', 'lo atrasado', 'la deuda', 'el más viejo', 'el anterior']) {
            const r = interpretarEleccion(frase, OPCIONES);
            expect(r, frase).toEqual({ tipo: 'acotar', opciones: [SHARIK_AGO], dicePagado: [], motivo: 'ambiguo' });
        }
    });

    it('«el pendiente» DENTRO de un mismo deportista sí elige el MÁS ANTIGUO', () => {
        for (const frase of ['el pendiente', 'lo atrasado', 'la deuda', 'el más viejo', 'el anterior']) {
            const r = interpretarEleccion(frase, [SHARIK_AGO, SHARIK_SEP]);
            expect(r, frase).toEqual({ tipo: 'elegido', pagos: [SHARIK_AGO], motivo: 'mas_antiguo' });
        }
        expect(interpretarEleccion('el último', [SHARIK_AGO, SHARIK_SEP])).toEqual({ tipo: 'elegido', pagos: [SHARIK_SEP], motivo: 'mas_reciente' });
    });

    it('nombrar a un hijo trae SUS cobros', () => {
        const r = interpretarEleccion('el de Sharik', OPCIONES);
        expect(r).toMatchObject({ tipo: 'elegido', motivo: 'atleta' });
        expect((r as any).pagos.map((p: any) => p.id)).toEqual(['p1', 'p3']);
    });

    it('el apellido compartido por dos hermanas NO desempata', () => {
        // «Zambra» está en las dos fichas. Resolverlo a una sería adivinar.
        const opciones = [SHARIK_AGO, { ...NATHALY_SEP, atleta: 'NATHALY ZAMBRA HIDALGO' }];
        expect(interpretarEleccion('el de Zambra', opciones).tipo).toBe('no_entendi');
    });

    it('un «no» corto cancela; dentro de una frase larga no', () => {
        expect(interpretarEleccion('no, espera', OPCIONES).tipo).toBe('cancelar');
        expect(interpretarEleccion('no sé bien cuál era, me puedes decir cuánto debo', OPCIONES).tipo)
            .toBe('no_entendi');
    });

    it('lo que no entiende NO lo resuelve al azar', () => {
        for (const frase of ['hola', 'gracias', 'ya quedó?', '']) {
            expect(interpretarEleccion(frase, OPCIONES).tipo, frase).toBe('no_entendi');
        }
    });
});

describe('loQueQueda', () => {
    it('devuelve el mes corriente cuando se pagó el atrasado', () => {
        expect(loQueQueda(OPCIONES, [SHARIK_AGO]).map((p) => p.id)).toEqual(['p2', 'p3']);
    });
    it('vacío cuando se pagó todo', () => {
        expect(loQueQueda(OPCIONES, OPCIONES)).toEqual([]);
    });
});

// ─── Lenguaje natural (Dynasty 2026-10-09; casos inventados equivalentes) ───

const JUL: PagoPendiente = { id: 'j', amount: 200000, concept: 'Mensualidad 07/2026 - Martina Ruiz',
    due_date: '2026-07-05', child_id: 'c-1', atleta: 'Martina Ruiz' };
const AGO: PagoPendiente = { ...JUL, id: 'a', concept: 'Mensualidad 08/2026 - Martina Ruiz', due_date: '2026-08-05' };
const SEP: PagoPendiente = { ...JUL, id: 's', concept: 'Mensualidad 09/2026 - Martina Ruiz', due_date: '2026-09-05' };
const TRES = [JUL, AGO, SEP];

describe('interpretarEleccion — meses, descarte y valor', () => {
    it('nombrar el mes elige ese cobro', () => {
        expect(interpretarEleccion('el de septiembre', TRES)).toEqual({ tipo: 'elegido', pagos: [SEP], motivo: 'mes' });
        expect(interpretarEleccion('Agosto', TRES)).toEqual({ tipo: 'elegido', pagos: [AGO], motivo: 'mes' });
        expect(interpretarEleccion('es el de sept', TRES)).toMatchObject({ pagos: [SEP] });
    });

    it('«julio ya lo pagué» descarta julio y acota a los otros dos', () => {
        for (const frase of ['julio ya lo pagué', 'Ya habíamos pagado julio']) {
            const r = interpretarEleccion(frase, TRES);
            expect(r, frase).toMatchObject({ tipo: 'acotar', motivo: 'descarte' });
            expect((r as any).opciones.map((p: any) => p.id), frase).toEqual(['a', 's']);
        }
        expect((interpretarEleccion('julio ya lo pagué', TRES) as any).dicePagado).toEqual([JUL]);
        // (Regla 3, auditoría 7) «no es el de julio» es una negación: no se interpreta, se vuelve a preguntar.
        expect(interpretarEleccion('no es el de julio', TRES)).toEqual({ tipo: 'no_entendi' });
    });

    it('(regla 3) si con el descarte queda uno, se le PREGUNTA por ese (descartar no es elegir)', () => {
        expect(interpretarEleccion('julio y agosto ya están pagos', TRES))
            .toEqual({ tipo: 'acotar', opciones: [SEP], motivo: 'descarte', dicePagado: [JUL, AGO] });
    });

    it('descarte + elección en la misma frase: «julio ya lo pagué, es el de agosto»', () => {
        expect(interpretarEleccion('julio ya lo pagué, es el de agosto', TRES))
            .toEqual({ tipo: 'elegido', pagos: [AGO], motivo: 'mes', dicePagado: [JUL] });
    });

    it('«el último» es el más nuevo; «el más viejo», el más antiguo', () => {
        expect(interpretarEleccion('el último', TRES)).toEqual({ tipo: 'elegido', pagos: [SEP], motivo: 'mas_reciente' });
        expect(interpretarEleccion('el más reciente', TRES)).toMatchObject({ pagos: [SEP] });
        expect(interpretarEleccion('el más viejo', TRES)).toEqual({ tipo: 'elegido', pagos: [JUL], motivo: 'mas_antiguo' });
    });

    it('discutir el valor NO elige: «2 días» no es la opción 2', () => {
        const r = interpretarEleccion('Y la mensualidad es de $160.000 porque va solo 2 días', TRES);
        expect(r).toEqual({ tipo: 'revision_escuela', valorDicho: 160000, dicePagado: [], todoPagado: false,
            razon: 'va solo 2 días' });
        expect(interpretarEleccion('el valor ahora es 160 mil, solo hace 2 clases', TRES))
            .toMatchObject({ tipo: 'revision_escuela', valorDicho: 160000 });
        expect(interpretarEleccion('ese no es el valor', TRES)).toMatchObject({ tipo: 'revision_escuela', valorDicho: null });
    });

    it('una cantidad suelta («2 clases») no es una opción', () => {
        expect(interpretarEleccion('ella solo va a 2 clases', TRES).tipo).toBe('no_entendi');
    });

    it('el monto que SÍ es el del cobro no se lee como reclamo', () => {
        expect(interpretarEleccion('el de 200.000 de agosto', TRES)).toMatchObject({ tipo: 'elegido', pagos: [AGO] });
    });

    it('«09/2026» no es un monto', () => {
        expect(interpretarEleccion('la mensualidad de 09/2026', TRES)).toMatchObject({ tipo: 'elegido', pagos: [SEP] });
    });

    it('«ya pagué todo» va a la escuela', () => {
        expect(interpretarEleccion('ya pagué todo', TRES)).toMatchObject({ tipo: 'revision_escuela', todoPagado: true });
        expect(interpretarEleccion('julio, agosto y septiembre ya están pagos', TRES))
            .toMatchObject({ tipo: 'revision_escuela', todoPagado: true });
    });

    it('un mes que tienen dos hijos acota a esos dos; el nombre desempata', () => {
        const r = interpretarEleccion('el de septiembre', OPCIONES);
        expect(r).toMatchObject({ tipo: 'acotar', motivo: 'ambiguo' });
        expect((r as any).opciones.map((p: any) => p.id)).toEqual(['p2', 'p3']);
        expect(interpretarEleccion('el de Sharik de septiembre', OPCIONES))
            .toEqual({ tipo: 'elegido', pagos: [SHARIK_SEP], motivo: 'mes' });
    });

    it('un mes que no está entre las opciones no se adivina', () => {
        expect(interpretarEleccion('el de diciembre', TRES).tipo).toBe('no_entendi');
    });
});

describe('resumenParaLaEscuela', () => {
    it('junta lo dicho antes (mes pagado) con el valor y la razón', () => {
        expect(resumenParaLaEscuela({ valorDicho: 160000, dicePagado: [], todoPagado: false, razon: 'va solo 2 días' },
            ['julio'])).toBe('La familia dice que julio ya está pagado y que su mensualidad es $160.000 (va solo 2 días). ' +
            'Mandó un comprobante y no lo apliqué a ningún cobro: revisen su plan y sus pagos.');
    });
});

describe('un deportista que se llama como un mes', () => {
    const ABRIL_AGO: PagoPendiente = { id: 'x1', amount: 120000, concept: 'Mensualidad 08/2026 - Abril Torres',
        due_date: '2026-08-05', child_id: 'c-abril', atleta: 'Abril Torres' };
    const TOMAS_AGO: PagoPendiente = { id: 'x2', amount: 120000, concept: 'Mensualidad 08/2026 - Tomás Torres',
        due_date: '2026-08-05', child_id: 'c-tomas', atleta: 'Tomás Torres' };
    it('(auditoría 7) «el de Abril»: nombre de pila que es un mes → no se adivina (ni la niña ni el mes): se repregunta', () => {
        expect(interpretarEleccion('el de Abril', [ABRIL_AGO, TOMAS_AGO])).toEqual({ tipo: 'no_entendi' });
        expect(interpretarEleccion('el de Tomás', [ABRIL_AGO, TOMAS_AGO])).toEqual({ tipo: 'elegido', pagos: [TOMAS_AGO], motivo: 'atleta' });
    });
});

describe('(sombra #169/#128) meses pegados y mal escritos', () => {
    it.each([
        ['PagoNov 2026 Gabriel Galindo Menores', [11]],
        ['pagonov', [11]],
        ['nov2026', [11]],
        ['Nov26_pago', [11]],
        ['novienbre', [11]],
        ['setiembre', [9]],
        ['estoy pagando octibre · septiembre ya pague', [10]],
        // (#237) «fue en efectivo» descarta ese mes.
        ['El pago de octubre fue en efectivo', []],
    ])('«%s» → %j', (t, meses) => {
        expect(mesesDelTexto(t as string)).toEqual(meses);
    });
});

describe('auditoría 5: orden de las opciones (D2) y números que son fechas (D3)', () => {
    const OCT_VENCIDO: PagoPendiente = {
        id: 'oct', amount: 120000, concept: 'Mensualidad 10/2026 - Sofía Ruiz', due_date: '2026-10-05', child_id: 'c-sofi', atleta: 'Sofía Ruiz',
    };
    const NOV_VIGENTE: PagoPendiente = {
        id: 'nov', amount: 145000, concept: 'Mensualidad 11/2026 - Sofía Ruiz', due_date: '2026-11-05', child_id: 'c-sofi', atleta: 'Sofía Ruiz',
    };
    // Guardadas DESORDENADAS (como las dejaba la regla 3c: primero la que cuadra por monto).
    const DESORDEN = [NOV_VIGENTE, OCT_VENCIDO];

    it.each(['el atrasado', 'lo que debo', 'el pendiente', 'la deuda', 'el viejo'])('(D2) «%s» → el MÁS VENCIDO (octubre), aunque vaya segundo', (frase) => {
        expect(interpretarEleccion(frase, DESORDEN)).toEqual({ tipo: 'elegido', pagos: [OCT_VENCIDO], motivo: 'mas_antiguo' });
        expect(interpretarEleccion(frase, [OCT_VENCIDO, NOV_VIGENTE])).toEqual({ tipo: 'elegido', pagos: [OCT_VENCIDO], motivo: 'mas_antiguo' });
    });

    it.each(['el último', 'el de este mes'])('(D2) «%s» → el VIGENTE (noviembre), aunque vaya primero', (frase) => {
        expect(interpretarEleccion(frase, DESORDEN)).toEqual({ tipo: 'elegido', pagos: [NOV_VIGENTE], motivo: 'mas_reciente' });
        expect(interpretarEleccion(frase, [OCT_VENCIDO, NOV_VIGENTE])).toEqual({ tipo: 'elegido', pagos: [NOV_VIGENTE], motivo: 'mas_reciente' });
    });

    const ORDEN = [OCT_VENCIDO, NOV_VIGENTE];
    it('(D3) nombra un mes de la lista y una fecha → manda el MES', () => {
        expect(interpretarEleccion('es el de noviembre, lo pagué el 1', ORDEN)).toMatchObject({ tipo: 'elegido', pagos: [NOV_VIGENTE], motivo: 'mes' });
        expect(interpretarEleccion('el de octubre, transferí el 2', ORDEN)).toMatchObject({ tipo: 'elegido', pagos: [OCT_VENCIDO], motivo: 'mes' });
    });

    it.each([
        'pagué el 1 de noviembre', 'lo hice a las 2', 'transferí 145.000 el 2', 'lo mandé a las 2:30', 'fue el día 1', 'hoy 2 pm',
    ])('(D3) «%s» → una fecha u hora NO es una opción', (frase) => {
        const r = interpretarEleccion(frase, ORDEN);
        expect(r.tipo === 'elegido' && r.motivo === 'numero').toBe(false);
        expect(r.tipo).not.toBe('elegido');
    });

    it.each([['2', [NOV_VIGENTE]], ['la 1', [OCT_VENCIDO]], ['opción 2', [NOV_VIGENTE]], ['1 y 2', [OCT_VENCIDO, NOV_VIGENTE]], ['la 2 por favor', [NOV_VIGENTE]]] as const)(
        '(D3) «%s» (casi todo el mensaje es el número) → esa opción', (frase, pagos) => {
            expect(interpretarEleccion(frase, ORDEN)).toEqual({ tipo: 'elegido', pagos, motivo: 'numero' });
        });
});

describe('auditoría 6: negaciones, empates y «todos» (D-A3, D-A4, D-A6) y «el día N» (N14)', () => {
    const A = NATHALY_SEP;
    const B = SHARIK_SEP;

    it('(N14) «la 2, del día 5»: «el/del día N» es una fecha, no tapa el número → la opción 2', () => {
        expect(interpretarEleccion('la 2, del día 5', [A, B])).toEqual({ tipo: 'elegido', pagos: [B], motivo: 'numero' });
        expect(interpretarEleccion('la 1 es del dia 3', [A, B])).toEqual({ tipo: 'elegido', pagos: [A], motivo: 'numero' });
    });

    it('(regla 3, auditoría 7) una negación no se interpreta: «no es de Nathaly» → se vuelve a preguntar', () => {
        expect(interpretarEleccion('no es de Nathaly', [A, B])).toEqual({ tipo: 'no_entendi' });
        expect(interpretarEleccion('el de nathaly no, el de sharik', [A, B])).toEqual({ tipo: 'no_entendi' });
    });

    it('(D-A3) negar a todos → no se entiende (nunca se aplica al negado)', () => {
        expect(interpretarEleccion('no es de nathaly ni de sharik', [A, B]).tipo).not.toBe('elegido');
    });

    it('(D-A4) «el de este mes» / «el pendiente» con dos del mismo vencimiento → no elige por el orden', () => {
        expect(interpretarEleccion('el de este mes', [A, B])).toEqual({ tipo: 'no_entendi' });
        expect(interpretarEleccion('el pendiente', [A, B])).toEqual({ tipo: 'no_entendi' });
        // (E2, auditoría 8) Entre dos deportistas «el pendiente» no elige: acota.
        expect(interpretarEleccion('el pendiente', [SHARIK_AGO, A, B])).toEqual({ tipo: 'acotar', opciones: [SHARIK_AGO], dicePagado: [], motivo: 'ambiguo' });
        expect(interpretarEleccion('el último', [SHARIK_AGO, A, B])).toEqual({ tipo: 'acotar', opciones: [A, B], dicePagado: [], motivo: 'ambiguo' });
    });

    it('(D-A6) «ninguno de los dos» cancela (ninguno); «todo bien gracias» no es «todos»; «los dos no, solo el de sharik» → Sharik', () => {
        expect(interpretarEleccion('ninguno de los dos', [A, B])).toEqual({ tipo: 'cancelar', ninguno: true });
        expect(interpretarEleccion('todo bien gracias', [A, B]).tipo).not.toBe('elegido');
        // (Regla 3) con una negación no se elige: se repregunta.
        expect(interpretarEleccion('los dos no, solo el de sharik', [A, B])).toEqual({ tipo: 'no_entendi' });
        expect(interpretarEleccion('los dos', [A, B])).toMatchObject({ tipo: 'elegido', motivo: 'todos' });
        expect(interpretarEleccion('los dos, el de nathaly y el de sharik', [A, B])).toMatchObject({ tipo: 'elegido', motivo: 'todos' });
        expect(interpretarEleccion('todo lo de sharik', [A, B])).toMatchObject({ tipo: 'elegido', pagos: [B], motivo: 'atleta' });
    });
});

describe('auditoría 7 (N2, N4, N7): solo eligen las respuestas afirmativas claras', () => {
    const SOF: PagoPendiente = { id: 'sof', amount: 145000, concept: 'Mensualidad 11/2026', due_date: '2026-11-05', child_id: 'c1', atleta: 'Sofía Ruiz' };
    const JUAN: PagoPendiente = { id: 'juan', amount: 145000, concept: 'Mensualidad 11/2026', due_date: '2026-11-05', child_id: 'c2', atleta: 'Juan Ruiz' };
    const JB: PagoPendiente = { ...JUAN, id: 'jb', atleta: 'Juan Bueno' };
    const JD: PagoPendiente = { ...JUAN, id: 'jd', child_id: 'c3', atleta: 'Juan David Ruiz' };

    it('(N2) incertidumbre → se repregunta, nunca se elige por descarte', () => {
        for (const t of ['no se creo que de juan', 'no sé, creo que de Juan', 'no me acuerdo creo que sofia', 'creo que es de Juan',
            'tal vez el de Juan', 'puede ser el de Sofía', 'no estoy segura, quizás Juan']) {
            expect(interpretarEleccion(t, [SOF, JUAN]), t).toEqual({ tipo: 'no_entendi' });
        }
    });

    it('(N4) negación en cualquier lugar → se repregunta', () => {
        for (const t of ['ese no es de sofia', 'eso no es de sofia', 'creo que no es de sofia', 'no es de sofia es de juan',
            'es de Juan no de Sofía', 'no es de Sofía, es de Juan', 'el de juan no, el de sofia', 'no, el otro', 'es el de noviembre, pero no el de sofia']) {
            expect(interpretarEleccion(t, [SOF, JUAN]), t).toEqual({ tipo: 'no_entendi' });
        }
    });

    it('un «no» puro cancela (no aplica nada); «ninguno» solo, a la escuela; «ninguno» con un nombre, se repregunta (N7)', () => {
        for (const t of ['no', 'No gracias', 'no, espera', 'no por ahora']) expect(interpretarEleccion(t, [SOF, JUAN]), t).toEqual({ tipo: 'cancelar' });
        expect(interpretarEleccion('ninguno de los dos', [SOF, JUAN])).toEqual({ tipo: 'cancelar', ninguno: true });
        expect(interpretarEleccion('ninguno, es de juan', [SOF, JUAN])).toEqual({ tipo: 'no_entendi' });
        expect(interpretarEleccion('es de juan ninguno de los otros', [SOF, JUAN])).toEqual({ tipo: 'no_entendi' });
        expect(interpretarEleccion('ninguno, el de noviembre', [SOF, JUAN])).toEqual({ tipo: 'no_entendi' });
    });

    it('«el otro» sin negar a nadie: no se sabe cuál es → se repregunta (nunca cancela ni elige)', () => {
        expect(interpretarEleccion('el otro', [SOF, JUAN])).toEqual({ tipo: 'no_entendi' });
        expect(interpretarEleccion('al otro porfa', [SOF, JUAN])).toEqual({ tipo: 'no_entendi' });
    });

    it('afirmativas claras sí eligen: número, nombre de pila, mes, todos', () => {
        expect(interpretarEleccion('2', [SOF, JUAN])).toMatchObject({ tipo: 'elegido', pagos: [JUAN], motivo: 'numero' });
        expect(interpretarEleccion('es de Juan', [SOF, JUAN])).toMatchObject({ tipo: 'elegido', pagos: [JUAN], motivo: 'atleta' });
        expect(interpretarEleccion('el de Sofía gracias', [SOF, JUAN])).toMatchObject({ tipo: 'elegido', pagos: [SOF], motivo: 'atleta' });
        expect(interpretarEleccion('los dos', [SOF, JUAN])).toMatchObject({ tipo: 'elegido', motivo: 'todos' });
    });

    it('(N1) «bueno» no es Juan Bueno; un apellido suelto no elige', () => {
        expect(interpretarEleccion('bueno', [SOF, JB]).tipo).not.toBe('elegido');
        expect(interpretarEleccion('el de Ruiz', [SOF, JUAN])).toEqual({ tipo: 'no_entendi' });
    });

    it('(N7) homónimos de pila: «Juan Ruiz» con Juan Ruiz y Juan David Ruiz → se repregunta; «Juan David» elige', () => {
        expect(interpretarEleccion('Juan Ruiz', [JUAN, JD])).toEqual({ tipo: 'no_entendi' });
        expect(interpretarEleccion('el de Juan David', [JUAN, JD])).toMatchObject({ tipo: 'elegido', pagos: [JD] });
    });
});
