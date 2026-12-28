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
 *
 * Un mismo Excel puede mezclar deportistas y aspirantes de convocatoria: la decisión de cada
 * fila puede traer `jornada_id` (la convocatoria del aspirante). Los pasos corren por jornada
 * destino; sin `jornada_id`, la fila va a la jornada donde se importa.
 */
import type { FilaLote, Jornada, Prueba, Resultado, Sexo, SubjectType } from '@/lib/bateria/types';
import {
  armarLotes, observacionGeneral, type Asignacion, type FilaExcel, type Omitida,
} from '@/lib/bateria/importarExcel';

/** Lo que el usuario decidió para cada fila del Excel. */
export type Decision =
  | { tipo: 'existente'; subject_type: SubjectType; subject_id: string; team_id: string | null; nombre: string; jornada_id?: string }
  /** jornada_id: la convocatoria donde se crea (cuando se importa en una jornada que no lo es). */
  | { tipo: 'crear_aspirante'; jornada_id?: string }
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

/** La base no deja al entrenador guardar a quien no es de sus grupos: no es una falla que se reintente. */
const esSinPermiso = (e: unknown) => (e instanceof Error ? e.message : String(e ?? '')).includes('sin_permiso');

export async function ejecutarImportacion(
  entrada: EntradaImportacion,
  deps: DepsImportacion,
  previo: EstadoImportacion = ESTADO_INICIAL,
  alAvanzar?: (texto: string) => void,
): Promise<EstadoImportacion> {
  const { jornada, filas, decisiones } = entrada;
  const estado: EstadoImportacion = {
    ...previo,
    aspirantesCreados: { ...previo.aspirantesCreados },
    datosHechos: [...previo.datosHechos],
    lotesHechos: [...previo.lotesHechos],
    obsHechas: [...previo.obsHechas],
    fallas: [],
    omitidas: [],
    avisos: [],
    terminado: false,
  };

  // Jornada destino de cada fila: la propia salvo que la decisión diga otra (convocatoria).
  const destino = (f: FilaExcel): string => {
    const d = decisiones[f.fila];
    return (d && d.tipo !== 'omitir' && d.jornada_id) || jornada.id;
  };
  const ids = [jornada.id, ...new Set(filas.map(destino).filter((id) => id !== jornada.id))];
  const fuera = new Map<string, string>(); // sujeto → nombre: no es de los grupos de quien importa
  for (const id of ids) {
    const propias = filas.filter((f) => destino(f) === id);
    if (!propias.length) continue;
    let resultados = entrada.resultados;
    if (id !== jornada.id) {
      try {
        resultados = await deps.listarResultados(id);
      } catch (e) {
        estado.fallas.push({ paso: 'lote', clave: 'convocatoria', detalle: deps.mensajeDeError(e) });
        continue;
      }
    }
    await importarEnJornada(
      // Solo se manda a otra jornada lo que es de convocatoria (aspirantes).
      { id, tipo: id === jornada.id ? jornada.tipo : 'convocatoria', prefijo: id === jornada.id ? '' : `${id}|` },
      propias, decisiones, resultados, entrada.pruebas, deps, estado, fuera, alAvanzar,
    );
  }
  if (fuera.size) {
    const nombres = [...fuera.values()];
    estado.avisos.push(
      `${nombres.length === 1 ? 'No se guardó 1 deportista porque no es' : `No se guardaron ${nombres.length} deportistas porque no son`} de tus grupos: ${nombres.join(', ')}. Que ${nombres.length === 1 ? 'lo' : 'los'} suba el metodólogo o un administrador, o pide que te asignen ese grupo. Lo demás sí quedó guardado.`,
    );
  }

  estado.terminado = estado.fallas.length === 0;
  return estado;
}

/** Pasos 1–4 sobre una sola jornada. `prefijo` separa las claves de reanudación entre jornadas. */
async function importarEnJornada(
  jornada: { id: string; tipo: Jornada['tipo']; prefijo: string },
  filas: FilaExcel[],
  decisiones: Record<number, Decision>,
  resultados: Resultado[],
  pruebas: Prueba[],
  deps: DepsImportacion,
  estado: EstadoImportacion,
  fuera: Map<string, string>,
  alAvanzar?: (texto: string) => void,
): Promise<void> {
  const pre = jornada.prefijo;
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
    if ((sexo || posicionKey) && !estado.datosHechos.includes(pre + k)) {
      alAvanzar?.(`Completando datos de ${d.nombre}…`);
      try {
        await deps.completarDatos({ jornadaId: jornada.id, subjectType: d.subject_type, subjectId: d.subject_id, sexo, posicionKey, teamId: d.team_id });
        estado.datosHechos.push(pre + k);
      } catch (e) {
        if (esSinPermiso(e)) fuera.set(k, d.nombre);
        else estado.fallas.push({ paso: 'datos', clave: d.nombre, detalle: deps.mensajeDeError(e) });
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
  const { lotes, omitidas } = armarLotes(listos, pruebas);
  estado.omitidas.push(...omitidas);
  const nombreDe = new Map(listos.map((a) => [claveSujeto(a.subject_type, a.subject_id), a.fila.nombre]));
  for (const lote of lotes) {
    const k = `${pre}${lote.prueba_clave}#${lote.parte}`;
    if (estado.lotesHechos.includes(k)) continue;
    // Quien ya se supo que no es de tus grupos no se manda: tumbaría el lote de todos.
    const filasLote = lote.filas.filter((f) => !fuera.has(claveSujeto(f.subject_type, f.subject_id)));
    if (!filasLote.length) { estado.lotesHechos.push(k); continue; }
    alAvanzar?.(`Guardando ${lote.prueba_clave} (${filasLote.length})…`);
    try {
      const r = await deps.guardarLote(jornada.id, lote.prueba_clave, filasLote);
      estado.guardadas += r.guardadas;
      estado.lotesHechos.push(k);
    } catch (e) {
      if (!esSinPermiso(e)) {
        estado.fallas.push({ paso: 'lote', clave: lote.prueba_clave, detalle: deps.mensajeDeError(e) });
        continue;
      }
      // Alguien del lote no es de tus grupos: uno por uno, para guardar a los demás y saber quién.
      let ok = true;
      for (const f of filasLote) {
        const ks = claveSujeto(f.subject_type, f.subject_id);
        if (fuera.has(ks)) continue;
        try {
          estado.guardadas += (await deps.guardarLote(jornada.id, lote.prueba_clave, [f])).guardadas;
        } catch (e2) {
          if (esSinPermiso(e2)) fuera.set(ks, nombreDe.get(ks) ?? ks);
          else { ok = false; estado.fallas.push({ paso: 'lote', clave: lote.prueba_clave, detalle: deps.mensajeDeError(e2) }); }
        }
      }
      if (ok) estado.lotesHechos.push(k);
    }
  }

  // 4) Observación general (Deportistas!H y las de Físicas/Saltos).
  const conObs = listos.filter((a) => observacionGeneral(a.fila) && !fuera.has(claveSujeto(a.subject_type, a.subject_id)) && !estado.obsHechas.includes(pre + claveSujeto(a.subject_type, a.subject_id)));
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
          estado.obsHechas.push(pre + k);
        } catch (e) {
          estado.fallas.push({ paso: 'observacion', clave: a.fila.nombre, detalle: deps.mensajeDeError(e) });
        }
      }
    } catch (e) {
      estado.fallas.push({ paso: 'observacion', clave: 'todas', detalle: deps.mensajeDeError(e) });
    }
  }
}
