/**
 * Libro de comprobantes v5 (20261127130504): cuando una aprobación pasa por el
 * trigger del libro (UPDATE directo, carrera con otra pestaña), el mensaje ya
 * viene en palabras de la escuela («El comprobante trae…») y el código va en
 * details. La hoja lo muestra igual que el código de la RPC.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { mensajeErrorAprobar } from '@/lib/approvePayment';

describe('mensajeErrorAprobar con el libro v5', () => {
  it('el mensaje legible del trigger se trata como supera_comprobante', () => {
    const r = mensajeErrorAprobar('El comprobante trae $90.000 y se intentó registrar $150.000. No se registró: abre el pago en la hoja de aprobación…');
    expect(r.reason).toBe('error');
    expect(r.message).toMatch(/confirma el pago completo/);
  });

  it('el código de la RPC sigue igual', () => {
    expect(mensajeErrorAprobar('supera_comprobante: …').message).toMatch(/Apruébalo como abono/);
    expect(mensajeErrorAprobar('comprobante_otra_familia: …').message).toMatch(/otra familia/);
  });
});
