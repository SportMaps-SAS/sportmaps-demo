/**
 * Batería de pruebas — cola en el teléfono para anotar en cancha SIN SEÑAL (spec §7.1).
 *
 * Mismo patrón que la cola de asistencia (components/coach/v2/colaAsistencia.ts):
 *  - Se persiste en localStorage (safeStorage) y nada se pierde por cerrar la app.
 *  - UNA entrada por (jornada, prueba, sujeto). Volver a anotar la misma REEMPLAZA
 *    a la pendiente (gana lo último) y sube `version`.
 *  - Cada escritura RELEE el storage y aplica el cambio sobre lo que hay (no se
 *    escribe nunca una copia vieja en memoria): la PWA y una pestaña de Chrome
 *    comparten la cola sin pisarse.
 *  - Envía UNA sola pestaña a la vez (navigator.locks si existe; si no, un candado
 *    con vencimiento en el mismo storage). Tras cada envío relee: si la entrada se
 *    volvió a anotar mientras viajaba (otra versión), la nueva sigue en la cola.
 *  - enviarPendientes agrupa por (jornada, prueba) en lotes de máx. 120 filas
 *    (bateria_guardar_lote, una transacción por lote).
 *  - Error de red / 5xx / 429 → queda pendiente con espera creciente (backoffDelay).
 *  - Error de REGLA (resultado_cerrado, prueba_no_aplica, …) → NO se pierde: queda
 *    con `error` para que el entrenador lo vea y decida (descartar). Como un lote
 *    falla entero por una sola fila mala, se reintenta fila por fila para aislarla:
 *    las buenas entran.
 */
import { backoffDelay, safeStorage, type QueueStorage } from '@/lib/tournamentActionQueue';
import { esErrorDeRed } from './api';
import type { FilaLote, SubjectType } from './types';

export const COLA_BATERIA_KEY = 'sm:bateria:cola:v1';
export const MAX_FILAS_LOTE = 120;
const CANDADO_TTL_MS = 45_000;
/** Cuánto se recuerda la última versión de una entrada ya enviada (para no reusar números). */
const VERSIONES_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface EnvioBateria {
  key: string;
  schoolId: string;
  jornadaId: string;
  pruebaClave: string;
  filas: FilaLote[];
  /** «Ana Pérez · Saque»: para mostrar qué falta subir. */
  etiqueta: string;
  version: number;
  creadoEn: number;
  intentos: number;
  /** Rechazo de regla (texto de la base): no se reintenta; el entrenador lo descarta o lo corrige. */
  error?: string | null;
  /** Espera por falta de señal: no se reintenta antes de esta hora. */
  esperaHasta?: number | null;
}

interface Estado {
  items: EnvioBateria[];
  /** key → última versión usada, también de las ya enviadas o descartadas. */
  versiones: Record<string, { v: number; at: number }>;
}

// ---------------------------------------------------------------- storage

/** Respaldo en memoria si el navegador no deja usar localStorage (modo privado, bloqueado). */
const memoria: QueueStorage = (() => {
  const data: Record<string, string> = {};
  return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
})();

function resolver(storage?: QueueStorage): QueueStorage {
  return storage ?? safeStorage() ?? memoria;
}

function leer(storage: QueueStorage): Estado {
  try {
    const raw = storage.getItem(COLA_BATERIA_KEY);
    if (!raw) return { items: [], versiones: {} };
    const p = JSON.parse(raw) as Partial<Estado>;
    return {
      items: Array.isArray(p.items)
        ? p.items.filter((i): i is EnvioBateria => !!i && typeof i.key === 'string' && Array.isArray(i.filas))
        : [],
      versiones: p.versiones && typeof p.versiones === 'object' ? p.versiones : {},
    };
  } catch {
    return { items: [], versiones: {} };
  }
}

const oyentes = new Set<() => void>();

function avisar() {
  for (const fn of [...oyentes]) {
    try { fn(); } catch { /* un oyente roto no frena a los demás */ }
  }
}

