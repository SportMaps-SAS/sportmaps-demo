/**
 * Plantilla de evaluación del club (U4) — lógica pura: sin red ni React.
 *
 * La administración define, por deporte y posición, qué atributos se califican (máx. 8 activos),
 * cuánto pesa cada uno y qué significa cada nivel. Las reglas espejan `ficha_jugador_ajustar_plantilla`
 * (la RPC manda: esto solo avisa antes de ir a la red).
 *
 * Regla de herencia (igual que la base): si el club tiene ALGUNA fila para (deporte, posición) —aunque
 * esté inactiva— se usan solo las del club; si no tiene ninguna, la plantilla de SportMaps.
 */

export const TIPOS_ATRIBUTO = ['tecnico', 'tactico', 'fisico', 'actitudinal', 'otro'] as const;
export type TipoAtributo = (typeof TIPOS_ATRIBUTO)[number];

export const TEXTO_TIPO: Record<TipoAtributo, string> = {
  tecnico: 'Técnico',
  tactico: 'Táctico',
  fisico: 'Físico',
  actitudinal: 'Actitud',
  otro: 'Otro',
};

export const NIVELES = ['inicial', 'en_proceso', 'logrado', 'destacado'] as const;
export type Nivel = (typeof NIVELES)[number];
export const TEXTO_NIVEL: Record<Nivel, string> = {
  inicial: 'Inicial',
  en_proceso: 'En proceso',
  logrado: 'Logrado',
  destacado: 'Destacado',
};

export const POSICION_COMUN = 'comun';
export const MAX_ATRIBUTOS = 8;
export const MAX_FIJOS = 3;
export const MAX_GUIA = 140;
export const MAX_NOMBRE = 40;
export const MAX_DESCRIPCION = 200;

export interface AtributoEditable {
  attr_key: string;
  nombre: string;
  descripcion: string;
  peso: number;
  activo: boolean;
  tipo: TipoAtributo;
  /** Solo en los comunes: se califica en todos los periodos. */
  fijo_en_todas: boolean;
  guia: Record<Nivel, string>;
}

export interface FilaAtributoDb {
  school_id: string | null;
  sport_key: string;
  position_key: string;
  attr_key: string;
  nombre: string;
  descripcion: string | null;
  peso: number | string;
  orden: number;
  activo: boolean;
  tipo: string | null;
  fijo_en_todas: boolean | null;
  guia_por_nivel: Record<string, string> | null;
}

const guiaVacia = (): Record<Nivel, string> => ({ inicial: '', en_proceso: '', logrado: '', destacado: '' });

const esTipo = (t: unknown): t is TipoAtributo => TIPOS_ATRIBUTO.includes(t as TipoAtributo);

export function aEditable(f: FilaAtributoDb): AtributoEditable {
  const g = guiaVacia();
  for (const n of NIVELES) g[n] = String(f.guia_por_nivel?.[n] ?? '');
  return {
    attr_key: f.attr_key,
    nombre: f.nombre,
    descripcion: f.descripcion ?? '',
    peso: Number(f.peso),
    activo: !!f.activo,
    tipo: esTipo(f.tipo) ? f.tipo : 'otro',
    fijo_en_todas: !!f.fijo_en_todas,
    guia: g,
  };
}

export interface PlantillaLeida {
  /** true = la escuela ya tiene la suya; false = está usando la de SportMaps. */
  delClub: boolean;
  atributos: AtributoEditable[];
}

/** Elige las filas que valen para (deporte, posición): las del club si hay alguna, si no las de SportMaps. */
export function plantillaDeFilas(filas: FilaAtributoDb[], schoolId: string, sport: string, position: string): PlantillaLeida {
  const de = filas.filter((f) => f.sport_key === sport && f.position_key === position);
  const delClub = de.filter((f) => f.school_id === schoolId);
  const usar = delClub.length > 0 ? delClub : de.filter((f) => f.school_id === null);
  return {
    delClub: delClub.length > 0,
    atributos: [...usar].sort((a, b) => a.orden - b.orden || a.attr_key.localeCompare(b.attr_key)).map(aEditable),
  };
}

/** Cuántos atributos fijos activos aporta el deporte a TODAS sus posiciones (los comunes vigentes). */
export function fijosDelDeporte(comunes: AtributoEditable[]): number {
  return comunes.filter((a) => a.activo && a.fijo_en_todas).length;
}

// ---------------------------------------------------------------------------
// Claves y atributos nuevos
// ---------------------------------------------------------------------------

/** «Pase corto» → `pase_corto`. Cumple ^[a-z][a-z0-9_]{1,40}$ y no choca con las usadas. */
export function claveDesdeNombre(nombre: string, usadas: Iterable<string>): string {
  const ocupadas = new Set(usadas);
  let base = nombre
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    .slice(0, 34);
  if (!/^[a-z]/.test(base)) base = `atributo_${base}`.replace(/_+$/, '');
  if (base.length < 2) base = 'atributo';
  let clave = base;
  for (let i = 2; ocupadas.has(clave); i++) clave = `${base}_${i}`;
  return clave;
}

export function atributoNuevo(nombre: string, usadas: Iterable<string>): AtributoEditable {
  return {
    attr_key: claveDesdeNombre(nombre, usadas),
    nombre: nombre.trim(),
    descripcion: '',
    peso: 1,
    activo: true,
    tipo: 'tecnico',
    fijo_en_todas: false,
    guia: guiaVacia(),
  };
}

