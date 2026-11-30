import { History } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';
import { hayHistorial, textoMotivo, tocaOtraFamilia, type HistorialComprobante as Historial } from '@/lib/payments/historialComprobante';

/**
 * Historial de un comprobante (libro de comprobantes) en la hoja de aprobación:
 * cuánto vale, cuánto ya acreditó y dónde. Solo aparece si el comprobante ya
 * tiene movimientos (un reenvío, un abono anterior, un comprobante movido…).
 */
export function HistorialComprobante({ historial }: { historial: Historial | null }) {
  if (!historial || !hayHistorial(historial)) return null;
  const otraFamilia = tocaOtraFamilia(historial);
  const fecha = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short' });
  };
  return (
    <div
      className={`p-3 rounded-xl border text-xs space-y-1.5 ${otraFamilia ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-slate-50'}`}
      data-testid="historial-comprobante"
    >
      <p className="font-semibold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
        <History className="h-3.5 w-3.5" /> Este comprobante ya tiene historia
      </p>
      <p className="text-slate-700">
        {historial.valor != null && <>Vale <strong>{formatCurrency(historial.valor)}</strong> · </>}
        ya acreditó <strong>{formatCurrency(historial.acreditado)}</strong>
        {historial.disponible != null && <> · queda <strong>{formatCurrency(historial.disponible)}</strong></>}
      </p>
      {otraFamilia && (
        <p className="text-red-800 font-medium">Ya pagó cobros de OTRA familia: revisa antes de aprobar.</p>
      )}
      <ul className="space-y-0.5">
        {historial.movimientos.map((m, i) => (
          <li key={i} className="flex justify-between gap-2 text-slate-700">
            <span className="min-w-0 truncate">
              {fecha(m.fecha)} · {textoMotivo(m.motivo)}
              {' · '}{m.esteCobro ? 'este cobro' : (m.concepto || 'otro cobro')}
              {!m.mismaFamilia && ' (otra familia)'}
              {m.actor ? ` · ${m.actor}` : ''}
            </span>
            {m.monto !== 0 && (
              <span className={`shrink-0 font-semibold ${m.monto < 0 ? 'text-slate-500' : 'text-slate-800'}`}>
                {m.monto < 0 ? '−' : ''}{formatCurrency(Math.abs(m.monto))}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
