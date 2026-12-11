import {
  CompraModel,
  IngredienteModel,
  InventarioMovimientoModel,
  ProveedorModel,
} from '../models';

import type { RawProveedorRefJson, RawIngredienteJson, RawProveedorJson, RawProveedorCountJson, RawInventarioUsuarioRefJson, RawIngredienteRefJson, RawCompraDetalleJson, RawCompraJson, RawInventarioMovimientoJson } from './inventario-json';

/** Estrecha un valor desconocido a un objeto plano tipado (o vacío si no es objeto). */
function asRecord<T>(raw: unknown): T {
  return (raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as T;
}

/** Estrecha un valor desconocido a un arreglo tipado (o vacío si no es arreglo). */
function asArray<T>(raw: unknown): T[] {
  return Array.isArray(raw) ? (raw as T[]) : [];
}

// Adaptador de Inventario: traduce JSON de ingredientes (lb/oz), proveedores, compras y Kardex
export const inventarioAdapter = {
  fromIngredienteJson(raw: unknown): IngredienteModel {
    const data = asRecord<RawIngredienteJson>(raw);
    const proveedor = asRecord<RawProveedorRefJson>(data.proveedor);

    return {
      id: Number(data.id),
      codigo: String(data.codigo ?? ''),
      nombre: String(data.nombre ?? ''),
      ...(data.unidadBase === 'ml' ? { unidadBase: 'ml' as const } : {}),
      proveedorId: data.proveedorId ? Number(data.proveedorId) : null,
      proveedorNombre: proveedor.nombre ?? null,
      stockActualOz: Number(data.stockActualOz ?? 0),
      stockActualLb: Number(data.stockActualLb ?? 0),
      stockMinimoOz: Number(data.stockMinimoOz ?? 0),
      stockMinimoLb: Number(data.stockMinimoLb ?? 0),
      costoPromedioOz: Number(data.costoPromedioOz ?? 0),
      ozPorUnidad: data.ozPorUnidad ? Number(data.ozPorUnidad) : null,
      costoPromedioLb: Number(data.costoPromedioLb ?? 0),
      bajoStock: Boolean(data.bajoStock),
    };
  },

  fromProveedorJson(raw: unknown): ProveedorModel {
    const data = asRecord<RawProveedorJson>(raw);
    const count = asRecord<RawProveedorCountJson>(data._count);

    return {
      id: Number(data.id),
      nombre: String(data.nombre ?? ''),
      nit: data.nit ?? null,
      telefono: data.telefono ?? null,
      email: data.email ?? null,
      contacto: data.contacto ?? null,
      ingredientesCount: Number(count.ingredientes ?? 0),
      comprasCount: Number(count.compras ?? 0),
    };
  },

  fromCompraJson(raw: unknown): CompraModel {
    const data = asRecord<RawCompraJson>(raw);
    const proveedor = asRecord<RawProveedorRefJson>(data.proveedor);
    const usuario = asRecord<RawInventarioUsuarioRefJson>(data.usuario);

    return {
      id: Number(data.id),
      numeroDocumento: data.numeroDocumento ?? null,
      proveedorNombre: String(proveedor.nombre ?? '—'),
      usuarioNombre: String(usuario.nombreCompleto ?? '—'),
      total: Number(data.total ?? 0),
      observaciones: data.observaciones ?? null,
      fechaCompra: String(data.fechaCompra ?? data.createdAt ?? ''),
      detalles: asArray<unknown>(data.detalles).map((item) => {
        const d = asRecord<RawCompraDetalleJson>(item);
        const ingrediente = asRecord<RawIngredienteRefJson>(d.ingrediente);
        return {
          ingredienteNombre: String(ingrediente.nombre ?? ''),
          cantidadLb: Number(d.cantidadLb ?? 0),
          cantidadOz: Number(d.cantidadOz ?? 0),
          cantidadUnidades: d.cantidadUnidades ?? null,
          ...(d.unidadCompra ? {
            unidadCompra: d.unidadCompra, cantidadCompra: Number(d.cantidadCompra), precioUnitarioCompra: Number(d.precioUnitarioCompra),
          } : {}),
          precioPorLb: Number(d.precioPorLb ?? 0),
          costoPorOz: Number(d.costoPorOz ?? 0),
          subtotal: Number(d.subtotal ?? 0),
        };
      }),
    };
  },

  fromMovimientoJson(raw: unknown): InventarioMovimientoModel {
    const data = asRecord<RawInventarioMovimientoJson>(raw);
    const ingrediente = asRecord<RawIngredienteRefJson>(data.ingrediente);
    const usuario = asRecord<RawInventarioUsuarioRefJson>(data.usuario);

    return {
      id: Number(data.id),
      ingredienteNombre: String(ingrediente.nombre ?? '—'),
      ingredienteCodigo: String(ingrediente.codigo ?? ''),
      ...(ingrediente.unidadBase === 'ml' ? { unidadBase: 'ml' as const } : {}),
      usuarioNombre: String(usuario.nombreCompleto ?? '—'),
      tipo: String(data.tipo ?? ''),
      cantidadOz: Number(data.cantidadOz ?? 0),
      cantidadLb: Number(data.cantidadLb ?? 0),
      stockAnteriorOz: Number(data.stockAnteriorOz ?? 0),
      stockNuevoOz: Number(data.stockNuevoOz ?? 0),
      costoUnitarioOz: Number(data.costoUnitarioOz ?? 0),
      motivo: data.motivo ?? null,
      createdAt: String(data.createdAt ?? ''),
    };
  },
};
