import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: vi.fn() } }));

import { HistorialComprobante } from './HistorialComprobante';
import { normalizarHistorial } from '@/lib/payments/historialComprobante';

describe('<HistorialComprobante /> en la hoja de aprobación', () => {
  it('no pinta nada si el comprobante no tiene movimientos', () => {
    const { container } = render(<HistorialComprobante historial={normalizarHistorial({ movimientos: [] })} />);
    expect(container.innerHTML).toBe('');
  });

  it('muestra valor, lo acreditado, lo que queda y cada movimiento', () => {
    render(<HistorialComprobante historial={normalizarHistorial({
      valor: 90000, acreditado: 90000, disponible: 0,
      movimientos: [{ fecha: '2026-11-20T10:00:00Z', motivo: 'aprobacion', monto: 90000, cobro_id: 'p1',
                      este_cobro: true, concepto: 'Uniforme', misma_familia: true, actor: 'Admin A' }],
    })} />);
    const caja = screen.getByTestId('historial-comprobante');
    expect(caja.textContent).toMatch(/ya acreditó/);
    expect(caja.textContent).toMatch(/Aprobado · este cobro/);
    expect(caja.textContent).not.toMatch(/OTRA familia/);
  });

  it('alerta si el comprobante ya pagó a otra familia', () => {
    render(<HistorialComprobante historial={normalizarHistorial({
      valor: 100000, acreditado: 100000, disponible: 0,
      movimientos: [{ fecha: '2026-11-20T10:00:00Z', motivo: 'aprobacion', monto: 100000, cobro_id: 'p9',
                      este_cobro: false, concepto: 'Torneo', misma_familia: false }],
    })} />);
    expect(screen.getByTestId('historial-comprobante').textContent).toMatch(/OTRA familia/);
  });
});
