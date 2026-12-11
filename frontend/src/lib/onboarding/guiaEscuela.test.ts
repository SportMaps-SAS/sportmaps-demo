import { describe, expect, it } from 'vitest';
import { buildSchoolChecklist } from './onboardingChecklists';
import {
  BIENVENIDA,
  accionDeMapi,
  GUIAS,
  estaEnRuta,
  guardarGuia,
  iniciarGuiaEscuela,
  leerGuiaCruda,
  marcarBienvenidaVista,
  parsearGuia,
  posicionDelPaso,
  rutaDe,
  siguientePendiente,
} from './guiaEscuela';

function storageFalso() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe('guía de la escuela: cobertura', () => {
  it('cada paso del checklist tiene su guía, con diapositivas y cierre', () => {
    for (const item of buildSchoolChecklist({})) {
      const g = GUIAS[item.id];
      expect(g, item.id).toBeDefined();
      expect(g.diapositivas.length, item.id).toBeGreaterThan(0);
      expect(g.hecho.length, item.id).toBeGreaterThan(0);
    }
  });

  it('toda expresión de objetivo es una regex válida', () => {
    const todas = [...BIENVENIDA, ...Object.values(GUIAS).flatMap((g) => g.diapositivas)];
    for (const d of todas) {
      if (d.objetivo) expect(() => new RegExp(d.objetivo!.texto, 'i'), d.titulo).not.toThrow();
    }
  });

  it('cada diapositiva dice algo: texto o pasos', () => {
    const todas = [...BIENVENIDA, ...Object.values(GUIAS).flatMap((g) => g.diapositivas)];
    for (const d of todas) expect(!!d.texto || !!d.pasos?.length, d.titulo).toBe(true);
  });
});

describe('rutas', () => {
  it('rutaDe quita query y hash', () => {
    expect(rutaDe('/payments-automation?tab=config')).toBe('/payments-automation');
    expect(rutaDe('/students')).toBe('/students');
  });
  it('estaEnRuta acepta la ruta y sus subrutas, no prefijos parecidos', () => {
    expect(estaEnRuta('/students', '/students')).toBe(true);
    expect(estaEnRuta('/students/123', '/students')).toBe(true);
    expect(estaEnRuta('/students-old', '/students')).toBe(false);
    expect(estaEnRuta('/dashboard', '/students')).toBe(false);
  });
});

describe('siguientePendiente', () => {
  const base = { has_plans: true, has_students: true } as never;
  it('toma el primer pendiente que viene detrás', () => {
    const items = buildSchoolChecklist(base);
    expect(siguientePendiente(items, 'add_student')?.id).toBe('see_charge');
  });
  it('si detrás no queda nada, vuelve a uno pendiente de antes', () => {
    const items = buildSchoolChecklist({ has_students: true, has_charges: true, payment_setup_completed: true, has_staff: true } as never, { has_families: true });
    expect(siguientePendiente(items, 'invite_staff')?.id).toBe('create_plan');
  });
  it('null cuando todo está hecho', () => {
    const items = buildSchoolChecklist(
      { has_plans: true, has_students: true, has_charges: true, payment_setup_completed: true, has_staff: true } as never,
      { has_families: true },
    );
    expect(siguientePendiente(items, 'invite_staff')).toBeNull();
  });
  it('posicionDelPaso cuenta sobre los 6', () => {
    expect(posicionDelPaso(buildSchoolChecklist({}), 'payment_method')).toEqual({ n: 4, total: 6 });
  });
});

describe('estado guardado', () => {
  it('la primera vez arranca por la bienvenida y después va directo al paso', () => {
    const st = storageFalso();
    iniciarGuiaEscuela('create_plan', st);
    expect(parsearGuia(leerGuiaCruda(st))?.modo).toBe('bienvenida');
    marcarBienvenidaVista(st);
    iniciarGuiaEscuela('add_student', st);
    expect(parsearGuia(leerGuiaCruda(st))).toEqual({ modo: 'paso', pasoId: 'add_student', slide: 0, minimizada: false });
  });
  it('un paso sin guía (p. ej. «Registrar Academia») no arranca nada', () => {
    const st = storageFalso();
    iniciarGuiaEscuela('create_school', st);
    expect(leerGuiaCruda(st)).toBeNull();
  });
  it('guardar null la apaga; basura guardada se ignora', () => {
    const st = storageFalso();
    iniciarGuiaEscuela('create_plan', st);
    guardarGuia(null, st);
    expect(leerGuiaCruda(st)).toBeNull();
    expect(parsearGuia('{no es json')).toBeNull();
    expect(parsearGuia(JSON.stringify({ modo: 'raro', pasoId: 'x' }))).toBeNull();
  });
});

describe('acciones de Mapi', () => {
  const ctx = { modo: 'paso' as const, idx: 0, total: 3 };
  it('saluda al empezar y corre en el último mensaje de la bienvenida', () => {
    expect(accionDeMapi(BIENVENIDA[0], { ...ctx, modo: 'bienvenida', total: 3 })).toBe('saluda');
    expect(accionDeMapi(BIENVENIDA[2], { ...ctx, modo: 'bienvenida', idx: 2, total: 3 })).toBe('corre');
    expect(accionDeMapi(BIENVENIDA[1], { ...ctx, modo: 'bienvenida', idx: 1, total: 3 })).toBe('explica');
  });
  it('señala si hay botón, escribe si hay formulario, explica si no', () => {
    const d = GUIAS.create_plan.diapositivas;
    expect(accionDeMapi(d[1], ctx)).toBe('senala');
    expect(accionDeMapi(d[2], ctx)).toBe('escribe');
    expect(accionDeMapi(d[0], ctx)).toBe('explica');
  });
  it('celebra al cerrar, espera con aviso y corre cuando hay que cambiar de pantalla', () => {
    const d = GUIAS.create_plan.diapositivas[1];
    expect(accionDeMapi(d, { ...ctx, modo: 'hecho' })).toBe('celebra');
    expect(accionDeMapi(d, { ...ctx, aviso: true })).toBe('espera');
    expect(accionDeMapi(d, { ...ctx, fueraDePantalla: true })).toBe('corre');
  });
});
