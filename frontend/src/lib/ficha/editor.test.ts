import { describe, expect, it } from 'vitest';
import {
  bandaDe, borradorInicial, copiarDelAnterior, crearSerializador, estadoFila, firmable, guiaDeNota, hayCambios,
  estadoVentana, mediaEnVivo, mensajeErrorFicha, payloadGuardar, periodoPorDefecto, type AtributoPlantilla, type Borrador, type DeportistaTablero, type PeriodoLista,
} from './editor';

const attr = (k: string, peso = 1, guia: Record<string, string> | null = null): AtributoPlantilla =>
  ({ attr_key: k, nombre: k, descripcion: null, peso, orden: 0, tipo: 'tecnico', guia_por_nivel: guia });

const ATTRS = ['a', 'b', 'c', 'd', 'e'].map((k) => attr(k));

function dep(o: Partial<DeportistaTablero> = {}): DeportistaTablero {
  return {
    subject_type: 'child', subject_id: 'n1', nombre: 'Ana', avatar_url: null, sport_key: 'futbol', position_key: 'volante',
    posicion_pendiente: false, atributos: ATTRS, evaluacion: null, anterior: null, ...o,
  };
}
const vacio = (d: DeportistaTablero): Borrador => borradorInicial(d);

describe('bandas y guía', () => {
  it('cortes 25 / 50 / 75', () => {
    expect([0, 24, 25, 49, 50, 74, 75, 100].map(bandaDe)).toEqual(
      ['Inicial', 'Inicial', 'En proceso', 'En proceso', 'Logrado', 'Logrado', 'Destacado', 'Destacado']);
  });
  it('la guía sale de la banda de la nota', () => {
    const a = attr('x', 1, { logrado: 'Lo hace casi siempre' });
    expect(guiaDeNota(a, 60)).toBe('Lo hace casi siempre');
    expect(guiaDeNota(a, 10)).toBeNull();
    expect(guiaDeNota(a, null)).toBeNull();
  });
});

describe('mediaEnVivo (misma regla que la base)', () => {
  it('necesita 4 notas', () => {
    expect(mediaEnVivo(ATTRS, { a: 80, b: 80, c: 80 }).media).toBeNull();
    expect(mediaEnVivo(ATTRS, { a: 80, b: 60, c: 70, d: 90 })).toMatchObject({ media: 75, completa: true });
  });
  it('pondera por peso y exige 2/3 del peso cubierto', () => {
    const pesos = [attr('a', 4), attr('b', 1), attr('c', 1), attr('d', 1), attr('e', 1)];
    // total 8; cubierto b+c+d+e = 4 → 4*3 < 8*2 → sin media
    expect(mediaEnVivo(pesos, { b: 50, c: 50, d: 50, e: 50 }).media).toBeNull();
    expect(mediaEnVivo(pesos, { a: 100, b: 0, c: 0, d: 0, e: 0 }).media).toBe(50); // 400/8
  });
  it('el peso 0 no cuenta', () => {
    expect(mediaEnVivo([attr('a', 0), ...ATTRS.slice(1)], { a: 10, b: 80, c: 80, d: 80, e: 80 }).media).toBe(80);
  });
});

describe('estado de la fila', () => {
  it('sin posición, sin empezar, borrador, completo, firmada', () => {
    expect(estadoFila(dep({ posicion_pendiente: true, atributos: [] }), { puntajes: {}, fortalezas: '', a_mejorar: '', objetivos: '' })).toBe('sin_posicion');
    expect(estadoFila(dep(), vacio(dep()))).toBe('sin_empezar');
    const parcial: Borrador = { ...vacio(dep()), puntajes: { a: 50, b: null, c: null, d: null, e: null } };
    expect(estadoFila(dep(), parcial)).toBe('borrador');
    const lleno: Borrador = { ...vacio(dep()), puntajes: { a: 1, b: 2, c: 3, d: 4, e: 5 } };
    expect(estadoFila(dep(), lleno)).toBe('completo');
    const ev = { id: 'e1', version: 2, status: 'firmada' as const, fortalezas: null, a_mejorar: null, objetivos: null, puntajes: {}, media: 70, firmada_en: 'x' };
    expect(estadoFila(dep({ evaluacion: ev }), lleno)).toBe('firmada');
  });
  it('firmable: solo un borrador guardado con al menos una nota', () => {
    const ev = { id: 'e1', version: 1, status: 'borrador' as const, fortalezas: null, a_mejorar: null, objetivos: null, puntajes: {}, media: null, firmada_en: null };
    const d = dep({ evaluacion: ev });
    expect(firmable(d, vacio(d))).toBe(false);
    expect(firmable(d, { ...vacio(d), puntajes: { a: 10 } })).toBe(true);
    expect(firmable(dep(), { ...vacio(dep()), puntajes: { a: 10 } })).toBe(false); // aún no guardada
  });
});

describe('copiar del periodo anterior', () => {
  const anterior = { periodo_id: 'p1', nombre: 'T1', inicio: '2026-01-01', puntajes: { a: 40, b: 50, c: 60, z: 99 } };
  it('llena solo lo vacío y no pisa lo escrito', () => {
    const d = dep({ anterior });
    const b: Borrador = { ...vacio(d), puntajes: { a: 90, b: null, c: null, d: null, e: null } };
    const r = copiarDelAnterior(d, b);
    expect(r.copiados).toBe(2);
    expect(r.borrador.puntajes).toEqual({ a: 90, b: 50, c: 60, d: null, e: null });
  });
  it('sin periodo anterior no hace nada', () => {
    const d = dep();
    expect(copiarDelAnterior(d, vacio(d)).copiados).toBe(0);
  });
});

