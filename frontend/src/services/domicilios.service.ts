import { domiciliosAdapter } from '../adapters/domicilios.adapter';
import { ventasAdapter } from '../adapters/ventas.adapter';
import {
  AdvertenciaStockModel,
  ClienteDomicilioModel,
  DomiciliosResumenModel,
  EstadoPedidoDomicilio,
  MetodoPago,
  ModalidadPagoDomicilio,
  PaginationMeta,
  PedidoDomicilioModel,
  RecargoDomicilioConfigModel,
  RecargoDomicilioPreviewItemModel,
  TicketImprimibleModel,
  TipoPapas,
  TipoRecargoDomicilio,
  ZonaEntregaModel,
} from '../models';
import { buildQueryString, httpClient } from './httpClient';

export interface CrearZonaPayload {
  nombre: string;
  descripcion?: string | null;
  costoEnvio: number;
  tiempoEstimadoMin: number;
  pedidoMinimo: number;
  activa?: boolean;
}

export interface CrearPedidoDomicilioPayload {
  idempotencyKey: string;
  zonaEntregaId: number;
  modalidadPago: ModalidadPagoDomicilio;
  metodoPago: MetodoPago;
  montoRecibido?: number;
  montoConQuePaga?: number | null;
  referenciaPago?: string | null;
  clienteId?: number;
  cliente?: {
    nombre: string;
    telefono: string;
    nit?: string | null;
    notas?: string | null;
  };
  direccionEntregaId?: number;
  direccionNueva?: {
    alias?: string;
    direccion: string;
    referencia?: string | null;
    zonaEntregaId?: number | null;
    esPrincipal?: boolean;
  };
  observaciones?: string | null;
  totalEsperado?: number | null;
  cortesiaMotivo?: string | null;
  autorizacionCortesia?: { identifier: string; password: string };
  items: Array<{
    platilloId: number;
    cantidad: number;
    cantidadCortesia?: number;
    notas?: string | null;
    tipoPapas?: TipoPapas | null;
    esBebidaCombo?: boolean;
  }>;
}

export interface LiquidarPedidoPayload {
  idempotencyKey: string;
  metodoPago: 'EFECTIVO' | 'TARJETA';
  montoRecibidoRepartidor?: number;
  referenciaPago?: string | null;
  observaciones?: string | null;
}

interface ListadoPedidosApiResponse {
  ok: boolean;
  data: unknown[];
  resumen?: unknown;
  serverTime?: string;
  meta?: PaginationMeta;
}

