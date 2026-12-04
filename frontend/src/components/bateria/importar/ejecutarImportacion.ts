/**
 * Ejecuta la importación del Excel de la batería, paso a paso y REANUDABLE.
 *
 * No es una sola transacción en la base (son varias RPC): cada lote de una prueba sí lo es
 * (bateria_guardar_lote: una fila mala = nada de ese lote). Las RPC de datos y de lote son
 * idempotentes (re-importar no duplica), y bateria_registrar_aspirante NO lo es: por eso el
 * estado guarda qué aspirantes ya se crearon y «Volver a intentar» se salta lo hecho.
 *
 * Orden: 1) aspirantes nuevos (solo en convocatorias) · 2) sexo/posición donde falten
 * 3) un lote por prueba · 4) observación general del deportista.
 */
import type { FilaLote, Jornada, Prueba, Resultado, Sexo, SubjectType } from '@/lib/bateria/types';
import {
  armarLotes, observacionGeneral, type Asignacion, type FilaExcel, type Omitida,
} from '@/lib/bateria/importarExcel';

/** Lo que el usuario decidió para cada fila del Excel. */
export type Decision =
  | { tipo: 'existente'; subject_type: SubjectType; subject_id: string; team_id: string | null; nombre: string }
  | { tipo: 'crear_aspirante' }
  | { tipo: 'omitir' };

export interface DepsImportacion {
  registrarAspirante(jornadaId: string, datos: {
    nombre: string; fecha_nacimiento?: string | null; sexo?: Sexo | null; posicion_key?: string | null;
  }): Promise<{ id: string }>;
  completarDatos(a: {
    jornadaId: string; subjectType: SubjectType; subjectId: string; sexo?: Sexo; posicionKey?: string; teamId?: string | null;
  }): Promise<unknown>;
  guardarLote(jornadaId: string, pruebaClave: string, filas: FilaLote[]): Promise<{ guardadas: number }>;
  listarResultados(jornadaId: string): Promise<Resultado[]>;
  guardarObservacion(resultadoId: string, texto: string | null): Promise<void>;
  mensajeDeError(e: unknown): string;
}

export interface FallaPaso {
  paso: 'aspirante' | 'datos' | 'lote' | 'observacion';
  clave: string;
  detalle: string;
}

export interface EstadoImportacion {
  /** fila del Excel → id del aspirante creado (para no crearlo dos veces al reintentar). */
  aspirantesCreados: Record<number, string>;
  datosHechos: string[];
  lotesHechos: string[];
  obsHechas: string[];
  guardadas: number;
  fallas: FallaPaso[];
  omitidas: Omitida[];
  avisos: string[];
  terminado: boolean;
}

export const ESTADO_INICIAL: EstadoImportacion = {
  aspirantesCreados: {}, datosHechos: [], lotesHechos: [], obsHechas: [], guardadas: 0,
  fallas: [], omitidas: [], avisos: [], terminado: false,
};

export interface EntradaImportacion {
  jornada: Pick<Jornada, 'id' | 'tipo'>;
  pruebas: Prueba[];
  filas: FilaExcel[];
  /** fila del Excel → decisión. */
  decisiones: Record<number, Decision>;
  /** Resultados que ya existen en la jornada (para no pisar posición/sexo y no tocar los cerrados). */
  resultados: Resultado[];
}

const claveSujeto = (st: string, sid: string) => `${st}:${sid}`;