/**
 * Relee el storage, aplica `fn` sobre lo que HAY (no sobre una copia vieja) y
 * escribe. Síncrono: en una pestaña no se intercala con otra escritura.
 */
function mutar<T>(storage: QueueStorage, fn: (e: Estado) => T, ahora = Date.now()): T {
  const e = leer(storage);
  const r = fn(e);
  for (const [k, info] of Object.entries(e.versiones)) {
    if (ahora - info.at > VERSIONES_TTL_MS && !e.items.some((i) => i.key === k)) delete e.versiones[k];
  }
  try { storage.setItem(COLA_BATERIA_KEY, JSON.stringify(e)); } catch { /* lleno o bloqueado */ }
  avisar();
  return r;
}

// ---------------------------------------------------------------- API

export function claveEnvio(jornadaId: string, pruebaClave: string, subjectType: SubjectType, subjectId: string): string {
  return `${jornadaId}|${pruebaClave}|${subjectType}|${subjectId}`;
}

/** Guarda (o reemplaza) lo anotado de una persona en una prueba. Gana lo último. */
export function encolar(
  e: { schoolId: string; jornadaId: string; pruebaClave: string; fila: FilaLote; etiqueta: string },
  storage?: QueueStorage,
): EnvioBateria {
  const st = resolver(storage);
  const ahora = Date.now();
  const key = claveEnvio(e.jornadaId, e.pruebaClave, e.fila.subject_type, e.fila.subject_id);
  return mutar(st, (estado) => {
    const prev = estado.items.find((i) => i.key === key);
    const version = Math.max(prev?.version ?? 0, estado.versiones[key]?.v ?? 0) + 1;
    const item: EnvioBateria = {
      key, schoolId: e.schoolId, jornadaId: e.jornadaId, pruebaClave: e.pruebaClave,
      filas: [e.fila], etiqueta: e.etiqueta, version,
      creadoEn: prev?.creadoEn ?? ahora, intentos: 0, error: null, esperaHasta: null,
    };
    estado.items = prev ? estado.items.map((i) => (i.key === key ? item : i)) : [...estado.items, item];
    estado.versiones[key] = { v: version, at: ahora };
    return item;
  }, ahora);
}

const porCreacion = (a: EnvioBateria, b: EnvioBateria) => a.creadoEn - b.creadoEn || a.key.localeCompare(b.key);

/** Todo lo que sigue en el teléfono sin subir (también lo rechazado, que trae `error`). */
export function pendientes(storage?: QueueStorage): EnvioBateria[] {
  return leer(resolver(storage)).items.sort(porCreacion);
}

export function pendientesDe(jornadaId: string, storage?: QueueStorage): EnvioBateria[] {
  return pendientes(storage).filter((i) => i.jornadaId === jornadaId);
}

/** El entrenador decide no subirla (p. ej. tras un rechazo de regla). */
export function descartar(key: string, storage?: QueueStorage): void {
  const st = resolver(storage);
  mutar(st, (e) => { e.items = e.items.filter((i) => i.key !== key); });
}

/** Avisa cuando cambia la cola, en esta pestaña o en otra (evento `storage`). Devuelve cómo dejar de escuchar. */
export function suscribir(fn: () => void): () => void {
  oyentes.add(fn);
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === null || ev.key === COLA_BATERIA_KEY) fn();
  };
  const hayVentana = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (hayVentana) window.addEventListener('storage', onStorage);
  return () => {
    oyentes.delete(fn);
    if (hayVentana) window.removeEventListener('storage', onStorage);
  };
}

// ---------------------------------------------------------------- envío

/** ¿Reintentar (sin señal, 5xx, 429) o es un rechazo de regla? */
export function esReintentable(err: unknown): boolean {
  if (esErrorDeRed(err)) return true;
  const e = err as { status?: number; code?: string; message?: string } | null;
  const status = typeof e?.status === 'number' ? e.status : 0;
  if (status === 429 || status >= 500) return true;
  const texto = err instanceof Error ? err.message : String(e?.message ?? err ?? '');
  if (/\b429\b|too many requests|rate limit/i.test(texto)) return true;
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  } catch { /* sin navigator */ }
  return false;
}

