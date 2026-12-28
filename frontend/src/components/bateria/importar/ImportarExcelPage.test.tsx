import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { FilaExcel, LecturaExcel } from '@/lib/bateria/importarExcel';

const api = vi.hoisted(() => ({
  obtenerJornada: vi.fn(),
  obtenerBateriaActiva: vi.fn(),
  listarPruebas: vi.fn(),
  listarBaremos: vi.fn(),
  listarEvaluados: vi.fn(),
  listarAspirantes: vi.fn(),
  listarResultados: vi.fn(),
  registrarAspirante: vi.fn(),
  completarDatos: vi.fn(),
  guardarLote: vi.fn(),
  guardarObservacion: vi.fn(),
  mensajeDeError: (e: unknown) => String(e),
}));
vi.mock('@/lib/bateria/api', () => api);
// El diálogo de lectura con IA se prueba aparte (components/bateria/ia).
vi.mock('@/components/bateria/ia/LeerPlanillaDialog', () => ({ LeerPlanillaDialog: () => null }));

const lectura = vi.hoisted(() => ({ valor: null as unknown }));
vi.mock('@/lib/bateria/importarExcel', async (orig) => ({
  ...(await orig<typeof import('@/lib/bateria/importarExcel')>()),
  leerExcelBateria: vi.fn(async () => lectura.valor),
}));

import ImportarExcelPage from './ImportarExcelPage';

const fila = (n: number, nombre: string, nacimiento: string): FilaExcel => ({
  fila: n, nombre, sexo: 'F', nacimiento, posicionTexto: 'Auxiliar', posicionKey: 'punta', observacion: null,
  capturas: { saque: { z1: 4, z6: 3, z5: 2, adelante: 5 } }, observaciones: {},
  calculadas: {
    saque: 0.7, recepcion: null, armado: null, levantada: null, ataque: null, defensa: null, pct_fisico: null,
    alcance_sobre_estatura: null, salto_estatico: null, salto_carrera: null, salto_bloqueo: null,
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  api.obtenerJornada.mockResolvedValue({ id: 'j1', school_id: 's1', bateria_id: 'b1', tipo: 'convocatoria', nombre: 'Convocatoria dic', temporada: 2027, estado: 'abierta' });
  api.obtenerBateriaActiva.mockResolvedValue({ id: 'b1', corte_alto: 0.75, corte_bajo: 0.5, formula_fisico: 'con_nivel' });
  api.listarPruebas.mockResolvedValue([{
    id: 'p', bateria_id: 'b1', clave: 'saque', nombre: 'Saque con dirección', grupo: 'tecnica', calculo: 'aciertos', total: 20, unidad: '%',
    campos: ['z1', 'z6', 'z5', 'adelante'].map((c) => ({ clave: c, max: 5 })), reglas: {}, aplica_a: null, por_posicion: {},
    instructivo: null, montaje_url: null, orden: 1, activo: true,
  }]);
  api.listarBaremos.mockResolvedValue([]);
  api.listarEvaluados.mockResolvedValue([
    { subject_type: 'child', subject_id: 'c1', nombre: 'Laura Pérez', avatar_url: null, team_id: 't1', team_name: 'U15', fecha_nacimiento: '2012-03-15' },
  ]);
  api.listarAspirantes.mockResolvedValue([]);
  api.listarResultados.mockResolvedValue([]);
  api.registrarAspirante.mockResolvedValue({ id: 'a1', posibles_duplicados: [] });
  api.completarDatos.mockResolvedValue({});
  api.guardarLote.mockImplementation(async (_j: string, _p: string, filas: unknown[]) => ({ guardadas: filas.length, resultados: [] }));
  lectura.valor = {
    temporada: 2027, fechaEvaluacion: '2026-12-01', errores: [], avisos: [],
    filas: [fila(6, 'laura perez', '2012-03-15'), fila(7, 'Nueva Persona', '2013-01-01')],
  } satisfies LecturaExcel;
});

function montar() {
  return render(
    <MemoryRouter initialEntries={['/pruebas/j1/importar']}>
      <Routes><Route path="/pruebas/:jornadaId/importar" element={<ImportarExcelPage />} /></Routes>
    </MemoryRouter>,
  );
}

describe('ImportarExcelPage', () => {
  it('lee, empareja, muestra el cruce y no deja importar hasta confirmar todo', async () => {
    const { container } = montar();
    await screen.findByText('Importar Excel');
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'Evaluacion_Monsters_un_trimestre.xlsx')] } });

    await screen.findByText(/0 diferencias con tu Excel/);
    expect(screen.getByText(/Laura Pérez \(U15\)/)).toBeTruthy();
    expect(screen.getByText(/Sin coincidencia → crear aspirante/)).toBeTruthy();
    const boton = screen.getByRole('button', { name: /Importar 1 deportista/ });
    expect((boton as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Crear aspirante' }));
    const listo = screen.getByRole('button', { name: /Importar 2 deportistas/ });
    expect((listo as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(listo);

    await screen.findByText('Importación terminada');
    expect(api.registrarAspirante).toHaveBeenCalledTimes(1);
    expect(api.completarDatos).toHaveBeenCalledTimes(1);
    expect(api.guardarLote).toHaveBeenCalledWith('j1', 'saque', expect.arrayContaining([
      expect.objectContaining({ subject_id: 'c1' }), expect.objectContaining({ subject_id: 'a1' }),
    ]));
  });

  it('muestra el rechazo de una plantilla distinta', async () => {
    const mod = await import('@/lib/bateria/importarExcel');
    vi.mocked(mod.leerExcelBateria).mockRejectedValueOnce(new mod.PlantillaInvalidaError('Este Excel parece la versión vieja de la plantilla.'));
    const { container } = montar();
    await screen.findByText('Importar Excel');
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'viejo.xlsx')] } });
    await waitFor(() => expect(screen.getByText(/versión vieja/)).toBeTruthy());
    expect(api.guardarLote).not.toHaveBeenCalled();
  });
});