export async function ejecutarImportacion(
  entrada: EntradaImportacion,
  deps: DepsImportacion,
  previo: EstadoImportacion = ESTADO_INICIAL,
  alAvanzar?: (texto: string) => void,
): Promise<EstadoImportacion> {
  const { jornada, filas, decisiones, resultados } = entrada;
  const estado: EstadoImportacion = {
    ...previo,
    aspirantesCreados: { ...previo.aspirantesCreados },
    datosHechos: [...previo.datosHechos],
    lotesHechos: [...previo.lotesHechos],
    obsHechas: [...previo.obsHechas],
    fallas: [],
    avisos: [],
    terminado: false,
  };
  const resPorSujeto = new Map(resultados.map((r) => [claveSujeto(r.subject_type, r.subject_id), r]));
  const bloqueados = new Set<string>();
  const asignaciones: Asignacion[] = [];

  // 1) Aspirantes nuevos.
  const nuevos = filas.filter((f) => decisiones[f.fila]?.tipo === 'crear_aspirante');
  if (nuevos.length && jornada.tipo !== 'convocatoria') {
    estado.avisos.push(
      `${nuevos.length} sin coincidencia no se importan: solo en una convocatoria se crean aspirantes. Inscríbelos en la escuela y vuelve a importar.`,
    );
  } else {
    for (const f of nuevos) {
      let id = estado.aspirantesCreados[f.fila];
      if (!id) {
        alAvanzar?.(`Registrando a ${f.nombre}…`);
        try {
          id = (await deps.registrarAspirante(jornada.id, {
            nombre: f.nombre, fecha_nacimiento: f.nacimiento, sexo: f.sexo, posicion_key: f.posicionKey,
          })).id;
          estado.aspirantesCreados[f.fila] = id;
        } catch (e) {
          estado.fallas.push({ paso: 'aspirante', clave: f.nombre, detalle: deps.mensajeDeError(e) });
          continue;
        }
      }
      asignaciones.push({ fila: f, subject_type: 'aspirante', subject_id: id, team_id: null, posicionKey: f.posicionKey });
    }
  }

  // 2) Sexo y posición donde falten (o cuando la posición del Excel no es la del resultado).
  for (const f of filas) {
    const d = decisiones[f.fila];
    if (d?.tipo !== 'existente') continue;
    const k = claveSujeto(d.subject_type, d.subject_id);
    const r = resPorSujeto.get(k);
    if (r?.estado === 'cerrado') {
      estado.avisos.push(`${d.nombre}: su resultado ya está cerrado; no se toca (el metodólogo lo puede reabrir y volver a importar).`);
      continue;
    }
    const sexo = f.sexo && !r?.sexo ? f.sexo : undefined;
    const posicionKey = f.posicionKey && r?.posicion_key !== f.posicionKey ? f.posicionKey : undefined;
    if ((sexo || posicionKey) && !estado.datosHechos.includes(k)) {
      alAvanzar?.(`Completando datos de ${d.nombre}…`);
      try {
        await deps.completarDatos({ jornadaId: jornada.id, subjectType: d.subject_type, subjectId: d.subject_id, sexo, posicionKey, teamId: d.team_id });
        estado.datosHechos.push(k);
      } catch (e) {
        estado.fallas.push({ paso: 'datos', clave: d.nombre, detalle: deps.mensajeDeError(e) });
        // Sin sus datos, sus filas podrían tumbar el lote entero de una prueba: se dejan fuera.
        bloqueados.add(k);
        continue;
      }
    }
    asignaciones.push({
      fila: f, subject_type: d.subject_type, subject_id: d.subject_id, team_id: d.team_id,
      posicionKey: f.posicionKey ?? r?.posicion_key ?? null,
    });
  }

  // 3) Un lote por prueba (cada uno, una transacción).
  const listos = asignaciones.filter((a) => !bloqueados.has(claveSujeto(a.subject_type, a.subject_id)));
  const { lotes, omitidas } = armarLotes(listos, entrada.pruebas);
  estado.omitidas = omitidas;
  for (const lote of lotes) {
    const k = `${lote.prueba_clave}#${lote.parte}`;
    if (estado.lotesHechos.includes(k)) continue;
    alAvanzar?.(`Guardando ${lote.prueba_clave} (${lote.filas.length})…`);
    try {
      const r = await deps.guardarLote(jornada.id, lote.prueba_clave, lote.filas);
      estado.guardadas += r.guardadas;
      estado.lotesHechos.push(k);
    } catch (e) {
      estado.fallas.push({ paso: 'lote', clave: lote.prueba_clave, detalle: deps.mensajeDeError(e) });
    }
  }

  // 4) Observación general (Deportistas!H y las de Físicas/Saltos).
  const conObs = listos.filter((a) => observacionGeneral(a.fila) && !estado.obsHechas.includes(claveSujeto(a.subject_type, a.subject_id)));
  if (conObs.length) {
    try {
      const actuales = await deps.listarResultados(jornada.id);
      const porSujeto = new Map(actuales.map((r) => [claveSujeto(r.subject_type, r.subject_id), r]));
      for (const a of conObs) {
        const k = claveSujeto(a.subject_type, a.subject_id);
        const r = porSujeto.get(k);
        // Sin resultado = no se guardó ninguna prueba suya: la observación sola no crea uno.
        if (!r || r.estado === 'cerrado') continue;
        try {
          await deps.guardarObservacion(r.id, observacionGeneral(a.fila));
          estado.obsHechas.push(k);
        } catch (e) {
          estado.fallas.push({ paso: 'observacion', clave: a.fila.nombre, detalle: deps.mensajeDeError(e) });
        }
      }
    } catch (e) {
      estado.fallas.push({ paso: 'observacion', clave: 'todas', detalle: deps.mensajeDeError(e) });
    }
  }

  estado.terminado = estado.fallas.length === 0;
  return estado;
}
