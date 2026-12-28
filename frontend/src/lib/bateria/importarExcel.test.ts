/**
 * Importador del Excel de la batería. El libro se GENERA aquí con exceljs (estructura de
 * «Evaluacion_Monsters_un_trimestre.xlsx», con datos inventados): nunca el archivo real del
 * cliente, que trae datos de menores.
 */
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import type { Aspirante, Baremo, Evaluado, Prueba } from './types';
import {
  armarLotes, cruce, emparejar, leerExcelBateria, nombreCompatible, PlantillaInvalidaError,
  posicionDesdeExcel, validarCapturas, MAX_FILAS_LOTE, type Asignacion, type FilaExcel,
} from './importarExcel';

// ------------------------------------------------------------ batería (espejo de la siembra de Monster)

let orden = 0;
function prueba(p: Partial<Prueba> & Pick<Prueba, 'clave' | 'grupo' | 'calculo' | 'campos'>): Prueba {
  orden += 1;
  return {
    id: p.clave, bateria_id: 'b1', nombre: p.nombre ?? p.clave, reglas: {}, total: null, unidad: '%',
    aplica_a: null, por_posicion: {}, instructivo: null, montaje_url: null, orden, activo: true, ...p,
  };
}
const rep = (clave: string) => prueba({ clave, grupo: 'fisica', calculo: 'repeticiones', unidad: 'rep', campos: [{ clave: 'valor', max: 150 }] });
const PRUEBAS: Prueba[] = [
  prueba({ clave: 'saque', grupo: 'tecnica', calculo: 'aciertos', total: 20, campos: ['z1', 'z6', 'z5', 'adelante'].map((c) => ({ clave: c, max: 5 })) }),
  prueba({ clave: 'recepcion', grupo: 'tecnica', calculo: 'calidad_ponderada', total: 20, campos: [{ clave: 'dp', max: 20, peso: 1 }, { clave: 'p', max: 20, peso: 0.5 }, { clave: 'e', max: 20, peso: 0.5 }] }),
  prueba({ clave: 'armado', grupo: 'tecnica', calculo: 'aciertos', total: 20, aplica_a: ['armador'], campos: [{ clave: 'z4', max: 7 }, { clave: 'z3', max: 6 }, { clave: 'z2', max: 7 }] }),
  prueba({
    clave: 'levantada', grupo: 'tecnica', calculo: 'calidad_ponderada', total: 20, aplica_a: ['punta', 'central', 'opuesto', 'libero'],
    reglas: { grupos: { z5: 7, z6: 6, z1: 7 } },
    campos: [
      { clave: 'dentro_z5', max: 7, peso: 1, grupo: 'z5' }, { clave: 'cerca_z5', max: 7, peso: 0.5, grupo: 'z5' },
      { clave: 'dentro_z6', max: 6, peso: 1, grupo: 'z6' }, { clave: 'cerca_z6', max: 6, peso: 0.5, grupo: 'z6' },
      { clave: 'dentro_z1', max: 7, peso: 1, grupo: 'z1' }, { clave: 'cerca_z1', max: 7, peso: 0.5, grupo: 'z1' },
    ],
  }),
  prueba({ clave: 'ataque', grupo: 'tecnica', calculo: 'aciertos', total: 20, aplica_a: ['armador', 'punta', 'central', 'opuesto'], campos: [{ clave: 'si', max: 20 }] }),
  prueba({ clave: 'defensa', grupo: 'tecnica', calculo: 'calidad_ponderada', total: 20, campos: [{ clave: 'positiva', max: 20, peso: 1 }, { clave: 'exclamativa', max: 20, peso: 0.5 }] }),
  rep('abdominales'), rep('flexiones'), rep('lumbares'), rep('sentadillas'),
  prueba({ clave: 'flexibilidad', grupo: 'fisica', calculo: 'mejor_intento', unidad: 'cm', campos: [{ clave: 'intento_1', min: -50, max: 60 }, { clave: 'intento_2', min: -50, max: 60 }] }),
  prueba({ clave: 'estatura', grupo: 'medida', calculo: 'medida', unidad: 'cm', campos: [{ clave: 'valor', min: 60, max: 230 }] }),
  prueba({ clave: 'alcance', grupo: 'medida', calculo: 'medida', unidad: 'cm', reglas: { ref: 'estatura' }, campos: [{ clave: 'derecha', min: 80, max: 330 }, { clave: 'izquierda', min: 80, max: 330 }] }),
  prueba({ clave: 'salto_estatico', grupo: 'medida', calculo: 'diferencia', unidad: 'cm', reglas: { ref: 'alcance' }, campos: [{ clave: 'altura', min: 80, max: 420 }] }),
  prueba({ clave: 'salto_carrera', grupo: 'medida', calculo: 'diferencia', unidad: 'cm', reglas: { ref: 'alcance' }, campos: [{ clave: 'intento_1', min: 80, max: 420 }, { clave: 'intento_2', min: 80, max: 420 }] }),
  prueba({ clave: 'salto_bloqueo', grupo: 'medida', calculo: 'diferencia', unidad: 'cm', reglas: { ref: 'alcance' }, campos: [{ clave: 'intento_1', min: 80, max: 420 }, { clave: 'intento_2', min: 80, max: 420 }] }),
];
const BATERIA = { corte_alto: 0.75, corte_bajo: 0.5, formula_fisico: 'con_nivel' as const };
const bar = (prueba_clave: string, sexo: 'M' | 'F', lo: number, hi: number): Baremo => ({
  prueba_clave, sexo, edad_min: 10, edad_max: 16, medio_min: lo, medio_max: hi, fuente: 'test', ajustado_por_sportmaps: false, nota: null,
});
// Laura (F, 14 años a la fecha de la evaluación): abdominales 40 → ALTO, flexiones 10 → MEDIO, flexibilidad 2 → MEDIO.
const BAREMOS: Baremo[] = [bar('abdominales', 'F', 29, 39), bar('flexiones', 'F', 5, 15), bar('flexibilidad', 'F', -3, 11)];

