/**
 * Modelo puro de la pantalla de configuración de la batería (F5). Sin React ni red:
 * todo lo que decide qué se muestra o qué se manda vive aquí y tiene test.
 */
import type { abrirJornada } from '@/lib/bateria/api';
import type { Baremo, Bateria, GrupoPrueba, Jornada, Prueba, TipoCalculo } from '@/lib/bateria/types';
import {
  CLAVE_REGEX, exigeTotal, type Categoria, type DefinicionPayload, type FilaCategoria, type PruebaPayload,
} from '@/lib/bateria/configuracion';

// ---------------------------------------------------------------- textos

export const EXPLICACION_CALCULO: Record<TipoCalculo, { titulo: string; texto: string; ejemplo: string }> = {
  aciertos: {
    titulo: 'Aciertos',
    texto: 'Se suman los buenos de cada dato y se dividen entre el total de intentos. Da un porcentaje.',
    ejemplo: 'Saque: 4 + 3 + 2 + 5 buenos de 20 = 70 %.',
  },
  calidad_ponderada: {
    titulo: 'Calidad ponderada',
    texto: 'Cada dato vale distinto según su peso (1 = perfecto, 0,5 = a medias). Se suma y se divide entre el total. Lo que no se anota vale 0.',
    ejemplo: 'Recepción: 8 perfectas + 6 a medias × 0,5 de 20 = 55 %.',
  },
  repeticiones: {
    titulo: 'Repeticiones',
    texto: 'Se anota un número (repeticiones, segundos…). El nivel ALTO, MEDIO o BAJO sale del baremo por edad y sexo.',
    ejemplo: 'Abdominales: 35 en 1 minuto → MEDIO para su edad.',
  },
  mejor_intento: {
    titulo: 'Mejor intento',
    texto: 'Se anotan varios intentos y cuenta el más alto. Admite negativos. El nivel sale del baremo.',
    ejemplo: 'Flexibilidad: −2 y +4 → cuenta +4.',
  },
  medida: {
    titulo: 'Medida',
    texto: 'Un número sin nivel: cada deportista se compara contra sí mismo. Si hay varios datos, cuenta el más alto. Si se resta contra otra prueba, guarda también la diferencia.',
    ejemplo: 'Alcance: derecha 210, izquierda 205 → 210; menos la estatura (162) = 48 cm.',
  },
  diferencia: {
    titulo: 'Diferencia',
    texto: 'El mejor intento menos el valor de otra prueba. Sirve para los saltos: lo que tocó menos lo que alcanza parado.',
    ejemplo: 'Salto con carrera: tocó 254 − alcance 210 = 44 cm saltados.',
  },
};

export const ETIQUETA_GRUPO: Record<GrupoPrueba, string> = { tecnica: 'Técnica', fisica: 'Física', medida: 'Medida' };
export const ETIQUETA_ESTADO_BATERIA: Record<Bateria['estado'], string> = { activa: 'Activa', borrador: 'Borrador', archivada: 'Archivada' };
export const ETIQUETA_TIPO_JORNADA: Record<Jornada['tipo'], string> = { convocatoria: 'Convocatoria', trimestre: 'Trimestre', libre: 'Libre' };

export const DEPORTES: Array<{ clave: string; nombre: string }> = [
  { clave: 'voleibol', nombre: 'Voleibol' },
  { clave: 'futbol', nombre: 'Fútbol' },
  { clave: 'baloncesto', nombre: 'Baloncesto' },
  { clave: 'natacion', nombre: 'Natación' },
  { clave: 'atletismo', nombre: 'Atletismo' },
  { clave: 'patinaje', nombre: 'Patinaje' },
  { clave: 'tenis', nombre: 'Tenis' },
  { clave: 'general', nombre: 'Varios deportes' },
];

export function nombreDeporte(clave: string): string {
  return DEPORTES.find((d) => d.clave === clave)?.nombre ?? clave;
}

// ---------------------------------------------------------------- pruebas

