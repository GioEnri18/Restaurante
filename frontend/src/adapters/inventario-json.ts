import type { UnidadMedida } from '../models';

/** Referencia mínima de proveedor embebida en ingredientes y compras. */
export interface RawProveedorRefJson {
  nombre?: string;
}

/** Respuesta JSON cruda de un ingrediente desde /api/v1/inventario/ingredientes. */
export interface RawIngredienteJson {
  id?: number | string;
  codigo?: string;
  nombre?: string;
  unidadBase?: string;
  proveedorId?: number | string | null;
  proveedor?: RawProveedorRefJson | null;
  stockActualOz?: number | string;
  stockActualLb?: number | string;
  stockMinimoOz?: number | string;
  stockMinimoLb?: number | string;
  costoPromedioOz?: number | string;
  ozPorUnidad?: number | string | null;
  costoPromedioLb?: number | string;
  bajoStock?: boolean;
}

/** Contadores agregados de relaciones para un proveedor (Prisma _count). */
export interface RawProveedorCountJson {
  ingredientes?: number | string;
  compras?: number | string;
}

/** Respuesta JSON cruda de un proveedor desde /api/v1/inventario/proveedores. */
export interface RawProveedorJson {
  id?: number | string;
  nombre?: string;
  nit?: string | null;
  telefono?: string | null;
  email?: string | null;
  contacto?: string | null;
  _count?: RawProveedorCountJson | null;
}

/** Referencia mínima de usuario incluida en compras y movimientos de inventario. */
export interface RawInventarioUsuarioRefJson {
  nombreCompleto?: string;
}

/** Referencia mínima de ingrediente incluida en detalles de compra y movimientos. */
export interface RawIngredienteRefJson {
  nombre?: string;
  codigo?: string;
  unidadBase?: string;
}

/** Detalle individual de una compra de ingredientes en JSON. */
export interface RawCompraDetalleJson {
  ingrediente?: RawIngredienteRefJson | null;
  cantidadLb?: number | string;
  cantidadOz?: number | string;
  cantidadUnidades?: number | null;
  unidadCompra?: UnidadMedida | null;
  cantidadCompra?: number | string | null;
  precioUnitarioCompra?: number | string | null;
  precioPorLb?: number | string;
  costoPorOz?: number | string;
  subtotal?: number | string;
}

/** Respuesta JSON cruda de una compra desde /api/v1/inventario/compras. */
export interface RawCompraJson {
  id?: number | string;
  numeroDocumento?: string | null;
  proveedor?: RawProveedorRefJson | null;
  usuario?: RawInventarioUsuarioRefJson | null;
  total?: number | string;
  observaciones?: string | null;
  fechaCompra?: string;
  createdAt?: string;
  detalles?: unknown[];
}

/** Respuesta JSON cruda de un movimiento de Kardex desde /api/v1/inventario/movimientos. */
export interface RawInventarioMovimientoJson {
  id?: number | string;
  ingrediente?: RawIngredienteRefJson | null;
  usuario?: RawInventarioUsuarioRefJson | null;
  tipo?: string;
  cantidadOz?: number | string;
  cantidadLb?: number | string;
  stockAnteriorOz?: number | string;
  stockNuevoOz?: number | string;
  costoUnitarioOz?: number | string;
  motivo?: string | null;
  createdAt?: string;
}
