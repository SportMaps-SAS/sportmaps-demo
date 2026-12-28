/**
 * Batería de pruebas — PREVISUALIZACIÓN del cálculo, espejo exacto de
 * bateria_calcular_resultado() / bateria_nivel() / _bateria_validar_valores() de la
 * migración 20261203154948. Lo que se guarda lo calcula SIEMPRE la base; esto solo
 * muestra el resultado al instante en la cancha (y sin señal) y valida antes de
 * enviar. calculo.test.ts compara con los casos del Excel de Monster (spec §3).
 *
 * Reglas (spec §3 y §4.2):
 *  - aciertos / calidad_ponderada: Σ(campo × peso) ÷ total (peso 1 por defecto).
 *  - repeticiones: el número. mejor_intento / medida: máx de los campos.
 *  - medida con reglas.ref: derivado = valor − valor(ref).
 *  - diferencia: derivado = máx de los campos (la marca); valor = derivado − valor(ref).
 *  - Prueba sin ningún número = vacía (null), nunca 0.
 *  - Nivel físico por baremo: < medio_min bajo · [min, max] medio (bordes incluidos) · > max alto;
 *    sin fila = sin_baremo; sin edad o sexo = falta_datos.
 *  - Técnicas y % técnico/físico: ≥ corte_alto alto · < corte_bajo bajo · si no, medio.
 *  - % técnico = promedio de las técnicas con dato. % físico (con_nivel) =
 *    Σ puntos (alto 3, medio 2, bajo 1) ÷ (3 × pruebas con nivel); 'fija' divide entre
 *    las pruebas físicas que le tocan a la posición.
 */
import type {
  Baremo, Bateria, Calificacion, Nivel, Prueba, ResumenResultado, Sexo, Valores,
} from './types';

export interface MedicionCalculada {
  valor: number | null;
  derivado: number | null;
  nivel: Nivel | null;
}

/** Normaliza el sexo como _bateria_norm_sexo() de la base. */
export function normalizarSexo(s: string | null | undefined): Sexo | null {
  const t = (s ?? '').trim().toLowerCase();
  if (['m', 'male', 'masculino', 'hombre', 'h', 'niño', 'nino', 'varon', 'varón'].includes(t)) return 'M';
  if (['f', 'female', 'femenino', 'mujer', 'niña', 'nina'].includes(t)) return 'F';
  return null;
}

/** Años cumplidos a una fecha (YYYY-MM-DD), como age() de Postgres. */
export function edadA(fechaNacimiento: string | null | undefined, fecha: string): number | null {
  if (!fechaNacimiento) return null;
  const [an, mn, dn] = fechaNacimiento.slice(0, 10).split('-').map(Number);
  const [af, mf, df] = fecha.slice(0, 10).split('-').map(Number);
  if (!an || !af) return null;
  let e = af - an;
  if (mf < mn || (mf === mn && df < dn)) e -= 1;
  return e;
}

export function calificar(valor: number | null, corteAlto: number, corteBajo: number): Calificacion | null {
  if (valor === null || valor === undefined || Number.isNaN(valor)) return null;
  if (valor >= corteAlto) return 'alto';
  if (valor < corteBajo) return 'bajo';
  return 'medio';
}

export function nivelPorBaremo(
  baremos: Baremo[], pruebaClave: string, valor: number | null, edad: number | null, sexo: string | null,
): Nivel | null {
  if (valor === null || valor === undefined) return null;
  const s = normalizarSexo(sexo);
  if (edad === null || edad === undefined || !s) return 'falta_datos';
  const b = baremos.find((x) => x.prueba_clave === pruebaClave && x.sexo === s && edad >= x.edad_min && edad <= x.edad_max);
  if (!b) return 'sin_baremo';
  if (valor < Number(b.medio_min)) return 'bajo';
  if (valor > Number(b.medio_max)) return 'alto';
  return 'medio';
}

function numeros(prueba: Prueba, valores: Valores): number[] {
  return prueba.campos
    .map((c) => valores?.[c.clave])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
}

/**
 * Valor y derivado de UNA prueba. `refs` = valores ya calculados de otras pruebas
 * (estatura para alcance, alcance para los saltos).
 */
export function calcularPrueba(prueba: Prueba, valores: Valores, refs: Record<string, number | null> = {}): { valor: number | null; derivado: number | null } {
  const nums = numeros(prueba, valores);
  if (nums.length === 0) return { valor: null, derivado: null };
  switch (prueba.calculo) {
    case 'aciertos':
    case 'calidad_ponderada': {
      const suma = prueba.campos.reduce((acc, c) => {
        const v = valores?.[c.clave];
        return typeof v === 'number' ? acc + v * (c.peso ?? 1) : acc;
      }, 0);
      return { valor: prueba.total ? suma / prueba.total : null, derivado: null };
    }
    case 'repeticiones': {
      const primero = prueba.campos.map((c) => valores?.[c.clave]).find((v) => typeof v === 'number');
      return { valor: (primero as number) ?? null, derivado: null };
    }
    case 'mejor_intento':
      return { valor: Math.max(...nums), derivado: null };
    case 'medida': {
      const valor = Math.max(...nums);
      const ref = prueba.reglas?.ref ? refs[prueba.reglas.ref] : undefined;
      return { valor, derivado: prueba.reglas?.ref && ref !== null && ref !== undefined ? valor - ref : null };
    }
    case 'diferencia': {
      const marca = Math.max(...nums);
      const ref = prueba.reglas?.ref ? refs[prueba.reglas.ref] : undefined;
      return { valor: ref !== null && ref !== undefined ? marca - ref : null, derivado: marca };
    }
    default:
      return { valor: null, derivado: null };
  }
}

