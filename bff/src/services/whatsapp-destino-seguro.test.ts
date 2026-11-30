/**
 * El último control antes de estampar un comprobante sin preguntar (2026-11-27). Casos reales: Monster 2026-11-18
 * (la mamá con dos perfiles; «Sara Valentina … mensualidad y camisetas»), y la auditoría de 391 comprobantes:
 * Yenny Porras («Yenny» fue a octubre de la hija), Ladino («Ana María» aplicado a Jhony), vuelos/seguro en la
 * mensualidad, el mes nombrado ignorado, la clínica de las hermanas La Rotta. Datos inventados con esos patrones.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../config/supabase', () => ({ supabase: {} }));
import {
    revisarDestino, personasNombradas, conceptosDichos, sinLoNegado, personaDelCobro, textoRecibidoALaEscuela,
    cobroCreadoContradiceLoEscrito, sumarIdentidadesDeLaRpc, sinFechas, montosEscritosEn, conMontosJuntos,
} from './whatsapp-destino-seguro.service';
import { detectarOtroConcepto, decidirOtroConcepto, conceptosNombrados, mensajeOtroConcepto, motivoOtroConcepto } from './whatsapp-otro-concepto.service';
import type { PagoPendiente } from './whatsapp-receipt-matching.service';

const P = (id: string, amount: number, concept: string, extra: Partial<PagoPendiente> = {}): PagoPendiente => ({
    id, amount, concept, due_date: '2026-11-05', child_id: null, atleta: null, ...extra,
});

describe('Monster 2026-11-18: foto de $205.000 + «Sara Valentina … mensualidad y camisetas»', () => {
    const torneoMama = P('torneo', 85000, 'Copa Monster — María Paula Plazas Llanos', { categoria: 'torneo', persona: 'p:mama', atleta: 'María Paula Plazas Llanos' });
    const menSara = P('men-sara', 145000, 'Mensualidad 11/2026 - Sara Valentina Plazas Velásquez', { categoria: 'mensualidad', persona: 'u:sara', atleta: 'Sara Valentina Plazas Velásquez' });
    const camSara = P('cam-sara', 60000, 'Camisetas — Sara Valentina Plazas Velásquez', { categoria: 'articulos', persona: 'u:sara', atleta: 'Sara Valentina Plazas Velásquez' });
    const texto = 'Sara Valentina mensualidad y camisetas';

    it('con SOLO el torneo de la mamá a la vista: el texto nombra a otra persona → no se aplica', () => {
        const d = revisarDestino({
            destinos: [torneoMama], pendientes: [torneoMama], textos: [null, null, texto], monto: 205000,
            personasExtra: [{ clave: 'u:sara', nombre: 'Sara Valentina Plazas Velásquez' }], excedente: true,
        });
        expect(d?.codigo).toBe('otra_persona');
        expect(d?.resumen).toContain('Sara Valentina Plazas Velásquez');
        expect(d?.resumen).toContain('$205.000');
    });

    it('aunque no se conozca a la hija: nombra mensualidad y camisetas y el cobro es un torneo → no se aplica', () => {
        const d = revisarDestino({ destinos: [torneoMama], pendientes: [torneoMama], textos: [texto], monto: 205000 });
        expect(d?.codigo).toBe('concepto_mixto');
    });

    it('el detector de otro concepto ve los DOS conceptos (antes: la mensualidad anulaba las camisetas)', () => {
        const s = detectarOtroConcepto({ pie: null, chat: [texto] });
        expect(s?.mixto).toEqual(['mensualidad', 'uniforme']);
        // (Decisión 2026-11-27, «organizar») Con los cobros de Sara a la vista, los conceptos nombrados y la suma exacta
        // (y Sara al día: una sola mensualidad abierta), se REPARTE en esos dos cobros (cada uno en revisión).
        const d = decidirOtroConcepto(s, [torneoMama, menSara, camSara], 205000);
        expect(d).toMatchObject({ tipo: 'repartir' });
        if (d.tipo !== 'repartir') return;
        expect(d.pagos.map((p) => p.id).sort()).toEqual(['cam-sara', 'men-sara']);
        // Si Sara debiera DOS mensualidades y el texto no dice el mes, no se reparte solo: propuesta a la escuela.
        const menSaraOct = P('men-sara-oct', 145000, 'Mensualidad 10/2026 - Sara Valentina Plazas Velásquez', { categoria: 'mensualidad', persona: 'u:sara', atleta: 'Sara Valentina Plazas Velásquez', due_date: '2026-10-05' });
        const d2 = decidirOtroConcepto(s, [torneoMama, menSaraOct, menSara, camSara], 205000);
        expect(d2).toMatchObject({ tipo: 'a_la_escuela' });
        if (d2.tipo === 'a_la_escuela') {
            expect(motivoOtroConcepto(d2.senal, d2.reparto)).toMatch(/^otro_concepto: varios conceptos: mensualidad \+ uniforme /);
        }
        expect(mensajeOtroConcepto(d.senal)).toBe('Recibí tu comprobante de *mensualidad y uniforme* 📄 Se lo paso a la escuela para que lo reparta y te confirme por aquí.');
        // Sin los cobros de Sara: igual a la escuela, sin repartición.
        const sin = decidirOtroConcepto(s, [torneoMama], 205000);
        expect(sin).toMatchObject({ tipo: 'a_la_escuela' });
        if (sin.tipo === 'a_la_escuela') expect(sin.reparto).toBeUndefined();
    });

    it('lo único que se le dice a la familia: recibido, sin «Listo», sin concepto, sin saldo a favor', () => {
        const t = textoRecibidoALaEscuela(205000);
        expect(t).toBe('Recibí tu comprobante de *$205.000* 📄 Se lo paso a la escuela para que lo revise con lo que me escribiste y te confirme por aquí.');
        expect(t).not.toMatch(/Listo|torneo|saldo a favor|de más|apliqu/);
    });
});

describe('otra persona (auditoría de 391 comprobantes)', () => {
    it('Yenny Porras: «Yenny» y el cobro era de la hija → no se aplica', () => {
        const hija = P('oct-hija', 180000, 'Mensualidad 10/2026 - Valeria Porras Díaz', { child_id: 'h1', atleta: 'Valeria Porras Díaz', categoria: 'mensualidad' });
        const d = revisarDestino({
            destinos: [hija], pendientes: [hija], textos: ['Yenny'], monto: 180000,
            personasExtra: [{ clave: 'p:yenny', nombre: 'Yenny Porras Gil' }],
        });
        expect(d?.codigo).toBe('otra_persona');
    });

    it('Ladino: «Ana María» aplicado a Jhony → no se aplica', () => {
        const jhony = P('j', 150000, 'Mensualidad 11/2026 - Jhony Ladino', { persona: 'p:jhony', atleta: 'Jhony Ladino Ruiz', categoria: 'mensualidad' });
        const ana = P('a', 150000, 'Mensualidad 11/2026 - Ana María Ladino', { child_id: 'ana', atleta: 'Ana María Ladino Ruiz', categoria: 'mensualidad' });
        expect(revisarDestino({ destinos: [jhony], pendientes: [jhony, ana], textos: ['pago de Ana María'], monto: 150000 })?.codigo).toBe('otra_persona');
        // Al cobro de Ana María sí.
        expect(revisarDestino({ destinos: [ana], pendientes: [jhony, ana], textos: ['pago de Ana María'], monto: 150000 })).toBeNull();
    });

    it('La Rotta: «50% final de la Clínica para Mariana Isabel» no va al cobro de Silvana', () => {
        const silvana = P('s', 300000, 'Clínica de armadores — Silvana Sofía La Rotta Robles', { child_id: 'sil', atleta: 'Silvana Sofía La Rotta Robles', categoria: 'clase_extra' });
        const mariana = P('m', 300000, 'Clínica de armadores — Mariana Isabel La Rotta Robles', { child_id: 'mar', atleta: 'Mariana Isabel La Rotta Robles', categoria: 'clase_extra' });
        const d = revisarDestino({ destinos: [silvana], pendientes: [silvana, mariana], textos: ['comprobante del 50% final de la Clinica para Mariana Isabel'], monto: 150000 });
        expect(d?.codigo).toBe('otra_persona');
    });

    it('el apellido que comparten los hermanos solo no señala a nadie; el nombre del dueño sí deja pasar', () => {
        const a = P('a', 180000, 'Mensualidad 11/2026', { child_id: 'h1', atleta: 'Juan Pérez Gil', categoria: 'mensualidad' });
        const b = P('b', 180000, 'Mensualidad 11/2026', { child_id: 'h2', atleta: 'Ana Pérez Gil', categoria: 'mensualidad' });
        expect(personasNombradas(['pago Pérez'], [{ clave: 'c:h1', nombre: 'Juan Pérez Gil' }, { clave: 'c:h2', nombre: 'Ana Pérez Gil' }]).size).toBe(0);
        expect(revisarDestino({ destinos: [a], pendientes: [a, b], textos: ['mensualidad Juan'], monto: 180000 })).toBeNull();
    });

    it('«no es de Juliana, es de Isabella»: lo negado no cuenta', () => {
        const isa = P('i', 180000, 'Mensualidad 11/2026', { child_id: 'isa', atleta: 'Isabella Rodríguez Amórtegui', categoria: 'mensualidad' });
        const jul = P('j', 180000, 'Mensualidad 11/2026', { child_id: 'jul', atleta: 'Juliana Rodríguez Amórtegui', categoria: 'mensualidad' });
        expect(sinLoNegado('no es de Juliana, es de Isabella')).not.toContain('Juliana');
        expect(revisarDestino({ destinos: [isa], pendientes: [isa, jul], textos: ['no es de Juliana, es de Isabella'], monto: 180000 })).toBeNull();
    });
});

describe('otro concepto: lo que no es mensualidad no cae en la mensualidad', () => {
    const men = P('men', 180000, 'Mensualidad 11/2026 - LUCIA CACERES', { child_id: 'l', atleta: 'Lucia Caceres Rodriguez', categoria: 'mensualidad' });
    it.each([
        ['Anexo el pago de los vuelos de México', 'viaje'],
        ['Seguro de Maria paula y el mio', 'seguro'],
        ['Clase perfeccionamiento', 'clase_extra'],
        ['pago campeonato', 'torneo'],
        ['lo de los uniformes', 'uniforme'],
        ['matrícula', 'inscripcion'],
    ])('«%s» → %s, y no se aplica a la mensualidad', (texto, concepto) => {
        expect(conceptosNombrados(texto)).toContain(concepto);
        expect(revisarDestino({ destinos: [men], pendientes: [men], textos: [texto], monto: 708000 })?.codigo).toBe('otro_concepto');
    });

    it('«no estamos pagando la clínica, estamos pagando la mensualidad» → solo la mensualidad', () => {
        expect([...conceptosDichos([sinLoNegado('no estamos pagando la clínica, estamos pagando la mensualidad')])]).toEqual(['mensualidad']);
        expect(revisarDestino({ destinos: [men], pendientes: [men], textos: ['no estamos pagando la clínica, estamos pagando la mensualidad'], monto: 180000 })).toBeNull();
    });

    it('sin texto, o un texto que no nombra conceptos: no opina', () => {
        expect(revisarDestino({ destinos: [men], pendientes: [men], textos: [null, 'buenas tardes, adjunto pago'], monto: 180000 })).toBeNull();
    });
});

describe('mes: el que dice el texto, nunca el más antiguo', () => {
    const oct = P('oct', 180000, 'Mensualidad 10/2026', { child_id: 'h1', atleta: 'Samuel Ríos', categoria: 'mensualidad', due_date: '2026-10-05' });
    const nov = P('nov', 180000, 'Mensualidad 11/2026', { child_id: 'h1', atleta: 'Samuel Ríos', categoria: 'mensualidad', due_date: '2026-11-05' });
    const dic = P('dic', 180000, 'Mensualidad 12/2026', { child_id: 'h1', atleta: 'Samuel Ríos', categoria: 'mensualidad', due_date: '2026-12-05' });

    it('«pagué noviembre» y el elegido era octubre (el más antiguo) → no se aplica', () => {
        expect(revisarDestino({ destinos: [oct], pendientes: [oct, nov], textos: ['pagué noviembre'], monto: 180000 })?.codigo).toBe('otro_mes');
        expect(revisarDestino({ destinos: [nov], pendientes: [oct, nov], textos: ['pagué noviembre'], monto: 180000 })).toBeNull();
    });

    it('(decisión 2026-11-27) «octubre, noviembre y diciembre» con la suma de los tres → la familia dijo los meses: se reparte', () => {
        expect(revisarDestino({ destinos: [oct, nov, dic], pendientes: [oct, nov, dic], textos: ['octubre, noviembre y diciembre'], monto: 540000 })).toBeNull();
        // Si nombra solo algunos de los meses que se cubrirían, no.
        const d = revisarDestino({ destinos: [oct, nov, dic], pendientes: [oct, nov, dic], textos: ['pago de octubre'], monto: 540000 });
        expect(d).not.toBeNull();
        // Sin texto, una suma de varios meses del mismo deportista tampoco se reparte sola.
        expect(revisarDestino({ destinos: [oct, nov], pendientes: [oct, nov], textos: [], monto: 360000 })?.codigo).toBe('varios_meses');
    });

    it('dos hermanos con su mensualidad en una sola transferencia: se sigue aplicando a los dos', () => {
        const b = P('b', 180000, 'Mensualidad 10/2026', { child_id: 'h2', atleta: 'Ana Ríos', categoria: 'mensualidad', due_date: '2026-10-05' });
        expect(revisarDestino({ destinos: [oct, b], pendientes: [oct, b], textos: [], monto: 360000 })).toBeNull();
    });
});

describe('sobrante con cobros de varias personas', () => {
    it('nunca a favor de una sola por defecto', () => {
        const a = P('a', 100000, 'Mensualidad 11/2026', { child_id: 'h1', atleta: 'Juan Ríos', categoria: 'mensualidad' });
        const b = P('b', 100000, 'Torneo', { persona: 'p:mama', categoria: 'torneo' });
        expect(revisarDestino({ destinos: [a], pendientes: [a, b], textos: [], monto: 120000, excedente: true })?.codigo).toBe('varias_personas');
        expect(revisarDestino({ destinos: [a], pendientes: [a], textos: [], monto: 120000, excedente: true })).toBeNull();
    });

    it('personaDelCobro: la marca, el hijo, el nombre o el perfil propio', () => {
        expect(personaDelCobro(P('x', 1, 'c', { persona: 'u:1' }))).toBe('u:1');
        expect(personaDelCobro(P('x', 1, 'c', { child_id: 'h' }))).toBe('c:h');
        expect(personaDelCobro(P('x', 1, 'c', { atleta: 'Ana Ríos' }))).toBe('n:ana rios');
        expect(personaDelCobro(P('x', 1, 'c'))).toBe('propio');
    });
});

describe('(punto 13) crear un cobro desde el comprobante solo si lo escrito no lo contradice', () => {
    it('clínica de $250.000 (monto exacto) pero la familia escribió «mensualidad de noviembre» → contradice', () => {
        expect(cobroCreadoContradiceLoEscrito([{ motivo: 'clase_extra' }], ['mensualidad de noviembre'])).toBe(true);
    });
    it('«uniforme» y se iba a crear el uniforme → no contradice; sin texto → no contradice', () => {
        expect(cobroCreadoContradiceLoEscrito([{ motivo: 'articulos' }], ['pago del uniforme'])).toBe(false);
        expect(cobroCreadoContradiceLoEscrito([{ motivo: 'articulos' }], [])).toBe(false);
    });
    it('«mensualidad y camisetas» y solo se iba a crear el uniforme → contradice (falta la mensualidad)', () => {
        expect(cobroCreadoContradiceLoEscrito([{ motivo: 'articulos' }], ['Sara Valentina mensualidad y camisetas'])).toBe(true);
    });
    it('«seguro» y se iban a crear inscripción + seguro → contradice (la inscripción nadie la nombró)', () => {
        expect(cobroCreadoContradiceLoEscrito([{ motivo: 'inscripcion' }, { motivo: 'seguro' }], ['el seguro de accidentes'])).toBe(true);
    });
});

describe('(H2) identidades de wa_identify_by_phone (migración 20261127130507), tolerante', () => {
    it('suma llaves y nombres; sin el campo no cambia nada', () => {
        const ids = { otrosPerfiles: [] as string[], childIds: ['c1'], unregisteredIds: [] as string[], nombres: new Map<string, string>() };
        sumarIdentidadesDeLaRpc(ids, undefined, 'mama');
        expect(ids).toMatchObject({ otrosPerfiles: [], childIds: ['c1'], unregisteredIds: [] });
        sumarIdentidadesDeLaRpc(ids, {
            perfiles: [{ id: 'mama', nombre: 'Yenny' }, { id: 'mama2', nombre: 'Yenny Atleta' }],
            fichas: [{ id: 'u-sara', nombre: 'Sara Valentina Velasquez Ramírez' }],
            llaves: { parent_ids: ['mama', 'mama2'], child_ids: ['c1'], unregistered_ids: ['u-sara'] },
            varias_identidades: true,
        }, 'mama');
        expect(ids.otrosPerfiles).toEqual(['mama2']);
        expect(ids.childIds).toEqual(['c1']);
        expect(ids.unregisteredIds).toEqual(['u-sara']);
        expect(ids.nombres.get('u:u-sara')).toBe('Sara Valentina Velasquez Ramírez');
    });
    it('basura en el campo no rompe', () => {
        const ids = { otrosPerfiles: [] as string[], childIds: [] as string[], unregisteredIds: [] as string[], nombres: new Map<string, string>() };
        sumarIdentidadesDeLaRpc(ids, { llaves: { parent_ids: [null as any, 3 as any] } } as any, null);
        expect(ids.otrosPerfiles).toEqual([]);
    });
});

describe('(H2/punto 4) un único pendiente con monto que no cuadra y varias personas en el teléfono: nunca solo', () => {
    it('(I-1) sobrante: la hija sin cuenta está en el teléfono pero SIN cobros abiertos → no cuenta como otra persona', () => {
        // Decisión 2026-11-27: solo cuentan las personas con cobros abiertos distintas del dueño del cobro destino.
        // El sobrante sin texto que lo contradiga queda en REVISIÓN (nunca aprobado) y a la familia solo «recibido».
        const torneo = P('t1', 85000, 'Torneo', { persona: 'p:mama', atleta: 'Yenny' });
        const r = revisarDestino({
            destinos: [torneo], pendientes: [torneo], textos: [], monto: 100000, excedente: true,
            personasExtra: [{ clave: 'p:mama', nombre: 'Yenny' }, { clave: 'u:sara', nombre: 'Sara Valentina' }],
            pagador: 'p:mama',
        });
        expect(r).toBeNull();
    });
    it('sobrante y la hija tiene un cobro abierto (otra persona con cobros) → varias_personas', () => {
        const torneo = P('t1', 85000, 'Torneo', { persona: 'p:mama', atleta: 'Yenny' });
        const menSara = P('m-sara', 145000, 'Mensualidad noviembre', { persona: 'u:sara', atleta: 'Sara Valentina', categoria: 'mensualidad' });
        const r = revisarDestino({
            destinos: [torneo], pendientes: [torneo, menSara], textos: [], monto: 100000, excedente: true, pagador: 'p:mama',
        });
        expect(r?.codigo).toBe('varias_personas');
        expect(r?.resumen).toMatch(/es más que/);
    });
    it('una sola persona: no frena por eso', () => {
        const m = P('m1', 145000, 'Mensualidad noviembre', { persona: 'p:mama', atleta: 'Yenny' });
        expect(revisarDestino({ destinos: [m], pendientes: [m], textos: [], monto: 150000, excedente: true, personasExtra: [{ clave: 'p:mama', nombre: 'Yenny' }] })).toBeNull();
    });
});

describe('(I-1/I-3, 2026-11-27) quien escribe o paga no es «otra persona»', () => {
    const hijo = P('men-hijo', 145000, 'Mensualidad noviembre 2026 - Samuel Gómez', { child_id: 'h1', atleta: 'Samuel Gómez Ruiz', categoria: 'mensualidad' });
    const mama = { clave: 'p:mama', nombre: 'Carolina Gómez Ruiz' };

    it('(I-1 escenario A) un hijo, mensualidad de $145.000 y comprobante de $150.000 sin texto: la acudiente no cuenta', () => {
        expect(revisarDestino({
            destinos: [hijo], pendientes: [hijo], textos: [], monto: 150000, excedente: true, personasExtra: [mama], pagador: 'p:mama',
        })).toBeNull();
    });

    it('(I-1 escenario B, H16) abono de $100.000 y otro hijo con cobro: el resumen dice «menos que», no «más que»', () => {
        const otro = P('men-otro', 145000, 'Mensualidad noviembre 2026 - Ana Gómez', { child_id: 'h2', atleta: 'Ana Gómez Ruiz', categoria: 'mensualidad' });
        const r = revisarDestino({
            destinos: [hijo], pendientes: [hijo, otro], textos: [], monto: 100000, excedente: true, personasExtra: [mama], pagador: 'p:mama',
        });
        expect(r?.codigo).toBe('varias_personas');
        expect(r?.resumen).toMatch(/es menos que/);
        expect(r?.resumen).not.toMatch(/es más que/);
    });

    it('(I-3) «Hola soy María, pago de Sofía» y el cobro es de Sofía por el monto exacto → se aplica (null)', () => {
        const sofia = P('men-sofia', 145000, 'Mensualidad noviembre 2026 - Sofía Pérez', { child_id: 'sof', atleta: 'Sofía Pérez Díaz', categoria: 'mensualidad' });
        expect(revisarDestino({
            destinos: [sofia], pendientes: [sofia], textos: ['Hola soy María, pago de Sofía'], monto: 145000,
            personasExtra: [{ clave: 'p:maria', nombre: 'María Díaz Ruiz' }], pagador: 'p:maria',
        })).toBeNull();
    });

    it('(I-3) el titular de la cuenta en la nota del comprobante no cuenta como otra persona', () => {
        const nota = 'Transferencia de CAROLINA GOMEZ RUIZ';
        expect(revisarDestino({
            destinos: [hijo], pendientes: [hijo], textos: [nota], nota, monto: 145000, personasExtra: [mama], pagador: 'p:mama',
        })).toBeNull();
    });

    it('(I-3) la acudiente CON cobros propios abiertos sí cuenta: «pago de Carolina» y el cobro elegido es del hijo → otra_persona', () => {
        const suyo = P('torneo-mama', 85000, 'Torneo — Carolina Gómez', { persona: 'p:mama', atleta: 'Carolina Gómez Ruiz', categoria: 'torneo' });
        expect(revisarDestino({
            destinos: [hijo], pendientes: [hijo, suyo], textos: ['pago de Carolina'], monto: 145000, pagador: 'p:mama',
        })?.codigo).toBe('otra_persona');
    });

    it('Yenny: solo el nombre de quien escribe, sin nombrar al dueño del cobro, sigue siendo dudoso', () => {
        const hija = P('oct-hija', 180000, 'Mensualidad 10/2026 - Valeria Porras Díaz', { child_id: 'h1', atleta: 'Valeria Porras Díaz', categoria: 'mensualidad' });
        expect(revisarDestino({
            destinos: [hija], pendientes: [hija], textos: ['Yenny'], monto: 180000,
            personasExtra: [{ clave: 'p:yenny', nombre: 'Yenny Porras Gil' }], pagador: 'p:yenny',
        })?.codigo).toBe('otra_persona');
    });
});

describe('(I-2, 2026-11-27) «inscripción al torneo» / «inscripción Copa Navidad» es UN concepto: torneo', () => {
    const torneo = P('copa', 85000, 'Torneo Copa Navidad', { child_id: 'sof', atleta: 'Sofía Pérez Díaz', categoria: 'torneo' });
    const men = P('men', 145000, 'Mensualidad noviembre 2026', { child_id: 'sof', atleta: 'Sofía Pérez Díaz', categoria: 'mensualidad' });

    it.each([
        'inscripción copa navidad Sofía',
        'inscripción al torneo',
        'pago inscripcion liga de voleibol',
        'inscripción campeonato',
        'inscripción convocatoria sub 14',
    ])('«%s» → solo torneo (nunca matrícula)', (texto) => {
        expect(conceptosNombrados(texto)).toEqual(['torneo']);
        expect(detectarOtroConcepto({ pie: texto })).toMatchObject({ concepto: 'torneo' });
        expect(detectarOtroConcepto({ pie: texto })?.mixto).toBeUndefined();
    });

    it('«inscripción» o «matrícula» solas siguen siendo la matrícula', () => {
        expect(conceptosNombrados('inscripción')).toEqual(['inscripcion']);
        expect(conceptosNombrados('pago matrícula 2027')).toEqual(['inscripcion']);
    });

    it('monto exacto del torneo con el pie «inscripción copa navidad Sofía» → se aplica al torneo', () => {
        const d = decidirOtroConcepto(detectarOtroConcepto({ pie: 'inscripción copa navidad Sofía' }), [men, torneo], 85000);
        expect(d).toMatchObject({ tipo: 'aplicar', pago: { id: 'copa' } });
        expect(revisarDestino({ destinos: [torneo], pendientes: [men, torneo], textos: ['inscripción copa navidad Sofía'], monto: 85000 })).toBeNull();
        expect(cobroCreadoContradiceLoEscrito([{ motivo: 'torneo' }], ['inscripción copa navidad Sofía'])).toBe(false);
    });
});

describe('(M-10) «seguro» como adverbio no es el concepto seguro', () => {
    it('«Seguro de que ya pagué la mensualidad» → solo mensualidad; «seguro de Sofía» sí es seguro', () => {
        expect(conceptosNombrados('Seguro de que ya pagué la mensualidad')).not.toContain('seguro');
        expect(conceptosNombrados('seguro que sí')).not.toContain('seguro');
        expect(conceptosNombrados('seguro de Sofía')).toContain('seguro');
        expect(conceptosNombrados('pago del seguro de accidentes')).toContain('seguro');
    });
});

describe('(M-11) una fecha no es el mes que se paga', () => {
    const nov = P('nov', 145000, 'Mensualidad 11/2026', { child_id: 'h1', atleta: 'Samuel Gómez', categoria: 'mensualidad', due_date: '2026-11-05' });
    it('«pago de noviembre realizado el 2 de diciembre» al cobro de noviembre → no es otro_mes', () => {
        expect(sinFechas('pago de noviembre realizado el 2 de diciembre')).not.toMatch(/diciembre/);
        expect(revisarDestino({ destinos: [nov], pendientes: [nov], textos: ['pago de noviembre realizado el 2 de diciembre'], monto: 145000 })).toBeNull();
    });
    it('«pago de diciembre» al cobro de noviembre sigue siendo otro_mes', () => {
        expect(revisarDestino({ destinos: [nov], pendientes: [nov], textos: ['pago de diciembre'], monto: 145000 })?.codigo).toBe('otro_mes');
    });
});

describe('modo sombra: pérdida de automatización sin arriesgar plata', () => {
    it('(#200/#201 Illera) «pago de octubre de Ariana y Matias»: un comprobante por hermano, monto exacto de cada uno → se aplica', () => {
        const ariana = P('ari', 150000, 'Mensualidad 10/2026 - Ariana Illera', { child_id: 'c-a', atleta: 'Ariana Illera Gómez', categoria: 'mensualidad', due_date: '2026-10-05' });
        const matias = P('mat', 180000, 'Mensualidad 10/2026 - Matias Illera', { child_id: 'c-m', atleta: 'Matias Illera Gómez', categoria: 'mensualidad', due_date: '2026-10-05' });
        const texto = ['pago de octubre de Ariana y Matias Illera'];
        expect(revisarDestino({ destinos: [ariana], pendientes: [ariana, matias], textos: texto, monto: 150000 })).toBeNull();
        expect(revisarDestino({ destinos: [matias], pendientes: [ariana, matias], textos: texto, monto: 180000 })).toBeNull();
        // Si el monto NO es el del cobro (podría ser de los dos), sigue dudoso.
        expect(revisarDestino({ destinos: [ariana], pendientes: [ariana, matias], textos: texto, monto: 170000 })?.codigo).toBe('otra_persona');
    });

    it('(#166) «este mes nos vamos de viaje» es contexto, no el concepto viaje; «pago del viaje» sí', () => {
        expect(conceptosNombrados('Envío el pago de la mensualidad de Sara, este mes nos vamos de viaje')).not.toContain('viaje');
        expect(conceptosNombrados('pago del viaje a Cali')).toContain('viaje');
    });

    it('(#329) una mención débil del chat no gana a la suma exacta de dos meses del mismo deportista', () => {
        const oct = P('oct', 135000, 'Mensualidad 10/2026', { child_id: 'h1', atleta: 'Ana Ríos', categoria: 'mensualidad', due_date: '2026-10-05' });
        const nov = P('nov', 67500, 'Mensualidad 11/2026', { child_id: 'h1', atleta: 'Ana Ríos', categoria: 'mensualidad', due_date: '2026-11-05' });
        const senal = detectarOtroConcepto({ chat: ['ya le estoy pagando el uniforme también'] });
        expect(senal?.fuente).toBe('chat');
        expect(decidirOtroConcepto(senal, [oct, nov], 202500)).toEqual({ tipo: 'seguir' });
    });

    it('montosEscritosEn: «145000», «110.000», «$125.000»; un año no es un monto', () => {
        expect(montosEscritosEn(['Mensualidad noviembre 145000\nStar vivo 110.000\nMensualidad $125.000 de 2026'])).toEqual([145000, 110000, 125000]);
    });
});

describe('auditoría 5 (D5): los montos escritos no saltan el control de mes; separadores de miles', () => {
    const OCT = P('oct', 145000, 'Mensualidad 10/2026 - Luciana Reyes', { child_id: 'l', atleta: 'Luciana Reyes', categoria: 'mensualidad', due_date: '2026-10-05' });
    const NOV = P('nov', 145000, 'Mensualidad 11/2026 - Luciana Reyes', { child_id: 'l', atleta: 'Luciana Reyes', categoria: 'mensualidad', due_date: '2026-11-05' });

    it('«diciembre 145000 y enero 145000» con octubre y noviembre abiertos → otro_mes (antes: null y se repartía)', () => {
        expect(revisarDestino({ destinos: [OCT, NOV], pendientes: [OCT, NOV], textos: ['diciembre 145000 y enero 145000'], monto: 290000 })?.codigo).toBe('otro_mes');
        // Control: el mismo texto sin montos ya daba otro_mes.
        expect(revisarDestino({ destinos: [OCT, NOV], pendientes: [OCT, NOV], textos: ['diciembre y enero'], monto: 290000 })?.codigo).toBe('otro_mes');
    });

    it('«octubre 145.000 y noviembre 145.000» (los meses del reparto, con punto de miles) → se reparte (null)', () => {
        expect(revisarDestino({ destinos: [OCT, NOV], pendientes: [OCT, NOV], textos: ['octubre 145.000 y noviembre 145.000'], monto: 290000 })).toBeNull();
    });

    it.each(['125.000', '125,000', '125 000', '125k', '125 mil', '$125.000', '125000'])('montosEscritosEn(«Star vivo %s») = 125000', (x) => {
        expect(montosEscritosEn([`Star vivo ${x}`])).toEqual([125000]);
    });

    it('conMontosJuntos no toca fechas ni años', () => {
        expect(conMontosJuntos('pago 10.11.2026')).toBe('pago 10.11.2026');
        expect(montosEscritosEn(['pagado el 10/11/2026'])).toEqual([]);
    });

    it('con separadores de miles el reparto organizado de conceptos sigue valiendo («Star vivo 110.000» no se parte en «110» y «000»)', () => {
        const MEN = P('men-lu', 145000, 'Mensualidad 11/2026 - Luciana Reyes', { child_id: 'l', atleta: 'Luciana Reyes', categoria: 'mensualidad', due_date: '2026-11-05' });
        const STAR = P('star', 110000, 'Star vivo — Luciana Reyes', { child_id: 'l', atleta: 'Luciana Reyes', categoria: 'otro', due_date: '2026-11-20' });
        const textos = ['Mensualidad noviembre 145.000, Star vivo 110.000'];
        expect(revisarDestino({ destinos: [MEN, STAR], pendientes: [MEN, STAR], textos, monto: 255000 })).toBeNull();
    });
});
