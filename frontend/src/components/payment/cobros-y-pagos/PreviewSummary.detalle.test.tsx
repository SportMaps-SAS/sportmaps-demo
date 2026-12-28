import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ChargeBatchPreview } from '@/lib/api/chargeBatches';
import { PreviewSummary, type LocalTotals } from './PreviewSummary';

vi.mock('./PagarExistentesPanel', () => ({ PagarExistentesPanel: () => null }));

const local: LocalTotals = { toCreate: { n: 0, total: 0 }, toPay: { n: 0, total: 0 }, discountsTotal: 0, lateFeeWaived: 0, exonerated: 0, listTotal: 0 };

const preview = {
    preview_hash: 'h', rows_to_create: 3, total_amount: 427_500,
    to_create: { n: 3, total: 427_500 }, list_total: 450_000, discounts: { total: 22_500, by_reason: { hermanos: 22_500 } },
    athletes: [
        { type: 'child', id: 'ana', name: 'Ana', suggested_monthly: 150_000 },
        { type: 'child', id: 'bea', name: 'Bea', suggested_monthly: 150_000 },
        { type: 'child', id: 'cami', name: 'Cami', suggested_monthly: 150_000 },
    ],
    lines: [
        { ref: 'new:0:ana', amount_before: 150_000, amount_after: 150_000 },
        { ref: 'new:0:bea', amount_before: 150_000, amount_after: 142_500 },
        { ref: 'new:0:cami', amount_before: 150_000, amount_after: 135_000 },
    ],
} as unknown as ChargeBatchPreview;

describe('PreviewSummary — detalle por atleta', () => {
    it('cada atleta con descuento muestra «lista · −% · neto»; sin descuento conserva la mensualidad', () => {
        render(<PreviewSummary mode="multi" local={local} preview={preview} fresh loading={false} error={null} onRefresh={() => {}} overrides={[]} onToggleOverride={() => {}} />);
        fireEvent.click(screen.getByRole('button', { name: /Detalle por atleta/ }));
        expect(screen.getByTestId('cyp-detalle-bea')).toHaveTextContent('lista $150.000 · −5 % · $142.500');
        expect(screen.getByTestId('cyp-detalle-cami')).toHaveTextContent('lista $150.000 · −10 % · $135.000');
        expect(screen.queryByTestId('cyp-detalle-ana')).toBeNull();
        expect(screen.getByText(/Ana · mensualidad \$150\.000/)).toBeInTheDocument();
    });
});
