import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { PaymentBlock } from './PaymentBlock';
import { emptyPaymentDraft, paymentPayload, type PaymentDraft } from './drafts';
import { errorDeMontoRecibido, evaluarRecibido, requestSignature } from '@/lib/cobrosYPagos';

vi.mock('@/integrations/supabase/client', () => ({
    supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null }) }) }) }) },
}));
vi.mock('@/components/common/FileUpload', () => ({ FileUpload: () => null }));
vi.mock('@/components/billing/BillingDetailsForm', () => ({ BillingDetailsForm: () => null }));

const HOY = '2026-12-12';
const SUMA = 139_000;

describe('evaluarRecibido (lógica pura)', () => {
    it('vacío = igual a lo que se paga', () => {
        expect(evaluarRecibido('', SUMA)).toEqual({ estado: 'igual', monto: SUMA, excedente: 0 });
        expect(evaluarRecibido('   ', SUMA).estado).toBe('igual');
    });
    it('el mismo valor = igual, con o sin separadores de miles', () => {
        expect(evaluarRecibido('139000', SUMA).estado).toBe('igual');
        expect(evaluarRecibido('$139.000', SUMA).estado).toBe('igual');
        expect(evaluarRecibido('139,000', SUMA).estado).toBe('igual');
    });
    it('mayor: el artículo de 139.000 con 150.000 recibidos deja 11.000 de saldo', () => {
        expect(evaluarRecibido('150.000', SUMA)).toEqual({ estado: 'sobra', monto: 150_000, excedente: 11_000 });
    });
    it('menor: falta y dice cuánto', () => {
        expect(evaluarRecibido('100000', SUMA)).toEqual({ estado: 'falta', monto: 100_000, faltante: 39_000 });
    });
    it('basura, cero o demasiado largo: inválido', () => {
        for (const t of ['abc', '12a', '0', '0.000', '1234567890', '-5']) expect(evaluarRecibido(t, SUMA).estado).toBe('invalido');
    });
    it('errorDeMontoRecibido solo bloquea falta e inválido', () => {
        expect(errorDeMontoRecibido('', SUMA)).toBeNull();
        expect(errorDeMontoRecibido('150000', SUMA)).toBeNull();
        expect(errorDeMontoRecibido('100000', SUMA)).toMatch(/menor/);
        expect(errorDeMontoRecibido('xx', SUMA)).toMatch(/números/);
    });
});

describe('paymentPayload y la firma de la vista previa', () => {
    const base = (amountReceived: string): PaymentDraft => ({ ...emptyPaymentDraft(HOY, true), receivedBy: 'Ale', amountReceived });
    it('solo manda monto_recibido cuando sobra', () => {
        expect(paymentPayload(base('150000'), SUMA).monto_recibido).toBe(150_000);
        expect('monto_recibido' in paymentPayload(base(''), SUMA)).toBe(false);
        expect('monto_recibido' in paymentPayload(base('139000'), SUMA)).toBe(false);
        expect('monto_recibido' in paymentPayload(base('100000'), SUMA)).toBe(false);
        expect('monto_recibido' in paymentPayload(base('150000'))).toBe(false);
    });
    it('cambiar el monto recibido NO invalida la vista previa', () => {
        const a = requestSignature({ payment: paymentPayload(base('150000'), SUMA) } as any);
        const b = requestSignature({ payment: paymentPayload(base('160000'), SUMA) } as any);
        const c = requestSignature({ payment: paymentPayload(base(''), SUMA) } as any);
        expect(a).toBe(b);
        expect(a).toBe(c);
    });
});

function Harness() {
    const [p, setP] = useState<PaymentDraft>(emptyPaymentDraft(HOY, true));
    return (
        <PaymentBlock
            value={p} onChange={setP} today={HOY} schoolId="s1" totalToPay={SUMA} expectedAmount={SUMA}
            paymentCategory={null} payerProfileId={null} payerName={null} payerKind="guardian" invoicingEnabled={false}
        />
    );
}

describe('<PaymentBlock /> monto recibido', () => {
    const escribir = (v: string) => fireEvent.change(screen.getByLabelText(/Monto recibido/), { target: { value: v } });

    it('sin escribir nada no avisa nada', () => {
        render(<Harness />);
        expect(screen.queryByTestId('cyp-aviso-sobrante')).toBeNull();
        expect(screen.queryByTestId('cyp-error-recibido-menor')).toBeNull();
    });
    it('mayor: avisa cuánto queda como saldo a favor', () => {
        render(<Harness />);
        escribir('150000');
        expect(screen.getByTestId('cyp-aviso-sobrante').textContent).toMatch(/Sobran \$11\.000.*saldo a favor/);
    });
    it('menor: muestra el error de bloqueo', () => {
        render(<Harness />);
        escribir('100000');
        expect(screen.getByTestId('cyp-error-recibido-menor')).toBeTruthy();
        expect(screen.queryByTestId('cyp-aviso-sobrante')).toBeNull();
    });
    it('igual: sin avisos', () => {
        render(<Harness />);
        escribir('139000');
        expect(screen.queryByTestId('cyp-aviso-sobrante')).toBeNull();
        expect(screen.queryByTestId('cyp-error-recibido-menor')).toBeNull();
    });
});
