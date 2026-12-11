import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { NuevoIngredienteModal } from '../ui/components/inventario/NuevoIngredienteModal';

it('guarda el peso inicial y las piezas por libra al crear un ingrediente', async () => {
  const user = userEvent.setup();
  const guardar = vi.fn().mockResolvedValue(undefined);
  render(<NuevoIngredienteModal open proveedores={[]} onClose={vi.fn()} onGuardar={guardar} />);
  await user.type(screen.getByRole('textbox', { name: 'Nombre' }), 'Alitas');
  await user.type(screen.getByRole('textbox', { name: 'Código único' }), 'ALI-01');
  await user.click(screen.getByRole('checkbox', { name: 'Controlar por piezas' }));
  const stock = screen.getByRole('spinbutton', { name: 'Stock inicial' });
  await user.clear(stock);
  await user.type(stock, '2');
  await user.type(screen.getByRole('spinbutton', { name: 'Piezas por libra' }), '8');
  await user.type(screen.getByRole('spinbutton', { name: /Costo por libra/ }), '16');
  expect(screen.getByText('Se registrarán 32 oz (aprox. 16 piezas) al guardar.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Guardar ingrediente' }));
  expect(guardar).toHaveBeenCalledWith(expect.objectContaining({
    stockInicial: 2, unidadStockInicial: 'lb', piezasPorLibra: 8,
  }));
});

it('guarda un ingrediente líquido con stock inicial en mililitros y costo por litro', async () => {
  const user = userEvent.setup();
  const guardar = vi.fn().mockResolvedValue(undefined);
  render(<NuevoIngredienteModal open proveedores={[]} onClose={vi.fn()} onGuardar={guardar} />);
  await user.type(screen.getByRole('textbox', { name: 'Nombre' }), 'Aceite');
  await user.type(screen.getByRole('textbox', { name: 'Código único' }), 'ACE-01');
  await user.click(screen.getByRole('checkbox', { name: /Medir por volumen/ }));
  await user.selectOptions(screen.getByRole('combobox', { name: 'Unidad de stock inicial' }), 'ml');
  const stock = screen.getByRole('spinbutton', { name: 'Stock inicial' });
  await user.clear(stock);
  await user.type(stock, '750');
  await user.type(screen.getByRole('spinbutton', { name: /Costo por litro/ }), '24');
  await user.click(screen.getByRole('button', { name: 'Guardar ingrediente' }));
  expect(guardar).toHaveBeenCalledWith(expect.objectContaining({
    stockInicial: 750, unidadStockInicial: 'ml', unidadStockMinimo: 'l', precioPorLitro: 24,
  }));
});