/** Construye un TicketImprimibleModel listo para PrintTicketsModal con la sección de entrega */
export function construirTicketEntregaDesdePedido(
  pedido: PedidoDomicilioModel,
  sucursal: { nombre: string; nit: string; direccion: string; telefono: string | null },
  ticketVenta?: TicketImprimibleModel,
): TicketImprimibleModel {
  const esDelivery = pedido.tipoEntrega === 'DELIVERY';
  const entrega = esDelivery
    ? {
        numeroPedido: pedido.numeroPedido,
        modalidadPago: pedido.modalidadPago,
        metodoPagoEsperado: pedido.metodoPagoEsperado,
        clienteNombre: pedido.clienteNombre,
        clienteTelefono: pedido.clienteTelefono,
        direccion: pedido.direccion ?? 'Dirección protegida',
        referencia: pedido.referencia,
        zonaNombre: pedido.zonaNombre,
        costoEnvio: pedido.costoEnvio,
        subtotalPlatillos: pedido.subtotalPlatillos,
        total: pedido.total,
        montoConQuePaga: pedido.montoConQuePaga,
        observaciones: pedido.observaciones,
      }
    : undefined;

  if (ticketVenta) return entrega ? { ...ticketVenta, entrega } : ticketVenta;

  const pendienteCobro = pedido.modalidadPago === 'CONTRA_ENTREGA' && !pedido.liquidadoEn;

  return {
    sucursal,
    factura: {
      id: pedido.venta?.factura?.id ?? 0,
      numeroCompleto: pedido.venta?.factura?.numeroCompleto ?? pedido.numeroPedido,
      serie: 'DOM',
      clienteNit: pedido.clienteNit,
      clienteNombre: pedido.clienteNombre,
      clienteDireccion: esDelivery ? (pedido.direccion ?? 'Ciudad') : 'Recoger en sucursal',
      subtotalSinIva: Math.round((pedido.total / 1.12) * 100) / 100,
      ivaMonto: Math.round((pedido.total - pedido.total / 1.12) * 100) / 100,
      costoEnvio: esDelivery ? pedido.costoEnvio : 0,
      zonaEntregaNombre: esDelivery ? pedido.zonaNombre : null,
      total: pedido.total,
      estado: 'EMITIDA',
      reimpresionesCount: 0,
      felEstado: 'NO_APLICA',
      felUuid: null,
      createdAt: pedido.createdAt,
    },
    comanda: pedido.comanda
      ? {
          numeroComanda: pedido.comanda.numeroComanda,
          tipoServicio: pedido.tipoEntrega,
          mesaNumero: null,
          nombreTurno: `${pedido.numeroPedido} · ${pedido.clienteNombre}`,
          costoEnvio: esDelivery ? pedido.costoEnvio : 0,
          direccionEntrega: esDelivery ? pedido.direccion : null,
          referenciaEntrega: esDelivery ? pedido.referencia : null,
          zonaEntregaNombre: esDelivery ? pedido.zonaNombre : null,
          createdAt: pedido.comanda.createdAt,
        }
      : undefined,
    entrega,
    venta: {
      id: pedido.ventaId ?? 0,
      tipoServicio: pedido.tipoEntrega,
      metodoPago: pedido.metodoPagoEsperado,
      pendienteCobro,
      costoEnvio: esDelivery ? pedido.costoEnvio : 0,
      montoRecibido: pedido.montoConQuePaga ?? pedido.total,
      cambio:
        !pendienteCobro && pedido.montoConQuePaga != null
          ? Math.max(0, Math.round((pedido.montoConQuePaga - pedido.total) * 100) / 100)
          : 0,
      cajeroNombre: pedido.creadoPor?.nombreCompleto ?? 'POS',
      detalles: pedido.detalles.map((d) => ({
        id: d.id,
        nombrePlatillo: d.nombrePlatillo,
        cantidad: d.cantidad,
        precioUnitario: d.precioUnitario,
        subtotal: d.subtotal,
        cantidadCortesia: d.cantidadCortesia,
        notas: d.notas,
      })),
    },
  };
}

