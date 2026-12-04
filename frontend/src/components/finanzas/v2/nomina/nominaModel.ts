/**
 * Lógica pura de «Nómina» (spec finanzas-v2-front §5.1 D). El CÁLCULO vive en la RPC `run_payroll`
 * (casos dorados): aquí solo se suman totales ya calculados por la base, se ordena, se valida y se arma
 * el HTML del desprendible. Fechas 'YYYY-MM-DD' de Bogotá (el llamador pasa `todayColombia()`).
 */
import { escapeHtml } from '@/lib/accounting/escapeHtml';
import { formatCurrency } from '@/lib/utils';

export const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'] as const;
/** owner_type fijo: Dinero V2 solo opera sobre la escuela. */
export const OWNER_TYPE = 'school';

export interface Empleado {
  id: string; full_name: string; document_id: string; contract_type: string;
  base_salary: number; transport_aid_eligible: boolean; arl_class: number | null;
  eps: string | null; afp: string | null; active: boolean;
}
export interface Liquidacion {
  id: string; period_year: number; period_month: number; status: string;
  employee_count: number; total_gross: number; total_deductions: number;
  total_net: number; total_employer: number; total_provisions: number;
}
export interface ItemNomina {
  id: string; employee_name: string; base_salary: number; transport_aid: number;
  total_deductions: number; total_employer: number; total_provisions: number; net_pay: number; exonerated: boolean;
}

export type TipoContrato = 'indefinido' | 'fijo' | 'obra_labor' | 'prestacion_servicios' | 'aprendizaje';
export const TIPOS_CONTRATO: readonly { value: TipoContrato; label: string }[] = [
  { value: 'indefinido', label: 'Indefinido' },
  { value: 'fijo', label: 'Término fijo' },
  { value: 'obra_labor', label: 'Obra o labor' },
  { value: 'prestacion_servicios', label: 'Prestación de servicios' },
  { value: 'aprendizaje', label: 'Aprendizaje' },
];
export const etiquetaContrato = (c: string): string => TIPOS_CONTRATO.find((t) => t.value === c)?.label ?? c.replace(/_/g, ' ');

export type FiltroLiquidaciones = 'todas' | 'pagadas' | 'borradores';

export const nombrePeriodo = (r: Pick<Liquidacion, 'period_month' | 'period_year'>): string => `${MESES[r.period_month - 1] ?? '—'} ${r.period_year}`;
export const estaPagada = (r: Pick<Liquidacion, 'status'>): boolean => r.status === 'paid';

/** Lo que sale de caja: bruto + aportes del empleador (igual que la pantalla actual). */
export const costoCaja = (r: Pick<Liquidacion, 'total_gross' | 'total_employer'>): number => Number(r.total_gross) + Number(r.total_employer);

/** Más reciente primero (año y mes descendentes). No muta. */
export const ordenarLiquidaciones = (runs: readonly Liquidacion[]): Liquidacion[] =>
  [...runs].sort((a, b) => b.period_year - a.period_year || b.period_month - a.period_month);

/** «Borradores» agrupa todo lo que no está pagado, igual que el badge. */
export function filtrarLiquidaciones(runs: readonly Liquidacion[], f: FiltroLiquidaciones): Liquidacion[] {
  if (f === 'pagadas') return runs.filter(estaPagada);
  if (f === 'borradores') return runs.filter((r) => !estaPagada(r));
  return [...runs];
}

export const contarLiquidaciones = (runs: readonly Liquidacion[]) => ({
  todas: runs.length,
  pagadas: runs.filter(estaPagada).length,
  borradores: runs.filter((r) => !estaPagada(r)).length,
});

/** Totales de los items YA calculados por la base (no recalcula nada de nómina). */
export function totalesItems(items: readonly ItemNomina[]) {
  let neto = 0, deducciones = 0, aportes = 0, provisiones = 0;
  for (const i of items) {
    neto += Number(i.net_pay); deducciones += Number(i.total_deductions);
    aportes += Number(i.total_employer); provisiones += Number(i.total_provisions);
  }
  return { neto, deducciones, aportes, provisiones };
}

/** Desde el 1 de diciembre debe existir la config del año siguiente. */
export function avisoConfigAnioSiguiente(hoy: string, aniosConfigurados: readonly number[] | undefined): { falta: boolean; anio: number } {
  const anio = Number(hoy.slice(0, 4)) + 1;
  const falta = hoy.slice(5, 7) === '12' && aniosConfigurados !== undefined && !aniosConfigurados.includes(anio);
  return { falta, anio };
}

