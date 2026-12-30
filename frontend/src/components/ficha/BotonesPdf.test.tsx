import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const h = vi.hoisted(() => ({ descargar: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/ficha/pdfApi', async (orig) => ({ ...(await orig<typeof import('@/lib/ficha/pdfApi')>()), descargarPdf: (...a: unknown[]) => h.descargar(...a) }));
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => h.error(...a), success: vi.fn() } }));

import { BotonPdfFicha, BotonResumenEquipo } from './BotonesPdf';

beforeEach(() => { h.descargar.mockReset().mockResolvedValue(undefined); h.error.mockReset(); });

describe('BotonesPdf', () => {
  it('descarga la ficha con la ruta y el nombre de archivo correctos', async () => {
    render(<BotonPdfFicha subjectType="child" subjectId="c1" schoolId="s1" periodoId="p1" nombre="Mateo Peña" periodo="T3 2026" />);
    await userEvent.click(screen.getByRole('button', { name: /ficha de Mateo Peña/i }));
    await waitFor(() => expect(h.descargar).toHaveBeenCalledWith('/api/v1/fichas/child/c1/pdf?school_id=s1&periodo=p1', 'ficha-mateo-pena-t3-2026.pdf'));
  });

  it('descarga el resumen del equipo', async () => {
    render(<BotonResumenEquipo periodoId="p1" schoolId="s1" equipo="Sub-14 A" periodo="T3" />);
    await userEvent.click(screen.getByRole('button', { name: /resumen del equipo/i }));
    await waitFor(() => expect(h.descargar).toHaveBeenCalledWith('/api/v1/fichas/periodo/p1/categoria/pdf?school_id=s1', 'resumen-sub-14-a-t3.pdf'));
  });

  it('si falla avisa con un mensaje y el botón queda disponible otra vez', async () => {
    h.descargar.mockRejectedValue(new Error('red'));
    render(<BotonPdfFicha subjectType="child" subjectId="c1" schoolId="s1" nombre="Ana" />);
    const b = screen.getByRole('button');
    await userEvent.click(b);
    await waitFor(() => expect(h.error).toHaveBeenCalled());
    expect(b).not.toBeDisabled();
  });
});
