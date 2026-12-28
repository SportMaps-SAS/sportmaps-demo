import { describe, expect, it, vi } from 'vitest';

const rpcMock = vi.hoisted(() => vi.fn());
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: rpcMock } }));

const {
  notaDiceQueNoCorresponde, textoAprobarEsteCobro, resumenSeleccion,
  textoDelReclamo, normalizarCandidatos, mensajeDeErrorMover,
  esRpcFaltante, cargarCandidatosConEstado,
} = await import('./moverComprobante');

describe('notaDiceQueNoCorresponde', () => {
  it('la nota real del incidente Monster dice que no corresponde', () => {
    expect(notaDiceQueNoCorresponde('Se acepta el pago pero no corresponde a torneo, sino a mensualidad de nov y uniformes de entreno')).toBe(true);
  });
  it.each([
    'Es de la mensualidad de Sara',
    'no es del torneo',
    'No es para este cobro',
    'era para otra hija',
  ])('«%s» → true', (n) => expect(notaDiceQueNoCorresponde(n)).toBe(true));
  it.each([
    '', 'Pago correcto, verificado en el banco', 'Monto confirmado con el extracto',
    // Falsos positivos del «es de» suelto (revisión 2026-11-27).
    'el pago es de $150.000', 'La transferencia es de Bancolombia', 'es de hoy',
  ])(
    '«%s» → false', (n) => expect(notaDiceQueNoCorresponde(n)).toBe(false));
});

describe('textoAprobarEsteCobro', () => {
  it('dice qué cobro y de quién', () => {
    expect(textoAprobarEsteCobro('Torneo Copa', 'María Paula')).toBe('Aprobar este cobro: Torneo Copa — María Paula');
    expect(textoAprobarEsteCobro(null, null)).toBe('Aprobar este cobro: este cobro');
  });
});

describe('resumenSeleccion', () => {
  const cobros = [{ id: 'm', saldo: 145000 }, { id: 'u', saldo: 60000 }, { id: 't', saldo: 85000 }];
  it('mensualidad + uniformes = 205.000 cuadra con el comprobante', () => {
    expect(resumenSeleccion(cobros, ['m', 'u'], 205000)).toEqual({ suma: 205000, disponible: 205000, excede: false, falta: 0, sobra: 0 });
  });
  it('tres cobros suman más que el comprobante: excede', () => {
    expect(resumenSeleccion(cobros, ['m', 'u', 't'], 205000).excede).toBe(true);
  });
  it('un solo cobro mayor no se bloquea (queda como abono al aprobar)', () => {
    expect(resumenSeleccion(cobros, ['m'], 100000)).toMatchObject({ excede: false, falta: 45000 });
  });
  it('B1: con parte del comprobante ya acreditada, un solo cobro tampoco pide más de lo que queda', () => {
    // Comprobante de 300.000; 150.000 ya pagaron otro cobro; la mensualidad pide 145.000 → cabe.
    expect(resumenSeleccion(cobros, ['m'], 300000, 150000)).toMatchObject({ disponible: 150000, excede: false });
    // Pide 205.000 con solo 150.000 libres → excede.
    expect(resumenSeleccion(cobros, ['m', 'u'], 300000, 150000)).toMatchObject({ disponible: 150000, excede: true });
    expect(resumenSeleccion([{ id: 'd', saldo: 300000 }], ['d'], 300000, 150000).excede).toBe(true);
  });
});

describe('textoDelReclamo / normalizarCandidatos', () => {
  it('quita el código y el estado del aviso', () => {
    expect(textoDelReclamo('reclamo_del_cliente: la familia corrige el mes o el concepto: «Sara Valentina mensualidad y camisetas» | aviso_en_curso'))
      .toBe('la familia corrige el mes o el concepto: «Sara Valentina mensualidad y camisetas»');
  });
  it('normaliza la respuesta de la RPC', () => {
    const d = normalizarCandidatos({
      telefono: '3001112233', cuentas: 2, varias_identidades: true,
      cobros: [{ id: 'x', concept: 'Mensualidad', amount: '145000', saldo: '145000', status: 'pending', de_la_familia: true, persona: 'Sara' }],
      reclamos: [{ texto: 'reclamo_del_cliente: «es de Sara»', at: null }, { texto: '', at: null }],
    });
    expect(d.cuentas).toBe(2);
    expect(d.monto_comprobante).toBeNull();
    expect(d.ya_acreditado).toBe(0);
    expect(normalizarCandidatos({ monto_comprobante: '300000', ya_acreditado: '150000' })).toMatchObject({ monto_comprobante: 300000, ya_acreditado: 150000 });
    expect(d.cobros[0]).toMatchObject({ id: 'x', saldo: 145000, de_la_familia: true });
    expect(d.reclamos).toEqual([{ texto: '«es de Sara»', at: null }]);
  });
});

describe('mensajeDeErrorMover', () => {
  it('traduce los códigos de la RPC', () => {
    expect(mensajeDeErrorMover({ message: 'supera_monto: los cobros elegidos suman 290000 y el comprobante trae 205000' }))
      .toMatch(/suman más de lo que queda/);
    expect(mensajeDeErrorMover({ message: 'comprobante_ya_aplicado: x' })).toMatch(/ya se acreditó/);
    expect(mensajeDeErrorMover({ code: '42501', message: 'destino_otra_escuela: x' })).toMatch(/no es de esta escuela/);
    expect(mensajeDeErrorMover({ message: 'destino_con_huella: x' })).toMatch(/abono aprobado/);
    expect(mensajeDeErrorMover({ code: 'PGRST202', message: 'Could not find the function' })).toMatch(/todavía no está activa/);
    expect(mensajeDeErrorMover({ code: '42501', message: 'sin_permiso: x' })).toMatch(/administración/);
  });
});

describe('despliegue: front antes que la migración 20261127130509', () => {
  it('reconoce la RPC faltante (PostgREST 404 / PGRST202 / 42883)', () => {
    expect(esRpcFaltante({ code: 'PGRST202', message: 'Could not find the function public.cobros_candidatos_para_comprobante' })).toBe(true);
    expect(esRpcFaltante({ code: '42883', message: 'function public.mover_comprobante_a_cobros does not exist' })).toBe(true);
    expect(esRpcFaltante({ code: '42501', message: 'sin_permiso' })).toBe(false);
    expect(esRpcFaltante(null)).toBe(false);
  });
  it('cargarCandidatosConEstado dice «no_disponible» sin la RPC y «error» con otro fallo', async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    expect(await cargarCandidatosConEstado('p1')).toEqual({ estado: 'no_disponible' });
    rpcMock.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'sin_permiso' } });
    expect(await cargarCandidatosConEstado('p1')).toEqual({ estado: 'error' });
    rpcMock.mockResolvedValueOnce({ data: { cobros: [], reclamos: [], monto_comprobante: 60000 }, error: null });
    const r = await cargarCandidatosConEstado('p1');
    expect(r.estado).toBe('ok');
  });
  it('mover sin la RPC: mensaje claro, sin códigos', () => {
    expect(mensajeDeErrorMover({ code: 'PGRST202', message: 'Could not find the function' })).toMatch(/todavía no está activa/);
    expect(mensajeDeErrorMover({ message: 'comprobante_ya_acreditado: …' })).toMatch(/ya se acreditó completo/);
    expect(mensajeDeErrorMover({ message: 'comprobante_otra_familia: …' })).toMatch(/otra familia/);
  });
});
