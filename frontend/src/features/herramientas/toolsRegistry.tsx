import type { ComponentType } from "react";
import { CostoEntrenador, PuntoEquilibrio, CategoriaPorAnio } from "./toolsBase";
import {
  PlanificadorMesociclo,
  PlanificadorTemporada,
  CargaSrpe,
  ZonasFrecuenciaCardiaca,
  TestCooper,
  RitmoNatacion,
  BateriaTecnica,
  ProgresoMedidas,
  CuotaEvento,
  DescuentoHermanos,
} from "./toolsDeporte";
import { CalculadoraUnaRepeticionMaxima, RitmosCarrera, SeriesNatacionCss, PlanificadorTapering } from "./toolsDeporte2";

/** slug de la herramienta → su calculadora. Los metadatos viven en src/data/herramientas.json. */
export const TOOL_WIDGETS: Record<string, ComponentType> = {
  "planificador-mesociclo": PlanificadorMesociclo,
  "planificador-temporada": PlanificadorTemporada,
  "carga-interna-srpe": CargaSrpe,
  "zonas-frecuencia-cardiaca": ZonasFrecuenciaCardiaca,
  "test-cooper": TestCooper,
  "ritmo-natacion": RitmoNatacion,
  "bateria-tecnica": BateriaTecnica,
  "progreso-medidas": ProgresoMedidas,
  "punto-equilibrio": PuntoEquilibrio,
  "costo-entrenador": CostoEntrenador,
  "cuota-evento": CuotaEvento,
  "descuento-hermanos": DescuentoHermanos,
  "categoria-por-anio": CategoriaPorAnio,
  "calculadora-1rm": CalculadoraUnaRepeticionMaxima,
  "ritmos-de-carrera": RitmosCarrera,
  "series-natacion-css": SeriesNatacionCss,
  "planificador-tapering": PlanificadorTapering,
};
