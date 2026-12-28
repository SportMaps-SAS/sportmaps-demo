/**
 * Check 4 del veredicto (destino vs cuentas registradas), contra un caso REAL.
 *
 * 2026-09-22, CLUB DEPORTIVO BESSER: la pantalla "Transferencia exitosa" de
 * Davivienda mostró el destino como "**** 6942". La cuenta registrada de la
 * escuela es 478170006942. La comparación exacta daba DESTINO_NO_COINCIDE (rojo)
 * y la acudiente no pudo subir un comprobante legítimo de $210.000.
 */
import { describe, it, expect } from 'vitest';
import type { OcrResult } from './ocr.service';
import {
    evaluateVerdict,
    normalizeDestination,
    maskedDestinationSuffix,
    destinationMatchesRegistered,
    normalizeReference,
    formasGuardadasDeReferencia,
    filtroDeReferenciaGuardada,
    regexDeReferenciaGuardada,
    mismaReferencia,
    evaluarEvidenciaAutoAprobacion,
} from './receipt-verdict';

const BESSER_DAVIVIENDA = normalizeDestination('478170006942')!;
const TODAY = '2026-09-22';

function comprobante(over: Partial<OcrResult> = {}): OcrResult {
    return {
        amount: 210000,
        currency: 'COP',
        date: TODAY,
        time: '13:23',
        bank: 'Davivienda',
        reference: '233901',
        // Default: cuenta COMPLETA (match exacto → apto para verde). Los tests que
        // prueban el destino enmascarado/ausente lo pasan explícitamente.
        destination: '478170006942',
        destinationName: 'CLU**** BES****',
        originName: 'LAU**** PAR****',
        isReceipt: true,
        isTransactionList: false,
        missingFields: [],
        provider: 'test',
        ...over,
    };
}

function codigos(ocr: OcrResult, accounts: string[]) {
    return evaluateVerdict(ocr, {
        today: TODAY,
        expectedAmount: 210000,
        registeredAccounts: accounts,
    }).reasons.map((r) => r.code);
}

describe('maskedDestinationSuffix', () => {
    it('extrae los dígitos visibles cuando el banco enmascaró la cuenta', () => {
        expect(maskedDestinationSuffix(normalizeDestination('**** 6942'))).toBe('6942');
        expect(maskedDestinationSuffix(normalizeDestination('XXXX-6942'))).toBe('6942');
        expect(maskedDestinationSuffix(normalizeDestination('•••• 006942'))).toBe('006942');
        expect(maskedDestinationSuffix(normalizeDestination('Cuenta de ahorros **** 6942'))).toBe('6942');
    });

    it('NO trata como máscara un número corto sin asteriscos (puede ser OCR truncado)', () => {
        expect(maskedDestinationSuffix('6942')).toBeNull();
        expect(maskedDestinationSuffix(BESSER_DAVIVIENDA)).toBeNull();
    });

    it('exige al menos 4 dígitos visibles', () => {
        expect(maskedDestinationSuffix('****42')).toBeNull();
    });
});

describe('destinationMatchesRegistered', () => {
    it('igualdad exacta sigue valiendo', () => {
        expect(destinationMatchesRegistered(BESSER_DAVIVIENDA, [BESSER_DAVIVIENDA])).toBe(true);
    });

    it('destino enmascarado coincide si una cuenta registrada termina en los dígitos visibles', () => {
        expect(destinationMatchesRegistered(normalizeDestination('**** 6942'), [BESSER_DAVIVIENDA])).toBe(true);
    });

    it('destino enmascarado a OTRA cuenta no coincide', () => {
        expect(destinationMatchesRegistered(normalizeDestination('**** 1234'), [BESSER_DAVIVIENDA])).toBe(false);
    });

    it('no acepta un sufijo igual de largo que la cuenta (eso es igualdad, no máscara)', () => {
        expect(destinationMatchesRegistered('****6942', ['6942'])).toBe(false);
    });

    it('sin cuentas registradas no hay con qué cruzar', () => {
        expect(destinationMatchesRegistered('****6942', [])).toBe(false);
    });
});

