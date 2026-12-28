/**
 * Pestaña «Resumen» de Dinero (spec finanzas-v2-front §2.2): 4 tarjetas que enlazan a su detalle,
 * la frase de atención y las filas «lo que necesita de ti». Solo lectura.
 * Reglas: todo monto de red pasa por MoneyState (error/carga/vacío nunca muestran un $0 falso);
 * sin «Caja y bancos» (llega con el libro mayor, F1) y sin sumar cobros con gastos como si fuera caja.
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useCanManageFinances } from '@/hooks/useCanManageFinances';
import { todayColombia } from '@/lib/dateUtils';
import { formatCurrency, cn } from '@/lib/utils';
import { mesActual, nombreMes } from '@/lib/finanzas/periodo';
import { MoneyCard } from '../MoneyCard';
import { EsqueletoDinero, ErrorDinero } from '../MoneyState';
import { SelectorPeriodo } from '../SelectorPeriodo';
import { generarAtencion, type EntradaAtencion } from './FrasesAtencion';
import { useResumenDinero } from './useResumenDinero';

export interface ResumenTabProps {
  /** «AAAA-MM». Por defecto el mes actual de Bogotá. */
  mes?: string;
  /** Si se pasa, aparece el selector de mes y el hub guarda el valor en la URL. */
  onMesChange?: (mes: string) => void;
}

export function ResumenTab({ mes: mesProp, onMesChange }: ResumenTabProps) {
  const { schoolId, activeBranchId } = useSchoolContext();
  const canManage = useCanManageFinances(schoolId);
  const hoy = todayColombia();
  const mes = mesProp ?? mesActual(hoy);
  const r = useResumenDinero({ schoolId, branchId: activeBranchId, mes, hoy });

  const entrada = useMemo<EntradaAtencion>(() => ({
    hoy,
    vencidasProveedor: r.facturas.data?.vencidas ?? null,
    porVencerProveedor: r.facturas.data?.semana ?? null,
    carteraVencida: r.porCobrar.data ?? null,
    nominas: r.nominas.data ?? null,
    aniosConfigNomina: r.configNomina.data ?? null,
    puedeGestionar: canManage,
  }), [hoy, r.facturas.data, r.porCobrar.data, r.nominas.data, r.configNomina.data, canManage]);
  const atencion = useMemo(() => generarAtencion(entrada), [entrada]);

  const fuentes = [
    { q: r.facturas, que: 'las facturas por pagar' },
    { q: r.porCobrar, que: 'lo que está por cobrar' },
    { q: r.nominas, que: 'la nómina' },
    ...(canManage ? [{ q: r.configNomina, que: 'los parámetros de nómina' }] : []),
  ];
  const cargando = fuentes.some((f) => f.q.status === 'pending');
  const fallidas = fuentes.filter((f) => f.q.status === 'error');

  const filtroMes = `&mes=${mes}`;

  return (
    <div className="space-y-4" data-testid="resumen-dinero">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Resumen de {nombreMes(mes)}</h2>
        {onMesChange && (
          <SelectorPeriodo valor={{ tipo: 'mes', mes }} onChange={(p) => p.tipo === 'mes' && onMesChange(p.mes)} />
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MoneyCard
          titulo="Ingresos del mes"
          query={r.totales}
          que="los ingresos del mes"
          valor={(d) => formatCurrency(d.ingresos)}
          detalle={(d) => (d.tienda !== null
            ? `Cobros de la escuela ${formatCurrency(d.cobros)} · Tienda ${formatCurrency(d.tienda)}`
            : 'Cobros de la escuela')}
          to={`?tab=movimientos&tipo=ingreso${filtroMes}`}
        />
        <MoneyCard
          titulo="Gastos del mes"
          query={r.totales}
          que="los gastos del mes"
          valor={(d) => formatCurrency(d.gastos)}
          to={`?tab=movimientos&tipo=gasto${filtroMes}`}
        />
        <MoneyCard
          titulo="Resultado del mes"
          query={r.totales}
          que="el resultado del mes"
          valor={(d) => formatCurrency(d.resultado)}
          detalle={() => 'Ingresos menos gastos del mes'}
          tono={(d) => (d.resultado >= 0 ? 'positivo' : 'negativo')}
          to={`?tab=reportes${filtroMes}`}
        />
        <MoneyCard
          titulo="Por pagar esta semana"
          query={r.facturas}
          que="las facturas por pagar"
          valor={(d) => formatCurrency(d.semana.monto)}
          detalle={(d) => (d.semana.n === 0
            ? 'Ninguna factura vence esta semana'
            : `${d.semana.n} ${d.semana.n === 1 ? 'factura vence' : 'facturas vencen'} en los próximos 7 días`)}
          to="?tab=por-pagar&filtro=semana"
        />
      </div>

      {r.totales.status === 'success' && r.totales.data && r.totales.data.sinFechaN > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="resumen-sin-fecha">
          Hay {r.totales.data.sinFechaN} {r.totales.data.sinFechaN === 1 ? 'movimiento sin fecha' : 'movimientos sin fecha'}: no cuentan en ningún mes hasta que se les asigne una.
        </p>
      )}

      <section aria-label="Lo que necesita de ti" className="space-y-2 rounded-xl border bg-card p-4">
        {cargando ? (
          <EsqueletoDinero className="h-16 w-full" />
        ) : (
          <>
            <p className="font-medium" data-testid="resumen-frase">{atencion.frase}</p>
            {atencion.filas.length > 0 && (
              <ul className="divide-y">
                {atencion.filas.map((f) => (
                  <li key={f.clave}>
                    <Link
                      to={f.to}
                      className="flex min-h-touch items-center justify-between gap-2 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <span className={cn(f.tono === 'urgente' && 'font-medium text-red-600 dark:text-red-400')}>{f.texto}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {fallidas.map((f) => (
          <ErrorDinero
            key={f.que}
            que={f.que}
            reintentando={f.q.isFetching}
            onReintentar={() => void f.q.refetch()}
          />
        ))}
      </section>
    </div>
  );
}

export default ResumenTab;
