/**
 * Periodo unificado de Dinero (spec finanzas-v2-front §2.4).
 *   mes=AAAA-MM · trim=AAAA-Qn · anio=AAAA · desde/hasta=AAAA-MM-DD
 * Todo en fecha local de Bogotá: `todayColombia()`, nunca `toISOString().slice(0,10)`
 * (a las 19:00 hora Colombia el UTC ya es el día/mes siguiente).
 */
import { todayColombia } from '@/lib/dateUtils';

export type Periodo =
  | { tipo: 'mes'; mes: string }
  | { tipo: 'trim'; anio: number; q: 1 | 2 | 3 | 4 }
  | { tipo: 'anio'; anio: number }
  | { tipo: 'rango'; desde: string; hasta: string };

export interface ParamsPeriodo {
  mes?: string | null;
  trim?: string | null;
  anio?: string | null;
  desde?: string | null;
  hasta?: string | null;
}

const RE_MES = /^(\d{4})-(0[1-9]|1[0-2])$/;
const RE_TRIM = /^(\d{4})-Q([1-4])$/;
const RE_ANIO = /^\d{4}$/;
const RE_DIA = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (n: number) => String(n).padStart(2, '0');

export function esMesValido(v: unknown): v is string {
  return typeof v === 'string' && RE_MES.test(v);
}

export function esDiaValido(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = RE_DIA.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= diasDelMes(y, mo);
}

export function diasDelMes(anio: number, mes1a12: number): number {
  return new Date(anio, mes1a12, 0).getDate();
}

/** «AAAA-MM» de hoy en Bogotá. */
export function mesActual(hoy: string = todayColombia()): string {
  return hoy.slice(0, 7);
}

/** Suma `delta` meses a un «AAAA-MM» (cruza de año). */
export function moverMes(mes: string, delta: number): string {
  const [y, m] = mes.split('-').map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

export function periodoActual(hoy: string = todayColombia()): Periodo {
  return { tipo: 'mes', mes: mesActual(hoy) };
}

/**
 * Lee el periodo de los parámetros de la URL. Prioridad: rango > trim > mes > anio.
 * Un valor inválido se ignora; sin nada válido cae al mes actual de Bogotá.
 */
export function parsePeriodo(params: ParamsPeriodo, hoy: string = todayColombia()): Periodo {
  const { desde, hasta, trim, mes, anio } = params;
  if (esDiaValido(desde) && esDiaValido(hasta)) {
    return desde <= hasta ? { tipo: 'rango', desde, hasta } : { tipo: 'rango', desde: hasta, hasta: desde };
  }
  const mt = trim ? RE_TRIM.exec(trim) : null;
  if (mt) return { tipo: 'trim', anio: Number(mt[1]), q: Number(mt[2]) as 1 | 2 | 3 | 4 };
  if (esMesValido(mes)) return { tipo: 'mes', mes };
  if (anio && RE_ANIO.test(anio)) return { tipo: 'anio', anio: Number(anio) };
  return periodoActual(hoy);
}

/** Parámetros de URL de un periodo; el periodo por defecto (mes actual) devuelve `{}` (URL limpia). */
export function periodoAParams(p: Periodo, hoy: string = todayColombia()): Record<string, string> {
  switch (p.tipo) {
    case 'mes':
      return p.mes === mesActual(hoy) ? {} : { mes: p.mes };
    case 'trim':
      return { trim: `${p.anio}-Q${p.q}` };
    case 'anio':
      return { anio: String(p.anio) };
    case 'rango':
      return { desde: p.desde, hasta: p.hasta };
  }
}

/** Rango inclusivo en fechas «AAAA-MM-DD» de Bogotá. */
export function rangoDe(p: Periodo): { desde: string; hasta: string } {
  switch (p.tipo) {
    case 'mes': {
      const [y, m] = p.mes.split('-').map(Number);
      return { desde: `${p.mes}-01`, hasta: `${p.mes}-${pad(diasDelMes(y, m))}` };
    }
    case 'trim': {
      const m0 = (p.q - 1) * 3 + 1;
      const mFin = m0 + 2;
      return { desde: `${p.anio}-${pad(m0)}-01`, hasta: `${p.anio}-${pad(mFin)}-${pad(diasDelMes(p.anio, mFin))}` };
    }
    case 'anio':
      return { desde: `${p.anio}-01-01`, hasta: `${p.anio}-12-31` };
    case 'rango':
      return { desde: p.desde, hasta: p.hasta };
  }
}

/** Periodo anterior o siguiente del mismo tipo (el rango no se mueve). */
export function moverPeriodo(p: Periodo, delta: number): Periodo {
  switch (p.tipo) {
    case 'mes':
      return { tipo: 'mes', mes: moverMes(p.mes, delta) };
    case 'trim': {
      const idx = p.anio * 4 + (p.q - 1) + delta;
      return { tipo: 'trim', anio: Math.floor(idx / 4), q: ((idx % 4) + 1) as 1 | 2 | 3 | 4 };
    }
    case 'anio':
      return { tipo: 'anio', anio: p.anio + delta };
    case 'rango':
      return p;
  }
}

/** ¿El periodo empieza después de hoy (Bogotá)? Sirve para deshabilitar «siguiente». */
export function esFuturo(p: Periodo, hoy: string = todayColombia()): boolean {
  return rangoDe(p).desde > hoy;
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export function nombreMes(mes: string): string {
  const [y, m] = mes.split('-').map(Number);
  return `${MESES[m - 1]} de ${y}`;
}

function diaCorto(d: string): string {
  const [y, m, dd] = d.split('-').map(Number);
  return `${dd} ${MESES[m - 1].slice(0, 3)} ${y}`;
}

export function etiquetaPeriodo(p: Periodo): string {
  switch (p.tipo) {
    case 'mes':
      return nombreMes(p.mes);
    case 'trim':
      return `Trimestre ${p.q} de ${p.anio}`;
    case 'anio':
      return String(p.anio);
    case 'rango':
      return `${diaCorto(p.desde)} al ${diaCorto(p.hasta)}`;
  }
}