// ------------------------------------------------------------ libro sintético

type Fila = {
  nombre?: string; sexo?: string; nac?: Date | string | number; pos?: string; obs?: string;
  saque?: (number | null)[]; saqueK?: number | string; saqueObs?: string;
  recepcion?: (number | null)[]; recepcionM?: number;
  armado?: (number | string | null)[]; armadoJ?: number;
  levantada?: number[]; levantadaN?: number;
  ataque?: number; ataqueI?: number;
  defensa?: number[]; defensaL?: number;
  fisicas?: (number | null)[]; fisicoS?: number; fisicasObs?: string;
  saltos?: { est?: number; der?: number; izq?: number; estatico?: number; carrera?: number[]; bloqueo?: number[] };
  saltosCalc?: { I?: number; K?: number; O?: number; S?: number };
};

const f = (formula: string, result: unknown) => ({ formula, result });

async function libro(filas: Fila[], opts: { temporada?: unknown; sinHoja?: string; fecha?: Date } = {}): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const hojas = ['Deportistas', 'Saque', 'Recepción', 'Armado', 'Levantada', 'Ataque', 'Defensa', 'Físicas', 'Saltos', 'Ficha', 'Baremo']
    .filter((h) => h !== opts.sinHoja);
  const ws = Object.fromEntries(hojas.map((h) => [h, wb.addWorksheet(h)])) as Record<string, ExcelJS.Worksheet>;
  const set = (h: string, ref: string, v: unknown) => { if (ws[h] && v !== undefined) ws[h].getCell(ref).value = v as ExcelJS.CellValue; };
  if (opts.temporada !== null) set('Deportistas', 'H3', opts.temporada ?? 2027);
  set('Deportistas', 'D3', opts.fecha ?? new Date(Date.UTC(2026, 11, 1)));
  const cols = (h: string, r: number, letras: string, vals?: unknown[]) => vals?.forEach((v, i) => set(h, `${letras[i]}${r}`, v ?? undefined));

  filas.forEach((x, i) => {
    const r = 6 + i;
    set('Deportistas', `B${r}`, x.nombre); set('Deportistas', `C${r}`, x.sexo); set('Deportistas', `F${r}`, x.nac);
    set('Deportistas', `G${r}`, x.pos); set('Deportistas', `H${r}`, x.obs);
    // Columna E de Ataque/Defensa es CALCULADA: se llena con basura para probar que no se lee.
    set('Ataque', `E${r}`, f('F6*99', 999)); set('Defensa', `E${r}`, f('F6*99', 999));
    cols('Saque', r, 'EFGH', x.saque); set('Saque', `K${r}`, x.saqueK !== undefined ? f(`SUM(E${r}:H${r})/20`, x.saqueK) : undefined);
    set('Saque', `D${r}`, x.saqueObs);
    cols('Recepción', r, 'EFG', x.recepcion); set('Recepción', `M${r}`, x.recepcionM !== undefined ? f('x', x.recepcionM) : undefined);
    cols('Armado', r, 'EFG', x.armado); set('Armado', `J${r}`, x.armadoJ !== undefined ? f('x', x.armadoJ) : undefined);
    cols('Levantada', r, 'EFGHIJ', x.levantada); set('Levantada', `N${r}`, x.levantadaN !== undefined ? f('x', x.levantadaN) : undefined);
    set('Ataque', `F${r}`, x.ataque); set('Ataque', `I${r}`, x.ataqueI !== undefined ? f('x', x.ataqueI) : undefined);
    cols('Defensa', r, 'FG', x.defensa); set('Defensa', `L${r}`, x.defensaL !== undefined ? f('x', x.defensaL) : undefined);
    cols('Físicas', r, 'GHIJKL', x.fisicas); set('Físicas', `S${r}`, x.fisicoS !== undefined ? f('x', x.fisicoS) : undefined);
    set('Físicas', `D${r}`, x.fisicasObs);
    if (x.saltos) {
      const s = x.saltos;
      set('Saltos', `E${r}`, s.est); set('Saltos', `F${r}`, s.der); set('Saltos', `G${r}`, s.izq); set('Saltos', `J${r}`, s.estatico);
      cols('Saltos', r, 'LM', s.carrera); cols('Saltos', r, 'PQ', s.bloqueo);
    }
    for (const [c, v] of Object.entries(x.saltosCalc ?? {})) set('Saltos', `${c}${r}`, f('x', v));
    // Fórmula sin dato: el Excel devuelve "" (COUNT(...)=0 → "").
    if (!x.recepcion) set('Recepción', `M${r}`, f('IF(COUNT(E:G)=0,"",…)', ''));
  });
  const buf = await wb.xlsx.writeBuffer();
  // exceljs tipa writeBuffer como Buffer (Node); en el test basta con sus bytes.
  const bytes = new Uint8Array(buf as unknown as ArrayBuffer);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

