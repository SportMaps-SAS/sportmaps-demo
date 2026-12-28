import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { invoicingApi, type InvoiceProviderRow, type OwnerType } from '@/lib/api/invoicing';
import { evaluarFacturador } from '@/lib/finanzas/asistenteFactura';

/**
 * Estado del facturador. Comparte la clave ['einv-providers', …] y el prefijo ['einv-invoices', …]
 * con InvoicingTab: invalidar desde allá refresca esto. Una sola consulta liviana de facturas
 * (5 filas + resumen del dueño), nunca una por fila.
 */
export function useFacturadorEstado(ownerType: OwnerType, ownerId: string | null | undefined) {
  const habilitada = !!ownerId;
  const providers = useQuery({
    queryKey: ['einv-providers', ownerType, ownerId],
    enabled: habilitada,
    queryFn: () => invoicingApi.listProviders(ownerType, ownerId as string),
  });
  const recientes = useQuery({
    queryKey: ['einv-invoices', ownerType, ownerId, 'resumen-v2'],
    enabled: habilitada && providers.status === 'success' && (providers.data?.providers?.length ?? 0) > 0,
    staleTime: 30_000,
    queryFn: () => invoicingApi.listInvoices(ownerType, ownerId as string, { page: 1, pageSize: 5 }),
  });

  const provider: InvoiceProviderRow | null = useMemo(() => {
    const lista = providers.data?.providers ?? [];
    return lista.find((p) => p.is_default) ?? lista[0] ?? null;
  }, [providers.data]);
  const evaluacion = useMemo(() => evaluarFacturador(provider), [provider]);

  return { providers, recientes, provider, evaluacion, supported: providers.data?.supported };
}
