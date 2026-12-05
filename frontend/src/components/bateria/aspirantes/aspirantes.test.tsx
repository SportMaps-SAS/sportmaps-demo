import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { LecturaLista } from '@/lib/bateria/listaAspirantes';

const api = vi.hoisted(() => ({
  traerInscritos: vi.fn(),
  registrarAspirantesLote: vi.fn(),
  mensajeDeError: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  esErrorDeRed: () => false,
}));
vi.mock('@/lib/bateria/api', () => api);

const lectura = vi.hoisted(() => ({ valor: null as unknown }));
vi.mock('@/lib/bateria/listaAspirantes', async (orig) => ({
  ...(await orig<typeof import('@/lib/bateria/listaAspirantes')>()),
  leerListaAspirantes: vi.fn(async () => lectura.valor),
}));

import { TraerInscritos } from './TraerInscritos';
import { SubirListaAspirantes } from './SubirListaAspirantes';

const JORNADA = { id: 'j1', tipo: 'convocatoria' as const, estado: 'abierta' as const, bot_oferta_id: 'o1' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('TraerInscritos', () => {
  it('trae, dice el resultado en palabras y avisa para recargar', async () => {
    api.traerInscritos.mockResolvedValue({ creados: 3, ya_estaban: 1, sin_datos: 0, total: 4, descartadas: 0 });
    const onListo = vi.fn();
    render(<TraerInscritos jornada={JORNADA} onListo={onListo} />);
    fireEvent.click(screen.getByRole('button', { name: /traer inscritos/i }));
    expect(await screen.findByText('Listo: 3 aspirantes nuevos y 1 ya estaba en la lista.')).toBeInTheDocument();
    expect(api.traerInscritos).toHaveBeenCalledWith('j1');
    expect(onListo).toHaveBeenCalled();
  });

  it('jornada sin convocatoria del bot: no hay botón, lo explica', () => {
    render(<TraerInscritos jornada={{ ...JORNADA, bot_oferta_id: null }} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/no está atada a una convocatoria del bot/i)).toBeInTheDocument();
  });

  it('jornada cerrada o que no es convocatoria: no se muestra', () => {
    const { container, rerender } = render(<TraerInscritos jornada={{ ...JORNADA, estado: 'cerrada' }} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<TraerInscritos jornada={{ ...JORNADA, tipo: 'trimestre' }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('muestra el error de la base', async () => {
    api.traerInscritos.mockRejectedValue(new Error('La batería de pruebas no está activa en esta escuela.'));
    render(<TraerInscritos jornada={JORNADA} />);
    fireEvent.click(screen.getByRole('button', { name: /traer inscritos/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('no está activa');
  });
});

describe('SubirListaAspirantes', () => {
  const LECTURA: LecturaLista = {
    columnas: { nombre: 'Nombre', fecha: 'Fecha de nacimiento' },
    filaEncabezado: 1,
    filas: [
      { fila: 2, nombre: 'Ana Gómez', fecha_nacimiento: '2011-05-20', anio: null, sexo: 'F', telefono: null, documento: null, posicion_key: 'punta' },
      { fila: 3, nombre: 'Luis Ruiz', fecha_nacimiento: null, anio: 2010, sexo: 'M', telefono: '3001112233', documento: null, posicion_key: null },
    ],
    errores: [{ fila: 4, motivo: 'Falta el nombre' }],
    avisos: [],
  };

  it('lee el Excel, muestra la previa con errores y sube solo las filas buenas', async () => {
    lectura.valor = LECTURA;
    api.registrarAspirantesLote.mockResolvedValue({ creados: 2, ya_estaban: 0, errores: [] });
    const onListo = vi.fn();
    const { container } = render(
      <SubirListaAspirantes jornada={JORNADA} posiciones={[{ position_key: 'punta', sigla: 'P', nombre: 'Auxiliar', orden: 1 }]} onListo={onListo} />,
    );
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'lista.xlsx')] } });

    expect(await screen.findByText('2 aspirantes listos para subir')).toBeInTheDocument();
    expect(screen.getByText('Ana Gómez')).toBeInTheDocument();
    expect(screen.getByText(/Auxiliar/)).toBeInTheDocument();
    expect(screen.getByText('Fila 4: Falta el nombre')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Subir 2 aspirantes' }));
    await waitFor(() => expect(api.registrarAspirantesLote).toHaveBeenCalledWith('j1', LECTURA.filas));
    expect(await screen.findByText('Listo: 2 aspirantes nuevos.')).toBeInTheDocument();
    expect(onListo).toHaveBeenCalled();
  });

  it('rechaza lo que no es .xlsx sin leerlo', async () => {
    const { container } = render(<SubirListaAspirantes jornada={JORNADA} posiciones={[]} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'lista.csv')] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('.xlsx');
    expect(api.registrarAspirantesLote).not.toHaveBeenCalled();
  });
});