/** Una fila de bateria_pruebas tal como se manda de vuelta (sin tocar nada: así la base no ve cambios). */
export function pruebaAPayload(p: Prueba): PruebaPayload {
  return {
    clave: p.clave, nombre: p.nombre, grupo: p.grupo, calculo: p.calculo, campos: p.campos,
    reglas: p.reglas ?? {}, total: p.total === null || p.total === undefined ? null : Number(p.total),
    unidad: p.unidad, aplica_a: p.aplica_a, por_posicion: p.por_posicion ?? {}, instructivo: p.instructivo,
    montaje_url: p.montaje_url, orden: p.orden, activo: p.activo,
  };
}

/** Payload completo de una batería existente con sus pruebas ENCENDIDAS (las apagadas no van: quedan apagadas). */
export function payloadDesdeBateria(b: Bateria, pruebas: Prueba[], estado?: Bateria['estado']): DefinicionPayload {
  return {
    id: b.id, nombre: b.nombre, sport_key: b.sport_key, estado: estado ?? b.estado,
    pruebas: pruebas.filter((p) => p.activo).sort((x, y) => x.orden - y.orden).map(pruebaAPayload),
  };
}

/** Clave válida a partir del nombre, sin repetir las que ya existen. */
export function sugerirClave(nombre: string, existentes: string[]): string {
  let base = nombre
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    .replace(/^[0-9_]+/, '')
    .slice(0, 36);
  if (base.length < 2) base = `prueba${base}`;
  if (!CLAVE_REGEX.test(base)) base = 'prueba';
  let clave = base;
  let n = 2;
  while (existentes.includes(clave)) {
    clave = `${base}_${n}`;
    n += 1;
  }
  return clave;
}

/** Prueba nueva con valores por defecto razonables según el grupo. */
export function pruebaNueva(grupo: GrupoPrueba, existentes: string[]): PruebaPayload {
  const nombre = grupo === 'tecnica' ? 'Nueva prueba técnica' : grupo === 'fisica' ? 'Nueva prueba física' : 'Nueva medida';
  const clave = sugerirClave(nombre, existentes);
  if (grupo === 'tecnica') {
    return {
      clave, nombre, grupo, calculo: 'aciertos', campos: [{ clave: 'buenos', etiqueta: 'Buenos', max: 20 }],
      reglas: {}, total: 20, unidad: '%', aplica_a: null, por_posicion: {}, instructivo: null, activo: true,
    };
  }
  if (grupo === 'fisica') {
    return {
      clave, nombre, grupo, calculo: 'repeticiones', campos: [{ clave: 'valor', etiqueta: 'Repeticiones', max: 150 }],
      reglas: {}, total: null, unidad: 'rep', aplica_a: null, por_posicion: {}, instructivo: null, activo: true,
    };
  }
  return {
    clave, nombre, grupo, calculo: 'medida', campos: [{ clave: 'valor', etiqueta: 'Medida (cm)', max: 400 }],
    reglas: {}, total: null, unidad: 'cm', aplica_a: null, por_posicion: {}, instructivo: null, activo: true,
  };
}

/** Al cambiar el tipo de cálculo: total y referencia quedan coherentes con los CHECK. */
export function cambiarCalculo(p: PruebaPayload, calculo: TipoCalculo): PruebaPayload {
  const reglas = { ...(p.reglas ?? {}) };
  if (calculo !== 'diferencia' && calculo !== 'medida') delete reglas.ref;
  if (!exigeTotal(calculo)) delete reglas.grupos;
  const unidad = exigeTotal(calculo) ? '%' : p.unidad === '%' ? (calculo === 'repeticiones' ? 'rep' : 'cm') : p.unidad;
  return {
    ...p, calculo, reglas, unidad,
    total: exigeTotal(calculo) ? (p.total ?? 20) : null,
    campos: calculo === 'calidad_ponderada' ? p.campos.map((c) => ({ ...c, peso: c.peso ?? 1 })) : p.campos,
  };
}

