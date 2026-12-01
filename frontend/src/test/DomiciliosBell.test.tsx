import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DomiciliosResumenModel, PedidoDomicilioModel, TipoEntregaPedido } from '../models';
import { domiciliosService } from '../services/domicilios.service';
import { useAuthStore } from '../store/auth.store';
import * as soundUtil from '../utils/notificationSound';
import { DOMICILIOS_UPDATED_EVENT, DomiciliosBell } from '../ui/components/domicilios/DomiciliosBell';

vi.mock('../config/env', () => ({
  env: {
    ENABLE_DELIVERY: true,
    CURRENCY_SYMBOL: 'Q',
    LOCALE: 'es-GT',
    TIMEZONE: 'America/Guatemala',
  },
}));

function crearResumenMock(nuevos: number): DomiciliosResumenModel {
  return {
    porEstado: {
      NUEVO: nuevos,
      EN_PREPARACION: 0,
      LISTO: 0,
      EN_RUTA: 0,
      ENTREGADO: 0,
      CANCELADO: 0,
      FALLIDO: 0,
    },
    activosCount: nuevos,
    pendientesLiquidarCount: 0,
  };
}

function crearPedidoMock(
  id: number,
  numeroPedido: string,
  tipoEntrega: TipoEntregaPedido,
): PedidoDomicilioModel {
  return {
    id,
    numeroPedido,
    clienteId: 1,
    direccionEntregaId: tipoEntrega === 'LLEVAR' ? null : 1,
    zonaEntregaId: tipoEntrega === 'LLEVAR' ? null : 1,
    creadoPorId: null,
    repartidorId: null,
    ventaId: null,
    tipoEntrega,
    origen: 'WEB',
    trackingToken: 'tok-123',
    estado: 'NUEVO',
    modalidadPago: 'CONTRA_ENTREGA',
    metodoPagoEsperado: 'EFECTIVO',
    subtotalPlatillos: 85,
    costoEnvio: tipoEntrega === 'LLEVAR' ? 0 : 15,
    total: tipoEntrega === 'LLEVAR' ? 85 : 100,
    zonaNombre: tipoEntrega === 'LLEVAR' ? 'Recoger en sucursal' : 'Zona 10',
    tiempoEstimadoMin: 25,
    clienteNombre: tipoEntrega === 'LLEVAR' ? 'María López' : 'Carlos Gómez',
    clienteNit: 'CF',
    clienteTelefono: '5512-3456',
    direccion: tipoEntrega === 'LLEVAR' ? null : '4a Av 12-45 Zona 10',
    referencia: null,
    observaciones: null,
    montoConQuePaga: null,
    montoRecibidoRepartidor: null,
    diferenciaLiquidacion: null,
    referenciaPagoLiquidacion: null,
    liquidadoEn: null,
    requiereConfirmacionRepartidor: false,
    confirmadoRepartidorEn: null,
    motivoCierre: null,
    mermaGenerada: false,
    facturaAnuladaCierre: false,
    pendienteLiquidar: false,
    asignadoEn: null,
    despachadoEn: null,
    entregadoEn: null,
    canceladoEn: null,
    fallidoEn: null,
    createdAt: '2026-11-29T18:00:00.000Z',
    updatedAt: '2026-11-29T18:00:00.000Z',
    creadoPor: null,
    repartidor: null,
    liquidadoPor: null,
    comanda: null,
    venta: null,
    detalles: [
      {
        id: 1,
        platilloId: 1,
        nombrePlatillo: 'Alitas BBQ',
        cantidad: 1,
        cantidadCortesia: 0,
        precioUnitario: 85,
        subtotal: 85,
        notas: null,
      },
    ],
  };
}

