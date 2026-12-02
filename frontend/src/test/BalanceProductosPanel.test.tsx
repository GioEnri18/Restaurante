import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { inventarioAdapter } from '../adapters/inventario.adapter';
import { inventarioService } from '../services/inventario.service';
import { BalanceProductosPanel } from '../ui/components/inventario/BalanceProductosPanel';

it('compara el conteo físico con el saldo registrado en onzas o piezas', async () => {
  const listar = vi.spyOn(inventarioService, 'listarExistencias').mockResolvedValue({
    items: [
      inventarioAdapter.fromIngredienteJson({ id: 1, nombre: 'Arroz', stockActualOz: 12 }),
      inventarioAdapter.fromIngredienteJson({ id: 2, nombre: 'Alitas', stockActualOz: -4, ozPorUnidad: 2 }),
    ],
    meta: { page: 1, limit: 15, total: 2, totalPages: 1 },
  });

  try {
    render(<BalanceProductosPanel />);
    const arroz = await screen.findByRole('textbox', { name: 'Conteo físico de Arroz en oz' });
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent))
      .toEqual(['Producto', 'Existencia', 'Producto físico', 'Diferencia']);
    const alitas = screen.getByRole('textbox', { name: 'Conteo físico de Alitas en piezas' });

    fireEvent.change(arroz, { target: { value: '10,5' } });
    expect(within(screen.getByRole('row', { name: /Arroz/ })).getByText('-1.5 oz')).toBeInTheDocument();

    fireEvent.change(alitas, { target: { value: '0' } });
    expect(within(screen.getByRole('row', { name: /Alitas/ })).getByText('+2 piezas')).toBeInTheDocument();

    fireEvent.change(alitas, { target: { value: '-3' } });
    expect(alitas).toHaveAttribute('aria-invalid', 'true');
    expect(within(screen.getByRole('row', { name: /Alitas/ })).getByText('—')).toBeInTheDocument();
  } finally {
    listar.mockRestore();
  }
});