/**
 * Valida lo capturado como _bateria_validar_valores(). Devuelve la clave de error
 * de la base (para mensajeDeError) o null si está bien.
 */
export function validarValores(prueba: Prueba, valores: Valores): string | null {
  let suma = 0;
  for (const [k, v] of Object.entries(valores ?? {})) {
    const campo = prueba.campos.find((c) => c.clave === k);
    if (!campo) return `campo_desconocido: ${prueba.clave}.${k}`;
    if (v === null || v === undefined) continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) return `valor_invalido: ${prueba.clave}.${k}`;
    if (v < (campo.min ?? 0) || (campo.max !== undefined && v > campo.max)) {
      return `valor_fuera_de_rango: ${prueba.clave}.${k} = ${v}`;
    }
    suma += v;
  }
  for (const [g, max] of Object.entries(prueba.reglas?.grupos ?? {})) {
    const sg = prueba.campos
      .filter((c) => c.grupo === g)
      .reduce((acc, c) => acc + (typeof valores?.[c.clave] === 'number' ? (valores[c.clave] as number) : 0), 0);
    if (sg > max) return `suma_de_zona_excede: ${prueba.clave}.${g}`;
  }
  if (prueba.total !== null && prueba.total !== undefined && suma > prueba.total) {
    return `suma_excede_total: ${prueba.clave} (${suma} > ${prueba.total})`;
  }
  return null;
}

/** ¿La prueba le toca a esa posición? null = falta la posición (y la prueba depende de ella). */
export function aplicaA(prueba: Prueba, posicionKey: string | null): boolean | null {
  if (!prueba.aplica_a) return true;
  if (!posicionKey) return null;
  return prueba.aplica_a.includes(posicionKey);
}

export interface ResultadoCalculado {
  mediciones: Record<string, MedicionCalculada>;
  pct_tecnico: number | null;
  calif_tecnico: Calificacion | null;
  pct_fisico: number | null;
  calif_fisico: Calificacion | null;
  resumen: ResumenResultado;
}

/** Recalcula todo un resultado, igual que bateria_calcular_resultado(). */
export function calcularResultado(a: {
  bateria: Pick<Bateria, 'corte_alto' | 'corte_bajo' | 'formula_fisico'>;
  pruebas: Prueba[];
  baremos: Baremo[];
  /** prueba_clave → valores capturados. */
  capturas: Record<string, Valores>;
  edad: number | null;
  sexo: string | null;
  posicionKey: string | null;
}): ResultadoCalculado {
  const { bateria, baremos, capturas, edad, sexo, posicionKey } = a;
  const orden = [...a.pruebas]
    .filter((p) => p.activo !== false)
    .sort((x, y) => Number(x.calculo === 'diferencia') - Number(y.calculo === 'diferencia') || x.orden - y.orden || x.clave.localeCompare(y.clave));
  const refs: Record<string, number | null> = {};
  const mediciones: Record<string, MedicionCalculada> = {};
  let tecSuma = 0, tecN = 0, pts = 0, nNiv = 0, nFis = 0;
  const fortalezas: string[] = [];
  const aMejorar: string[] = [];

  for (const p of orden) {
    if (p.grupo === 'fisica' && (!p.aplica_a || (posicionKey !== null && p.aplica_a.includes(posicionKey)))) nFis += 1;
    const cap = capturas[p.clave];
    if (!cap) continue;
    const { valor, derivado } = calcularPrueba(p, cap, refs);
    let nivel: Nivel | null = null;
    if (valor !== null) {
      refs[p.clave] = valor;
      if (p.grupo === 'fisica') nivel = nivelPorBaremo(baremos, p.clave, valor, edad, sexo);
      else if (p.grupo === 'tecnica') nivel = calificar(valor, bateria.corte_alto, bateria.corte_bajo);
    }
    mediciones[p.clave] = { valor, derivado, nivel };
    if (p.grupo === 'tecnica' && valor !== null) { tecSuma += valor; tecN += 1; }
    if (p.grupo === 'fisica' && (nivel === 'alto' || nivel === 'medio' || nivel === 'bajo')) {
      nNiv += 1;
      pts += nivel === 'alto' ? 3 : nivel === 'medio' ? 2 : 1;
    }
    if (p.grupo !== 'medida' && nivel === 'alto') fortalezas.push(p.nombre);
    else if (p.grupo !== 'medida' && nivel === 'bajo') aMejorar.push(p.nombre);
  }

  const pctTec = tecN ? tecSuma / tecN : null;
  const pctFis = nNiv === 0 ? null
    : bateria.formula_fisico === 'fija' && nFis > 0 ? pts / (3 * nFis)
    : pts / (3 * nNiv);
  return {
    mediciones,
    pct_tecnico: pctTec,
    calif_tecnico: calificar(pctTec, bateria.corte_alto, bateria.corte_bajo),
    pct_fisico: pctFis,
    calif_fisico: calificar(pctFis, bateria.corte_alto, bateria.corte_bajo),
    resumen: { fortalezas, a_mejorar: aMejorar, tecnicas_con_dato: tecN, fisicas_con_nivel: nNiv },
  };
}

/** «70 %» a partir de una fracción. */
export function pct(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  const n = Math.round(v * 1000) / 10;
  return `${Number.isInteger(n) ? n : n.toFixed(1).replace('.', ',')} %`;
}

export const ETIQUETA_NIVEL: Record<Nivel, string> = {
  alto: 'ALTO', medio: 'MEDIO', bajo: 'BAJO', sin_baremo: 'Sin baremo', falta_datos: 'Falta edad/sexo',
};
