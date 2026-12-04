/**
 * Batería F6 — formas de la IA (spec §9b): la salida del modelo es dato NO confiable.
 * Lógica pura, sin red ni base.
 */
import { describe, expect, it } from 'vitest';
import {
    DUDA_SIN_CALCULO, SalidaInvalidaError, anonimizar, fugasDeDatos, promptGrupo,
    validarConfigurar, validarDeportista, validarGrupo, validarPlanilla, type PruebaJornada, type ResultadoFuente,
} from './bateria-ia-shapes';

const prueba = (o: Record<string, unknown>) => ({
    clave: 'saque', nombre: 'Saque', grupo: 'tecnica', calculo: 'aciertos',
    campos: [{ clave: 'z1', etiqueta: 'Zona 1', max: 5, min: null, peso: null, grupo: null }],
    total: 20, unidad: '%', aplica_a: null, por_posicion: [], reglas_ref: null, reglas_grupos: [], instructivo: null, ...o,
});
const salida = (o: Record<string, unknown> = {}) => JSON.stringify({
    nombre: 'Evaluación del club', sport_key: 'voleibol', corte_alto: 0.75, corte_bajo: 0.5, formula_fisico: 'con_nivel',
    pruebas: [prueba({})], baremo: [], categorias: null, dudas: [], marcas: [], ...o,
});