const LAURA: Fila = {
  nombre: 'Laura Pérez', sexo: 'F', nac: new Date(Date.UTC(2012, 2, 15)), pos: 'Auxiliar', obs: 'Llegó tarde',
  saque: [4, 3, 2, 5], saqueK: 0.7, saqueObs: 'Saque flotado',
  recepcion: [8, 6, 2], recepcionM: 0.6,
  levantada: [3, 2, 2, 2, 4, 1], levantadaN: 0.575,
  ataque: 12, ataqueI: 0.6,
  defensa: [10, 4], defensaL: 0.6,
  fisicas: [40, 10, null, null, -3, 2], fisicoS: (3 + 2 + 2) / 9, fisicasObs: 'Le dolía la rodilla',
  saltos: { est: 162, der: 210, izq: 205, estatico: 240, carrera: [250, 254], bloqueo: [230, 235] },
  saltosCalc: { I: 48, K: 30, O: 44, S: 25 },
};
const JUAN: Fila = {
  nombre: 'JUAN  DAVID gomez', sexo: 'm', nac: '03/05/2011', pos: 'Pasador',
  saque: [5, 5, 5, 5], saqueK: 1,
  armado: [6, 5, 6], armadoJ: 0.85,
};
const SOFIA: Fila = { nombre: 'Sofía Ruiz', sexo: 'F', nac: 41000, pos: 'Libero', defensa: [5, 0], defensaL: 0.25 };

// ------------------------------------------------------------ lectura

