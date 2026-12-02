import { cajaAdapter } from '../adapters/caja.adapter';
import { CajaMovimientoModel, CajaSesionModel, PaginationMeta } from '../models';
import { buildQueryString, httpClient } from './httpClient';

export interface VoucherConciliado {
  ventaId: number;
  referencia: string;
  monto: number;
}

export interface VoucherTurnoItem {
  ventaId: number;
  monto: number;
  subtotalSinIva?: number;
  ivaMonto?: number;
  tipoServicio?: string;
  referenciaPago?: string | null;
  numeroFactura?: string | null;
  clienteNombre?: string;
  clienteNit?: string;
  cajeroNombre?: string;
  observaciones?: string | null;
  fecha: string;
  items?: {
    nombrePlatillo: string;
    cantidad: number;
    precioUnitario: number;
    subtotal: number;
  }[];
}

interface VouchersTurno {
  cajaId: number;
  ventas: VoucherTurnoItem[];
  montoInicial?: number;
  totalIngresosExtra?: number;
  totalEgresosEfectivo?: number;
  totalEgresosTarjeta?: number;
  montoEsperadoEfectivo: number;
  totalVentasEfectivo: number;
  totalVentasTarjeta: number;
  totalCobrosVentas: number;
  totalTarjetaNeto: number;
  totalGeneralEsperado: number;
  ajusteTarjeta: number;
}

export type FiltroMovimientoCaja = 'TODOS' | 'VENTAS' | 'EGRESOS';

export const cajaService = {
  async obtenerVigencia(signal?: AbortSignal) {
    const res = await httpClient.get<{ turnoVencido: boolean; avisoCierre: boolean }>('/caja/vigencia', { signal });
    return res.data;
  },
  async obtenerActual(): Promise<CajaSesionModel | null> {
    const res = await httpClient.get<unknown | null>('/caja/actual?incluirMovimientos=false');
    return res.data ? cajaAdapter.fromSesionJson(res.data) : null;
  },

  async abrir(
    montoInicial: number,
    observaciones?: string,
  ): Promise<CajaSesionModel> {
    const res = await httpClient.post<unknown>('/caja/abrir', { montoInicial, observaciones });
    return cajaAdapter.fromSesionJson(res.data);
  },

  async cerrar(
    payload: {
      cajaId: number;
      montoContadoEfectivo: number;
      vouchers: VoucherConciliado[];
      observacionesCierre?: string;
    },
  ): Promise<CajaSesionModel> {
    const res = await httpClient.post<unknown>('/caja/cerrar', payload);
    return cajaAdapter.fromSesionJson(res.data);
  },

  async obtenerVouchersTurno(page: number): Promise<VouchersTurno & { meta: PaginationMeta }> {
    const res = await httpClient.get<VouchersTurno>(`/caja/vouchers${buildQueryString({ page })}`);
    if (!res.meta) throw new Error('No se pudo verificar la lista completa de vouchers');
    return { ...res.data, meta: res.meta };
  },

  async listarHistorial(page = 1): Promise<{ items: CajaSesionModel[]; meta: PaginationMeta }> {
    const qs = buildQueryString({ page, limit: 15 });
    const res = await httpClient.get<unknown[]>(`/caja/historial${qs}`);
    return {
      items: (res.data ?? []).map((s) => cajaAdapter.fromSesionJson(s)),
      meta: res.meta ?? { page: 1, limit: 15, total: 0, totalPages: 1 },
    };
  },

  async obtenerMovimientos(page: number, filtro: FiltroMovimientoCaja): Promise<{
    items: CajaMovimientoModel[];
    meta: PaginationMeta;
  }> {
    const res = await httpClient.get<unknown[]>(`/caja/movimientos${buildQueryString({ page, filtro })}`);
    if (!res.meta) throw new Error('No se pudo cargar la página de movimientos');
    return { items: (res.data ?? []).map(cajaAdapter.fromMovimientoJson), meta: res.meta };
  },
};