// ---------------------------------------------------------------------------
// Validación (espejo de la RPC) y payload
// ---------------------------------------------------------------------------

export interface ContextoValidacion {
  esComun: boolean;
  /** Fijos activos que el deporte suma a CADA posición (solo cuando se edita una posición). */
  fijosDelDeporte: number;
}

/** Lista de problemas en español; vacía = se puede guardar. Lista vacía de atributos = volver a SportMaps (válido). */
export function validarPlantilla(lista: AtributoEditable[], ctx: ContextoValidacion): string[] {
  if (lista.length === 0) return [];
  const errores: string[] = [];
  if (lista.length > 16) errores.push('Son demasiados atributos (máximo 16 en la lista).');
  const claves = new Set<string>();
  for (const a of lista) {
    const quien = a.nombre.trim() || 'Un atributo sin nombre';
    if (!a.nombre.trim()) errores.push('Todos los atributos necesitan un nombre.');
    else if (a.nombre.trim().length > MAX_NOMBRE) errores.push(`«${quien}»: el nombre pasa de ${MAX_NOMBRE} letras.`);
    if (claves.has(a.attr_key)) errores.push(`«${quien}»: está repetido.`);
    claves.add(a.attr_key);
    if (a.descripcion.length > MAX_DESCRIPCION) errores.push(`«${quien}»: la descripción pasa de ${MAX_DESCRIPCION} letras.`);
    if (!(a.peso >= 0 && a.peso <= 10)) errores.push(`«${quien}»: el peso va de 0 a 10.`);
    for (const n of NIVELES) {
      if (a.guia[n].length > MAX_GUIA) errores.push(`«${quien}»: la guía de «${TEXTO_NIVEL[n]}» pasa de ${MAX_GUIA} letras.`);
    }
  }
  const activos = lista.filter((a) => a.activo);
  if (ctx.esComun) {
    const fijos = activos.filter((a) => a.fijo_en_todas).length;
    if (fijos > MAX_FIJOS) errores.push(`Solo puede haber ${MAX_FIJOS} atributos fijos (marcaste ${fijos}).`);
    return errores;
  }
  if (activos.length === 0) errores.push('Deja al menos un atributo activo.');
  if (activos.length + ctx.fijosDelDeporte > MAX_ATRIBUTOS) {
    errores.push(
      ctx.fijosDelDeporte > 0
        ? `Entre los de esta posición (${activos.length}) y los fijos del deporte (${ctx.fijosDelDeporte}) pasan de ${MAX_ATRIBUTOS}. Desactiva alguno.`
        : `Pasan de ${MAX_ATRIBUTOS} atributos activos. Desactiva alguno.`,
    );
  }
  if (activos.length > 0 && !activos.some((a) => a.peso > 0)) errores.push('Al menos un atributo activo debe pesar más de 0.');
  return errores;
}

export function payloadAjustar(lista: AtributoEditable[], esComun: boolean): Array<Record<string, unknown>> {
  return lista.map((a, i) => {
    const guia: Record<string, string> = {};
    for (const n of NIVELES) {
      const t = a.guia[n].trim();
      if (t) guia[n] = t;
    }
    const fila: Record<string, unknown> = {
      attr_key: a.attr_key,
      nombre: a.nombre.trim(),
      descripcion: a.descripcion.trim() || null,
      peso: a.peso,
      orden: i,
      activo: a.activo,
      tipo: a.tipo,
      guia_por_nivel: Object.keys(guia).length ? guia : null,
    };
    if (esComun) fila.fijo_en_todas = a.fijo_en_todas;
    return fila;
  });
}

/** ¿Cambió algo respecto de lo que se leyó? (compara lo que se guardaría) */
export function plantillaCambio(original: AtributoEditable[], actual: AtributoEditable[], esComun: boolean): boolean {
  return JSON.stringify(payloadAjustar(original, esComun)) !== JSON.stringify(payloadAjustar(actual, esComun));
}

/** Mensajes de la RPC → español. */
export function mensajeErrorPlantilla(e: unknown): string {
  const m = String((e as { message?: string })?.message ?? e ?? '');
  if (/42501|permission denied|no_autorizado|alcance/i.test(m)) return 'No tienes permiso para cambiar la plantilla de esta escuela.';
  if (/posicion_desconocida/.test(m)) return 'Esa posición ya no existe. Recarga la página.';
  if (/maximo_3_atributos_fijos/.test(m)) return `Solo puede haber ${MAX_FIJOS} atributos fijos.`;
  if (/entre_1_y_8_atributos_activos/.test(m)) return `Cada posición lleva entre 1 y ${MAX_ATRIBUTOS} atributos activos, contando los fijos del deporte.`;
  if (/al_menos_un_atributo_con_peso/.test(m)) return 'Al menos un atributo activo debe pesar más de 0.';
  if (/guia_invalida/.test(m)) return `Cada guía de nivel admite hasta ${MAX_GUIA} letras.`;
  if (/atributos_invalidos/.test(m)) return 'La lista de atributos no es válida.';
  if (/check|violates|22023|23514/i.test(m)) return 'Revisa los nombres, los pesos y los textos: alguno no es válido.';
  return 'No pudimos guardar la plantilla. Intenta de nuevo.';
}
