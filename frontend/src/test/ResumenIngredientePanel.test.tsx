import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { inventarioAdapter } from '../adapters/inventario.adapter';
import { inventarioService } from '../services/inventario.service';
import { ResumenIngredientePanel } from '../ui/components/inventario/ResumenIngredientePanel';

afterEach(() => {
  vi.restoreAllMocks();
});

it('busca un ingrediente, carga la semana y filtra sus movimientos diarios', async () => {
  const user = userEvent.setup();
  const ingrediente = inventarioAdapter.fromIngredienteJson({
    id: 7, nombre: 'Aguacate', codigo: 'AG', stockActualOz: 24, costoPromedioOz: 2.5,
  });
  vi.spyOn(inventarioService, 'listarExistencias').mockResolvedValue({
    items: [ingrediente], meta: { page: 1, limit: 15, total: 1, totalPages: 1 },
  });
  const diario = {
    fecha: '2026-12-01', stockCierreOz: 24, comprasOz: 16, costoCompras: 40, consumoOz: 8, costoConsumo: 20,
    mermaOz: 4, costoMerma: 10, ajustesOz: 0, reintegrosOz: 0, costoReintegros: 0, ventasCantidad: 1,
    ventasVinculadas: 71.43, ingresoEstimado: 71.43, costoVendido: 20,
    ventasPendientes: 0, ventasSinEstimacion: 0, resultadoEstimado: 41.43,
  };
  const consulta = vi.spyOn(inventarioService, 'resumenIngrediente').mockResolvedValue({
    ingrediente, totales: { ...diario, stockInicialOz: 20 }, dias: [diario],
  });

  render(<ResumenIngredientePanel />);
  await user.type(screen.getByRole('searchbox', { name: 'Buscar por nombre o código' }), 'Aguacate');
  await user.click(await screen.findByRole('button', { name: /Aguacate/ }));
  const tabla = within(await screen.findByRole('table'));
  expect(consulta).toHaveBeenCalledWith(7, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), expect.any(String), expect.any(AbortSignal));
  expect(tabla.getByRole('columnheader', { name: 'Ventas vinculadas' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Mermas' }));
  expect(tabla.getByRole('columnheader', { name: 'Merma y costo' })).toBeInTheDocument();
  expect(tabla.queryByRole('columnheader', { name: 'Ventas vinculadas' })).not.toBeInTheDocument();
});