describe('evaluateVerdict · check 4 (destino obligatorio para verde, SEG-26)', () => {
    it('la cuenta COMPLETA que coincide exacto → verde, sin motivo de destino', () => {
        const r = evaluateVerdict(comprobante({ destination: '478170006942' }), {
            today: TODAY,
            expectedAmount: 210000,
            registeredAccounts: [BESSER_DAVIVIENDA],
        });
        expect(r.reasons.map((x) => x.code)).not.toContain('DESTINO_NO_COINCIDE');
        expect(r.reasons.map((x) => x.code)).not.toContain('DESTINO_ENMASCARADO');
        expect(r.verdict).toBe('verde');
    });

    it('destino ENMASCARADO que coincide por sufijo → sigue VERDE (hay escuelas con solo los últimos dígitos)', () => {
        const r = evaluateVerdict(comprobante({ destination: '**** 6942' }), {
            today: TODAY,
            expectedAmount: 210000,
            registeredAccounts: [BESSER_DAVIVIENDA],
        });
        expect(r.reasons.map((x) => x.code)).not.toContain('DESTINO_NO_COINCIDE');
        expect(r.reasons.map((x) => x.code)).not.toContain('DESTINO_AUSENTE');
        expect(r.verdict).toBe('verde');
    });

    it('destino AUSENTE con cuentas registradas → amarillo (DESTINO_AUSENTE), nunca verde', () => {
        const r = evaluateVerdict(comprobante({ destination: null, destinationName: null }), {
            today: TODAY,
            expectedAmount: 210000,
            registeredAccounts: [BESSER_DAVIVIENDA],
        });
        expect(r.reasons.map((x) => x.code)).toContain('DESTINO_AUSENTE');
        expect(r.verdict).toBe('amarillo');
    });

    it('un envío enmascarado a otra cuenta sigue siendo rojo', () => {
        expect(codigos(comprobante({ destination: '**** 1234' }), [BESSER_DAVIVIENDA])).toContain('DESTINO_NO_COINCIDE');
    });

    it('sin cuentas registradas el check 4 no se evalúa (ni ausente ni enmascarado)', () => {
        const cods = codigos(comprobante({ destination: null }), []);
        expect(cods).not.toContain('DESTINO_NO_COINCIDE');
        expect(cods).not.toContain('DESTINO_AUSENTE');
    });
});

/**
 * Llaves restringidas a un concepto (payment_accounts[].only_for).
 *
 * Dynasty, 2026-10-05: el Nequi 320 429 8969 es de la dueña y SOLO recibe
 * inscripciones. Para una mensualidad el dinero sí llegó a la escuela, pero por
 * el canal de otro concepto: amarillo (revisión), nunca rojo — rechazarlo haría
 * que la familia pagara dos veces. Caso real del 2026-09-03: mensualidad de
 * septiembre pagada a ese Nequi, que la escuela terminó aprobando a mano.
 */
describe('check 4 con llaves restringidas a un concepto', () => {
    const DYNASTY_BREB = normalizeDestination('0092231411')!;
    const NEQUI_INSCRIPCIONES = normalizeDestination('320 429 8969')!;
    const base = { today: TODAY, expectedAmount: 210000 };

    it('mensualidad pagada al Nequi de inscripciones → amarillo con el motivo, no rojo', () => {
        const r = evaluateVerdict(comprobante({ destination: '320 429 8969' }), {
            ...base,
            registeredAccounts: [DYNASTY_BREB],
            restrictedAccounts: [{ value: NEQUI_INSCRIPCIONES, onlyFor: ['inscripcion'] }],
            paymentCategory: 'mensualidad',
        });
        const motivo = r.reasons.find((x) => x.code === 'DESTINO_NO_COINCIDE');
        expect(motivo?.level).toBe('amarillo');
        expect(motivo?.message).toContain('inscripciones');
        expect(motivo?.detail).toMatchObject({ cuentaRestringida: true, soloPara: ['inscripcion'], categoriaDelCobro: 'mensualidad' });
        expect(r.verdict).not.toBe('rojo');
    });

    it('inscripción al mismo Nequi (el caller ya la puso en registeredAccounts) → sin motivo de destino', () => {
        const r = evaluateVerdict(comprobante({ destination: '3204298969' }), {
            ...base,
            registeredAccounts: [DYNASTY_BREB, NEQUI_INSCRIPCIONES],
            restrictedAccounts: [],
            paymentCategory: 'inscripcion',
        });
        expect(r.reasons.map((x) => x.code)).not.toContain('DESTINO_NO_COINCIDE');
    });

    it('un destino que no es de la escuela sigue siendo rojo aunque haya llaves restringidas', () => {
        const r = evaluateVerdict(comprobante({ destination: '3001112233' }), {
            ...base,
            registeredAccounts: [DYNASTY_BREB],
            restrictedAccounts: [{ value: NEQUI_INSCRIPCIONES, onlyFor: ['inscripcion'] }],
        });
        const motivo = r.reasons.find((x) => x.code === 'DESTINO_NO_COINCIDE');
        expect(motivo?.level).toBe('rojo');
        expect(r.verdict).toBe('rojo');
    });

    it('con solo llaves restringidas cargadas el check 4 igual se evalúa', () => {
        const r = evaluateVerdict(comprobante({ destination: '3001112233' }), {
            ...base,
            registeredAccounts: [],
            restrictedAccounts: [{ value: NEQUI_INSCRIPCIONES, onlyFor: ['inscripcion'] }],
        });
        expect(r.reasons.find((x) => x.code === 'DESTINO_NO_COINCIDE')?.level).toBe('rojo');
    });
});

