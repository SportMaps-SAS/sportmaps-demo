import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MoneyState, MoneyStates, type QueryLike } from './MoneyState';

function q<T>(p: Partial<QueryLike<T>> & { status: QueryLike<T>['status'] }): QueryLike<T> {
  return { data: undefined, error: null, refetch: vi.fn(), isFetching: false, ...p } as unknown as QueryLike<T>;
}

describe('MoneyState', () => {
  it('pending: esqueleto y el hijo no se invoca', () => {
    const hijo = vi.fn(() => <span>monto</span>);
    render(<MoneyState query={q<number>({ status: 'pending', isFetching: true })} vacio="nada" que="el total">{hijo}</MoneyState>);
    expect(screen.getByTestId('money-esqueleto')).toBeInTheDocument();
    expect(hijo).not.toHaveBeenCalled();
    expect(screen.queryByText('$0')).toBeNull();
  });

  it('error: mensaje + Reintentar y el hijo NO se invoca (nunca un $0 falso)', () => {
    const hijo = vi.fn((n: number) => <span>${n}</span>);
    const refetch = vi.fn();
    render(<MoneyState query={q<number>({ status: 'error', error: new Error('red'), refetch })} vacio="nada" que="los movimientos">{hijo}</MoneyState>);
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo cargar los movimientos. Esto no significa que no haya datos.');
    expect(hijo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Reintentar' }).className).toContain('h-touch');
  });

  it('vacío: muestra la frase concreta y no invoca al hijo', () => {
    const hijo = vi.fn(() => <span>x</span>);
    render(<MoneyState query={q<string[]>({ status: 'success', data: [] })} vacio="Aún no hay movimientos en diciembre" que="x">{hijo}</MoneyState>);
    expect(screen.getByText('Aún no hay movimientos en diciembre')).toBeInTheDocument();
    expect(hijo).not.toHaveBeenCalled();
  });

  it('0 es un dato legítimo: se muestra con isEmpty por defecto', () => {
    render(<MoneyState query={q<number>({ status: 'success', data: 0 })} vacio="nada" que="x">{(n) => <span>total {n}</span>}</MoneyState>);
    expect(screen.getByText('total 0')).toBeInTheDocument();
  });

  it('isEmpty personalizado', () => {
    render(<MoneyState query={q<{ n: number }>({ status: 'success', data: { n: 0 } })} isEmpty={(d) => d.n === 0} vacio="sin cobros" que="x">{() => <span>hay</span>}</MoneyState>);
    expect(screen.getByText('sin cobros')).toBeInTheDocument();
  });

  it('success con datos: hijo con los datos y barra «Actualizando» si refresca, sin quitar los datos', () => {
    const { rerender } = render(<MoneyState query={q<number[]>({ status: 'success', data: [1, 2] })} vacio="n" que="x">{(d) => <span>{d.length} filas</span>}</MoneyState>);
    expect(screen.getByText('2 filas')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<MoneyState query={q<number[]>({ status: 'success', data: [1, 2], isFetching: true })} vacio="n" que="x">{(d) => <span>{d.length} filas</span>}</MoneyState>);
    expect(screen.getByText('2 filas')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Actualizando' })).toBeInTheDocument();
  });
});

describe('MoneyStates', () => {
  it('si una falla, error que dice cuál, y el hijo no se invoca', () => {
    const hijo = vi.fn(() => <span>ok</span>);
    const refetchB = vi.fn();
    render(
      <MoneyStates queries={[{ query: q<number>({ status: 'success', data: 5 }), que: 'los ingresos' }, { query: q<number>({ status: 'error', refetch: refetchB }), que: 'los gastos' }]}>
        {hijo}
      </MoneyStates>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo cargar los gastos');
    expect(hijo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Reintentar'));
    expect(refetchB).toHaveBeenCalled();
  });

  it('pending en alguna: esqueleto; todas listas: hijo con la tupla', () => {
    const hijo = vi.fn(([a, b]: [number, number]) => <span>{a - b}</span>);
    const { rerender } = render(
      <MoneyStates<[number, number]> queries={[{ query: q<number>({ status: 'success', data: 10 }), que: 'a' }, { query: q<number>({ status: 'pending' }), que: 'b' }]}>{hijo}</MoneyStates>,
    );
    expect(screen.getByTestId('money-esqueleto')).toBeInTheDocument();
    expect(hijo).not.toHaveBeenCalled();
    rerender(
      <MoneyStates<[number, number]> queries={[{ query: q<number>({ status: 'success', data: 10 }), que: 'a' }, { query: q<number>({ status: 'success', data: 4 }), que: 'b' }]}>{hijo}</MoneyStates>,
    );
    expect(screen.getByText('6')).toBeInTheDocument();
  });
});