/** Fecha de pago de nómina: obligatoria y real. (La base no exige que no sea futura; no se impone aquí.) */
export function validarFechaPagoNomina(fecha: string): string | null {
  if (!fecha) return 'Indica la fecha de pago';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return 'La fecha no es válida';
  const [y, m, d] = fecha.split('-').map(Number);
  const f = new Date(Date.UTC(y, m - 1, d));
  if (f.getUTCFullYear() !== y || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return 'La fecha no es válida';
  return null;
}

/** Traduce el código de error de run_payroll a una frase para el dueño. */
export function mensajeErrorCalculo(codigo: string | undefined, anio: number): string {
  if (codigo === 'no_config_for_year') {
    return `Faltan los parámetros de nómina de ${anio} (salario mínimo, auxilio, UVT). Los carga el equipo de SportMaps: escríbele desde el Centro de Ayuda pidiendo los parámetros de ${anio} y vuelve a calcular cuando te confirmen.`;
  }
  if (codigo === 'run_locked') return 'Ese período ya está pagado y cerrado.';
  return codigo || 'Error al calcular';
}

export type Errores = Record<string, string>;

export interface DatosEmpleado {
  nombre: string; documento: string; contrato: TipoContrato; salario: string; auxilio: boolean; arl: string; eps: string; afp: string;
}

export function validarEmpleado(v: DatosEmpleado): Errores {
  const e: Errores = {};
  if (!v.nombre.trim()) e.nombre = 'El nombre es obligatorio';
  else if (v.nombre.trim().length > 200) e.nombre = 'Máximo 200 caracteres';
  const doc = v.documento.trim();
  if (doc.length < 4) e.documento = 'El documento es muy corto';
  else if (!/^\d[\d.-]*\d$/.test(doc)) e.documento = 'El documento debe ser numérico';
  const s = Number(v.salario);
  if (v.salario.trim() === '' || !Number.isFinite(s)) e.salario = 'El salario debe ser un número';
  else if (s < 0) e.salario = 'El salario no puede ser negativo';
  if (v.eps.trim().length > 80) e.eps = 'Máximo 80 caracteres';
  if (v.afp.trim().length > 80) e.afp = 'Máximo 80 caracteres';
  return e;
}

const filaHtml = (it: ItemNomina) => `
  <tr>
    <td>${escapeHtml(it.employee_name)}</td>
    <td class="r">${formatCurrency(Number(it.base_salary))}</td>
    <td class="r">${formatCurrency(Number(it.transport_aid))}</td>
    <td class="r">-${formatCurrency(Number(it.total_deductions))}</td>
    <td class="r">${formatCurrency(Number(it.total_employer))}</td>
    <td class="r">${formatCurrency(Number(it.total_provisions))}</td>
    <td class="r"><b>${formatCurrency(Number(it.net_pay))}</b></td>
  </tr>`;

const ESTILO = `body{font-family:system-ui,Arial,sans-serif;padding:24px;color:#111}
h1{font-size:18px;margin:0 0 4px} .sub{color:#666;font-size:12px;margin-bottom:16px}
table{width:100%;border-collapse:collapse;font-size:12px}
th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left}
th{background:#f5f5f5} .r{text-align:right}
tfoot td{font-weight:bold;border-top:2px solid #333}`;

const ENCABEZADO = '<th>Empleado</th><th class="r">Salario</th><th class="r">Auxilio</th><th class="r">Deducciones</th><th class="r">Aportes patr.</th><th class="r">Provisiones</th><th class="r">Neto</th>';

function documento(titulo: string, sub: string, filas: string): string {
  const t = escapeHtml(titulo);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title><style>${ESTILO}</style></head>
<body><h1>${t}</h1><div class="sub">${sub}</div>
<table><thead><tr>${ENCABEZADO}</tr></thead><tbody>${filas}</tbody></table></body></html>`;
}

/** HTML de impresión de toda la liquidación. Todo texto de usuario pasa por escapeHtml. */
export function htmlDesprendible(run: Liquidacion, items: readonly ItemNomina[]): string {
  const sub = `${run.employee_count} empleados · Neto ${formatCurrency(Number(run.total_net))} · Aportes ${formatCurrency(Number(run.total_employer))} · Costo caja ${formatCurrency(costoCaja(run))}`;
  return documento(`Desprendible ${nombrePeriodo(run)}`, sub, items.map(filaHtml).join(''));
}

/** HTML de impresión de un solo empleado. */
export function htmlDesprendibleEmpleado(run: Liquidacion, item: ItemNomina): string {
  const sub = `${escapeHtml(item.employee_name)} · Neto ${formatCurrency(Number(item.net_pay))}`;
  return documento(`Desprendible ${nombrePeriodo(run)} · ${item.employee_name}`, sub, filaHtml(item));
}
