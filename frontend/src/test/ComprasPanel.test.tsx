import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { inventarioAdapter } from '../adapters/inventario.adapter';
import { ComprasPanel } from '../ui/components/inventario/ComprasPanel';

it('registra para Caja un lote pesado en onzas con su conteo de piezas', async () => {
  const user = userEvent.setup();
  const registrar = vi.fn().mockResolvedValue(true);
  render(<ComprasPanel canBuy soloCaja
    proveedores={[inventarioAdapter.fromProveedorJson({ id: 1, nombre: 'Proveedor QA' })]}
    ingredientes={[inventarioAdapter.fromIngredienteJson({ id: 2, nombre: 'Camarones' })]}
    compras={[]} comprasMeta={{ page: 1, limit: 15, total: 0, totalPages: 1 }}
    onPaginaCompras={vi.fn()} ingredienteInicial={null} proveedorCompraNuevo={null} onRegistrarCompra={registrar} />);

  await user.selectOptions(screen.getByLabelText('Proveedor'), '1');
  await user.selectOptions(screen.getByLabelText('Ingrediente recibido'), '2');
  await user.click(screen.getByRole('radio', { name: 'Onzas (oz)' }));
  await user.click(screen.getByRole('checkbox', { name: 'Registrar unidades (piezas)' }));
  await user.type(screen.getByLabelText('Piezas que trae todo el lote'), '6');
  await user.type(screen.getByLabelText('Cantidad recibida (oz)'), '12');
  await user.type(screen.getByLabelText(/Costo por onza/), '2');
  await user.click(screen.getByRole('button', { name: 'Guardar compra y actualizar existencias' }));
  expect(registrar).toHaveBeenCalledWith(expect.objectContaining({
    proveedorId: 1, ingredienteId: 2, unidad: 'oz', cantidad: 12, precioUnitario: 2, cantidadUnidades: 6,
  }));
  expect(screen.getByRole('heading', { name: 'Mis entradas de hoy' })).toBeInTheDocument();
});
