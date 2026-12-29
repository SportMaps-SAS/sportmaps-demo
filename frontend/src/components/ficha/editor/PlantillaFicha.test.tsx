/**
 * Panel «Plantilla» (U4): lee lo vigente, valida antes de guardar y guarda por la RPC.
 * La capa de datos es simulada; las reglas finas viven en lib/ficha/plantilla.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PlantillaLeida } from '@/lib/ficha/plantilla';

const h = vi.hoisted(() => ({
  plantilla: null as unknown,
  comunes: null as unknown,
  ajustar: vi.fn(),
}));

vi.mock('@/hooks/useSchoolContext', () => ({ useSchoolContext: () => ({ schoolId: 'esc-1' }) }));
vi.mock('@/lib/ficha/plantillaApi', () => ({
  listarDeportes: vi.fn(async () => [{ key: 'voleibol', nombre: 'Voleibol' }]),
  listarPosicionesDeporte: vi.fn(async () => [{ position_key: 'libero', sigla: 'LIB', nombre: 'Líbero', orden: 1 }]),
  leerPlantilla: vi.fn(async (_e: string, _s: string, pos: string) => (pos === 'comun' ? h.comunes : h.plantilla)),
  leerComunes: vi.fn(async () => h.comunes),
  ajustarPlantilla: (...a: unknown[]) => h.ajustar(...a),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { PlantillaFicha } from './PlantillaFicha';

const guia = { inicial: '', en_proceso: '', logrado: '', destacado: '' };
const at = (k: string, nombre: string, o = {}) => ({
  attr_key: k, nombre, descripcion: '', peso: 1, activo: true, tipo: 'tecnico' as const, fijo_en_todas: false, guia, ...o,
});

function pintar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><PlantillaFicha /></QueryClientProvider>);
}

beforeEach(() => {
  h.ajustar.mockReset().mockResolvedValue(2);
  h.plantilla = { delClub: false, atributos: [at('recibo', 'Recibo'), at('saque', 'Saque')] } satisfies PlantillaLeida;
  h.comunes = { delClub: false, atributos: [] } satisfies PlantillaLeida;
});

describe('PlantillaFicha', () => {
  it('muestra la plantilla vigente y avisa que es la de SportMaps', async () => {
    pintar();
    expect(await screen.findByDisplayValue('Recibo')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Saque')).toBeInTheDocument();
    expect(screen.getByText(/Estás usando la plantilla de SportMaps/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /guardar plantilla/i })).toBeDisabled();
    expect(screen.getByTestId('cupo')).toHaveTextContent('Activos: 2 de 8');
  });

  it('cambiar un peso y guardar manda la lista completa a la RPC', async () => {
    const user = userEvent.setup();
    pintar();
    const peso = (await screen.findAllByLabelText('Peso'))[0];
    await user.clear(peso);
    await user.type(peso, '3');
    const guardar = screen.getByRole('button', { name: /guardar plantilla/i });
    await waitFor(() => expect(guardar).toBeEnabled());
    await user.click(guardar);
    await waitFor(() => expect(h.ajustar).toHaveBeenCalledTimes(1));
    const [escuela, deporte, posicion, lista] = h.ajustar.mock.calls[0] as [string, string, string, Array<Record<string, unknown>>];
    expect([escuela, deporte, posicion]).toEqual(['esc-1', 'voleibol', 'libero']);
    expect(lista.map((x) => [x.attr_key, x.peso, x.orden])).toEqual([['recibo', 3, 0], ['saque', 1, 1]]);
  });

  it('agregar un atributo nuevo lo suma con clave propia', async () => {
    const user = userEvent.setup();
    pintar();
    await screen.findByDisplayValue('Recibo');
    await user.type(screen.getByLabelText('Nombre del atributo nuevo'), 'Bloqueo alto');
    await user.click(screen.getByRole('button', { name: /agregar/i }));
    expect(await screen.findByDisplayValue('Bloqueo alto')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /guardar plantilla/i }));
    await waitFor(() => expect(h.ajustar).toHaveBeenCalled());
    const lista = h.ajustar.mock.calls[0][3] as Array<Record<string, unknown>>;
    expect(lista.map((x) => x.attr_key)).toEqual(['recibo', 'saque', 'bloqueo_alto']);
  });

  it('no deja guardar con más de 8 activos y explica por qué', async () => {
    const user = userEvent.setup();
    h.plantilla = { delClub: true, atributos: Array.from({ length: 8 }, (_, i) => at(`a${i}`, `Atributo ${i}`)) };
    h.comunes = { delClub: true, atributos: [at('actitud', 'Actitud', { fijo_en_todas: true, tipo: 'actitudinal' })] };
    pintar();
    await screen.findByDisplayValue('Atributo 0');
    await waitFor(() => expect(screen.getByTestId('cupo')).toHaveTextContent('y 1 fijos del deporte'));
    // al quitarle uno a los fijos de la cuenta no hay nada: ya hay 8 + 1 = 9
    await user.type(screen.getByLabelText('Nombre del atributo nuevo'), 'Extra');
    await user.click(screen.getByRole('button', { name: /agregar/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/pasan de 8/i);
    expect(screen.getByRole('button', { name: /guardar plantilla/i })).toBeDisabled();
  });

  it('«Volver a la de SportMaps» pide confirmación y manda la lista vacía', async () => {
    const user = userEvent.setup();
    h.plantilla = { delClub: true, atributos: [at('propio', 'Propio')] };
    pintar();
    await screen.findByDisplayValue('Propio');
    await user.click(screen.getByRole('button', { name: /volver a la de sportmaps/i }));
    expect(h.ajustar).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: /sí, volver/i }));
    await waitFor(() => expect(h.ajustar).toHaveBeenCalledWith('esc-1', 'voleibol', 'libero', []));
  });

  it('sin atributos de SportMaps para la posición explica qué hacer', async () => {
    h.plantilla = { delClub: false, atributos: [] };
    pintar();
    expect(await screen.findByText(/aún no trae atributos/i)).toBeInTheDocument();
  });
});
