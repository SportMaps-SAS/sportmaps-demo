import { describe, expect, it } from 'vitest';
import type { Medicion, Prueba, Resultado } from '@/lib/bateria/types';
import {
  armarInforme, catalogo, cerrados, compararValores, formatearFecha, formatearValor, humanizarClave,
  inferirPrueba, jornadaIdsDelInforme, resultadoAnterior, textoNivelFisico, textoProgreso, tituloJornada,
} from './informeModel';

function prueba(clave: string, grupo: Prueba['grupo'], orden: number, extra: Partial<Prueba> = {}): Prueba {
  return {
    id: `p-${clave}`, bateria_id: 'b1', clave, nombre: clave.toUpperCase(), grupo,
    calculo: grupo === 'tecnica' ? 'aciertos' : grupo === 'fisica' ? 'repeticiones' : 'medida',
    campos: [], reglas: {}, total: grupo === 'tecnica' ? 20 : null,
    unidad: grupo === 'tecnica' ? '%' : grupo === 'fisica' ? 'rep' : 'cm',
    aplica_a: null, por_posicion: {}, instructivo: null, montaje_url: null, orden, activo: true, ...extra,
  };
}

function resultado(id: string, extra: Partial<Resultado> = {}): Resultado {
  return {
    id, jornada_id: `j-${id}`, school_id: 's1', subject_type: 'child', subject_id: 'kid', team_id: null,
    posicion_key: 'punta', sexo: 'F', fecha_nacimiento: '2012-05-01', edad: 14, categoria: 'U15',
    fecha_prueba: '2026-12-01', pct_tecnico: 0.6, calif_tecnico: 'medio', pct_fisico: 0.67, calif_fisico: 'medio',
    resumen: { fortalezas: ['SAQUE'], a_mejorar: ['ABDOMINALES'] }, observacion_general: null,
    estado: 'cerrado', version: 3, cerrado_por: 'u1', cerrado_en: '2026-12-02T10:00:00Z', ...extra,
  };
}

function med(resultadoId: string, clave: string, valor: number | null, extra: Partial<Medicion> = {}): Medicion {
  return {
    resultado_id: resultadoId, prueba_clave: clave, valores: {}, valor, derivado: null, nivel: null,
    observacion: null, fecha: '2026-12-01', anotado_por: null, anotado_en: '2026-12-01T10:00:00Z', ...extra,
  };
}

const PRUEBAS: Prueba[] = [
  prueba('saque', 'tecnica', 1),
  prueba('armado', 'tecnica', 3, { aplica_a: ['armador'] }),
  prueba('levantada', 'tecnica', 4, { aplica_a: ['punta', 'central'] }),
  prueba('defensa', 'tecnica', 6),
  prueba('abdominales', 'fisica', 7),
  prueba('flexiones', 'fisica', 8),
  prueba('lumbares', 'fisica', 9),
  prueba('estatura', 'medida', 12),
  prueba('salto_carrera', 'medida', 15, { calculo: 'diferencia' }),
];

describe('Informe: progreso frente a la jornada anterior', () => {
  it('compara y da la flecha (más es mejor)', () => {
    expect(compararValores(0.7, 0.6)?.flecha).toBe('sube');
    expect(compararValores(30, 32)?.flecha).toBe('baja');
    expect(compararValores(0.5, 0.5)?.flecha).toBe('igual');
    expect(compararValores(null, 0.5)).toBeNull();
    expect(compararValores(0.5, null)).toBeNull();
  });

  it('texto: puntos en %, unidad en el resto', () => {
    expect(textoProgreso(compararValores(0.7, 0.6), '%')).toBe('+10 pts');
    expect(textoProgreso(compararValores(30, 33), 'rep')).toBe('−3 rep');
    expect(textoProgreso(compararValores(5, 5), 'cm')).toBe('Igual');
    expect(textoProgreso(null, 'cm')).toBe('');
  });

  it('anterior = el último CERRADO de otra jornada, anterior en fecha', () => {
    const actual = resultado('r3', { fecha_prueba: '2027-03-01' });
    const todos = [
      actual,
      resultado('r1', { fecha_prueba: '2026-06-01' }),
      resultado('r2', { fecha_prueba: '2026-12-01' }),
      resultado('rb', { fecha_prueba: '2027-01-15', estado: 'borrador' }),
      resultado('rf', { fecha_prueba: '2027-06-01' }),
    ];
    expect(resultadoAnterior(todos, actual)?.id).toBe('r2');
    expect(resultadoAnterior([actual], actual)).toBeNull();
  });

  it('anterior: si se conoce la batería de cada jornada, tiene que ser la misma', () => {
    const actual = resultado('r3', { fecha_prueba: '2027-03-01' });
    const todos = [actual, resultado('r1', { fecha_prueba: '2026-06-01' }), resultado('r2', { fecha_prueba: '2026-12-01' })];
    const bat = (j: string) => (j === 'j-r2' ? 'otra' : 'b1');
    expect(resultadoAnterior(todos, actual, bat)?.id).toBe('r1');
  });

  it('cerrados: solo cerrados, del más reciente al más antiguo', () => {
    const lista = cerrados([
      resultado('a', { fecha_prueba: '2026-01-01' }),
      resultado('b', { fecha_prueba: '2026-06-01', estado: 'borrador' }),
      resultado('c', { fecha_prueba: '2026-09-01' }),
    ]);
    expect(lista.map((r) => r.id)).toEqual(['c', 'a']);
  });
});

