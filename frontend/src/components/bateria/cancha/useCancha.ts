/**
 * Datos y guardado de la cancha.
 *  - useInicioCancha: batería activa, flag y jornadas (paso «elegir jornada»).
 *  - useJornadaCancha: todo lo de UNA jornada, leído al abrir (una lectura por tabla).
 *  - useCaptura: estado editable de la lista. Cada cambio de una fila se guarda solo
 *    (espera ~800 ms) con bateria_guardar_medicion; si falla por red, va a la cola sin
 *    señal; si falla por regla, el mensaje queda en la fila.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@/lib/bateria/api';
import { validarValores } from '@/lib/bateria/calculo';
import type { Evaluado, Prueba, RespuestaCalculo, Sexo } from '@/lib/bateria/types';
import {
  capturasDesde, claveDe, filaLote, resultadoLocal, superponerCola, tieneDato,
  type CapturaFila, type ResultadoLocal,
} from './canchaModel';
import { bateriaHabilitada, cargarPersonas, obtenerBateria, type PersonaFicha } from './datosCancha';
import { claveEnvio, descartar, encolar } from './useColaBateria';
import { pendientesDe } from '@/lib/bateria/colaBateria';

export const DEBOUNCE_MS = 800;

export function useInicioCancha(schoolId: string | null) {
  return useQuery({
    queryKey: ['bateria-cancha', 'inicio', schoolId],
    enabled: !!schoolId,
    staleTime: 60_000,
    queryFn: async () => {
      const [habilitada, bateria] = await Promise.all([
        bateriaHabilitada(schoolId!),
        api.obtenerBateriaActiva(schoolId!),
      ]);
      if (habilitada === false || !bateria) return { habilitada: habilitada !== false, bateria, jornadas: [] };
      const jornadas = await api.listarJornadas(schoolId!);
      return { habilitada: true, bateria, jornadas };
    },
  });
}

export function useJornadaCancha(schoolId: string | null, jornadaId: string | null) {
  return useQuery({
    queryKey: ['bateria-cancha', 'jornada', jornadaId],
    enabled: !!schoolId && !!jornadaId,
    staleTime: 30_000,
    queryFn: async () => {
      const jornada = await api.obtenerJornada(jornadaId!);
      if (!jornada) return null;
      const [bateria, pruebas, baremos, posiciones, evaluados, aspirantes, resultados, misGrupos, anotables] = await Promise.all([
        obtenerBateria(jornada.bateria_id),
        api.listarPruebas(jornada.bateria_id),
        api.listarBaremos(jornada.bateria_id),
        api.listarPosiciones(jornada.school_id),
        api.listarEvaluados(jornada),
        api.listarAspirantes(jornada.id),
        api.listarResultados(jornada.id),
        api.misGruposEnEscuela(jornada.school_id),
        api.gruposQuePuedoAnotar(jornada.school_id),
      ]);
      const [mediciones, personas] = await Promise.all([
        api.listarMediciones(resultados.map((r) => r.id)),
        cargarPersonas(jornada.school_id, evaluados, aspirantes),
      ]);
      return { jornada, bateria, pruebas, baremos, posiciones, evaluados, resultados, mediciones, personas, misGrupos, anotables };
    },
  });
}

export type DatosJornada = NonNullable<ReturnType<typeof useJornadaCancha>['data']>;

export type EstadoGuardado = 'pendiente' | 'guardando' | 'guardado' | 'en_cola' | 'error';
export interface EstadoFila { estado: EstadoGuardado; mensaje?: string | null }

const claveFila = (k: string, prueba: string) => `${k}|${prueba}`;

function esRed(e: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return api.esErrorDeRed(e);
}

export function useCaptura(datos: DatosJornada | null | undefined, schoolId: string | null) {
  const qc = useQueryClient();
  const [capturas, setCapturas] = useState<Record<string, Record<string, CapturaFila>>>({});
  const [resultados, setResultados] = useState<Record<string, ResultadoLocal>>({});
  const [personas, setPersonas] = useState<Record<string, PersonaFicha>>({});
  const [estados, setEstados] = useState<Record<string, EstadoFila>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const envios = useRef(new Map<string, () => void>());
  const secuencia = useRef(new Map<string, number>());
  const capturasRef = useRef(capturas);
  capturasRef.current = capturas;

  // Lo leído de la base entra al estado, sin pisar lo que se está editando o sigue en la cola.
  useEffect(() => {
    if (!datos) return;
    const desdeBase = superponerCola(
      capturasDesde(datos.resultados, datos.mediciones),
      pendientesDe(datos.jornada.id),
    );
    setCapturas((prev) => {
      const out = { ...desdeBase };
      for (const fk of [...timers.current.keys(), ...envios.current.keys()]) {
        const [k, p] = fk.split('|');
        const local = prev[k]?.[p];
        if (local) out[k] = { ...(out[k] ?? {}), [p]: local };
      }
      return out;
    });
    setResultados(Object.fromEntries(datos.resultados.map((r) => [`${r.subject_type}:${r.subject_id}`, resultadoLocal(r)])));
    setPersonas(datos.personas);
  }, [datos]);

  const marcar = (fk: string, e: EstadoFila | null) =>
    setEstados((prev) => {
      const out = { ...prev };
      if (e) out[fk] = e; else delete out[fk];
      return out;
    });

  const aplicarRespuesta = useCallback((k: string, r: RespuestaCalculo) => {
    setResultados((prev) => ({
      ...prev,
      [k]: { id: r.resultado_id, version: r.version, estado: r.estado, posicionKey: r.posicion_key, sexo: r.sexo, edad: r.edad },
    }));
  }, []);

  const enviar = useCallback(async (e: Evaluado, prueba: Prueba, c: CapturaFila) => {
    if (!datos || !schoolId) return;
    const k = claveDe(e);
    const fk = claveFila(k, prueba.clave);
    const n = (secuencia.current.get(fk) ?? 0) + 1;
    secuencia.current.set(fk, n);
    const fila = filaLote(e, prueba, c);
    const jornadaId = datos.jornada.id;
    const keyCola = claveEnvio(jornadaId, prueba.clave, e.subject_type, e.subject_id);
    const aCola = () => {
      encolar({ schoolId, jornadaId, pruebaClave: prueba.clave, fila, etiqueta: `${e.nombre} · ${prueba.nombre}` });
      marcar(fk, { estado: 'en_cola' });
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { aCola(); return; }
    marcar(fk, { estado: 'guardando' });
    envios.current.set(fk, () => undefined);
    try {
      const r = await api.guardarMedicion({
        jornadaId, subjectType: e.subject_type, subjectId: e.subject_id, pruebaClave: prueba.clave,
        valores: fila.valores, observacion: fila.observacion ?? null, teamId: fila.team_id ?? null,
      });
      if (secuencia.current.get(fk) !== n) return; // llegó una edición más nueva
      descartar(keyCola); // lo que hubiera en la cola para esta fila quedó viejo
      aplicarRespuesta(k, r);
      marcar(fk, { estado: 'guardado' });
    } catch (err) {
      if (secuencia.current.get(fk) !== n) return;
      if (esRed(err)) aCola();
      else marcar(fk, { estado: 'error', mensaje: api.mensajeDeError(err) });
    } finally {
      if (secuencia.current.get(fk) === n) envios.current.delete(fk);
    }
  }, [datos, schoolId, aplicarRespuesta]);

  /** Cambia lo anotado de una fila y programa el guardado. */
  const editar = useCallback((e: Evaluado, prueba: Prueba, c: CapturaFila) => {
    const k = claveDe(e);
    const fk = claveFila(k, prueba.clave);
    setCapturas((prev) => ({ ...prev, [k]: { ...(prev[k] ?? {}), [prueba.clave]: c } }));
    const previo = timers.current.get(fk);
    if (previo) clearTimeout(previo);
    const error = validarValores(prueba, c.valores);
    if (error) {
      timers.current.delete(fk);
      marcar(fk, { estado: 'error', mensaje: api.mensajeDeError(error) });
      return;
    }
    // Sin números y sin observación, y nunca guardado: no hay nada que enviar.
    if (!tieneDato(c.valores) && !c.observacion && !resultados[k]) {
      timers.current.delete(fk);
      marcar(fk, null);
      return;
    }
    marcar(fk, { estado: 'pendiente' });
    timers.current.set(fk, setTimeout(() => {
      timers.current.delete(fk);
      void enviar(e, prueba, c);
    }, DEBOUNCE_MS));
  }, [enviar, resultados]);

  /** Sexo o posición desde un chip de la fila (necesita señal). */
  const completar = useCallback(async (e: Evaluado, d: { sexo?: Sexo; posicionKey?: string }) => {
    if (!datos) return { ok: false, mensaje: 'Sin datos de la jornada.' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, mensaje: 'Sin señal: esto se guarda cuando vuelva la conexión.' };
    }
    const k = claveDe(e);
    try {
      const r = await api.completarDatos({
        jornadaId: datos.jornada.id, subjectType: e.subject_type, subjectId: e.subject_id,
        sexo: d.sexo, posicionKey: d.posicionKey, teamId: e.subject_type === 'aspirante' ? null : e.team_id,
      });
      aplicarRespuesta(k, r);
      setPersonas((prev) => ({
        ...prev,
        [k]: { posicionKey: r.posicion_key ?? prev[k]?.posicionKey ?? null, sexo: r.sexo ?? prev[k]?.sexo ?? null },
      }));
      if (d.posicionKey) {
        // La base borra lo anotado en pruebas que ya no le tocan a la nueva posición.
        setCapturas((prev) => {
          const mias = { ...(prev[k] ?? {}) };
          for (const p of datos.pruebas) {
            if (p.aplica_a && !p.aplica_a.includes(d.posicionKey!)) delete mias[p.clave];
          }
          return { ...prev, [k]: mias };
        });
      }
      return { ok: true, mensaje: null };
    } catch (err) {
      return { ok: false, mensaje: api.mensajeDeError(err) };
    }
  }, [datos, aplicarRespuesta]);

  // Al salir de la pantalla, lo que estaba esperando se manda ya (no se pierde).
  const pendientesRef = useRef<() => void>(() => undefined);
  pendientesRef.current = () => {
    for (const [fk, t] of timers.current) {
      clearTimeout(t);
      const [k, p] = fk.split('|');
      const e = datos?.evaluados.find((x) => claveDe(x) === k);
      const prueba = datos?.pruebas.find((x) => x.clave === p);
      const c = capturasRef.current[k]?.[p];
      if (e && prueba && c) void enviar(e, prueba, c);
    }
    timers.current.clear();
  };
  useEffect(() => () => pendientesRef.current(), []);

  const recargar = useCallback(() => {
    if (datos) void qc.invalidateQueries({ queryKey: ['bateria-cancha', 'jornada', datos.jornada.id] });
  }, [qc, datos]);

  return useMemo(() => ({
    capturas, resultados, personas, estados, editar, completar, recargar,
    estadoDe: (k: string, prueba: string) => estados[claveFila(k, prueba)] ?? null,
  }), [capturas, resultados, personas, estados, editar, completar, recargar]);
}