describe('validarConfigurar', () => {
    it('devuelve el payload exacto de bateria_guardar_definicion', () => {
        const p = validarConfigurar(salida());
        expect(p.definicion).toMatchObject({ nombre: 'Evaluación del club', sport_key: 'voleibol', estado: 'borrador', corte_alto: 0.75, corte_bajo: 0.5, formula_fisico: 'con_nivel' });
        expect(p.definicion.pruebas[0]).toEqual({
            clave: 'saque', nombre: 'Saque', grupo: 'tecnica', calculo: 'aciertos',
            campos: [{ clave: 'z1', etiqueta: 'Zona 1', max: 5 }], reglas: {}, total: 20, unidad: '%',
            aplica_a: null, por_posicion: {}, instructivo: null, orden: 1, activo: true,
        });
    });

    it('un tipo de cálculo inventado por la IA queda «repeticiones» con la duda y marca dudoso', () => {
        const p = validarConfigurar(salida({
            pruebas: [prueba({ clave: 'Velocidad 30m', nombre: 'Velocidad 30 m', grupo: 'fisica', calculo: 'tiempo_inverso', total: 10, unidad: 's' })],
        }));
        const v = p.definicion.pruebas[0];
        expect(v.clave).toBe('velocidad_30m');
        expect(v.calculo).toBe('repeticiones');
        expect(v.total).toBeNull();
        expect(v.campos).toEqual([{ clave: 'valor', etiqueta: 'Valor' }]);
        expect(v.reglas).toEqual({});
        expect(p.dudas.some((d) => d.texto.includes(DUDA_SIN_CALCULO) && d.texto.includes('tiempo_inverso'))).toBe(true);
        expect(p.marcas['pruebas.velocidad_30m.calculo']).toBe('dudoso');
    });

    it('aciertos sin total propone la suma de los máximos; diferencia sin referencia baja a medida', () => {
        const p = validarConfigurar(salida({
            pruebas: [
                prueba({ total: null, campos: [{ clave: 'z1', etiqueta: 'Z1', max: 7, min: null, peso: null, grupo: null }, { clave: 'z2', etiqueta: 'Z2', max: 6, min: null, peso: null, grupo: null }] }),
                prueba({ clave: 'salto', nombre: 'Salto', grupo: 'medida', calculo: 'diferencia', total: null, unidad: 'cm', reglas_ref: 'no_existe' }),
            ],
        }));
        expect(p.definicion.pruebas[0].total).toBe(13);
        expect(p.definicion.pruebas[1]).toMatchObject({ calculo: 'medida', total: null, unidad: 'cm', reglas: {} });
        expect(p.dudas.length).toBeGreaterThanOrEqual(2);
    });

    it('traduce la referencia y los topes por zona a claves válidas', () => {
        const p = validarConfigurar(salida({
            pruebas: [
                prueba({ clave: 'alcance', nombre: 'Alcance', grupo: 'medida', calculo: 'medida', total: null, unidad: 'cm' }),
                prueba({ clave: 'salto_estatico', nombre: 'Salto', grupo: 'medida', calculo: 'diferencia', total: null, unidad: 'cm', reglas_ref: 'alcance' }),
                prueba({
                    clave: 'levantada', calculo: 'calidad_ponderada', reglas_grupos: [{ grupo: 'z5', max: 7 }, { grupo: 'zz', max: 3 }],
                    campos: [{ clave: 'dentro_z5', etiqueta: 'Dentro', max: 7, min: null, peso: 1, grupo: 'z5' }, { clave: 'cerca_z5', etiqueta: 'Cerca', max: 7, min: null, peso: 0.5, grupo: 'z5' }],
                }),
            ],
        }));
        expect(p.definicion.pruebas[1].reglas).toEqual({ ref: 'alcance' });
        expect(p.definicion.pruebas[2].reglas).toEqual({ grupos: { z5: 7 } });
        expect(p.definicion.pruebas[2].campos.map((c) => c.peso)).toEqual([1, 0.5]);
    });

    it('baremo: normaliza el sexo, descarta lo inválido y los solapes, y exige fuente', () => {
        const p = validarConfigurar(salida({
            pruebas: [prueba({ clave: 'abdominales', nombre: 'Abdominales', grupo: 'fisica', calculo: 'repeticiones', total: null, unidad: 'rep' })],
            baremo: [
                { prueba_clave: 'abdominales', sexo: 'masculino', edad_min: 12, edad_max: 13, medio_min: 29, medio_max: 39, fuente: 'PROESP-Br' },
                { prueba_clave: 'abdominales', sexo: 'M', edad_min: 13, edad_max: 14, medio_min: 30, medio_max: 40, fuente: 'PROESP-Br' },
                { prueba_clave: 'abdominales', sexo: 'F', edad_min: 12, edad_max: 13, medio_min: 40, medio_max: 30, fuente: 'x' },
                { prueba_clave: 'inexistente', sexo: 'F', edad_min: 12, edad_max: 13, medio_min: 1, medio_max: 2, fuente: 'x' },
                { prueba_clave: 'abdominales', sexo: 'mujer', edad_min: 12, edad_max: 13, medio_min: 25, medio_max: 35, fuente: '' },
            ],
        }));
        expect(p.baremo).toEqual([
            { prueba_clave: 'abdominales', sexo: 'M', edad_min: 12, edad_max: 13, medio_min: 29, medio_max: 39, fuente: 'PROESP-Br' },
            { prueba_clave: 'abdominales', sexo: 'F', edad_min: 12, edad_max: 13, medio_min: 25, medio_max: 35, fuente: 'Documento del club' },
        ]);
        expect(p.marcas['baremo.abdominales']).toBe('dudoso');
    });

    it('cortes inválidos vuelven a 0,75 / 0,50; en porcentaje se pasan a fracción', () => {
        expect(validarConfigurar(salida({ corte_alto: 80, corte_bajo: 60 })).definicion).toMatchObject({ corte_alto: 0.8, corte_bajo: 0.6 });
        const mal = validarConfigurar(salida({ corte_alto: 0.4, corte_bajo: 0.6 }));
        expect(mal.definicion).toMatchObject({ corte_alto: 0.75, corte_bajo: 0.5 });
        expect(mal.marcas.cortes).toBe('dudoso');
    });

    it('categorías sin solapes; salida no-JSON o sin pruebas → error', () => {
        const p = validarConfigurar(salida({
            categorias: { temporada: 2027, filas: [
                { nombre: 'U13', anio_desde: 2014, anio_hasta: 2015, fuente: 'Fedevoleibol' },
                { nombre: 'U15', anio_desde: 2015, anio_hasta: 2016, fuente: null },
                { nombre: 'Mayores', anio_desde: null, anio_hasta: 2006, fuente: null },
            ] },
        }));
        expect(p.categorias?.filas.map((f) => f.nombre)).toEqual(['U13', 'Mayores']);
        expect(() => validarConfigurar('no soy json')).toThrow(SalidaInvalidaError);
        expect(() => validarConfigurar(salida({ pruebas: [] }))).toThrow(/pruebas/);
    });
});

