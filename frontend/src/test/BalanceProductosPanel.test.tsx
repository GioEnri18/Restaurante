import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { inventarioService } from '../services/inventario.service';
import { BalanceProductosPanel } from '../ui/components/inventario/BalanceProductosPanel';

it('muestra existencias, cantidades registradas y descuentos sin ingresar un conteo', async () => {
  const balance = vi.spyOn(inventarioService, 'balanceExistencias').mockResolvedValue({
    items: [
      { id: 1, nombre: 'Arroz', codigo: 'AR', stockActualOz: 12, stockMinimoOz: 16, ozPorUnidad: null, cantidadRegistradaOz: 16, descontadoOz: 4 },
      { id: 2, nombre: 'Alitas', codigo: 'AL', stockActualOz: -4, ozPorUnidad: 2, cantidadRegistradaOz: 8, descontadoOz: 12 },
    ],
    meta: { page: 1, limit: 15, total: 2, totalPages: 1 },
  });

  try {
    render(<BalanceProductosPanel />);
    const arroz = await screen.findByRole('row', { name: /Arroz/ });
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent))
      .toEqual(['Producto', 'Existencia', 'Producto físico', 'Diferencia']);
    const [stock, registrado, diferencia] = within(arroz).getAllByRole('cell');
    expect(stock).toHaveTextContent('12 oz');
    expect(stock).toHaveTextContent('Stock bajo');
    expect(stock).toHaveClass('text-amber-700');
    expect(registrado).toHaveTextContent('16 oz');
    expect(registrado).toHaveTextContent('1 lb');
    expect(diferencia).toHaveTextContent('4 oz');
    expect(within(arroz).queryByText(/piezas/)).toBeNull();

    const alitas = screen.getByRole('row', { name: /Alitas/ });
    const [stockAlitas, registradoAlitas, diferenciaAlitas] = within(alitas).getAllByRole('cell');
    expect(stockAlitas).toHaveTextContent('-2 piezas aprox.');
    expect(stockAlitas).toHaveTextContent('Saldo negativo');
    expect(stockAlitas).toHaveClass('text-rose-700');
    expect(registradoAlitas).toHaveTextContent('4 piezas aprox.');
    expect(diferenciaAlitas).toHaveTextContent('6 piezas aprox.');
    expect(screen.queryByRole('textbox')).toBeNull();
  } finally {
    balance.mockRestore();
  }
});
