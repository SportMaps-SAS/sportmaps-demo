import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { getSalesInsights, listMyProducts } from '@/lib/store/vendorProductsApi';

/**
 * Productos de las tiendas que el usuario gestiona, desde el BFF, con el stock
 * real (suma de variantes activas) y el nivel según min_stock_alert.
 */
export function useMyStoreProducts() {
    const { session } = useAuth();
    const queryClient = useQueryClient();
    const q = useQuery({
        queryKey: ['vendor-products', session?.user?.id],
        queryFn: () => listMyProducts(session?.access_token),
        enabled: !!session?.access_token,
        retry: false,
    });
    return {
        products: q.data ?? [],
        isLoading: q.isLoading,
        error: q.error as Error | null,
        refetch: q.refetch,
        invalidate: () => {
            void queryClient.invalidateQueries({ queryKey: ['vendor-products'] });
            void queryClient.invalidateQueries({ queryKey: ['vendor-kardex'] });
        },
    };
}

/** Ingresos, pedidos, ticket promedio y más vendidos (pedidos pagados en adelante). */
export function useStoreSalesInsights(days = 30) {
    const { session } = useAuth();
    return useQuery({
        queryKey: ['vendor-sales-insights', session?.user?.id, days],
        queryFn: () => getSalesInsights(session?.access_token, days),
        enabled: !!session?.access_token,
        retry: false,
    });
}

/** IVA por artículo: fracción 0..1, el precio ya lo incluye. */
export const IVA_PRESETS = [
    { value: 'excluded', label: 'Excluido / 0 %', rate: 0 },
    { value: '5', label: '5 %', rate: 0.05 },
    { value: '19', label: '19 %', rate: 0.19 },
] as const;

/** Redondea a 4 decimales (evita 0.07 * 100 = 7.000000000000001). */
export function roundRate(x: number): number {
    return Math.round(x * 10000) / 10000;
}

/** Porcentaje (0..100) a fracción 0..1, redondeada. */
export function percentToRate(pct: number): number {
    return roundRate((Number.isFinite(pct) ? pct : 0) / 100);
}

/** Fracción a porcentaje para mostrar, sin ruido de coma flotante. */
export function rateToPercent(rate: number): number {
    return Math.round((Number(rate) || 0) * 10000) / 100;
}

/** Opción del selector que corresponde a una tasa; 'other' si no es preset. */
export function ivaOptionFor(rate: number): string {
    const r = roundRate(Number(rate) || 0);
    return IVA_PRESETS.find((p) => p.rate === r)?.value ?? 'other';
}

/** Etiqueta del listado: «IVA 19 %» / «Sin IVA». */
export function ivaLabel(rate: number | null | undefined): string {
    const pct = rateToPercent(Number(rate) || 0);
    return pct > 0 ? `IVA ${pct} %` : 'Sin IVA';
}