describe('validarPlanilla', () => {
    const pruebas: PruebaJornada[] = [
        { clave: 'saque', nombre: 'Saque', calculo: 'aciertos', campos: [{ clave: 'z1', etiqueta: 'Z1', max: 5 }, { clave: 'z6', etiqueta: 'Z6', max: 5 }] },
    ];
    it('marca baja confianza y fuera de rango; descarta pruebas y campos desconocidos', () => {
        const r = validarPlanilla(JSON.stringify({ filas: [
            { nombre_leido: 'Laura P.', prueba_clave: 'saque', valores: [{ campo: 'z1', valor: 4, confianza: 0.95 }, { campo: 'z6', valor: 3, confianza: 0.4 }, { campo: 'zz', valor: 1, confianza: 1 }] },
            { nombre_leido: 'Sara M.', prueba_clave: 'saque', valores: [{ campo: 'z1', valor: 9, confianza: 1 }] },
            { nombre_leido: 'Otra', prueba_clave: 'inventada', valores: [{ campo: 'z1', valor: 1, confianza: 1 }] },
        ] }), pruebas);
        expect(r.descartadas).toBe(1);
        expect(r.filas[0]).toEqual({ nombre_leido: 'Laura P.', confianza: 0.4, prueba_clave: 'saque', valores: { z1: 4, z6: 3 }, campos_dudosos: ['z6'], baja_confianza: true });
        expect(r.filas[1]).toMatchObject({ confianza: 1, campos_dudosos: ['z1'], baja_confianza: true });
    });
});

describe('anonimizar y fugas', () => {
    const r = (id: string, o: Partial<ResultadoFuente> = {}): ResultadoFuente => ({
        id, subject_type: 'child', subject_id: `s-${id}`, posicion_key: 'punta', sexo: 'F', edad: 14, categoria: 'U15',
        pct_tecnico: 0.61234, calif_tecnico: 'medio', pct_fisico: 0.8, calif_fisico: 'alto', ...o,
    });
    it('solo lista blanca, ids temporales y traducción de vuelta', () => {
        const { deportistas, ids } = anonimizar(
            [r('b'), r('a')],
            [{ resultado_id: 'a', prueba_clave: 'saque', valor: 0.75, derivado: null, nivel: null }],
            new Map([['child:s-a', { resultado: r('prev', { pct_tecnico: 0.5 }), mediciones: [] }]]),
        );
        expect(Object.keys(deportistas[0]).sort()).toEqual(['anterior', 'categoria', 'edad', 'fisico', 'id', 'posicion', 'pruebas', 'sexo', 'tecnico']);
        expect(deportistas[0]).toMatchObject({ id: 'd1', tecnico: { pct: 0.612 }, anterior: { tecnico_pct: 0.5 } });
        expect(ids).toEqual({ d1: { resultado_id: 'a', subject_type: 'child', subject_id: 's-a' }, d2: { resultado_id: 'b', subject_type: 'child', subject_id: 's-b' } });
        const pr = promptGrupo(deportistas, []);
        expect(JSON.stringify(pr)).not.toContain('s-a');
        expect(fugasDeDatos(`${pr.system}\n${pr.user}`)).toEqual([]);
    });
    it('detecta teléfonos, correos y nombres prohibidos (palabra completa)', () => {
        expect(fugasDeDatos('llamar al 300 123 4567')).toContain('digitos');
        expect(fugasDeDatos('escribe a ana@club.co')).toContain('correo');
        expect(fugasDeDatos('analiza el grupo', ['Ana'])).toEqual([]);
        expect(fugasDeDatos('d1 es Ana', ['Ana'])).toEqual(['prohibido']);
        expect(fugasDeDatos('{"pct":0.7512,"edad":14}')).toEqual([]);
    });
});

describe('análisis: validación de salida', () => {
    it('grupo: filtra ids y pruebas que no existen', () => {
        const a = validarGrupo(JSON.stringify({
            resumen: 'Grupo parejo.', fortalezas: [{ texto: 'Saque', pruebas: ['saque', 'inventada'] }], debilidades: [],
            progreso: { mejoraron: [{ id: 'd1', detalle: '+10 %' }, { id: 'd99', detalle: 'x' }], retrocedieron: [] },
            propuestas: [{ titulo: 'Recepción', detalle: 'Dos sesiones', pruebas: null }],
        }), { ids: new Set(['d1']), pruebas: new Set(['saque']) });
        expect(a.fortalezas[0].pruebas).toEqual(['saque']);
        expect(a.progreso.mejoraron).toEqual([{ id: 'd1', detalle: '+10 %' }]);
    });
    it('deportista: recorta a 1000 y rechaza vacío', () => {
        expect(validarDeportista(JSON.stringify({ observacion: 'x'.repeat(1500), fortalezas: [], a_mejorar: [] })).observacion).toHaveLength(1000);
        expect(() => validarDeportista(JSON.stringify({ observacion: '  ', fortalezas: [], a_mejorar: [] }))).toThrow(SalidaInvalidaError);
    });
});
