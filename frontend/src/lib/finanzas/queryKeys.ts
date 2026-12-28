/**
 * Claves de React Query compartidas de Dinero. Son IDÉNTICAS a las que usan hoy
 * las páginas de Accounting y Payroll (['cash-ledger', schoolId, …], etc.), para que
 * invalidar desde una pantalla vieja refresque la nueva y al revés.
 * Invalidar por prefijo: `qc.invalidateQueries({ queryKey: dineroKeys.ledgerAll(schoolId) })`.
 */
type Id = string | null | undefined;

export const dineroKeys = {
  ledgerAll: (schoolId: Id) => ['cash-ledger', schoolId] as const,
  ledger: (schoolId: Id, branchId: Id, mes: string, direccion: string, incluirSinFecha: boolean) =>
    ['cash-ledger', schoolId, branchId, mes, direccion, incluirSinFecha] as const,
  totales: (schoolId: Id, branchId: Id, mes: string) => ['cash-ledger', schoolId, branchId, mes, 'totals'] as const,
  tienda: (schoolId: Id, branchId: Id, mes: string) => ['cash-ledger', schoolId, branchId, mes, 'store'] as const,
  categorias: (schoolId: Id) => ['expense-categories', schoolId] as const,
  comprobantes: (schoolId: Id, expenseIds?: readonly string[]) =>
    (expenseIds ? ['expense-attachments-exist', schoolId, expenseIds] : ['expense-attachments-exist', schoolId]) as readonly unknown[],
  proveedores: (schoolId: Id) => ['suppliers', schoolId] as const,
  facturasProveedor: (schoolId: Id) => ['supplier-bills', schoolId] as const,
  empleados: (schoolId: Id) => ['payroll-employees', schoolId] as const,
  nominas: (schoolId: Id) => ['payroll-runs', schoolId] as const,
  nominaItems: (runId: string | null | undefined) => ['payroll-items', runId] as const,
  configNomina: () => ['payroll-config-years'] as const,
  presupuestos: (schoolId: Id, anio: number) => ['budgets', schoolId, anio] as const,
  presupuestoEjecutado: (schoolId: Id, anio: number) => ['budget-executed', schoolId, anio] as const,
} as const;