describe('normalizeDestination: lecturas del OCR (Dynasty 10-14 y 10-18)', () => {
    it('la O del OCR es un 0 en una cuenta numérica', () => {
        expect(normalizeDestination('OO89455111')).toBe('0089455111');
        expect(normalizeDestination('OO89 4551 11')).toBe('0089455111');
    });
    it('la llave con «@» delante es el mismo número', () => {
        expect(normalizeDestination('@3204298969')).toBe('3204298969');
    });
    it('una llave alfanumérica no se toca, salvo el «@»', () => {
        expect(normalizeDestination('@xji669')).toBe('XJI669');
        expect(normalizeDestination('LOLA2024')).toBe('LOLA2024');
    });
});

// ─── Caracterización (plan B4 §5, 2026-10-30) ───────────────────────────────
describe('caracterización: destinos que hoy ya se normalizan', () => {
    it.each([
        ['OO89455111', '0089455111'],
        ['@3204298969', '3204298969'],
        ['**** 6942', '****6942'],
        ['319 450 5150', '3194505150'],
        ['478-170-006942', '478170006942'],
        ['XJI669', 'XJI669'],
    ])('«%s» → %s', (entrada, salida) => {
        expect(normalizeDestination(entrada)).toBe(salida);
    });
});

describe('celular con indicativo (Monster 2026-10-30)', () => {
    it('«+57 319 450 5150» es el mismo Nequi que «3194505150»', () => {
        expect(normalizeDestination('+57 319 450 5150')).toBe('3194505150');
        expect(normalizeDestination('+573194505150')).toBe('3194505150');
        expect(normalizeDestination('57 319 450 5150')).toBe('3194505150');
        expect(destinationMatchesRegistered(normalizeDestination('+57 319 450 5150'), [normalizeDestination('3194505150')!])).toBe(true);
    });

    it('12 dígitos seguidos que empiezan por 573 pueden ser una cuenta: no se tocan', () => {
        expect(normalizeDestination('573194505150')).toBe('573194505150');
        expect(normalizeDestination('+57 601 234 5678')).toBe('+576012345678');
    });
});