/** Sube o baja una prueba y vuelve a numerar el orden 1..n. */
export function moverPrueba<T extends { orden?: number }>(lista: T[], i: number, delta: -1 | 1): T[] {
  const j = i + delta;
  if (j < 0 || j >= lista.length) return lista;
  const out = [...lista];
  [out[i], out[j]] = [out[j], out[i]];
  return out.map((p, k) => ({ ...p, orden: k + 1 }));
}

function claveEstructura(p: PruebaPayload): string {
  const campos = (p.campos ?? []).map((c) => {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(c).sort()) {
      const v = (c as unknown as Record<string, unknown>)[k];
      if (v !== undefined && v !== '' && v !== null) o[k] = v;
    }
    return o;
  });
  return JSON.stringify([
    p.calculo, p.grupo, campos,
    p.total === null || p.total === undefined ? null : Number(p.total),
    p.aplica_a && p.aplica_a.length ? p.aplica_a : null,
  ]);
}

/**
 * ¿Guardar esto cambia el protocolo? Mismo criterio que bateria_guardar_definicion:
 * prueba nueva, prueba que se apaga o cambio de cálculo, campos, total, posiciones o
 * grupo. Si además la batería tiene resultados, la base sube la versión.
 */
export function cambiaProtocolo(antes: Prueba[], despues: PruebaPayload[]): boolean {
  const previas = new Map(antes.filter((p) => p.activo).map((p) => [p.clave, pruebaAPayload(p)]));
  const todas = new Map(antes.map((p) => [p.clave, p]));
  const nuevas = new Set(despues.map((p) => p.clave));
  for (const clave of previas.keys()) if (!nuevas.has(clave)) return true;
  for (const p of despues) {
    const previa = todas.get(p.clave);
    if (!previa) return true;
    if (claveEstructura(pruebaAPayload(previa)) !== claveEstructura(p)) return true;
  }
  return false;
}

// ---------------------------------------------------------------- baremo

export interface FilaBaremoVista {
  edad_min: number;
  edad_max: number;
  M: Baremo | null;
  F: Baremo | null;
}

/** El baremo de una prueba en filas por tramo de edad, hombres y mujeres lado a lado. */
export function baremoPorEdad(baremos: Baremo[], pruebaClave: string): FilaBaremoVista[] {
  const porTramo = new Map<string, FilaBaremoVista>();
  for (const b of baremos.filter((x) => x.prueba_clave === pruebaClave)) {
    const k = `${b.edad_min}-${b.edad_max}`;
    const fila = porTramo.get(k) ?? { edad_min: b.edad_min, edad_max: b.edad_max, M: null, F: null };
    fila[b.sexo] = b;
    porTramo.set(k, fila);
  }
  return [...porTramo.values()].sort((a, b) => a.edad_min - b.edad_min || a.edad_max - b.edad_max);
}

export function textoTramo(min: number, max: number): string {
  if (max >= 99) return `${min} años o más`;
  if (min === max) return `${min} años`;
  return `${min} a ${max} años`;
}

export function fuentesDe(baremos: Baremo[], pruebaClave: string): string[] {
  return [...new Set(baremos.filter((b) => b.prueba_clave === pruebaClave).map((b) => b.fuente))];
}

// ---------------------------------------------------------------- categorías

export function temporadasDe(categorias: Categoria[]): number[] {
  return [...new Set(categorias.map((c) => c.temporada))].sort((a, b) => b - a);
}

export function filasDeTemporada(categorias: Categoria[], temporada: number): FilaCategoria[] {
  return categorias
    .filter((c) => c.temporada === temporada)
    .sort((a, b) => a.orden - b.orden)
    .map((c) => ({ nombre: c.nombre, anio_desde: c.anio_desde, anio_hasta: c.anio_hasta, fuente: c.fuente ?? null }));
}

/** Copia una temporada a otra corriendo los años (2027 → 2028: U13 2015–2016 pasa a 2016–2017). */
export function correrTemporada(filas: FilaCategoria[], delta: number): FilaCategoria[] {
  return filas.map((f) => ({
    ...f,
    anio_desde: f.anio_desde === null ? null : f.anio_desde + delta,
    anio_hasta: f.anio_hasta === null ? null : f.anio_hasta + delta,
  }));
}