export const domiciliosService = {
  async listarRepartidores(page: number, signal: AbortSignal) {
    const qs = buildQueryString({ page, limit: 15 });
    const res = await httpClient.get<Array<{ id: number; nombreCompleto: string; username: string; activo: boolean }>>(
      `/domicilios/repartidores${qs}`, { signal },
    ) as unknown as {
      data?: Array<{ id: number; nombreCompleto: string; username: string; activo: boolean }>;
      meta?: PaginationMeta;
    };
    return {
      items: res.data ?? [],
      meta: res.meta ?? { page: 1, limit: 15, total: 0, totalPages: 1 },
    };
  },

  async listarZonas(soloActivas = false, signal?: AbortSignal): Promise<ZonaEntregaModel[]> {
    const qs = buildQueryString({ soloActivas: soloActivas ? 'true' : undefined });
    const res = await httpClient.get<unknown[]>(`/domicilios/zonas${qs}`, { signal });
    return (res.data ?? []).map((z) => domiciliosAdapter.fromZonaJson(z));
  },

  async crearZona(payload: CrearZonaPayload): Promise<ZonaEntregaModel> {
    const res = await httpClient.post<unknown>('/domicilios/zonas', payload);
    return domiciliosAdapter.fromZonaJson(res.data);
  },

  async actualizarZona(id: number, payload: Partial<CrearZonaPayload>): Promise<ZonaEntregaModel> {
    const res = await httpClient.put<unknown>(`/domicilios/zonas/${id}`, payload);
    return domiciliosAdapter.fromZonaJson(res.data);
  },

  async buscarClientesPorTelefono(telefono: string, signal?: AbortSignal): Promise<ClienteDomicilioModel[]> {
    const qs = buildQueryString({ telefono });
    const res = await httpClient.get<unknown[]>(`/domicilios/clientes/buscar${qs}`, { signal });
    return (res.data ?? []).map((c) => domiciliosAdapter.fromClienteJson(c));
  },

  async listarClientes(
    filtros: { page?: number; limit?: number; search?: string; soloBloqueados?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<{ items: ClienteDomicilioModel[]; meta: PaginationMeta }> {
    const qs = buildQueryString({
      page: filtros.page,
      limit: filtros.limit,
      search: filtros.search || undefined,
      soloBloqueados: filtros.soloBloqueados ? 'true' : undefined,
    });
    const res = (await httpClient.get<unknown[]>(`/domicilios/clientes${qs}`, {
      signal,
    })) as unknown as { data?: unknown[]; meta?: PaginationMeta };
    return {
      items: (res.data ?? []).map((c) => domiciliosAdapter.fromClienteJson(c)),
      meta: res.meta ?? { page: 1, limit: 20, total: 0, totalPages: 1 },
    };
  },

  async actualizarBloqueoWebCliente(
    clienteId: number,
    payload: { bloqueado: boolean; motivo: string },
  ): Promise<ClienteDomicilioModel> {
    const res = await httpClient.patch<unknown>(
      `/domicilios/clientes/${clienteId}/bloqueo-web`,
      payload,
    );
    return domiciliosAdapter.fromClienteJson(res.data);
  },

  async listarPedidos(
    filtros: {
      page?: number;
      limit?: number;
      estado?: EstadoPedidoDomicilio | '';
      modalidadPago?: ModalidadPagoDomicilio | '';
      tipoEntrega?: 'DELIVERY' | 'LLEVAR' | '';
      origen?: 'POS' | 'WEB' | '';
      zonaEntregaId?: number | '';
      repartidorId?: number | '';
      soloActivos?: boolean;
      pendientesLiquidar?: boolean;
      tomados?: boolean;
      fechaDesde?: string;
      fechaHasta?: string;
      fechaAsignacion?: string;
      desde?: string;
    } = {},
    signal?: AbortSignal,
  ): Promise<{
    items: PedidoDomicilioModel[];
    resumen: DomiciliosResumenModel;
    serverTime: string;
    meta: PaginationMeta;
  }> {
    const qs = buildQueryString({
      page: filtros.page,
      limit: filtros.limit,
      estado: filtros.estado || undefined,
      modalidadPago: filtros.modalidadPago || undefined,
      tipoEntrega: filtros.tipoEntrega || undefined,
      origen: filtros.origen || undefined,
      zonaEntregaId: filtros.zonaEntregaId || undefined,
      repartidorId: filtros.repartidorId || undefined,
      soloActivos: filtros.soloActivos !== undefined ? String(filtros.soloActivos) : undefined,
      pendientesLiquidar: filtros.pendientesLiquidar ? 'true' : undefined,
      tomados: filtros.tomados ? 'true' : undefined,
      fechaDesde: filtros.fechaDesde || undefined,
      fechaHasta: filtros.fechaHasta || undefined,
      fechaAsignacion: filtros.fechaAsignacion || undefined,
      desde: filtros.desde || undefined,
    });
    const res = (await httpClient.get<unknown[]>(`/domicilios/pedidos${qs}`, {
      signal,
    })) as unknown as ListadoPedidosApiResponse;

    return {
      items: (res.data ?? []).map((p) => domiciliosAdapter.fromPedidoJson(p)),
      resumen: domiciliosAdapter.fromResumenJson(res.resumen),
      serverTime: String(res.serverTime ?? new Date().toISOString()),
      meta: res.meta ?? { page: 1, limit: 20, total: 0, totalPages: 1 },
    };
  },

  async listarDisponibles(page: number, signal: AbortSignal, limit = 20) {
    const qs = buildQueryString({ page, limit });
    const res = await httpClient.get<Array<Pick<PedidoDomicilioModel, 'id' | 'numeroPedido' | 'total' | 'zonaNombre' | 'createdAt' | 'estado'>>>(
      `/domicilios/pedidos/disponibles${qs}`, { signal },
    );
    return { items: res.data ?? [], meta: res.meta ?? { page: 1, limit, total: 0, totalPages: 1 } };
  },

  async tomarPedido(id: number): Promise<void> {
    await httpClient.post(`/domicilios/pedidos/${id}/tomar`);
  },

  async confirmarCobroRepartidor(id: number): Promise<void> {
    await httpClient.post(`/domicilios/pedidos/${id}/confirmar-cobro`);
  },

  async obtenerPedido(id: number, signal?: AbortSignal): Promise<PedidoDomicilioModel> {
    const res = await httpClient.get<unknown>(`/domicilios/pedidos/${id}`, { signal });
    return domiciliosAdapter.fromPedidoJson(res.data);
  },

  async crearPedido(payload: CrearPedidoDomicilioPayload): Promise<{
    pedido: PedidoDomicilioModel;
    advertenciasStock: AdvertenciaStockModel[];
    ticket?: TicketImprimibleModel;
  }> {
    const res = await httpClient.post<Record<string, unknown>>('/domicilios/pedidos', payload);
    const data = res.data ?? {};
    const pedido = domiciliosAdapter.fromPedidoJson(data.pedido);
    const advertenciasStock = Array.isArray(data.advertenciasStock)
      ? (data.advertenciasStock as AdvertenciaStockModel[])
      : [];
    const ticket = data.ticket ? ventasAdapter.fromConfirmarVentaJson(data.ticket) : undefined;
    return { pedido, advertenciasStock, ticket };
  },

  async actualizarEstado(
    pedidoId: number,
    payload: {
      estadoNuevo: EstadoPedidoDomicilio;
      motivo?: string;
      autorizacionSupervisor?: { identifier: string; password: string };
    },
  ): Promise<PedidoDomicilioModel & { ticket?: TicketImprimibleModel }> {
    const res = await httpClient.patch<Record<string, unknown>>(`/domicilios/pedidos/${pedidoId}/estado`, payload);
    return {
      ...domiciliosAdapter.fromPedidoJson(res.data),
      ticket: res.data?.ticket ? ventasAdapter.fromConfirmarVentaJson(res.data.ticket) : undefined,
    };
  },

  async liquidarPedido(
    pedidoId: number,
    payload: LiquidarPedidoPayload,
  ): Promise<{
    pedido: PedidoDomicilioModel;
    diferenciaLiquidacion: number;
    ticket?: TicketImprimibleModel;
  }> {
    const res = await httpClient.post<Record<string, unknown>>(
      `/domicilios/pedidos/${pedidoId}/liquidar`,
      payload,
    );
    const data = res.data ?? {};
    return {
      pedido: domiciliosAdapter.fromPedidoJson(data.pedido),
      diferenciaLiquidacion: Number(data.diferenciaLiquidacion ?? 0),
      ticket: data.ticket ? ventasAdapter.fromConfirmarVentaJson(data.ticket) : undefined,
    };
  },

  async obtenerRecargo(signal?: AbortSignal): Promise<RecargoDomicilioConfigModel> {
    const res = await httpClient.get<RecargoDomicilioConfigModel>('/domicilios/recargo', { signal });
    return res.data;
  },

  async actualizarRecargo(payload: {
    activo: boolean;
    tipo: TipoRecargoDomicilio;
    valor: number;
    redondeoA: number;
    aplicaAMenusEspeciales: boolean;
  }): Promise<RecargoDomicilioConfigModel> {
    const res = await httpClient.put<RecargoDomicilioConfigModel>('/domicilios/recargo', payload);
    return res.data;
  },

  async previsualizarRecargo(payload: {
    activo: boolean;
    tipo: TipoRecargoDomicilio;
    valor: number;
    redondeoA: number;
    aplicaAMenusEspeciales: boolean;
  }): Promise<{
    config: {
      activo: boolean;
      tipo: TipoRecargoDomicilio;
      valor: number;
      redondeoA: number;
      aplicaAMenusEspeciales: boolean;
    };
    ejemplos: RecargoDomicilioPreviewItemModel[];
  }> {
    const res = await httpClient.post<{
      config: {
        activo: boolean;
        tipo: TipoRecargoDomicilio;
        valor: number;
        redondeoA: number;
        aplicaAMenusEspeciales: boolean;
      };
      ejemplos: RecargoDomicilioPreviewItemModel[];
    }>('/domicilios/recargo/previsualizar', payload);
    return res.data;
  },
};
