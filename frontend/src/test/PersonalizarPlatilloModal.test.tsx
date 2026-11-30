import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env';
import { PlatilloModel } from '../models';
import { useCartStore } from '../store/cart.store';
import { PersonalizarPlatilloModal } from '../ui/components/common/PersonalizarPlatilloModal';
import {
  calcularPrecioBebidaCombo,
  clasificarBebidaCombo,
  parsearNotasPersonalizacion,
  platilloTienePapas,
} from '../utils/personalizacionPlatillo';

const ALITAS: PlatilloModel = {
  id: 10,
  categoriaId: 1,
  categoriaNombre: 'BX · Empanizados y alitas',
  sku: 'BX-10',
  nombre: 'Alitas a la barbacoa con papas',
  descripcion: 'Seis piezas con papas',
  imagenUrl: null,
  precioVenta: 90,
  precioRegular: 90,
  esEspecialHoy: false,
  costoReceta: 32,
  disponible: true,
  stockDisponible: true,
  receta: [],
};

const HORCHATA: PlatilloModel = {
  id: 24,
  categoriaId: 2,
  categoriaNombre: 'BX · Bebidas naturales',
  sku: 'BX-24',
  nombre: 'Horchata',
  descripcion: 'Vaso 16 oz',
  imagenUrl: null,
  precioVenta: 15,
  precioRegular: 15,
  esEspecialHoy: false,
  costoReceta: 4,
  disponible: true,
  stockDisponible: true,
  receta: [],
};

const COCA_LATA: PlatilloModel = {
  id: 26,
  categoriaId: 3,
  categoriaNombre: 'BX · Gaseosas y agua',
  sku: 'BX-26',
  nombre: 'Coca-Cola Lata',
  descripcion: 'Lata 12 oz',
  imagenUrl: null,
  precioVenta: 12,
  precioRegular: 12,
  esEspecialHoy: false,
  costoReceta: 5,
  disponible: true,
  stockDisponible: true,
  receta: [],
};

const CATALOGO = [ALITAS, HORCHATA, COCA_LATA];

describe('Personalización de platillos (Papas A la francesa / Papotas + Combos)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    useCartStore.getState().clearCart();
  });

  it('detecta papas, clasifica bebidas y calcula precios de combo siempre menores al individual', () => {
    expect(platilloTienePapas(ALITAS)).toBe(true);
    expect(platilloTienePapas(HORCHATA)).toBe(false);
    expect(clasificarBebidaCombo(HORCHATA)).toBe('NATURAL');
    expect(clasificarBebidaCombo(COCA_LATA)).toBe('GASEOSA');

    const comboNatural = calcularPrecioBebidaCombo(15, 'NATURAL');
    const comboGaseosa = calcularPrecioBebidaCombo(12, 'GASEOSA');
    expect(comboNatural).toBe(10);
    expect(comboNatural).toBeLessThan(15);
    expect(comboGaseosa).toBe(8);
    expect(comboGaseosa).toBeLessThan(12);

    const parsedPapas = parsearNotasPersonalizacion('Papas: Papotas (+Q 6.00) | Sin salsa');
    expect(parsedPapas.esCombo).toBe(false);
    expect(parsedPapas.cambios).toEqual(['Papas: Papotas (+Q 6.00)', 'Nota: Sin salsa']);

    const parsedCombo = parsearNotasPersonalizacion(
      '[COMBO] Bebida natural en combo (ahorro Q 5.00)',
    );
    expect(parsedCombo.esCombo).toBe(true);
    expect(parsedCombo.cambios).toEqual(['Bebida natural en combo (ahorro Q 5.00)']);
  });

  it('permite elegir Papotas (+Q 6.00) y hacerlo combo con Bebida natural (Q 10.00 vs Q 15.00)', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();

    render(
      <PersonalizarPlatilloModal
        platillo={ALITAS}
        catalogo={CATALOGO}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByRole('button', { name: /A la francesa/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Papotas/i })).toBeInTheDocument();

    // Seleccionar Papotas (+Q 6.00)
    await user.click(screen.getByRole('button', { name: /Papotas/i }));
    // Hacerlo combo con Bebida natural (preselecciona Horchata a Q 10.00 en vez de Q 15.00)
    await user.click(screen.getByRole('button', { name: /Bebida natural/i }));

    // Total en vivo: 90 + 6 + 10 = Q 106.00
    const botonAgregar = screen.getByRole('button', { name: /Agregar a la orden · Q\s*106\.00/i });
    expect(botonAgregar).toBeInTheDocument();

    await user.click(botonAgregar);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith({
      platillo: ALITAS,
      cantidad: 1,
      tipoPapas: 'PAPOTAS',
      bebidaCombo: HORCHATA,
      notas: '',
    });
  });

  it('separa en el carrito dos variantes del mismo platillo (Francesa vs Papotas) y no guarda precios en sessionStorage', () => {
    const store = useCartStore.getState();
    store.addItemPersonalizado(ALITAS, { tipoPapas: 'FRANCESA' });
    store.addItemPersonalizado(ALITAS, { tipoPapas: 'PAPOTAS' });
    store.addItemPersonalizado(COCA_LATA, { esBebidaCombo: true });

    const estado = useCartStore.getState();
    expect(estado.items).toHaveLength(3);
    expect(estado.items[0].precioUnitarioEfectivo).toBe(90);
    expect(estado.items[1].precioUnitarioEfectivo).toBe(96);
    expect(estado.items[2].precioUnitarioEfectivo).toBe(8);
    expect(estado.getTotals().total).toBe(194);

    const crudo = sessionStorage.getItem(env.CART_STORAGE_KEY) || '';
    expect(crudo).toContain('"tipoPapas":"PAPOTAS"');
    expect(crudo).toContain('"esBebidaCombo":true');
    expect(crudo).not.toContain('Alitas a la barbacoa');
    expect(crudo).not.toContain('96');
  });
});
