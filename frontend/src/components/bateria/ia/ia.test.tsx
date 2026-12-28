/**
 * Pantallas de la IA de la batería: revisión de la propuesta (nada se guarda sin confirmar),
 * borrador de observación (se pega, no se publica) y cupo agotado («Quiero más»).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const ia = vi.hoisted(() => ({
  subirDocumentos: vi.fn(),
  configurarDesdeDocumentos: vi.fn(),
  guardarPropuesta: vi.fn(),
  obtenerCupoIa: vi.fn(),
  analizarDeportista: vi.fn(),
  analizarJornada: vi.fn(),
  leerPlanilla: vi.fn(),
}));
vi.mock('@/lib/bateria/ia', async (orig) => ({ ...(await orig<typeof import('@/lib/bateria/ia')>()), ...ia }));
vi.mock('@/hooks/useSchoolContext', () => ({
  useSchoolContext: () => ({ schoolId: 's1', currentUserRole: 'owner', isGlobalAdmin: false }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: vi.fn(), auth: { getSession: vi.fn() } } }));

import ConfigurarDesdeDocumentosPage from './ConfigurarDesdeDocumentosPage';
import { AnalizarJornadaConIA, BorradorObservacionIA } from './AnalizarConIA';
import { LeerPlanillaDialog } from './LeerPlanillaDialog';

function envolver(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
}

const PROPUESTA = {
  definicion: {
    nombre: 'Batería del club', sport_key: 'voleibol',
    pruebas: [
      { clave: 'saque', nombre: 'Saque', grupo: 'tecnica', calculo: 'aciertos', total: 20, unidad: '%', campos: [{ clave: 'z1', max: 5 }] },
      { clave: 'abdominales', nombre: 'Abdominales', grupo: 'fisica', calculo: 'repeticiones', unidad: 'rep', campos: [{ clave: 'valor', max: 150 }] },
    ],
  },
  baremo: [{ prueba_clave: 'abdominales', sexo: 'F', edad_min: 12, edad_max: 13, medio_min: 30, medio_max: 40, fuente: 'Manual p. 4' }],
  categorias: { temporada: 2027, filas: [{ nombre: 'U15', anio_desde: 2012, anio_hasta: 2013, fuente: 'Fedevoleibol' }] },
  marcas: { 'pruebas.saque.total': 'leido', 'baremo.abdominales': 'dudoso', cortes: 'leido' },
  dudas: [{ texto: 'El manual dice 20 balones y la planilla 15.', fuente_en_documento: 'p. 3' }],
};

beforeEach(() => {
  vi.clearAllMocks();
  ia.obtenerCupoIa.mockResolvedValue({ remaining_pct: 60, exhausted: false, pct: 40 });
  ia.subirDocumentos.mockResolvedValue({ kind: 'ok', data: { documentos: [{ id: 'd1', nombre: 'manual.pdf', tipo: 'manual' }] } });
  ia.configurarDesdeDocumentos.mockResolvedValue({ kind: 'ok', data: { usar_parser: false, propuesta: PROPUESTA } });
  ia.guardarPropuesta.mockResolvedValue({ estado: { bateriaId: 'b9', baremoHecho: true, temporadasHechas: [2027] }, error: null });
});

async function hastaLaRevision() {
  envolver(<ConfigurarDesdeDocumentosPage />);
  const input = screen.getByLabelText('Elegir archivos');
  fireEvent.change(input, { target: { files: [new File(['%PDF'], 'manual.pdf', { type: 'application/pdf' })] } });
  fireEvent.click(screen.getByRole('button', { name: 'Subir' }));
  await screen.findByText('manual.pdf');
  fireEvent.click(screen.getByRole('button', { name: 'Leer con IA' }));
  await screen.findByText('Así quedaría tu batería');
}

describe('Configurar desde documentos', () => {
  it('muestra las dudas arriba, las marcas y el cálculo en palabras; no guarda sin revisar lo dudoso', async () => {
    await hastaLaRevision();
    expect(ia.configurarDesdeDocumentos).toHaveBeenCalledWith('s1', ['d1']);
    expect(screen.getByTestId('bateria-ia-dudas').textContent).toMatch(/20 balones y la planilla 15/);
    expect(screen.getAllByText(/Se cuentan los aciertos/).length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-marca="dudoso"]').length).toBeGreaterThan(0);
    const guardar = screen.getByTestId('bateria-ia-guardar');
    expect(guardar).toBeDisabled();
    expect(ia.guardarPropuesta).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox'));
    expect(guardar).not.toBeDisabled();
    fireEvent.click(guardar);
    await screen.findByText('Batería guardada');
    expect(ia.guardarPropuesta).toHaveBeenCalledWith(
      's1', expect.objectContaining({ definicion: expect.objectContaining({ nombre: 'Batería del club' }) }), { activar: false },
      expect.anything(),
    );
  });

  it('corregir el valor dudoso cuenta como revisado', async () => {
    await hastaLaRevision();
    fireEvent.change(screen.getByLabelText('Medio desde'), { target: { value: '32' } });
    expect(screen.getByTestId('bateria-ia-guardar')).not.toBeDisabled();
  });

  it('cupo agotado → «Quiero más» al WhatsApp comercial', async () => {
    ia.configurarDesdeDocumentos.mockResolvedValueOnce({ kind: 'needs_more', message: 'Usaste tu IA de este mes.', requestMoreMessage: 'Hola', balance: null });
    envolver(<ConfigurarDesdeDocumentosPage />);
    fireEvent.change(screen.getByLabelText('Elegir archivos'), { target: { files: [new File(['x'], 'm.pdf', { type: 'application/pdf' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Subir' }));
    await screen.findByText('m.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Leer con IA' }));
    const enlace = await screen.findByTestId('bateria-ia-quiero-mas');
    expect(enlace.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/\d+\?text=Hola$/);
  });
});

describe('Borrador de observación', () => {
  it('el borrador se pega en el campo (no se guarda solo)', async () => {
    ia.analizarDeportista.mockResolvedValue({ kind: 'ok', data: { resultado_id: 'r1', borrador: { observacion: 'Buen saque; trabajar recepción.', fortalezas: [], a_mejorar: [] } } });
    const onUsar = vi.fn();
    envolver(<BorradorObservacionIA resultadoId="r1" onUsar={onUsar} />);
    expect(await screen.findByText('Te queda el 60 % de tu IA este mes')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Analizar con IA' }));
    const caja = await screen.findByLabelText('Borrador de la observación');
    fireEvent.change(caja, { target: { value: 'Buen saque.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pegar en la observación' }));
    expect(onUsar).toHaveBeenCalledWith('Buen saque.');
  });
});

describe('Leer planilla', () => {
  it('entrega las filas en el formato del importador', async () => {
    ia.subirDocumentos.mockResolvedValue({ kind: 'ok', data: { documentos: [{ id: 'd2', nombre: 'hoja.jpg', tipo: 'foto' }] } });
    ia.leerPlanilla.mockResolvedValue({
      kind: 'ok',
      data: { usar_parser: false, descartadas: 0, filas: [{ nombre_leido: 'Laura P.', confianza: 0.4, baja_confianza: true, prueba_clave: 'saque', valores: { z1: 4 }, campos_dudosos: ['z1'] }] },
    });
    const onLeida = vi.fn();
    envolver(<LeerPlanillaDialog open onOpenChange={() => {}} schoolId="s1" jornadaId="j1" temporada={2027} onLeida={onLeida} />);
    fireEvent.change(screen.getByLabelText('Elegir archivos'), { target: { files: [new File(['x'], 'hoja.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Leer con IA' }));
    await waitFor(() => expect(onLeida).toHaveBeenCalled());
    expect(ia.leerPlanilla).toHaveBeenCalledWith('j1', 'd2');
    const r = onLeida.mock.calls[0][0];
    expect(r.nombreArchivo).toBe('hoja.jpg');
    expect(r.lectura.filas[0]).toMatchObject({ nombre: 'Laura P.', capturas: { saque: { z1: 4 } } });
    expect(r.dudosas[1]).toEqual(['saque']);
    expect(r.celdasDudosas[1]).toEqual({ saque: ['z1'] });
  });
});

describe('Análisis de la jornada', () => {
  it('pone el nombre del deportista en lugar de d1; sin nombre, «Deportista 2»', async () => {
    ia.analizarJornada.mockResolvedValue({
      kind: 'ok',
      data: {
        jornada_id: 'j1', team_id: null,
        analisis: {
          resumen: 'd1 destaca en saque.', fortalezas: [{ texto: 'Saque', pruebas: ['saque'] }], debilidades: [],
          progreso: { mejoraron: [{ id: 'd1', detalle: '+10 %' }], retrocedieron: [{ id: 'd2', detalle: '−5 %' }] },
          propuestas: [{ titulo: 'Recepción', detalle: 'Dos sesiones', pruebas: ['recepcion'] }],
        },
        ids: {
          d1: { resultado_id: 'r1', subject_type: 'child', subject_id: 'c1' },
          d2: { resultado_id: 'r2', subject_type: 'child', subject_id: 'c2' },
        },
      },
    });
    envolver(<AnalizarJornadaConIA jornadaId="j1" nombres={{ c1: 'Laura Pérez' }} nombresPruebas={{ saque: 'Saque con dirección' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Analizar con IA' }));
    expect(await screen.findByText('Laura Pérez destaca en saque.')).toBeTruthy();
    expect(screen.getByText(/Deportista 2/)).toBeTruthy();
    expect(screen.getByText('Saque con dirección')).toBeTruthy();
    expect(screen.queryByText(/\bd1\b/)).toBeNull();
  });
});

describe('Configurar: plantilla conocida', () => {
  it('usar_parser muestra el mensaje del BFF y no abre la revisión', async () => {
    ia.configurarDesdeDocumentos.mockResolvedValueOnce({ kind: 'ok', data: { usar_parser: true, documento_id: 'd1', mensaje: 'Es el Excel de Monster: se lee sin IA.' } });
    envolver(<ConfigurarDesdeDocumentosPage />);
    fireEvent.change(screen.getByLabelText('Elegir archivos'), { target: { files: [new File(['x'], 'e.xlsx', { type: '' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Subir' }));
    await screen.findByText('manual.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Leer con IA' }));
    expect(await screen.findByText('Es el Excel de Monster: se lee sin IA.')).toBeTruthy();
    expect(screen.queryByText('Así quedaría tu batería')).toBeNull();
  });
});