describe('Informe: contenido de la hoja Ficha', () => {
  const actual = resultado('r2', { fecha_prueba: '2026-12-01', pct_tecnico: 0.6, pct_fisico: 0.67 });
  const previo = resultado('r1', { fecha_prueba: '2026-06-01', pct_tecnico: 0.5, pct_fisico: 0.67 });
  const mediciones = [
    med('r2', 'saque', 0.8, { nivel: 'alto', observacion: '  Muy bien la zona 1 ' }),
    med('r2', 'defensa', 0.4, { nivel: 'bajo' }),
    med('r2', 'abdominales', 30, { nivel: 'bajo' }),
    med('r2', 'flexiones', 20, { nivel: 'medio' }),
    med('r2', 'lumbares', 25, { nivel: 'sin_baremo' }),
    med('r2', 'salto_carrera', 42, { derivado: 290 }),
    med('r1', 'saque', 0.6, { nivel: 'medio' }),
    med('r1', 'abdominales', 33, { nivel: 'medio' }),
    med('r1', 'salto_carrera', 42),
  ];
  const inf = armarInforme({ resultado: actual, mediciones, pruebas: PRUEBAS, anterior: previo });

  it('técnicas en orden, con % bien, % mal y calificación; la de otra posición no sale', () => {
    expect(inf.tecnicas.map((t) => t.clave)).toEqual(['saque', 'levantada', 'defensa']);
    const saque = inf.tecnicas[0];
    expect(saque.pctBien).toBe(0.8);
    expect(saque.pctMal).toBeCloseTo(0.2);
    expect(saque.calificacion).toBe('alto');
    expect(saque.observacion).toBe('Muy bien la zona 1');
  });

  it('ausentes: le tocaba (levantada, punta) y no la hizo', () => {
    const lev = inf.tecnicas.find((t) => t.clave === 'levantada')!;
    expect(lev.ausente).toBe(true);
    expect(lev.pctBien).toBeNull();
    expect(lev.pctMal).toBeNull();
    expect(inf.tecnicas.find((t) => t.clave === 'armado')).toBeUndefined();
    expect(inf.medidas.find((m) => m.clave === 'estatura')?.ausente).toBe(true);
  });

  it('nivel por prueba física; flexiones orientativo; sin baremo se dice', () => {
    const abd = inf.fisicas.find((f) => f.clave === 'abdominales')!;
    expect(abd.nivel).toBe('bajo');
    expect(inf.fisicas.find((f) => f.clave === 'flexiones')!.orientativo).toBe(true);
    expect(abd.orientativo).toBe(false);
    const lum = inf.fisicas.find((f) => f.clave === 'lumbares')!;
    expect(textoNivelFisico(lum)).toBe('Sin baremo · se mide su progreso');
    expect(textoNivelFisico({ nivel: null, ausente: true })).toBe('No la hizo');
  });

  it('progreso por prueba y del técnico/físico', () => {
    expect(inf.tecnicas[0].progreso?.flecha).toBe('sube');
    expect(inf.fisicas.find((f) => f.clave === 'abdominales')!.progreso?.flecha).toBe('baja');
    expect(inf.fisicas.find((f) => f.clave === 'flexiones')!.progreso).toBeNull();
    expect(inf.medidas.find((m) => m.clave === 'salto_carrera')!.progreso?.flecha).toBe('igual');
    expect(inf.progresoTecnico?.flecha).toBe('sube');
    expect(inf.progresoFisico?.flecha).toBe('igual');
    expect(inf.hayProgreso).toBe(true);
  });

  it('saltos marcados y con la marca como derivado', () => {
    const s = inf.medidas.find((m) => m.clave === 'salto_carrera')!;
    expect(s.esSalto).toBe(true);
    expect(s.derivado).toBe(290);
  });

  it('conclusión: fortalezas y a mejorar vienen del resumen de la base', () => {
    expect(inf.fortalezas).toEqual(['SAQUE']);
    expect(inf.aMejorar).toEqual(['ABDOMINALES']);
  });

  it('sin anterior no hay flechas', () => {
    const solo = armarInforme({ resultado: actual, mediciones, pruebas: PRUEBAS });
    expect(solo.hayProgreso).toBe(false);
    expect(solo.tecnicas.every((t) => t.progreso === null)).toBe(true);
  });
});

