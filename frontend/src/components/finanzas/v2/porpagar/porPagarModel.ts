/**
 * Lógica pura de «Por pagar» (spec finanzas-v2-front §5.1 D). Sin React ni red:
 * totales, antigüedad, orden, filtros y validaciones. Las fechas son 'YYYY-MM-DD' de Bogotá
 * (el llamador pasa `todayColombia()`); nunca se usa `new Date()` aquí.
 */
import { dayToLocalDate } from '@/lib/dateUtils';
import { agingBuckets, daysOverdue, sortBillsOpenFirst, type AgingBuckets } from '@/lib/accounting/aging';

export { agingBuckets, sortBillsOpenFirst, type AgingBuckets };

/** PostgREST corta en 1.000 filas por consulta. */
export const BILLS_LIMIT = 1000;
export const MIN_VOID_REASON = 10;
/** owner_type fijo: Dinero V2 solo opera sobre la escuela (el dueño de las facturas es la escuela). */
export const OWNER_TYPE = 'school';

export interface Proveedor {
  id: string;
  name: string;
  nit: string | null;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
}

export interface FacturaProveedor {
  id: string;
  supplier_id: string;
  invoice_no: string | null;
  amount: number;
  amount_paid: number;
  issue_date: string;
  due_date: string;
  status: string;
  category_id: string | null;
  notes?: string | null;
  void_reason?: string | null;
  suppliers?: { name: string } | null;
}

export interface Categoria {
  id: string;
  name: string;
}

export type MetodoPago = 'pse' | 'card' | 'transfer' | 'cash' | 'other';
export const METODOS_PAGO: readonly { value: MetodoPago; label: string }[] = [
  { value: 'transfer', label: 'Transferencia' },
  { value: 'cash', label: 'Efectivo' },
  { value: 'card', label: 'Tarjeta' },
  { value: 'pse', label: 'PSE' },
  { value: 'other', label: 'Otro' },
];

export type FiltroPorPagar = 'todas' | 'vencidas' | 'semana';
export const FILTROS_POR_PAGAR: readonly FiltroPorPagar[] = ['todas', 'vencidas', 'semana'];

export type EstadoFactura = 'anulada' | 'pagada' | 'vencida' | 'abonada' | 'abierta';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const esFechaIso = (s: string): boolean => {
  if (!ISO.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const f = new Date(Date.UTC(y, m - 1, d));
  return f.getUTCFullYear() === y && f.getUTCMonth() === m - 1 && f.getUTCDate() === d;
};

/** Suma días a una fecha 'YYYY-MM-DD' sin pasar por la zona horaria del navegador. */
export function sumarDias(iso: string, dias: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10); // palabras-lint: ok · aritmética sobre fecha pura AAAA-MM-DD vía Date.UTC, no usa la hora del navegador
}

/** `due_date` es `date`: con `new Date()` se vería un día antes; dayToLocalDate lo ancla al mediodía. */
export const fechaCorta = (iso: string): string => dayToLocalDate(iso).toLocaleDateString('es-CO');

export const estaCerrada = (b: Pick<FacturaProveedor, 'status'>): boolean => b.status === 'paid' || b.status === 'void';

export const saldoDe = (b: Pick<FacturaProveedor, 'amount' | 'amount_paid'>): number => Number(b.amount) - Number(b.amount_paid);

export const estaVencida = (b: Pick<FacturaProveedor, 'status' | 'due_date'>, hoy: string): boolean => !estaCerrada(b) && b.due_date < hoy;

export function estadoDe(b: FacturaProveedor, hoy: string): EstadoFactura {
  if (b.status === 'void') return 'anulada';
  if (b.status === 'paid') return 'pagada';
  if (estaVencida(b, hoy)) return 'vencida';
  if (b.status === 'partially_paid') return 'abonada';
  return 'abierta';
}

/** Se edita o anula directo solo si no tiene pagos (la base lo vuelve a exigir). */
export const sinPagos = (b: Pick<FacturaProveedor, 'amount_paid' | 'status'>): boolean =>
  Number(b.amount_paid) === 0 && (b.status === 'open' || b.status === 'overdue');

export const sePuedePagar = (b: Pick<FacturaProveedor, 'status'>): boolean => !estaCerrada(b);

export const estaTruncada = (cantidad: number): boolean => cantidad >= BILLS_LIMIT;