describe('(auditoría 7 / base v7) referencia normalizada igual que el libro (_libro_ref)', () => {
    it('solo letras y dígitos ASCII, en mayúsculas; menos de 6 = sin referencia', () => {
        expect(normalizeReference('A71.REF/445-566')).toBe('A71REF445566');
        expect(normalizeReference(' m09 743-655 ')).toBe('M09743655');
        expect(normalizeReference('#12.345/6')).toBe('123456');
        expect(normalizeReference('ñ1234é5')).toBeNull();          // las letras con tilde salen: quedan 5
        expect(normalizeReference('ñ1234é56')).toBe('123456');
        expect(normalizeReference('AB-12')).toBeNull();
        expect(normalizeReference('ABC123')).toBe('ABC123');
        expect(normalizeReference('')).toBeNull();
        expect(normalizeReference(null)).toBeNull();
    });

    it('formasGuardadasDeReferencia: la del libro y la vieja (para comparar contra la norm YA guardada); vacía sin referencia', () => {
        expect(formasGuardadasDeReferencia('A71.REF/445-566')).toEqual(['A71REF445566', 'A71.REF/445566']);
        expect(formasGuardadasDeReferencia('M 0974-3655')).toEqual(['M09743655']);
        expect(formasGuardadasDeReferencia('AB-1')).toEqual([]);
        expect(formasGuardadasDeReferencia(null)).toEqual([]);
    });

    it('(E4, auditoría 8) filtroDeReferenciaGuardada: normaliza también lo GUARDADO (exactamente normalizeReference de los dos lados)', () => {
        expect(filtroDeReferenciaGuardada(null)).toBeNull();
        expect(filtroDeReferenciaGuardada('AB-1')).toBeNull();
        expect(filtroDeReferenciaGuardada('M-123456')).toBe(`receipt_reference_norm.imatch."${regexDeReferenciaGuardada('M-123456')}"`);
        expect(filtroDeReferenciaGuardada('M-123456', 'ocr_reference')).toMatch(/^ocr_reference\.imatch\."/);
        // Sin caracteres reservados de PostgREST (coma, punto, dos puntos, paréntesis) dentro del valor.
        expect(regexDeReferenciaGuardada('A,1(2)3:4.5"6')).not.toMatch(/[,.:()"]/);
        const re = new RegExp(regexDeReferenciaGuardada('M-123456')!, 'i');
        const guardadas = ['M123456', 'M123.456', 'M-123.456', 'm 123/456', 'M#123_456', '.M123456.', 'M1234567', 'XM123456', 'M12345', 'M123457', 'M1234X56'];
        for (const g of guardadas) expect(re.test(g), g).toBe(normalizeReference(g) === 'M123456');
    });

    it('(M5, auditoría 9) la norma se recorta a 64 dentro del filtro; con más, compara el PREFIJO (ya usada de más, nunca no usada de más)', () => {
        const corta = 'M' + '1'.repeat(63);
        expect(regexDeReferenciaGuardada(corta)!.endsWith('$')).toBe(true);
        const larga = 'AB' + '7'.repeat(998);
        const re = regexDeReferenciaGuardada(larga)!;
        expect(re.endsWith('$')).toBe(false);
        expect(re.replace(/\[\^a-z0-9\]\*/g, '')).toBe('^' + larga.slice(0, 64).toLowerCase());
        expect(filtroDeReferenciaGuardada(larga)!.length).toBeLessThan(800);
        // La misma lectura larga guardada sigue apareciendo.
        expect(new RegExp(re, 'i').test(larga)).toBe(true);
        expect(new RegExp(regexDeReferenciaGuardada(corta)!, 'i').test(corta + '9')).toBe(false);
    });

    it('(M5, auditoría 9) referenceCheckFailed → amarillo REFERENCIA_NO_VERIFICADA (nunca verde); con referencia ya usada manda el rojo', () => {
        const o = { amount: 100000, reference: 'M123456', isReceipt: true, isTransactionList: false, missingFields: [], date: '2026-11-30' } as any;
        const v = evaluateVerdict(o, { today: '2026-11-30', expectedAmount: 100000, referenceCheckFailed: true });
        expect(v.verdict).toBe('amarillo');
        expect(v.reasons.map((r) => r.code)).toContain('REFERENCIA_NO_VERIFICADA');
        const d = evaluateVerdict(o, { today: '2026-11-30', expectedAmount: 100000, referenceCheckFailed: true, referenceAlreadyUsed: true });
        expect(d.verdict).toBe('rojo');
        expect(d.reasons.map((r) => r.code)).not.toContain('REFERENCIA_NO_VERIFICADA');
        expect(evaluateVerdict(o, { today: '2026-11-30', expectedAmount: 100000 }).reasons.map((r) => r.code)).not.toContain('REFERENCIA_NO_VERIFICADA');
    });

    it('mismaReferencia: las dos presentes y normalizadas; sin referencia nunca es «la misma»', () => {
        expect(mismaReferencia('A71.REF/445-566', 'a71 ref 445566')).toBe(true);
        expect(mismaReferencia('12345', '54321')).toBe(false);
        expect(mismaReferencia(null, null)).toBe(false);
        expect(mismaReferencia('ABC123', 'ABC124')).toBe(false);
    });

    it('el segundo lector: dos referencias cortas (sin referencia) no cuentan como coincidentes', () => {
        const o = (reference: string) => ({ amount: 100000, reference, isReceipt: true, isTransactionList: false, missingFields: [] } as any);
        const ev = evaluarEvidenciaAutoAprobacion(o('12345'), o('99999'), { today: '2026-11-30', expectedAmount: 100000 } as any, '10:00');
        expect(ev.faltas).toContain('referencia_no_coincide');
    });
});