describe('payloadGuardar', () => {
  const ctx = { schoolId: 's', teamId: 't', periodoId: 'p' };
  it('primera vez: lleva periodo, deportista y posición; recorta textos; null en lo vacío', () => {
    const d = dep();
    const b: Borrador = { puntajes: { a: 70, b: null, c: null, d: null, e: null }, fortalezas: '  Buen pase ', a_mejorar: '', objetivos: '' };
    const p = payloadGuardar(ctx, d, b, null) as any;
    expect(p).toMatchObject({ school_id: 's', team_id: 't', periodo_id: 'p', subject_type: 'child', subject_id: 'n1', sport_key: 'futbol', position_key: 'volante', fortalezas: 'Buen pase' });
    expect(p.id).toBeUndefined();
    expect(p.puntajes).toHaveLength(5);
    expect(p.puntajes[0]).toEqual({ attr_key: 'a', puntaje: 70 });
    expect(p.puntajes[1]).toEqual({ attr_key: 'b', puntaje: null });
  });
  it('después: id + version, sin datos de creación', () => {
    const p = payloadGuardar(ctx, dep(), vacio(dep()), { id: 'e1', version: 4 }) as any;
    expect(p.id).toBe('e1');
    expect(p.version).toBe(4);
    expect(p.school_id).toBeUndefined();
  });
});

describe('hayCambios', () => {
  it('detecta nota o texto distinto al guardado', () => {
    const d = dep();
    const b = vacio(d);
    expect(hayCambios(d, b)).toBe(false);
    expect(hayCambios(d, { ...b, puntajes: { ...b.puntajes, a: 5 } })).toBe(true);
    expect(hayCambios(d, { ...b, objetivos: 'x' })).toBe(true);
  });
});

describe('mensajeErrorFicha', () => {
  it('traduce los códigos de la base', () => {
    expect(mensajeErrorFicha({ message: 'version_conflict' })).toMatch(/Recarga/);
    expect(mensajeErrorFicha({ message: 'periodo_cerrado' })).toMatch(/cerrado/);
    expect(mensajeErrorFicha({ message: 'evaluacion_no_editable' })).toMatch(/firmada/);
    expect(mensajeErrorFicha({ message: 'raro' })).toMatch(/No se pudo guardar/);
  });
});

describe('crearSerializador', () => {
  it('una sola en vuelo por clave y junta lo que llega mientras tanto', async () => {
    let enVuelo = 0, maxVuelo = 0, llamadas = 0;
    const terminadas: number[] = [];
    const s = crearSerializador<number>(
      async () => { llamadas++; enVuelo++; maxVuelo = Math.max(maxVuelo, enVuelo); await new Promise((r) => setTimeout(r, 20)); enVuelo--; return llamadas; },
      (_k, r) => terminadas.push(r),
      () => { throw new Error('no debía fallar'); },
    );
    s.pedir('a'); s.pedir('a'); s.pedir('a'); s.pedir('a');
    await s.vaciar('a');
    expect(maxVuelo).toBe(1);
    expect(llamadas).toBe(2); // la primera + una sola con lo acumulado
    expect(terminadas).toEqual([1, 2]);
  });
  it('claves distintas corren en paralelo', async () => {
    let enVuelo = 0, maxVuelo = 0;
    const s = crearSerializador<void>(
      async () => { enVuelo++; maxVuelo = Math.max(maxVuelo, enVuelo); await new Promise((r) => setTimeout(r, 20)); enVuelo--; },
      () => {}, () => {},
    );
    s.pedir('a'); s.pedir('b');
    await Promise.all([s.vaciar('a'), s.vaciar('b')]);
    expect(maxVuelo).toBe(2);
  });
  it('si falla, avisa y suelta lo pendiente', async () => {
    const fallos: string[] = [];
    const s = crearSerializador<void>(async () => { await new Promise((r) => setTimeout(r, 5)); throw new Error('boom'); }, () => {}, (k) => fallos.push(k));
    s.pedir('a'); s.pedir('a');
    await s.vaciar('a');
    expect(fallos).toEqual(['a']);
    expect(s.ocupado('a')).toBe(false);
  });
});

describe('periodos', () => {
  const addDias = (f: string, n: number) => new Date(Date.parse(f) + n * 86400000).toISOString().slice(0, 10);
  const per = (id: string, inicio: string, fin: string, estado: 'abierto' | 'cerrado' = 'abierto'): PeriodoLista => ({
    id, nombre: id, tipo: 'trimestre', inicio, fin, ventana_abre: fin, ventana_cierra: addDias(fin, 14), califica: true, estado,
  });
  const lista = [per('T3', '2026-07-01', '2026-09-30'), per('T2', '2026-04-01', '2026-06-30'), per('T1', '2026-01-01', '2026-03-31', 'cerrado')];
  it('abre el de la ventana de hoy', () => expect(periodoPorDefecto(lista, '2026-06-30')?.id).toBe('T2'));
  it('sin ventana: el abierto más reciente que ya empezó', () => expect(periodoPorDefecto(lista, '2026-08-10')?.id).toBe('T3'));
  it('sin nada abierto que haya empezado: el primero de la lista', () => expect(periodoPorDefecto(lista, '2025-01-01')?.id).toBe('T3'));
  it('lista vacía → null', () => expect(periodoPorDefecto([], '2026-01-01')).toBeNull());
  it('estadoVentana', () => {
    const p = per('T2', '2026-04-01', '2026-06-30');
    expect(estadoVentana(p, '2026-06-01')).toBe('antes');
    expect(estadoVentana(p, '2026-06-30')).toBe('abierta');
    expect(estadoVentana(p, '2026-07-15')).toBe('vencida');
    expect(estadoVentana({ ...p, estado: 'cerrado' }, '2026-06-30')).toBe('cerrado');
  });
});
