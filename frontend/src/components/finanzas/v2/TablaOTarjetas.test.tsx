import { describe, it, expect, vi, afterEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { TablaOTarjetas } from './TablaOTarjetas';

const filas = [{ id: 'a', nombre: 'Luz', monto: 120000 }, { id: 'b', nombre: 'Agua', monto: 80000 }];
const props = {
  filas,
  clave: (f: (typeof filas)[number]) => f.id,
  etiqueta: 'Movimientos',
  columnas: [
    { key: 'n', titulo: 'Concepto', celda: (f: (typeof filas)[number]) => f.nombre },
    { key: 'm', titulo: 'Monto', alinear: 'der' as const, celda: (f: (typeof filas)[number]) => `$${f.monto}` },
  ],
  tarjeta: (f: (typeof filas)[number]) => <span>{f.nombre} · ${f.monto}</span>,
};

function pantalla(ancho: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: ancho });
  window.matchMedia = ((q: string) => ({
    matches: ancho < 768 && q.includes('max-width: 767px'),
    media: q, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

afterEach(() => { delete (window as { matchMedia?: unknown }).matchMedia; });

describe('TablaOTarjetas', () => {
  it('md+: tabla con encabezados, sin tarjetas', () => {
    pantalla(1024);
    render(<TablaOTarjetas {...props} />);
    expect(screen.getByRole('table', { name: 'Movimientos' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Concepto' })).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });

  it('bajo md: tarjetas, sin tabla, fila entera tocable con min-h-touch', () => {
    pantalla(390);
    const onFila = vi.fn();
    render(<TablaOTarjetas {...props} onFila={onFila} />);
    expect(screen.queryByRole('table')).toBeNull();
    const lista = screen.getByRole('list', { name: 'Movimientos' });
    const botones = within(lista).getAllByRole('button');
    expect(botones).toHaveLength(2);
    expect(botones[0].className).toContain('min-h-touch');
    fireEvent.click(botones[1]);
    expect(onFila).toHaveBeenCalledWith(filas[1]);
  });

  it('bajo md sin onFila: tarjetas no interactivas', () => {
    pantalla(390);
    render(<TablaOTarjetas {...props} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('md+: clic en la fila llama onFila', () => {
    pantalla(1280);
    const onFila = vi.fn();
    render(<TablaOTarjetas {...props} onFila={onFila} />);
    fireEvent.click(screen.getByText('Luz'));
    expect(onFila).toHaveBeenCalledWith(filas[0]);
  });
});
