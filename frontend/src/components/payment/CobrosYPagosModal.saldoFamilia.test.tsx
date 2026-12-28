import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import type { OpenCharge } from '@/lib/api/chargeBatches';

// ── Mocks ────────────────────────────────────────────────────────────────────

const flag = { on: true };
vi.mock('@/lib/cobrosYPagosFlag', () => ({ isCobrosYPagosEnabled: () => flag.on }));

const ctx = { role: 'owner' as string };
vi.mock('@/hooks/useSchoolContext', () => ({
    useSchoolContext: () => ({
        schoolId: 'school-1',
        schoolName: 'Club Campestre Demo',
        currentUserRole: ctx.role,
        teams: [{ id: 'team-1', name: 'Sub-12' }],
    }),
}));
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ hasAddon: () => false }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('./RegisterCashPaymentModal', () => ({
    RegisterCashPaymentModal: ({ open }: { open: boolean }) => (open ? <div data-testid="legacy-modal">Registrar pago manual</div> : null),
}));
vi.mock('@/components/common/FileUpload', () => ({ FileUpload: () => <div /> }));
vi.mock('@/components/billing/BillingDetailsForm', () => ({ BillingDetailsForm: () => <div /> }));

const ATHLETES = [{
    id: 'ath-1', athlete_type: 'child', full_name: 'Sofía Ramírez', parent_id: 'par-1', parent_name: 'María R.',
    parent_email: null, parent_phone: '3105550101', team_id: 'team-1', team_name: 'Sub-12', plan_name: 'PGP8x3',
    offering_plan_id: 'plan-1', enrollment_status: 'active', is_active: true,
}];

vi.mock('@/integrations/supabase/client', () => {
    const chain = (data: unknown) => {
        const q: Record<string, unknown> = {};
        for (const m of ['select', 'eq', 'order', 'in', 'maybeSingle']) q[m] = () => q;
        q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve);
        return q;
    };
    return { supabase: { from: (t: string) => chain(t === 'school_athletes' ? ATHLETES : []) } };
});


const saldos = vi.hoisted(() => ({ familia: vi.fn(), disponible: vi.fn() }));
vi.mock('@/lib/payments/saldoFamiliaApi', () => ({ leerSaldoFamilia: saldos.familia }));
vi.mock('@/lib/payments/aplicarSaldoAFavorApi', async (orig) => {
    const real = await orig<typeof import('@/lib/payments/aplicarSaldoAFavorApi')>();
    return { ...real, leerSaldoDisponible: saldos.disponible };
});
// El diálogo real no es lo que se prueba: solo que al terminar avisa y el modal relee el saldo de la familia.
vi.mock('./cobros-y-pagos/AplicarSaldoAFavorDialog', () => ({
    AplicarSaldoAFavorDialog: ({ open, onApplied }: { open: boolean; onApplied: () => void }) =>
        open ? <button type="button" onClick={onApplied}>confirmar-aplicado</button> : null,
}));

const CAMISETA: OpenCharge = {
    id: 'p-cam', concept: 'Camiseta', payment_category: 'articulos', status: 'pending',
    due_date: '2026-12-20', amount: 80_000, list_amount: 80_000, discount_amount: 0, late_fee_amount: 0,
    amount_paid: 0, early_payment_discount_applied: null, en_revision: false, pago_en_curso: false,
};
const familiaConSaldo = {
    total: 45_000, deOtras: 45_000,
    hermanas: [
        { childId: 'ath-1', nombre: 'Bea', disponible: 0, esActual: true },
        { childId: 'ath-2', nombre: 'Ana', disponible: 45_000, esActual: false },
    ],
};
const familiaSinSaldo = {
    total: 0, deOtras: 0,
    hermanas: [
        { childId: 'ath-1', nombre: 'Bea', disponible: 0, esActual: true },
        { childId: 'ath-2', nombre: 'Ana', disponible: 0, esActual: false },
    ],
};

import { CobrosYPagosModal } from './CobrosYPagosModal';

const api = vi.hoisted(() => ({ preview: vi.fn(), create: vi.fn(), openCharges: vi.fn(), suggestions: vi.fn(), targets: vi.fn(), searchAthletes: vi.fn(), get: vi.fn(), annul: vi.fn() }));
vi.mock('@/lib/api/chargeBatches', async (orig) => {
    const real = await orig<typeof import('@/lib/api/chargeBatches')>();
    return { ...real, chargeBatchesApi: api };
});

beforeEach(() => {
    ctx.role = 'owner';
    Object.values(api).forEach((f) => f.mockReset());
    saldos.familia.mockReset();
    saldos.disponible.mockReset();
    api.openCharges.mockResolvedValue({ charges: [CAMISETA] });
    api.suggestions.mockResolvedValue({ enrollments: [], suggested_monthly: null, next_period: { year: 2026, month: 12 } });
    api.preview.mockResolvedValue({ preview_hash: 'h', rows_to_create: 0, total_amount: 0, to_create: { n: 0, total: 0 }, to_pay: { n: 0, total: 0 } });
    saldos.disponible.mockResolvedValue({ habilitado: true, saldoDisponible: 0 });
    saldos.familia.mockResolvedValueOnce(familiaConSaldo).mockResolvedValue(familiaSinSaldo);
});

describe('CobrosYPagosModal — «Saldo de la familia» tras aplicar el saldo de una hermana', () => {
    it('se vuelve a leer al terminar y el bloque con el saldo viejo desaparece sin reabrir el modal', async () => {
        render(<CobrosYPagosModal open onOpenChange={vi.fn()} onSuccess={vi.fn()} initialAthleteId="ath-1" />);
        expect(await screen.findByText(/Saldo de la familia: \$45\.000/)).toBeInTheDocument();
        expect(saldos.familia).toHaveBeenCalledTimes(1);

        fireEvent.click(await screen.findByRole('button', { name: /Aplicar saldo a favor/ }));
        fireEvent.click(await screen.findByRole('button', { name: 'confirmar-aplicado' }));

        await waitFor(() => expect(saldos.familia).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.queryByText(/Saldo de la familia/)).not.toBeInTheDocument());
    });
});
