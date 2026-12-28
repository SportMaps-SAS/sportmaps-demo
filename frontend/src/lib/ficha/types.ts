/**
 * Ficha del deportista — contrato de lectura (espejo de `FichaJugador` en
 * bff/src/services/ficha-jugador.service.ts). Si cambia allá, cambia aquí.
 */
export type SubjectType = 'child' | 'profile' | 'unregistered';
export type NivelFicha = 'admin' | 'coach' | 'familia';
export type Banda = 'Inicial' | 'En proceso' | 'Logrado' | 'Destacado';
export type NivelPrueba = 'bajo' | 'medio' | 'bueno' | 'excelente';

export interface AtributoFicha {
  attr_key: string;
  nombre: string;
  peso: number;
  puntaje: number | null;
  banda: Banda | null;
}

export interface PuntoSerie {
  periodo_id: string;
  nombre: string;
  tipo: string;
  inicio: string;
  fin: string;
  media: number | null;
  borrador: boolean;
}

export interface CambioAtributo {
  attr_key: string;
  nombre: string;
  actual: number | null;
  vs_anterior: number | null;
  vs_inicio: number | null;
}

export interface Avance {
  anterior: { periodo_id: string; nombre: string } | null;
  inicio: { periodo_id: string; nombre: string } | null;
  media_vs_anterior: number | null;
  media_vs_inicio: number | null;
  cambios: CambioAtributo[];
  mas_mejoro: string[];
  a_trabajar: string[];
}

export interface Asistencia {
  presentes: number;
  tarde: number;
  excusadas: number;
  ausentes: number;
  fuera_del_calculo: number;
  total: number;
  pct: number | null;
}

export interface Estadistica { key: string; nombre: string; valor: number | null; unidad: string | null }

export interface PruebaFisica {
  metric_key: string;
  nombre: string;
  unidad: string | null;
  valor: number;
  fecha: string;
  nivel: NivelPrueba | null;
}

export interface PeriodoFicha {
  id: string;
  nombre: string;
  tipo: string;
  inicio: string;
  fin: string;
  califica: boolean;
}

export interface FichaJugador {
  nivel: NivelFicha;
  modo: 'firmada' | 'borrador' | 'calculada' | 'sin_evaluacion';
  deportista: {
    nombre: string;
    edad: number | null;
    foto_url: string | null;
    numero: number | null;
    categoria: string | null;
    deporte: string | null;
    posicion: { key: string; sigla: string; nombre: string; zona_texto: string | null } | null;
    lado_habil: string | null;
    medidas: { estatura_cm: number | null; peso_kg: number | null; envergadura_cm: number | null };
  };
  periodo: (PeriodoFicha & { estado: string }) | null;
  periodos: PeriodoFicha[];
  atributos: AtributoFicha[];
  media: { valor: number; banda: Banda } | null;
  media_oculta: boolean;
  serie: PuntoSerie[];
  avance: Avance | null;
  asistencia: Asistencia;
  estadisticas: Estadistica[];
  temporada: number;
  pruebas: PruebaFisica[];
  historial_manual: { anio: number; club: string; categoria: string | null; rol: string | null; partidos: number | null }[];
  textos: { fortalezas: string | null; a_mejorar: string | null; objetivos: string | null } | null;
  observaciones_club: string | null;
  firmas: { nombre: string; cargo: string; firmado_en: string }[];
  firmada_en: string | null;
}