function mensajeDe(err: unknown): string {
  if (err instanceof Error) return err.message || 'error_desconocido';
  const m = (err as { message?: unknown } | null)?.message;
  return typeof m === 'string' && m ? m : String(err ?? 'error_desconocido');
}

interface Candado {
  /** null si otra pestaña lo tiene (no espera). */
  con<T>(fn: (renovar: () => void) => Promise<T>): Promise<T | null>;
}

function nuevoId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* sin crypto */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Candado con vencimiento en el storage (respaldo de navigator.locks). */
function candadoEnStorage(storage: QueueStorage, nombre: string, ahora: () => number): Candado {
  const yo = nuevoId();
  const leerC = (): { dueno?: string; hasta?: number } | null => {
    try { return JSON.parse(storage.getItem(nombre) ?? 'null'); } catch { return null; }
  };
  const escribir = (hasta: number) => { try { storage.setItem(nombre, JSON.stringify({ dueno: yo, hasta })); } catch { /* lleno */ } };
  return {
    async con(fn) {
      const l = leerC();
      if (l && l.dueno !== yo && (l.hasta ?? 0) > ahora()) return null;
      escribir(ahora() + CANDADO_TTL_MS);
      if (leerC()?.dueno !== yo) return null; // otra pestaña escribió a la vez
      try {
        return await fn(() => { if (leerC()?.dueno === yo) escribir(ahora() + CANDADO_TTL_MS); });
      } finally {
        if (leerC()?.dueno === yo) escribir(0);
      }
    },
  };
}

type LocksLike = {
  request: (name: string, opts: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<unknown>) => Promise<unknown>;
};

function candadoPara(storage: QueueStorage, explicito: boolean, ahora: () => number): Candado {
  const nombre = `${COLA_BATERIA_KEY}:candado`;
  // Con un storage propio (tests, otra instancia) el candado vive en ese storage.
  if (!explicito) {
    try {
      const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LocksLike }).locks : undefined;
      if (locks && typeof locks.request === 'function') {
        return {
          async con(fn) {
            const r = await locks.request(nombre, { ifAvailable: true }, async (lock) => (lock ? { v: await fn(() => undefined) } : null));
            return r ? (r as { v: Awaited<ReturnType<typeof fn>> }).v : null;
          },
        };
      }
    } catch { /* sin soporte */ }
  }
  return candadoEnStorage(storage, nombre, ahora);
}

type Resultado = { enviados: number; fallidos: number; conRegla: number };

/** Envíos en curso en ESTA pestaña, por storage (no se arranca otro encima). */
const enCurso = new WeakMap<QueueStorage, Promise<Resultado>>();

/**
 * Sube lo pendiente. `enviar` es api.guardarLote en la pantalla.
 * Devuelve cuántas entradas subieron, cuántas quedaron esperando señal y cuántas
 * quedaron rechazadas por una regla.
 */
export async function enviarPendientes(
  enviar: (jornadaId: string, pruebaClave: string, filas: FilaLote[]) => Promise<unknown>,
  opts?: { storage?: QueueStorage; ahora?: () => number },
): Promise<Resultado> {
  const st = resolver(opts?.storage);
  const previo = enCurso.get(st);
  if (previo) return previo;
  const ahora = opts?.ahora ?? Date.now;
  const candado = candadoPara(st, !!opts?.storage, ahora);
  const p = (async () => {
    const r = await candado.con((renovar) => correr(st, enviar, ahora, renovar));
    // null = otra pestaña está enviando: ella sube lo que haya.
    return r ?? { enviados: 0, fallidos: 0, conRegla: 0 };
  })().finally(() => { enCurso.delete(st); });
  enCurso.set(st, p);
  return p;
}

type Foto = Pick<EnvioBateria, 'key' | 'version'>;