describe('leerExcelBateria', () => {
  it('lee temporada, fecha, deportistas, capturas y calculadas', async () => {
    const l = await leerExcelBateria(await libro([LAURA, JUAN, SOFIA]));
    expect(l.temporada).toBe(2027);
    expect(l.fechaEvaluacion).toBe('2026-12-01');
    expect(l.errores).toEqual([]);
    expect(l.filas.map((x) => x.fila)).toEqual([6, 7, 8]);

    const [laura, juan, sofia] = l.filas;
    expect(laura).toMatchObject({ nombre: 'Laura Pérez', sexo: 'F', nacimiento: '2012-03-15', posicionKey: 'punta' });
    expect(laura.capturas.saque).toEqual({ z1: 4, z6: 3, z5: 2, adelante: 5 });
    expect(laura.capturas.levantada).toEqual({ dentro_z5: 3, cerca_z5: 2, dentro_z6: 2, cerca_z6: 2, dentro_z1: 4, cerca_z1: 1 });
    expect(laura.capturas.flexibilidad).toEqual({ intento_1: -3, intento_2: 2 });
    expect(laura.capturas.alcance).toEqual({ derecha: 210, izquierda: 205 });
    expect(laura.capturas.salto_carrera).toEqual({ intento_1: 250, intento_2: 254 });
    expect(laura.observaciones).toEqual({ saque: 'Saque flotado' });
    expect(laura.observacion).toBe('Llegó tarde · Físicas: Le dolía la rodilla');
    // Fórmulas {formula, result}: se usa result.
    expect(laura.calculadas.saque).toBe(0.7);
    expect(laura.calculadas.levantada).toBe(0.575);
    expect(laura.calculadas.alcance_sobre_estatura).toBe(48);
    expect(laura.calculadas.salto_carrera).toBe(44);

    expect(juan).toMatchObject({ nombre: 'JUAN DAVID gomez', sexo: 'M', nacimiento: '2011-05-03', posicionKey: 'armador' });
    expect(sofia).toMatchObject({ nacimiento: '2012-04-01', posicionKey: 'libero' }); // serial 41000
  });

  it('celda vacía = sin dato (no 0), y una prueba sin ningún número no aparece', async () => {
    const l = await leerExcelBateria(await libro([LAURA, JUAN]));
    const [laura, juan] = l.filas;
    expect(laura.capturas.abdominales).toEqual({ valor: 40 });
    expect(laura.capturas.lumbares).toBeUndefined();
    expect(juan.capturas.recepcion).toBeUndefined();
    expect(juan.calculadas.recepcion).toBeNull(); // la fórmula devolvió ""
    expect(juan.calculadas.levantada).toBeNull();
    // Ataque!E / Defensa!E (calculadas) nunca se leen como captura.
    expect(juan.capturas.ataque).toBeUndefined();
  });

  it('un valor parcial deja null en los campos vacíos', async () => {
    const l = await leerExcelBateria(await libro([{ nombre: 'Ana Gil', saque: [3, null, 1] }]));
    expect(l.filas[0].capturas.saque).toEqual({ z1: 3, z6: null, z5: 1, adelante: null });
  });

  it('texto donde va un número = error que bloquea; fila sin nombre con datos = aviso', async () => {
    const l = await leerExcelBateria(await libro([{ ...JUAN, armado: [6, 'cinco', 6] }, { saque: [1, 1, 1, 1] }]));
    expect(l.errores).toHaveLength(1);
    expect(l.errores[0]).toMatchObject({ hoja: 'Armado', celda: 'F6' });
    expect(l.filas).toHaveLength(1);
    expect(l.avisos.some((a) => a.fila === 7 && /sin nombre|no tiene nombre/.test(a.mensaje))).toBe(true);
  });

  it('rechaza la plantilla vieja (sin temporada en Deportistas!H3)', async () => {
    const buf = await libro([LAURA], { temporada: null });
    await expect(leerExcelBateria(buf)).rejects.toBeInstanceOf(PlantillaInvalidaError);
    await expect(leerExcelBateria(buf)).rejects.toThrow(/versión vieja/);
  });

  it('rechaza un libro al que le falta una hoja, y lo que no es Excel', async () => {
    await expect(leerExcelBateria(await libro([LAURA], { sinHoja: 'Saltos' }))).rejects.toThrow(/falta la hoja «Saltos»/);
    await expect(leerExcelBateria(new TextEncoder().encode('hola').buffer as ArrayBuffer)).rejects.toBeInstanceOf(PlantillaInvalidaError);
  });

  it('mapea las posiciones de Monster', () => {
    expect(posicionDesdeExcel('Pasador')).toBe('armador');
    expect(posicionDesdeExcel('Auxiliar')).toBe('punta');
    expect(posicionDesdeExcel('central')).toBe('central');
    expect(posicionDesdeExcel('Opuesto')).toBe('opuesto');
    expect(posicionDesdeExcel('Líbero')).toBe('libero');
    expect(posicionDesdeExcel('Libero')).toBe('libero');
    expect(posicionDesdeExcel('No aplica')).toBe('sin_posicion');
    expect(posicionDesdeExcel('N/A')).toBe('sin_posicion');
    expect(posicionDesdeExcel('Arquero')).toBeNull();
  });
});

// ------------------------------------------------------------ validación de captura