describe('Informe sin catálogo (la familia no lee bateria_pruebas)', () => {
  it('usa la plantilla conocida y no inventa ausentes', () => {
    const r = resultado('r9');
    const inf = armarInforme({
      resultado: r, pruebas: [],
      mediciones: [
        med('r9', 'saque', 0.75, { nivel: 'alto' }),
        med('r9', 'abdominales', 40, { nivel: 'medio' }),
        med('r9', 'salto_estatico', 30, { derivado: 270 }),
      ],
    });
    expect(inf.tecnicas.map((t) => t.nombre)).toEqual(['Saque con dirección']);
    expect(inf.fisicas.map((t) => t.nombre)).toEqual(['Abdominales (1 min)']);
    expect(inf.medidas[0].esSalto).toBe(true);
    expect([...inf.tecnicas, ...inf.fisicas, ...inf.medidas].some((f) => f.ausente)).toBe(false);
  });

  it('una clave desconocida se infiere por el tipo de nivel', () => {
    expect(inferirPrueba({ prueba_clave: 'pase_x', nivel: 'alto', valor: 0.8, derivado: null }).grupo).toBe('tecnica');
    expect(inferirPrueba({ prueba_clave: 'burpees', nivel: 'medio', valor: 25, derivado: null }).grupo).toBe('fisica');
    expect(inferirPrueba({ prueba_clave: 'plancha', nivel: 'sin_baremo', valor: 0.5, derivado: null }).grupo).toBe('fisica');
    expect(inferirPrueba({ prueba_clave: 'envergadura', nivel: null, valor: 170, derivado: null }).grupo).toBe('medida');
    expect(humanizarClave('salto_largo')).toBe('Salto largo');
  });

  it('el catálogo de la base manda sobre la plantilla', () => {
    const cat = catalogo([prueba('saque', 'tecnica', 1, { nombre: 'Saque (club)' })], [med('x', 'saque', 0.5)]);
    expect(cat.get('saque')?.nombre).toBe('Saque (club)');
  });
});

describe('Informe: formato', () => {
  it('valores', () => {
    expect(formatearValor(0.7, '%')).toBe('70 %');
    expect(formatearValor(32, 'rep')).toBe('32 rep');
    expect(formatearValor(12.5, 'cm')).toBe('12,5 cm');
    expect(formatearValor(null, 'cm')).toBe('—');
  });
  it('fechas y títulos', () => {
    expect(formatearFecha('2026-12-04')).toBe('4 dic 2026');
    expect(tituloJornada('T1 2027', '2027-02-01')).toBe('T1 2027');
    expect(tituloJornada(null, '2027-02-01')).toBe('Pruebas del 1 feb 2027');
  });
});

describe('Informe: jornadas que se leen (F2c)', () => {
  const lista = [
    resultado('a', { jornada_id: 'j2' }),
    resultado('b', { jornada_id: 'j1' }),
    resultado('c', { jornada_id: 'j2' }),
    resultado('d', { jornada_id: 'j3', estado: 'borrador' }),
    resultado('e', { jornada_id: 'j4', estado: 'anulado' }),
  ];

  it('familia: solo las jornadas de sus resultados CERRADOS, únicas y ordenadas', () => {
    expect(jornadaIdsDelInforme(lista, 'familia')).toEqual(['j1', 'j2']);
  });

  it('staff: también los borradores, nunca los anulados', () => {
    expect(jornadaIdsDelInforme(lista, 'staff')).toEqual(['j1', 'j2', 'j3']);
    expect(jornadaIdsDelInforme([], 'familia')).toEqual([]);
  });

  it('con las jornadas leídas, el progreso de la familia respeta la batería', () => {
    const actual = resultado('r3', { fecha_prueba: '2027-03-01' });
    const todos = [actual, resultado('r1', { fecha_prueba: '2026-06-01' }), resultado('r2', { fecha_prueba: '2026-12-01' })];
    const jornadas = new Map([['j-r3', 'b1'], ['j-r2', 'b-vieja'], ['j-r1', 'b1']]);
    expect(resultadoAnterior(todos, actual, (j) => jornadas.get(j))?.id).toBe('r1');
  });
});
