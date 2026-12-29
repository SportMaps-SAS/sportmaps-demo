import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DorsalGrid, etiquetaCasilla } from './DorsalGrid';
import type { CasillaDorsal } from '@/lib/api/jerseyNumbers';

const NUMS: CasillaDorsal[] = [
  { n: 1, taken: false, mine: false, reserved: false },
  { n: 2, taken: true, mine: false, reserved: false },
  { n: 3, taken: true, mine: true, reserved: false },
  { n: 4, taken: true, mine: false, reserved: true },
];

describe('DorsalGrid', () => {
  it('un libre se puede escoger', () => {
    const onPick = vi.fn();
    render(<DorsalGrid numbers={NUMS} onPick={onPick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Número 1, libre' }));
    expect(onPick).toHaveBeenCalledWith(1);
  });

  it('un ocupado por otro no se puede tocar y no dice de quién es', () => {
    render(<DorsalGrid numbers={NUMS} onPick={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Número 2, ocupado' })).toBeDisabled();
  });

  it('el propio queda marcado y se puede volver a tocar', () => {
    render(<DorsalGrid numbers={NUMS} onPick={vi.fn()} />);
    const b = screen.getByRole('button', { name: 'Número 3, es el tuyo' });
    expect(b).toBeEnabled();
    expect(b).toHaveAttribute('aria-pressed', 'true');
  });

  it('un reservado por la escuela: la familia no lo toma, administración sí', () => {
    const { rerender } = render(<DorsalGrid numbers={NUMS} onPick={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Número 4, reservado por la escuela' })).toBeDisabled();
    rerender(<DorsalGrid numbers={NUMS} onPick={vi.fn()} esAdmin />);
    expect(screen.getByRole('button', { name: 'Número 4, reservado por la escuela' })).toBeEnabled();
  });

  it('bloqueado o con un trámite en curso deshabilita todo', () => {
    const { rerender } = render(<DorsalGrid numbers={NUMS} onPick={vi.fn()} bloqueado />);
    expect(screen.getByRole('button', { name: 'Número 1, libre' })).toBeDisabled();
    rerender(<DorsalGrid numbers={NUMS} onPick={vi.fn()} pendiente={1} />);
    expect(screen.getByRole('button', { name: 'Número 1, libre' })).toBeDisabled();
  });

  it('etiquetas', () => {
    expect(etiquetaCasilla(NUMS[0])).toBe('Número 1, libre');
  });
});
