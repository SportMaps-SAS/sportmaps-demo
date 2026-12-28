import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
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

const SEP: OpenCharge = {
    id: 'p-sep', concept: 'Mensualidad Septiembre 2026', payment_category: 'mensualidad', status: 'overdue',
    due_date: '2026-09-05', amount: 759_150, list_amount: null, discount_amount: 0, late_fee_amount: 36_150,
    amount_paid: 0, early_payment_discount_applied: null, en_revision: false, pago_en_curso: false,
};
const REVIEW: OpenCharge = {
    ...SEP, id: 'p-ins', concept: 'Inscripción', payment_category: 'inscripcion', status: 'awaiting_approval',
    due_date: '2026-10-10', amount: 120_000, late_fee_amount: 0, en_revision: true,
};

const api = vi.hoisted(() => ({
    preview: vi.fn(),
    create: vi.fn(),
    openCharges: vi.fn(),
    suggestions: vi.fn(),
    targets: vi.fn(),
    searchAthletes: vi.fn(),
    get: vi.fn(),
    annul: vi.fn(),
}));
vi.mock('@/lib/api/chargeBatches', async (orig) => {
    const real = await orig<typeof import('@/lib/api/chargeBatches')>();
    return { ...real, chargeBatchesApi: api };
});

import { CobrosYPagosModal } from './CobrosYPagosModal';

/** Pago en efectivo = sin comprobante: el botón espera a que se diga quién recibió la plata. */
async function llenarRecibio(por = 'Alejandra L.') {
    fireEvent.change(await screen.findByLabelText('¿Quién lo recibió?'), { target: { value: por } });
}

function renderModal(props: Partial<React.ComponentProps<typeof CobrosYPagosModal>> = {}) {
    return render(
        <CobrosYPagosModal open onOpenChange={vi.fn()} onSuccess={vi.fn()} initialAthleteId="ath-1" {...props} />,
    );
}

// ── Rediseño: una columna con franja de pago fija (interruptor `?cobros=v2` / localStorage) ──

beforeEach(() => {
    flag.on = true;
    ctx.role = 'owner';
    Object.values(api).forEach((f) => f.mockReset());
    api.openCharges.mockResolvedValue({ charges: [SEP] });
    api.suggestions.mockResolvedValue({ enrollments: [], suggested_monthly: { amount: 723_000, source: 'plan' }, next_period: { year: 2026, month: 11 } });
    api.preview.mockImplementation(async (body: { pending?: { pay_amount: number }[] }) => ({
        preview_hash: 'h1',
        rows_to_create: 0,
        total_amount: 0,
        to_create: { n: 0, total: 0 },
        to_pay: { n: (body.pending ?? []).filter((p) => p.pay_amount > 0).length, total: (body.pending ?? []).reduce((a, p) => a + p.pay_amount, 0) },
    }));
    api.create.mockResolvedValue({ batch_id: 'b1', duplicated: false, rows_created: 0, total_amount: 0, payments_registered: 1, paid_total: 759_150 });
    window.localStorage.setItem('sm_cobros_v2', '1');
});

afterEach(() => { window.localStorage.removeItem('sm_cobros_v2'); });

describe('CobrosYPagosModal — rediseño (una columna + franja de pago)', () => {
    it('el pago va en una franja fija y se enciende solo al marcarse el pendiente', async () => {
        renderModal();
        const franja = await screen.findByTestId('cyp-franja-pago');
        const interruptor = within(franja).getByRole('switch', { name: 'Ya lo pagaron' });
        await waitFor(() => expect(interruptor).toBeChecked());
        expect(within(franja).getByLabelText('¿Quién lo recibió?')).toBeInTheDocument();
        // Ya no hay panel lateral.
        expect(document.querySelector('aside')).toBeNull();
    });

    it('sin pendientes «Ya lo pagaron» arranca apagado y no pide quién recibió', async () => {
        api.openCharges.mockResolvedValue({ charges: [] });
        renderModal();
        const franja = await screen.findByTestId('cyp-franja-pago');
        const interruptor = within(franja).getByRole('switch', { name: 'Ya lo pagaron' });
        expect(interruptor).not.toBeChecked();
        expect(within(franja).queryByLabelText('¿Quién lo recibió?')).toBeNull();
    });

    it('registra el mismo pago que el modal de siempre', async () => {
        renderModal();
        await llenarRecibio();
        const btn = screen.getByTestId('cyp-primary');
        await waitFor(() => expect(btn).toBeEnabled(), { timeout: 3000 });
        fireEvent.click(btn);
        await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
        expect(api.create.mock.calls[0][0]).toMatchObject({
            mode: 'single',
            athletes: [{ type: 'child', id: 'ath-1' }],
            pending: [{ payment_id: 'p-sep', pay_amount: 759_150 }],
            payment: { method: 'cash', received_by: 'Alejandra L.' },
        });
    });

    it('apagado (sin el parámetro) no hay franja y el panel lateral sigue donde estaba', async () => {
        window.localStorage.removeItem('sm_cobros_v2');
        renderModal();
        await screen.findByTestId('cobros-y-pagos-modal');
        expect(screen.queryByTestId('cyp-franja-pago')).toBeNull();
        await waitFor(() => expect(document.querySelector('aside')).not.toBeNull());
    });
});