describe('DomiciliosBell (campana de órdenes nuevas + sonido + navegación)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAuthStore.setState({
      usuario: {
        id: 1,
        username: 'cajero',
        nombreCompleto: 'Cajero',
        email: 'cajero@test.gt',
        rol: { id: 2, codigo: 'CAJERO', nombre: 'Cajero', vistaInicial: '/ventas' },
        permisos: ['domicilios:ver', 'domicilios:actualizar_estado', 'caja:ver'],
        sucursal: {
          id: 1,
          codigo: 'SUC-01',
          nombre: 'Zona 10',
          nit: 'CF',
          direccion: 'GT',
          telefono: null,
          serieFactura: 'A',
        },
      },
      loading: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('muestra badge con órdenes nuevas (Domicilio y Para llevar), las lista y redirige a /domicilios al hacer clic', async () => {
    const user = userEvent.setup();
    vi.spyOn(domiciliosService, 'listarPedidos').mockResolvedValue({
      items: [
        crearPedidoMock(1, 'DOM-0001', 'DELIVERY'),
        crearPedidoMock(2, 'LLV-0002', 'LLEVAR'),
      ],
      resumen: crearResumenMock(2),
      serverTime: '2026-11-29T18:00:00.000Z',
      meta: { page: 1, limit: 20, total: 2, totalPages: 1 },
    });

    render(
      <MemoryRouter initialEntries={['/caja']}>
        <Routes>
          <Route path="/caja" element={<DomiciliosBell />} />
          <Route path="/domicilios" element={<h1>Vista Domicilios</h1>} />
        </Routes>
      </MemoryRouter>,
    );

    const botonCampana = await screen.findByRole('button', {
      name: /Órdenes nuevas a domicilio o para llevar \(2\)/i,
    });
    expect(botonCampana).toBeInTheDocument();

    await user.click(botonCampana);
    expect(screen.getByText('DOM-0001')).toBeInTheDocument();
    expect(screen.getByText('LLV-0002')).toBeInTheDocument();

    // Clic en una orden redirige directamente a /domicilios
    await user.click(screen.getByText('LLV-0002'));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Vista Domicilios' })).toBeInTheDocument();
    });
  });

  it('acepta y envía la orden a cocina directamente desde la campana', async () => {
    const user = userEvent.setup();
    const orden = crearPedidoMock(10, 'DOM-0010', 'DELIVERY');
    vi.spyOn(domiciliosService, 'listarPedidos').mockResolvedValue({
      items: [orden], resumen: crearResumenMock(1), serverTime: orden.createdAt,
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });
    const actualizar = vi.spyOn(domiciliosService, 'actualizarEstado')
      .mockResolvedValue({ ...orden, estado: 'EN_PREPARACION', comanda: null });
    render(<MemoryRouter><DomiciliosBell /></MemoryRouter>);
    await user.click(await screen.findByRole('button', { name: /Órdenes nuevas a domicilio/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Aceptar y enviar a cocina DOM-0010' }));
    expect(actualizar).toHaveBeenCalledExactlyOnceWith(10, { estadoNuevo: 'EN_PREPARACION' });
    expect(await screen.findByText('DOM-0010 enviado a cocina.')).toBeInTheDocument();
  });

  it('timbra al repartidor por un pedido listo y se detiene cuando otro lo toma', async () => {
    const { usuario } = useAuthStore.getState();
    useAuthStore.setState({
      usuario: usuario && {
        ...usuario,
        rol: { ...usuario.rol, codigo: 'REPARTIDOR', nombre: 'Repartidor' },
        permisos: ['domicilios:ver_propios'],
      },
    });
    const sonido = vi.spyOn(soundUtil, 'reproducirCampanaOrden').mockReturnValue(true);
    const repetir = vi.spyOn(window, 'setInterval');
    const listarCaja = vi.spyOn(domiciliosService, 'listarPedidos');
    vi.spyOn(domiciliosService, 'listarDisponibles')
      .mockResolvedValueOnce({
        items: [{ id: 3, numeroPedido: 'DOM-0003', zonaNombre: 'Zona 10', createdAt: '2026-11-29T18:00:00.000Z', total: 90, estado: 'LISTO' }],
        meta: { page: 1, limit: 15, total: 1, totalPages: 1 },
      })
      .mockResolvedValue({ items: [], meta: { page: 1, limit: 15, total: 0, totalPages: 1 } });

    render(<MemoryRouter><DomiciliosBell /></MemoryRouter>);
    await screen.findByRole('button', { name: 'Pedidos disponibles para repartir (1)' });
    expect(sonido).toHaveBeenCalledOnce();
    expect(repetir).toHaveBeenCalledWith(expect.any(Function), 2_000);
    expect(listarCaja).not.toHaveBeenCalled();
    window.dispatchEvent(new Event(DOMICILIOS_UPDATED_EVENT));
    await screen.findByRole('button', { name: 'Pedidos disponibles para repartir (0)' });
  });

  it('sigue sonando cada 4 segundos mientras hay pedidos sin aceptar y se detiene al aceptarlos', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const spySonido = vi.spyOn(soundUtil, 'reproducirCampanaOrden').mockReturnValue(true);
      const spyListar = vi
        .spyOn(domiciliosService, 'listarPedidos')
        .mockResolvedValueOnce({
          items: [crearPedidoMock(1, 'DOM-0001', 'DELIVERY')],
          resumen: crearResumenMock(1),
          serverTime: '2026-11-29T18:00:00.000Z',
          meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
        })
        .mockResolvedValue({
          items: [],
          resumen: crearResumenMock(0),
          serverTime: '2026-11-29T18:00:10.000Z',
          meta: { page: 1, limit: 20, total: 0, totalPages: 1 },
        });

      render(
        <MemoryRouter initialEntries={['/caja']}>
          <DomiciliosBell />
        </MemoryRouter>,
      );

      await screen.findByRole('button', { name: /Órdenes nuevas a domicilio o para llevar \(1\)/i });
      // Primer timbre inmediato al detectar orden pendiente
      await waitFor(() => {
        expect(spySonido).toHaveBeenCalledTimes(1);
      });

      // Sigue sonando mientras el cajero no la acepta (4s y 8s)
      await vi.advanceTimersByTimeAsync(8100);
      expect(spySonido.mock.calls.length).toBeGreaterThanOrEqual(3);

      // El cajero acepta el pedido en /domicilios -> se dispara el evento y desaparece de NUEVO
      window.dispatchEvent(new Event(DOMICILIOS_UPDATED_EVENT));
      await waitFor(() => {
        expect(spyListar.mock.calls.length).toBeGreaterThanOrEqual(2);
        expect(
          screen.getByRole('button', { name: /Órdenes a domicilio y para llevar \(sin pendientes\)/i }),
        ).toBeInTheDocument();
      });

      const llamadasAlAceptar = spySonido.mock.calls.length;
      await vi.advanceTimersByTimeAsync(9000);
      // Ya no volvió a sonar tras aceptar todos los pedidos
      expect(spySonido).toHaveBeenCalledTimes(llamadasAlAceptar);
    } finally {
      vi.useRealTimers();
    }
  });
});
