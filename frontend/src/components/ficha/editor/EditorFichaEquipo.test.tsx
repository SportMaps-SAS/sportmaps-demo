/**
 * Editor del entrenador (U4): lista, estados y el flujo de firmar (guarda lo pendiente y luego firma).
 * El tablero y las RPC son simulados; la lógica fina vive en lib/ficha/editor.test.ts.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TableroPeriodo } from '@/lib/ficha/editor';

const h = vi.hoisted(() => ({
  tablero: null as unknown,
  guardar: vi.fn(),
  firmar: vi.fn(),
  posicion: vi.fn(),
}));

vi.mock('@/lib/ficha/editorApi', () => ({
  obtenerTablero: vi.fn(async () => h.tablero),
  guardarEvaluacion: (...a: unknown[]) => h.guardar(...a),
  firmarEvaluacion: (...a: unknown[]) => h.firmar(...a),
  guardarPosicion: (...a: unknown[]) => h.posicion(...a),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { EditorPeriodo } from './EditorFichaEquipo';

const attrs = ['pase', 'vision', 'control', 'remate'].map((k, i) => ({
  attr_key: k, nombre: k[0].toUpperCase() + k.slice(1), descripcion: null, peso: 1, orden: i, tipo: 'tecnico', guia_por_nivel: null,
}));

function mundo(): TableroPeriodo {
  return {
    periodo: {
      id: 'p2', nombre: 'Trimestre 2', tipo: 'trimestre', inicio: '2026-04-01', fin: '2026-06-30',
      ventana_abre: '2026-06-15', ventana_cierra: '2026-07-15', califica: true, estado: 'abierto', attr_keys: null,
    },
    equipo: { id: 'eq1', name: 'Sub-10', sport: 'Fútbol' },
    sport_key: 'futbol',
    posiciones: [{ sport_key: 'futbol', position_key: 'volante', sigla: 'VOL', nombre: 'Volante' }],
    resumen: { total: 3, firmadas: 1, borradores: 1, sin_empezar: 1, sin_posicion: 1 },
    deportistas: [
      {
        subject_type: 'child', subject_id: 'c1', nombre: 'Ana Gómez', avatar_url: null, sport_key: 'futbol', position_key: 'volante',
        posicion_pendiente: false, atributos: attrs, anterior: null,
        evaluacion: {
          id: 'e1', version: 3, status: 'borrador', fortalezas: 'Buen pase', a_mejorar: null, objetivos: null,
          puntajes: { pase: 80, vision: 70, control: 60, remate: 50 }, media: 65, firmada_en: null,
        },
      },
      {
        subject_type: 'child', subject_id: 'c2', nombre: 'Beto Ruiz', avatar_url: null, sport_key: 'futbol', position_key: null,
        posicion_pendiente: true, atributos: [], anterior: null, evaluacion: null,
      },
      {
        subject_type: 'child', subject_id: 'c3', nombre: 'Caro Díaz', avatar_url: null, sport_key: 'futbol', position_key: 'volante',
        posicion_pendiente: false, atributos: attrs, anterior: null,
        evaluacion: {
          id: 'e3', version: 4, status: 'firmada', fortalezas: null, a_mejorar: null, objetivos: null,
          puntajes: { pase: 90, vision: 90, control: 90, remate: 90 }, media: 90, firmada_en: '2026-06-30T10:00:00Z',
        },
      },
    ],
  };
}

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <EditorPeriodo schoolId="s1" periodoId="p2" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  h.tablero = mundo();
  h.guardar.mockReset().mockResolvedValue({ id: 'e1', version: 4, status: 'borrador' });
  h.firmar.mockReset().mockResolvedValue(undefined);
  h.posicion.mockReset().mockResolvedValue(undefined);
});

describe('EditorPeriodo', () => {
  it('lista al equipo con su estado y el avance de firmas', async () => {
    montar();
    expect(await screen.findByText('Ana Gómez')).toBeInTheDocument();
    expect(screen.getByText('1 de 3 firmadas')).toBeInTheDocument();
    expect(screen.getByText('Lista para firmar')).toBeInTheDocument(); // Ana: 4 de 4 notas
    expect(screen.getByText('Falta la posición')).toBeInTheDocument(); // Beto
    expect(screen.getByText('Firmada')).toBeInTheDocument(); // Caro
  });

  it('abrir a un deportista muestra su media y sus notas; el firmado queda en solo lectura', async () => {
    const user = userEvent.setup();
    montar();
    await user.click(await screen.findByRole('button', { name: /Ana Gómez/ }));
    expect(screen.getByText(/Media del periodo/)).toHaveTextContent('65');
    expect(screen.getByLabelText('Nota de Pase')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Caro Díaz/ }));
    expect(screen.queryByRole('button', { name: 'Firmar evaluación' })).not.toBeInTheDocument();
  });

  it('firmar: pide confirmación, guarda lo pendiente y firma con la versión que devolvió el guardado', async () => {
    const user = userEvent.setup();
    montar();
    await user.click(await screen.findByRole('button', { name: /Ana Gómez/ }));
    await user.click(screen.getByRole('button', { name: 'Firmar evaluación' }));

    const dialogo = await screen.findByRole('alertdialog');
    expect(within(dialogo).getByText(/queda congelada/)).toBeInTheDocument();
    await user.click(within(dialogo).getByRole('button', { name: 'Firmar' }));

    await waitFor(() => expect(h.firmar).toHaveBeenCalledTimes(1));
    expect(h.guardar).toHaveBeenCalled();
    expect(h.guardar.mock.calls[0][0]).toMatchObject({ id: 'e1', version: 3 });
    expect(h.firmar).toHaveBeenCalledWith('e1', 4); // la versión nueva, no la vieja
  });

  it('«Todavía no» no firma nada', async () => {
    const user = userEvent.setup();
    montar();
    await user.click(await screen.findByRole('button', { name: /Ana Gómez/ }));
    await user.click(screen.getByRole('button', { name: 'Firmar evaluación' }));
    await user.click(await screen.findByRole('button', { name: 'Todavía no' }));
    expect(h.firmar).not.toHaveBeenCalled();
  });

  it('firmar a todos los completos: solo a quien tiene todas las notas', async () => {
    const user = userEvent.setup();
    montar();
    await user.click(await screen.findByRole('button', { name: /Firmar a los 1 que ya están completos/ }));
    await user.click(await within(await screen.findByRole('alertdialog')).findByRole('button', { name: 'Firmar' }));
    await waitFor(() => expect(h.firmar).toHaveBeenCalledTimes(1));
    expect(h.firmar).toHaveBeenCalledWith('e1', 4);
  });
});