export function textoAnios(f: FilaCategoria): string {
  if (f.anio_desde !== null && f.anio_hasta !== null) return f.anio_desde === f.anio_hasta ? `${f.anio_desde}` : `${f.anio_desde}–${f.anio_hasta}`;
  if (f.anio_desde !== null) return `${f.anio_desde} o después`;
  if (f.anio_hasta !== null) return `${f.anio_hasta} o antes`;
  return '—';
}

// ---------------------------------------------------------------- jornadas

export interface FormJornada {
  bateria_id: string;
  tipo: Jornada['tipo'];
  nombre: string;
  temporada: string;
  fecha_inicio: string;
  fecha_fin: string;
  branch_id: string;
  team_ids: string[];
  bot_oferta_id: string;
}

export function formJornadaVacio(bateriaId: string, hoy: string): FormJornada {
  return {
    bateria_id: bateriaId, tipo: 'trimestre', nombre: '', temporada: String(Number(hoy.slice(0, 4)) + (Number(hoy.slice(5, 7)) >= 11 ? 1 : 0)),
    fecha_inicio: hoy, fecha_fin: '', branch_id: '', team_ids: [], bot_oferta_id: '',
  };
}

export function validarJornada(f: FormJornada): string[] {
  const e: string[] = [];
  if (!f.bateria_id) e.push('No hay batería activa: activa una para abrir jornadas.');
  const n = f.nombre.trim();
  if (n.length < 3 || n.length > 140) e.push('El nombre va de 3 a 140 caracteres.');
  const t = Number(f.temporada);
  if (!Number.isInteger(t) || t < 2000 || t > 2100) e.push('La temporada es un año (por ejemplo, 2027).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.fecha_inicio)) e.push('Elige la fecha de inicio.');
  if (f.fecha_fin && f.fecha_fin < f.fecha_inicio) e.push('La fecha de fin va después de la de inicio.');
  return e;
}

export function jornadaAPayload(schoolId: string, f: FormJornada): Parameters<typeof abrirJornada>[0] {
  return {
    school_id: schoolId,
    bateria_id: f.bateria_id,
    tipo: f.tipo,
    nombre: f.nombre.trim(),
    temporada: Number(f.temporada),
    fecha_inicio: f.fecha_inicio,
    fecha_fin: f.fecha_fin || null,
    branch_id: f.branch_id || null,
    team_ids: f.team_ids.length ? f.team_ids : null,
    bot_oferta_id: f.tipo === 'convocatoria' && f.bot_oferta_id ? f.bot_oferta_id : null,
  };
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** «Convocatoria diciembre 2026 · Suba», «T1 2027». */
export function nombreSugerido(tipo: Jornada['tipo'], fecha: string, sede?: string | null): string {
  const anio = Number(fecha.slice(0, 4));
  const mes = Number(fecha.slice(5, 7));
  if (!anio || !mes) return '';
  const conSede = (s: string) => (sede ? `${s} · ${sede}` : s);
  if (tipo === 'convocatoria') return conSede(`Convocatoria ${MESES[mes - 1]} ${anio}`);
  if (tipo === 'trimestre') return conSede(`T${Math.ceil(mes / 3)} ${anio}`);
  return conSede(`Pruebas ${MESES[mes - 1]} ${anio}`);
}

/** Las abiertas primero; dentro de cada grupo, las más recientes arriba. */
export function ordenarJornadas(js: Jornada[]): Jornada[] {
  return [...js].sort((a, b) =>
    (a.estado === b.estado ? 0 : a.estado === 'abierta' ? -1 : 1) || b.fecha_inicio.localeCompare(a.fecha_inicio));
}

// ---------------------------------------------------------------- inputs

/** '' → null; '12,5' → 12.5; texto que no es número → NaN (lo atrapa la validación). */
export function numeroDe(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (t === '') return null;
  return Number(t);
}

export function textoDe(n: number | null | undefined): string {
  return n === null || n === undefined || Number.isNaN(n) ? '' : String(n);
}
