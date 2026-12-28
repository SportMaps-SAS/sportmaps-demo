/**
 * Batería de pruebas — contrato compartido del frontend (spec docs/specs/bateria-de-pruebas.md).
 *
 * Refleja la migración 20261203154948_bateria_f1_modelo.sql. El cálculo que vale
 * es el de la base (bateria_calcular_resultado); calculo.ts solo PREVISUALIZA con
 * la misma lógica y un test compara los dos con los casos del Excel de Monster.
 *
 * Convenciones:
 *  - Los porcentajes viajan como FRACCIÓN 0–1 (igual que el Excel y la base);
 *    se multiplican por 100 solo al mostrarlos.
 *  - Sexo interno: 'M' | 'F'. Posiciones: claves de ficha_jugador_posiciones
 *    ('armador','punta','central','opuesto','libero'); el NOMBRE que se muestra es el
 *    del club si lo tiene (Monster: Pasador, Auxiliar…).
 */

export type SubjectType = 'child' | 'profile' | 'unregistered' | 'aspirante';
export type Sexo = 'M' | 'F';
export type GrupoPrueba = 'tecnica' | 'fisica' | 'medida';
export type TipoCalculo =
  | 'aciertos'
  | 'calidad_ponderada'
  | 'repeticiones'
  | 'mejor_intento'
  | 'medida'
  | 'diferencia';
export type Nivel = 'alto' | 'medio' | 'bajo' | 'sin_baremo' | 'falta_datos';
export type Calificacion = 'alto' | 'medio' | 'bajo';
export type EstadoResultado = 'borrador' | 'cerrado' | 'anulado';
export type DecisionAspirante = 'pendiente' | 'admitido' | 'no_admitido' | 'lista_espera';

export interface CampoPrueba {
  clave: string;
  etiqueta?: string;
  /** Por defecto 0. Flexibilidad admite negativos (min −50). */
  min?: number;
  max?: number;
  /** Peso en aciertos / calidad_ponderada (por defecto 1). */
  peso?: number;
  /** Para validar «dentro + cerca ≤ balones de la zona» (levantada). */
  grupo?: string;
}

export interface ReglasPrueba {
  /** grupo → máximo (levantada: { z5: 7, z6: 6, z1: 7 }). */
  grupos?: Record<string, number>;
  /** Clave de otra prueba de la que depende (medida con ref / diferencia). */
  ref?: string;
}

export interface Prueba {
  id: string;
  bateria_id: string;
  clave: string;
  nombre: string;
  grupo: GrupoPrueba;
  calculo: TipoCalculo;
  campos: CampoPrueba[];
  reglas: ReglasPrueba;
  /** Balones (20). Solo aciertos / calidad_ponderada. */
  total: number | null;
  unidad: '%' | 'rep' | 'cm' | 's' | 'kg' | 'm';
  /** Claves de posición que hacen la prueba (null = todos). */
  aplica_a: string[] | null;
  /** Texto por posición: { punta: 'Ataca desde zona 4' }. */
  por_posicion: Record<string, string>;
  instructivo: string | null;
  montaje_url: string | null;
  orden: number;
  activo: boolean;
}

export interface Bateria {
  id: string;
  school_id: string;
  nombre: string;
  sport_key: string;
  version: number;
  estado: 'borrador' | 'activa' | 'archivada';
  corte_alto: number;
  corte_bajo: number;
  formula_fisico: 'con_nivel' | 'fija';
  visible_familia: boolean;
  ajustes_sportmaps: { clave: string; texto: string; fuente: string }[];
}

export interface Baremo {
  prueba_clave: string;
  sexo: Sexo;
  edad_min: number;
  edad_max: number;
  medio_min: number;
  medio_max: number;
  fuente: string;
  ajustado_por_sportmaps: boolean;
  nota: string | null;
}

