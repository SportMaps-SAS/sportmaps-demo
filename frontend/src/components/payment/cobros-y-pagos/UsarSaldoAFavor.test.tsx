import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { UsarSaldoAFavor, type UsarSaldoDraft } from './UsarSaldoAFavor';
import { calcularUsoSaldo, usarSaldoEnCobros } from '@/lib/payments/usarSaldoAFavorApi';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));

function Host({ disponible, total }: { disponible: number; total: number }) {
    const [v, setV] = useState<UsarSaldoDraft>({ on: false, monto: '' });
    return <UsarSaldoAFavor disponible={disponible} total={total} value={v} onChange={setV} />;
}

describe('UsarSaldoAFavor', () => {
    beforeEach(() => rpc.mockReset());

    it('muestra la opción con el disponible y no se muestra sin saldo', () => {
        const { unmount } = render(<Host disponible={20_000} total={50_000} />);
        expect(screen.getByText(/Usar saldo a favor \(\$20\.000 disponible\)/)).toBeInTheDocument();
        unmount();
        render(<Host disponible={0} total={50_000} />);
        expect(screen.queryByTestId('cyp-usar-saldo')).not.toBeInTheDocument();
    });

    it('por defecto usa el tope y dice cuánto queda pendiente; no deja pasar del tope', () => {
        render(<Host disponible={20_000} total={50_000} />);
        fireEvent.click(screen.getByTestId('cyp-usar-saldo-check'));
        expect(screen.getByTestId('cyp-usar-saldo-efecto')).toHaveTextContent('Se descuentan $20.000 del saldo');
        expect(screen.getByTestId('cyp-usar-saldo-efecto')).toHaveTextContent('el resto $30.000');
        fireEvent.change(screen.getByTestId('cyp-usar-saldo-monto'), { target: { value: '25000' } });
        expect(screen.getByTestId('cyp-usar-saldo-error')).toHaveTextContent('No puede pasar de $20.000');
    });

    it('si el saldo cubre todo el cobro lo dice y no pide método de pago', () => {
        render(<Host disponible={30_000} total={20_000} />);
        fireEvent.click(screen.getByTestId('cyp-usar-saldo-check'));
        expect(screen.getByTestId('cyp-usar-saldo-efecto')).toHaveTextContent('cubre todo el cobro: no hace falta método de pago');
        expect(calcularUsoSaldo(30_000, 20_000, '')).toMatchObject({ ok: true, usado: 20_000, resto: 0, cubreTodo: true });
    });
});

describe('usarSaldoEnCobros', () => {
    beforeEach(() => rpc.mockReset());

    it('llama a la RPC con el contrato y suma lo usado', async () => {
        rpc.mockResolvedValue({ data: { ok: true, usado: 20_000, disponible_restante: 0 }, error: null });
        const r = await usarSaldoEnCobros({ schoolId: 's1', paymentIds: ['p1'], monto: 20_000 });
        expect(rpc).toHaveBeenCalledWith('usar_saldo_a_favor', { p_school_id: 's1', p_payment_id: 'p1', p_monto: 20_000 });
        expect(r).toEqual({ usado: 20_000, error: null });
    });

    it('traduce el código de error de la RPC', async () => {
        rpc.mockResolvedValue({ data: { ok: false, codigo: 'sin_saldo' }, error: null });
        const r = await usarSaldoEnCobros({ schoolId: 's1', paymentIds: ['p1'], monto: 20_000 });
        expect(r.error).toMatch(/Ya no hay saldo a favor/);
        rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
        expect((await usarSaldoEnCobros({ schoolId: 's1', paymentIds: ['p1'], monto: 1 })).error).toMatch(/No se pudo descontar/);
    });
});