async function correr(
  st: QueueStorage,
  enviar: (jornadaId: string, pruebaClave: string, filas: FilaLote[]) => Promise<unknown>,
  ahora: () => number,
  renovar: () => void,
): Promise<Resultado> {
  const res: Resultado = { enviados: 0, fallidos: 0, conRegla: 0 };
  const t0 = ahora();
  const listos = leer(st).items
    .filter((i) => !i.error && (i.esperaHasta ?? 0) <= t0)
    .sort(porCreacion);
  if (listos.length === 0) return res;

  // Lotes por (jornada, prueba), en el orden en que se anotaron.
  const grupos = new Map<string, EnvioBateria[]>();
  for (const i of listos) {
    const g = `${i.jornadaId}|${i.pruebaClave}`;
    grupos.set(g, [...(grupos.get(g) ?? []), i]);
  }
  const lotes: EnvioBateria[][] = [];
  for (const items of grupos.values()) {
    let actual: EnvioBateria[] = [];
    let n = 0;
    for (const i of items) {
      if (actual.length && n + i.filas.length > MAX_FILAS_LOTE) { lotes.push(actual); actual = []; n = 0; }
      actual.push(i);
      n += i.filas.length;
    }
    if (actual.length) lotes.push(actual);
  }

  // Lo que se manda es la versión que hay en el storage JUSTO antes de enviar.
  const vigentes = (fotos: EnvioBateria[]): EnvioBateria[] => {
    const hay = leer(st).items;
    return fotos
      .map((f) => hay.find((h) => h.key === f.key))
      .filter((h): h is EnvioBateria => !!h && !h.error && (h.esperaHasta ?? 0) <= ahora());
  };

  /** Quita de la cola lo que subió, solo si nadie lo volvió a anotar mientras viajaba. */
  const quitar = (fotos: Foto[]) => mutar(st, (e) => {
    e.items = e.items.filter((i) => !fotos.some((f) => f.key === i.key && f.version === i.version));
  }, ahora());

  const esperar = (fotos: Foto[]) => mutar(st, (e) => {
    for (const i of e.items) {
      if (!fotos.some((f) => f.key === i.key && f.version === i.version)) continue;
      i.intentos += 1;
      i.esperaHasta = ahora() + backoffDelay(i.intentos);
    }
  }, ahora());

  const rechazar = (foto: Foto, mensaje: string) => mutar(st, (e) => {
    const i = e.items.find((x) => x.key === foto.key && x.version === foto.version);
    if (i) { i.error = mensaje; i.esperaHasta = null; }
  }, ahora());

  const mandar = async (items: EnvioBateria[]): Promise<'ok' | 'red' | { regla: string }> => {
    try {
      await enviar(items[0].jornadaId, items[0].pruebaClave, items.flatMap((i) => i.filas));
      return 'ok';
    } catch (err) {
      return esReintentable(err) ? 'red' : { regla: mensajeDe(err) };
    }
  };

  for (const lote of lotes) {
    renovar();
    const items = vigentes(lote);
    if (items.length === 0) continue;
    const fotos: Foto[] = items.map((i) => ({ key: i.key, version: i.version }));
    const r = await mandar(items);
    if (r === 'ok') { quitar(fotos); res.enviados += items.length; continue; }
    if (r === 'red') {
      // Sin señal: no tiene sentido seguir con los demás lotes ahora.
      esperar(fotos);
      res.fallidos += items.length;
      break;
    }
    if (items.length === 1) { rechazar(fotos[0], r.regla); res.conRegla += 1; continue; }

    // Una fila mala tumba el lote entero: se reintenta de a una para aislarla.
    let sinSenal = false;
    for (const unaFoto of items) {
      if (sinSenal) break;
      renovar();
      const [una] = vigentes([unaFoto]);
      if (!una) continue;
      const foto = { key: una.key, version: una.version };
      const r1 = await mandar([una]);
      if (r1 === 'ok') { quitar([foto]); res.enviados += 1; }
      else if (r1 === 'red') { esperar([foto]); res.fallidos += 1; sinSenal = true; }
      else { rechazar(foto, r1.regla); res.conRegla += 1; }
    }
    if (sinSenal) break;
  }
  return res;
}