export interface Jornada {
  id: string;
  school_id: string;
  bateria_id: string;
  version: number;
  tipo: 'convocatoria' | 'trimestre' | 'libre';
  nombre: string;
  temporada: number;
  fecha_inicio: string;
  fecha_fin: string | null;
  bot_oferta_id: string | null;
  branch_id: string | null;
  team_ids: string[] | null;
  estado: 'abierta' | 'cerrada';
}

export interface Aspirante {
  id: string;
  school_id: string;
  jornada_id: string;
  nombre: string;
  fecha_nacimiento: string | null;
  sexo: Sexo | null;
  telefono: string | null;
  documento: string | null;
  posicion_key: string | null;
  /** Inscripción del bot de la que salió (bateria_traer_inscritos). */
  lead_id?: string | null;
  /** true = solo se sabía el año: la fecha es el 1 de julio de ese año. */
  fecha_nacimiento_aprox?: boolean;
  decision: DecisionAspirante;
  categoria_asignada: string | null;
  team_sugerido_id: string | null;
  convertido_a: { subject_type: SubjectType; subject_id: string; nuevo?: boolean } | null;
}

export interface ResumenResultado {
  fortalezas: string[];
  a_mejorar: string[];
  tecnicas_con_dato?: number;
  fisicas_con_nivel?: number;
}

export interface Resultado {
  id: string;
  jornada_id: string;
  school_id: string;
  subject_type: SubjectType;
  subject_id: string;
  team_id: string | null;
  posicion_key: string | null;
  sexo: Sexo | null;
  fecha_nacimiento: string | null;
  edad: number | null;
  categoria: string | null;
  fecha_prueba: string;
  pct_tecnico: number | null;
  calif_tecnico: Calificacion | null;
  pct_fisico: number | null;
  calif_fisico: Calificacion | null;
  resumen: ResumenResultado;
  observacion_general: string | null;
  estado: EstadoResultado;
  version: number;
  cerrado_por: string | null;
  cerrado_en: string | null;
}

/** Valores capturados de una prueba: { z1: 4, z6: 3 } (null = sin anotar). */
export type Valores = Record<string, number | null>;

export interface Medicion {
  resultado_id: string;
  prueba_clave: string;
  valores: Valores;
  /** Fracción 0–1 en técnicas; número en físicas / medidas (cm saltados en diferencia). */
  valor: number | null;
  /** Medida con ref: alcance sobre la estatura · diferencia: la marca tocada. */
  derivado: number | null;
  nivel: Nivel | null;
  observacion: string | null;
  fecha: string;
  anotado_por: string | null;
  anotado_en: string;
}

/** Lo que devuelven bateria_guardar_medicion / bateria_completar_datos / bateria_calcular_resultado. */
export interface RespuestaCalculo {
  resultado_id: string;
  version: number;
  estado: EstadoResultado;
  pct_tecnico: number | null;
  calif_tecnico: Calificacion | null;
  pct_fisico: number | null;
  calif_fisico: Calificacion | null;
  resumen: ResumenResultado;
  edad: number | null;
  sexo: Sexo | null;
  categoria: string | null;
  posicion_key: string | null;
  /** Solo en bateria_guardar_medicion. */
  medicion?: Omit<Medicion, 'resultado_id'> | null;
}

/** Una persona en la lista de cancha (deportista del club o aspirante). */
export interface Evaluado {
  subject_type: SubjectType;
  subject_id: string;
  nombre: string;
  avatar_url: string | null;
  team_id: string | null;
  team_name: string | null;
  fecha_nacimiento: string | null;
}

/** Posición con el nombre que se muestra (el del club si lo tiene). */
export interface Posicion {
  position_key: string;
  sigla: string;
  nombre: string;
  orden: number;
  /** Grupos cuyos deportistas toman esta posición solos cuando no tienen otra («No aplica» en los más chicos). */
  auto_team_ids?: string[] | null;
}

export interface FilaLote {
  subject_type: SubjectType;
  subject_id: string;
  valores: Valores;
  observacion?: string | null;
  team_id?: string | null;
}