describe('validarCapturas', () => {
  it('detecta lo que la base rechazaría', async () => {
    const l = await leerExcelBateria(await libro([LAURA, { nombre: 'Ana Gil', saque: [6, 0, 0, 0], levantada: [5, 3, 0, 0, 0, 0] }]));
    const errs = validarCapturas(l, PRUEBAS);
    expect(errs.filter((e) => e.fila === 6)).toEqual([]);
    expect(errs.filter((e) => e.fila === 7).map((e) => e.hoja).sort()).toEqual(['levantada', 'saque']);
  });
});

// ------------------------------------------------------------ emparejamiento

const ev = (subject_id: string, nombre: string, fecha_nacimiento: string | null, team_name = 'U15'): Evaluado => ({
  subject_type: 'child', subject_id, nombre, avatar_url: null, team_id: 't1', team_name, fecha_nacimiento,
});

describe('emparejar', () => {
  it('nombre normalizado (tildes, mayúsculas, espacios) + fecha = coincide exacta', async () => {
    const l = await leerExcelBateria(await libro([LAURA, JUAN, SOFIA]));
    const p = emparejar(l, [ev('c1', 'laura perez', '2012-03-15'), ev('c2', 'Juan David Gómez', '2011-05-03'), ev('c3', 'Pedro Paz', '2012-01-01')]);
    expect(p[0]).toMatchObject({ estado: 'coincide', confianza: 'exacta' });
    expect(p[0].candidatos[0].subject_id).toBe('c1');
    expect(p[1]).toMatchObject({ estado: 'coincide', confianza: 'exacta' });
    expect(p[2]).toMatchObject({ estado: 'sin_coincidencia', candidatos: [] });
  });

  it('dos con el mismo nombre y fecha = dos posibles', async () => {
    const l = await leerExcelBateria(await libro([LAURA]));
    const p = emparejar(l, [ev('c1', 'Laura Pérez', '2012-03-15'), ev('u1', 'LAURA PEREZ', '2012-03-15', 'U17')]);
    expect(p[0].estado).toBe('dos_posibles');
    expect(p[0].candidatos.map((c) => c.subject_id)).toEqual(['c1', 'u1']);
  });

  it('nombre abreviado o con otra fecha = coincide parecida (la confirma el usuario)', async () => {
    const l = await leerExcelBateria(await libro([{ ...LAURA, nombre: 'Laura P.' }]));
    const p = emparejar(l, [ev('c1', 'Laura Pérez Gómez', '2012-03-15'), ev('c2', 'Laura Martínez', '2012-03-15')]);
    expect(p[0]).toMatchObject({ estado: 'coincide', confianza: 'parecida' });
    expect(p[0].candidatos[0].subject_id).toBe('c1');

    const l2 = await leerExcelBateria(await libro([LAURA]));
    expect(emparejar(l2, [ev('c1', 'Laura Pérez', '2012-03-16')])[0]).toMatchObject({ estado: 'coincide', confianza: 'parecida' });
  });

  it('busca también entre los aspirantes de la jornada, sin duplicarlos', async () => {
    const l = await leerExcelBateria(await libro([SOFIA]));
    const asp: Aspirante = {
      id: 'a1', school_id: 's', jornada_id: 'j', nombre: 'Sofia Ruiz', fecha_nacimiento: '2012-04-01', sexo: 'F', telefono: null,
      documento: null, posicion_key: null, decision: 'pendiente', categoria_asignada: null, team_sugerido_id: null, convertido_a: null,
    };
    const comoEvaluado: Evaluado = { subject_type: 'aspirante', subject_id: 'a1', nombre: 'Sofia Ruiz', avatar_url: null, team_id: null, team_name: 'Aspirante', fecha_nacimiento: '2012-04-01' };
    const p = emparejar(l, [comoEvaluado], [asp]);
    expect(p[0]).toMatchObject({ estado: 'coincide', confianza: 'exacta' });
    expect(p[0].candidatos[0]).toMatchObject({ subject_type: 'aspirante', subject_id: 'a1' });
  });

  it('nombreCompatible', () => {
    expect(nombreCompatible('Laura P.', 'Laura Pérez')).toBe(true);
    expect(nombreCompatible('Laura Pérez', 'Laura Pérez Gómez')).toBe(true);
    expect(nombreCompatible('Laura', 'Laura Pérez')).toBe(false);
    expect(nombreCompatible('Laura M.', 'Laura Pérez')).toBe(false);
  });
});

// ------------------------------------------------------------ cruce

