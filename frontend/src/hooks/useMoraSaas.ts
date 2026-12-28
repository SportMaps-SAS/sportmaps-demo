// Estado de mora SaaS de la escuela activa, para el muro y el banner de gracia.
// La BD decide (school_billing_block_state: valida el rol del caller adentro y solo
// entrega la factura al admin). Apagado salvo VITE_BLOQUEO_MORA_SAAS=true.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { BLOQUEO_MORA_SAAS } from '@/lib/feature-flags';
import { normalizarEstadoMora, SIN_MORA, type EstadoMora } from '@/lib/moraSaas';

export function useMoraSaas(): { estado: EstadoMora; cargando: boolean } {
    const { schoolId } = useSchoolContext();

    const { data, isLoading } = useQuery({
        queryKey: ['mora-saas', schoolId],
        enabled: BLOQUEO_MORA_SAAS && !!schoolId,
        // 5 min: la mora cambia una vez al día o al pagar; no hace falta sondear.
        staleTime: 5 * 60_000,
        retry: false,
        refetchOnWindowFocus: true,
        queryFn: async (): Promise<EstadoMora> => {
            // La RPC aún no está en types.ts (se regenera una vez al final del lote).
            const { data, error } = await (supabase as any).rpc('school_billing_block_state', { p_school_id: schoolId });
            if (error) return SIN_MORA; // fail-open: un error no debe dejar a nadie fuera
            return normalizarEstadoMora(data);
        },
    });

    return { estado: data ?? SIN_MORA, cargando: BLOQUEO_MORA_SAAS && isLoading };
}
