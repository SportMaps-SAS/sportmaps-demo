import { describe, expect, it } from 'vitest';
import {
  camposConfirmacionComprobante,
  excesoSobreComprobante,
  lecturaEnPesos,
  mensajeErrorRegistroPago,
  mostrarConfirmacionOtroMedio,
  notaValida,
} from './excesoComprobante';

describe('«Registrar pago» con más plata que el comprobante (libro v5)', () => {
  it('calcula el exceso con la misma tolerancia que la base', () => {
    expect(excesoSobreComprobante(180000, 150000)).toBe(30000);
    expect(excesoSobreComprobante(150000, 150000)).toBe(0);
    expect(excesoSobreComprobante(150700, 150000)).toBe(0); // dentro del 0,5 %
    expect(excesoSobreComprobante(100000, null)).toBe(0);   // sin lectura: la base usa lo registrado
    expect(excesoSobreComprobante(0, 150000)).toBe(0);
  });

  it('solo cuenta lecturas en pesos', () => {
    expect(lecturaEnPesos(150000, 'COP')).toBe(150000);
    expect(lecturaEnPesos(150000, null)).toBe(150000);
    expect(lecturaEnPesos(40, 'USD')).toBeNull();
    expect(lecturaEnPesos(null, 'COP')).toBeNull();
  });

  it('exige una nota de al menos 5 caracteres', () => {
    expect(notaValida('  dos ')).toBe(false);
    expect(notaValida('dos transferencias')).toBe(true);
    expect(notaValida(null)).toBe(false);
  });

  it('confirma el valor del comprobante y la nota en la misma sentencia', () => {
    expect(camposConfirmacionComprobante(150000, ' el resto en efectivo ', 'u1', '2026-11-27T12:00:00Z')).toEqual({
      receipt_amount_confirmed: 150000,
      receipt_amount_change_reason: 'el resto en efectivo',
      receipt_amount_confirmed_by: 'u1',
      receipt_amount_confirmed_at: '2026-11-27T12:00:00Z',
    });
  });

  it('pone los errores del libro en palabras de la escuela', () => {
    // Trigger del libro (front viejo / UPDATE directo): mensaje legible + código en details.
    expect(mensajeErrorRegistroPago({ message: 'El comprobante trae $150.000 y se intentó registrar $180.000. …', details: 'supera_comprobante' }))
      .toMatchObject({ pideConfirmar: true, titulo: 'El comprobante dice menos de lo que vas a registrar' });
    // RPC register_manual_payments: código como prefijo.
    expect(mensajeErrorRegistroPago({ message: 'supera_comprobante: el comprobante trae $100.000 …' })?.pideConfirmar).toBe(true);
    expect(mensajeErrorRegistroPago({ message: 'comprobante_ya_acreditado: …' })?.titulo).toBe('Ese comprobante ya se usó');
    expect(mensajeErrorRegistroPago({ message: 'comprobante_otra_familia: …' })?.titulo).toBe('Ese comprobante es de otra familia');
    expect(mensajeErrorRegistroPago({ message: 'nota_obligatoria: …' })?.pideConfirmar).toBe(true);
    expect(mensajeErrorRegistroPago({ message: 'otra cosa' })).toBeNull();
    expect(mensajeErrorRegistroPago(null)).toBeNull();
  });
});

describe('supera_comprobante sin la casilla en pantalla (sexta auditoría, UX)', () => {
  const err = { message: 'El comprobante trae $150.000 y se intentó registrar $150.000. …', details: 'supera_comprobante' };
  it('si la casilla no está y se puede mostrar: lo dice y pide confirmar (la casilla aparece)', () => {
    const r = mensajeErrorRegistroPago(err, { casillaVisible: false, puedeConfirmar: true });
    expect(r?.pideConfirmar).toBe(true);
    expect(r?.descripcion).toContain('apareció abajo');
  });
  it('si no se puede confirmar aquí (un cobro sin lectura): NO pide marcar ninguna casilla', () => {
    const r = mensajeErrorRegistroPago(err, { casillaVisible: false, puedeConfirmar: false });
    expect(r?.pideConfirmar).toBe(false);
    expect(r?.descripcion).not.toContain('marca');
    expect(r?.descripcion).toContain('hoja de aprobación');
  });
  it('con la casilla visible, el mensaje de siempre', () => {
    expect(mensajeErrorRegistroPago(err, { casillaVisible: true })?.descripcion).toContain('marca «Confirmo');
  });
  it('la casilla se muestra con exceso visible o forzada tras el error', () => {
    expect(mostrarConfirmacionOtroMedio(30000, 150000, false)).toBe(true);
    expect(mostrarConfirmacionOtroMedio(0, 150000, false)).toBe(false);
    expect(mostrarConfirmacionOtroMedio(30000, null, false)).toBe(false);
    expect(mostrarConfirmacionOtroMedio(0, null, true)).toBe(true);
  });
});