describe('cruce', () => {
  it('0 diferencias cuando el Excel y la app calculan lo mismo (saque 0,70, levantada 0,575, saltos 48/44, flexibilidad −3/2)', async () => {
    const l = await leerExcelBateria(await libro([LAURA, JUAN, SOFIA]));
    expect(cruce(l, PRUEBAS, BAREMOS, BATERIA)).toEqual([]);
  });

  it('lista la diferencia forzada', async () => {
    const l = await leerExcelBateria(await libro([{ ...LAURA, saqueK: 0.65 }, JUAN]));
    const d = cruce(l, PRUEBAS, BAREMOS, BATERIA);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ fila: 6, concepto: 'saque', excel: 0.65 });
    expect(d[0].app).toBeCloseTo(0.7, 10);
  });

  it('una columna calculada vacía en el Excel con dato en la app también es diferencia', async () => {
    const l = await leerExcelBateria(await libro([{ ...JUAN, armadoJ: undefined }]));
    expect(cruce(l, PRUEBAS, BAREMOS, BATERIA).map((x) => x.concepto)).toEqual(['armado']);
  });
});

// ------------------------------------------------------------ lotes

describe('armarLotes', () => {
  it('agrupa por prueba, respeta la posición y no manda pruebas vacías', async () => {
    const l = await leerExcelBateria(await libro([LAURA, JUAN, SOFIA]));
    const [laura, juan, sofia] = l.filas;
    const asig: Asignacion[] = [
      { fila: laura, subject_type: 'child', subject_id: 'c1', team_id: 't1', posicionKey: 'punta' },
      { fila: juan, subject_type: 'child', subject_id: 'c2', team_id: 't1', posicionKey: 'punta' }, // armado no le aplica
      { fila: sofia, subject_type: 'aspirante', subject_id: 'a1', team_id: null, posicionKey: 'libero' },
    ];
    const { lotes, omitidas } = armarLotes(asig, PRUEBAS);
    const porPrueba = Object.fromEntries(lotes.map((x) => [x.prueba_clave, x.filas]));
    expect(lotes.map((x) => x.prueba_clave)).toEqual([
      'saque', 'recepcion', 'levantada', 'ataque', 'defensa', 'abdominales', 'flexiones', 'flexibilidad',
      'estatura', 'alcance', 'salto_estatico', 'salto_carrera', 'salto_bloqueo',
    ]);
    expect(porPrueba.saque).toEqual([
      { subject_type: 'child', subject_id: 'c1', valores: { z1: 4, z6: 3, z5: 2, adelante: 5 }, observacion: 'Saque flotado', team_id: 't1' },
      { subject_type: 'child', subject_id: 'c2', valores: { z1: 5, z6: 5, z5: 5, adelante: 5 }, observacion: null, team_id: 't1' },
    ]);
    expect(porPrueba.defensa.map((x) => x.subject_id)).toEqual(['c1', 'a1']);
    expect(omitidas).toEqual([{ fila: 7, nombre: 'JUAN DAVID gomez', prueba_clave: 'armado', motivo: 'prueba_no_aplica' }]);
  });

  it('sin posición, las pruebas que dependen de ella se omiten (falta_posicion)', async () => {
    const l = await leerExcelBateria(await libro([JUAN]));
    const { lotes, omitidas } = armarLotes([{ fila: l.filas[0], subject_type: 'child', subject_id: 'c2', team_id: null, posicionKey: null }], PRUEBAS);
    expect(lotes.map((x) => x.prueba_clave)).toEqual(['saque']);
    expect(omitidas.map((o) => o.motivo)).toEqual(['falta_posicion']);
  });

  it('parte en lotes de máximo 120 y no repite un sujeto', () => {
    const base: FilaExcel = {
      fila: 6, nombre: 'X', sexo: null, nacimiento: null, posicionTexto: null, posicionKey: null, observacion: null,
      capturas: { saque: { z1: 1 } }, observaciones: {}, calculadas: {} as FilaExcel['calculadas'],
    };
    const asig: Asignacion[] = Array.from({ length: 130 }, (_, i) => ({ fila: base, subject_type: 'child' as const, subject_id: `c${i}`, team_id: null, posicionKey: null }));
    asig.push({ ...asig[0] });
    const { lotes } = armarLotes(asig, PRUEBAS);
    expect(lotes.map((x) => [x.prueba_clave, x.parte, x.filas.length])).toEqual([['saque', 0, MAX_FILAS_LOTE], ['saque', 1, 10]]);
  });
});