export function totalesPorPagar(bills: readonly FacturaProveedor[], hoy: string): { porPagar: number; vencido: number } {
  let porPagar = 0;
  let vencido = 0;
  for (const b of bills) {
    if (estaCerrada(b)) continue;
    const saldo = saldoDe(b);
    porPagar += saldo;
    if (b.due_date < hoy) vencido += saldo;
  }
  return { porPagar, vencido };
}

/** Abiertas primero (vencimiento más próximo arriba), cerradas al final. */
export const ordenarFacturas = (bills: readonly FacturaProveedor[]): FacturaProveedor[] => sortBillsOpenFirst([...bills]);

export function filtrarFacturas(bills: readonly FacturaProveedor[], filtro: FiltroPorPagar, hoy: string): FacturaProveedor[] {
  if (filtro === 'vencidas') return bills.filter((b) => estaVencida(b, hoy));
  if (filtro === 'semana') {
    const limite = sumarDias(hoy, 7);
    return bills.filter((b) => !estaCerrada(b) && b.due_date <= limite);
  }
  return [...bills];
}

/** Texto corto de vencimiento: «Vence en 3 días», «Venció hace 5 días», «Vence hoy». */
export function textoVencimiento(b: FacturaProveedor, hoy: string): string | null {
  if (estaCerrada(b)) return null;
  const d = daysOverdue(b.due_date, hoy);
  if (d === 0) return 'Vence hoy';
  if (d > 0) return `Venció hace ${d} ${d === 1 ? 'día' : 'días'}`;
  return `Vence en ${-d} ${-d === 1 ? 'día' : 'días'}`;
}

export type Errores = Record<string, string>;

export interface ValidacionPago {
  ok: boolean;
  /** Monto efectivo a pagar (vacío = saldo total). */
  monto: number;
  errores: Errores;
}

/**
 * Valida un pago a proveedor. El servidor rechaza fecha nula o futura: se valida aquí con la fecha de Bogotá.
 * `montoTexto` vacío = pagar el saldo total.
 */
export function validarPago(p: { montoTexto: string; saldo: number; fecha: string; hoy: string }): ValidacionPago {
  const errores: Errores = {};
  const t = p.montoTexto.trim();
  const monto = t === '' ? p.saldo : Number(t);
  if (!Number.isFinite(monto) || monto <= 0) errores.monto = 'Escribe un monto mayor a 0';
  else if (monto > p.saldo) errores.monto = 'El monto supera el saldo de la factura';
  if (!p.fecha) errores.fecha = 'Indica la fecha de pago';
  else if (!esFechaIso(p.fecha)) errores.fecha = 'La fecha no es válida';
  else if (p.fecha > p.hoy) errores.fecha = 'La fecha de pago no puede ser futura';
  return { ok: Object.keys(errores).length === 0, monto: Number.isFinite(monto) ? monto : 0, errores };
}

export function validarFactura(v: { proveedorId: string; monto: string; emision: string; vence: string }): Errores {
  const errores: Errores = {};
  if (!v.proveedorId.trim()) errores.proveedor = 'Elige el proveedor';
  const m = Number(v.monto);
  if (v.monto.trim() === '' || !Number.isFinite(m)) errores.monto = 'El monto debe ser un número';
  else if (m <= 0) errores.monto = 'El monto debe ser mayor a 0';
  if (!esFechaIso(v.emision)) errores.emision = 'Indica la fecha de emisión';
  if (!esFechaIso(v.vence)) errores.vence = 'Indica la fecha de vencimiento';
  else if (esFechaIso(v.emision) && v.vence < v.emision) errores.vence = 'El vencimiento no puede ser antes de la emisión';
  return errores;
}

export const motivoValido = (motivo: string): boolean => motivo.trim().length >= MIN_VOID_REASON;

export function validarProveedor(v: { nombre: string; nit: string; email: string; telefono: string }): Errores {
  const errores: Errores = {};
  if (!v.nombre.trim()) errores.nombre = 'El nombre es obligatorio';
  else if (v.nombre.trim().length > 200) errores.nombre = 'Máximo 200 caracteres';
  if (v.nit.trim() && !/^[\d.-]*$/.test(v.nit.trim())) errores.nit = 'El NIT debe ser numérico';
  else if (v.nit.trim().length > 20) errores.nit = 'Máximo 20';
  if (v.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) errores.email = 'Email inválido';
  if (v.telefono.trim() && !/^[\d+\-()\s]{7,20}$/.test(v.telefono.trim())) errores.telefono = 'Teléfono inválido';
  return errores;
}
