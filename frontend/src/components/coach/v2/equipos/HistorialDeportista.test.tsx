import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HistorialDeportista, etiquetaMes, fechaCorta, type HistorialRespuesta } from './HistorialDeportista';

const h = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/bffClient', () => ({ bffClient: { get: h.get } }));

const RESPUESTA: HistorialRespuesta = {
  deportista: { nombre: 'Mariana López', tipo: 'child', equipos: ['Tiburones'] },
  meses: 12,
  informes: [{
    mes: '2026-10', estado: 'publicado', equipo: 'Tiburones', asistencia_pct: 92, sesiones: { presentes: 11, total: 12 },
    destacadas: [{ etiqueta: 'Saque', valor: '8 pts', cambio: '+2 pts' }], por_trabajar: [{ etiqueta: 'Recepción', valor: '5 pts', cambio: null }],
    nota_del_entrenador: 'Muy buen mes', notas_del_equipo: [], publicado: '2026-11-02', enviado: '2026-11-03',
    visto_por_la_familia: null, sin_acudiente_con_cuenta: false,
  }],
  evaluaciones: {
    desde: '2025-12-01', mediciones_total: 3,
    metricas: [{
      clave: 'saque', etiqueta: 'Saque', unidad: 'pts', mediciones: 3, primera: { fecha: '2026-08-10', valor: 5 }, ultima: { fecha: '2026-11-10', valor: 8 },
      cambio: 3, tendencia: 'mejora', serie: [{ fecha: '2026-08-10', valor: 5 }, { fecha: '2026-09-10', valor: 6 }, { fecha: '2026-11-10', valor: 8 }], nota_reciente: null,
    }],
  },
};

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><HistorialDeportista subjectType="child" subjectId="abc" /></QueryClientProvider>);
}

beforeEach(() => h.get.mockReset());

describe('HistorialDeportista', () => {
  it('muestra los informes con su contenido y, en la otra pestaña, las evaluaciones con la tendencia', async () => {
    h.get.mockResolvedValue(RESPUESTA);
    montar();
    expect(await screen.findByText('Octubre 2026')).toBeTruthy();
    expect(screen.getByText(/Asistencia 92% \(11 de 12\)/)).toBeTruthy();
    expect(screen.getByText(/Saque 8 pts \(\+2 pts\)/)).toBeTruthy();
    expect(screen.getByText(/Muy buen mes/)).toBeTruthy();
    expect(screen.getByText(/La familia aún no lo ve/)).toBeTruthy();
    expect(h.get).toHaveBeenCalledWith('/api/v1/school/athletes/child/abc/historial?meses=12');

    fireEvent.click(screen.getByRole('tab', { name: /Evaluaciones/ }));
    await waitFor(() => expect(screen.getByTestId('historial-evaluaciones')).toBeTruthy());
    expect(screen.getByText('+3 pts')).toBeTruthy();
    expect(screen.getByText(/5 → 6 → 8/)).toBeTruthy();
  });

  it('sin datos lo dice, y si falla ofrece reintentar', async () => {
    h.get.mockResolvedValueOnce({ ...RESPUESTA, informes: [], evaluaciones: { desde: '', mediciones_total: 0, metricas: [] } });
    const { unmount } = montar();
    expect(await screen.findByText(/Todavía no tiene informes mensuales/)).toBeTruthy();
    unmount();
    h.get.mockRejectedValueOnce(new Error('x'));
    montar();
    expect(await screen.findByText(/No pudimos cargar el historial/)).toBeTruthy();
  });

  it('formatea mes y fecha', () => {
    expect(etiquetaMes('2026-01')).toBe('Enero 2026');
    expect(fechaCorta('2026-11-03')).toBe('3 nov');
    expect(fechaCorta(null)).toBe('');
  });
});
