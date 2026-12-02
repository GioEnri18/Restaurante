import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../services/httpClient';
import { MenuPublicoModel, publicPedidosService } from '../services/publicPedidos.service';
import { PedirPublicoPage } from '../ui/pages/PedirPublicoPage';

const MENU_MOCK: MenuPublicoModel = {
  sucursal: {
    codigo: 'SUC-01',
    nombre: 'La Parrilla Chapina',
    direccion: 'Zona 10, Guatemala',
    telefono: '2233-4455',
  },
  menuEspecialActivo: null,
  categorias: [{ id: 1, nombre: 'Platos Fuertes', orden: 1 }],
  platillos: [
    {
      id: 101,
      categoriaId: 1,
      categoriaNombre: 'Platos Fuertes',
      sku: 'PLT-101',
      nombre: 'Pepián de Pollo',
      descripcion: 'Acompañado de arroz y tortillas',
      imagenUrl: null,
      precioVenta: 65,
      esEspecialHoy: false,
    },
  ],
  zonas: [
    {
      id: 5,
      nombre: 'Zona 10',
      descripcion: 'Cobertura central',
      costoEnvio: 15,
      tiempoEstimadoMin: 30,
      pedidoMinimo: 100,
    },
  ],
};

describe('PedirPublicoPage (portal público + controles anti-abuso)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('carga menú, expone honeypot accesible oculto, valida pedido mínimo y envía pedido Para llevar', async () => {
    const user = userEvent.setup();
    vi.spyOn(publicPedidosService, 'obtenerMenu').mockResolvedValue(MENU_MOCK);
    const crearSpy = vi.spyOn(publicPedidosService, 'crearPedido').mockResolvedValue({
      trackingToken: 'abcdef0123456789abcdef01',
      trackingExpiraEn: null,
      trackingTtlHoras: 24,
      numeroPedido: 'LLV-000010',
      tipoEntrega: 'LLEVAR',
      origen: 'WEB',
      estado: 'NUEVO',
      modalidadPago: 'CONTRA_ENTREGA',
      metodoPagoEsperado: 'EFECTIVO',
      clientePrimerNombre: 'Carlos',
      zonaNombre: 'Para llevar (Recoger en sucursal)',
      tiempoEstimadoMin: 20,
      subtotalPlatillos: 65,
      costoEnvio: 0,
      total: 65,
      observaciones: null,
      mensajeCierre: null,
      createdAt: '2026-11-26T12:00:00.000Z',
      updatedAt: '2026-11-26T12:00:00.000Z',
      entregadoEn: null,
      sucursal: MENU_MOCK.sucursal,
      detalles: [
        {
          id: 1,
          nombrePlatillo: 'Pepián de Pollo',
          cantidad: 1,
          precioUnitario: 65,
          subtotal: 65,
          notas: null,
        },
      ],
      historial: [{ estado: 'NUEVO', createdAt: '2026-11-26T12:00:00.000Z' }],
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/pedir']}>
        <Routes>
          <Route path="/pedir" element={<PedirPublicoPage />} />
          <Route path="/pedir/seguimiento/:token" element={<PedirPublicoPage />} />
        </Routes>
      </MemoryRouter>,
    );

    // Espera carga del menú
    expect(await screen.findByText('Pepián de Pollo')).toBeInTheDocument();

    // Verifica honeypot inaccesible por teclado/lectores de pantalla y sin autocompletado
    const honeypot = container.querySelector<HTMLInputElement>('input[name="empresaWeb"]');
    expect(honeypot).toBeTruthy();
    expect(honeypot?.tabIndex).toBe(-1);
    expect(honeypot?.autocomplete).toBe('off');
    expect(honeypot?.closest('[aria-hidden="true"]')).toBeTruthy();

    // Agrega platillo al carrito
    await user.click(screen.getByRole('button', { name: /Agregar a mi orden/i }));

    // Cambiar a domicilio con Q65 < mínimo Q100 muestra advertencia y deshabilita envío
    await user.click(screen.getByRole('button', { name: /Servicio a domicilio/i }));
    expect(screen.getByText(/Pedido mínimo en esta zona/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Enviar pedido a domicilio/i })).toBeDisabled();

    // Volver a Para llevar, llenar datos y enviar
    await user.click(screen.getByRole('button', { name: /Para llevar/i }));
    await user.type(screen.getByPlaceholderText('Ej. María López'), 'Carlos Pérez');
    const principal = screen.getByPlaceholderText('55123456');
    const referencia = screen.getByPlaceholderText('55987654');
    const enviar = screen.getByRole('button', { name: /Enviar pedido para llevar/i });
    expect(principal).toBeRequired();
    expect(referencia).toBeRequired();
    await user.type(principal, '55443322');
    await user.click(enviar);
    expect(crearSpy).not.toHaveBeenCalled();
    await user.click(referencia);
    await user.paste('+502 55987654');
    await user.click(enviar);
    expect(crearSpy).not.toHaveBeenCalled();
    await user.clear(referencia);
    await user.paste('55987654');
    await user.click(enviar);

    await waitFor(() => {
      expect(crearSpy).toHaveBeenCalledTimes(1);
    });

    const payload = crearSpy.mock.calls[0][0];
    expect(payload.tipoEntrega).toBe('LLEVAR');
    expect(payload.empresaWeb).toBe('');
    expect(typeof payload.formIniciadoEn).toBe('number');
    expect(payload.cliente.nombre).toBe('Carlos Pérez');
    expect(payload.cliente.telefono).toBe('55443322');
    expect(payload.cliente.telefonoReferencia).toBe('55987654');

    // Navega automáticamente a la pantalla de seguimiento
    expect(await screen.findByText(/Orden LLV-000010/i)).toBeInTheDocument();
  });

  it('muestra mensajeCierre genérico en seguimiento de pedido cancelado o fallido sin exponer motivo interno', async () => {
    vi.spyOn(publicPedidosService, 'consultarSeguimiento').mockResolvedValue({
      trackingToken: 'fedcba9876543210fedcba98',
      trackingExpiraEn: null,
      trackingTtlHoras: 24,
      numeroPedido: 'DOM-000099',
      tipoEntrega: 'DELIVERY',
      origen: 'WEB',
      estado: 'CANCELADO',
      modalidadPago: 'CONTRA_ENTREGA',
      metodoPagoEsperado: 'EFECTIVO',
      clientePrimerNombre: 'Ana',
      zonaNombre: 'Zona 10',
      tiempoEstimadoMin: 30,
      subtotalPlatillos: 65,
      costoEnvio: 15,
      total: 80,
      observaciones: null,
      mensajeCierre: 'Tu pedido fue cancelado. Si tienes dudas, comunícate con la sucursal.',
      createdAt: '2026-11-26T12:00:00.000Z',
      updatedAt: '2026-11-26T12:15:00.000Z',
      entregadoEn: null,
      sucursal: MENU_MOCK.sucursal,
      detalles: [
        {
          id: 1,
          nombrePlatillo: 'Pepián de Pollo',
          cantidad: 1,
          precioUnitario: 65,
          subtotal: 65,
          notas: null,
        },
      ],
      historial: [{ estado: 'CANCELADO', createdAt: '2026-11-26T12:15:00.000Z' }],
    });

    render(
      <MemoryRouter initialEntries={['/pedir/seguimiento/fedcba9876543210fedcba98']}>
        <Routes>
          <Route path="/pedir/seguimiento/:token" element={<PedirPublicoPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Este pedido fue cancelado/i)).toBeInTheDocument();
    expect(
      screen.getByText('Tu pedido fue cancelado. Si tienes dudas, comunícate con la sucursal.'),
    ).toBeInTheDocument();
  });

  it('usa precioDomicilio en DELIVERY, envía totalEsperado y recarga menú ante 409 PRECIOS_CAMBIARON', async () => {
    const user = userEvent.setup();
    const menuConRecargo: MenuPublicoModel = {
      ...MENU_MOCK,
      recargoDomicilio: {
        activo: true,
        tipo: 'PORCENTAJE',
        valor: 10,
        redondeoA: 0.5,
        aplicaAMenusEspeciales: true,
      },
      platillos: [
        {
          ...MENU_MOCK.platillos[0],
          precioVenta: 100,
          precioDomicilio: 110,
        },
      ],
    };
    const menuActualizado: MenuPublicoModel = {
      ...menuConRecargo,
      platillos: [
        {
          ...MENU_MOCK.platillos[0],
          precioVenta: 100,
          precioDomicilio: 115,
        },
      ],
    };

    const menuSpy = vi
      .spyOn(publicPedidosService, 'obtenerMenu')
      .mockResolvedValueOnce(menuConRecargo)
      .mockResolvedValueOnce(menuActualizado);

    const crearSpy = vi
      .spyOn(publicPedidosService, 'crearPedido')
      .mockRejectedValueOnce(
        new ApiError('Los precios cambiaron', 409, 'PRECIOS_CAMBIARON', { totalActual: 130 }),
      );

    render(
      <MemoryRouter initialEntries={['/pedir']}>
        <Routes>
          <Route path="/pedir" element={<PedirPublicoPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Pepián de Pollo')).toBeInTheDocument();
    // Al abrir /pedir inicia en Servicio a domicilio mostrando precioDomicilio (Q 110.00)
    expect(screen.getByText('Q 110.00')).toBeInTheDocument();

    // Si el cliente cambia a Para llevar muestra el precio base (Q 100.00)
    await user.click(screen.getByRole('button', { name: /Para llevar/i }));
    expect(screen.getByText('Q 100.00')).toBeInTheDocument();

    // Al volver a Servicio a domicilio retoma precioDomicilio del servidor (Q 110.00)
    await user.click(screen.getByRole('button', { name: /Servicio a domicilio/i }));
    expect(screen.getByText('Q 110.00')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Agregar a mi orden/i }));
    await user.type(screen.getByPlaceholderText('Ej. María López'), 'Lucía Morales');
    await user.type(screen.getByPlaceholderText('55123456'), '55448899');
    await user.click(screen.getByPlaceholderText('55987654'));
    await user.paste('55987654');
    await user.type(
      screen.getByPlaceholderText(/Calle, avenida, número de casa y zona/i),
      '5a Avenida 10-20 Zona 10',
    );
    await user.click(screen.getByRole('button', { name: /Enviar pedido a domicilio/i }));

    await waitFor(() => {
      expect(crearSpy).toHaveBeenCalledTimes(1);
    });
    // Envió totalEsperado = Q 110.00 (platillo) + Q 15.00 (envío) = Q 125.00
    expect(crearSpy.mock.calls[0][0].totalEsperado).toBe(125);

    // Tras 409 PRECIOS_CAMBIARON muestra aviso con nuevo total y recarga menú a Q 115.00
    expect(await screen.findByText(/Los precios se actualizaron/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(menuSpy).toHaveBeenCalledTimes(2);
      expect(screen.getAllByText('Q 115.00').length).toBeGreaterThan(0);
    });
  });

  it('conserva los platillos del carrito al recargar /pedir sin guardar datos personales (PII)', async () => {
    const user = userEvent.setup();
    const menuConRecargo: MenuPublicoModel = {
      ...MENU_MOCK,
      platillos: [
        {
          ...MENU_MOCK.platillos[0],
          precioVenta: 65,
          precioDomicilio: 72,
        },
      ],
    };
    vi.spyOn(publicPedidosService, 'obtenerMenu').mockResolvedValue(menuConRecargo);

    const { unmount } = render(
      <MemoryRouter initialEntries={['/pedir']}>
        <Routes>
          <Route path="/pedir" element={<PedirPublicoPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Pepián de Pollo')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Agregar a mi orden/i }));
    await user.click(screen.getByRole('button', { name: /Agregar uno más de Pepián de Pollo/i }));
    await user.type(screen.getByPlaceholderText('Ej. María López'), 'Cliente Privado');
    await user.type(screen.getByPlaceholderText('55123456'), '55991122');
    await user.click(screen.getByPlaceholderText('55987654'));
    await user.paste('55987654');

    // Verificar que localStorage guarda el carrito pero NUNCA datos personales (PII)
    const guardado = window.localStorage.getItem('pos_gt_public_cart_v1:DEFAULT') ?? '';
    expect(guardado).toContain('"platilloId":101');
    expect(guardado).toContain('"cantidad":2');
    expect(guardado).not.toContain('Cliente Privado');
    expect(guardado).not.toContain('55991122');
    expect(guardado).not.toContain('55987654');

    // Simular recarga completa de la página
    unmount();

    render(
      <MemoryRouter initialEntries={['/pedir']}>
        <Routes>
          <Route path="/pedir" element={<PedirPublicoPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('2 en orden')).toBeInTheDocument();
    expect(screen.getAllByText('Q 144.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Q 159.00').length).toBeGreaterThan(0);
  });
});
